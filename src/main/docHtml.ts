// How a document and a slide look, once: the lines of a page with their sizes and spacing (the Word file is built from the same
// lines, docxFile.ts), and both of them as HTML for the chat, for the big page and for the PDF. Every word is escaped here, so
// nothing in a document can ever act as code. Pure (tests/docHtml.test.ts).
import { citeList } from "./paperFormat";
import { deckPages, layoutSlide, type Bit, mix, sizeOf, THEME, type Shape } from "./deckLayout";
import { bare, before, gone, lastName, runs, withUnit, type Block, type Chart, type Deck, type Doc, type Run } from "./docShape";
import { wordDiff } from "./paperDiff";

// ---------- the lines of a document ----------
export type DocLine = {
  k: "text" | "table" | "chart" | "pic" | "rule" | "code";
  runs: Run[];
  right?: Run[];
  align?: "left" | "center" | "right";
  size: number; // points
  bold?: boolean;
  italic?: boolean;
  lead: number; // line spacing: 1, 1.15, 2
  before?: number; // points
  after?: number;
  first?: number; // inches
  left?: number;
  hang?: number;
  bullet?: string;
  under?: boolean; // a thin line under it
  color?: string;
  breakBefore?: boolean;
  keep?: boolean; // never the last thing on a page
  spans?: number[][];
  rows?: string[][];
  chart?: Chart;
  src?: string;
  path?: string;
  /** several spots on one line (the contact line of a resume) */
  parts?: string[];
  /** which block this is, or -1 for what is made from the rest (sources, titles) */
  block: number;
};
export type Sheet = { font: string; margin: number; /** what stands at the top right of every page, before the number. null: no number there */ top: string | null; /** the number at the bottom instead */ foot: boolean; /** not on the first page */ skipFirst: boolean; lines: DocLine[] };
const ACADEMIC = new Set(["MLA", "APA", "Chicago"]);
export function sheetOf(d: Doc): Sheet {
  const L: DocLine[] = [], paper = ACADEMIC.has(d.look), lead = paper ? 2 : d.look === "resume" ? 1.1 : d.look === "letter" ? 1.1 : 1.25;
  const size = paper || d.look === "letter" || d.look === "own" ? 12 : d.look === "resume" ? 10.5 : 11, font = paper || d.look === "letter" || d.look === "own" ? "Times New Roman" : "Arial";
  const put = (text: string, o: Partial<DocLine> & { block: number }) => L.push({ k: "text", runs: runs(text), size, lead, ...o });
  const head = (align: "left" | "center") => d.head.forEach((h, i) => put(h, { align, block: -1, path: `head.${i}` }));
  if (d.look === "MLA") (head("left"), put(d.title, { align: "center", block: -1, path: "title", keep: true }));
  else if (d.look === "APA" || d.look === "Chicago") {
    // the title page, then the paper on its own page
    put(d.title, { align: "center", bold: d.look === "APA", before: d.look === "APA" ? 110 : 170, after: d.look === "APA" ? 24 : 120, block: -1, path: "title" });
    head("center");
    if (d.look === "APA") put(d.title, { align: "center", bold: true, breakBefore: true, keep: true, block: -1, path: "title" });
  } else if (d.look === "resume") {
    put(d.title, { align: "center", size: 20, bold: true, lead: 1.1, after: 3, block: -1, path: "title" });
    if (d.head.length) put(d.head.join("  |  "), { align: "center", size: 10, after: 6, block: -1, parts: d.head });
  } else if (d.look === "letter") d.head.forEach((h, i) => put(h, { after: i === d.head.length - 1 ? 14 : 0, block: -1, path: `head.${i}` }));
  else if (d.look === "plain") {
    put(d.title, { size: 20, bold: true, lead: 1.15, after: d.head.length ? 4 : 12, block: -1, path: "title", keep: true });
    d.head.forEach((h, i) => put(h, { size: 10.5, color: "555B66", after: i === d.head.length - 1 ? 14 : 0, block: -1, path: `head.${i}` }));
  }
  let n = 0, brk = d.look === "Chicago";
  const gap = paper ? 0 : d.look === "resume" ? 2 : 8;
  d.blocks.forEach((b, i) => {
    const o = { block: i, path: `blocks.${i}.text`, ...(brk && b.t !== "break" ? { breakBefore: true } : {}) };
    if (b.t !== "break") brk = false;
    if (b.t !== "num") n = 0;
    switch (b.t) {
      case "break": return void (brk = true);
      case "line": return void L.push({ k: "rule", runs: [], size, lead: 1, before: 4, after: 8, ...o });
      case "h1":
        if (d.look === "resume") return put(b.text.toUpperCase(), { ...o, size: 11, bold: true, before: 8, after: 3, under: true, keep: true });
        return put(b.text, paper ? { ...o, bold: true, align: d.look === "APA" ? "center" : "left", keep: true } : { ...o, size: 15, bold: true, before: 12, after: 5, keep: true });
      case "h2": return put(b.text, paper ? { ...o, bold: d.look !== "MLA", italic: d.look === "MLA", keep: true } : { ...o, size: size + 1.5, bold: true, before: 8, after: 4, keep: true });
      case "h3": return put(b.text, paper ? { ...o, bold: true, italic: true, keep: true } : { ...o, size: size + 0.5, bold: true, italic: false, before: 6, after: 3, keep: true });
      case "li": return put(b.text, { ...o, bullet: "•", left: 0.25 + (paper ? 0.25 : 0), hang: 0.25, after: paper ? 0 : d.look === "resume" ? 1 : 4 });
      case "num": return put(b.text, { ...o, bullet: `${++n}.`, left: 0.3 + (paper ? 0.2 : 0), hang: 0.3, after: paper ? 0 : 4 });
      case "quote": return put(b.text, { ...o, left: 0.5, after: gap, ...(paper ? {} : { italic: true }) });
      case "center": return put(b.text, { ...o, align: "center", after: gap });
      case "right": return put(b.text, { ...o, align: "right", after: gap });
      case "entry":
        put(b.text, { ...o, bold: true, before: 4, keep: true, ...(b.right ? { right: runs(b.right) } : {}) });
        if (b.sub) put(b.sub, { block: i, path: `blocks.${i}.sub`, italic: true, after: 1 });
        return;
      case "table":
        if (b.text) put(b.text, { ...o, bold: !paper, after: 3, keep: true, lead: paper ? 2 : 1.15 });
        return void L.push({ k: "table", runs: [], size: paper ? 11 : 10, lead: 1.1, after: 10, rows: b.rows, ...(b.spans ? { spans: b.spans } : {}), block: i, path: `blocks.${i}.rows` });
      case "chart":
      case "pic":
        L.push({ k: b.t, runs: [], size, lead: 1, before: 4, after: b.text ? 3 : 10, align: "center", block: i, keep: !!b.text, ...(b.chart ? { chart: b.chart } : {}), ...(b.src ? { src: b.src } : {}) });
        return void (b.text && put(b.text, { ...o, breakBefore: false, align: "center", size: size - 1, after: 10, lead: paper ? 2 : 1.15 }));
      case "code": return void L.push({ k: "code", runs: [{ text: b.text }], size: 9.5, lead: 1.25, after: 8, ...o });
      default: return put(b.text, { ...o, ...(paper ? { first: 0.5 } : { after: gap }) });
    }
  });
  if (d.cites?.length) {
    const style = d.look === "APA" ? "APA" : d.look === "Chicago" ? "Chicago" : "MLA", l = citeList(d.cites, style);
    // the name of the site or journal leans (MLA, Chicago); in APA it is the title of the page
    const lean = (c: string): Run[] => {
      const src = d.cites!.find((s) => c.includes(style === "APA" ? s.url : s.url.replace(/^https?:\/\//, ""))), name = (style === "APA" ? src?.title : src?.site)?.replace(/\s*\([^)]*\)/g, "").trim().replace(/[.,]$/, ""), from = style === "APA" ? 0 : c.indexOf('."') + 2, i = name ? c.indexOf(name, from) : -1;
      return i < 0 ? [{ text: c }] : [{ text: c.slice(0, i) }, { text: name!, i: true as const }, { text: c.slice(i + name!.length) }].filter((r) => r.text);
    };
    put(style === "APA" ? "References" : style === "Chicago" ? "References" : l.length === 1 ? "Work Cited" : "Works Cited", { align: paper ? "center" : "left", bold: style === "APA" || !paper, breakBefore: paper, before: paper ? 0 : 12, after: paper ? 0 : 5, block: -1, keep: true });
    for (const c of l) L.push({ k: "text", runs: lean(c), size: paper ? size : 10, lead, left: 0.5, hang: 0.5, after: paper ? 0 : 5, block: -1 });
  }
  return { font, margin: d.look === "resume" ? 0.75 : 1, top: d.look === "MLA" ? `${lastName(d.head)} ` : d.look === "APA" || d.look === "Chicago" ? "" : null, foot: d.look === "plain", skipFirst: d.look === "Chicago" || d.look === "plain", lines: L };
}

// ---------- as HTML ----------
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const css = (o: Record<string, string | number | undefined>) => Object.entries(o).flatMap(([k, v]) => (v === undefined || v === "" ? [] : [`${k}:${v}`])).join(";");
const FONT: Record<string, string> = { "Times New Roman": "'Times New Roman',Times,'Liberation Serif',serif", Arial: "Arial,Helvetica,'Liberation Sans',sans-serif", Georgia: "Georgia,Gelasio,'Times New Roman',serif", "Trebuchet MS": "'Trebuchet MS',Arial,sans-serif" };
export const runsHtml = (l: Run[]) => l.map((r) => { let t = esc(r.text).replace(/\n/g, "<br data-k>"); if (r.spot) t = `<mark class="mk-spot">${t}</mark>`; if (r.i) t = `<i>${t}</i>`; if (r.b) t = `<b>${t}</b>`; return t; }).join("");
const SAFE_PIC = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
/** What a spot is called, for someone who can't see the page. */
const NAMES: Record<string, string> = { title: "title", by: "name line", head: "name line", text: "text", right: "dates", sub: "line under it", number: "number", take: "main point", points: "point" };
export function spotName(path: string): string {
  const k = path.split("."), n = (i: number) => Number(k[i]) + 1;
  if (k[0] === "blocks") return k[2] === "rows" ? `Table, row ${n(3)}, column ${n(4)}` : `Paragraph ${n(1)}${k[2] === "text" ? "" : `, ${NAMES[k[2]] ?? k[2]}`}`;
  if (k[0] === "slides") return `Slide ${n(1)}, ${k[2] === "items" ? `point ${n(3)}${k[4] === "head" ? ", heading" : ""}` : k[2] === "cols" ? `column ${n(3)}, ${k[4] === "head" ? "heading" : `point ${n(5)}`}` : k[2] === "rows" ? `row ${n(3)}, column ${n(4)}` : NAMES[k[2]] ?? k[2]}`;
  return k[0] === "head" ? `Name line ${n(1)}` : (NAMES[k[0]] ?? k[0]).replace(/^./, (c) => c.toUpperCase());
}
const ownSpot = (path: string | undefined, edit: boolean) => (path ? ` data-p="${esc(path)}"${edit ? ` contenteditable="true" spellcheck="true" role="textbox" aria-label="${esc(spotName(path))}"` : ""}` : "");
/** The page itself, without its edges. `edit`: words can be typed over (the page asks for that). */
export function docHtml(d: Doc, o: { edit?: boolean; /** show what changed since then */ was?: Pick<Doc, "blocks"> & Partial<Pick<Doc, "title" | "head">> } = {}): string {
  const s = sheetOf(d), old = o.was ? before(o.was, d) : null, out = o.was ? gone(o.was, d) : null, told = new Set<number>();
  const cut = (l: Block[] = []) => l.map((b) => `<p class="mk-l" style="font-size:${s.font === "Arial" ? 11 : 12}pt;line-height:1.6"><del>${esc(b.rows ? b.rows.map((r) => r.join(" | ")).join("\n") : bare(b.text) || "(a chart or a picture)")}</del></p>`).join("");
  const mark = (a: string, b: string) => wordDiff(a, b).map((x) => (x.op === "=" ? esc(x.t) : x.op === "+" ? `<ins>${esc(x.t)}</ins>` : `<del>${esc(x.t)}</del>`)).join("");
  const words_ = (l: DocLine): string => {
    if (o.was && l.path && /^(?:title|head\.\d)$/.test(l.path)) { const a = l.path === "title" ? o.was.title : o.was.head?.[Number(l.path.slice(5))], b = l.runs.map((r) => r.text).join(""); return a !== undefined && bare(a) !== b ? mark(bare(a), b) : runsHtml(l.runs); }
    if (!old || l.block < 0 || l.path !== `blocks.${l.block}.text`) return runsHtml(l.runs);
    const w = old[l.block], now = l.runs.map((r) => r.text).join("");
    if (w && bare(w.text) === now) return runsHtml(l.runs);
    return w ? mark(bare(w.text), now) : `<ins>${runsHtml(l.runs)}</ins>`;
  };
  const own = (path?: string) => ownSpot(path, !!o.edit);
  const body = s.lines.map((l) => {
    const first = l.block >= 0 && !told.has(l.block) && !!told.add(l.block);
    return (first ? cut(out?.get(l.block)) : "") + one(l);
  });
  function one(l: DocLine): string {
    const st = { "font-size": `${l.size}pt`, "line-height": l.lead === 2 ? 2.3 : l.lead * 1.15, "margin-top": l.before ? `${l.before}pt` : undefined, "margin-bottom": l.after ? `${l.after}pt` : undefined, "text-align": l.align, "font-weight": l.bold ? 700 : undefined, "font-style": l.italic ? "italic" : undefined, "text-indent": l.first ? `${l.first}in` : l.hang ? `-${l.hang}in` : undefined, "padding-left": l.left ? `${l.left}in` : undefined, color: l.color ? `#${l.color}` : undefined, "border-bottom": l.under ? "0.75pt solid #222" : undefined };
    const cls = `class="mk-l${l.breakBefore ? " mk-break" : ""}${l.keep ? " mk-keep" : ""}"`;
    if (l.k === "rule") return `<hr class="mk-rule${l.breakBefore ? " mk-break" : ""}">`;
    if (l.k === "table") return `<table class="mk-table" style="${css({ "font-size": `${l.size}pt`, "margin-bottom": `${l.after}pt` })}">${(l.rows ?? []).map((r, i) => `<tr>${r.map((c, j) => l.spans && !(l.spans[i]?.[j] ?? 0) ? (j < (l.spans[i]?.length ?? 0) ? "<td></td>" : "") : `<${i ? "td" : "th"}${(l.spans?.[i][j] ?? 1) > 1 ? ` colspan="${l.spans![i][j]}"` : ""}${own(`${l.path}.${i}.${j}`)}>${old?.[l.block]?.rows && old[l.block]!.rows!.length === l.rows!.length && old[l.block]!.rows![i][j] !== undefined && old[l.block]!.rows![i][j] !== c ? mark(bare(old[l.block]!.rows![i][j]), bare(c)) : runsHtml(runs(c))}</${i ? "td" : "th"}>`).join("")}</tr>`).join("")}</table>`;
    if (l.k === "chart" && l.chart) return `<div ${cls} style="${css({ "margin-top": "4pt", "margin-bottom": `${l.after}pt`, "text-align": "center" })}">${chartSvg(l.chart, { w: 6, h: 3.3, size: 10 })}</div>`;
    if (l.k === "pic") return `<div ${cls} style="${css({ "margin-bottom": `${l.after}pt`, "text-align": "center" })}">${SAFE_PIC.test(l.src ?? "") ? `<img class="mk-pic" alt="" src="${l.src}">` : ""}</div>`;
    if (l.k === "code") return `<pre class="mk-code${l.breakBefore ? " mk-break" : ""}"${own(l.path)} style="font-size:${l.size}pt">${esc(l.runs[0].text)}</pre>`;
    const words = `<span${own(l.path)}>${words_(l)}</span>`;
    if (l.bullet) return `<p ${cls} style="${css(st)}"><span class="mk-dot" style="width:${l.hang}in">${l.bullet}</span>${words}</p>`;
    if (l.right) return `<p class="mk-l mk-two mk-keep" style="${css(st)}">${words}<span class="mk-right"${own(`blocks.${l.block}.right`)}>${runsHtml(l.right)}</span></p>`;
    return `<p ${cls} style="${css(st)}">${l.parts ? l.parts.map((t, i) => `<span${own(`head.${i}`)}>${runsHtml(runs(t))}</span>`).join("&nbsp; | &nbsp;") : words}</p>`;
  }
  return `<div class="mk-doc" style="font-family:${FONT[s.font].replace(/"/g, "'")}">${body.join("")}${cut(out?.get(d.blocks.length))}</div>`;
}

const nice = (max: number) => { const p = 10 ** Math.floor(Math.log10(max || 1)), f = (max || 1) / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
const short = (n: number) => (Math.abs(n) >= 1e9 ? `${+(n / 1e9).toFixed(1)}B` : Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : `${+n.toFixed(2)}`);
/** A chart, drawn. In PowerPoint it is a real chart; in a Word file it is this, as a picture. */
export function chartSvg(c: Chart, o: { w: number; h: number; size: number; colors?: string[]; ink?: string; soft?: string }): string {
  const W = o.w * 72, H = o.h * 72, f = o.size, col = (o.colors ?? THEME.ink.colors).map((x) => `#${x}`), ink = `#${o.ink ?? "14213D"}`, soft = `#${o.soft ?? "4A5670"}`, grid = `#${mix(o.soft ?? "4A5670", "FFFFFF", 0.8)}`;
  const unit = c.unit ?? "", tag = (n: number) => withUnit(short(n), unit), out: string[] = [];
  const say = (x: number, y: number, t: string, a: "start" | "middle" | "end" = "start", color = soft, size = f, extra = "") => out.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${a}" font-size="${size}" fill="${color}"${extra}>${esc(t)}</text>`);
  const wide = (t: string, size = f) => t.length * size * 0.52;
  if (c.type === "pie") {
    const v = c.series[0].values, sum = v.reduce((a, b) => a + b, 0), r = Math.min(H / 2 - 6, W * 0.24), cx = r + 8, cy = H / 2, pal = [...col, ...col.map((x) => `#${mix(x.slice(1), "FFFFFF", 0.45)}`), ...col.map((x) => `#${mix(x.slice(1), "000000", 0.35)}`)];
    let a = -Math.PI / 2;
    v.forEach((x, i) => {
      const e = a + (x / sum) * 2 * Math.PI, big = e - a > Math.PI ? 1 : 0;
      if (x / sum > 0.9999) out.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${pal[i % pal.length]}"/>`);
      else if (x > 0) out.push(`<path d="M${cx} ${cy}L${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}A${r} ${r} 0 ${big} 1 ${(cx + r * Math.cos(e)).toFixed(2)} ${(cy + r * Math.sin(e)).toFixed(2)}Z" fill="${pal[i % pal.length]}" stroke="#fff" stroke-width="1"/>`);
      a = e;
    });
    const step = Math.min(f * 1.9, (H - 8) / v.length), y0 = cy - (step * (v.length - 1)) / 2;
    c.labels.forEach((l, i) => { out.push(`<rect x="${cx + r + 24}" y="${(y0 + i * step - f * 0.7).toFixed(1)}" width="${f * 0.8}" height="${f * 0.8}" rx="2" fill="${pal[i % pal.length]}"/>`); say(cx + r + 24 + f * 1.4, y0 + i * step, `${l}  ${Math.round((v[i] / sum) * 1000) / 10}%`, "start", ink, Math.min(f, step * 0.8)); });
  } else {
    const all = c.series.flatMap((s) => s.values), hi = Math.max(0, ...all), lo = Math.min(0, ...all), step = nice((hi - lo) / 4.2), top = Math.ceil(hi / step) * step || step, bot = Math.floor(lo / step) * step;
    const many = c.series.length > 1, x0 = Math.max(...[top, bot, step].map((n) => wide(tag(n)))) + 14, y0 = many ? f * 2.2 : f * 0.9, n = c.labels.length, bw = (W - x0 - 6) / n;
    const turn = c.labels.some((l) => wide(l) > bw * 0.98), y1 = H - (turn ? Math.min(H * 0.32, Math.max(...c.labels.map((l) => wide(l.slice(0, 22)))) * 0.62 + f) : f * 1.9), y = (v: number) => y1 - ((v - bot) / (top - bot)) * (y1 - y0);
    if (many) { let x = x0; c.series.forEach((s, i) => { out.push(`<rect x="${x}" y="2" width="${f * 0.8}" height="${f * 0.8}" rx="2" fill="${col[i % col.length]}"/>`); say(x + f * 1.2, 2 + f * 0.75, s.name || `Series ${i + 1}`, "start", ink); x += f * 2.6 + wide(s.name || `Series ${i + 1}`); }); }
    for (let v = bot; v <= top + step / 1e6; v += step) { out.push(`<line x1="${x0}" x2="${W}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${Math.abs(v) < step / 1e6 ? soft : grid}" stroke-width="${Math.abs(v) < step / 1e6 ? 1 : 0.75}"/>`); say(x0 - 6, y(v) + f * 0.35, tag(Math.abs(v) < step / 1e6 ? 0 : v), "end"); }
    c.labels.forEach((l, i) => { const x = x0 + bw * (i + 0.5); turn ? say(x + 3, y1 + f * 1.2, l.length > 22 ? `${l.slice(0, 21)}…` : l, "end", ink, f, ` transform="rotate(-38 ${(x + 3).toFixed(1)} ${(y1 + f * 1.2).toFixed(1)})"`) : say(x, y1 + f * 1.4, l, "middle", ink); });
    if (c.type === "line") c.series.forEach((s, i) => { const p = s.values.map((v, k) => [x0 + bw * (k + 0.5), y(v)]); out.push(`<polyline fill="none" stroke="${col[i % col.length]}" stroke-width="2.25" stroke-linejoin="round" points="${p.map((q) => q.map((z) => z.toFixed(1)).join(",")).join(" ")}"/>`, ...p.map((q) => `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="3" fill="${col[i % col.length]}"/>`)); });
    else {
      const k = c.series.length, one = (bw * 0.72) / k;
      c.series.forEach((s, i) => s.values.forEach((v, j) => { const x = x0 + bw * j + bw * 0.14 + one * i, a = y(Math.max(0, v)), b = y(Math.min(0, v)); out.push(`<rect x="${x.toFixed(1)}" y="${a.toFixed(1)}" width="${(one * 0.94).toFixed(1)}" height="${Math.max(0.5, b - a).toFixed(1)}" rx="1.5" fill="${col[i % col.length]}"/>`); if (k === 1 && n <= 10) say(x + one * 0.47, v >= 0 ? a - 3 : b + f, tag(v), "middle", ink, f * 0.92); }));
    }
  }
  return `<svg class="mk-chart" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${o.w}in" height="${o.h}in" font-family="Arial,Helvetica,sans-serif">${out.join("")}</svg>`;
}

/** One slide as HTML. Sizes are parts of its own width, so it is the same slide at any size. */
export function slideHtml(d: Deck, index: number, o: { edit?: boolean } = {}): string {
  const { w: W, h: H } = sizeOf(d), l = layoutSlide(d, index), t = THEME[d.theme], x = (v: number) => `${((v / W) * 100).toFixed(3)}%`, y = (v: number) => `${((v / H) * 100).toFixed(3)}%`, pt = (v: number) => `${((v / 72 / W) * 100).toFixed(4)}cqw`;
  const own = (path?: string) => ownSpot(path, !!o.edit);
  /** words of one line that live in two places (a bold name, then what it means) */
  const bits = (l: Bit[]) => { const g: { path?: string; l: Bit[] }[] = []; for (const r of l) { const last = g.at(-1); if (last && last.path === r.path) last.l.push(r); else g.push({ path: r.path, l: [r] }); } return g.map((x) => `<span${own(x.path)}>${runsHtml(x.l)}</span>`).join(""); };
  const box = (s: Shape, more: Record<string, string | number | undefined> = {}) => css({ left: x(s.x), top: y(s.y), width: x(s.w), height: y(s.h), ...more });
  const one = (s: Shape): string => {
    if (s.k === "rect" || s.k === "oval") return `<i style="${box(s, { background: `#${s.fill}`, "border-radius": s.k === "oval" ? "50%" : s.round ? pt(s.round * 72) : undefined })}"></i>`;
    if (s.k === "line") return s.w ? `<i style="${box(s, { height: pt(s.width), background: `#${s.color}`, "margin-top": `-${pt(s.width / 2)}` })}">${s.arrow ? `<b style="${css({ "border-left": `${pt(9)} solid #${s.color}`, "border-top": `${pt(5)} solid transparent`, "border-bottom": `${pt(5)} solid transparent` })}"></b>` : ""}</i>` : `<i style="${box(s, { width: pt(s.width), background: `#${s.color}`, "margin-left": `-${pt(s.width / 2)}` })}"></i>`;
    if (s.k === "pic") return SAFE_PIC.test(s.src) ? `<img alt="" src="${s.src}" style="${box(s)}">` : "";
    if (s.k === "chart") return `<div class="mk-cb" style="${box(s)}">${chartSvg(s.chart, { w: s.w, h: s.h, size: s.size, colors: t.colors, ink: t.ink, soft: t.soft })}</div>`;
    if (s.k === "table") return `<table style="${box(s, { height: "auto", "font-size": pt(s.size), color: `#${t.ink}`, "font-family": FONT.Arial })}"><colgroup>${s.widths.map((w) => `<col style="width:${((w / s.w) * 100).toFixed(2)}%">`).join("")}</colgroup>${s.rows.map((r, i) => `<tr style="${css({ background: i ? (i % 2 ? undefined : `#${t.panel}`) : `#${t.dark}`, color: i ? undefined : `#${t.onDark}` })}">${r.map((c, j) => `<td${own(`${s.path}.${i}.${j}`)} style="border-color:#${mix(t.soft, t.bg, 0.7)};padding:${pt(s.pad * 72)} ${pt(0.12 * 72)}">${runsHtml(runs(c))}</td>`).join("")}</tr>`).join("")}</table>`;
    const paras = s.paras.map((p, i) => {
      const size = (p.size ?? 1) * s.size, hang = p.bullet !== undefined && p.bullet !== false;
      return `<p style="${css({ "font-size": pt(size), "margin-top": i ? pt((p.gap ?? 0.5) * s.size) : undefined, color: p.color ? `#${p.color}` : undefined, "font-weight": p.bold ? 700 : undefined, "padding-left": hang ? "1.25em" : undefined, "text-indent": hang ? "-1.25em" : undefined })}">${hang ? `<em>${p.bullet === true ? "•" : `${p.bullet}.`}</em>` : ""}${p.path ? `<span${own(p.path)}>${runsHtml(p.runs)}</span>` : bits(p.runs)}</p>`;
    });
    return `<div class="mk-t" style="${box(s, { color: `#${s.color}`, "font-family": FONT[s.font], "font-weight": s.bold ? 700 : undefined, "text-align": s.align, "justify-content": s.valign === "middle" ? "center" : s.valign === "bottom" ? "flex-end" : undefined })}">${paras.join("")}</div>`;
  };
  return `<div class="mk-slide" style="background:#${l.bg};aspect-ratio:${W}/${H}">${l.shapes.map(one).join("")}</div>`;
}
/** The rules both need, in the chat and in the PDF. */
export const LOOK_CSS = `
.mk-doc{color:#111;text-align:left}.mk-doc p{margin:0;overflow-wrap:break-word;white-space:pre-wrap}.mk-doc b{font-weight:700}.mk-doc i{font-style:italic}
.mk-doc ins{background:#d3f5dd;text-decoration:none}.mk-doc del{background:#fbdcdc;color:#8a3434}
.mk-spot{background:#ffe633;color:#111;font-weight:700;padding:0 .1em;border-radius:2px}
.mk-dot{display:inline-block;text-indent:0}.mk-two{display:flex;justify-content:space-between;gap:12pt}.mk-right{font-weight:400;white-space:nowrap}
.mk-rule{border:0;border-top:.75pt solid #999;margin:4pt 0 8pt}.mk-pic{max-width:100%;max-height:4.2in}
.mk-table{border-collapse:collapse;width:100%;line-height:1.3}.mk-table th,.mk-table td{border:.75pt solid #9aa0aa;padding:3pt 5pt;text-align:left;vertical-align:top;overflow-wrap:anywhere}.mk-table th{background:#eef0f4;font-weight:700}
.mk-code{font-family:Menlo,Consolas,'Liberation Mono',monospace;background:#f5f6f8;border-radius:4px;padding:8pt;white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 8pt;color:#111;line-height:1.45}
.mk-doc .mk-chart{max-width:100%;height:auto}
.mk-slide{position:relative;overflow:hidden;container-type:inline-size;width:100%;text-align:left}
.mk-slide>*{position:absolute;box-sizing:border-box;margin:0}.mk-slide>i{display:block}.mk-slide>i>b{position:absolute;right:0;top:50%;transform:translateY(-50%);width:0;height:0}
.mk-slide .mk-t{display:flex;flex-direction:column;line-height:1.2}.mk-slide p{margin:0;overflow-wrap:break-word;white-space:pre-wrap}.mk-slide p em{display:inline-block;width:1.25em;text-indent:0;font-style:normal}
.mk-slide img{object-fit:contain}.mk-slide .mk-cb svg{width:100%;height:100%;display:block}
.mk-slide table{border-collapse:collapse;table-layout:fixed;line-height:1.2}.mk-slide td{border-bottom:1px solid;overflow-wrap:anywhere;vertical-align:middle}.mk-slide tr:first-child td{font-weight:700}
`;
/** The whole thing as a page to print into a PDF. */
export function docPage(d: Doc): string {
  return `<!doctype html><meta charset="utf-8"><style>${LOOK_CSS}@page{size:Letter}html,body{margin:0;background:#fff}.mk-break{break-before:page}.mk-keep{break-after:avoid}.mk-l{orphans:2;widows:2}.mk-table tr,.mk-pic,.mk-chart{break-inside:avoid}</style><title>${esc(d.title)}</title>${docHtml(d)}`;
}
export function deckPage(d: Deck): string {
  const { w, h } = sizeOf(d), n = deckPages(d);
  return `<!doctype html><meta charset="utf-8"><style>${LOOK_CSS}@page{size:${w}in ${h}in;margin:0}html,body{margin:0}.pg{width:${w}in;height:${h}in;overflow:hidden;break-after:page}.pg:last-child{break-after:auto}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}</style><title>${esc(d.title)}</title>${Array.from({ length: n }, (_, i) => `<div class="pg">${slideHtml(d, i)}</div>`).join("")}`;
}
