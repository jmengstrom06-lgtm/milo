// A question is known by WHERE IT IS on the page (Dec 22: 2 problems became 7). Milo does the scrolling, so he knows
// how the page moved (`moved`); the pixels only confirm it. A "stretch" is a run of looks known to be one page: inside
// it every look has a position, and a question's spot is that position plus its box. Same stretch and same spot = the
// same question. Another stretch = always new: a repeat is tolerable, a hidden question is not. No AI, no comparing of
// words.
//
// Pure on purpose: pictures live only in this memory (never on disk, in a log or on the network) and are dropped when
// the run ends.

export type Gray = { w: number; h: number; d: Uint8Array };
export type Box = { x: number; y: number; width: number; height: number };
/** One question the AI read. `printed`: its number is on the page (undefined = the AI was not asked). Boxes are pixels. */
export type PlaceItem = { label: string; box: Box; answer?: string; printed?: boolean };
export type Place = { place: number; fuller: boolean };
/** What Milo did to the page. `by`: points he asked for (absent = a Page Down, distance unknown); `area`: where, in pixels. */
export type Move = { kind: "down" | "up"; by?: number; area?: Box } | { kind: "top" } | { kind: "next" };

const MAX_AGE = 10 * 60_000;
const BUDGET = 1500; // ms for one look; when it runs out everything is new
const WAITING = 12; // kept looks that nobody has asked about yet
const T = 12; // pixels: the side of a tile
const NEAR = 40; // points a box may be off when the page itself prints the question's number
const PATCH = { width: 320, height: 48 }; // points: one small change (a caret, a spinner, a typed answer)

/** What Milo did since the last look: nothing, scrolled (added up), pressed Next, or something that starts over. */
type Step = "none" | "next" | "new" | { by: number; known: boolean; area?: Box };
type Look = { g: Gray; mask: Box | null; scale: number; at: number; items: PlaceItem[]; step: Step };
type Spot = PlaceItem & { place: number };

// ---------- how far did the page move? -----------------------------------------------------------
const inside = (k: Box | null, x: number, y: number) => !!k && x >= k.x && x < k.x + k.width && y >= k.y && y < k.y + k.height;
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
/** The changed tiles: how many, and are they one small patch? */
class Patch {
  n = 0;
  private x0 = Infinity;
  private y0 = Infinity;
  private x1 = -Infinity;
  private y1 = -Infinity;
  add(x: number, y: number): void {
    this.n++;
    this.x0 = Math.min(this.x0, x);
    this.y0 = Math.min(this.y0, y);
    this.x1 = Math.max(this.x1, x + T);
    this.y1 = Math.max(this.y1, y + T);
  }
  small(scale: number): boolean {
    return !this.n || (this.x1 - this.x0 <= PATCH.width * scale && this.y1 - this.y0 <= PATCH.height * scale);
  }
}
/** What changed on a screen that was not moved: any pixel counts. */
function changes(a: Look, b: Look): Patch {
  const p = new Patch(), { w, h } = b.g;
  for (let y = 0; y < h; y += T) for (let x = 0; x < w; x += T) if (differ(a, b, x, y, 0, Math.min(T, w - x), Math.min(T, h - y))[0]) p.add(x, y);
  return p;
}
/** Did anything wider than a caret (3 points, and as tall as a letter) change inside this box? */
function changedIn(a: Look, b: Look, box: Box): boolean {
  let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1;
  for (let y = Math.max(0, Math.round(box.y)); y < Math.min(b.g.h, box.y + box.height); y++)
    for (let x = Math.max(0, Math.round(box.x)); x < Math.min(b.g.w, box.x + box.width); x++)
      if (differ(a, b, x, y, 0, 1, 1)[0]) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x + 1)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y + 1));
  return x1 > 0 && (x1 - x0 > 3 * b.scale || y1 - y0 < 8 * b.scale);
}

/** How many pixels did the page go up from `a` to `b`? At most `limit`; `asked` when Milo knows. null = no distance
 *  explains the screen: every tile with something on it must have moved by it, or have stayed (a toolbar, a side panel). */
function travel(a: Look, b: Look, area: Box, limit: number, asked: number | null): number | null {
  const { scale } = b, W = b.g.w;
  const X = Math.max(0, Math.round(area.x)), n = Math.floor((Math.min(W, area.x + area.width) - 16 * scale - X) / T); // (not its scroll bar)
  const Y0 = Math.max(0, Math.round(area.y)), Y1 = Math.min(b.g.h, Math.round(area.y + area.height));
  if (n < 1) return null;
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
      if (r && r.length <= 24) for (const from of r) if (from > y && from - y <= limit) votes.set(from - y, (votes.get(from - y) ?? 0) + 1);
    }
  }
  const all = (m: Uint8Array, y: number, c: number) => {
    for (let r = y; r < y + T; r++) if (!m[r * n + c]) return false;
    return true;
  };
  /** is there something here that never moves? (it covers the page) */
  const covered = (y: number, c: number) => {
    for (let r = y; r < y + T; r++) if (still[r * n + c] && !emptyB[r * n + c]) return true;
    return false;
  };
  const score = (d: number) => {
    let moved = 0;
    const came = new Patch(), left = new Patch(); // (a spinner that stays on the screen leaves a mark in both places)
    for (let y = top; y + T <= end; y += T)
      for (const c of cols) {
        if (all(still, y, c)) continue;
        const x = X + c * T;
        // what is here now came from d lower (or from under the edge: then there is nothing to say)
        if (y + d + T <= end && !all(emptyB, y, c)) {
          const [some, plain] = differ(a, b, x, y, d);
          if (some <= 2) moved++;
          else if (plain > 2 && !covered(y + d, c) && !covered(y, c)) came.add(x, y);
        }
        // what was here is d higher now (or went over the edge)
        if (y - d >= top && !all(emptyA, y, c) && differ(a, b, x, y - d, d)[1] > 2 && !covered(y - d, c) && !covered(y, c)) left.add(x, y - d);
      }
    return { d, moved, changed: Math.max(came.n, left.n), small: came.small(scale) && left.small(scale) };
  };
  const off = (d: number) => (asked === null ? 0 : Math.abs(d - asked));
  const tried = [...votes]
    .sort((p, q) => q[1] - p[1] || off(p[0]) - off(q[0]))
    .slice(0, 12)
    .map(([d]) => score(d))
    .filter((s) => s.moved >= 3 && s.moved >= 2 * s.changed)
    .sort((p, q) => p.changed - q.changed || off(p.d) - off(q.d));
  const [best, next] = tried;
  if (!best) return null;
  // one distance explains everything: that is it (short of what he asked for = the end of the page)
  if (!best.changed && next?.changed !== 0) return best.d;
  // else the one he asked for, but for one small patch; a page that repeats itself fits in more than one way
  const close = (best.changed ? 4 : 2) * scale;
  const meant = tried.find((s) => asked !== null && off(s.d) <= close && s.small && (best.changed || !s.changed));
  if (meant || !best.changed) return meant?.d ?? null;
  return best.small && (!next || next.changed > 4 * best.changed) ? best.d : null;
}

// ---------- the same spot ------------------------------------------------------------------------
const plainLabel = (s: string) => s.trim().replace(/[.):]+$/, "");
const common = (a0: number, a: number, b0: number, b: number) => Math.min(a0 + a, b0 + b) - Math.max(a0, b0);
const middle = (b: Box) => b.y + b.height / 2;
/** How well a question fits a known spot (0 = not at all). `others`: what else is known or read on the page. */
function fit(old: PlaceItem, now: PlaceItem, scale: number, others: PlaceItem[]): number {
  const a = old.box, b = now.box, equal = plainLabel(old.label) === plainLabel(now.label);
  const wide = common(a.x, a.width, b.x, b.width), rows = common(a.y, a.height, b.y, b.height);
  const share = rows / (a.height + b.height - rows);
  const same = wide >= 0.5 * Math.min(a.width, b.width) && rows > 0 && rows >= 0.5 * Math.min(a.height, b.height);
  if (old.printed && now.printed) {
    if (!equal || wide <= 0) return 0;
    if (same || rows > 0) return 2 + share;
    // a box can be off, but only if nothing else is that near (two sections can both print a 3, one right under the other)
    const near = (o: Box, by: number) => common(o.x, o.width, b.x, b.width) > 0 && common(o.y, o.height, b.y - by, b.height + 2 * by) > 0;
    return Math.abs(middle(a) - middle(b)) <= NEAR * scale && !others.some((o) => o !== old && o !== now && near(o.box, NEAR * scale)) ? 2 + share : 0;
  }
  if (!same) return 0;
  return share + (equal ? 0.01 : 0);
}

// ---------- the memory of one run ----------------------------------------------------------------
export class PlaceMemory {
  private run: string | null = null;
  private before: Look | null = null; // the look just before: the only picture that has to be kept
  private waiting: Look[] = []; // looks nobody has asked about yet (a page being filled in)
  private step: Step = "none";
  private spots: Spot[] = []; // every question of this stretch, and where it is on the page
  private position = 0; // how far down the stretch the last look was, in pixels
  // never starts over, not even in a new run: a number handed out twice would hide a question
  private last = 0;
  private slack = { sum: 0, n: 0 }; // how far off the AI's boxes are in this run, on average
  /** how many questions of the last look were new */
  fresh = 0;

  /** A new run forgets the one before; the same run goes on. */
  start(run: string): void {
    if (run !== this.run) this.end();
    this.run = run;
  }
  end(): void {
    this.run = this.before = null;
    this.waiting = [];
    this.spots = [];
    this.step = "none";
    this.slack = { sum: 0, n: 0 };
  }
  /** pictures held right now */
  get held(): number {
    const fine = (L: Look) => Date.now() - L.at < MAX_AGE;
    if (this.before && !fine(this.before)) this.before = null;
    this.waiting = this.waiting.filter(fine);
    return this.waiting.length + (this.before ? 1 : 0);
  }
  /** Milo scrolled, went to the top or pressed Next. Several scrolls between two looks add up. */
  moved(m: Move): void {
    const s = this.step;
    if (m.kind === "next") this.step = s === "none" || s === "next" ? "next" : "new";
    else if (m.kind === "top" || s === "next" || s === "new") this.step = "new";
    else {
      const sofar = s === "none" ? { by: 0, known: true } : s;
      this.step = { by: sofar.by + (m.kind === "down" ? 1 : -1) * (m.by ?? 1), known: sofar.known && m.by !== undefined, area: m.area };
    }
  }
  /** Remember a look without working out its places: that waits until someone asks (the next `look`). */
  keep(gray: Gray, items: PlaceItem[], scale: number, mask?: Box | null): void {
    void this.held; // (drops what is too old)
    this.waiting = [...this.waiting, { g: gray, mask: mask ?? null, scale, at: Date.now(), items, step: this.step }].slice(-WAITING);
    this.step = "none";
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
    const { before } = this;
    const by = before && Date.now() < until ? this.join(before, now) : null;
    if (by === null) {
      this.spots = [];
      this.position = 0;
    } else this.position += by;
    const there = now.items.map((it) => ({ ...it, box: { ...it.box, y: it.box.y + this.position } }));
    const known = Date.now() < until ? this.match(there, now.scale) : [];
    // nothing moved: a question that had something happen in its own box is another question now (a caret is nothing)
    if (by === 0 && before)
      now.items.forEach((it, i) => {
        if (!known[i] || !changedIn(before, now, it.box)) return;
        this.spots = this.spots.filter((s) => s !== known[i]);
        known[i] = undefined;
      });
    this.before = now;
    this.fresh = 0;
    return there.map((it, i): Place => {
      const s = known[i];
      if (!s) {
        this.fresh++;
        this.spots.push({ ...it, place: ++this.last });
        return { place: this.last, fuller: false };
      }
      const fuller = it.box.height >= s.box.height * 1.25; // it was cut off before
      if (it.box.height > s.box.height) s.box = it.box;
      if (it.printed !== undefined) Object.assign(s, { printed: it.printed, label: it.label });
      return { place: s.place, fuller };
    });
  }
  /** How far down the page is `b` from `a`, the look just before it? null = not known to be the same page. */
  private join(a: Look, b: Look): number | null {
    const { step } = b;
    if (step === "new" || a.g.w !== b.g.w || a.g.h !== b.g.h || a.scale !== b.scale) return null;
    if (typeof step === "string") {
      const p = changes(a, b);
      return !p.n || (step === "none" && p.small(b.scale)) ? 0 : null;
    }
    const area = step.area ?? { x: 0, y: 0, width: b.g.w, height: b.g.h };
    const asked = step.known ? Math.abs(step.by) * b.scale : null;
    if (asked !== null && asked > area.height) return null; // further than a whole view: nothing can be on both
    const limit = Math.min(area.height, asked === null ? area.height : asked * 1.35);
    if (step.by > 0) return travel(a, b, area, limit, asked);
    const up = step.by < 0 ? travel(b, a, area, limit, asked) : null;
    return up === null ? null : -up;
  }
  /** One spot for one question, the best fit first, and never crossing each other. */
  private match(items: PlaceItem[], scale: number): (Spot | undefined)[] {
    const out: (Spot | undefined)[] = [];
    const others = [...this.spots, ...items];
    const pairs = items.flatMap((it, i) => this.spots.map((s) => ({ i, s, f: fit(s, it, scale, others) }))).filter((p) => p.f > 0);
    for (const { i, s } of pairs.sort((p, q) => q.f - p.f)) {
      const b = items[i].box;
      const crossed = (o: Spot | undefined, k: number) => !!o && common(b.x, b.width, items[k].box.x, items[k].box.width) > 0 && (middle(b) - middle(items[k].box)) * (middle(s.box) - middle(o.box)) < 0;
      if (!out[i] && !out.includes(s) && !out.some(crossed)) out[i] = s;
    }
    // boxes as sloppy as the questions are close prove nothing: this one may be drawn over its neighbor
    const { slack } = this;
    out.forEach((s, i) => {
      if (!s) return;
      const a = s.box, b = items[i].box;
      slack.sum += Math.min(Math.abs(a.y - b.y), Math.abs(a.y + a.height - b.y - b.height));
      slack.n++;
    });
    const off = slack.sum / Math.max(1, slack.n), room = off > 3 * scale ? 7 * off : 0;
    const apart = (o: PlaceItem, it: PlaceItem) => !!o.printed && !!it.printed && plainLabel(o.label) !== plainLabel(it.label);
    const beside = (o: PlaceItem, it: PlaceItem) => !apart(o, it) && common(o.box.x, o.box.width, it.box.x, it.box.width) > 0 && Math.abs(middle(o.box) - middle(it.box)) < room;
    return items.map((it, i) => {
      const s = out[i];
      return s && (this.spots.some((o) => o !== s && beside(o, s)) || items.some((o) => o !== it && beside(o, it))) ? undefined : s;
    });
  }
}
