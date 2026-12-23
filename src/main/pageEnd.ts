// Did the page move, or is this its end? (Dec 22: he kept "Scrolling for more questions" for 91 s on the empty end of a
// homework. D2L's viewer fades a small zoom bar at every scroll, and the check was a thumbnail of the WHOLE screen.)
//
// Two pictures, before and after a scroll, are compared inside the scrolled area only. "moved": the ink went a distance,
// or the page was replaced (a slide, a new page). "still": what has ink stayed; small things that fade, tick or play do
// not count. "blank": nothing with ink that could tell. When in doubt it is "moved": one look too many, never a hidden
// question. Pure: no screen, no AI.

import type { Box, Gray } from "./samePlace";

export type StepSeen = {
  kind: "moved" | "still" | "blank";
  /** pixels the content went up (after a scroll down) or, below zero, down (after a scroll up); null = not known */
  dy: number | null;
  /** something came onto the screen that was not there before, or nobody can tell. (With "still" or "blank": a few small
   *  words changed. A clock, or a slide with other numbers? Only another picture can tell: pageMove.ts) */
  newInk: boolean;
};

const T = 12; // pixels: the side of a cell
const SAME = 12; // gray levels: noise
const INK = 30; // gray levels: a step from one row to the next that has something to see
const PLAIN = 40; // gray levels: plainly another picture
// points:
const TINY = { width: 100, height: 26 }; // a page counter, a clock
const ROUND = 28; // a spinner
const THIN = 16; // a text cursor, a scroll bar
const FLOAT = { width: 360, height: 100 }; // a bar that floats over the page and fades
const REACH = { x: 16, y: 8 }; // two changes this near belong together (the words of one line)
const EDGE = 8; // ink this near the lower edge may have been cut off there
const PICTURE = 0.15; // of the area: an ad or a small video is not the page

/** Both pictures, cut into cells inside the area. Rows and columns are cells; `y0`, `y1` and `x0` are pixels. */
type Grid = { a: Gray; b: Gray; x0: number; y0: number; y1: number; cols: number; rows: number; same: Uint8Array; inkA: Uint8Array; inkB: Uint8Array; scale: number; paper: number };
/** Some changed cells that belong together: columns c0 to c1 and rows r0 to r1 (both included). */
type Patch = { c0: number; r0: number; c1: number; r1: number };

function grid(a: Gray, b: Gray, area: Box, scale: number, masks: (Box | null)[]): Grid | null {
  const x0 = Math.max(0, Math.round(area.x)), y0 = Math.max(0, Math.round(area.y));
  const x1 = Math.min(b.w, Math.round(area.x + area.width) - 16 * scale); // (not its scroll bar)
  const y1 = Math.min(b.h, Math.round(area.y + area.height));
  const cols = Math.floor((x1 - x0) / T), rows = Math.floor((y1 - y0) / T);
  if (a.w !== b.w || a.h !== b.h || cols < 1 || rows < 1) return null;
  const same = new Uint8Array(cols * rows), inkA = new Uint8Array(cols * rows), inkB = new Uint8Array(cols * rows), count = new Int32Array(256);
  const boxes = masks.filter((m): m is Box => !!m);
  for (let r = 0, k = 0; r < rows; r++)
    for (let c = 0; c < cols; c++, k++) {
      const x = x0 + c * T, y = y0 + r * T;
      count[b.d[y * b.w + x]]++;
      let stays = 1;
      for (let v = y; v < y + T; v++)
        for (let i = v * b.w + x, e = i + T; i < e; i++) {
          if (Math.abs(a.d[i] - b.d[i]) > SAME) stays = 0;
          // (from one row to the next: a line straight up and down looks the same however far it went)
          if (v > y0 && Math.abs(a.d[i] - a.d[i - a.w]) > INK) inkA[k] = 1;
          if (v > y0 && Math.abs(b.d[i] - b.d[i - b.w]) > INK) inkB[k] = 1;
        }
      if (!stays && boxes.some((m) => m.x < x + T && m.x + m.width > x && m.y < y + T && m.y + m.height > y)) stays = 1;
      same[k] = stays;
    }
  return { a, b, x0, y0, y1, cols, rows, same, inkA, inkB, scale, paper: count.indexOf(Math.max(...count)) };
}

/** The changed cells, piece by piece. `reach`: how many cells apart two of them still belong together. */
function patches({ cols, rows, scale }: Grid, changed: (k: number) => boolean, reach?: number): Patch[] {
  const dx = reach ?? Math.ceil((REACH.x * scale) / T), dy = reach ?? Math.ceil((REACH.y * scale) / T), done = new Uint8Array(cols * rows), out: Patch[] = [];
  for (let k = 0; k < done.length; k++) {
    if (done[k] || !changed(k)) continue;
    const p: Patch = { c0: cols, r0: rows, c1: 0, r1: 0 }, todo = [k];
    done[k] = 1;
    while (todo.length) {
      const at = todo.pop()!, c = at % cols, r = (at - c) / cols;
      (p.c0 = Math.min(p.c0, c)), (p.c1 = Math.max(p.c1, c)), (p.r0 = Math.min(p.r0, r)), (p.r1 = Math.max(p.r1, r));
      for (let v = Math.max(0, r - dy); v <= Math.min(rows - 1, r + dy); v++)
        for (let u = Math.max(0, c - dx); u <= Math.min(cols - 1, c + dx); u++) {
          const n = v * cols + u;
          if (!done[n] && changed(n)) (done[n] = 1), todo.push(n);
        }
    }
    out.push(p);
  }
  return out;
}
const within = (p: Patch, k: number, cols: number) => k % cols >= p.c0 && k % cols <= p.c1 && k >= p.r0 * cols && k < (p.r1 + 1) * cols;
const pixels = (G: Grid, p: Patch): Box => ({ x: G.x0 + p.c0 * T, y: G.y0 + p.r0 * T, width: (p.c1 - p.c0 + 1) * T, height: (p.r1 - p.r0 + 1) * T });

/** How big the change in this patch is, in points, and whether it is a picture rather than words on paper. */
function inspect(G: Grid, p: Patch) {
  const box = pixels(G, p), { a, b } = G, countA = new Int32Array(256), countB = new Int32Array(256), diff: number[] = [];
  let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1;
  for (let y = box.y; y < box.y + box.height; y++)
    for (let x = box.x, i = y * b.w + x; x < box.x + box.width; x++, i++) {
      countA[a.d[i]]++, countB[b.d[i]]++;
      if (Math.abs(a.d[i] - b.d[i]) > SAME) diff.push(i), (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
    }
  // words come on their paper, or leave it empty. A bar that fades has a color of its own; an ad or a video has no paper.
  const under = (n: Int32Array) => n.indexOf(Math.max(...n)), was = under(countA), now = under(countB);
  const off = diff.filter((i) => Math.abs(a.d[i] - was) > 10 && Math.abs(b.d[i] - now) > 10).length;
  // (words that went aside by less than a pixel, because one digit is wider, lie on their old place: still words on paper)
  const paper = (n: Int32Array, v: number) => n.subarray(Math.max(0, v - 10), v + 11).reduce((p, q) => p + q, 0) > 0.5 * box.width * box.height;
  const full = diff.length / ((x1 - x0 + 1) * (y1 - y0 + 1)); // (words leave most of their paper as it is)
  return { width: (x1 - x0 + 1) / G.scale, height: (y1 - y0 + 1) / G.scale, cursor: full > 0.85 && isCursor(G, x0, x1 + 1, y0, y1 + 1), picture: Math.abs(was - now) > 10 || (off > 0.5 * diff.length && !(paper(countA, was) && paper(countB, now))) || full > 0.6 };
}
/** A text cursor that came or went: a thin full bar on what is nearly empty without it, and no letter beside it ends where
 *  the bar does. A stroke of a letter does: "Type I" and "Type II" differ by a bar as thin, 13 and 18 by less. */
function isCursor({ a, b, scale }: Grid, x0: number, x1: number, y0: number, y1: number): boolean {
  const w = x1 - x0, h = y1 - y0, gap = 2 * scale, reach = 40 * scale;
  if (w > 3 * scale || h < 10 * scale || h > 3 * THIN * scale || y0 < gap || y1 + gap > a.h || x0 < gap || x1 + gap > a.w) return false;
  const near = (g: Gray, x: number, y: number, v: number) => Math.abs(g.d[y * g.w + x] - v) <= PLAIN;
  return [[a, b], [b, a]].some(([on, off]) => {
    const bar = on.d[(y0 + (h >> 1)) * on.w + x0 + (w >> 1)], bare = (x: number, y: number) => near(off, x, y, paper);
    let paper = bar, full = 0, empty = 0; // (the paper is what differs most from the bar: it may stand partly on a letter)
    for (let y = y0; y < y1; y++) for (let x = x0, v = off.d[y * off.w + x]; x < x1; v = off.d[y * off.w + ++x]) if (Math.abs(v - bar) > Math.abs(paper - bar)) paper = v;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) (full += +near(on, x, y, bar)), (empty += +bare(x, y));
      if (!bare(x0, y) && !bare(x0 - gap, y) && !bare(x1 - 1 + gap, y)) return false; // (a minus that became a plus)
    }
    if (full < 0.85 * w * h || empty < 0.7 * w * h) return false;
    /** a letter ends in this row (a line that goes on beyond it, or turns there, is the frame of a box) */
    const ends = (x: number, y: number, beyond: number) => {
      if (bare(x, y)) return false;
      for (let u = Math.max(0, x - gap); u <= Math.min(off.w - 1, x + gap); u++) if (!bare(u, beyond)) return false;
      return true;
    };
    for (let x = Math.max(0, x0 - reach); x < Math.min(off.w, x1 + reach); x++) if ((x < x0 || x >= x1) && (ends(x, y0, y0 - gap) || ends(x, y1 - 1, y1 - 1 + gap))) return false;
    return true;
  });
}
type Seen = ReturnType<typeof inspect>;
// (one digit that became another changes only a few strokes: something that small is never called a picture)
const big = (s: Seen) => s.width >= 40 && s.height >= 14;
const scrollBar = (s: Seen) => s.width <= THIN && s.height > 3 * THIN;
const tiny = (s: Seen) => scrollBar(s) || (s.width <= ROUND && s.height <= ROUND) || (s.width <= TINY.width && s.height <= TINY.height);
/** a bar that fades in or out over the page, a text cursor: neither new words nor a sign against a distance */
const floats = (s: Seen) => s.cursor || (s.picture && big(s) && s.width <= FLOAT.width && s.height <= FLOAT.height);
/** words on paper that are others now */
const wordy = (s: Seen) => !(s.picture && big(s)) && !s.cursor && !scrollBar(s);
const small = (s: Seen, G: Grid) => s.width * s.height * G.scale ** 2 <= PICTURE * G.cols * G.rows * T * T;

/** Is this cell of b (at y) plainly not what a had dy lower? (3 pixels or more) */
function other({ a, b }: Grid, x: number, y: number, dy: number): boolean {
  let n = 0;
  for (let v = y; v < y + T; v++) for (let i = v * b.w + x, j = (v + dy) * a.w + x, e = i + T; i < e; i++, j++) if (Math.abs(a.d[j] - b.d[i]) > PLAIN && ++n > 2) return true;
  return false;
}

/** The distances the content may have gone up from a to b: equal pieces of rows vote. */
function distances({ a, b, x0, y0, y1, cols, rows, same }: Grid): number[] {
  const votes = new Map<number, number>(), wide = 4;
  /** a number for this piece of a row; null = nothing to see */
  const key = (g: Gray, y: number, x: number) => {
    let k = 7, lo = 255, hi = 0;
    for (let i = y * g.w + x, e = i + wide * T; i < e; i++) {
      const v = g.d[i];
      (k = (Math.imul(k, 31) + v) | 0), (lo = v < lo ? v : lo), (hi = v > hi ? v : hi);
    }
    return hi - lo > INK ? k : null;
  };
  for (let c = 0; c + wide <= cols; c += 2) {
    let live = false;
    for (let r = 0; r < rows && !live; r++) for (let u = c; u < c + wide; u++) if (!same[r * cols + u]) live = true;
    if (!live) continue;
    const at = new Map<number, number[]>(), x = x0 + c * T;
    for (let y = y0; y < y1; y++) {
      const k = key(a, y, x);
      if (k === null) continue;
      const rowsOf = at.get(k);
      rowsOf ? rowsOf.push(y) : at.set(k, [y]);
    }
    for (let y = y0; y < y1; y++) {
      const k = key(b, y, x), from = k === null ? undefined : at.get(k);
      if (from && from.length <= 24) for (const f of from) if (f > y) votes.set(f - y, (votes.get(f - y) ?? 0) + 1);
    }
  }
  return [...votes].sort((p, q) => q[1] - p[1]).slice(0, 12).map(([d]) => d);
}

/** If the content went up by d: how many cells say so, how many speak against it, and the cells of the picture after
 *  the scroll that came from nowhere. */
function score(G: Grid, d: number, up: boolean) {
  const { a, x0, y0, y1, cols, rows, same, inkA, inkB, paper } = G, fresh = new Set<number>(), against = new Set<number>();
  let moved = 0;
  // (where the page itself is, from top to bottom: nothing ever changes in the bars above and below it)
  const top = y0 + Math.floor(same.indexOf(0) / cols) * T, end = Math.min(y1, y0 + (Math.floor(same.lastIndexOf(0) / cols) + 1) * T);
  /** something that does not scroll lies there (a bar over the page) */
  const covered = (c: number, y: number) => {
    const r = Math.min(rows - 1, Math.floor((y - y0) / T)), q = Math.min(rows - 1, r + 1), i = (y + T / 2) * a.w + x0 + c * T + T / 2;
    return !!same[r * cols + c] && !!same[q * cols + c] && Math.abs(a.d[i] - paper) > PLAIN;
  };
  for (let r = 0, k = 0; r < rows; r++)
    for (let c = 0; c < cols; c++, k++) {
      if (same[k]) continue;
      const x = x0 + c * T, y = y0 + r * T;
      // where it came from, or where it went, was or is on the screen: then it says yes or no to this distance
      if (inkB[k]) {
        if (y + d + T <= y1 && !other(G, x, y, d)) moved++;
        else {
          if (y + d + T <= end && !covered(c, y + d)) against.add(k);
          if (!up) fresh.add(k);
        }
      }
      if (inkA[k] && (y - d < y0 || other(G, x, y - d, d))) {
        if (y - d >= top && !covered(c, y - d)) against.add(k);
        if (up) fresh.add(k);
      }
    }
  return { d, moved, against, fresh };
}

/** Did something end just at the edge the page came in from (the lower one after a scroll down)? It may have been cut off. */
function atEdge(G: Grid, up: boolean): boolean {
  const { x0, y0, y1, cols, rows, same, inkB, scale } = G, g = up ? G.b : G.a, dir = up ? 1 : -1;
  // the bar at that side, if there is one: rows that stay, up to the last one with something on it
  let edge = up ? y0 : y1;
  for (let r = up ? 0 : rows - 1; r >= 0 && r < rows; r += dir) {
    let stays = true, bar = false;
    for (let c = 0; c < cols && stays; c++) {
      stays = !!same[r * cols + c];
      if (inkB[r * cols + c]) bar = true;
    }
    if (!stays) break;
    if (bar) edge = y0 + (up ? r + 1 : r) * T;
  }
  for (let y = Math.max(1, up ? edge + 1 : edge - EDGE * scale); y < Math.min(g.h, up ? edge + EDGE * scale : edge); y++)
    for (let c = 0; c < cols; c++) {
      if (same[Math.min(rows - 1, Math.floor((y - y0) / T)) * cols + c]) continue;
      for (let i = y * g.w + x0 + c * T, e = i + T; i < e; i++) if (Math.abs(g.d[i] - g.d[i - g.w]) > INK) return true;
    }
  return false;
}

/** The distance that explains the ink, if there is one. `quiet`: all that changed are small things that may well do so
 *  on a page that stands still, so all that it does not explain counts against it. */
function distance(G: Grid, up: boolean, asked: number | undefined, quiet: boolean): StepSeen | null {
  const goal = asked === undefined ? NaN : Math.round(asked * G.scale);
  const speaks = ({ against: cells, fresh }: ReturnType<typeof score>) => {
    if (quiet) return new Set([...cells, ...fresh]).size;
    if (!cells.size) return 0;
    const floating = patches(G, (k) => cells.has(k)).filter((p) => floats(inspect(G, p)));
    return [...cells].filter((k) => !floating.some((p) => within(p, k, G.cols))).length;
  };
  const tried = [...new Set([goal, ...distances(G)])].filter((d) => d > 0 && d < G.y1 - G.y0).map((d) => score(G, d, up)).filter((s) => s.moved >= 3).map((s) => ({ ...s, against: speaks(s) }));
  const best = tried.sort((p, q) => q.moved - q.against - (p.moved - p.against))[0];
  if (!best) return null;
  // (or a lot of ink says one distance and next to none another: the rest of the area has a busy window in it)
  const next = Math.max(0, ...tried.filter((s) => Math.abs(s.d - best.d) > 2 * G.scale).map((s) => s.moved));
  const clear = !quiet && best.moved >= 20 && best.moved >= (Math.abs(best.d - goal) <= 2 * G.scale ? 2 : 4) * next;
  if (best.moved < best.against && !clear) return null;
  // a page that repeats itself (lines to write on) fits more than one distance
  const also = tried.filter((s) => Math.abs(s.d - best.d) > 2 * G.scale && s.moved >= 0.9 * best.moved && s.against <= 1.1 * best.against + 1);
  const sure = also.length ? [best, ...also].find((s) => Math.abs(s.d - goal) <= 2 * G.scale) : best;
  const isNew = () => patches(G, (k) => best.fresh.has(k)).some((p) => !floats(inspect(G, p)));
  return { kind: "moved", dy: sure ? (up ? -sure.d : sure.d) : null, newInk: also.length > 0 || atEdge(G, up) || isNew() };
}

/** What a scroll did, from the picture before it and the one after it. `area` is in pixels, `asked` in points; `masks`
 *  (pixels) do not count: the mouse pointer, a video that was playing. */
export function pageStep(before: Gray, after: Gray, area: Box, scale: number, o: { up?: boolean; asked?: number; masks?: (Box | null)[] } = {}): StepSeen {
  // (after a scroll up, it is the picture after it that would have to go up to give the one before)
  const up = !!o.up, G = up ? grid(after, before, area, scale, o.masks ?? []) : grid(before, after, area, scale, o.masks ?? []);
  if (!G) return { kind: "moved", dy: null, newInk: true };
  const { same, inkA, inkB } = G;
  let stayed = false, a = false, b = false;
  same.forEach((s, k) => (s ? (stayed ||= !!inkB[k]) : ((a ||= !!inkA[k]), (b ||= !!inkB[k]))));
  const rest = stayed ? "still" : "blank", seen = patches(G, (k) => !same[k]).map((p) => inspect(G, p));
  if (seen.every((s) => s.cursor)) return { kind: rest, dy: 0, newInk: false };
  // a few small things that changed, or the page?
  const words = seen.filter(wordy);
  const quiet = words.length <= 3 && seen.every((s) => tiny(s) || (s.picture && small(s, G)));
  return (a && b ? distance(G, up, o.asked, quiet) : null) ?? (quiet ? { kind: rest, dy: 0, newInk: words.length > 0 } : { kind: "moved", dy: null, newInk: true });
}

/** Is there nothing of the page in `after`, only what was in the same spot before (bars), a bar that fades, or two small
 *  things (a page counter, a clock)? */
export function bare(before: Gray, after: Gray, area: Box, scale: number, masks: (Box | null)[] = []): boolean {
  const G = grid(before, after, area, scale, masks);
  const came = G ? patches(G, (k) => !G.same[k] && !!G.inkB[k]).map((p) => inspect(G, p)).filter((s) => !floats(s)) : [];
  return !!G && came.length <= 2 && came.every(tiny);
}

/** What floats over the page while it scrolls by `dy` (a zoom bar, a page bubble): solid patches that did not go with the
 *  page. In pixels, with the line of small words that such a bar often has above it. */
export function floating(before: Gray, after: Gray, area: Box, scale: number, dy: number): Box[] {
  const G = grid(before, after, area, scale, []);
  if (!G || !dy) return [];
  const { x0, y0, cols, rows, paper } = G;
  /** cells that are mostly not paper */
  const solid = (g: Gray) => {
    const out = new Uint8Array(cols * rows);
    for (let r = 0, k = 0; r < rows; r++)
      for (let c = 0; c < cols; c++, k++) {
        let n = 0;
        for (let y = y0 + r * T; y < y0 + (r + 1) * T; y++) for (let i = y * g.w + x0 + c * T, e = i + T; i < e; i++) if (Math.abs(g.d[i] - paper) > 20) n++;
        out[k] = n > 0.6 * T * T ? 1 : 0;
      }
    const all = patches(G, (k) => !!out[k], 1);
    return all.map((p) => pixels(G, p)).filter((b) => b.width >= 40 * scale && b.height >= 14 * scale && b.width <= FLOAT.width * scale && b.height <= FLOAT.height * scale);
  };
  const was = solid(before), now = solid(after), near = (p: number, q: number) => Math.abs(p - q) <= 2 * T;
  const went = (p: Box, others: Box[], by: number) => others.some((q) => near(p.x, q.x) && near(p.y + by, q.y) && near(p.width, q.width) && near(p.height, q.height));
  const all = [...was.filter((p) => !went(p, now, -dy)), ...now.filter((p) => !went(p, was, dy))];
  return all.map((b) => ({ x: b.x - T, y: b.y - 36 * scale, width: b.width + 2 * T, height: b.height + 36 * scale + T }));
}

/** What still goes on between two pictures with no scroll in between (a video, a spinner, a clock), in pixels: it is no
 *  sign of a move. Words that came late are not in it. null = so much that the page itself is still on its way. */
export function stirs(first: Gray, second: Gray, area: Box, scale: number): Box[] | null {
  const G = grid(first, second, area, scale, []);
  if (!G) return null;
  const all = patches(G, (k) => !G.same[k]), size = all.map((p) => pixels(G, p)).reduce((n, b) => n + b.width * b.height, 0);
  if (size > 0.4 * G.cols * G.rows * T * T) return null;
  return all.filter((p) => ((s) => s.picture || tiny(s))(inspect(G, p))).map((p) => pixels(G, p));
}

/** Where words are others now on a page that stands still, in pixels. A bar that fades over a question leaves it what it was. */
export function rewritten(before: Gray, after: Gray, area: Box, scale: number, masks: (Box | null)[] = []): Box[] {
  const G = grid(before, after, area, scale, masks);
  return G ? patches(G, (k) => !G.same[k]).filter((p) => wordy(inspect(G, p))).map((p) => pixels(G, p)) : [];
}

/** The page has ended when two scrolls in a row did not move it. (One "blank" may only be a long empty answer space.) */
export class PageEnd {
  private n = 0;
  add(s: StepSeen): boolean {
    this.n = s.kind === "moved" ? 0 : this.n + 1;
    return this.n >= 2;
  }
  reset(): void {
    this.n = 0;
  }
}
