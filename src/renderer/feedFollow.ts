// The box follows the page from a LIVE picture of the screen (Jake's decision, Dec 7).
//
// His Mac: one screenshot takes about 0.27 s whatever its size, so a box that follows by screenshots trails a
// scroll by half a second and costs 7% of a core. A live screen feed has a fresh frame ready all the time; reading
// the problem's patch out of it takes a few milliseconds. The follower is the same one (src/main/pageFollow.ts);
// only where its pictures come from changes.
//
// Everything stays on this Mac: frames are read, compared and dropped. Nothing is saved or sent.
// While the feed is on, macOS shows its screen-recording indicator.
//
// Pure: the frames come through `Grabber` (the real one is in screenFeed.ts; the tests draw their own).
import { coarseW, fineW, follow, followStill, startFollow, type Follow, type Found, type Gray, type Views } from "../main/pageFollow";

/** A picture source: the current frame's size, and a patch of it scaled to (outW x outH), in gray. */
export type Grabber = {
  /** Has a new frame arrived since this was last asked? (optional: without it every look reads the frame) */
  changed?(): boolean;
  size(): { w: number; h: number } | null;
  /** The same as gray(), from a small copy of the screen when there is one: for the quick "did anything change
   *  here?" looks, which must cost next to nothing. Coordinates are the full frame's. (optional) */
  peek?(rect: { x: number; y: number; w: number; h: number }, outW: number, outH: number): Gray | null;
  gray(rect: { x: number; y: number; w: number; h: number }, outW: number, outH: number): Gray | null;
};
export type FBox = { x: number; y: number; width: number; height: number };
/** How screen points map to the feed's pixels: px = (pt + off) * k. */
export type FeedMap = { k: number; offX: number; offY: number };
export type FeedAnswer = { found: boolean; from: FBox; to: FBox | null; vis: { top: number; bottom: number } | null; partial: boolean; settled: boolean; ms: number; quick: boolean };

/** The quick "has anything changed here?" look reads the problem's patch at this fraction of its size. */
export const PEEK_SCALE = 0.25;
/** ...and "nothing changed" means the patch differs by this much on average, at most. */
export const PEEK_SAME = 1.5;
/** While the problem is not on screen: the whole (small) frame this close to the last one = nothing changed. */
export const GONE_SAME = 0.6;
/** An exact check at least this often, whatever the quick look says. */
export const FULL_EVERY_MS = 1500;

function meanDiff(a: Gray, b: Gray): number {
  if (a.w !== b.w || a.h !== b.h || !a.d.length) return 255;
  let sum = 0;
  for (let i = 0; i < a.d.length; i++) sum += Math.abs(a.d[i] - b.d[i]);
  return sum / a.d.length;
}

export class FeedFollower {
  private fol: Follow;
  private peek: Gray | null = null;
  private last: Found = { found: true, dx: 0, dy: 0, partial: false };
  private fullAt = -Infinity;
  /**
   * @param from  the problem's box when the lesson looked (screen points): every answer is relative to it
   * @param at    its box right now, as the app has just confirmed it (screen points)
   */
  private constructor(private g: Grabber, private map: FeedMap, private from: FBox, private at: FBox, fol: Follow) {
    this.fol = fol;
  }
  /** Start from the frame on screen now, where the problem is known to be. null = the feed has no usable frame,
   *  or the patch can't be followed (the caller keeps using screenshots). */
  static start(g: Grabber, map: FeedMap, from: FBox, at: FBox): FeedFollower | null {
    const v = views(g);
    if (!v) return null;
    const px = { x: (at.x + map.offX) * map.k, y: (at.y + map.offY) * map.k, width: at.width * map.k, height: at.height * map.k };
    const fol = startFollow(v, px);
    if (!fol) return null;
    const f = new FeedFollower(g, map, from, at, fol);
    f.peek = f.peekNow();
    f.fullAt = performance.now(); // (this start IS a proper look)
    return f;
  }
  /** The problem's patch (where it was last found), small. */
  private peekNow(): Gray | null {
    const z = this.g.size();
    if (!z) return null;
    const whole = this.fol.pieces[0].full;
    const x = Math.max(0, this.fol.last.x), y = Math.max(0, this.fol.last.y);
    const w = Math.min(z.w, this.fol.last.x + whole.w) - x, h = Math.min(z.h, this.fol.last.y + whole.h) - y;
    if (w < 16 || h < 16) return null;
    return (this.g.peek ?? this.g.gray).call(this.g, { x, y, w, h }, Math.max(4, Math.round(w * PEEK_SCALE)), Math.max(4, Math.round(h * PEEK_SCALE)));
  }
  /** The problem's own patch at full size, set in a blank picture the size of the frame: all the exact "is it
   *  still right there?" question needs (pageFollow.followStill). Far cheaper than reading the whole frame. */
  private patchNow(): Gray | null {
    const z = this.g.size();
    if (!z) return null;
    const whole = this.fol.pieces[0].full;
    const x0 = Math.max(0, this.fol.last.x - 2), y0 = Math.max(0, this.fol.last.y - 2);
    const x1 = Math.min(z.w, this.fol.last.x + whole.w + 2), y1 = Math.min(z.h, this.fol.last.y + whole.h + 2);
    if (x1 - x0 < 16 || y1 - y0 < 16) return null;
    const part = this.g.gray({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, x1 - x0, y1 - y0);
    if (!part) return null;
    const out: Gray = { w: z.w, h: z.h, d: new Uint8Array(z.w * z.h) };
    for (let y = 0; y < part.h; y++) out.d.set(part.d.subarray(y * part.w, (y + 1) * part.w), (y0 + y) * z.w + x0);
    return out;
  }
  /** The whole frame, small: "did anything on screen change?" while the problem is not on it. */
  private smallNow(): Gray | null {
    const z = this.g.size();
    return z ? (this.g.peek ?? this.g.gray).call(this.g, { x: 0, y: 0, w: z.w, h: z.h }, coarseW(z.w), Math.max(1, Math.round((coarseW(z.w) * z.h) / z.w))) : null;
  }
  private small: Gray | null = null;
  /** One look. null = no frame right now (keep the last answer). */
  look(now: () => number = () => performance.now()): FeedAnswer | null {
    const t0 = now();
    const due = t0 - this.fullAt >= FULL_EVERY_MS;
    // 0) No new frame since the last look: the screen has not changed at all. Nothing to read.
    //    (Dec 7, Jake's Mac: reading the frame on every look, and a proper look every 1.5 s, cost 19% of a core.)
    const fresh = this.g.changed ? this.g.changed() : true;
    if (!fresh && !due) return this.g.size() ? this.answer(this.last, true, now() - t0, true) : null;
    if (this.last.found) {
      // 1) Nothing changed where the problem is: nothing more to do.
      if (this.peek && !due) {
        const p = this.peekNow();
        if (!p) return null;
        if (meanDiff(p, this.peek) <= PEEK_SAME) return this.answer(this.last, true, now() - t0, true);
      }
      // 2) Is it still exactly there, pixel for pixel? Only its own patch is read, at full size. (This is also
      //    the check that runs every FULL_EVERY_MS whatever the quick look says: a tiny scroll can't hide from it.)
      const patch = this.patchNow();
      if (!patch) return null;
      const still = followStill(this.fol, patch);
      if (still) {
        this.fullAt = t0;
        const settled = same(this.last, still);
        this.last = still;
        this.peek = this.peekNow();
        return this.answer(still, settled, now() - t0, true);
      }
    } else if (!due) {
      // (not on screen: it can only come back if something on screen changes)
      const sm = this.smallNow();
      if (!sm) return null;
      const unchanged = !!this.small && meanDiff(sm, this.small) <= GONE_SAME;
      this.small = sm;
      if (unchanged) return this.answer(this.last, true, now() - t0, true);
    }
    // 3) It moved (or may be back): where is it now? The same follower as with screenshots, on this frame.
    const v = views(this.g);
    if (!v) return null;
    const r = follow(this.fol, v);
    this.fullAt = t0;
    const settled = same(this.last, r);
    this.last = r;
    this.peek = r.found ? this.peekNow() : null; // (read from the same frame: this call never waits)
    this.small = r.found ? null : this.smallNow();
    return this.answer(r, settled, now() - t0, false);
  }
  private answer(r: Found, settled: boolean, ms: number, quick: boolean): FeedAnswer {
    if (!r.found) return { found: false, from: this.from, to: null, vis: null, partial: false, settled, ms, quick };
    const k = this.map.k;
    const to = { x: this.at.x + r.dx / k, y: this.at.y + r.dy / k, width: this.at.width, height: this.at.height };
    const vis = r.vis ? { top: to.y + r.vis.y0 / k, bottom: to.y + r.vis.y1 / k } : null;
    return { found: true, from: this.from, to, vis, partial: r.partial, settled, ms, quick };
  }
}
const same = (a: Found, b: Found) => a.found === b.found && (!a.found || !b.found || (a.dx === b.dx && a.dy === b.dy && a.vis?.y0 === b.vis?.y0 && a.vis?.y1 === b.vis?.y1));

/** The current frame at the follower's three sizes. */
export function views(g: Grabber): Views | null {
  const z = g.size();
  if (!z || z.w < 64 || z.h < 64) return null;
  const all = { x: 0, y: 0, w: z.w, h: z.h };
  const full = g.gray(all, z.w, z.h);
  const coarse = g.gray(all, coarseW(z.w), Math.max(1, Math.round((coarseW(z.w) * z.h) / z.w)));
  const fine = g.gray(all, fineW(z.w), Math.max(1, Math.round((fineW(z.w) * z.h) / z.w)));
  return full && coarse && fine ? { full, coarse, fine } : null;
}

/** How long to wait before the next look at the live feed. Dec 8, Jake's Mac: one quick look costs about 17 ms
 *  of work (reading pixels back from the screen stream), and he looked 8 to 10 times a second the whole lesson,
 *  moving or not: 14% of a core, against a 3% target. A page that has not moved for a while is looked at less
 *  often; the moment it moves, fast again. (pure)
 *   moving: every 40 ms.  gone: every 150 ms.
 *   still for under 2 s: 100 ms.  under 6 s: 300 ms.  longer: 600 ms (17 ms of work in 600 = under 3%). */
export const FEED_DELAYS = { moving: 40, gone: 150, still: 100, rested: 300, asleep: 600, restedAfter: 2000, asleepAfter: 6000 } as const;
export function feedDelay(a: { found: boolean; settled: boolean }, stillMs: number): number {
  if (!a.found) return FEED_DELAYS.gone;
  if (!a.settled) return FEED_DELAYS.moving;
  return stillMs < FEED_DELAYS.restedAfter ? FEED_DELAYS.still : stillMs < FEED_DELAYS.asleepAfter ? FEED_DELAYS.rested : FEED_DELAYS.asleep;
}
