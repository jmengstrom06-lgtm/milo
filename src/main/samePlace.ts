// A question is known by WHERE IT IS on the page (Dec 22: 2 problems became 7). Milo does the scrolling, so he knows
// how the page moved (`moved`); the pixels only confirm it. A "stretch" is a run of looks known to be one page: inside
// it every look has a position, and a question's spot is that position plus its box. Same stretch and same spot = the
// same question. Another stretch = always new: a repeat is tolerable, a hidden question is not. No AI, no comparing of
// words.
//
// Pure on purpose: pictures live only in this memory (never on disk, in a log or on the network) and are dropped when
// the run ends.

import { pageStep, rewritten } from "./pageEnd";

export type Gray = { w: number; h: number; d: Uint8Array };
export type Box = { x: number; y: number; width: number; height: number };
/** One question the AI read. `printed`: its number is on the page (undefined = the AI was not asked). Boxes are pixels. */
export type PlaceItem = { label: string; box: Box; answer?: string; printed?: boolean };
export type Place = { place: number; fuller: boolean };
/** What Milo did to the page. `by`: points he asked for (absent = a Page Down, distance unknown); `area`: where, in pixels.
 *  "back": to where the student was, the look remembered with `anchor()`. */
export type Move = { kind: "down" | "up"; by?: number; area?: Box; /** something floats there over the page (a zoom bar): it does not count */ floats?: Box[] } | { kind: "top" } | { kind: "next" } | { kind: "back"; area?: Box };

const MAX_AGE = 10 * 60_000;
const BUDGET = 3000; // ms for one look; when it runs out everything is new
const WAITING = 12; // kept looks that nobody has asked about yet
const T = 12; // pixels: the side of a tile
const HOME = 40; // points: how far off the way back may end
const NEAR = 40; // points a box may be off when the page itself prints the question's number
const PATCH = { width: 320, height: 48 }; // points: one small change (a caret, a spinner, a typed answer)
const BUBBLE = { width: 140, height: 40 }; // points: something that floats over the paper (a page bubble)
const SPACE = 16, LINE = 20; // points: the widest space between two words, and a bit more than the height of a letter
const HEAD = { width: 320, height: 48, end: 120 }; // points: a button that changes in the browser's own bar, and how far down the screen that bar goes
const COUNTER = { width: 160, height: 28, white: 160, top: 280, end: 60, pad: 12 }; // points: a page counter or a timer in a bar; how far down a bar can be (as white as the paper, or not), and the empty part under it

/** What Milo did since the last look: scrolls add up; `jumped` = he pressed Next or went to the top in between. */
type Step = { down: number; up: number; known: boolean; jumped: boolean; area?: Box; back?: boolean; floats?: Box[] };
const REST: Step = { down: 0, up: 0, known: true, jumped: false };
type Look = { g: Gray; mask: Box[]; scale: number; at: number; items: PlaceItem[]; step: Step };
/** `fixed`: it stands still on the screen while the page scrolls beside it (its box is where it is on the screen). */
type Spot = PlaceItem & { place: number; fixed?: boolean };
/** One way the page may have moved: pixels down. `live`: the columns where anything moved at all. `far`: further than he
 *  can have scrolled (never taken, but it can make another way doubtful). `short`: less than he asked for;
 *  `exact`: just what he asked for; `patch`: what is new on the paper, or gone from it; `blank`: nothing with ink on it was on both screens;
 *  `dirty`: everything that would have changed (a page counter, an ad): only printed numbers can prove such a way;
 *  `bars`: where the page itself is, from top to bottom; `redrawn`: too much came on empty paper, or went from it: another page. */
type Shift = { d: number; live?: (box: Box) => boolean; far?: boolean; short?: boolean; exact?: boolean; patch?: Bounds[]; blank?: boolean; dirty?: Bounds[]; bars?: [number, number]; redrawn?: boolean };
/** ... and which known question each question would then be. `clash`: a printed number would sit on another one's spot;
 *  `proof`: how many printed numbers would sit on their own. */
type Fit = Shift & { known: (Spot | undefined)[]; clash: boolean; proof: number; slack: { sum: number; n: number } };

// ---------- how far did the page move? -----------------------------------------------------------
const inside = (all: Box[], x: number, y: number) => all.some((k) => x >= k.x && x < k.x + k.width && y >= k.y && y < k.y + k.height);
/** Pixels of a tile that differ: [at all, plainly]. (x, y) in b, dy lower in a. The mouse pointer does not count. */
function differ(a: Look, b: Look, x: number, y: number, dy: number, w = T, h = T): [number, number] {
  let some = 0, plain = 0;
  for (let r = y; r < y + h; r++)
    for (let c = x, i = (r + dy) * a.g.w + x, j = r * b.g.w + x; c < x + w; c++, i++, j++) {
      const d = Math.abs(a.g.d[i] - b.g.d[j]);
      if (d > 12 && !inside(b.mask, c, r) && !inside(a.mask, c, r + dy)) some++, (plain += d > 40 ? 1 : 0);
    }
  return [some, plain];
}
/** The box around some pixels. */
class Bounds {
  x0 = Infinity;
  y0 = Infinity;
  x1 = -Infinity;
  y1 = -Infinity;
  add(x: number, y: number): void {
    this.x0 = Math.min(this.x0, x);
    this.y0 = Math.min(this.y0, y);
    this.x1 = Math.max(this.x1, x + 1);
    this.y1 = Math.max(this.y1, y + 1);
  }
  fits(w: number, h: number): boolean {
    return this.x1 - this.x0 <= w && this.y1 - this.y0 <= h;
  }
  /** A blinking text cursor in look L: a thin bar, taller than the letters beside it (the I of "Type I" is not). */
  caret({ g, scale }: Look): boolean {
    if (!this.fits(3 * scale, 40 * scale) || this.y1 - this.y0 < 10 * scale) return false;
    const reach = 40 * scale, x0 = Math.max(0, this.x0 - reach), x1 = Math.min(g.w, this.x1 + reach);
    for (let y = this.y0; y < this.y0 + scale; y++)
      for (let x = x0; x < x1; x++) if ((x < this.x0 || x >= this.x1) && Math.abs(g.d[y * g.w + x] - g.d[y * g.w + x0]) > 40) return false;
    return true;
  }
  join(o: Bounds): void {
    this.add(o.x0, o.y0);
    this.add(o.x1 - 1, o.y1 - 1);
  }
  touches(o: Bounds, by: number): boolean {
    return this.x0 < o.x1 + by && o.x0 < this.x1 + by && this.y0 < o.y1 + by && o.y0 < this.y1 + by;
  }
}
/** Does all this, piece by piece, take up more room than a page bubble? */
function big(all: Bounds[], scale: number): boolean {
  const spots: Bounds[] = [];
  for (const p of all) {
    // (one piece may tie several together)
    const near = spots.filter((q) => q.touches(p, T)), sum = Object.assign(new Bounds(), p);
    for (const q of near) sum.join(q), spots.splice(spots.indexOf(q), 1);
    if (!sum.fits(BUBBLE.width * scale, BUBBLE.height * scale)) return true;
    spots.push(sum);
  }
  return false;
}
/** What changed inside this box (the whole screen when absent), in place or if it was dy lower before: any pixel counts. null = nothing. */
function changes(a: Look, b: Look, box: Box = { x: 0, y: 0, width: b.g.w, height: b.g.h }, dy = 0): Bounds | null {
  const all = new Bounds(), { w, h, d } = b.g;
  const x0 = Math.max(0, Math.round(box.x)), x1 = Math.min(w, Math.round(box.x + box.width)), y1 = Math.min(h, h - dy, Math.round(box.y + box.height));
  for (let y = Math.max(0, -dy, Math.round(box.y)); y < y1; y++)
    for (let x = x0, i = y * w + x; x < x1; x++, i++) if (Math.abs(a.g.d[i + dy * w] - d[i]) > 12 && !inside(a.mask, x, y + dy) && !inside(b.mask, x, y)) all.add(x, y);
  return all.x1 > 0 ? all : null;
}
/** The screen stood still: what changed all the same, tile by tile. */
function stuck(a: Look, b: Look): Shift {
  const { w, h, d } = b.g, count = new Int32Array(256), dirty: Bounds[] = [], came: Bounds[] = [], went: Bounds[] = [];
  for (let i = 0; i < d.length; i += 7) count[d[i]]++;
  const paper = count.indexOf(Math.max(...count));
  const empty = ({ g }: Look, x: number, y: number) => {
    for (let r = y; r < Math.min(h, y + T); r++) for (let c = x; c < Math.min(w, x + T); c++) if (Math.abs(g.d[r * w + c] - paper) > 10) return false;
    return true;
  };
  for (let y = 0; y < h; y += T)
    for (let x = 0; x < w; x += T) {
      const c = changes(a, b, { x, y, width: T, height: T });
      if (!c) continue;
      dirty.push(c);
      if (empty(a, x, y)) came.push(c);
      else if (empty(b, x, y)) went.push(c);
    }
  return { d: 0, dirty, redrawn: big(came, b.scale) || big(went, b.scale) };
}

/** Every distance the page may have gone up from `a` to `b`: the ones where nothing in the part both show has changed
 *  ("clean": each tile moved by it, or stayed, like a toolbar or a side panel); if there is none, the distance Milo asked
 *  for when only a text cursor, a spinner or something typed on empty paper is in the way; else what may still be proven
 *  by printed numbers ("dirty"). */
function shifts(a: Look, b: Look, area: Box, asked: number | null): Shift[] {
  const { scale } = b, W = b.g.w;
  const X = Math.max(0, Math.round(area.x)), n = Math.floor((Math.min(W, area.x + area.width) - 16 * scale - X) / T); // (not its scroll bar)
  const Y0 = Math.max(0, Math.round(area.y)), Y1 = Math.min(b.g.h, Math.round(area.y + area.height));
  if (n < 1) return [];
  // the page's own color, then for every short piece of a row: did it stay, is it empty paper?
  const count = new Int32Array(256);
  for (let y = Y0; y < Y1; y += 3) for (let x = X; x < X + n * T; x += 5) count[b.g.d[y * W + x]]++;
  const paper = count.indexOf(Math.max(...count));
  const still = new Uint8Array(b.g.h * n), emptyA = new Uint8Array(b.g.h * n), emptyB = new Uint8Array(b.g.h * n), live = new Uint8Array(n);
  for (let y = Y0; y < Y1; y++)
    for (let c = 0; c < n; c++) {
      let s = 1, ea = 1, eb = 1;
      for (let x = X + c * T, i = y * W + x; x < X + (c + 1) * T; x++, i++) {
        const p = a.g.d[i], q = b.g.d[i];
        if (Math.abs(p - q) > 12 && !inside(a.mask, x, y) && !inside(b.mask, x, y)) s = 0;
        if (Math.abs(p - paper) > 10) ea = 0;
        if (Math.abs(q - paper) > 10) eb = 0;
      }
      const k = y * n + c;
      still[k] = s;
      emptyA[k] = ea;
      emptyB[k] = eb;
      if (!s) live[c] = 1;
    }
  const cols = [...live.keys()].filter((c) => live[c]);
  // the bars above and below the page: rows that stayed all the way across, up to the last one with something on it
  const bar = (from: number, dir: number) => {
    let edge = from;
    for (let y = from; y >= Y0 && y < Y1 && cols.every((c) => still[y * n + c]); y += dir) if (cols.some((c) => !emptyB[y * n + c])) edge = y + dir;
    return edge;
  };
  const top = bar(Y0, 1), end = bar(Y1 - 1, -1) + 1;
  /** the same bars when one little thing in them changed (a page counter, a timer), and one in the browser's own bar */
  const loose = (from: number, dir: number, thick: number) => {
    const head = new Bounds(), one = new Bounds();
    let edge = from;
    for (let y = from; y >= Y0 && y < Y1; y += dir) {
      const it = dir > 0 && y < HEAD.end * scale ? head : one;
      if (Math.abs(y - (dir > 0 ? Y0 : Y1)) >= Math.min(thick, cols.some((c) => emptyB[y * n + c]) ? COUNTER.white : thick) * scale) break;
      for (const c of cols) if (!still[y * n + c]) it.add(X + c * T, y), it.add(X + (c + 1) * T - 1, y);
      if (it.x1 > 0 && !it.fits((it === head ? HEAD : COUNTER).width * scale, (it === head ? HEAD : COUNTER).height * scale)) break;
      // (a line of the page itself that moved is no bar: in a bar most of what is there stays)
      let stays = 0, goes = 0;
      for (let k = y * n; k < (y + 1) * n; k++) !still[k] ? goes++ : !emptyB[k] && stays++;
      if (stays && stays >= goes) edge = y + dir;
    }
    return Math.max(one.x1, head.x1) > 0 && edge !== from ? edge + dir * COUNTER.pad * scale : edge;
  };
  // equal pieces of rows vote for a distance
  const key = (L: Look, y: number, c: number) => {
    let k = 7;
    for (let i = y * W + X + c * T, e = i + 4 * T; i < e; i++) k = (Math.imul(k, 31) + L.g.d[i]) | 0;
    return k;
  };
  const blank = (e: Uint8Array, y: number, c: number) => e[y * n + c] && e[y * n + c + 1] && e[y * n + c + 2] && e[y * n + c + 3];
  const votes = new Map<number, number>();
  for (const c of cols) {
    if (c + 4 > n) continue;
    const rows = new Map<number, number[]>();
    for (let y = top; y < end; y++) {
      if (blank(emptyA, y, c)) continue;
      const k = key(a, y, c), r = rows.get(k);
      if (r) r.push(y);
      else rows.set(k, [y]);
    }
    for (let y = top; y < end; y++) {
      const r = blank(emptyB, y, c) ? undefined : rows.get(key(b, y, c));
      if (r && r.length <= 24) for (const from of r) if (from > y) votes.set(from - y, (votes.get(from - y) ?? 0) + 1);
    }
  }
  const all = (m: Uint8Array, y: number, c: number) => {
    for (let r = y; r < y + T; r++) if (!m[r * n + c]) return false;
    return true;
  };
  /** is this mostly something that never moves? (it covers the page) */
  const covered = (y: number, c: number) => {
    let rows = 0;
    for (let r = y; r < y + T; r++) if (still[r * n + c] && !emptyB[r * n + c]) rows++;
    return rows * 2 >= T;
  };
  // did anything on the page stay where it was? (a passage beside still questions, or: only a video plays and nothing moved)
  let stayed = false;
  for (let y = top; y + T <= end && !stayed; y += T) for (let c = 0; c < n; c++) if (all(still, y, c) && !all(emptyB, y, c)) stayed = true;
  const goal = asked === null ? null : Math.round(asked);
  const score = (d: number) => {
    let changed = 0, moved = 0, inked = 0, both = false;
    // what came on empty paper, what went from it, and all of it together
    const came = new Bounds(), went = new Bounds(), any = new Bounds(), dirty: Bounds[] = [], over: [Bounds[], Bounds[]] = [[], []];
    const look = (x: number, y: number, onto: Bounds[] | null) => {
      if (y < top || differ(a, b, x, y, d)[1] <= 2 || covered(y + d, cell(x)) || covered(y, cell(x))) return;
      changed++;
      const here = new Bounds();
      for (let r = y; r < y + T; r++)
        for (let c = x, i = (r + d) * W + x, j = r * W + x; c < x + T; c++, i++, j++) {
          const p = a.g.d[i], q = b.g.d[j];
          if (Math.abs(p - q) <= 40 || inside(b.mask, c, r) || inside(a.mask, c, r + d)) continue;
          any.add(c, r);
          here.add(c, r);
          if (Math.abs(p - paper) <= 10) came.add(c, r);
          else if (Math.abs(q - paper) <= 10) went.add(c, r);
          else both = true;
        }
      dirty.push(here);
      onto?.push(here);
    };
    for (let y = top; y + T <= end; y += T)
      for (const c of cols) {
        if (all(still, y, c)) continue;
        // what is here now came from d lower (or from under the edge: then there is nothing to say)
        if (!all(emptyB, y, c)) inked++;
        if (y + d + T <= end && !all(emptyB, y, c)) {
          look(X + c * T, y, all(emptyA, y, c) ? over[0] : null);
          if (differ(a, b, X + c * T, y, d)[0] <= 2) moved++;
        }
        // what was here is d higher now (or went over the edge)
        if (!all(emptyA, y, c)) look(X + c * T, y - d, all(emptyB, y, c) ? over[1] : null);
      }
    // (another distance than he asked for has to explain a fair part of the screen, not one line that comes back)
    const small = (p: Bounds) => p.x1 < 0 || p.fits(PATCH.width * scale, PATCH.height * scale);
    // ink that became other ink (87, now 91) is another question
    const cursor = changed > 0 && any.caret(b);
    const patch = (!both && small(came) && small(went) && !came.touches(went, T));
    return { d, changed: cursor ? 0 : changed, patch, came, went, dirty, over, blank: !moved, sound: (!stayed || moved >= 3) && (d === goal || moved * 4 >= inked) };
  };
  const cell = (x: number) => Math.floor((x - X) / T);
  const moves = (box: Box) => cols.some((c) => X + c * T < box.x + box.width && X + (c + 1) * T > box.x);
  const voted = [...votes].sort((p, q) => q[1] - p[1]).slice(0, 16).map(([d]) => d);
  const scored = [...new Set(goal === null ? voted : [goal, ...voted])].map(score);
  const tried = scored.filter((s) => s.sound), clean = tried.filter((s) => !s.changed);
  if (clean.length || goal === null) return clean.map(({ d, blank }) => ({ d, blank, live: moves, far: goal !== null && d > goal * 1.35, short: goal !== null && d < goal * 0.9, exact: goal !== null && Math.abs(d - goal) <= 2 * scale }));
  const meant = tried.filter((s) => s.patch && Math.abs(s.d - goal) <= 0.1 * goal).sort((p, q) => p.changed - q.changed || Math.abs(p.d - goal) - Math.abs(q.d - goal));
  if (meant.length) return meant.slice(0, 1).map(({ d, blank, came, went }) => ({ d, blank, live: moves, exact: true, patch: [came, went] }));
  // what slid under a bar has not changed, nor what came out from under it
  const under = loose(top, 1, COUNTER.top), over = loose(end - 1, -1, COUNTER.end) + 1;
  return scored
    .filter((s) => s.d <= goal * 1.35)
    .map(({ d, dirty, over: paper }) => {
      const page = (p: Bounds) => p.y1 > under && p.y0 + d < over;
      return { d, live: moves, exact: Math.abs(d - goal) <= 2 * scale, bars: [under, over], dirty: dirty.filter(page), redrawn: paper.some((on) => big(on.filter(page), scale)) };
    });
}

/** Is what is in this box now what was d lower before? */
function same(a: Look, b: Look, box: Box, d: number): boolean {
  const x = Math.max(0, Math.round(box.x)), y = Math.max(0, Math.round(box.y), -d);
  const w = Math.min(b.g.w, Math.round(box.x + box.width)) - x, h = Math.min(b.g.h, b.g.h - d, Math.round(box.y + box.height)) - y;
  return w > 0 && h > 0 && !differ(a, b, x, y, d, w, h)[1];
}

/** From where to where the words in this box go (in look L they are dy lower): a sloppy box may cut their ends off. */
function words({ g, scale }: Look, box: Box, dy: number): [number, number] {
  const y0 = Math.max(0, Math.round(box.y + dy)), y1 = Math.min(g.h, Math.round(box.y + box.height + dy)), more = Math.max(0, Math.round(LINE * scale - (y1 - y0) / 2));
  const left = Math.max(0, Math.round(box.x)), right = Math.min(g.w, Math.round(box.x + box.width));
  const edges = (x: number, from: number, to: number, by: number) => {
    let n = 0;
    for (let i = from * g.w + x, e = to * g.w; i < e; i += g.w) if (Math.abs(g.d[i] - g.d[i + 2]) > by) n++;
    return n;
  };
  const top = Math.max(0, y0 - more), end = Math.min(g.h, y1 + more);
  /** the last ink on the way from one side of the box over the other, as long as the words go on (a line from top to bottom is
   *  the border of something else) */
  const last = (x: number, stop: number, dir: number) => {
    let ink = NaN;
    for (const side = dir > 0 ? right : left; x !== stop; x += dir) {
      const out = dir * (x - side) > 0;
      if (out && (!(Math.abs(x - ink) <= SPACE * scale) || edges(x, top, end, 12) > 0.9 * (end - top))) break;
      if (edges(x, y0, y1, 40)) ink = x;
    }
    return ink;
  };
  return [Math.min(left, last(right - 3, 0, -1) || left), Math.max(right, last(left, g.w - 2, 1) + 3 || right)];
}

/** The same picture twice, after a scroll: most likely nothing moved, but a page that repeats itself (or is empty where
 *  the two overlap) looks the same further on as well. Those distances. */
function repeats(b: Look, area: Box, asked: number | null): number[] {
  const { w, d } = b.g, x0 = Math.max(0, Math.round(area.x)), x1 = Math.min(w, Math.round(area.x + area.width) - 16 * b.scale);
  const y0 = Math.max(0, Math.round(area.y)), h = Math.min(b.g.h, Math.round(area.y + area.height)) - y0;
  const row: number[] = [], ink: boolean[] = [];
  for (let y = 0; y < h; y++) {
    let k = 7, lo = 255, hi = 0;
    for (let i = (y0 + y) * w + x0, e = (y0 + y) * w + x1; i < e; i++) (k = (Math.imul(k, 31) + d[i]) | 0), (lo = Math.min(lo, d[i])), (hi = Math.max(hi, d[i]));
    row.push(k), ink.push(hi - lo > 20);
  }
  const out: number[] = [], goal = asked === null ? 0 : Math.round(asked);
  for (let by = 1; by < h; by++) {
    let run = 0, inked = 0, best = 0, most = 0;
    for (let y = 0; y + by < h; y++) {
      if (row[y] !== row[y + by]) run = inked = 0;
      else (best = Math.max(best, ++run)), (most = Math.max(most, (inked += ink[y] ? 1 : 0)));
    }
    // all they share but the bars above and below
    if (best >= h * 0.75 - by && (by === goal || most >= 24 * b.scale)) out.push(by);
  }
  return goal >= h ? [...out, goal] : out;
}

// ---------- the same spot ------------------------------------------------------------------------
const plainLabel = (s: string) => s.trim().replace(/[.):]+$/, "");
const common = (a0: number, a: number, b0: number, b: number) => Math.min(a0 + a, b0 + b) - Math.max(a0, b0);
const middle = (b: Box) => b.y + b.height / 2;
const apart = (a: PlaceItem, b: PlaceItem) => !!a.printed && !!b.printed && plainLabel(a.label) !== plainLabel(b.label);
/** Both print the same number. (An older look may not have been asked; then its label has to be that number.) */
const numbered = (old: PlaceItem, now: PlaceItem) => !!now.printed && old.printed !== false && plainLabel(old.label) === plainLabel(now.label);
/** they share half of the smaller one, across and down */
function covers(a: Box, b: Box): boolean {
  const wide = common(a.x, a.width, b.x, b.width), rows = common(a.y, a.height, b.y, b.height);
  return wide > 0 && rows > 0 && wide >= 0.5 * Math.min(a.width, b.width) && rows >= 0.5 * Math.min(a.height, b.height);
}
/** How well a question fits a known spot (0 = not at all). `others`: what else is known or read on the page. */
function fit(old: PlaceItem, now: PlaceItem, scale: number, others: PlaceItem[]): number {
  const a = old.box, b = now.box, rows = common(a.y, a.height, b.y, b.height), share = rows / (a.height + b.height - rows);
  const equal = plainLabel(old.label) === plainLabel(now.label), printed = !!old.printed && !!now.printed;
  if (apart(old, now) || common(a.x, a.width, b.x, b.width) <= 0) return 0;
  if (covers(a, b) || (printed && rows > 0)) return (printed ? 2 : 0) + share + (equal ? 0.01 : 0);
  // a box can be off, but only if nothing else is that near (two sections can both print a 3, one right under the other)
  const near = NEAR * scale;
  const alone = !others.some((o) => o !== old && o !== now && common(o.box.x, o.box.width, b.x, b.width) > 0 && common(o.box.y, o.box.height, b.y - near, b.height + 2 * near) > 0);
  return alone && Math.abs(middle(a) - middle(b)) <= (printed ? near : near * 0.6) ? (printed ? 2 : 0) + Math.max(share, 0.001) : 0;
}

/** Which way did the page move? When the ways that fit do not agree about the questions, printed numbers decide; else
 *  nobody knows (null: everything is new). */
function choose(all: Fit[]): Fit | null {
  if (!all.some((w) => !w.dirty && !w.far && !w.blank)) {
    // something changed whichever way it went: the way that most printed numbers prove (one that is doubtful for another reason
    // still makes the others doubtful)
    const [first, second] = all.filter((w) => w.dirty && w.proof).sort((p, q) => q.proof - p.proof);
    if (first) return !first.clash && first.proof > (second?.proof ?? 0) ? first : null;
  }
  all = all.filter((w) => !w.dirty);
  const agree = (ws: Fit[]) => ws.every((w) => ws[0].known.every((s, i) => s === w.known[i]));
  // where he asked it to go, and questions are known there: what is further than he can have gone does not count
  if (all.some((w) => w.exact && !w.clash && w.known.some(Boolean))) all = all.filter((w) => !w.far);
  let ways = all;
  if (!agree(ways)) {
    ways = all.filter((w) => !w.clash);
    if (ways.some((w) => w.proof)) ways = ways.filter((w) => w.proof);
    else if (ways.length < all.length) return null; // (one misread number must not leave the wrong way alone)
  }
  if (!ways.length || !agree(ways)) return null;
  // they agree, but not on how far: with nothing known, where the old questions are now is anybody's guess
  if (ways.length > 1 && !ways[0].known.some(Boolean)) return null;
  return ways.find((w) => !w.far) ?? null;
}

// ---------- the memory of one run ----------------------------------------------------------------
export class PlaceMemory {
  private run: string | null = null;
  private before: Look | null = null; // the look just before: the only picture that has to be kept
  private waiting: Look[] = []; // looks nobody has asked about yet (a page being filled in)
  private step = REST;
  private home: { look: Look; spots: Spot[]; position: number } | null = null; // the way back (`anchor`)
  private spots: Spot[] = []; // every question of this stretch, and where it is on the page
  private position = 0; // how far down the stretch the last look was, in pixels
  // never starts over, not even in a new run: a number handed out twice would hide a question
  private last = 0;
  private leaps = false; // a scroll in this run landed on something quite else: this app turns pages, it does not scroll
  private turns = false; // ... and not even around the questions with printed numbers did it look like a scroll
  private scrolls = false; // a scroll in this run moved the page: this app does scroll
  private restless = new Set<number>(); // the columns of the screen where something goes on beside the page (an ad)
  private slack = { sum: 0, n: 0 }; // how far off the AI's boxes are in this run, on average
  /** how many questions of the last look were new */
  fresh = 0;

  /** A new run forgets the one before; the same run goes on. */
  start(run: string): void {
    if (run !== this.run) this.end();
    this.run = run;
  }
  end(): void {
    this.run = this.before = this.home = null;
    this.waiting = [];
    this.spots = [];
    this.step = REST;
    this.slack = { sum: 0, n: 0 };
    this.restless = new Set();
    this.leaps = this.turns = this.scrolls = false;
  }
  /** pictures held right now */
  get held(): number {
    const fine = (L: Look) => Date.now() - L.at < MAX_AGE;
    if (this.before && !fine(this.before)) this.before = null;
    if (this.home && !fine(this.home.look)) this.home = null;
    this.waiting = this.waiting.filter(fine);
    return this.waiting.length + (this.before ? 1 : 0) + (this.home && this.home.look !== this.before ? 1 : 0);
  }
  /** The last look is where the student was: Milo comes back to it (`moved({ kind: "back" })`). */
  anchor(): void {
    this.home = this.before && { look: this.before, spots: [...this.spots], position: this.position };
  }
  /** Milo scrolled, went to the top or pressed Next. Several scrolls between two looks add up. */
  moved(m: Move): void {
    const s = this.step;
    if (m.kind === "back") this.step = { ...REST, jumped: true, back: true, area: m.area };
    else if (m.kind === "top" || m.kind === "next") this.step = { ...s, jumped: true };
    else this.step = { ...s, [m.kind]: s[m.kind] + (m.by ?? 1), known: s.known && m.by !== undefined, area: m.area, floats: [...(s.floats ?? []), ...(m.floats ?? [])] };
  }
  /** Remember a look without working out its places: that waits until someone asks (the next `look`). */
  keep(gray: Gray, items: PlaceItem[], scale: number, mask?: Box | null): void {
    void this.held; // (drops what is too old)
    this.waiting = [...this.waiting, { g: gray, mask: mask ? [mask] : [], scale, at: Date.now(), items, step: this.step }].slice(-WAITING);
    this.step = REST;
  }
  /** Which place each question is in: a number it had before, or a new one. */
  look(gray: Gray, items: PlaceItem[], scale: number, mask?: Box | null): Place[] {
    const until = Date.now() + BUDGET;
    this.keep(gray, items, scale, mask);
    let out: Place[] = [];
    for (const L of this.waiting) out = this.settle(L, until);
    this.waiting = [];
    return out;
  }
  private settle(now: Look, until: number): Place[] {
    if (now.step.back && this.home) {
      this.before = this.home.look;
      this.position = this.home.position;
      this.spots = [...this.home.spots];
    }
    const { before } = this, { floats } = now.step;
    if (before && floats?.length) for (const L of [before, now]) L.mask = [...L.mask, ...floats];
    const ways = before && Date.now() < until ? this.ways(before, now) : [];
    const fits = Date.now() < until ? ways.map((w) => this.match(now, w)) : [];
    // (the page did not move, only an ad beside it goes on: that has to be where something was going on before)
    const idle = fits.find((w) => !w.d && w.dirty && w.proof && !w.clash), sudden = !!idle && !idle.dirty!.every((p) => [-1, 0, 1].some((c) => this.restless.has(Math.floor(p.x0 / T) + c)));
    const best = choose(sudden ? fits.filter((w) => w !== idle) : fits);
    // where pages turn, "the page ended short" is more likely the next page looking alike
    // and over empty paper nobody can tell how far it went (the student may have scrolled there too)
    // (when something changed as well, only just the distance he asked for is believed there)
    const way = best && (best.blank || (best.dirty ? this.turns && !best.exact : best.short && this.leaps && !best.proof)) ? null : best;
    const live = way ?? (sudden ? idle : fits.find((w) => w.dirty && w.exact && !w.clash));
    for (const p of live?.dirty ?? []) this.restless.add(Math.floor(p.x0 / T));
    if (before && !best && !idle && fits.every((w) => w.dirty) && !now.step.jumped && now.step.down + now.step.up) {
      this.leaps = true;
      if (fits.every((w) => w.clash)) this.turns = true; // (else the page may well have moved, with no printed number on both looks)
    }
    const d = way?.d ?? 0, known = way?.known ?? [];
    if (!way) {
      this.spots = [];
      this.position = 0;
    } else {
      this.slack = way.slack;
      if (way.dirty) this.spots = this.spots.filter((s) => known.includes(s)); // only what is proven goes on
      // nothing moved: a question that had something happen in its own box is another question now (a text cursor is nothing)
      // (nor after a scroll, when what came or went is in its box)
      const hit = (b: Box) => (way.patch ?? []).some((p) => common(b.x, b.width, p.x0, p.x1 - p.x0) > 0 && common(b.y, b.height, p.y0, p.y1 - p.y0) > 0);
      if (before && (way.patch || (d === 0 && !changes(before, now)?.caret(now))))
        now.items.forEach((it, i) => {
          if (!known[i] || !(d === 0 ? changes(before, now, it.box) : hit(it.box))) return;
          this.spots = this.spots.filter((s) => s !== known[i]);
          known[i] = undefined;
        });
      this.position += d;
      if (d) this.scrolls = true;
    }
    this.before = now;
    this.fresh = 0;
    return now.items.map((it, i): Place => {
      const fixed = !!d && this.stands(before!, now, way!, it.box);
      const box = { ...it.box, y: it.box.y + (fixed ? 0 : this.position) };
      const s = known[i];
      if (!s) {
        this.fresh++;
        this.spots.push({ ...it, box, place: ++this.last, fixed });
        return { place: this.last, fuller: false };
      }
      const fuller = box.height >= s.box.height * 1.25; // it was cut off before
      if (box.height > s.box.height || fixed !== !!s.fixed) Object.assign(s, { box, fixed });
      if (it.printed !== undefined) Object.assign(s, { printed: it.printed, label: it.label });
      return { place: s.place, fuller };
    });
  }
  /** How may the page have moved from `a`, the look just before, to `b`? Pixels down; none = not known to be one page. */
  private ways(a: Look, b: Look): Shift[] {
    const { step } = b, { scale } = b;
    if (a.g.w !== b.g.w || a.g.h !== b.g.h || a.scale !== scale) return [];
    const { down, up, area = { x: 0, y: 0, width: b.g.w, height: b.g.h } } = step;
    const inPlace = changes(a, b);
    if (!inPlace || inPlace.caret(b)) {
      // the very same screen: nothing moved, whatever he did
      const also = (dir: number, by: number) => (by && !step.jumped ? repeats(b, area, step.known && !(down && up) ? by * scale : null).map((d) => ({ d: dir * d })) : []);
      return [{ d: 0 }, ...also(1, down), ...also(-1, up)];
    }
    if (step.back) return this.back(a, b, area);
    if (step.jumped) return [];
    if (!down && !up) return inPlace.fits(PATCH.width * scale, PATCH.height * scale) ? [{ d: 0 }] : [];
    const asked = step.known && !(down && up) ? (down + up) * scale : null;
    // the page ended, only an ad or a video beside it goes on
    const still = this.scrolls && !this.turns ? [stuck(a, b)] : [];
    return [...still, ...(down ? shifts(a, b, area, asked) : []), ...(up ? shifts(b, a, area, asked).map((w) => ({ ...w, d: -w.d, dirty: w.dirty?.map((p) => Object.assign(new Bounds(), p, { y0: p.y0 + w.d, y1: p.y1 + w.d })) })) : [])];
  }
  /** Back where the student was? Only the same picture there says so: what is on the page stands where it stood, or all of it
   *  went one short way and nothing else changed. */
  private back(a: Look, b: Look, area: Box): Shift[] {
    const masks = [...a.mask, ...b.mask];
    if (pageStep(a.g, b.g, area, b.scale, { masks }).kind === "still") {
      // (but a question with other words in its box now is another question)
      const others = rewritten(a.g, b.g, area, b.scale, masks);
      this.spots = this.spots.filter(({ box }) => !others.some((o) => common(box.x, box.width, o.x, o.width) > 0 && common(box.y - this.position, box.height, o.y, o.height) > 0));
      return [{ d: 0 }];
    }
    const near = (ws: Shift[]) => ws.filter((w) => !w.blank && w.d <= HOME * b.scale);
    const all = [...near(shifts(a, b, area, null)), ...near(shifts(b, a, area, null)).map((w) => ({ ...w, d: -w.d }))];
    return all.length === 1 ? all : [];
  }
  /** Does this question stand still on the screen while the page scrolls in other columns (a passage beside it)? */
  private stands(a: Look, b: Look, { d, live }: Shift, box: Box): boolean {
    if (!d || !live || live(box) || changes(a, b, box)) return false;
    const first = Math.round(box.y) * b.g.w + Math.round(box.x), rows = Math.round(box.height), wide = Math.round(box.width);
    for (let r = 0; r < rows; r += 2) for (let c = 0, i = first + r * b.g.w; c < wide; c++, i++) if (Math.abs(b.g.d[i] - b.g.d[first]) > 40) return true; // (with something in it)
    return false;
  }
  /** Both print the same number, and the picture is the same where their boxes overlap, with ink in it (when they overlap by
   *  less than half of one, or on empty paper: in all of both boxes). A text cursor and the bars around the page aside. */
  private proven(now: Look, { d, bars = [0, now.g.h] }: Shift, old: PlaceItem, it: PlaceItem): boolean {
    const p = old.box, q = it.box, wide = common(p.x, p.width, q.x, q.width), { g } = now;
    if (!numbered(old, it) || wide < 0.5 * Math.min(p.width, q.width)) return false;
    const x = Math.round(Math.max(p.x, q.x, 0)), right = Math.min(g.w, x + Math.round(wide));
    /** rows of the new look: is it the same there? undefined = nothing to see */
    const alike = (from: number, to: number): boolean | undefined => {
      const y = Math.round(Math.max(from, bars[0], bars[0] - d)), end = Math.round(Math.min(to, bars[1], bars[1] - d));
      let lo = 255, hi = 0;
      for (let r = y; r < end; r++) for (let i = r * g.w + x; i < r * g.w + right; i++) (lo = Math.min(lo, g.d[i])), (hi = Math.max(hi, g.d[i]));
      if (hi - lo <= 40) return undefined;
      const change = changes(this.before!, now, { x, y, width: right - x, height: end - y }, d);
      return !change || change.caret(now);
    };
    const half = common(p.y, p.height, q.y, q.height) >= 0.5 * Math.min(p.height, q.height);
    const shared = half ? alike(Math.max(p.y, q.y), Math.min(p.y + p.height, q.y + q.height)) : undefined;
    return shared ?? alike(Math.min(p.y, q.y), Math.max(p.y + p.height, q.y + q.height)) ?? false;
  }
  /** Is it doubtful that this is the page that was there before? Something changed above, in, below or between the questions with
   *  printed numbers (beside them things may: thumbnails, an ad), or a lot changed on the paper, or (when nothing scrolled so far)
   *  it went another distance than he asked for and nothing came in or went out over the edges: two slides that look alike. */
  private doubtful(now: Look, { d, dirty = [], bars = [0, now.g.h], exact, redrawn }: Shift, there: PlaceItem[]): boolean {
    const old = this.before!, spots: Bounds[] = [], [top, end] = bars;
    // (when the page stands still: every question, numbered or not)
    const text = [...now.items.map((it) => (it.printed || !d) && words(now, it.box, 0)), ...there.map((o) => (o.printed || !d) && o.box.y + d < end && o.box.y + o.box.height + d > top && words(old, o.box, d))].filter((t) => !!t);
    if (redrawn) return true;
    if (!text.length) return false;
    for (const p of dirty.filter((q) => text.some((t) => q.x0 < t[1] && q.x1 > t[0]))) {
      const near = spots.find((q) => q.touches(p, 1));
      if (near) near.join(p);
      else spots.push(Object.assign(new Bounds(), p));
    }
    if (spots.some((p) => !p.caret(now))) return true;
    if (!d || exact || this.scrolls) return false;
    const x0 = Math.min(...text.map((t) => t[0])), x1 = Math.max(...text.map((t) => t[1])), by = Math.abs(d);
    const empty = ({ g }: Look, from: number, to: number) => {
      let lo = 255, hi = 0;
      for (let y = Math.max(0, from); y < Math.min(g.h, to); y++) for (let i = y * g.w + x0; i < y * g.w + x1; i++) (lo = Math.min(lo, g.d[i])), (hi = Math.max(hi, g.d[i]));
      return hi - lo <= 40;
    };
    return d > 0 ? empty(old, top, top + by) && empty(now, end - by, end) : empty(now, top, top + by) && empty(old, end - by, end);
  }
  /** The spots of the questions of this look, if the page moved this way. One spot for one question, the best fit first,
   *  and never crossing each other. */
  private match(now: Look, way: Shift): Fit {
    const { items, scale } = now, known: (Spot | undefined)[] = [];
    const still = items.map((it) => !!way.d && this.stands(this.before!, now, way, it.box));
    // where every known question should be on the screen now
    const at = (s: Spot, stays: boolean): PlaceItem | null =>
      s.fixed && !stays && way.d ? null : { ...s, box: { ...s.box, y: s.box.y - (s.fixed ? 0 : this.position + (stays ? 0 : way.d)) } };
    const there = [false, true].map((stays) => this.spots.map((s) => at(s, stays)));
    const pairs = items.flatMap((it, i) => {
      const spots = there[Number(still[i])], others = [...spots.filter((o) => !!o), ...items];
      // it may as well have come with the page: no telling
      if (still[i] && it.box.height && same(this.before!, now, it.box, way.d)) return [];
      return spots.flatMap((o, k) => (o ? [{ i, k, o, f: fit(o, it, scale, others) }] : []));
    });
    const taken: (PlaceItem | undefined)[] = [];
    for (const { i, k, o, f } of pairs.sort((p, q) => q.f - p.f)) {
      const b = items[i].box;
      const crossed = (t: PlaceItem | undefined, j: number) => !!t && common(b.x, b.width, items[j].box.x, items[j].box.width) > 0 && (middle(b) - middle(items[j].box)) * (middle(o.box) - middle(t.box)) < 0;
      if (f <= 0 || known[i] || known.includes(this.spots[k]) || taken.some(crossed)) continue;
      known[i] = this.spots[k];
      taken[i] = o;
    }
    // boxes as sloppy as the questions are close prove nothing: this one may be drawn over its neighbor
    let { sum, n } = this.slack;
    taken.forEach((t, i) => t && ((sum += Math.min(Math.abs(t.box.y - items[i].box.y), Math.abs(t.box.y + t.box.height - items[i].box.y - items[i].box.height))), n++));
    const room = Math.min(60 * scale, (9 * sum) / Math.max(1, n));
    const beside = (o: PlaceItem, it: PlaceItem) => !apart(o, it) && common(o.box.x, o.box.width, it.box.x, it.box.width) > 0 && Math.abs(middle(o.box) - middle(it.box)) < room;
    const clash = items.some((it, i) => !(known[i] && apart(known[i]!, it)) && !(taken[i]?.printed && it.printed) && there[Number(still[i])].some((o) => o && apart(o, it) && covers(o.box, it.box)));
    if (way.dirty) {
      const own = items.map((it, i) => (taken[i] && this.proven(now, way, taken[i]!, it) ? known[i] : undefined));
      return { ...way, known: own, clash: clash || this.doubtful(now, way, there[0].filter((o) => !!o)), proof: own.filter(Boolean).length, slack: { sum, n } };
    }
    const proof = items.filter((it, i) => !!it.printed && !!taken[i]?.printed).length;
    const gap = (o: PlaceItem, it: PlaceItem) => Math.min(Math.abs(o.box.y - it.box.y), Math.abs(o.box.y + o.box.height - it.box.y - it.box.height), Math.abs(middle(o.box) - middle(it.box)));
    /** its box could as well be the one of the question above or below */
    const either = (t: PlaceItem, it: PlaceItem, spots: (PlaceItem | null)[]) => spots.some((o) => o && o !== t && !apart(o, it) && common(o.box.x, o.box.width, it.box.x, it.box.width) > 0 && gap(t, it) > 0.6 * gap(o, it));
    const sure = items.map((it, i) => {
      const t = taken[i];
      if (t && !(t.printed && it.printed) && either(t, it, there[Number(still[i])])) return undefined;
      return t && (there[Number(still[i])].some((o) => o && o !== t && beside(o, t)) || items.some((o) => o !== it && beside(o, it))) ? undefined : known[i];
    });
    return { ...way, known: sure, clash, proof, slack: { sum, n } };
  }
}
