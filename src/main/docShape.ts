// What a document and a set of slides are, as Milo makes them in Aevos: plain data, kept in the Library like everything else.
// The page in the chat, the Word file, the PowerPoint, the PDF and the Google copy are all drawn from this one thing, so what a
// student sees is what they hand in. Pure: no Electron, no network (tests/docShape.test.ts).
import { countWords, type CiteSource } from "./paperFormat";

/** own: the student's Word file, which keeps its own look (docxPatch.ts); here only its words are shown */
export type Look = "MLA" | "APA" | "Chicago" | "plain" | "resume" | "letter" | "own" | "code";
export const LOOKS: Look[] = ["MLA", "APA", "Chicago", "plain", "resume", "letter", "own", "code"];
export type Chart = { type: "bar" | "line" | "pie"; labels: string[]; series: { name: string; values: number[] }[]; unit?: string };
export const BLOCKS = ["h1", "h2", "h3", "p", "li", "num", "quote", "center", "right", "entry", "table", "chart", "pic", "code", "line", "break"] as const;
export type BlockType = (typeof BLOCKS)[number];
export type Block = {
  t: BlockType;
  text: string;
  /** entry: what stands at the right edge (dates), and the line under it */
  right?: string;
  sub?: string;
  rows?: string[][];
  chart?: Chart;
  /** a picture the student added, as a small JPEG or PNG */
  src?: string;
  /** which paragraph of the student's own Word file this is (docxPatch.ts puts the words back there) */
  at?: number;
  /** own file: the second half of the paragraph before it, which they cut in two with Enter */
  cont?: true;
  /** own file, a table with merged cells: how many columns each real cell takes, 0 for one that is hidden under the one above */
  spans?: number[][];
};
export type Doc = {
  kind: string;
  look: Look;
  title: string;
  /** the lines over an MLA paper, or the title page of an APA one: name, instructor, class, date */
  head: string[];
  blocks: Block[];
  cites?: CiteSource[];
  /** a code file's ending: "py" */
  ext?: string;
  /** made from the student's own Word file: which one, so its formatting can be kept */
  from?: { id: string; name: string };
  say?: string;
  /** typed in by the student since the last change */
  hand?: true;
  /** how it was before the last change */
  was?: Omit<Doc, "was">;
};
export const SLIDES = ["title", "section", "points", "compare", "steps", "timeline", "number", "quote", "chart", "table", "picture", "sources"] as const;
export type SlideKind = (typeof SLIDES)[number];
export type Item = { head?: string; text: string };
export type Slide = {
  kind: SlideKind;
  title: string;
  sub?: string;
  items?: Item[];
  cols?: { head: string; points: string[] }[];
  number?: string;
  by?: string;
  chart?: Chart;
  rows?: string[][];
  src?: string;
  /** the one thing to say about a chart, a table or a picture */
  take?: string;
  /** what the student says out loud */
  notes?: string;
};
export const THEMES = ["ink", "purple", "forest", "clay", "ocean", "rose", "slate", "sun"] as const;
export type ThemeName = (typeof THEMES)[number];
export type Deck = { kind: "slides" | "poster" | "flyer"; title: string; theme: ThemeName; by: string; slides: Slide[]; say?: string; hand?: true; was?: Omit<Deck, "was"> };

// ---------- cleaning what comes in ----------
/** A spot only the student can fill: always yellow, in every format. */
export const SPOT = /\[(?:YOUR|ADD|CHECK|MILO DIDN'T)[^\]\n]{0,200}\]/g;
/** Long dashes are the first thing a professor reads as "a machine wrote this". */
export const noDash = (s: string) =>
  s.replace(/\s*\u2014\s*| \u2013 /g, (_m, at: number, all: string) => (RANGE_FROM.test(all.slice(Math.max(0, at - 24), at)) && RANGE_TO.test(all.slice(at + _m.length, at + _m.length + 24)) ? " - " : ", ")).replace(/, ,/g, ",").replace(/^, /gm, "");
/** "Aug 2023 – May 2024", "9 – 4", "June – Present": a dash between two times or two amounts means "to" or "minus", never a comma. */
const TIME = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Spring|Summer|Fall|Autumn|Winter|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)";
const RANGE_FROM = new RegExp(`(?:\\d(?:st|nd|rd|th|s|%|\\))?|\\d ?[AaPp]\\.?[Mm]\\.?|\\b${TIME}\\.?|(?:^|[\\s(=])(?!a$|I$|A$)[a-zA-Z])$`);
const RANGE_TO = new RegExp(`^(?:[$(]?\\.?\\d|${TIME}\\b|(?:[Pp]resent|[Nn]ow|[Tt]oday|[Cc]urrent|[Oo]ngoing|[Ee]xpected|[Nn]oon|[Mm]idnight)\\b|(?![aIA])[a-zA-Z](?:$|[\\s)=+*/^,.]))`);
const str = (v: unknown, n: number) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").slice(0, n);
const line = (v: unknown, n = 300) => str(v, n).replace(/\s+/g, " ").trim();
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", n: "ⁿ", x: "ˣ" };
const SUB: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", n: "ₙ", i: "ᵢ", x: "ₓ" };
const TEX: [RegExp, string][] = [
  [/\\(?:times|cdot)\b/g, "×"], [/\\div\b/g, "÷"], [/\\pm\b/g, "±"], [/\\(?:leq|le)\b/g, "≤"], [/\\(?:geq|ge)\b/g, "≥"], [/\\(?:neq|ne)\b/g, "≠"], [/\\approx\b/g, "≈"], [/\\infty\b/g, "∞"],
  [/\\(?:rightarrow|to)\b/g, "→"], [/\\Delta\b/g, "Δ"], [/\\alpha\b/g, "α"], [/\\beta\b/g, "β"], [/\\gamma\b/g, "γ"], [/\\theta\b/g, "θ"], [/\\lambda\b/g, "λ"], [/\\mu\b/g, "μ"], [/\\pi\b/g, "π"], [/\\rho\b/g, "ρ"], [/\\sigma\b/g, "σ"], [/\\Sigma\b|\\sum\b/g, "Σ"], [/\\int\b/g, "∫"], [/\\degree\b|\^\\circ\b/g, "°"],
];
/** Math as it is typed in Word: $x^2$ becomes x². Money ("$5 and $6") is left alone. */
export function plainMath(s: string): string {
  return s.replace(/\$\$?([^$\n]{1,200})\$\$?/g, (all, m: string) => {
    if (!/[\\^_={}]|^[a-zA-Z]$/.test(m) || /^\s|\s$/.test(m)) return all;
    let t = m;
    for (const [from, to] of TEX) t = t.replace(from, to);
    for (let i = 0; i < 4; i++) t = t.replace(/\\(?:d|t)?frac\{([^{}]*)\}\{([^{}]*)\}/g, (_x, a: string, b: string) => `${/[ +\-]/.test(a) ? `(${a})` : a}/${/[ +\-×]/.test(b) ? `(${b})` : b}`).replace(/\\sqrt\{([^{}]*)\}/g, (_x, a: string) => (a.length > 1 ? `√(${a})` : `√${a}`)).replace(/\\(?:text|mathrm|mathbf|bar|hat|vec)\{([^{}]*)\}/g, "$1");
    const small = (map: Record<string, string>, mark: string) => (_x: string, a: string, b: string) => { const v = a ?? b; return [...v].every((c) => map[c]) ? [...v].map((c) => map[c]).join("") : v.length > 1 ? `${mark}(${v})` : `${mark}${v}`; };
    t = t.replace(/\^(?:\{([^{}]*)\}|(\S))/g, small(SUP, "^")).replace(/_(?:\{([^{}]*)\}|(\S))/g, small(SUB, "_"));
    return t.replace(/\\(?:left|right|,|;|!|quad)/g, "").replace(/[{}]/g, "").replace(/\\([%$#&])/g, "$1").trim();
  });
}
/** What the AI wrote, before anything reads it: no long dashes, math as it is typed. Never used on the student's own words. */
export function tidy<T>(v: T): T {
  if (typeof v === "string") return noDash(plainMath(v)) as T;
  if (Array.isArray(v)) return v.map(tidy) as T;
  if (!v || typeof v !== "object" || (v as { t?: unknown }).t === "code") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "src" || k === "url" ? x : tidy(x)])) as T;
}
export const readRows = (v: unknown, wide = 12, long = 200): string[][] | undefined => {
  const rows = arr(v).slice(0, long).map((r) => arr(r).slice(0, wide).map((c) => line(c, 600))).filter((r) => r.some(Boolean));
  const w = Math.max(0, ...rows.map((r) => r.length));
  return rows.length && w ? rows.map((r) => [...r, ...Array<string>(w - r.length).fill("")]) : undefined;
};
/** Numbers that can be drawn, or nothing: a chart with a hole in it says something that isn't so. */
/** "$", "%", "ms": beside a number. A whole word ("words", "students") belongs in the title, not on every line of the chart. */
const unitOf = (v: unknown): string => { const u = line(v, 12); return /^[a-z]/i.test(u) && u.length > 4 ? "" : u; };
/** 12%, $12, 12 ms */
export const withUnit = (n: string, unit = ""): string => (unit === "$" ? `${n[0] === "-" ? "-" : ""}$${n.replace(/^-/, "")}` : /^[\p{L}]/u.test(unit) ? `${n} ${unit}` : `${n}${unit}`);
export function readChart(v: unknown): Chart | undefined {
  const c = obj(v), labels = arr(c.labels).slice(0, 24).map((l) => line(l, 60));
  if (labels.length < 2) return undefined;
  const series = arr(c.series).slice(0, 4).flatMap((s) => {
    const values = arr(obj(s).values).slice(0, labels.length).map((x) => (typeof x === "string" ? Number(x.replace(/[,$%\s]/g, "") || NaN) : Number(x)));
    return values.length === labels.length && values.every(Number.isFinite) ? [{ name: line(obj(s).name, 60), values }] : [];
  });
  if (!series.length) return undefined;
  const type = c.type === "line" || c.type === "pie" ? c.type : "bar";
  if (type === "pie" && (series[0].values.some((x) => x < 0) || series[0].values.reduce((a, b) => a + b, 0) <= 0)) return { type: "bar", labels, series: [series[0]], ...(unitOf(c.unit) ? { unit: unitOf(c.unit) } : {}) };
  return { type, labels, series: type === "pie" ? [series[0]] : series, ...(unitOf(c.unit) ? { unit: unitOf(c.unit) } : {}) };
}
const PIC = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
/** `pics`: the pictures the student added, which he may only call by name ("pic1"). */
export function readBlock(v: unknown, pics: Record<string, string> = {}): Block | null {
  const b = obj(v), t = (BLOCKS as readonly string[]).includes(String(b.t)) ? (b.t as BlockType) : null;
  if (!t) return null;
  const at = typeof b.at === "number" && b.at >= 0 ? { at: Math.floor(b.at) } : {};
  if (t === "break" || t === "line") return { t, text: "" };
  if (t === "code") return { t, text: str(b.text, 60_000).replace(/\s+$/, "") };
  if (t === "table") {
    // (a table of the student's own file is kept to the letter: what is compared with the file later has to be the file's)
    const rows = "at" in at ? (arr(b.rows).every((r) => Array.isArray(r) && r.every((c) => typeof c === "string")) && arr(b.rows).length ? (b.rows as string[][]) : undefined) : readRows(b.rows);
    const spans = "at" in at && rows && arr(b.spans).length === rows.length && arr(b.spans).every((r) => Array.isArray(r) && r.every((n) => Number.isInteger(n) && n >= 0 && n < 64)) ? { spans: b.spans as number[][] } : {};
    return rows ? { t, text: line(b.text), rows, ...at, ...spans } : null;
  }
  if (t === "chart") {
    const chart = readChart(b.chart);
    return chart ? { t, text: line(b.text), chart } : null;
  }
  if (t === "pic") {
    const src = typeof b.src === "string" ? pics[b.src] ?? (PIC.test(b.src) ? b.src : "") : "";
    return src ? { t, text: line(b.text), src } : null;
  }
  if ("at" in at) { const own = str(b.text, 2_000_000).trim(); return own ? { t, text: own, ...at } : null; }
  if (b.cont === true) { const own = str(b.text, 2_000_000).trim(); return own ? { t, text: own, cont: true } : null; }
  const text = str(b.text, 12_000).replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
  if (!text) return null;
  if (t === "entry") return { t, text, ...(line(b.right, 80) ? { right: line(b.right, 80) } : {}), ...(line(b.sub) ? { sub: line(b.sub) } : {}) };
  return { t, text, ...at };
}
const readCites = (v: unknown): CiteSource[] => arr(v).slice(0, 60).flatMap((s) => { const o = obj(s), url = str(o.url, 1000); return /^https?:\/\//.test(url) ? [{ title: line(o.title), url, ...(line(o.author) ? { author: line(o.author) } : {}), ...(line(o.site) ? { site: line(o.site) } : {}), ...(line(o.date, 40) ? { date: line(o.date, 40) } : {}) }] : []; });
/** A document from anywhere (the AI, the disk, another Mac), checked. null: there is nothing in it. */
export function readDoc(v: unknown, pics: Record<string, string> = {}): Doc | null {
  const d = obj(v), look = LOOKS.includes(d.look as Look) ? (d.look as Look) : "plain";
  const blocks = arr(d.blocks).slice(0, look === "own" ? 50_000 : 1500).flatMap((b) => readBlock(b, pics) ?? []);
  if (!blocks.length) return null;
  const from = obj(d.from), cites = readCites(d.cites), was = d.was ? readDoc({ ...obj(d.was), was: undefined }, pics) : null, ext = str(d.ext, 8).toLowerCase().replace(/[^a-z0-9]/g, "");
  return {
    kind: line(d.kind, 40) || "document",
    look,
    title: line(d.title, 200) || "Untitled",
    head: arr(d.head).slice(0, 8).map((x) => line(x, 160)).filter(Boolean),
    blocks,
    ...(cites.length ? { cites } : {}),
    ...(look === "code" ? { ext: ext || "txt" } : {}),
    ...(typeof from.id === "string" && from.id ? { from: { id: from.id.slice(0, 80), name: line(from.name, 200) } } : {}),
    ...(line(d.say, 600) ? { say: line(d.say, 600) } : {}),
    ...(d.hand === true ? { hand: true as const } : {}),
    ...(was ? { was } : {}),
  };
}
export function readSlide(v: unknown, pics: Record<string, string> = {}): Slide | null {
  const s = obj(v), kind = (SLIDES as readonly string[]).includes(String(s.kind)) ? (s.kind as SlideKind) : "points";
  const items = arr(s.items).slice(0, kind === "sources" ? 14 : 8).flatMap((i) => (typeof i === "string" ? (line(i) ? [{ text: line(i, 600) }] : []) : line(obj(i).text) || line(obj(i).head) ? [{ ...(line(obj(i).head, 120) ? { head: line(obj(i).head, 120) } : {}), text: line(obj(i).text, 600) }] : []));
  const cols = arr(s.cols).slice(0, 3).flatMap((c) => { const points = arr(obj(c).points).slice(0, 7).map((p) => line(p)).filter(Boolean); return points.length || line(obj(c).head) ? [{ head: line(obj(c).head, 120), points }] : []; });
  const chart = readChart(s.chart), rows = readRows(s.rows, 7, 12), src = typeof s.src === "string" ? pics[s.src] ?? (PIC.test(s.src) ? s.src : "") : "";
  const out: Slide = {
    kind,
    title: line(s.title, 200),
    ...(line(s.sub) ? { sub: line(s.sub) } : {}),
    ...(items.length ? { items } : {}),
    ...(cols.length ? { cols } : {}),
    ...(line(s.number, 24) ? { number: line(s.number, 24) } : {}),
    ...(line(s.by, 120) ? { by: line(s.by, 120) } : {}),
    ...(chart ? { chart } : {}),
    ...(rows ? { rows } : {}),
    ...(src ? { src } : {}),
    ...(line(s.take, 400) ? { take: line(s.take, 400) } : {}),
    ...(str(s.notes, 3000).trim() ? { notes: str(s.notes, 3000).trim() } : {}),
  };
  // a kind without what it is made of is shown as what it does have
  const has = { title: !!out.title, section: !!out.title, points: !!items.length, compare: cols.length > 1, steps: items.length > 1, timeline: items.length > 1, number: !!out.number, quote: !!(out.sub || items.length), chart: !!chart, table: !!rows, picture: !!src, sources: !!items.length }[kind];
  if (has) return out;
  const kindOf: SlideKind | null = items.length ? "points" : cols.length > 1 ? "compare" : chart ? "chart" : rows ? "table" : src ? "picture" : out.title ? "section" : null;
  return kindOf ? { ...out, kind: kindOf } : null;
}
export function readDeck(v: unknown, pics: Record<string, string> = {}): Deck | null {
  const d = obj(v), kind = d.kind === "poster" || d.kind === "flyer" ? d.kind : "slides";
  const slides = arr(d.slides).slice(0, 60).flatMap((s) => readSlide(s, pics) ?? []);
  if (!slides.length) return null;
  const was = d.was ? readDeck({ ...obj(d.was), was: undefined }, pics) : null;
  return {
    kind,
    title: line(d.title, 200) || slides[0].title || "Untitled",
    theme: (THEMES as readonly string[]).includes(String(d.theme)) ? (d.theme as ThemeName) : "ink",
    by: line(d.by, 200),
    slides,
    ...(line(d.say, 600) ? { say: line(d.say, 600) } : {}),
    ...(d.hand === true ? { hand: true as const } : {}),
    ...(was ? { was } : {}),
  };
}

// ---------- the words in it ----------
export type Run = { text: string; b?: true; i?: true; spot?: true };
/** **bold**, *italic* and the yellow spots. A lone star is a star. */
export function runs(s: string): Run[] {
  const out: Run[] = [];
  const put = (text: string, f: Omit<Run, "text">) => {
    let from = 0;
    for (const m of text.matchAll(SPOT)) {
      if (m.index! > from) out.push({ text: text.slice(from, m.index), ...f });
      out.push({ text: m[0], ...f, spot: true });
      from = m.index! + m[0].length;
    }
    if (from < text.length) out.push({ text: text.slice(from), ...f });
  };
  let from = 0;
  for (const m of s.matchAll(/\*\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*\*|\*\*(?=\S)((?:[^*\n]|\*(?!\*))+?)(?<=\S)\*\*|(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])/g)) {
    put(s.slice(from, m.index), {});
    if (m[1] !== undefined) put(m[1], { b: true, i: true });
    else if (m[2] !== undefined) for (const r of runs(m[2])) out.push({ ...r, b: true });
    else put(m[3], { i: true });
    from = m.index! + m[0].length;
  }
  put(s.slice(from), {});
  return out;
}
export const bare = (s: string) => runs(s).map((r) => r.text).join("");
export const deckWords = (d: Deck): string =>
  d.slides
    .map((s, i) => [`Slide ${i + 1}: ${s.title}`, s.number, s.sub, ...(s.items ?? []).map((x) => `- ${x.head ? `${x.head}: ` : ""}${x.text}`), ...(s.cols ?? []).flatMap((c) => [`${c.head}:`, ...c.points.map((p) => `- ${p}`)]), ...(s.rows ?? []).map((r) => r.join(" | ")), s.chart ? chartWords(s.chart) : "", s.take, s.by, s.notes ? `(What to say: ${s.notes})` : ""].filter(Boolean).join("\n"))
    .join("\n\n");
export const chartWords = (c: Chart) => c.series.map((s) => `${s.name ? `${s.name}: ` : ""}${c.labels.map((l, i) => `${l} ${withUnit(String(s.values[i]), c.unit)}`).join(", ")}`).join("\n");
/** A document as text with simple marks: to copy, to search, to put in a note. */
export const docWords = (d: Doc): string =>
  [
    ...(d.look === "code" ? [] : [d.title]),
    ...d.blocks.map((b) => {
      if (b.t === "h1") return `# ${b.text}`;
      if (b.t === "h2") return `## ${b.text}`;
      if (b.t === "h3") return `### ${b.text}`;
      if (b.t === "li") return `- ${b.text}`;
      if (b.t === "num") return `1. ${b.text}`;
      if (b.t === "quote") return `> ${b.text}`;
      if (b.t === "entry") return [`**${bare(b.text)}**${b.right ? ` (${b.right})` : ""}`, b.sub].filter(Boolean).join("\n");
      if (b.t === "table") return [b.text, ...(b.rows ?? []).flatMap((r, i) => [`| ${r.map((c) => c.replace(/\|/g, "/")).join(" | ")} |`, ...(i ? [] : [`|${" --- |".repeat(r.length)}`])])].filter(Boolean).join("\n");
      if (b.t === "chart") return [b.text, b.chart ? chartWords(b.chart) : ""].filter(Boolean).join("\n");
      return b.text;
    }),
  ].filter(Boolean).join("\n\n");
/** The words a professor counts: the text itself, not the name block or the sources. */
export const docCount = (d: Doc) => countWords(d.blocks.filter((b) => !["chart", "pic", "code"].includes(b.t)).map((b) => [b.text, b.right, b.sub, ...(b.rows ?? []).flat()].filter(Boolean).join(" ")).join(" "));
/** The last name for the corner of an MLA page: only when it is known. */
export function lastName(head: string[]): string {
  const n = (head[0] ?? "").trim();
  return !/\s/.test(n) || /^\[/.test(n) ? "[YOUR LAST NAME]" : n.replace(/,?\s+(?:Jr|Sr|II|III|IV)\.?$/i, "").split(/\s+/).at(-1)!;
}
/** How many spots are still theirs to fill. */
export const spotsIn = (d: Doc | Deck): string[] => [...("blocks" in d ? [...(d.look === "MLA" && /\S/.test(d.head[0] ?? "") && !/^\[/.test(d.head[0]) ? [lastName(d.head)] : []), ...d.head, ...d.blocks.flatMap((b) => [b.text, b.right ?? "", b.sub ?? "", ...(b.rows ?? []).flat()])].join("\n") : `${d.by}\n${deckWords(d)}`).matchAll(SPOT)].map((m) => m[0]);

/** Words with simple marks (a note, an answer, a study guide) as a document. */
/** `cut`: told in a few words what didn't fit, so it is never left out without a word. */
export function docFromWords(title: string, words: string, o: Partial<Doc> = {}, cut?: (what: string) => void): Doc | null {
  const blocks: Block[] = [], l = words.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => (para.length && blocks.push({ t: "p", text: para.join(" ") }), (para = []));
  for (let i = 0; i < l.length; i++) {
    const s = l[i].trim();
    if (/^```/.test(s)) {
      flush();
      const code: string[] = [];
      for (i++; i < l.length && !/^\s*```/.test(l[i]); i++) code.push(l[i]);
      if (code.join("").trim()) blocks.push({ t: "code", text: code.join("\n") });
      continue;
    }
    if (/^\|.*\|$/.test(s)) {
      flush();
      const rows: string[][] = [];
      for (; i < l.length && /^\|.*\|$/.test(l[i].trim()); i++) if (!/^\|[\s:|-]+\|$/.test(l[i].trim())) rows.push(l[i].trim().slice(1, -1).split("|").map((c) => c.trim()));
      i--;
      const wide = Math.max(0, ...rows.map((r) => r.length));
      if (rows.length > 200) cut?.(`a table has ${rows.length} rows, and I kept the first 200`);
      if (wide > 12) cut?.(`a table has ${wide} columns, and I kept the first 12`);
      if (rows.length) blocks.push({ t: "table", text: "", rows });
      continue;
    }
    const h = s.match(/^(#{1,6})\s+(.+)$/), li = s.match(/^(?:[-*•]|\[[ x]\])\s+(.+)$/), num = s.match(/^\d{1,3}[.)]\s+(.+)$/), q = s.match(/^>\s?(.+)$/);
    if (!s) flush();
    else if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(s)) flush(), blocks.push({ t: "line", text: "" });
    else if (h) flush(), blocks.push({ t: h[1].length === 1 ? "h1" : h[1].length === 2 ? "h2" : "h3", text: h[2].replace(/\*\*/g, "") });
    else if (li) flush(), blocks.push({ t: "li", text: li[1] });
    else if (num) flush(), blocks.push({ t: "num", text: num[1] });
    else if (q) flush(), blocks.push({ t: "quote", text: q[1] });
    else if (/^\*\*[^*]+\*\*:?$/.test(s)) flush(), blocks.push({ t: "h3", text: s.replace(/\*\*/g, "").replace(/:$/, "") });
    else para.push(s);
  }
  flush();
  // the title said once more as the first line isn't said twice
  if (blocks[0]?.t === "h1" && bare(blocks[0].text).toLowerCase() === title.trim().toLowerCase()) blocks.shift();
  if (blocks.length > 1500) cut?.("it's very long, and I kept the first part");
  return readDoc({ kind: "document", look: "plain", title, head: [], blocks, ...o });
}

// ---------- changing it ----------
const omitWas = <T extends { was?: unknown }>(d: T): Omit<T, "was"> => { const { was: _w, ...rest } = d; return rest; };
export type DocOp = { op: string; n?: unknown; to?: unknown; after?: unknown; text?: unknown; block?: unknown; blocks?: unknown; look?: unknown; lines?: unknown };
/** The changes, on the document's own numbers (from 1, as he was shown it). What doesn't fit is left out. null: nothing changed. */
export function changeDoc(d: Doc, ops: DocOp[], pics: Record<string, string> = {}, /** one of them had no place to go */ skip: () => void = () => {}): Doc | null {
  // (what is taken out keeps its place until the end: "remove 2, add after 2" puts the new ones where 2 was)
  type Row = { n: number; b: Block; out?: true };
  const l: Row[] = d.blocks.map((b, i) => ({ n: i + 1, b }));
  let title = d.title, look = d.look, head = d.head;
  const num = (v: unknown) => Math.floor(Number(v)), at = (n: number) => l.findIndex((r) => r.n === n), there = (n: number) => l.findIndex((r) => r.n === n && !r.out);
  const many = (v: unknown) => arr(v).slice(0, 400).flatMap((x) => readBlock(x, pics) ?? []).filter((b) => d.look !== "own" || !["chart", "pic", "code"].includes(b.t)).map((b) => ({ n: 0, b: omitAt(b) }));
  // several "after 5" in a row stay in the order they were asked for
  const last = new Map<number, Row>();
  for (const o of ops.slice(0, 400)) {
    const n = num(o.n);
    if (o.op === "set") {
      const i = there(n), was = l[i]?.b;
      if (!was) { skip(); continue; }
      // (a table of their own file keeps its size and its blank rows: only what he changed is different)
      const said = obj(o.block), rows = arr(said.rows).map((r) => arr(r).map((c) => String(c ?? ""))), wide = Math.max(0, ...rows.map((r) => r.length));
      const b = o.block && was.at !== undefined && said.t === was.t ? readBlock(was.t === "table" ? { ...was, rows: rows.map((r) => [...r, ...Array<string>(wide - r.length).fill("")]), ...(rows.length === was.rows?.length && wide === was.rows[0].length ? {} : { spans: undefined }) } : { ...said, at: was.at }) : o.block ? readBlock(o.block, pics) : readBlock({ ...was, text: o.text }, pics);
      if (b) l[i] = { n, b: was.at !== undefined && b.t === was.t ? { ...b, at: was.at } : omitAt(b) };
    } else if (o.op === "remove") {
      const to = Math.max(n, num(o.to) || n), rows = l.filter((r) => r.n && r.n >= n && r.n <= to && !r.out);
      if (!rows.length) skip();
      for (const r of rows) r.out = true;
    } else if (o.op === "add") {
      const after = num(o.after) || 0, add = many(o.blocks), prev = last.get(after), i = prev ? l.indexOf(prev) : after ? at(after) : -1;
      if (!add.length || (after && i < 0)) { skip(); continue; }
      l.splice(i + 1, 0, ...add);
      last.set(after, add.at(-1)!);
    } else if (o.op === "move") {
      const i = there(n), to = num(o.after) || 0;
      if (to === n) continue;
      if (i < 0 || (to && at(to) < 0)) { skip(); continue; }
      const [r] = l.splice(i, 1);
      l.splice(to ? at(to) + 1 : 0, 0, r);
    } else if (o.op === "title" && line(o.text, 200)) title = line(o.text, 200);
    else if (o.op === "look" && LOOKS.includes(o.look as Look) && o.look !== "code" && o.look !== "own") look = o.look as Look;
    else if (o.op === "head") head = arr(o.lines).slice(0, 8).map((x) => line(x, 160)).filter(Boolean);
  }
  const next = readDoc({ ...d, title, look, head, blocks: l.filter((r) => !r.out).map((r) => r.b), was: undefined, hand: undefined });
  if (!next || JSON.stringify([next.title, next.look, next.head, next.blocks]) === JSON.stringify([d.title, d.look, d.head, d.blocks])) return null;
  return { ...next, was: omitWas(d) };
}
const omitAt = (b: Block): Block => { const { at: _a, ...rest } = b; return rest; };
export type DeckOp = { op: string; n?: unknown; to?: unknown; after?: unknown; slide?: unknown; theme?: unknown; text?: unknown };
export function changeDeck(d: Deck, ops: DeckOp[], pics: Record<string, string> = {}, skip: () => void = () => {}): Deck | null {
  type Row = { n: number; s: Slide; out?: true };
  const l: Row[] = d.slides.map((s, i) => ({ n: i + 1, s }));
  let title = d.title, theme = d.theme, by = d.by;
  const num = (v: unknown) => Math.floor(Number(v)), at = (n: number) => l.findIndex((r) => r.n === n), there = (n: number) => l.findIndex((r) => r.n === n && !r.out), last = new Map<number, Row>();
  for (const o of ops.slice(0, 200)) {
    const n = num(o.n);
    if (o.op === "set") {
      const i = there(n), said = obj(o.slide), s = i >= 0 ? readSlide({ ...(said.src === undefined && l[i].s.src ? { src: l[i].s.src } : {}), ...(said.notes === undefined && l[i].s.notes ? { notes: l[i].s.notes } : {}), ...said }, pics) : null;
      if (s) l[i] = { n, s };
      else skip();
    } else if (o.op === "remove") {
      const to = Math.max(n, num(o.to) || n), rows = l.filter((r) => r.n && r.n >= n && r.n <= to && !r.out);
      if (!rows.length) skip();
      for (const r of rows) r.out = true;
    } else if (o.op === "add") {
      const s = readSlide(o.slide, pics), after = num(o.after) || 0, prev = last.get(after), i = prev ? l.indexOf(prev) : after ? at(after) : -1;
      if (!s || (after && i < 0)) { skip(); continue; }
      const r = { n: 0, s };
      l.splice(i + 1, 0, r);
      last.set(after, r);
    } else if (o.op === "move") {
      const i = there(n), to = num(o.after) || 0;
      if (to === n) continue;
      if (i < 0 || (to && at(to) < 0)) { skip(); continue; }
      const [r] = l.splice(i, 1);
      l.splice(to ? at(to) + 1 : 0, 0, r);
    } else if (o.op === "theme" && (THEMES as readonly string[]).includes(String(o.theme))) theme = o.theme as ThemeName;
    else if (o.op === "title" && line(o.text, 200)) title = line(o.text, 200);
    else if (o.op === "by") by = line(o.text, 200);
  }
  const left = l.filter((r) => !r.out);
  if (!left.length) return null; // (never all of them)
  const next = readDeck({ ...d, title, theme, by, slides: left.map((r) => r.s), was: undefined, hand: undefined });
  if (!next || JSON.stringify([next.title, next.theme, next.by, next.slides]) === JSON.stringify([d.title, d.theme, d.by, d.slides])) return null;
  return { ...next, was: omitWas(d) };
}
/** One step back, and forward again the next time. */
export const undoOnce = <T extends { was?: unknown }>(d: T): T | null => (d.was ? ({ ...(d.was as T), was: omitWas(d) } as T) : null);

/** What the last change took out, and before which paragraph it stood. */
export function gone(was: Pick<Doc, "blocks">, now: Pick<Doc, "blocks">): Map<number, Block[]> {
  const kept = before(was, now), out = new Map<number, Block[]>();
  let next = now.blocks.length;
  for (let i = was.blocks.length - 1; i >= 0; i--) {
    const j = kept.indexOf(was.blocks[i]);
    if (j >= 0) next = j;
    else out.set(next, [was.blocks[i], ...(out.get(next) ?? [])]);
  }
  return out;
}
/** For each paragraph now, what it was before the last change. undefined: it is new. */
export function before(was: Pick<Doc, "blocks">, now: Pick<Doc, "blocks">): (Block | undefined)[] {
  // a very long file: by its places, or by its words when they are the same
  if (was.blocks.length * now.blocks.length > 5e6) {
    const key = (x: Block) => (x.at !== undefined ? `@${x.at}` : `${x.t} ${x.text} ${JSON.stringify(x.rows)}`), m = new Map(was.blocks.map((x) => [key(x), x]));
    return now.blocks.map((x) => { const k = key(x), o = m.get(k); m.delete(k); return o; });
  }
  const a = was.blocks, b = now.blocks, w = b.length + 1, same = (x: Block, y: Block) => (x.at !== undefined && x.at === y.at) || (x.t === y.t && x.text === y.text && JSON.stringify(x.rows) === JSON.stringify(y.rows)), L = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i * w + j] = same(a[i], b[j]) ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  const out: (Block | undefined)[] = Array(b.length).fill(undefined);
  let i = 0, j = 0, goneFrom = 0;
  const gap = (toA: number, toB: number, fromB: number) => { for (let k = fromB, q = goneFrom; k < toB; k++) { while (q < toA && a[q].t !== b[k].t) q++; if (q < toA && near(wordsIn(a[q]), wordsIn(b[k]))) out[k] = a[q++]; } };
  let fromB = 0;
  while (i < a.length && j < b.length) {
    if (same(a[i], b[j])) (gap(i, j, fromB), (out[j] = a[i]), i++, j++, (goneFrom = i), (fromB = j));
    else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
    else j++;
  }
  gap(a.length, b.length, fromB);
  return out;
}
const wordsIn = (b: Block) => `${b.text} ${b.rows ? b.rows.map((r) => r.join(" ")).join(" ") : ""}`;
/** Is it the same paragraph with other words, or another one? */
const near = (a: string, b: string) => { const w = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []), x = w(a), y = w(b); return x.size && y.size ? [...x].filter((q) => y.has(q)).length / Math.min(x.size, y.size) > 0.35 : false; };

/** One spot typed over by the student on the page: "title", "head.0", "blocks.3.text", "slides.2.items.0.text". Nothing moves:
 *  a spot emptied, or a paragraph that became two, keeps its number until they step away and `settle` is asked. */
export function typeOver<T extends Doc | Deck>(d: T, path: string, text: string): T | null {
  const keys = path.split(".");
  if (!keys.length || !/^(?:title|by|head|blocks|slides)$/.test(keys[0]) || keys.some((k) => !/^(?:\d{1,5}|title|by|head|blocks|slides|text|right|sub|rows|items|cols|points|number|take|notes)$/.test(k))) return null;
  const next = structuredClone(d) as unknown as Record<string, unknown>;
  let at: Record<string, unknown> = next;
  for (const k of keys.slice(0, -1)) {
    at = at[k] as Record<string, unknown>;
    if (!at || typeof at !== "object") return null;
  }
  const k = keys.at(-1)!;
  if (typeof at[k] !== "string" && !(k === "notes" && keys[0] === "slides")) return null;
  // (the browser types hard spaces of its own; the ones that were there stay)
  let said = str(text, "blocks" in d && d.look === "own" ? 2_000_000 : 12_000).replace(/\u00a0/g, " ").trim();
  for (const m of String(at[k] ?? "").matchAll(/(\S+)\u00a0(?=(\S+))/g)) said = said.replace(`${m[1]} ${m[2]}`, `${m[1]}\u00a0${m[2]}`);
  if (at.t === "code") said = said.replace(/\u2029/g, "\n");
  else if (!/^blocks\.\d+\.text$/.test(path)) said = said.replace(/\s*\u2029\s*/g, " ").trim();
  if ((at[k] ?? "") === said) return null;
  at[k] = said;
  next.hand = true;
  return next as T;
}
/** After typing: Enter in a paragraph made two of them, an emptied one is gone. A slide never goes because its title was emptied. */
export function settle<T extends Doc | Deck>(d: T): T {
  if (!("blocks" in d)) {
    const slides = d.slides.map((s) => (readSlide(s) ? s : { ...s, kind: "section" as const, title: "Untitled slide" }));
    return (readDeck({ ...d, slides }) as T | null) ?? d;
  }
  // (an Enter they pressed, not a line break that was in it: marksOf in Paper.tsx tells them apart)
  const blocks = d.blocks.flatMap((b): Block[] => {
    if (!b.text.includes("\u2029")) return [b];
    const { at, ...rest } = b, l = b.text.split("\u2029").map((x) => x.trim()).filter(Boolean);
    if (!["p", "li", "num", "quote", "center", "right"].includes(b.t)) return [{ ...b, text: l.join(" ") }];
    return l.map((text, i) => (i ? { ...rest, text, ...(at !== undefined || b.cont ? { cont: true as const } : {}) } : { ...b, text }));
  });
  return (readDoc({ ...d, blocks: blocks.some((b) => b.text || b.rows || b.src || b.chart) ? blocks : [{ t: "p", text: "[YOUR WORDS]" }] }) as T | null) ?? d;
}
