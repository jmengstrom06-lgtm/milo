// Slides as a real PowerPoint, from the same shapes the chat draws (deckLayout.ts): text that can be typed in, tables that are
// tables, charts that are charts (click one and change its numbers), and what to say in the notes. (tests/pptxFile.test.ts)
import JSZip from "jszip";
import PptxGenJS from "pptxgenjs";
import { BODY, layoutSlide, mix, deckPages, sizeOf, THEME, type Para, type Shape } from "./deckLayout";
import { picSize } from "./docxFile";
import { runs, type Deck, type Run } from "./docShape";

/** What the library leaves behind that a strict reader could trip over: parts listed but not there, two shapes with one number. */
async function tidyZip(b: Buffer): Promise<Buffer> {
  const z = await JSZip.loadAsync(b), types = z.file("[Content_Types].xml");
  if (types) z.file("[Content_Types].xml", (await types.async("string")).replace(/<Override PartName="\/([^"]+)"[^>]*\/>/g, (all, part: string) => (z.file(part) ? all : "")));
  for (const f of Object.keys(z.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x))) { let n = 0; z.file(f, (await z.file(f)!.async("string")).replace(/(<p:cNvPr id=")\d+(")/g, (_a, x: string, y: string) => `${x}${++n}${y}`)); }
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
type Props = PptxGenJS.TextProps[];
export async function pptxFile(d: Deck): Promise<Buffer> {
  const Pptx = ((PptxGenJS as unknown as { default?: typeof PptxGenJS }).default ?? PptxGenJS) as typeof PptxGenJS;
  const p = new Pptx(), size = sizeOf(d), t = THEME[d.theme];
  p.defineLayout({ name: "aevos", width: size.w, height: size.h });
  p.layout = "aevos";
  p.title = d.title;
  p.author = /^\[/.test(d.by) ? "" : d.by.split(" · ")[0].trim();
  p.company = "";
  p.theme = { headFontFace: t.head, bodyFontFace: BODY };
  // the title is a real title: PowerPoint and Google Slides list the slides by it, and a screen reader finds it
  // (a title sits where its layout says, so there is one layout for each place a title can be)
  const masters = new Map<string, string>();
  const master = (s: Extract<Shape, { k: "text" }> | undefined, bg: string): string => {
    const key = JSON.stringify([s && [s.x, s.y, s.w, s.h, s.size, s.color, s.valign, s.align], bg]), had = masters.get(key);
    if (had) return had;
    const name = `Aevos ${masters.size + 1}`;
    p.defineSlideMaster({ title: name, background: { color: bg }, objects: s ? [{ placeholder: { options: { name: "title", type: "title", x: s.x, y: s.y, w: s.w, h: s.h, fontFace: s.font, fontSize: s.size, color: s.color, bold: true, align: s.align ?? "left", valign: s.valign ?? "top", margin: 0 }, text: "" } }] : [] });
    masters.set(key, name);
    return name;
  };
  const words = (l: Run[], o: PptxGenJS.TextPropsOptions): Props => l.map((r) => ({ text: r.text, options: { ...o, bold: !!(r.b || o.bold), italic: !!r.i, ...(r.spot ? { highlight: "FFE633", color: "111111", bold: true } : {}) } }));
  for (let i = 0; i < deckPages(d); i++) {
    const l = layoutSlide(d, i), sl = p.addSlide({ masterName: master(l.shapes.find((s): s is Extract<Shape, { k: "text" }> => s.k === "text" && !!s.title), l.bg) });
    for (const s of l.shapes) {
      const box = { x: s.x, y: s.y, w: s.w, h: s.h };
      if (s.k === "rect") sl.addShape(s.round ? "roundRect" : "rect", { ...box, fill: { color: s.fill }, line: { type: "none" }, ...(s.round ? { rectRadius: s.round } : {}) });
      else if (s.k === "oval") sl.addShape("ellipse", { ...box, fill: { color: s.fill }, line: { type: "none" } });
      else if (s.k === "line") sl.addShape("line", { ...box, line: { color: s.color, width: s.width, ...(s.arrow ? { endArrowType: "triangle" } : {}) } });
      else if (s.k === "pic") {
        const b = Buffer.from(s.src.slice(s.src.indexOf(",") + 1), "base64"), z = picSize(b);
        if (!z) continue;
        const k = Math.min(s.w / z.w, s.h / z.h), w = z.w * k, h = z.h * k;
        sl.addImage({ data: s.src.replace(/^data:/, ""), x: s.x + (s.w - w) / 2, y: s.y + (s.h - h) / 2, w, h });
      } else if (s.k === "chart") {
        const c = s.chart, many = c.series.length > 1, kind = c.type === "pie" ? p.ChartType.pie : c.type === "line" ? p.ChartType.line : p.ChartType.bar;
        const fmt = c.unit === "$" ? '"$"#,##0.##' : c.unit ? `#,##0.##"${/^\p{L}/u.test(c.unit) ? " " : ""}${c.unit.replace(/"/g, "")}"` : "#,##0.##";
        sl.addChart(kind, c.series.map((x, k) => ({ name: x.name || `Series ${k + 1}`, labels: c.labels, values: x.values })), {
          ...box,
          chartColors: c.type === "pie" ? [...t.colors, ...t.colors.map((x) => mix(x, "FFFFFF", 0.45)), ...t.colors.map((x) => mix(x, "000000", 0.35))].slice(0, Math.max(1, c.labels.length)) : t.colors.slice(0, c.series.length),
          catAxisLabelFontSize: s.size, valAxisLabelFontSize: s.size, catAxisLabelColor: t.ink, valAxisLabelColor: t.soft, catAxisLabelFontFace: BODY, valAxisLabelFontFace: BODY, valAxisLabelFormatCode: fmt,
          valGridLine: { color: mix(t.soft, t.bg, 0.8), size: 0.75 }, catGridLine: { style: "none" }, valAxisLineShow: false,
          barDir: "col", barGapWidthPct: 45, lineSize: 2.5, lineDataSymbolSize: 7,
          showLegend: many || c.type === "pie", legendPos: c.type === "pie" ? "r" : "t", legendFontSize: s.size, legendColor: t.ink, legendFontFace: BODY,
          showValue: c.type === "bar" && !many && c.labels.length <= 10, dataLabelFontSize: s.size, dataLabelColor: c.type === "pie" ? "FFFFFF" : t.ink, dataLabelFormatCode: c.type === "pie" ? "0%" : fmt, ...(c.type === "bar" ? { dataLabelPosition: "outEnd" } : {}),
          showPercent: c.type === "pie", ...(c.type === "pie" ? { showLeaderLines: false } : {}),
        } as PptxGenJS.IChartOpts);
      } else if (s.k === "table")
        sl.addTable(
          s.rows.map((r, n) => r.map((c) => ({ text: words(runs(c), { fontSize: s.size, fontFace: BODY, color: n ? t.ink : t.onDark, bold: !n }) as unknown as string, options: { fill: { color: n ? (n % 2 ? t.bg : t.panel) : t.dark }, valign: "middle" as const, border: [{ type: "none" as const }, { type: "none" as const }, { type: "solid" as const, pt: 0.75, color: mix(t.soft, t.bg, 0.7) }, { type: "none" as const }], margin: [s.pad, 0.12, s.pad, 0.12] as [number, number, number, number] } }))),
          { x: s.x, y: s.y, w: s.w, colW: s.widths }
        );
      else if (s.k === "text") {
        const props: Props = s.paras.flatMap((para: Para, n) => {
          const own = words(para.runs.length ? para.runs : [{ text: "" }], { fontSize: Math.round((para.size ?? 1) * s.size), fontFace: s.font, color: para.color ?? s.color, bold: para.bold ?? !!s.bold });
          const wrap: PptxGenJS.TextPropsOptions = { ...(para.bullet === true ? { bullet: { indent: Math.round((para.size ?? 1) * s.size * 1.25) } } : typeof para.bullet === "number" ? { bullet: { type: "number", indent: Math.round((para.size ?? 1) * s.size * 1.25) } } : {}), ...(n ? { paraSpaceBefore: Math.round((para.gap ?? 0.5) * s.size) } : {}) };
          return own.map((x, k) => ({ ...x, options: { ...x.options, ...wrap, ...(k === own.length - 1 && n < s.paras.length - 1 ? { breakLine: true } : {}) } }));
        });
        sl.addText(props, { ...box, margin: 0, align: s.align ?? "left", valign: s.valign ?? "top", fit: "none", ...(s.title ? { placeholder: "title" } : {}) });
      }
    }
    if (l.notes) sl.addNotes(l.notes);
  }
  return tidyZip((await p.write({ outputType: "nodebuffer" })) as Buffer);
}
