// The lesson's box follows the page. Main (src/main/pageFollow.ts) says where the problem is now; this decides
// what the screen shows and how soon to look again. Pure: tests/boxFollow.test.ts.
//
// Dec 7, Jake's run: after a scroll the box was hidden and never came back; "next" drew no box for B or C.

export type FBox = { x: number; y: number; width: number; height: number };
export type RegionCheck = { found: boolean; from: FBox | null; to: FBox | null; partial?: boolean; settled?: boolean; ms?: number };

/** How soon to look again: nothing is moving / it just moved / the problem is not on screen. */
export const IDLE_MS = 300;
export const MOVING_MS = 120;
export const GONE_MS = 600;

export type FollowView = {
  /** the problem's box when the lesson looked, and now: every box of the lesson is moved by this */
  map: { from: FBox; to: FBox } | null;
  /** the problem is not on screen: no box at all (never a box in the wrong place) */
  gone: boolean;
  /** show "Scroll back to problem N" (it has stayed gone, not just a frame of a fast scroll) */
  hint: boolean;
  /** the page is moving right now: the box follows, faded */
  moving: boolean;
};
export type FollowLog = [ev: "scroll_stop" | "box_redrawn" | "box_offscreen" | "box_watch", d: Record<string, unknown>];

export class BoxFollower {
  view: FollowView = { map: null, gone: false, hint: false, moving: false };
  private movedAt = 0; // when the last change was seen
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
    if (!c.found) {
      this.view = { map: was.map, gone: true, hint: settled || was.gone, moving: false };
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
      this.view = { map, gone: false, hint: false, moving: !settled };
      return { next: MOVING_MS, log };
    }
    if (was.moving) {
      // the same place twice: the scroll has stopped, and the box is already there
      log.push(["scroll_stop", {}], ["box_redrawn", { after: "scroll", ms: Math.max(0, (c.ms ?? 0) + MOVING_MS) }]);
    }
    this.view = { map, gone: false, hint: false, moving: false };
    return { next: IDLE_MS, log };
  }
  /** "Look again" found it: its box now. */
  relocated(from: FBox, to: FBox, now: number): FollowLog[] {
    const after = this.view.gone ? "look_again" : "look_again_shown";
    this.view = { map: { from, to }, gone: false, hint: false, moving: false };
    return [["box_redrawn", { after, ms: now - this.movedAt }]];
  }
  /** What watching cost, for the log when the lesson ends: checks, and the share of one CPU core they took. */
  cost(now: number): FollowLog | null {
    if (!this.checks || now <= this.since) return null;
    return ["box_watch", { checks: this.checks, ms: Math.round(this.busyMs), cpu_pct: Math.round((this.busyMs / (now - this.since)) * 1000) / 10 }];
  }
}

/** A box of the lesson, where it is now. (pure; the same rule as moveBox in src/main/pageFollow.ts) */
export function placed<B extends FBox>(b: B, map: { from: FBox; to: FBox } | null): B {
  if (!map) return b;
  const s = map.from.width > 0 ? map.to.width / map.from.width : 1;
  return { ...b, x: map.to.x + (b.x - map.from.x) * s, y: map.to.y + (b.y - map.from.y) * s, width: b.width * s, height: b.height * s };
}
/** The hint when the problem is not on screen. */
export function scrollBackLine(label: string): string {
  const l = String(label ?? "").trim();
  if (!l) return "Scroll back to the problem";
  return /^(problem|question|exercise|#)/i.test(l) ? `Scroll back to ${l.replace(/^#/, "problem ")}` : `Scroll back to problem ${l}`;
}
export const PAGE_CHANGED_LINE = "The page changed. Want me to look again?";
