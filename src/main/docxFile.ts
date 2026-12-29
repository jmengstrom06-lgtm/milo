// A document as a real Word file, from the same lines the page in the chat is drawn from (docHtml.ts): the running head with a
// live page number, double spacing, hanging indents, the yellow spots. (tests/docxFile.test.ts opens what comes out.)
import { AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, LineRuleType, Packer, PageBreak, PageNumber, Paragraph, ShadingType, Table, TableCell, TableRow, TabStopType, TextRun, WidthType, type IRunOptions } from "docx";
import { sheetOf, type DocLine } from "./docHtml";
import { runs as runsOf, withUnit, type Chart, type Doc, type Run } from "./docShape";

const tw = (inches: number) => Math.round(inches * 1440), pt = (points: number) => Math.round(points * 20);
export type Draw = (c: Chart) => Promise<{ png: Buffer; w: number; h: number } | null>;
/** A picture's own size, read from its first bytes. (pure) */
export function picSize(b: Buffer): { w: number; h: number; type: "png" | "jpg" } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: "png" };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8)
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), type: "jpg" };
      i += 2 + b.readUInt16BE(i + 2);
    }
  return null;
}
export async function docxFile(d: Doc, draw: Draw = async () => null): Promise<Buffer> {
  const s = sheetOf(d), wide = 8.5 - 2 * s.margin;
  const run = (r: Run, l: Pick<DocLine, "size" | "bold" | "italic" | "color">): TextRun[] =>
    r.text.split("\n").map((text, i) => new TextRun({ text, ...(i ? { break: 1 } : {}), font: s.font, size: Math.round(l.size * 2), bold: !!(r.b || l.bold || r.spot), italics: !!(r.i || l.italic), ...(l.color ? { color: l.color } : {}), ...(r.spot ? { highlight: "yellow" } : {}) } as IRunOptions));
  const spacing = (l: DocLine) => ({ before: pt(l.before ?? 0), after: pt(l.after ?? 0), line: Math.round(240 * l.lead), lineRule: LineRuleType.AUTO });
  const align = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT };
  const picture = (png: Buffer, w: number, h: number, type: "png" | "jpg") => { const k = Math.min(1, (wide * 96) / w, (5.5 * 96) / h); return new ImageRun({ type, data: png, transformation: { width: Math.round(w * k), height: Math.round(h * k) } }); };
  const out: (Paragraph | Table)[] = [];
  for (const l of s.lines) {
    const block = d.blocks[l.block], base = { spacing: spacing(l), ...(l.breakBefore ? { pageBreakBefore: true } : {}), ...(l.keep ? { keepNext: true } : {}), ...(l.align && l.align !== "left" ? { alignment: align[l.align] } : {}) };
    if (l.k === "rule") out.push(new Paragraph({ ...base, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "999999", space: 1 } }, children: [] }));
    else if (l.k === "table" && l.rows) {
      const n = l.rows[0].length, edge = { style: BorderStyle.SINGLE, size: 4, color: "9AA0AA" };
      out.push(
        new Table({
          width: { size: tw(wide), type: WidthType.DXA },
          columnWidths: Array<number>(n).fill(Math.floor(tw(wide) / n)),
          rows: l.rows.map((r, i) => new TableRow({ tableHeader: i === 0, cantSplit: true, children: r.map((c) => new TableCell({ width: { size: Math.floor(tw(wide) / n), type: WidthType.DXA }, borders: { top: edge, bottom: edge, left: edge, right: edge }, margins: { top: 50, bottom: 50, left: 100, right: 100 }, ...(i ? {} : { shading: { type: ShadingType.CLEAR, color: "auto", fill: "EEF0F4" } }), children: [new Paragraph({ spacing: { line: 260 }, children: runsOf(c).flatMap((x) => run(x, { size: l.size, bold: i === 0 })) })] })) })),
        }),
        new Paragraph({ spacing: { before: 0, after: pt(l.after ?? 0), line: 120 }, children: [] })
      );
    } else if (l.k === "chart" && l.chart) {
      const p = await draw(l.chart).catch(() => null);
      out.push(new Paragraph({ ...base, children: p ? [picture(p.png, p.w, p.h, "png")] : l.chart.series.flatMap((x) => [new TextRun({ text: `${x.name ? `${x.name}: ` : ""}${l.chart!.labels.map((n, i) => `${n} ${withUnit(String(x.values[i]), l.chart!.unit)}`).join(", ")}`, font: s.font, size: 20 })]) }));
    } else if (l.k === "pic" && l.src) {
      const png = Buffer.from(l.src.slice(l.src.indexOf(",") + 1), "base64"), size = picSize(png);
      if (size) out.push(new Paragraph({ ...base, children: [picture(png, size.w, size.h, size.type)] }));
    } else if (l.k === "code") {
      for (const [i, t] of l.runs[0].text.split("\n").entries()) out.push(new Paragraph({ spacing: { line: 260 }, ...(i === 0 && l.breakBefore ? { pageBreakBefore: true } : {}), shading: { type: ShadingType.CLEAR, color: "auto", fill: "F5F6F8" }, children: [new TextRun({ text: t, font: "Courier New", size: Math.round(l.size * 2) })] }));
      out.push(new Paragraph({ children: [] }));
    } else {
      const heading = block && l.path === `blocks.${l.block}.text` ? { h1: HeadingLevel.HEADING_1, h2: HeadingLevel.HEADING_2, h3: HeadingLevel.HEADING_3 }[block.t as "h1"] : undefined;
      const words = l.runs.flatMap((r) => run(r, l)), tab = (t: string) => new TextRun({ text: `${t}\t`, font: s.font, size: Math.round(l.size * 2), bold: !!l.bold });
      out.push(
        new Paragraph({
          ...base,
          ...(heading ? { heading } : {}),
          ...(l.left || l.hang || l.first ? { indent: { left: tw(l.left ?? 0), ...(l.hang ? { hanging: tw(l.hang) } : {}), ...(l.first ? { firstLine: tw(l.first) } : {}) } } : {}),
          ...(l.right ? { tabStops: [{ type: TabStopType.RIGHT, position: tw(wide) }] } : l.bullet ? { tabStops: [{ type: TabStopType.LEFT, position: tw(l.left ?? 0) }] } : {}),
          ...(l.under ? { border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "222222", space: 1 } } } : {}),
          children: [...(l.bullet ? [tab(l.bullet)] : []), ...words, ...(l.right ? [new TextRun({ text: "\t" }), ...l.right.flatMap((r) => run(r, { size: l.size }))] : [])],
        })
      );
    }
  }
  const number = (before: string) => new Paragraph({ alignment: AlignmentType.RIGHT, children: [...runsOf(before).flatMap((r) => run(r, { size: 12 })), new TextRun({ font: s.font, size: 24, children: [PageNumber.CURRENT] })] });
  const foot = new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ font: s.font, size: 18, color: "777777", children: [PageNumber.CURRENT] })] });
  // headings keep the look they were given here, not Word's blue
  const plain = { run: { font: s.font, color: "000000" }, paragraph: {} };
  const doc = new Document({
    title: d.title,
    lastModifiedBy: /^\[/.test(d.head[0] ?? "[") || d.look === "letter" ? "" : d.head[0].split(" · ")[0],
    creator: /^\[/.test(d.head[0] ?? "[") || d.look === "letter" ? "" : d.head[0].split(" · ")[0],
    styles: { default: { document: { run: { font: s.font, size: 24 } }, heading1: plain, heading2: plain, heading3: plain } },
    sections: [
      {
        properties: { titlePage: s.skipFirst, page: { size: { width: tw(8.5), height: tw(11) }, margin: { top: tw(s.margin), bottom: tw(s.margin), left: tw(s.margin), right: tw(s.margin), header: tw(0.5), footer: tw(0.5) } } },
        ...(s.top !== null ? { headers: { default: new Header({ children: [number(s.top)] }), ...(s.skipFirst ? { first: new Header({ children: [new Paragraph({ children: [] })] }) } : {}) } } : {}),
        ...(s.foot ? { footers: { default: new Footer({ children: [foot] }), first: new Footer({ children: [new Paragraph({ children: [] })] }) } } : {}),
        children: out.length ? out : [new Paragraph({ children: [new PageBreak()] })],
      },
    ],
  });
  return Packer.toBuffer(doc);
}
