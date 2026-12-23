// The answer tags stay on their questions: this watches the page while tags are up, with the lesson's own follower
// (boxFollow.ts, feedFollow.ts) and a region of its own in main. While the page moves there are no tags; when it stands
// still they are back beside their questions; when he cannot tell where the questions are, there are none.
// It stops after 2 minutes. Pictures are compared on this Mac and dropped.
import { BoxFollower, placed, seen, type FollowView, type RegionCheck } from "./boxFollow";
import { FeedFollower, type FeedMap } from "./feedFollow";
import type { ScreenFeed } from "./screenFeed";
import { around } from "./tagPlace";

type Box = { x: number; y: number; width: number; height: number };
export type TagWatchDeps = {
  set: (boxes: Box[]) => Promise<{ ok: boolean }>;
  check: () => Promise<(RegionCheck & { skip?: boolean; quick?: boolean }) | null>;
  clear: () => void;
  /** the live picture of the screen; null = there is none (screenshots do it) */
  feed: () => Promise<{ feed: ScreenFeed; map: FeedMap } | null>;
  /** where the tags are now; null = no tags */
  show: (view: FollowView | null) => void;
  log?: (ev: string, d: Record<string, unknown>) => void;
};
export const WATCH_MS = 2 * 60_000;
const SHOT_MS = 50; // between two screenshots (one takes about 270 ms: a scroll is seen within half a second)
const FEED_MS = 150, FEED_MOVING_MS = 40;

/** The view when tags may be up, else null. */
export const steady = (v: FollowView): FollowView | null => (v.gone || v.moving || !v.map ? null : v);

/** Watch these questions (their boxes when the AI read them). Returns the way to stop. */
export function watchTags(boxes: Box[], d: TagWatchDeps): () => void {
  let off = false, timer: ReturnType<typeof setTimeout> | undefined, live: ScreenFeed | null = null, fast: FeedFollower | null = null, asked = false, noFrame = 0;
  const f = new BoxFollower(), until = Date.now() + WATCH_MS;
  let was: { x: number; y: number } | null = null;
  const stop = () => {
    if (off) return;
    off = true;
    clearTimeout(timer);
    live?.stop();
    d.clear();
    d.show(null);
    const c = f.cost(Date.now());
    if (c) d.log?.("tag_watch", c[1]);
  };
  const again = (ms: number) => void (timer = setTimeout(() => void tick().catch(stop), ms));
  /** The live picture takes over where a screenshot has just seen the questions, whole and standing still. */
  const tryFeed = async (c: { from: Box; to: Box }) => {
    if (asked) return;
    asked = true;
    const got = await d.feed().catch(() => null);
    if (!got) return;
    if (off) return void got.feed.stop();
    live = got.feed;
    const next = FeedFollower.start(live, got.map, c.from, c.to);
    const sure = next && (await d.check().catch(() => null));
    if (!off && sure && !sure.skip && sure.found && !sure.partial && sure.to?.x === c.to.x && sure.to.y === c.to.y) fast = next;
    else live.stop(), (live = null);
  };
  const tick = async () => {
    if (off) return;
    if (Date.now() > until) return stop();
    if (fast && live) {
      const t0 = performance.now(), a = live.ok() ? fast.look() : null;
      if (a) {
        noFrame = 0;
        f.took(performance.now() - t0, a.quick);
        f.on({ ...a, ms: performance.now() - t0 }, Date.now());
        d.show(steady(f.view));
        return again(a.settled && a.found ? FEED_MS : FEED_MOVING_MS);
      }
      if (++noFrame < 5) return again(60);
      d.show(null); // no picture any more: nobody knows
      live.stop();
      live = fast = null;
    }
    const t0 = performance.now(), c = await d.check();
    if (off) return;
    if (!c || c.skip) return stop();
    f.took(performance.now() - t0, !!c.quick);
    f.on(c, Date.now());
    d.show(steady(f.view));
    const still = c.found && !c.partial && c.from && c.to && was?.x === c.to.x && was.y === c.to.y;
    was = c.to;
    if (still) await tryFeed({ from: c.from!, to: c.to! });
    again(SHOT_MS);
  };
  // all the questions together; a page with little on it: the biggest one that has enough to follow
  void d.set([around(boxes), ...[...boxes].sort((p, q) => q.width * q.height - p.width * p.height)]).then((r) => (r.ok && !off ? again(0) : stop()), stop);
  return stop;
}

/** A question's box where it is now, cut to what can be seen of it; null = it is not on the screen. */
export const boxNow = (b: Box, v: FollowView): Box | null => seen(placed(b, v.map), v.vis);
/** The page's window, when it was dragged with the questions (a scroll does not move it). */
export function windowNow(win: Box, v: FollowView): Box {
  const m = v.map;
  if (!m || Math.abs(m.to.x - m.from.x) < 1) return win;
  return { ...win, x: win.x + m.to.x - m.from.x, y: win.y + m.to.y - m.from.y };
}
