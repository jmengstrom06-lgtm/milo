// The pictures of one homework run (readThrough.ts tells when): Milo moves the page and keeps a picture under a number,
// the AI reads several of them at once, and the questions get their places in the order the pictures were taken, whatever
// order the answers come back in. Pictures live only here, in memory. A picture goes when its questions are placed or it
// is dropped; all of them go on Stop, a new run or after 2 minutes (main.ts).

import { floating, pageStep } from "./pageEnd";
import { moveOn, settle, STEP, ticking, type MoveDeps, type Picture } from "./pageMove";
import type { Box, Gray, Move, Place, PlaceItem, PlaceMemory } from "./samePlace";

type Fail = { ok: false; text: string; busy?: boolean };
export type StepReply = { ok: true; look: number; ended: boolean; travelled: number; nothingNew: boolean; /** after "back": it is the student's place, seen in the picture */ home?: boolean };
/** What the AI saw: `placed` = its questions as places need them (pixels), `reply` = what goes to the page. */
export type Answer<R> = { ok: true; placed: PlaceItem[]; reply: R; put: (at: Place[]) => void } | Fail;
export type LookDeps<S, J, R> = Omit<MoveDeps<S>, "told" | "stopped"> & {
  places: PlaceMemory;
  /** the picture as the AI gets it (small) */
  shrink: (shot: S) => Promise<J>;
  ask: (sent: J, extra: string, name: string) => Promise<Answer<R>>;
  click: (at: { x: number; y: number }) => Promise<void>;
  log: (known: number, fresh: number, ms: number) => void;
};
type Look<J> = { n: number; gray: Gray; mask: Box | null; scale: number; moves: Move[]; back: boolean; sent: Promise<J> | null; answer: Extract<Answer<unknown>, { ok: true }> | null; dropped: boolean; placed: () => void; wait: Promise<void> };
type Area = { box: Box; pixels: (p: { scale: number }) => Box };

const GONE: Fail = { ok: false, text: "That picture is gone." };
const FRESH = 1500; // ms: a picture this old is not taken for what is on the screen now
const NEXT_WAIT = 5000; // ms a new page may take to come after Next

export class SweepLooks<S, J, R> {
  private count = 0; // never starts over: a late answer must not land on another run's picture
  private run = {}; // one object per run: work of a run that is over does nothing any more
  private looks: Look<J>[] = []; // not placed yet, in the order they were taken
  private carried: Move[] = []; // how the page moved since the last look that was placed
  private last: { pic: Picture<S>; at: number } | null = null;
  private start: Picture<S> | null = null; // the student's place
  private trail: { by: number; flip: boolean }[] = []; // the way from there to here
  private anchored = false;
  private clocks: Box[] = [];
  constructor(private d: LookDeps<S, J, R>) {}

  /** The first picture of the run, read already (milo:sweep-plan). Returns its number. */
  begin(pic: Picture<S>): number {
    this.end();
    this.start = pic;
    this.last = { pic, at: 0 };
    return ++this.count;
  }
  /** Everything is dropped; what still waits is told. */
  end(): void {
    const { looks } = this;
    this.run = {};
    this.looks = [];
    this.carried = [];
    this.trail = [];
    this.clocks = [];
    this.last = this.start = null;
    this.anchored = false;
    for (const L of looks) L.placed();
  }
  /** The picture of the student's place, while the run has it. */
  get home(): S | null {
    return this.start?.shot ?? null;
  }

  /** The first picture, while nothing on the page was moved yet. */
  get untouched(): Picture<S> | null {
    return this.last && !this.last.at ? this.start : null;
  }

  /** One trip on the page. */
  async step(to: "up" | "down" | "back" | "next", at: { x: number; y: number } | undefined, area: Area): Promise<StepReply | Fail> {
    const { run } = this;
    if (!this.start || !this.last) return GONE;
    if (!this.anchored) this.d.places.anchor(), (this.anchored = true);
    let before = this.last.pic;
    if (Date.now() - this.last.at > FRESH) {
      // (the student may have scrolled while Milo was thinking)
      const now = await this.d.look();
      if (!now.ok) return now;
      before = now.pic;
    }
    if (this.run !== run) return GONE;
    const r = to === "back" ? await this.goBack(area, run) : to === "next" ? await this.press(at, before, area) : await this.scroll(to === "up", before, area, run);
    return this.run === run ? r : GONE;
  }
  private async scroll(up: boolean, before: Picture<S>, area: Area, run: object): Promise<StepReply | Fail> {
    const moves: { kind: "up" | "down"; by?: number; area: Box }[] = [], kind = up ? "up" : "down";
    const r = await moveOn({ ...this.d, stopped: () => this.run !== run, told: (by) => moves.push({ kind, ...(by === undefined ? {} : { by }), area: area.pixels(before) }) }, before, area.box.height, area.pixels, { up, clocks: this.clocks });
    if (!r.ok || this.run !== run) return r.ok ? GONE : r;
    this.last = { pic: r.pic, at: Date.now() };
    // (a zoom bar is up while he scrolls, and the page goes on under it)
    const floats = r.dy ? floating(before.gray, r.pic.gray, area.pixels(r.pic), r.pic.scale, r.dy) : [];
    this.carried.push(...moves.map((m) => ({ ...m, floats })));
    if (r.ended) return { ok: true, look: -1, ended: true, travelled: 0, nothingNew: true };
    this.trail.push({ by: r.travelled, flip: r.flip });
    return { ok: true, look: this.keep(r.pic), ended: false, travelled: r.travelled, nothingNew: r.nothingNew };
  }
  /** Next: the page that comes may take a moment. */
  private async press(at: { x: number; y: number } | undefined, before: Picture<S>, area: Area): Promise<StepReply | Fail> {
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return { ok: false, text: "I couldn't find the Next button." };
    const { run } = this, from = Date.now();
    await this.d.click(at);
    await this.d.wait(450);
    let now = before, changed = false, words = false;
    while (!changed && Date.now() - from < NEXT_WAIT && this.run === run) {
      const got = await settle(this.d, area.pixels);
      if (!got.ok) return got;
      now = got.pic;
      const s = pageStep(before.gray, now.gray, area.pixels(now), now.scale, { masks: [before.mask, now.mask, ...got.busy] });
      // (a few small words that changed may be the next page or a clock on this one, or his text cursor went: it gets its time)
      (changed = s.kind === "moved"), (words = s.newInk);
    }
    if (this.run !== run) return GONE;
    this.last = { pic: now, at: Date.now() };
    this.carried.push({ kind: "next" });
    if (!changed && !words) return { ok: true, look: -1, ended: true, travelled: 0, nothingNew: true };
    this.start = now; // (his first place was on another page)
    this.trail = [];
    return { ok: true, look: this.keep(now), ended: false, travelled: area.box.height, nothingNew: false };
  }
  /** To the student's place, and look whether it is. */
  private async goBack(area: Area, run: object): Promise<StepReply | Fail> {
    const start = this.start!, way = this.trail, by = -way.reduce((n, s) => n + s.by, 0);
    let pic = this.last!.pic;
    const flips = way.some((s) => s.flip);
    /** 0 = his place: the picture is his first one again. Else how far below it the page is; null = nobody can tell. */
    const off = async (): Promise<number | null | Fail> => {
      const box = area.pixels(pic), see = (up = false) => pageStep(start.gray, pic.gray, box, pic.scale, { up, masks: [start.mask, pic.mask, ...this.clocks] });
      let s = see();
      if (s.kind === "still" && s.newInk) {
        // a few small words are others: a clock, or the slide beside his, with another number on it?
        const ticks = await ticking(this.d, pic, box, this.clocks, () => !see().newInk);
        if (typeof ticks === "object") return ticks;
        if (!ticks) return null;
        s = see();
      }
      if (s.kind === "still") return 0;
      return [s, see(true)].find((x) => x.kind === "moved" && x.dy)?.dy ?? null;
    };
    const step = Math.sign(by) * area.box.height * STEP;
    let gone = 0; // what the wheel was told since he turned back
    const go = async (dy: number): Promise<Fail | null> => {
      if (this.run !== run) return GONE;
      gone += dy;
      await this.d.scroll(dy);
      const got = await settle(this.d, area.pixels);
      if (got.ok) pic = got.pic;
      return got.ok ? null : got;
    };
    /** One scroll, and whether that is his place (0; null = no, or nobody can tell). What can be measured is put right, a few
     *  times: a wheel may go another distance than it is told. (Never past where he turned back.) */
    const land = async (dy: number): Promise<0 | "above" | null | Fail> => {
      let next = dy;
      for (let i = 0; i < 4; i++) {
        const bad = await go(next);
        if (bad) return bad;
        const away = await off();
        if (away === null || away === 0 || typeof away === "object") return away;
        // (the student stopped between two points, where a wheel cannot go: as near as it gets, above)
        if (!flips && Math.abs(away) < pic.scale) return (away > 0 && (await go(-1))) || "above";
        next = -away / pic.scale;
        if ((gone + next) * Math.sign(by) < 0) return null;
      }
      return null;
    };
    const at = way.length ? null : await off();
    let away: 0 | "above" | null | Fail = at === 0 || typeof at === "object" ? at : null;
    if (way.length && !flips) away = await land(by); // (every step was measured: in one go)
    if (away === null && way.length) {
      // step by step, as he went (up again at the very end nothing can be missed any more: there the first ones go fast)
      if (gone) await go(-gone);
      const fast = by < 0 ? Math.max(0, way.length - 2) : 0;
      for (let i = 0; i < fast && this.run === run; i++) (gone += step), await this.d.scroll(step), await this.d.wait(250);
      for (let i = fast + 1; i <= way.length && away === null; i++) away = await land(step * i - gone);
      // Nowhere to be recognized. One step less can never be below his place (the last step up may have been a short one, the
      // others were as long as these), so nothing is missed when he reads on from there.
      if (away === null && by > 0) {
        const bad = await go(step * (way.length - 1) - gone);
        if (bad) return bad;
      }
    }
    if (typeof away === "object" && away) return away;
    if (this.run !== run) return GONE;
    const home = away === 0;
    this.last = { pic, at: Date.now() };
    this.trail = home ? [] : [{ by: Math.sign(by) * -area.box.height, flip: true }];
    this.carried = [{ kind: "back", area: area.pixels(pic) }];
    return { ok: true, look: this.keep(pic, true), ended: false, travelled: by, nothingNew: home, home };
  }

  private keep({ shot, gray, mask, scale }: Picture<S>, back = false): number {
    let placed = () => {};
    const wait = new Promise<void>((r) => (placed = r));
    // (made small in the background: the full picture is not kept)
    const sent = new Promise<void>((r) => setTimeout(r, 0)).then(() => this.d.shrink(shot));
    sent.catch(() => {});
    this.looks.push({ n: ++this.count, gray, mask, scale, moves: this.carried, back, sent, answer: null, dropped: false, placed, wait });
    this.carried = [];
    return this.count;
  }
  /** This look will not be read. */
  drop(n: number): void {
    const L = this.looks.find((x) => x.n === n);
    if (!L || L.answer) return;
    L.dropped = true;
    L.sent = null;
    this.placeAll();
  }
  /** The AI's reading of one look. It comes back when the looks before it have their places. */
  async read(n: number, extra: string, name: string): Promise<R | Fail> {
    const L = this.looks.find((x) => x.n === n), { run } = this;
    if (!L?.sent || L.answer) return GONE;
    const a = await this.d.ask(await L.sent, extra, name);
    if (this.run !== run || L.dropped || L.answer) return GONE;
    if (!a.ok) return a; // (it is kept: he may try again)
    L.answer = a;
    L.sent = null;
    this.placeAll();
    await L.wait;
    return this.run === run ? a.reply : GONE;
  }
  /** Places, for the looks at the front that have their answer. */
  private placeAll(): void {
    const { places } = this.d;
    while (this.looks.length) {
      const L = this.looks[0];
      if (!L.answer && !L.dropped) return;
      this.looks.shift();
      if (L.dropped && !L.back) {
        // nothing of it is needed, only how the page moved: that is told with the next look
        const next = this.looks[0];
        if (next) next.moves = [...L.moves, ...next.moves];
        else this.carried = [...L.moves, ...this.carried];
      } else {
        // (the way back is placed even when it is not read: what comes next is known by it)
        const t0 = Date.now(), items = L.answer?.placed ?? [];
        for (const m of L.moves) places.moved(m);
        const at = places.look(L.gray, items, L.scale, L.mask);
        L.answer?.put(at);
        if (L.answer) this.d.log(items.length - places.fresh, places.fresh, Date.now() - t0);
      }
      L.placed();
    }
  }
}
