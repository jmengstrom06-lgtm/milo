// The pictures of one homework run (readThrough.ts tells when): Milo moves the page and keeps a picture under a number,
// the AI reads several of them at once, and the questions get their places in the order the pictures were taken, whatever
// order the answers come back in. Pictures live only here, in memory. A picture goes when its questions are placed or it
// is dropped; all of them go on Stop, a new run or after 2 minutes (main.ts).
//
// The AI's queue is here and nowhere else, because only here the order of the looks is known (Dec 23: one read that
// failed waited for a free place, and all the others waited for it). A look that is sent keeps its place in the queue
// until it has ONE final answer: read, or given up. So the oldest look without a place on the page is always with the AI,
// in a pause of a second at most, or gone.

import { floating, pageStep } from "./pageEnd";
import { moveOn, settle, STEP, ticking, type MoveDeps, type Picture, type Trip } from "./pageMove";
import type { Box, Gray, Move, Place, PlaceItem, PlaceMemory } from "./samePlace";

/** `busy`: the AI has too much to do right now. `limit`: today's limit, `dead`: it does not answer; no call can work any more. */
type Fail = { ok: false; text: string; busy?: boolean; limit?: boolean; dead?: boolean };
export type StepReply = { ok: true; look: number; ended: boolean; travelled: number; nothingNew: boolean; /** it ended with nothing of the page in sight: there may be more */ blank?: boolean; /** after "back": it is the student's place, seen in the picture */ home?: boolean };
/** What the AI saw: `placed` = its questions as places need them (pixels), `reply` = what goes to the page. */
export type Answer<R> = { ok: true; placed: PlaceItem[]; reply: R; put: (at: Place[]) => void } | Fail;
export type LookDeps<S, J, R> = Omit<MoveDeps<S>, "told" | "stopped"> & {
  places: PlaceMemory;
  /** the picture as the AI gets it (small) */
  shrink: (shot: S) => Promise<J>;
  /** `signal`: the request is cancelled when it takes too long, or when the run is over */
  ask: (sent: J, extra: string, name: string, signal: AbortSignal) => Promise<Answer<R>>;
  click: (at: { x: number; y: number }) => Promise<void>;
  /** what lies over the page and does not move with it (a bubble of the browser), in the picture's pixels */
  bubbles?: (scale: number) => Box[];
  log: (known: number, fresh: number, ms: number) => void;
};
/** `asked`: somebody waits for it. `sent`: it has its place among the AI calls. `end`: read, or not needed or given up. */
type Look<J, R> = { n: number; gray: Gray; mask: Box | null; scale: number; moves: Move[]; back: boolean; small: Promise<J> | null; asked: [extra: string, name: string] | null; nth: number /* of those asked for */; sent: boolean; end: Answer<R> | null; tell: (r: R | Fail) => void; told: Promise<R | Fail> };
/** One object per run: what belongs to a run that is over does nothing any more. */
class Run {
  calls = 0; // looks that are with the AI, or in the pause before their next try
  atOnce = AT_ONCE;
  good = 0; // answers since it was busy
  limit: Fail | null = null; // (or the AI is dead)
  open = new Set<AbortController>(); // requests
  asked = 0;
  answered = 0; // the last look with an answer, by `nth`
  late = new Set<number>(); // looks given up because no answer came, by `nth`
}
type Area = { box: Box; pixels: (p: { scale: number }) => Box };

const GONE: Fail = { ok: false, text: "That picture is gone." };
const FRESH = 1500; // ms: a picture this old is not taken for what is on the screen now
const NEXT_WAIT = 5000; // ms a new page may take to come after Next
const AT_ONCE = 4; // AI calls
const TRIES = 3;
const GIVE_UP = 45_000; // ms: an answer that takes longer never comes (the second time it is given up)
const PAUSE = 300, BUSY_PAUSE = 1000; // ms before the next try
const REACT = 20; // ms the reader has to say which looks an answer made needless, before the next one is sent

export class SweepLooks<S, J, R> {
  private count = 0; // never starts over: a late answer must not land on another run's picture
  private run = new Run();
  private looks: Look<J, R>[] = []; // not placed yet, in the order they were taken
  private carried: Move[] = []; // how the page moved since the last look that was placed
  private last: { pic: Picture<S>; at: number } | null = null;
  private start: Picture<S> | null = null; // the student's place
  private trail: Trip[] = []; // the way from there to here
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
    for (const c of this.run.open) c.abort();
    this.run = new Run();
    this.looks = [];
    this.carried = [];
    this.trail = [];
    this.clocks = [];
    this.last = this.start = null;
    this.anchored = false;
    for (const L of looks) L.tell(GONE);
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
      before = { ...now.pic, bare: before.bare };
    }
    if (this.run !== run) return GONE;
    const r = to === "back" ? await this.goBack(area, run) : to === "next" ? await this.press(at, before, area) : await this.scroll(to === "up", before, area, run);
    return this.run === run ? r : GONE;
  }
  private async scroll(up: boolean, before: Picture<S>, area: Area, run: Run): Promise<StepReply | Fail> {
    const moves: { kind: "up" | "down"; by?: number; area: Box }[] = [], kind = up ? "up" : "down";
    const r = await moveOn({ ...this.d, stopped: () => this.run !== run, told: (by) => moves.push({ kind, ...(by === undefined ? {} : { by }), area: area.pixels(before) }) }, before, area.box.height, area.pixels, { up, clocks: this.clocks, late: true });
    if (!r.ok || this.run !== run) return r.ok ? GONE : r;
    this.last = { pic: r.pic, at: Date.now() };
    // (a zoom bar is up while he scrolls, and the page goes on under it)
    const floats = [...(r.dy ? floating(before.gray, r.pic.gray, area.pixels(r.pic), r.pic.scale, r.dy) : []), ...(this.d.bubbles?.(r.pic.scale) ?? [])];
    this.carried.push(...moves.map((m) => ({ ...m, floats })));
    this.trail.push(...r.trips); // (also when it ended: a blank page may have moved all the same)
    if (r.ended) return { ok: true, look: -1, ended: true, travelled: r.trips.reduce((n, t) => n + t.by, 0), nothingNew: true, blank: r.trips.length > 0 };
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
  private async goBack(area: Area, run: Run): Promise<StepReply | Fail> {
    const start = this.start!, way = [...this.trail].reverse(), dir = -Math.sign(way[0]?.asked ?? 0);
    let pic = this.last!.pic;
    // slides: every scroll brought another page. (Where one scroll was measured it is a page that scrolls, and one that
    // could not be measured went as far as it was told, more or less.)
    const slides = way.some((t) => t.how === "flip") && !way.some((t) => t.how === "measured");
    const length = (trips: Trip[]) => -trips.reduce((n, t) => n + (t.how === "flip" && !slides ? t.asked : t.by), 0), by = length(way);
    const maybe = way.filter((t) => t.how === "blank"); // scrolls that may have done nothing
    // every step was measured, and the wheel went as far as it was told (the last one may have come to the end of the page)
    const measured = way.every((t, i) => t.how === "measured" && (Math.abs(t.by - t.asked) < 1.5 || (i === 0 && Math.abs(t.by) < Math.abs(t.asked))));
    /** 0 = his place: the picture is his first one again. Else how far below it the page is; null = nobody can tell. */
    const off = async (): Promise<number | null | Fail> => {
      const box = area.pixels(pic), see = (up = false) => pageStep(start.gray, pic.gray, box, pic.scale, { up, masks: [start.mask, pic.mask, ...this.clocks] });
      let s = see();
      if (s.kind === "still" && s.newInk && !measured) {
        // a few small words are others: a clock, or the slide beside his, with another number on it?
        const ticks = await ticking(this.d, pic, box, this.clocks, () => !see().newInk);
        if (typeof ticks === "object") return ticks;
        if (!ticks) return null;
        s = see();
      }
      if (s.kind === "still") return 0;
      return [s, see(true)].find((x) => x.kind === "moved" && x.dy)?.dy ?? null;
    };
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
        if (!slides && Math.abs(away) < pic.scale) return (away > 0 && (await go(-1))) || "above";
        next = -away / pic.scale;
        if ((gone + next) * dir < 0) return null;
      }
      return null;
    };
    const at = way.length ? null : await off();
    let away: 0 | "above" | null | Fail = at === 0 || typeof at === "object" ? at : null;
    // he knows how far: in one go. (Two, when some of it may not have been: first what is sure.)
    if (!slides) for (const to of new Set([length(way.filter((t) => t.how !== "blank")), by])) if (away === null && to !== gone) away = await land(to - gone);
    if (away === null && way.length) {
      // step by step, as he went (up again at the very end nothing can be missed any more: there the first ones go fast)
      if (gone) await go(-gone);
      const fast = dir < 0 ? way.length - maybe.length - 2 : 0;
      let to = 0;
      for (let i = 0; i < way.length && away === null; i++) {
        to -= way[i].asked;
        if (i >= fast) away = await land(to - gone);
        else if (this.run === run) (gone = to), await this.d.scroll(-way[i].asked), await this.d.wait(250);
      }
      // Nowhere to be recognized. Without those that may have done nothing, and one step less, he can never be below
      // his place (the last step up may have been a short one, the others were as long as these): nothing is missed when
      // he reads on from there.
      if (away === null && dir > 0)
        for (const t of [...maybe, way[0]]) {
          const bad = await go((to += t.asked) - gone);
          if (bad) return bad;
        }
    }
    if (typeof away === "object" && away) return away;
    if (this.run !== run) return GONE;
    const home = away === 0;
    this.last = { pic, at: Date.now() };
    const step = -dir * area.box.height * STEP;
    this.trail = home ? [] : [{ asked: step, by: step, how: "flip" }]; // (nobody knows how far from his place this is)
    this.carried = [{ kind: "back", area: area.pixels(pic) }];
    return { ok: true, look: this.keep(pic, true), ended: false, travelled: by, nothingNew: home, home };
  }

  private keep({ shot, gray, mask, scale }: Picture<S>, back = false): number {
    let tell: Look<J, R>["tell"] = () => {};
    const told = new Promise<R | Fail>((r) => (tell = r));
    // (made small in the background: the full picture is not kept)
    const small = new Promise<void>((r) => setTimeout(r, 0)).then(() => this.d.shrink(shot));
    small.catch(() => {});
    this.looks.push({ n: ++this.count, gray, mask, scale, moves: this.carried, back, small, asked: null, nth: 0, sent: false, end: null, tell, told });
    this.carried = [];
    return this.count;
  }

  // ---- the AI's queue ----
  /** The one answer for this look: what the AI saw, when the looks before it have their places, or that it could not be
   *  read. */
  async read(n: number, extra: string, name: string): Promise<R | Fail> {
    const L = this.looks.find((x) => x.n === n), { limit } = this.run;
    if (!L || L.asked || L.end) return limit ?? GONE;
    L.asked = [extra, name];
    L.nth = ++this.run.asked;
    limit ? this.finish(L, limit) : this.send();
    return L.told;
  }
  /** Only its picture is wanted, and nobody reads it alone (the whole homework is read at once: main.ts). What else was
   *  kept for it goes. null = there is no such look. */
  take(n: number): Promise<J> | null {
    const L = this.looks.find((x) => x.n === n), small = L?.small ?? null;
    if (L) this.finish(L, GONE);
    return small;
  }
  /** This look is not needed (any more). */
  drop(n: number): void {
    const L = this.looks.find((x) => x.n === n);
    if (L) this.finish(L, GONE);
  }
  /** Oldest first. (The oldest of all may go when the AI is busy, too: the others wait for its places.) */
  private send(): void {
    const { run } = this;
    for (const L of this.looks) {
      if (L.sent || !L.asked || L.end) continue;
      if (run.limit || run.calls >= (L === this.looks[0] ? AT_ONCE : run.atOnce)) return;
      L.sent = true;
      run.calls++;
      void this.ask(L, L.asked, run).then((end) => {
        run.calls--;
        if (this.run !== run) return;
        this.finish(L, end);
        setTimeout(() => this.run === run && this.send(), REACT);
      });
    }
  }
  /** One look with the AI, up to 3 tries. It keeps its place among the calls until this comes back. */
  private async ask(L: Look<J, R>, [extra, name]: [string, string], run: Run): Promise<Answer<R>> {
    let r: Answer<R> = GONE, late = 0;
    for (let tries = 1; ; tries++) {
      try {
        const small = await L.small;
        // (right before the call: is it still wanted?)
        if (this.run !== run || L.end || !small) return GONE;
        if (run.limit) return run.limit;
        r = await this.call((signal) => this.d.ask(small, extra, name, signal), run);
      } catch (err) {
        r = { ok: false, text: (err as Error).message };
      }
      if (r.ok) {
        if (++run.good >= 3) run.atOnce = AT_ONCE;
        run.answered = Math.max(run.answered, L.nth);
        return r;
      }
      if (r.limit) return this.stopAll(run, r);
      if (r.busy) (run.atOnce = AT_ONCE / 2), (run.good = 0);
      if (r === LATE) late++;
      if (late >= 2 && this.isDead(run, L)) return this.stopAll(run, DEAD);
      if (tries >= TRIES || late >= 2) return r;
      await this.d.wait(r.busy ? BUSY_PAUSE : PAUSE);
    }
  }
  /** The answer, or LATE when it takes too long: then the request is cancelled. */
  private async call(ask: (signal: AbortSignal) => Promise<Answer<R>>, run: Run): Promise<Answer<R>> {
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    run.open.add(c);
    try {
      return await Promise.race([ask(c.signal), new Promise<Fail>((r) => (timer = setTimeout(() => (r(LATE), c.abort()), GIVE_UP)))]);
    } finally {
      clearTimeout(timer);
      run.open.delete(c);
    }
  }
  /** This look never got an answer. Neither did the one beside it, nor any after them, and others still wait? */
  private isDead(run: Run, L: Look<J, R>): boolean {
    run.late.add(L.nth);
    return (run.late.has(L.nth - 1) || run.late.has(L.nth + 1)) && run.answered < L.nth && this.looks.some((x) => x !== L && x.asked && !x.end);
  }
  /** Today's limit, or a dead AI: whoever waits hears it now. (With the limit, what is with the AI may still come back.) */
  private stopAll(run: Run, why: Fail): Fail {
    run.limit = why;
    if (this.run === run) for (const L of [...this.looks]) if (L.asked && (!L.sent || why.dead)) this.finish(L, why);
    if (why.dead) for (const c of run.open) c.abort();
    return why;
  }
  private finish(L: Look<J, R>, end: Answer<R>): void {
    if (L.end) return;
    L.end = end;
    L.small = null;
    if (!end.ok) L.tell(end);
    this.placeAll();
  }
  /** Places, for the looks at the front that have their end. */
  private placeAll(): void {
    const { places } = this.d;
    for (let L = this.looks[0]; L?.end; L = this.looks[0]) {
      const { end } = L;
      this.looks.shift();
      if (!end.ok && !L.back) {
        // nothing of it is needed, only how the page moved: that is told with the next look
        const next = this.looks[0];
        if (next) next.moves = [...L.moves, ...next.moves];
        else this.carried = [...L.moves, ...this.carried];
        continue;
      }
      // (the way back is placed even when it is not read: what comes next is known by it)
      const t0 = Date.now(), items = end.ok ? end.placed : [];
      for (const m of L.moves) places.moved(m);
      const at = places.look(L.gray, items, L.scale, L.mask);
      if (!end.ok) continue;
      end.put(at);
      this.d.log(items.length - places.fresh, places.fresh, Date.now() - t0);
      L.tell(end.reply);
    }
  }
}
const LATE: Fail = { ok: false, text: "The answer never came." };
const DEAD: Fail = { ok: false, text: "I'm not getting answers right now. Here's what I have so far.", dead: true };
