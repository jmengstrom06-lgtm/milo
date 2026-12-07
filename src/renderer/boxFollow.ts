// The lesson's box follows the page. Main (src/main/pageFollow.ts) says where the problem is now; this decides
// what the screen shows and how soon to look again. Pure: tests/boxFollow.test.ts.
//
// Dec 7, Jake's run: after a scroll the box was hidden and never came back; "next" drew no box for B or C.

export type FBox = { x: number; y: number; width: number; height: number };
export type Vis = { top: number; bottom: number };
export type RegionCheck = { found: boolean; from: FBox | null; to: FBox | null; vis?: Vis | null; partial?: boolean; settled?: boolean; ms?: number };

/** How soon to look again: nothing is moving / it just moved / the problem is not on screen. */
export const IDLE_MS = 250;
export const MOVING_MS = 60;
export const GONE_MS = 1000;

export type FollowView = {
  /** the problem's box when the lesson looked, and now: every box of the lesson is moved by this */
  map: { from: FBox; to: FBox } | null;
  /** the part of the problem that can be seen (the rest is under the browser's toolbar, or off the page's
   *  window): boxes are drawn only inside it. null = all of it. */
  vis: Vis | null;
  /** the problem is not on screen: no box at all (never a box in the wrong place) */
  gone: boolean;
  /** show "Scroll back to problem N" (it has stayed gone, not just a frame of a fast scroll) */
  hint: boolean;
  /** the page is moving right now: the box follows, faded */
  moving: boolean;
};
export type FollowLog = [ev: "scroll_stop" | "box_redrawn" | "box_offscreen" | "box_watch", d: Record<string, unknown>];

export class BoxFollower {
  view: FollowView = { map: null, vis: null, gone: false, hint: false, moving: false };
  private movedAt = 0; // when the last change was seen
  private lastAt = 0; // when the answer before this one came
  private bound = 0; // the longest the box can have been out of place after the page last moved (measured)
  private wallMs = 0; // clock time the looks took, all together
  private slowest = 0;
  private quicks = 0;
  /** How long one look took on the clock (asking main, the screenshot, the answer), and whether it was the quick kind. */
  took(ms: number, quick: boolean) {
    this.wallMs += ms;
    this.slowest = Math.max(this.slowest, ms);
    if (quick) this.quicks++;
  }
  private checks = 0;
  private busyMs = 0;
  private since = 0;
  /** One answer from main. Returns when to look again, and what to write in the log. */
  on(c: RegionCheck, now: number): { next: number; log: FollowLog[] } {
    const log: FollowLog[] = [];
    this.since ||= now;
    this.checks++;
    this.busyMs += c.ms ?? 0;
    const was = this.view;
    const settled = c.settled !== false;
    // The page reached this place some time after the answer before this one was asked for. So the box was out
    // of place for at most: the time since that answer came. (clock time, measured here)
    const sinceLast = this.lastAt ? now - this.lastAt : 0;
    this.lastAt = now;
    if (!settled) this.bound = sinceLast;
    if (!c.found) {
      this.view = { map: was.map, vis: null, gone: true, hint: settled || was.gone, moving: false };
      if (!was.gone) {
        this.movedAt = now;
        log.push(["box_offscreen", {}]);
      }
      return { next: GONE_MS, log };
    }
    const map = c.from && c.to ? { from: c.from, to: c.to } : null;
    if (!settled || was.gone) {
      // it moved (or came back): the box goes there now, faded until it stops
      if (!was.moving && !was.gone) this.movedAt = now;
      if (was.gone) log.push(["box_redrawn", { after: "offscreen", ms: now - this.movedAt }]);
      this.view = { map, vis: c.vis ?? null, gone: false, hint: false, moving: !settled };
      return { next: MOVING_MS, log };
    }
    if (was.moving) {
      // the same place twice: the scroll has stopped, and the box is already there
      log.push(["scroll_stop", {}], ["box_redrawn", { after: "scroll", ms: Math.round(this.bound) }]);
    }
    this.view = { map, vis: c.vis ?? null, gone: false, hint: false, moving: false };
    return { next: IDLE_MS, log };
  }
  /** "Look again" found it: its box now. */
  relocated(from: FBox, to: FBox, now: number, vis: Vis | null = null): FollowLog[] {
    const after = this.view.gone ? "look_again" : "look_again_shown";
    this.view = { map: { from, to }, vis, gone: false, hint: false, moving: false };
    return [["box_redrawn", { after, ms: now - this.movedAt }]];
  }
  /** What watching cost, for the log when the lesson ends: checks, and the share of one CPU core they took
   *  (main reports each check's CPU milliseconds in its own process; the screenshot itself is partly the system's). */
  cost(now: number): FollowLog | null {
    if (!this.checks || now <= this.since) return null;
    return ["box_watch", { checks: this.checks, quick: this.quicks, ms: Math.round(this.busyMs), cpu_pct: Math.round((this.busyMs / (now - this.since)) * 1000) / 10, look_ms: Math.round(this.wallMs / this.checks), look_max_ms: Math.round(this.slowest) }];
  }
}

/** A box of the lesson, where it is now. (pure; the same rule as moveBox in src/main/pageFollow.ts) */
export function placed<B extends FBox>(b: B, map: { from: FBox; to: FBox } | null): B {
  if (!map) return b;
  const s = map.from.width > 0 ? map.to.width / map.from.width : 1;
  return { ...b, x: map.to.x + (b.x - map.from.x) * s, y: map.to.y + (b.y - map.from.y) * s, width: b.width * s, height: b.height * s };
}
/** A box (already placed), cut to the part of the problem that can be seen. null = none of it can be seen there:
 *  no box (never a box over the browser's toolbar, or over whatever now sits where the part would be). (pure) */
export const BOX_MIN_SEEN = 14;
export function seen<B extends FBox>(b: B, vis: Vis | null): B | null {
  if (!vis) return b;
  const top = Math.max(b.y, vis.top);
  const bottom = Math.min(b.y + b.height, vis.bottom);
  return bottom - top >= BOX_MIN_SEEN ? { ...b, y: top, height: bottom - top } : null;
}
/** The hint when the part being taught can't be seen (the problem is partly cut off). */
export function scrollToPartLine(part: string): string {
  const p = String(part ?? "").trim();
  return p ? `Scroll to part ${p}` : "Scroll to this part";
}
/** The hint when the problem is not on screen. */
export function scrollBackLine(label: string): string {
  const l = String(label ?? "").trim();
  if (!l) return "Scroll back to the problem";
  return /^(problem|question|exercise|#)/i.test(l) ? `Scroll back to ${l.replace(/^#/, "problem ")}` : `Scroll back to problem ${l}`;
}
export const PAGE_CHANGED_LINE = "The page changed. Want me to look again?";
