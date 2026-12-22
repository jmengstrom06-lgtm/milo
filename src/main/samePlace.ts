// A question is known by WHERE IT IS on the page (Dec 22: 2 problems became 7). Two screenshots of a page are lined up
// by their own pixels (a scroll moves everything by the same amount). A question is "the same" only if its spot moved
// with the page AND every small tile of it, and of the page just around it, looks identical. All on this Mac: no AI, no
// comparing of words. When unsure it is a NEW question: a repeat is tolerable, a hidden question is not.
//
// Pure on purpose: pictures live only in this memory (never on disk, in a log or on the network) and are dropped when
// the run ends.

export type Gray = { w: number; h: number; d: Uint8Array };
export type Box = { x: number; y: number; width: number; height: number };
/** One question the AI read. `printed`: its number is on the page (undefined = the AI was not asked). Boxes are pixels. */
export type PlaceItem = { label: string; box: Box; answer?: string; printed?: boolean };
export type Place = { place: number; fuller: boolean };

const KEEP = 12; // looks remembered
const MAX_AGE = 10 * 60_000;
const BUDGET = 1500; // ms for one look; whatever is left then is new
const OFF = 40; // points a box may be off when the page itself prints the question's number
const CELL = 8; // points: rows of pixels are compared by the average gray of cells this wide
const NEAR = 160; // points above and below a question that must look the same too (its choices, its figure)
const MIN_INK = 24; // points of rows with something on them: a line-up with less proves nothing (it can only raise a doubt)

type Seen = PlaceItem & { place: number };
type Look = { g: Gray; cells: Uint8Array | null; mask: Box | null; at: number; items: PlaceItem[]; seen: Seen[] | null };
/** Part of look `a` found in look `b`: row y of `a` is row y + dy of `b`, for the rows y0..y1 of `a`. */
type Line = { dy: number; y0: number; y1: number; ink: number };
type Match = { seen: Seen; equal: boolean; iou: number; dy: number };

// ---------- the same page, moved: lining up two pictures ----------------------------------------
const cellsAcross = (g: Gray, cell: number) => Math.floor(g.w / cell);
function cellsOf(g: Gray, cell: number): Uint8Array {
  const n = cellsAcross(g, cell);
  const out = new Uint8Array(n * g.h);
  for (let y = 0; y < g.h; y++)
    for (let c = 0; c < n; c++) {
      let s = 0;
      for (let i = y * g.w + c * cell, end = i + cell; i < end; i++) s += g.d[i];
      out[y * n + c] = s / cell;
    }
  return out;
}

const under = (k: Box | null, x: number, y: number) => !!k && x >= k.x && x < k.x + k.width && y >= k.y && y < k.y + k.height;
/** Is every small tile of [x0, x1) x [y0, y1) of `b` the same in `a`, dy higher up? */
function sameTiles(a: Look, b: Look, dy: number, x0: number, x1: number, y0: number, y1: number): boolean {
  const bytes = (g: Gray) => Buffer.from(g.d.buffer, g.d.byteOffset, g.d.length);
  const A = bytes(a.g), B = bytes(b.g);
  for (let ty = y0; ty < y1; ty += 12) {
    // most of the time a strip is the same byte for byte: no need to look at its tiles
    let equal = x1 > x0;
    for (let y = ty; equal && y < Math.min(y1, ty + 12); y++) equal = !A.compare(B, y * b.g.w + x0, y * b.g.w + x1, (y - dy) * a.g.w + x0, (y - dy) * a.g.w + x1);
    if (equal) continue;
    for (let tx = x0; tx < x1; tx += 12) {
      let off = 0;
      for (let y = ty; y < Math.min(y1, ty + 12); y++)
        for (let x = tx, i = (y - dy) * a.g.w + x, j = y * b.g.w + x; x < Math.min(x1, tx + 12); x++, i++, j++)
          if (Math.abs(a.g.d[i] - b.g.d[j]) > 12 && !under(b.mask, x, y) && !under(a.mask, x, y - dy)) off++;
      if (off > 2) return false;
    }
  }
  return true;
}
/** the whole screen is the same: nothing moved, nothing changed */
const unmoved = (a: Look, b: Look) => sameTiles(a, b, 0, 0, b.g.w, 0, b.g.h);

/** The column of the page a question sits in, in an old look `a` and the new look `b`. */
class Pair {
  private readonly cell: number;
  private readonly n: number;
  private readonly c0: number;
  private readonly c1: number;
  private readonly inkA: Uint8Array;
  readonly lines: Line[];
  /** `still`: the two pictures are the same all over */
  constructor(readonly a: Look, readonly b: Look, readonly scale: number, x0: number, x1: number, private readonly still: boolean) {
    this.cell = Math.round(CELL * scale);
    this.n = cellsAcross(a.g, this.cell);
    this.c0 = Math.max(0, Math.ceil(x0 / this.cell));
    this.c1 = Math.min(this.n, Math.floor(x1 / this.cell));
    this.inkA = this.ink(a);
    if (still) this.lines = [{ dy: 0, y0: 0, y1: b.g.h, ink: this.inkA.reduce((n, v) => n + v, 0) }];
    else this.lines = this.c1 - this.c0 < 3 ? [] : this.lineUp();
  }
  /** rows with something on them (not one plain color) */
  private ink(L: Look): Uint8Array {
    const out = new Uint8Array(L.g.h);
    for (let y = 0; y < L.g.h; y++) {
      let lo = 255, hi = 0;
      for (let c = this.c0; c < this.c1; c++) {
        const v = L.cells![y * this.n + c];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      out[y] = hi - lo > 10 ? 1 : 0;
    }
    return out;
  }
  /** the cells of row y under the mouse pointer: [from, to) */
  private hidden(L: Look, y: number): [number, number] {
    const m = L.mask;
    if (!m || y < m.y || y >= m.y + m.height) return [0, 0];
    return [Math.floor(m.x / this.cell), Math.ceil((m.x + m.width) / this.cell)];
  }
  /** does row y of `a` look like row z of `b`? */
  private same(y: number, z: number, b = this.b): boolean {
    const [p0, p1] = this.hidden(this.a, y), [q0, q1] = this.hidden(b, z);
    const A = this.a.cells!, B = b.cells!;
    let s = 0;
    for (let c = this.c0, i = y * this.n + c, j = z * this.n + c; c < this.c1; c++, i++, j++) {
      if ((c >= p0 && c < p1) || (c >= q0 && c < q1)) continue;
      const d = Math.abs(A[i] - B[j]);
      if (d > 20) return false;
      s += d;
    }
    return s <= (this.c1 - this.c0) * 2;
  }
  /** The ways the page may have moved from `a` to `b`: equal rows vote, then each candidate is followed row by row. */
  private lineUp(): Line[] {
    const { a, b, inkA } = this;
    const step = Math.max(1, Math.floor((this.c1 - this.c0) / 8));
    const key = (L: Look, y: number) => {
      let k = 0;
      for (let c = this.c0 + (step >> 1); c < this.c1; c += step) k = (k * 5 + (L.cells![y * this.n + c] >> 6)) | 0;
      return k;
    };
    const byKey = new Map<number, number[]>();
    const inkB = this.ink(b);
    for (let z = 0; z < b.g.h; z++) {
      if (!inkB[z]) continue;
      const k = key(b, z), rows = byKey.get(k);
      if (rows) rows.push(z);
      else byKey.set(k, [z]);
    }
    const votes = new Int32Array(a.g.h + b.g.h);
    for (let y = 0; y < a.g.h; y += 2) if (inkA[y]) for (const z of byKey.get(key(a, y)) ?? []) if (this.same(y, z)) votes[z - y + a.g.h]++;
    const order = [...votes.keys()].filter((i) => votes[i]).sort((p, q) => votes[q] - votes[p]).slice(0, 12);
    const whole = this.follow(0), ink = (rows: Uint8Array) => rows.reduce((n, v) => n + v, 0);
    if (whole.ink && whole.ink === ink(inkA) && whole.ink === ink(inkB)) return [whole]; // this column did not move
    const got: Line[] = [];
    for (const dy of order.map((i) => i - a.g.h)) {
      if (got.some((m) => Math.abs(m.dy - dy) <= 1)) continue;
      const m = this.follow(dy);
      if (m.ink) got.push(m);
    }
    return got;
  }
  /** the longest stretch of rows that moved by dy (one odd row in it is allowed: the tiles look closer) */
  private follow(dy: number): Line {
    const best: Line = { dy, y0: 0, y1: 0, ink: 0 };
    let from = -1, ink = 0, miss = 0;
    for (let y = Math.max(0, -dy); y < Math.min(this.a.g.h, this.b.g.h - dy); y++) {
      if (this.same(y, y + dy)) {
        if (from < 0) from = y;
        ink += this.inkA[y];
        miss = 0;
        if (ink > best.ink) Object.assign(best, { y0: from, y1: y + 1, ink });
        else if (ink === best.ink && from === best.y0) best.y1 = y + 1;
      } else if (++miss > 1) (ink = 0), (from = -1);
    }
    return best;
  }
  /** Does the stretch stop because the page is cut off there (the screen's end, or a bar that did not move), and not
   *  because something else is on the page? "maybe": the stretch itself is also where it was, so a bar proves nothing. */
  private cutOff(m: Line, bottom: boolean): boolean | "maybe" {
    const dir = bottom ? 1 : -1;
    const at = bottom ? Math.max(m.y1, m.y1 + m.dy) : Math.min(m.y0, m.y0 + m.dy) - 1;
    const h = Math.min(this.a.g.h, this.b.g.h);
    const bar: number[] = [];
    for (let i = 2; i < 2 + 10 * this.scale; i++) if (at + dir * i >= 0 && at + dir * i < h) bar.push(at + dir * i);
    if (!bar.length) return true;
    if (!m.dy || !bar.every((y) => this.same(y, y))) return false;
    const { cells } = this.a;
    const plain = (y: number) => cells![y * this.n + this.c0];
    const inked = bar.some((y) => this.inkA[y]);
    let still = 0;
    for (let y = m.y0; y < m.y1; y++) {
      if (this.inkA[y]) still += this.same(y, y) ? 1 : 0;
      // a plain bar has its own color; plain page there means the page goes on, empty
      else if (!inked && Math.abs(plain(y) - plain(bar[0])) <= 2) return false;
    }
    return still * 2 > m.ink ? "maybe" : true;
  }
  /** Enough proof for a question whose underside is out of sight (where it may differ)? The line-up has to explain all
   *  the page both looks share, edge to edge, and not just by the question itself: a lot of the page, or something else on
   *  it that is there only once (look-alike questions repeat their choices too). */
  private proven(m: Line, r: Box): boolean {
    const { a, b, scale } = this;
    if (this.cutOff(m, false) !== true || this.cutOff(m, true) !== true) return false;
    if (m.ink >= 4 * MIN_INK * scale) return true;
    if (!m.dy) return false; // bars that never move line up too
    let once = 0;
    for (let y = m.y0; y < m.y1; y += 2) {
      const z = y + m.dy;
      if (!this.inkA[y] || (z >= r.y && z < r.y + r.height)) continue;
      if (this.once(a, y, y) && this.once(b, z, y)) once += 2;
      if (once >= (MIN_INK / 4) * scale) return true;
    }
    return false;
  }
  /** row y of `a` is in look L at row `at` only */
  private once(L: Look, at: number, y: number): boolean {
    for (let i = 0; i < L.g.h; i++) if (Math.abs(i - at) > 4 * this.scale && this.same(y, i, L)) return false;
    return true;
  }
  /** Is what's in `r` (rows and columns of `b`) the same in `a`, moved by m? "unseen": `a` did not show (enough of) it. */
  compare(m: Line, r: Box, least: number): "same" | "maybe" | "different" | "unseen" {
    const { a, b, scale } = this;
    if (this.still) return "same";
    const top = Math.max(0, r.y - NEAR * scale), end = Math.min(b.g.h, r.y + r.height + NEAR * scale);
    const y0 = Math.round(Math.max(top, m.y0 + m.dy)), y1 = Math.round(Math.min(end, m.y1 + m.dy));
    const cuts = [y0 <= top || this.cutOff(m, false), y1 >= end || this.cutOff(m, true)];
    if (cuts.includes(false)) return "different";
    if (Math.min(y1, r.y + r.height) - Math.max(y0, r.y) < Math.max(16 * scale, least / 2)) return "unseen";
    if (!sameTiles(a, b, m.dy, Math.max(0, Math.round(r.x)), Math.min(b.g.w, Math.round(r.x + r.width)), y0, y1)) return "different";
    const cutUnder = y1 - (r.y + r.height) < (NEAR / 2) * scale;
    return cuts.includes("maybe") || (cutUnder && !this.proven(m, r)) ? "maybe" : "same";
  }
}

// ---------- the rules on top of the pixels ------------------------------------------------------
const area = (b: Box) => Math.max(0, b.width) * Math.max(0, b.height);
const both = (a: Box, b: Box): Box => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, height: Math.min(a.y + a.height, b.y + b.height) - y };
};
const around = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};
/** how well two boxes in the same column agree on their rows: 0 to 1 (how wide the AI drew them says little) */
function overlap(a: Box, b: Box): number {
  const o = both(a, b);
  if (o.height <= 0 || o.width < 0.5 * Math.min(a.width, b.width)) return 0;
  return o.height / (a.height + b.height - o.height);
}
const plainLabel = (s: string) => s.trim().replace(/[.):]+$/, "");
const numbersIn = (s = "") => (s.replace(/(\d),(?=\d{3})/g, "$1").replace(/−/g, "-").match(/(?<![\w.)])-?\d*\.?\d+|\d*\.?\d+/g) ?? []).map(Number);

/** Could these two answers be the same answer, worded twice? Only their numbers count. */
function answersAgree(a?: string, b?: string): boolean {
  const p = numbersIn(a), q = numbersIn(b);
  const inside = (xs: number[], ys: number[]) => xs.every((x) => ys.some((y) => Math.abs(x - y) <= 0.01 * Math.max(Math.abs(x), Math.abs(y))));
  return !p.length || !q.length || inside(p, q) || inside(q, p);
}
/** A different label on the same spot: the same question only if the AI just numbered an unnumbered one again. */
const renumbered = (old: Seen, now: PlaceItem) =>
  /^\d+$/.test(plainLabel(old.label)) && /^\d+$/.test(plainLabel(now.label)) && (now.printed !== true || old.printed === false) && answersAgree(old.answer, now.answer);

/** The page prints another number beside this one. */
const numberedApart = (old: Seen, now: PlaceItem) => now.printed === true && old.printed !== false && plainLabel(old.label) !== plainLabel(now.label);

/** The page prints the same number beside both, about here (a box can be off), and only once about here. */
function samePrinted(old: Box[], news: Box[], o: Box, it: Box, m: Line, scale: number): boolean {
  const near = (p: Box, q: Box) => both(p, q).width > 0 && Math.min(Math.abs(p.y - q.y), Math.abs(p.y + p.height - q.y - q.height)) <= OFF * scale;
  const all = around(o, it);
  return near(o, it) && all.y >= m.y0 + m.dy && all.y + all.height <= m.y1 + m.dy && old.filter((x) => near(x, it)).length === 1 && news.filter((x) => near(x, it)).length === 1;
}

/** Where was this question in an older look? null = that look can't tell; "unsure" = more than one spot looks like it. */
function find(old: Look, now: Look, it: PlaceItem, scale: number, still: boolean): Match | "unsure" | null {
  const pair = new Pair(old, now, scale, it.box.x, it.box.x + it.box.width, still);
  const alike = (x: PlaceItem) => x.printed === true && it.printed === true && plainLabel(x.label) === plainLabel(it.label);
  const oldAlike = old.seen!.filter(alike), newAlike = now.items.filter(alike).map((x) => x.box);
  const found: (Match & { ink: number })[] = [];
  let rival = false; // it also looks like a spot that was not read, or was read as something else
  let elsewhere = 0; // the most convincing line-up that puts this question where the old look did not show it
  for (const m of pair.lines) {
    const moved = (o: Box): Box => ({ ...o, y: o.y + m.dy });
    const shared: Box = { x: 0, y: m.y0 + m.dy, width: now.g.w, height: m.y1 - m.y0 }; // the rows both looks could see
    const there = oldAlike.map((x) => moved(x.box));
    const under = old.seen!.filter(
      (o) => area(both(moved(o.box), it.box)) >= 0.5 * Math.min(area(o.box), area(it.box)) || (alike(o) && samePrinted(there, newAlike, moved(o.box), it.box, m, scale))
    );
    const fits = under
      .map((o): Match => ({ seen: o, dy: m.dy, equal: plainLabel(o.label) === plainLabel(it.label), iou: overlap(both(moved(o.box), shared), both(it.box, shared)) }))
      .filter((f) => f.equal || (f.iou >= 0.6 && renumbered(f.seen, it)))
      .filter((f) => pair.compare(m, around(moved(f.seen.box), it.box), Math.min(f.seen.box.height, it.box.height)) === "same")
      .sort(better);
    if (fits.length) {
      // an unnumbered question with one old question's number in another one's spot
      if (it.printed !== true && fits.some((f) => f.iou > fits[0].iou + 0.25)) return "unsure";
      found.push({ ...fits[0], ink: m.ink });
    } else if (!under.length || !under.every((o) => numberedApart(o, it))) {
      const how = pair.compare(m, it.box, it.box.height);
      if (how === "same" || how === "maybe") rival = true;
      if (how === "unseen") elsewhere = Math.max(elsewhere, m.ink);
    }
  }
  if (!found.length) return null;
  if (rival || found.some((f) => f.seen.place !== found[0].seen.place)) return "unsure";
  const ink = Math.max(...found.map((f) => f.ink));
  return ink < MIN_INK * scale || elsewhere * 1.6 > ink ? null : found.sort(better)[0];
}
const better = (p: Match, q: Match) => Number(q.equal) - Number(p.equal) || q.iou - p.iou;

// ---------- the memory of one run ---------------------------------------------------------------
export class PlaceMemory {
  private run: string | null = null;
  private looks: Look[] = [];
  private scale = 1;
  // never starts over, not even in a new run: a number handed out twice would hide a question
  private last = 0;
  private tallest = new Map<number, number>();
  /** how many questions of the last look were new */
  fresh = 0;

  /** A new run forgets the one before; the same run goes on. */
  start(run: string): void {
    if (run !== this.run) this.end();
    this.run = run;
  }
  end(): void {
    this.run = null;
    this.looks = [];
    this.tallest.clear();
  }
  /** pictures held right now */
  get held(): number {
    const now = Date.now();
    this.looks = this.looks.filter((L) => now - L.at < MAX_AGE);
    return this.looks.length;
  }
  /** Remember a look without working out its places: that waits until someone asks (the next `look`). */
  keep(gray: Gray, items: PlaceItem[], scale: number, mask?: Box | null): void {
    this.add(gray, items, scale, mask);
    this.looks = this.looks.slice(-KEEP);
  }
  /** Which place each question is in: a number it had before, or a new one. */
  look(gray: Gray, items: PlaceItem[], scale: number, mask?: Box | null): Place[] {
    const until = Date.now() + BUDGET;
    this.add(gray, items, scale, mask);
    let out: Place[] = [];
    this.looks.forEach((L, i) => {
      if (!L.seen) out = this.settle(L, this.looks.slice(0, i), until);
    });
    this.looks = this.looks.slice(-KEEP);
    return out;
  }
  private add(g: Gray, items: PlaceItem[], scale: number, mask: Box | null = null): void {
    const before = this.held ? this.looks[0].g : g;
    if (before.w !== g.w || before.h !== g.h || scale !== this.scale) this.looks = []; // another screen
    this.scale = scale;
    this.looks.push({ g, cells: null, mask, at: Date.now(), items, seen: null });
  }
  private settle(now: Look, before: Look[], until: number): Place[] {
    const { scale } = this;
    now.cells = cellsOf(now.g, Math.round(CELL * scale));
    const past = [...before].reverse().map((old) => ({ old, still: unmoved(old, now) }));
    const matches = now.items.map((it, i) => ({ i, m: this.match(it, now, past, until) }));
    const places: number[] = [];
    // one question per place: the equal label first, then the best overlap; the others are new. (Two spots of this page
    // that both look like one old spot: no telling which it is, so both are new.)
    const known = matches
      .flatMap(({ i, m }) => (m ? [{ i, m }] : []))
      .filter(({ m }, _i, all) => all.every((o) => o.m.seen.place !== m.seen.place || Math.abs(o.m.dy - m.dy) <= 1))
      .sort((p, q) => better(p.m, q.m));
    for (const { i, m } of known) if (!places.includes(m.seen.place)) places[i] = m.seen.place;
    this.fresh = 0;
    const out = now.items.map((it, i): Place => {
      if (places[i] === undefined) (places[i] = ++this.last), this.fresh++;
      const place = places[i], had = this.tallest.get(place);
      const fuller = had !== undefined && it.box.height >= had * 1.25; // it was cut off before
      this.tallest.set(place, Math.max(had ?? 0, it.box.height));
      return { place, fuller };
    });
    now.seen = now.items.map((it, i) => ({ ...it, place: places[i] }));
    return out;
  }
  /** the newest look that knows this spot decides */
  private match(it: PlaceItem, now: Look, past: { old: Look; still: boolean }[], until: number): Match | null {
    if (![it.box.x, it.box.y, it.box.width, it.box.height].every(Number.isFinite)) return null;
    for (const { old, still } of past) {
      if (Date.now() > until) return null;
      const m = find(old, now, it, this.scale, still);
      if (m) return m === "unsure" ? null : m;
    }
    return null;
  }
}
