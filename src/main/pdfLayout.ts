// Puts the letters of a PDF page in reading order: a PDF only says "draw this letter here", in any order, often with
// no spaces at all. Used by pdfText.ts only. Pure. Every step is a sort or one pass, so a page made to be slow is not.

/** A stretch of letters drawn side by side. `u` along the line, `v` up; `size` the letters' height, `em` their scale
 *  along the line. `sp`: a space was drawn just before it. */
type Run = { t: string; u0: number; u1: number; v: number; size: number; em: number; sp: boolean; n: number };
type Turn = { cos: number; sin: number; runs: Run[]; space: boolean; seen: Map<string, number[]>; end: { run: Run; c: string; u0: number; u1: number } | null };
type Word = { t: string; u0: number; u1: number };
/** `gutter`: how wide a gap in this line must be to be more than the space between two of its words. */
type Line = { v: number; size: number; words: Word[]; gutter: number };

/** A gap this wide (in ems) is a space even when none was drawn. */
const SPACE_EM = 0.12;
/** A gap this wide, in the same place on line after line, is the space between two columns. */
const COLUMN_EM = 0.8;
/** Marks TeX draws first and then puts the letter under (the last one is the stroke that makes "=" into "≠"). */
const MARKS: Record<string, string> = { "`": "\u0300", "´": "\u0301", "ˆ": "\u0302", "^": "\u0302", "˜": "\u0303", "~": "\u0303", "¯": "\u0304", "˘": "\u0306", "˙": "\u0307", "¨": "\u0308", "˚": "\u030a", "˝": "\u030b", "ˇ": "\u030c", "¸": "\u0327", "˛": "\u0328", "\u0338": "\u0338" };
/** Stands for letters the file doesn't say (one for a whole run of them). */
const UNKNOWN = "\ufffd";
const LETTER = /^\p{L}$/u;
/** Ligatures, full width and styled letters become plain ones. Not ² or ½: "1½" would turn into "11/2". */
const plain = (s: string) => s.replace(/[^\u00b2\u00b3\u00b9\u00bc-\u00be\u2070-\u209f\u2150-\u215f]+/g, (x) => x.normalize("NFKC"));

export class PageLetters {
  private turns = new Map<number, Turn>();
  /** Letters put on the page, and how many of them the file doesn't say. */
  chars = 0;
  private lost = 0;

  /** One drawn letter: its place, the direction of its line (`dx`,`dy`, any length), its width along it. */
  add(t: string | null, x: number, y: number, dx: number, dy: number, wide: number, em: number, size: number) {
    const len = Math.hypot(dx, dy);
    if (!(len > 0) || !(size > 0) || !(em > 0) || !Number.isFinite(x + y + len + wide + em + size) || Math.abs(x) + Math.abs(y) > 1e7) return;
    const key = Math.round((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    let g = this.turns.get(key);
    // upright text is by far the most: exactly level, so rounding never tilts it
    if (!g) this.turns.set(key, (g = { cos: key % 90 ? dx / len : Math.round(dx / len), sin: key % 90 ? dy / len : Math.round(dy / len), runs: [], space: false, seen: new Map(), end: null }));
    if (t === "") return;
    if (t !== null && !t.trim()) { g.space = true; return; }
    const u0 = x * g.cos + y * g.sin;
    const v = y * g.cos - x * g.sin;
    const u1 = u0 + Math.max(0, wide);
    if (t !== null && this.twice(g, t, u0, v, em)) return;
    this.chars += t?.length ?? 1;
    const last = g.runs[g.runs.length - 1];
    if (t === null) {
      this.lost++;
      t = UNKNOWN;
      if (last?.t.endsWith(UNKNOWN) && Math.abs(v - last.v) < 0.12 * size && u0 - last.u1 < SPACE_EM * em && u0 - last.u1 > -0.35 * em) return void (last.u1 = Math.max(last.u1, u1));
    }
    if (!g.space && last && this.marked(g, t, u0, u1, v, size, em)) return;
    const gap = last ? u0 - last.u1 : 0;
    const level = !!last && Math.abs(v - last.v) < 0.12 * size;
    if (last && level && !g.space && gap < SPACE_EM * em && gap > -0.35 * em && size < last.size * 1.25 && last.size < size * 1.25) {
      last.t += t;
      last.n++;
      last.u1 = Math.max(last.u1, u1);
    } else {
      g.runs.push({ t, u0, u1, v, size, em, sp: g.space && level && gap > -0.2 * em, n: 1 });
    }
    g.space = false;
    g.end = { run: g.runs[g.runs.length - 1], c: t, u0, u1 };
  }

  /** The same letter again in the same place: bold or a shadow made by drawing twice. */
  private twice(g: Turn, t: string, u: number, v: number, em: number): boolean {
    const cell = em * 0.2;
    const [cu, cv] = [Math.round(u / cell), Math.round(v / cell)];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const at = g.seen.get(`${t}|${cu + a}|${cv + b}`);
      if (at && Math.abs(at[0] - u) < 0.06 * em && Math.abs(at[1] - v) < 0.06 * em) return true;
    }
    g.seen.set(`${t}|${cu}|${cv}`, [u, v]);
    return false;
  }

  /** An accent drawn over a letter, before it or after it: one letter ("caf" "´" "e" is "café"). */
  private marked(g: Turn, t: string, u0: number, u1: number, v: number, size: number, em: number): boolean {
    const e = g.end;
    if (!e || Math.abs(v - e.run.v) > 0.6 * size) return false;
    const mid = (a: number, b: number) => (a + b) / 2;
    const base = (c: string) => (c === "ı" ? "i" : c === "ȷ" ? "j" : c);
    const over = (m0: number, m1: number, l0: number, l1: number) => mid(m0, m1) > l0 - 0.05 * em && mid(m0, m1) < l1 + 0.05 * em && l1 > l0;
    const { run } = e;
    if (MARKS[e.c] && (LETTER.test(t) || e.c === "\u0338") && over(e.u0, e.u1, u0, u1)) {
      const whole = (base(t) + MARKS[e.c]).normalize("NFC");
      if (run.n === 1) Object.assign(run, { v, size, em, u0 });
      run.t = run.t.slice(0, -e.c.length) + whole;
      run.u1 = Math.max(run.n === 1 ? u1 : run.u1, u1);
      g.end = { run, c: whole, u0, u1 };
      return true;
    }
    if (e.c === "/" && t === "∈" && over(e.u0, e.u1, u0, u1)) {
      run.t = `${run.t.slice(0, -1)}∉`;
      run.u1 = Math.max(run.u1, u1);
      return true;
    }
    if (MARKS[t] && LETTER.test(e.c) && over(u0, u1, e.u0, e.u1)) {
      const whole = (base(e.c) + MARKS[t]).normalize("NFC");
      run.t = run.t.slice(0, -e.c.length) + whole;
      g.end = { ...e, c: whole };
      return true;
    }
    return false;
  }

  /** The page's words: level text first, then text turned another way (a side label, a watermark). "" when more than a
   *  third of the letters are unknown: what is left of such a page says something else than the page does. */
  async text(pause: () => Promise<void> = async () => {}): Promise<string> {
    if (this.lost * 3 > this.chars) return "";
    const turns = [...this.turns].sort((a, b) => (a[0] ? 1 : 0) - (b[0] ? 1 : 0) || b[1].runs.length - a[1].runs.length || a[0] - b[0]);
    const out: string[] = [];
    for (const [, g] of turns) {
      await pause();
      const lines = linesOf(g.runs);
      await pause();
      for (const l of inOrder(lines)) {
        const t = plain(l).replace(/\s+/g, " ").replace(/\ufffd(?: ?\ufffd)+/g, UNKNOWN).trim();
        if (t) out.push(t);
      }
    }
    return out.join("\n");
  }
}

/** Which runs stand on one line. A small raised or lowered run (an exponent, a footnote mark) belongs to the line of
 *  the letters it was drawn next to, else to the line it overlaps most; the biggest letters decide where a line is. */
function linesOf(runs: Run[]): Line[] {
  const rows: { v: number; size: number; runs: Run[] }[] = [];
  const rowOf = new Int32Array(runs.length).fill(-1);
  const near = new Map<number, number[]>(); // rows by height, so a run is only held against the rows around it
  const STEP = 6;
  /** How much of a run stands inside a row, 0 to 1. */
  const inside = (r: Run, k: number) => (Math.min(r.v + 0.7 * r.size, rows[k].v + 0.7 * rows[k].size) - Math.max(r.v - 0.2 * r.size, rows[k].v - 0.2 * rows[k].size)) / (0.9 * r.size);
  const order = runs.map((_r, i) => i).sort((a, b) => Math.round(runs[b].size * 2) - Math.round(runs[a].size * 2) || a - b);
  for (const i of order) {
    const r = runs[i];
    const before = i ? runs[i - 1] : null;
    let best = before && rowOf[i - 1] >= 0 && Math.abs(r.u0 - before.u1) < 0.5 * before.em && inside(r, rowOf[i - 1]) > 0.3 ? rowOf[i - 1] : -1;
    let most = 0.5;
    if (best < 0) for (const k of (near.get(Math.floor(r.v / STEP)) ?? []).slice(-40)) {
      const part = inside(r, k);
      if (part > most) (most = part), (best = k);
    }
    if (best < 0) {
      best = rows.push({ v: r.v, size: r.size, runs: [] }) - 1;
      const from = Math.floor((r.v - 0.5 * r.size) / STEP);
      for (let k = from; k <= Math.min(from + 200, Math.floor((r.v + r.size) / STEP)); k++) (near.get(k) ?? near.set(k, []).get(k)!).push(best);
    }
    rows[best].runs.push(r);
    rowOf[i] = best;
  }
  return rows.sort((a, b) => b.v - a.v).map((row) => {
    const words = wordsOf(row.runs);
    // a line stretched to fill its width has wide gaps everywhere: none of them is a column's
    const gaps = words.slice(1).map((w, i) => w.u0 - words[i].u1).sort((a, b) => a - b);
    return { v: row.v, size: row.size, words, gutter: Math.max(COLUMN_EM * row.size, gaps.length > 3 ? 1.7 * gaps[gaps.length >> 2] : 0) };
  });
}

/** One line's runs, left to right, as words. */
function wordsOf(runs: Run[]): Word[] {
  const s = runs.map((r, i) => ({ r, i })).sort((a, b) => a.r.u0 - b.r.u0 || a.i - b.i).map((x) => x.r);
  // "E D U C A T I O N" set wide: single letters, all the same gap apart, are one word, not nine
  let loose = 0;
  if (s.length >= 5 && s.filter((r) => r.n === 1 && LETTER.test(r.t)).length >= s.length * 0.8) {
    const gaps: number[] = [];
    for (let i = 1; i < s.length; i++) if (!s[i].sp) gaps.push((s[i].u0 - s[i - 1].u1) / s[i].em);
    gaps.sort((a, b) => a - b);
    const mid = gaps[gaps.length >> 1] ?? 0;
    if (gaps.length >= 4 && mid < 0.7) loose = mid * 1.6;
  }
  const out: { parts: string[]; u0: number; u1: number }[] = [];
  let em = 0;
  for (const r of s) {
    const w = out[out.length - 1];
    const gap = w ? r.u0 - w.u1 : 0;
    const scale = Math.min(em, r.em);
    if (!w || r.sp || gap > Math.max(SPACE_EM, loose) * scale || gap < -0.6 * scale) out.push({ parts: [r.t], u0: r.u0, u1: r.u1 });
    else w.parts.push(r.t), (w.u1 = Math.max(w.u1, r.u1));
    em = r.em;
  }
  return out.map((w) => ({ t: w.parts.join(""), u0: w.u0, u1: w.u1 }));
}

type Side = (l: Line, w: Word) => number;
/** The lines as text, top to bottom. Where two columns of running text stand side by side with a clear gap, the left
 *  one is read whole before the right one; a table keeps its rows (its cells are short). */
function inOrder(lines: Line[], depth = 0): string[] {
  const rows = () => lines.map((l) => l.words.map((w) => w.t).join(" "));
  if (depth > 5 || lines.length < 3 || lines.length > 2000) return rows();
  // where a right column could start: the places where line after line starts again after a gap
  const edges = new Map<number, number>();
  for (const l of lines) l.words.forEach((w, i) => {
    if (i && w.u0 - l.words[i - 1].u1 < l.gutter) return;
    const k = Math.round(w.u0 / 3);
    edges.set(k, (edges.get(k) ?? 0) + 1);
  });
  const often = [...edges].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 8).map(([k]) => k);
  // most lines of a list start further in than its bullets do: the few marks just left of such a place count too
  const marks = [...edges.keys()].filter((k) => !often.includes(k) && often.some((o) => k < o && k > o - 18)).sort((a, b) => a - b).slice(0, 12);
  const tries = [...often, ...marks].map((k) => k * 3);
  let best: { from: number; to: number; x: number; score: number } | null = null;
  for (const x of tries) {
    const side: Side = (l, w) => (w.u0 >= x - 3 ? 1 : w.u1 <= x + 1.5 - l.gutter ? -1 : 0);
    for (let i = 0; i < lines.length; ) {
      if (lines[i].words.some((w) => !side(lines[i], w))) { i++; continue; }
      let j = i;
      // (a footer far below is not the end of a column)
      while (j < lines.length && (j === i || lines[j - 1].v - lines[j].v < 3.5 * Math.max(lines[j].size, lines[j - 1].size)) && lines[j].words.every((w) => side(lines[j], w))) j++;
      const cut = band(lines, i, j, side);
      if (cut && (!best || cut.score > best.score || (cut.score === best.score && x < best.x))) best = { ...cut, x };
      i = j;
    }
  }
  if (!best) return rows();
  const { from, to } = best;
  const x = best.x;
  const inside = lines.slice(from, to);
  const part = (keep: (w: Word) => boolean) => inside.map((l) => ({ ...l, words: l.words.filter(keep) })).filter((l) => l.words.length);
  return [...inOrder(lines.slice(0, from), depth + 1), ...inOrder(part((w) => w.u0 < x - 3), depth + 1), ...inOrder(part((w) => w.u0 >= x - 3), depth + 1), ...inOrder(lines.slice(to), depth + 1)];
}

/** Lines i to j never cross the gap: do they hold two columns of running text, and from which line to which? */
function band(lines: Line[], i: number, j: number, side: Side): { from: number; to: number; score: number } | null {
  const right = (l: Line) => l.words.some((w) => side(l, w) > 0);
  let from = i;
  while (from < j && !right(lines[from])) from++; // what is only on the left above them comes first anyway
  let to = j;
  while (to > from && !right(lines[to - 1])) to--;
  // the left column may run on below the right one, as long as its lines stay as close together
  const steps: number[] = [];
  for (let k = from + 1; k < to; k++) steps.push(lines[k - 1].v - lines[k].v);
  steps.sort((a, b) => a - b);
  const usual = (steps[steps.length >> 1] ?? 0) * 1.6;
  while (to < j && lines[to - 1].v - lines[to].v <= usual) to++;
  const n = [0, 0];
  const chars = [0, 0];
  for (let k = from; k < to; k++) {
    const had = [0, 0];
    for (const w of lines[k].words) had[side(lines[k], w) > 0 ? 1 : 0] += w.t.length + 1;
    for (const q of [0, 1]) if (had[q]) n[q]++, (chars[q] += had[q]);
  }
  if (n[0] < 3 || n[1] < 3 || chars[0] / n[0] < 18 || chars[1] / n[1] < 18) return null;
  return { from, to, score: Math.min(chars[0], chars[1]) };
}
