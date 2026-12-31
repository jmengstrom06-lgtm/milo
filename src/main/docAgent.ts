// The doc agent: anything a student asks about the Google Doc they have open.
// Reads the whole doc, plans with EVERY action (fix words, rewrite, add sections anywhere, delete, move,
// headings), applies them live, then checks the result against what was asked and finishes anything missing.
// Nothing is forced into one shape: "add a section with your thoughts" adds a section; "what's my thesis?"
// just answers; "fix the grammar" only fixes grammar.
// Every change is recorded so it can be undone exactly, one at a time or all, even if the student typed since.
// A change's place is the paragraph it belongs to (see "Where a change goes" below), never the text near it.
//
// Docs access is passed in (`io`), so tests run the real logic against a simulated doc.

import { flatten, words, type DocEl } from "./docEdit";

export type Style = "NORMAL_TEXT" | "TITLE" | "SUBTITLE" | "HEADING_1" | "HEADING_2" | "HEADING_3";
const STYLES: Style[] = ["NORMAL_TEXT", "TITLE", "SUBTITLE", "HEADING_1", "HEADING_2", "HEADING_3"];

type Obj = Record<string, unknown>;
/** A paragraph: text, where it is, its style, and its text-style runs (offsets within the paragraph). */
export type Para = { n: number; text: string; start: number; end: number; style: Style; at: number[]; props: Obj; runs: { from: number; to: number; ts: Obj }[]; bullet: "bullet" | "numbered" | null };
type ListKind = "bullet" | "numbered" | null;
/** Make paragraphs [start, end) a bulleted/numbered list, or not a list. (pure) */
function listReq(start: number, end: number, kind: ListKind): unknown {
  return kind
    ? { createParagraphBullets: { range: { startIndex: start, endIndex: end }, bulletPreset: kind === "numbered" ? "NUMBERED_DECIMAL_ALPHA_ROMAN" : "BULLET_DISC_CIRCLE_SQUARE" } }
    : { deleteParagraphBullets: { range: { startIndex: start, endIndex: end } } };
}
/** Requests to take a paragraph from list state `has` to `want` (nothing if they match). (pure) */
function listFix(start: number, end: number, has: ListKind, want: ListKind): unknown[] {
  if ((has ?? null) === (want ?? null)) return [];
  if (has && want) return [listReq(start, end, null), listReq(start, end, want)];
  return [listReq(start, end, want ?? null)];
}

// Formatting Milo can change, and how each maps to Docs.
const TEXT_FIELDS = ["bold", "italic", "underline", "fontSize", "weightedFontFamily"] as const;
const PARA_FIELDS = ["alignment", "lineSpacing", "indentFirstLine", "indentStart", "spaceAbove", "spaceBelow"] as const;
export type Fmt = { bold?: boolean; italic?: boolean; underline?: boolean; font?: string; size?: number; align?: "START" | "CENTER" | "END" | "JUSTIFIED"; lineSpacing?: number; firstLineIndent?: number; hanging?: boolean; noSpacing?: boolean; list?: "bullet" | "numbered" | "none" };
const wantList = (f?: Fmt): ListKind | undefined => (f?.list === "bullet" || f?.list === "numbered" ? f.list : f?.list === "none" ? null : undefined);
/** A plain format request -> Docs styles + the field masks to send. (pure) */
export function fmtToDocs(f: Fmt): { ts: Obj; tf: string[]; ps: Obj; pf: string[] } {
  const ts: Obj = {};
  const ps: Obj = {};
  if (typeof f.bold === "boolean") ts.bold = f.bold;
  if (typeof f.italic === "boolean") ts.italic = f.italic;
  if (typeof f.underline === "boolean") ts.underline = f.underline;
  if (f.size && f.size >= 6 && f.size <= 72) ts.fontSize = { magnitude: f.size, unit: "PT" };
  if (f.font && f.font.length < 40) ts.weightedFontFamily = { fontFamily: f.font, weight: 400 };
  if (f.align && ["START", "CENTER", "END", "JUSTIFIED"].includes(f.align)) ps.alignment = f.align;
  if (f.lineSpacing && f.lineSpacing >= 100 && f.lineSpacing <= 300) ps.lineSpacing = f.lineSpacing;
  if (f.hanging) {
    ps.indentStart = { magnitude: 36, unit: "PT" };
    ps.indentFirstLine = { magnitude: 0, unit: "PT" };
  } else if (typeof f.firstLineIndent === "number" && f.firstLineIndent >= 0 && f.firstLineIndent <= 72) ps.indentFirstLine = { magnitude: f.firstLineIndent, unit: "PT" };
  if (f.noSpacing) {
    ps.spaceAbove = { magnitude: 0, unit: "PT" };
    ps.spaceBelow = { magnitude: 0, unit: "PT" };
  }
  return { ts, tf: Object.keys(ts), ps, pf: Object.keys(ps) };
}
const pick = (o: Obj, keys: readonly string[] | string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
/** The runs inside [from, to) of a paragraph, made relative to `from`. (pure) */
const runsIn = (p: Para, from: number, to: number) =>
  p.runs.filter((r) => r.to > from && r.from < to).map((r) => ({ from: Math.max(r.from, from) - from, to: Math.min(r.to, to) - from, ts: pick(r.ts, TEXT_FIELDS) }));
/** Put formatting back on text that starts at `offset` in paragraph p (and the paragraph's look). (pure) */
function restoreReqs(p: Para, offset: number, runs: { from: number; to: number; ts: Obj }[] = [], props?: Obj, list?: ListKind): unknown[] {
  const out: unknown[] = [];
  if (list !== undefined) out.push(...listFix(p.start, p.end, p.bullet, list));
  if (props) out.push({ updateParagraphStyle: { range: { startIndex: p.start, endIndex: p.end }, paragraphStyle: pick(props, PARA_FIELDS), fields: PARA_FIELDS.join(",") } });
  for (const r of runs) {
    const a = offset + r.from;
    const b = offset + r.to;
    if (b <= a || a < 0 || b > p.text.length) continue;
    const s = p.at[a] ?? p.start;
    const e = (p.at[b - 1] ?? s) + 1;
    out.push({ updateTextStyle: { range: { startIndex: s, endIndex: e }, textStyle: r.ts, fields: TEXT_FIELDS.join(",") } });
  }
  return out;
}

/** A change Milo made, in the shape the cards already show (find → replace, why), plus what undo needs. */
export type Change = {
  op: "replace" | "insert" | "delete" | "style" | "format";
  find: string; // text before ("" for an insert)
  replace: string; // text after ("" for a delete)
  why: string;
  kind?: string;
  anchor?: string; // insert/delete: the text above it (only used to undo a change that has no `slot`)
  styles?: Style[]; // insert/delete: each paragraph's style
  style?: Style; // style change: new
  oldStyle?: Style; // style change: old
  /** format: what each touched paragraph looked like before, and which fields changed */
  before?: { text: string; occ: number; props: Obj; runs: { from: number; to: number; ts: Obj }[]; range?: { from: number; to: number }; list?: ListKind }[];
  fields?: { text: string[]; para: string[] };
  /** format: the new look (so the change can be replayed on the real doc) */
  after?: { ts: Obj; ps: Obj };
  /** insert: each new paragraph's formatting */
  fmts?: (Fmt | undefined)[];
  anchorIndex?: number; // only on changes saved before Dec 31 2026
  /** where it goes (missing on changes saved before Dec 31 2026) */
  slot?: Slot;
  /** accept/reject together (a move is a delete + an insert) */
  group?: number;
  /** replace/delete: the old text's formatting (runs relative to `find`) and paragraph look, restored on undo */
  oldRuns?: { from: number; to: number; ts: Obj }[];
  oldProps?: Obj;
  oldList?: ListKind; // delete/move: was it a list item
  newList?: ListKind; // format: list state after
};

/** A change's place, as plain numbers. A paragraph is known by its number in the paper before any change; one Milo
 *  added gets the next free number. */
export type Slot = {
  p: number[]; // the paragraph(s) it changes, takes out or adds
  at?: [number, number][]; // insert: each new paragraph's spot: after paragraph n (0 = the top), the r-th thing added there
  src?: number; // new words inside a paragraph: their own number
  cut?: Bit[]; // the words it acts on (missing = the whole paragraph)
  h?: string; // new words: a short hash of the paragraph afterwards
  all?: boolean; // format: every paragraph that's there (`p`: the ones that looked different)
  was?: string; // the paper those numbers count in: a short hash of each paragraph (once per saved list)
};
/** Words [from, to) of one source: 0 = the paragraph's own first text, else the change (`src`) that wrote them. */
type Bit = [src: number, from: number, to: number];

export type Op = {
  op: "replace_text" | "rewrite_paragraph" | "insert" | "delete" | "move" | "set_style" | "format";
  para?: number;
  after?: number;
  find?: string;
  replace?: string;
  text?: string;
  paragraphs?: ({ text: string; style?: Style } & Fmt)[];
  style?: Style;
  /** format: which paragraphs ("all" = the whole doc) and what to change */
  target?: "para" | "all";
  format?: Fmt;
  why?: string;
};
export type Plan = { understood: string; answer: string; ops: Op[]; summary: string; cant: string; notes: string[]; requirements?: { req: string; met: boolean; note?: string }[] };

export type DocIO = {
  read: () => Promise<{ title: string; content: DocEl[] }>;
  batch: (requests: unknown[]) => Promise<void>;
};

const norm = (s: string) => s.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/ /g, " ").replace(/\s+/g, " ").trim();
const asStyle = (s?: string): Style => (STYLES.includes(s as Style) ? (s as Style) : "NORMAL_TEXT");

/** The body as numbered paragraphs (tables show as one read-only line). (pure) */
export function paragraphs(content: DocEl[] = []): Para[] {
  const out: Para[] = [];
  for (const el of content) {
    if (el.paragraph) {
      const f = flatten([el]);
      const start = el.startIndex ?? f.at[0] ?? 1;
      const text = f.text.replace(/\n$/, "");
      const runs: Para["runs"] = [];
      let off = 0;
      for (const r of el.paragraph.elements ?? []) {
        const c = (r.textRun?.content ?? "").replace(/\n$/, "");
        if (c.length) runs.push({ from: off, to: off + c.length, ts: { ...(r.textRun?.textStyle ?? {}) } });
        off += c.length;
      }
      out.push({
        n: out.length + 1,
        text,
        start,
        end: el.endIndex ?? (f.at[f.at.length - 1] ?? 0) + 1,
        style: asStyle(el.paragraph.paragraphStyle?.namedStyleType),
        at: f.at,
        props: { ...(el.paragraph.paragraphStyle ?? {}) },
        runs,
        bullet: el.paragraph.bullet ? (el.paragraph.bullet.kind === "numbered" ? "numbered" : "bullet") : null,
      });
    } else if (el.table) {
      out.push({ n: out.length + 1, text: "[table: Milo can't edit tables yet]", start: el.startIndex ?? 0, end: el.endIndex ?? 0, style: "NORMAL_TEXT", at: [], props: {}, runs: [], bullet: null });
    }
  }
  return out;
}

/** What the AI sees: numbered paragraphs with their style. (pure) */
export function listing(ps: Para[]): string {
  return ps
    .map((p) => {
      const sp = p.props.lineSpacing as number | undefined;
      const ind = (p.props.indentFirstLine as { magnitude?: number } | undefined)?.magnitude;
      const font = (p.runs[0]?.ts.weightedFontFamily as { fontFamily?: string } | undefined)?.fontFamily;
      const size = (p.runs[0]?.ts.fontSize as { magnitude?: number } | undefined)?.magnitude;
      const tags = [
        p.style !== "NORMAL_TEXT" ? p.style : "",
        p.props.alignment && p.props.alignment !== "START" ? String(p.props.alignment).toLowerCase() : "",
        p.runs.length && p.runs.every((r) => r.ts.bold) ? "bold" : "",
        (p.props.indentStart as { magnitude?: number })?.magnitude ? "hanging" : "",
        sp && sp !== 100 ? (sp >= 200 ? "double spaced" : `spacing ${sp}`) : "",
        ind ? `indent ${ind}pt` : "",
        font ? font : "",
        size ? `${size}pt` : "",
        p.bullet === "numbered" ? "numbered list" : p.bullet ? "bulleted list" : "",
      ].filter(Boolean);
      return `P${p.n}${tags.length ? ` [${tags.join(", ")}]` : ""}: ${p.text || "(blank line)"}`;
    })
    .join("\n");
}

/** Find a paragraph by its text (the occurrence-th one with that text). (pure) */
export function findPara(ps: Para[], text: string, occurrence = 0): Para | null {
  const t = norm(text);
  const hits = ps.filter((p) => norm(p.text) === t && !p.text.startsWith("[table:"));
  return hits[occurrence] ?? hits[hits.length - 1] ?? null;
}
/** Find a run of consecutive paragraphs with these texts. (pure) */
export function findRun(ps: Para[], texts: string[]): Para[] | null {
  const want = texts.map(norm);
  for (let i = 0; i + want.length <= ps.length; i++) if (want.every((w, k) => norm(ps[i + k].text) === w)) return ps.slice(i, i + want.length);
  return null;
}

const styleReq = (start: number, end: number, style: Style) => ({ updateParagraphStyle: { range: { startIndex: start, endIndex: end }, paragraphStyle: { namedStyleType: style }, fields: "namedStyleType" } });

/** Requests to add paragraphs after `after` (null = top of the doc). `fill`: the doc has nothing left but one empty
 *  line, which they take over. Returns the requests. (pure) */
export function insertRequests(ps: Para[], after: Para | null, texts: string[], styles: Style[], fmts: (Fmt | undefined)[] = [], fill = false): unknown[] {
  const clean = texts.map((t) => t.replace(/\n+/g, " "));
  const reqs: unknown[] = [];
  if (!after) {
    const at = ps[0]?.start ?? 1;
    const block = clean.join("\n") + (fill ? "" : "\n");
    if (block) reqs.push({ insertText: { location: { index: at }, text: block } });
    let s = at;
    const inherit = ps[0]?.bullet ?? null;
    clean.forEach((t, i) => {
      reqs.push(styleReq(s, s + t.length + 1, styles[i] ?? "NORMAL_TEXT"));
      reqs.push(...fmtReqs(s, s + t.length, fmts[i]));
      reqs.push(...listFix(s, s + t.length + 1, inherit, wantList(fmts[i]) ?? null));
      s += t.length + 1;
    });
    return reqs;
  }
  const at = after.end - 1; // just before the paragraph's own line break
  reqs.push({ insertText: { location: { index: at }, text: "\n" + clean.join("\n") } });
  let s = at + 1;
  const inherit = after.bullet ?? null; // a line added after a list item starts out as a list item too
  clean.forEach((t, i) => {
    reqs.push(styleReq(s, s + t.length + 1, styles[i] ?? "NORMAL_TEXT"));
    reqs.push(...fmtReqs(s, s + t.length, fmts[i]));
    reqs.push(...listFix(s, s + t.length + 1, inherit, wantList(fmts[i]) ?? null));
    s += t.length + 1;
  });
  return reqs;
}

/** Formatting for a new paragraph [s, e) (its text) plus its line break for paragraph styles. (pure) */
function fmtReqs(s: number, e: number, f?: Fmt): unknown[] {
  const d = fmtToDocs(f ?? {});
  const out: unknown[] = [];
  // new text would inherit bold/italic/underline from the line before it (a bold title, say): start clean
  // unless asked (font and size are kept, so it matches the paper)
  const plain = ["bold", "italic", "underline"].filter((k) => !d.tf.includes(k));
  if (plain.length && e > s) out.push({ updateTextStyle: { range: { startIndex: s, endIndex: e }, textStyle: {}, fields: plain.join(",") } });
  if (d.pf.length) out.push({ updateParagraphStyle: { range: { startIndex: s, endIndex: e + 1 }, paragraphStyle: d.ps, fields: d.pf.join(",") } });
  if (d.tf.length && e > s) out.push({ updateTextStyle: { range: { startIndex: s, endIndex: e }, textStyle: d.ts, fields: d.tf.join(",") } });
  return out;
}

/** Requests to remove whole paragraphs (the last one in the doc keeps the doc's final line break). (pure) */
export function deleteRequests(ps: Para[], run: Para[]): unknown[] {
  const first = run[0];
  const last = run[run.length - 1];
  const isLast = last.n === ps[ps.length - 1].n;
  if (isLast && first.n === 1) return first.end - 1 > first.start ? [{ deleteContentRange: { range: { startIndex: first.start, endIndex: last.end - 1 } } }] : [];
  if (isLast) {
    // removing the last paragraph takes the line break above it, so the paragraph above would inherit the
    // deleted one's style: put its own look back right after
    const prev = ps[first.n - 2];
    const keep = ["namedStyleType", ...PARA_FIELDS];
    return [
      { deleteContentRange: { range: { startIndex: first.start - 1, endIndex: last.end - 1 } } },
      { updateParagraphStyle: { range: { startIndex: prev.start, endIndex: prev.end }, paragraphStyle: pick(prev.props, keep), fields: keep.join(",") } },
      ...listFix(prev.start, prev.end, last.bullet, prev.bullet),
    ];
  }
  return [{ deleteContentRange: { range: { startIndex: first.start, endIndex: last.end } } }];
}

/** Replace text inside one paragraph (or the whole paragraph's text). (pure) */
export function replaceRequests(p: Para, from: number, to: number, text: string): unknown[] {
  const s = p.at[from] ?? p.start;
  const e = to > from ? (p.at[to - 1] ?? s) + 1 : s;
  const reqs: unknown[] = [];
  if (e > s) reqs.push({ deleteContentRange: { range: { startIndex: s, endIndex: e } } });
  if (text) reqs.push({ insertText: { location: { index: s }, text: text.replace(/\n+/g, " ") } });
  return reqs;
}

/** Quotes, dashes and odd spaces made plain (same length). */
const loose = (s: string) => s.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/ /g, " ");
/** Where `find` sits inside a paragraph's text, loosely (quotes/dashes). (pure) */
function within(p: Para, find: string): { from: number; to: number } | null {
  const hay = loose(p.text);
  const needle = loose(find);
  if (!needle) return null;
  const i = hay.indexOf(needle);
  if (i < 0) return null;
  return { from: i, to: i + needle.length };
}

// ---- Where a change goes ----
// The paper is one ordered list of spots: its paragraphs, plus everything Milo put in, with what he took out kept as
// a marker. A paragraph's place in the doc is its place among the live spots, so nothing is ever looked up by the
// text near it, and a change that's turned off (not in the list) can't shift another one.

/** One paragraph, wherever it is now. */
type Own = { id: number; h: string; text?: string; bits: Bit[] }; // id 0 = the student's own, typed after the plan
/** A place in the list. A moved paragraph has two: where it was (not live) and where it is. */
type Spot = { own: Own; live: boolean; key?: [number, number]; orig?: string }; // orig: its hash, if it isn't Milo's
/** The list while a plan is being worked out, the paper it started from, and the next free number. */
export type Paper = { list: Spot[]; was: string; next: number };

const HASH = 5;
/** A short hash of a paragraph's text. (pure) */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (const c of norm(text)) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return (h % 36 ** HASH).toString(36).padStart(HASH, "0");
}
const EMPTY = hash("");
const isTable = (p: Para) => p.text.startsWith("[table:");
/** The list for a paper nobody has changed yet, from its hashes. */
const fresh = (was: string): Spot[] =>
  Array.from({ length: was.length / HASH }, (_, i) => {
    const h = was.slice(i * HASH, (i + 1) * HASH);
    return { own: { id: i + 1, h, bits: [[0, 0, Infinity]] as Bit[] }, live: true, key: [i + 1, 0] as [number, number], orig: h };
  });
const liveAt = (list: Spot[], id: number) => list.find((s) => s.live && s.own.id === id);
/** How many paragraphs of the doc come before place i in the list. */
const before = (list: Spot[], i: number) => list.reduce((n, s, k) => n + (k < i && s.live ? 1 : 0), 0);
const paraOf = (list: Spot[], ps: Para[], s: Spot) => ps[before(list, list.indexOf(s))];
/** The place in the list for a key: after everything that belongs before it (-1 = the paragraph it goes after is lost). */
function placeFor(list: Spot[], [n, r]: [number, number]): number {
  let i = -1;
  list.forEach((s, k) => s.key && s.key[0] === n && s.key[1] < r && (i = k));
  return i >= 0 ? i + 1 : n === 0 ? 0 : -1;
}

/** Which paragraph of the doc now is each expected one (-1 = can't tell for sure). Text: the only one that says it,
 *  or the same one in every best line-up of the two papers. A blank line: right next to a found one. (pure) */
function lineUp(want: string[], now: string[]): number[] {
  const out = want.map(() => -1);
  const count = (l: string[]) => l.reduce((m, h) => m.set(h, (m.get(h) ?? 0) + 1), new Map<string, number>());
  const [wantN, nowN] = [count(want), count(now)];
  const once = new Map(now.map((h, j) => [h, j]));
  want.forEach((h, i) => h !== EMPTY && wantN.get(h) === 1 && nowN.get(h) === 1 && (out[i] = once.get(h)!));
  const a = want.map((_, i) => i).filter((i) => want[i] !== EMPTY);
  const b = now.map((_, j) => j).filter((j) => now[j] !== EMPTY);
  const again = a.map((_, i) => i).filter((i) => out[a[i]] < 0 && nowN.has(want[a[i]]));
  if (again.length && a.length * b.length < 3e7) {
    // longest common line-up of everything above (up) and below (rest) each pair
    const w = b.length + 1;
    const up = new Uint16Array((a.length + 1) * w);
    const rest = new Uint16Array((a.length + 1) * w);
    const eq = (i: number, j: number) => want[a[i]] === now[b[j]];
    for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) up[(i + 1) * w + j + 1] = eq(i, j) ? up[i * w + j] + 1 : Math.max(up[i * w + j + 1], up[(i + 1) * w + j]);
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) rest[i * w + j] = eq(i, j) ? rest[(i + 1) * w + j + 1] + 1 : Math.max(rest[(i + 1) * w + j], rest[i * w + j + 1]);
    const best = rest[0];
    for (const i of again) {
      let hit = -1;
      let sure = true;
      for (let j = 0; j < w && sure; j++) {
        if (up[i * w + j] + rest[(i + 1) * w + j] === best) sure = false; // a best line-up without it
        else if (j < b.length && eq(i, j) && up[i * w + j] + 1 + rest[(i + 1) * w + j + 1] === best) {
          if (hit >= 0) sure = false;
          hit = j;
        }
      }
      if (sure && hit >= 0) out[a[i]] = b[hit];
    }
  }
  // Blank lines, a run at a time: counted down from the found text above it and up from the one below. If the student
  // added or took out blank lines there, which one is which can't be told, so none of that run counts as found.
  const claims = new Map<number, number>();
  const runs: number[][] = [];
  for (let i = 0; i < want.length; i++) {
    if (want[i] !== EMPTY) continue;
    const n = want.slice(i).findIndex((h) => h !== EMPTY);
    const size = n < 0 ? want.length - i : n;
    const top = i ? out[i - 1] : -1;
    const end = i + size < want.length ? out[i + size] : now.length;
    const [above, below] = [i === 0 || top >= 0, end >= 0]; // the doc's own top and bottom count too, but only to check
    const blanks = (j: number, step: number) => {
      let k = 0;
      while (now[j + step * (k + 1)] === EMPTY) k++;
      return k;
    };
    const a = above ? blanks(top, 1) : 0;
    const b = below ? blanks(end, -1) : 0;
    const joined = above && below && end > top && a >= end - top - 1; // nothing but blank lines between the two
    const both = above && below && a + b === size;
    const down = joined ? (a === size ? size : 0) : both || (above && !below && a >= size) ? Math.min(a, size) : 0;
    const up = joined ? 0 : both || (below && !above && b >= size) ? Math.min(b, size) : 0;
    const run: number[] = [];
    for (let k = 0; k < size; k++) {
      const j = k < down ? top + 1 + k : k >= size - up ? end - (size - k) : -1;
      const tied = joined ? i > 0 || end < now.length : k < down ? i > 0 : end < now.length;
      if (j < 0 || !tied) continue;
      out[i + k] = j;
      claims.set(j, (claims.get(j) ?? 0) + 1);
      run.push(i + k);
    }
    runs.push(run);
    i += size - 1;
  }
  for (const run of runs) if (run.some((i) => claims.get(out[i])! > 1)) for (const i of run) out[i] = -1;
  return out;
}

/** The list matched to the doc as it is now. Same paper: the same list. If the student changed it: what's still there
 *  for sure, their own paragraphs, and a marker only next to a found neighbour. The rest is dropped (lost). */
function match(list: Spot[], ps: Para[]): Spot[] {
  const live = list.filter((s) => s.live);
  const take = (s: Spot, p: Para) => {
    if (s.own.text === undefined && s.own.bits[0]?.[2] === Infinity && s.own.bits.length === 1) s.own.bits = p.text ? [[0, 0, p.text.length]] : [];
    s.own.text = p.text;
  };
  if (live.length === ps.length && live.every((s, i) => s.own.text === ps[i].text || s.own.h === hash(ps[i].text))) {
    live.forEach((s, i) => take(s, ps[i]));
    return list;
  }
  const now = ps.map((p) => hash(p.text));
  if (!live.length && now.length === 1 && now[0] === EMPTY) return list; // everything was taken out: Docs keeps one empty line
  const found = new Map<Spot, number>();
  lineUp(live.map((s) => s.own.h), now).forEach((j, i) => j >= 0 && found.set(live[i], j));
  const groups = ps.map((p, j): Spot[] => [{ own: { id: 0, h: now[j], text: p.text, bits: [] }, live: true, orig: now[j] }]);
  for (const [s, j] of found) {
    take(s, ps[j]);
    groups[j] = [s];
  }
  for (let i = 0; i < list.length; i++) {
    if (list[i].live) continue;
    const from = i;
    while (i + 1 < list.length && !list[i + 1].live) i++;
    const marks = list.slice(from, i + 1);
    const a = from > 0 ? found.get(list[from - 1]) : undefined;
    const b = i + 1 < list.length ? found.get(list[i + 1]) : undefined;
    if (a !== undefined && (b === undefined || b > a)) groups[a].push(...marks);
    else if (a === undefined && b !== undefined) groups[b].unshift(...marks);
  }
  return groups.flat();
}

/** A paragraph's words split at [from, to), neighbours from one source joined up. (pure) */
function swapBits(bits: Bit[], from: number, to: number, put: Bit[]): { bits: Bit[]; out: Bit[] } {
  const part = (a: number, b: number) => {
    let at = 0;
    return bits.flatMap(([s, x, y]): Bit[] => {
      const lo = Math.max(a, at);
      const hi = Math.min(b, at + y - x);
      const cut: Bit = [s, x + lo - at, x + hi - at];
      at += y - x;
      return hi > lo ? [cut] : [];
    });
  };
  const joined: Bit[] = [];
  for (const b of [...part(0, from), ...put, ...part(to, Infinity)]) {
    const last = joined[joined.length - 1];
    if (last && last[0] === b[0] && last[2] === b[1]) joined[joined.length - 1] = [b[0], last[1], b[2]];
    else joined.push(b);
  }
  return { bits: joined, out: part(from, to) };
}
/** Where those words are in the paragraph now (null = not all there, side by side). (pure) */
function findBits(own: Own, cut: Bit[]): { from: number; to: number } | null {
  const pos = (src: number, off: number) => {
    let at = 0;
    for (const [s, x, y] of own.bits) {
      if (s === src && off >= x && off < y) return at + off - x;
      at += y - x;
    }
    return -1;
  };
  const from = cut.length ? pos(cut[0][0], cut[0][1]) : -1;
  let to = from;
  for (const [s, x, y] of cut) {
    if (from < 0 || pos(s, x) !== to || pos(s, y - 1) !== to + y - x - 1) return null;
    to += y - x;
  }
  return from < 0 ? null : { from, to };
}

/** What a change did to the list (all Undo needs to find its way back). */
type Trace = { gone?: Spot; added: Spot[]; own?: Own; out?: Bit[] };
/** Do a change to the list only. `to`: the second half of a move. Null = its paragraph isn't there. */
function track(list: Spot[], c: Change, to?: Change): Trace | null {
  const slot = c.slot!;
  const s = liveAt(list, slot.p[0]);
  if (c.op === "insert" && slot.at) {
    const i = placeFor(list, slot.at[0]);
    if (i < 0) return null;
    const added = c.replace.split("\n").map((t, k): Spot => ({ own: { id: slot.p[k], h: hash(t), text: t, bits: t ? [[0, 0, t.length]] : [] }, live: true, key: slot.at![k] }));
    list.splice(i, 0, ...added);
    return { added };
  }
  if (c.op === "format") return { added: [] };
  if (!s) return null;
  if (c.op === "delete") {
    const i = to ? placeFor(list, to.slot!.at![0]) : 0;
    if (i < 0) return null;
    s.live = false;
    const added: Spot[] = to ? [{ own: s.own, live: true, key: to.slot!.at![0] }] : [];
    list.splice(i, 0, ...added);
    return { gone: s, added };
  }
  if (c.op === "style") return { added: [] };
  const loc = slot.cut ? findBits(s.own, slot.cut) : { from: 0, to: Infinity };
  if (!loc) return null;
  const r = swapBits(s.own.bits, loc.from, loc.to, [[slot.src!, 0, c.replace.length]]);
  s.own.bits = r.bits;
  s.own.h = slot.h!;
  return { added: [], own: s.own, out: r.out };
}

/** A new paragraph as it will be read back, to put its look on in the same request. */
const madeAt = (start: number, text: string): Para => ({ n: 0, text, start, end: start + text.length + 1, style: "NORMAL_TEXT", at: Array.from({ length: text.length }, (_, i) => start + i), props: {}, runs: [], bullet: null });
type Look = { runs?: Change["oldRuns"]; props?: Obj; list?: ListKind };
/** Requests to put paragraphs at place i of the list. */
function putReqs(list: Spot[], ps: Para[], i: number, texts: string[], styles: Style[], fmts?: Change["fmts"], look?: Look): unknown[] {
  const k = before(list, i);
  const prev = ps[k - 1] ?? null;
  const fill = !list.some((s) => s.live);
  const reqs = prev && isTable(prev) && ps[k] ? insertRequests(ps.slice(k), null, texts, styles, fmts) : insertRequests(ps, prev, texts, styles, fmts, fill);
  if (look) reqs.push(...restoreReqs(madeAt(prev?.end ?? ps[0]?.start ?? 1, texts[0]), 0, look.runs, look.props, look.list ?? null));
  return reqs;
}
const lookOf = (p: Para) => ({ runs: runsIn(p, 0, p.text.length), props: pick(p.props, PARA_FIELDS), list: p.bullet });
/** Requests to move a paragraph to place i of the list, all in one go (nothing to write if that's where it is). */
function moveReqs(list: Spot[], ps: Para[], s: Spot, i: number): unknown[] {
  const from = before(list, list.indexOf(s));
  const to = before(list, i);
  if (to === from || to === from + 1) return [];
  const put = putReqs(list, ps, i, [ps[from].text], [ps[from].style], undefined, lookOf(ps[from]));
  const cut = deleteRequests(ps, [ps[from]]);
  return to > from ? [...put, ...cut] : [...cut, ...put]; // the lower one first, so the other's position still holds
}

/** Write a change at its place in the doc (`list` already matched to `ps`). Returns it as it was really done (what it
 *  replaced, the look it had), or null with nothing written if its place can't be found for sure. */
async function write(io: DocIO, list: Spot[], ps: Para[], c: Change, to?: Change): Promise<{ made: Change[]; trace: Trace } | null> {
  const slot = c.slot!;
  const send = async (reqs: unknown[]) => void (reqs.length && (await io.batch(reqs)));
  const anchorAt = (i: number) => ps[before(list, i) - 1]?.text ?? "";
  const s = liveAt(list, slot.p[0]);
  const p = s && paraOf(list, ps, s);
  if (c.op === "insert" && slot.at) {
    const i = placeFor(list, slot.at[0]);
    if (i < 0) return null;
    const anchor = anchorAt(i);
    await send(putReqs(list, ps, i, c.replace.split("\n"), c.styles ?? [], c.fmts));
    return { made: [{ ...c, anchor }], trace: track(list, c)! };
  }
  if (c.op === "format") {
    const targets: { p: Para; id: number; from: number; to: number }[] = [];
    let n = 0;
    if (slot.all) {
      for (const x of list) {
        if (!x.live) continue;
        const q = ps[n++];
        if (x.own.id && !isTable(q)) targets.push({ p: q, id: x.own.id, from: 0, to: q.text.length });
      }
    } else if (s && p && !isTable(p)) {
      const loc = slot.cut ? findBits(s.own, slot.cut) : { from: 0, to: p.text.length };
      if (loc) targets.push({ p, id: s.own.id, ...loc });
    }
    if (!targets.length) return null;
    const f = formatReqs(ps, targets, c);
    await send(f.reqs);
    const first = targets[0];
    const find = slot.all ? c.find : first.p.text.slice(first.from, first.to) || first.p.text;
    return { made: [{ ...c, find, before: f.before, slot: { ...slot, p: f.ids } }], trace: { added: [] } };
  }
  if (!s || !p || isTable(p)) return null;
  if (c.op === "delete") {
    const i = to ? placeFor(list, to.slot!.at![0]) : 0;
    if (i < 0) return null;
    const look = lookOf(p);
    const cut: Change = { ...c, find: p.text, anchor: anchorAt(list.indexOf(s)), styles: [p.style], oldRuns: look.runs, oldProps: look.props, oldList: look.list };
    const put: Change[] = to ? [{ ...to, replace: p.text, anchor: anchorAt(i), styles: [p.style] }] : [];
    await send(to ? moveReqs(list, ps, s, i) : deleteRequests(ps, [p]));
    return { made: [cut, ...put], trace: track(list, c, to)! };
  }
  if (c.op === "style") {
    await send([styleReq(p.start, p.end, c.style!)]);
    return { made: [{ ...c, find: p.text, replace: p.text, oldStyle: p.style }], trace: { added: [] } };
  }
  const loc = slot.cut ? findBits(s.own, slot.cut) : { from: 0, to: p.text.length };
  if (!loc) return null;
  const find = p.text.slice(loc.from, loc.to);
  if (slot.cut && loose(find) !== loose(c.find)) return null;
  const oldRuns = runsIn(p, loc.from, loc.to);
  const anchor = c.op === "insert" ? { anchor: anchorAt(list.indexOf(s)), styles: [p.style] } : {};
  const text = p.text.slice(0, loc.from) + c.replace + p.text.slice(loc.to);
  await send(replaceRequests(p, loc.from, loc.to, c.replace));
  const made: Change = { ...c, find, oldRuns, ...anchor, slot: { ...slot, h: hash(text) } };
  const trace = track(list, made)!;
  s.own.text = text;
  return { made: [made], trace };
}

/** Requests to format these paragraphs (only the ones that would look different), and how each looked before. (pure) */
function formatReqs(ps: Para[], all: { p: Para; id: number; from: number; to: number }[], c: Change) {
  const { ts, ps: look } = c.after!;
  const { text: tf, para: pf } = c.fields!;
  const wl = c.newList;
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const targets = all.filter((t) =>
    pf.some((k) => !same(t.p.props[k], look[k])) || (tf.length > 0 && t.p.runs.some((r) => r.to > t.from && r.from < t.to && tf.some((k) => !same(r.ts[k], ts[k])))) || (wl !== undefined && (t.p.bullet ?? null) !== (wl ?? null)));
  const reqs: unknown[] = [];
  const was: NonNullable<Change["before"]> = [];
  const seen = new Map<string, number>();
  const occ = targets.length ? ps.map((q) => (seen.set(norm(q.text), (seen.get(norm(q.text)) ?? -1) + 1), seen.get(norm(q.text))!)) : [];
  for (const t of targets) {
    was.push({ text: t.p.text, occ: occ[t.p.n - 1], props: pick(t.p.props, pf), runs: t.p.runs.filter((r) => r.to > t.from && r.from < t.to).map((r) => ({ from: Math.max(r.from, t.from), to: Math.min(r.to, t.to), ts: pick(r.ts, tf) })), range: { from: t.from, to: t.to }, list: t.p.bullet });
    if (pf.length) reqs.push({ updateParagraphStyle: { range: { startIndex: t.p.start, endIndex: t.p.end }, paragraphStyle: look, fields: pf.join(",") } });
    if (tf.length && t.to > t.from) {
      const s = t.p.at[t.from] ?? t.p.start;
      const e = (t.p.at[t.to - 1] ?? s) + 1;
      reqs.push({ updateTextStyle: { range: { startIndex: s, endIndex: e }, textStyle: ts, fields: tf.join(",") } });
    }
  }
  // a list: consecutive paragraphs become one list (one request over the whole run)
  if (wl !== undefined) {
    const runsOf: Para[][] = [];
    for (const t of targets) {
      const last = runsOf[runsOf.length - 1];
      if (last && last[last.length - 1].n + 1 === t.p.n) last.push(t.p);
      else runsOf.push([t.p]);
    }
    for (const run of runsOf) {
      const has = run.every((x) => x.bullet === run[0].bullet) ? run[0].bullet : "bullet";
      reqs.push(...listFix(run[0].start, run[run.length - 1].end, has, wl));
    }
  }
  return { reqs, before: was, ids: targets.map((t) => t.id) };
}

/** Apply a plan to the doc, one action at a time (re-reading in between, so positions are always fresh).
 *  Paragraph numbers refer to the doc as it was when planned. `paper` carries who's who into a next round. */
export function opApplier(io: DocIO, live?: (c: Change, i: number, n: number) => void, opts?: { groupBase?: number; paper?: Paper }) {
  const paper: Paper = opts?.paper ?? { list: [], was: "", next: 0 };
  let nums: Spot[] = []; // the doc's paragraphs as planned (P1 is nums[0])
  let ready: Promise<void> | null = null;
  const init = () =>
    (ready ??= (async () => {
      const ps = paragraphs((await io.read()).content);
      if (!paper.next) {
        paper.was = ps.map((p) => hash(p.text)).join("");
        paper.list = fresh(paper.was);
        paper.next = ps.length + 1;
      }
      paper.list = match(paper.list, ps);
      nums = paper.list.filter((s) => s.live);
    })());
  const tail = new Map<number, Spot>(); // after paragraph n, the last thing we put there (so several stay in order)
  const changes: Change[] = [];
  const skipped: { op: Op; why: string }[] = [];
  let total = -1;
  const gid = (i: number) => (opts?.groupBase ?? 0) + i;

  /** The paragraph planned as number n, if it's still there (one that was moved isn't: it has a new place). */
  const locate = (n?: number): Spot | null => {
    const s = n ? nums[n - 1] : undefined;
    return s?.live && s.own.id && paper.list.includes(s) && !s.own.text?.startsWith("[table:") ? s : null;
  };
  /** Keys for `count` new paragraphs after paragraph n: what's already further along there moves up. */
  const keysAfter = (n: number, count: number): [number, number][] => {
    const prev = n > 0 ? (tail.get(n) ?? nums[n - 1]) : undefined;
    const [g, r] = prev?.key ?? [n > 0 ? -1 : 0, 0]; // -1: no such place, so nothing is written
    for (const s of paper.list) if (s.key && s.key[0] === g && s.key[1] > r) s.key[1] += count;
    return Array.from({ length: count }, (_, k) => [g, r + 1 + k]);
  };
  const clamp = (n: number) => Math.max(0, Math.min(nums.length, Math.floor(n) || 0));

  /** Apply one action (they can arrive one at a time while the AI is still writing the rest). */
  async function one(op: Op, i: number) {
    const why = op.why || "";
    const skip = (w: string) => void skipped.push({ op, why: w });
    try {
      const ps = paragraphs((await io.read()).content);
      paper.list = match(paper.list, ps);
      const s = locate(op.para);
      const p = s && paraOf(paper.list, ps, s);
      const base = { why, group: gid(i) };
      const was = paper.was;
      const act = async (c: Change, to?: Change) => {
        const r = await write(io, paper.list, ps, c, to);
        if (!r) return null;
        changes.push(...r.made);
        live?.(changes[changes.length - 1], i, total);
        return r.trace;
      };
      if (op.op === "insert") {
        const items = (op.paragraphs ?? (op.text ? [{ text: op.text, style: op.style }] : [])).filter((x) => x.text?.trim());
        if (!items.length) return skip("nothing to add");
        const after = clamp(op.after ?? nums.length);
        const texts = items.map((x) => x.text.replace(/\n+/g, " ").trim());
        const fmts = items.map((x: Fmt) => ({ align: x.align, bold: x.bold, italic: x.italic, underline: x.underline, hanging: x.hanging, list: x.list }));
        const slot: Slot = { p: items.map(() => paper.next++), at: keysAfter(after, items.length), was };
        const t = await act({ ...base, op: "insert", find: "", replace: texts.join("\n"), kind: "add", styles: items.map((x) => asStyle(x.style)), fmts, slot });
        if (t) tail.set(after, t.added[t.added.length - 1]);
        else skip("paragraph gone");
        return;
      }
      if (op.op === "format") {
        const d = fmtToDocs(op.format ?? {});
        const wl = wantList(op.format);
        if (!d.tf.length && !d.pf.length && wl === undefined) return skip("no formatting given");
        const all = op.target === "all";
        const loc = p && op.find ? within(p, op.find) : null;
        if (!all && (!s || !p || (op.find && !loc))) return skip(!p ? "paragraph gone" : "text not found");
        const c: Change = { ...base, op: "format", find: all ? "(the whole paper)" : "", replace: "", kind: "format", fields: { text: d.tf, para: d.pf }, after: { ts: d.ts, ps: d.ps }, newList: wl };
        c.slot = { p: s && !all ? [s.own.id] : [], ...(all ? { all } : loc && s ? { cut: swapBits(s.own.bits, loc.from, loc.to, []).out } : {}), was };
        // ask first: formatting that's already there is not a change
        const targets = all ? ps.filter((q) => !isTable(q)).map((q) => ({ p: q, id: 0, from: 0, to: q.text.length })) : [{ p: p!, id: 0, from: loc?.from ?? 0, to: loc?.to ?? p!.text.length }];
        if (!formatReqs(ps, targets, c).reqs.length) return skip("already formatted that way");
        if (!(await act(c))) skip("paragraph gone");
        return;
      }
      if (!["replace_text", "rewrite_paragraph", "delete", "move", "set_style"].includes(op.op)) return skip("unknown action");
      if (!s || !p) return skip("paragraph gone");
      const mine = [s.own.id];
      if (op.op === "replace_text") {
        const loc = op.find ? within(p, op.find) : null;
        if (!loc || !op.replace || norm(op.find ?? "") === norm(op.replace)) return skip(!loc ? "text not found" : "no change");
        const cut = swapBits(s.own.bits, loc.from, loc.to, []).out;
        await act({ ...base, op: "replace", find: op.find!, replace: op.replace.replace(/\n+/g, " "), kind: "edit", slot: { p: mine, src: paper.next++, cut, was } });
      } else if (op.op === "rewrite_paragraph") {
        const text = (op.text ?? "").replace(/\n+/g, " ").trim();
        if (!text || norm(text) === norm(p.text)) return skip("no change");
        await act({ ...base, op: p.text ? "replace" : "insert", find: p.text, replace: text, kind: p.text ? "rewrite" : "add", slot: { p: mine, src: paper.next++, was } });
      } else if (op.op === "delete") {
        await act({ ...base, op: "delete", find: p.text, replace: "", kind: "cut", slot: { p: mine, was } });
      } else if (op.op === "move") {
        if (op.after === op.para) return skip("no change");
        const after = clamp(op.after ?? 0);
        const at = keysAfter(after, 1);
        const t = await act({ ...base, op: "delete", find: p.text, replace: "", kind: "move", slot: { p: mine, was } }, { ...base, op: "insert", find: "", replace: p.text, kind: "move", slot: { p: mine, at, was } });
        if (t) tail.set(after, t.added[0]);
      } else {
        const style = asStyle(op.style);
        if (p.style === style) return skip("no change");
        await act({ ...base, op: "style", find: p.text, replace: p.text, kind: "format", style, slot: { p: mine, was } });
      }
    } catch (e) {
      skipped.push({ op, why: `Docs refused: ${(e as Error).message.slice(0, 80)}` });
      if (!changes.length && /403/.test((e as Error).message)) throw e;
    }
  }
  return {
    changes,
    skipped,
    apply: async (op: Op, i: number, n = -1) => {
      await init();
      total = n;
      await one(op, i);
    },
  };
}

/** Apply a whole plan, action by action (re-reading in between, so positions are always fresh).
 *  Paragraph numbers refer to the doc as it was when planned; each paragraph is known by its place in it. */
export async function applyPlan(io: DocIO, plan: Plan, live?: (c: Change, i: number, n: number) => void, opts?: { groupBase?: number }): Promise<{ changes: Change[]; skipped: { op: Op; why: string }[] }> {
  const a = opApplier(io, live, opts);
  for (let i = 0; i < plan.ops.length; i++) await a.apply(plan.ops[i], i, plan.ops.length);
  return { changes: a.changes, skipped: a.skipped };
}

/** The changes one by one, a move's two halves (take out, put in) together. */
function units(changes: Change[]): Change[][] {
  const out: Change[][] = [];
  for (let i = 0; i < changes.length; i++) {
    const [c, d] = [changes[i], changes[i + 1]];
    const pair = c.op === "delete" && c.kind === "move" && d?.op === "insert" && d.kind === "move" && d.group === c.group;
    out.push(pair ? [c, d] : [c]);
    if (pair) i++;
  }
  return out;
}
/** Half a move, with the other half missing, can't be done. */
const half = (u: Change[]) => u.length === 1 && u[0].kind === "move";

/** Take changes back, newest first, each at its own place. One whose place can't be found for sure (the student
 *  changed it since) is left alone and counted as missed. */
export async function undoChanges(io: DocIO, changes: Change[]): Promise<{ undone: number; missed: number }> {
  let undone = 0;
  const was = changes.find((c) => c.slot?.was)?.slot?.was;
  const placed = was && changes.every((c) => c.slot) ? was : null;
  // the paper as these changes left it
  let list = placed ? fresh(placed) : [];
  const steps = units(changes).map((u) => ({ u, trace: placed && !half(u) ? track(list, u[0], u[1]) : null }));
  for (const { u, trace } of steps.reverse()) {
    const ps = paragraphs((await io.read()).content);
    if (placed) list = match(list, ps);
    if (placed ? trace && (await unwrite(io, list, ps, u[0], trace)) : await undoOld(io, ps, u)) undone += u.length;
  }
  return { undone, missed: changes.length - undone };
}

/** Take one change back at its place (`list` already matched to `ps`). False = nothing written. */
async function unwrite(io: DocIO, list: Spot[], ps: Para[], c: Change, t: Trace): Promise<boolean> {
  const { gone, added } = t;
  if (added.some((s) => !s.live || !list.includes(s)) || (gone && (gone.live || !list.includes(gone)))) return false;
  const reqs: unknown[] = [];
  if (gone) {
    const i = list.indexOf(gone);
    if (added.length) reqs.push(...moveReqs(list, ps, added[0], i));
    else reqs.push(...putReqs(list, ps, i, [c.find], c.styles ?? [], undefined, { runs: c.oldRuns, props: c.oldProps, list: c.oldList }));
  } else if (added.length) {
    // paragraphs that are side by side go together; from the bottom up, so the positions above still hold
    const runs: Para[][] = [];
    for (const p of added.map((s) => paraOf(list, ps, s)).sort((a, b) => a.n - b.n)) {
      const last = runs[runs.length - 1];
      if (last && last[last.length - 1].n + 1 === p.n) last.push(p);
      else runs.push([p]);
    }
    for (const run of runs.reverse()) reqs.push(...deleteRequests(ps, run));
  } else if (c.op === "format") {
    const lost = !c.slot!.p.length ? false : c.slot!.p.every((id) => !liveAt(list, id));
    if (lost || !c.before || !c.fields) return false;
    c.slot!.p.forEach((id, k) => {
      const s = liveAt(list, id);
      if (s && c.before![k]) reqs.push(...unformat(paraOf(list, ps, s), c.before![k], c));
    });
  } else {
    const s = liveAt(list, c.slot!.p[0]);
    if (!s) return false;
    const p = paraOf(list, ps, s);
    if (c.op === "style") {
      if (!c.oldStyle) return false;
      reqs.push(styleReq(p.start, p.end, c.oldStyle));
    } else {
      const loc = findBits(s.own, [[c.slot!.src!, 0, c.replace.length]]);
      if (!loc || loose(p.text.slice(loc.from, loc.to)) !== loose(c.replace)) return false;
      reqs.push(...replaceRequests(p, loc.from, loc.to, c.find), ...restoreReqs(madeAt(p.at[loc.from] ?? p.start, c.find), 0, c.oldRuns));
      s.own.bits = swapBits(s.own.bits, loc.from, loc.to, t.out ?? []).bits;
      s.own.text = p.text.slice(0, loc.from) + c.find + p.text.slice(loc.to);
      s.own.h = hash(s.own.text);
    }
  }
  if (reqs.length) await io.batch(reqs);
  for (const s of added) s.live = false;
  if (gone) {
    gone.live = true;
    gone.own.text ??= c.find;
  }
  return true;
}

/** Requests to give a paragraph back the look it had: each changed field with its old value (one that wasn't set goes
 *  back to default). (pure) */
function unformat(p: Para, b: NonNullable<Change["before"]>[number], c: Change): unknown[] {
  const reqs: unknown[] = [];
  if (c.newList !== undefined) reqs.push(...listFix(p.start, p.end, p.bullet, b.list ?? null));
  if (c.fields!.para.length) reqs.push({ updateParagraphStyle: { range: { startIndex: p.start, endIndex: p.end }, paragraphStyle: b.props, fields: c.fields!.para.join(",") } });
  if (c.fields!.text.length) {
    for (const r of b.runs) {
      if (r.to <= r.from) continue;
      const s = p.at[r.from] ?? p.start;
      const e = (p.at[r.to - 1] ?? s) + 1;
      reqs.push({ updateTextStyle: { range: { startIndex: s, endIndex: e }, textStyle: r.ts, fields: c.fields!.text.join(",") } });
    }
  }
  return reqs;
}

/** Take back a change saved without a place (before Dec 31 2026), by its text. The text above it was saved as "" both
 *  for the top and for a blank line, so without a text that's in the doc exactly once it stays where it is. */
async function undoOld(io: DocIO, ps: Para[], u: Change[]): Promise<boolean> {
  const c = u[u.length - 1];
  const op = c.op ?? "replace";
  const above = (x: Change) => {
    const hits = norm(x.anchor ?? "") ? ps.filter((p) => norm(p.text) === norm(x.anchor!)) : [];
    return hits.length === 1 && !isTable(hits[0]) ? hits[0] : null;
  };
  if (half(u) || (c.op === "insert" && c.slot && !c.slot.at) || u.some((x) => (x.op === "insert" || x.op === "delete") && !above(x))) return false;
  if (op === "replace") {
    // the new text, wherever it is now: the one paragraph that IS it, or the only place it appears
    const hits = ps.map((p) => ({ p, loc: within(p, c.replace) })).filter((h) => h.loc);
    const total = hits.reduce((n, h) => n + (h.p.text.split(c.replace).length - 1 || 1), 0);
    const h = hits.find((x) => norm(x.p.text) === norm(c.replace)) ?? (total === 1 ? hits[0] : undefined);
    if (!h?.loc) return false;
    await io.batch([...replaceRequests(h.p, h.loc.from, h.loc.to, c.find), ...restoreReqs(madeAt(h.p.at[h.loc.from] ?? h.p.start, c.find), 0, c.oldRuns)]);
    return true;
  }
  if (op === "insert" || op === "delete") {
    const run = op === "insert" ? findRun(ps, c.replace.split("\n")) : null;
    if (op === "insert" && !run) return false;
    if (op === "insert") await io.batch(deleteRequests(ps, run!));
    if (op === "insert" && u.length === 1) return true;
    // a delete, or the first half of a move: the paragraph goes back
    const d = u[0];
    const now = op === "insert" ? paragraphs((await io.read()).content) : ps;
    const after = findPara(now, d.anchor!);
    await io.batch([...insertRequests(now, after, d.find.split("\n"), d.styles ?? []), ...(d.oldRuns || d.oldProps ? restoreReqs(madeAt(after!.end, d.find), 0, d.oldRuns, d.oldProps, d.oldList ?? null) : [])]);
    return true;
  }
  if (op === "format" && c.before && c.fields) {
    const reqs = c.before.flatMap((b) => {
      const p = findPara(ps, b.text, b.occ);
      return p ? unformat(p, b, c) : [];
    });
    if (reqs.length) await io.batch(reqs);
    return reqs.length > 0;
  }
  const p = op === "style" ? findPara(ps, c.find) : null;
  if (!p || !c.oldStyle) return false;
  await io.batch([styleReq(p.start, p.end, c.oldStyle)]);
  return true;
}

/** Replay changes (made on Milo's in-memory copy) onto the real doc, in order, each at its own place.
 *  Skips any whose place can't be found for sure (the student changed it since) and reports them.
 *  What's done comes back with its place in the doc as it was right before, ready for Undo. */
export async function redoChanges(io: DocIO, changes: Change[]): Promise<{ done: Change[]; missed: Change[] }> {
  const done: { c: Change; spots: Spot[]; owns: (Own | undefined)[] }[] = [];
  const missed: Change[] = [];
  let list = fresh(changes.find((c) => c.slot?.was)?.slot?.was ?? "");
  for (const u of units(changes)) {
    const ps = paragraphs((await io.read()).content);
    list = match(list, ps);
    const r = half(u) || u.some((c) => !c.slot) ? null : await write(io, list, ps, u[0], u[1]);
    if (!r) missed.push(...u);
    else for (const c of r.made) done.push({ c, spots: c.slot!.at ? r.trace.added : [], owns: c.slot!.at && u.length === 1 ? r.trace.added.map((s) => s.own) : c.slot!.p.map((id) => liveOrGone(list, id)) });
  }
  // number everything by the doc as it was before the first change
  const id = new Map<Own, number>();
  const key = new Map<Spot, [number, number]>();
  let n = 0;
  let r = 0;
  for (const s of list) {
    if (s.orig !== undefined) id.set(s.own, ++n);
    r = s.orig !== undefined ? 0 : r + 1;
    key.set(s, [n, r]);
  }
  for (const s of list) if (!id.has(s.own)) id.set(s.own, id.size + 1);
  const was = list.map((s) => s.orig ?? "").join("");
  return {
    done: done.map(({ c, spots, owns }, i) => {
      const slot: Slot = { ...c.slot!, p: owns.map((o) => (o && id.get(o)) ?? -1), was: i ? undefined : was };
      if (slot.at) slot.at = spots.map((s) => key.get(s) ?? [-1, 0]);
      return { ...c, slot };
    }),
    missed,
  };
}
const liveOrGone = (list: Spot[], id: number) => list.find((s) => s.own.id === id)?.own;

export const docWords = (content: DocEl[]) => words(paragraphs(content).map((p) => p.text).join("\n"));
