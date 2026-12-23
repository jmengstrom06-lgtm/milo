// The answer tags stay on their questions: this watches the page while tags are up, with the lesson's own follower
// (boxFollow.ts, feedFollow.ts) and a region of its own in main. While the page moves there are no tags; when it stands
// still, each question's own words are looked for where they should be, and only then its tag is there again
// (src/main/tagCheck.ts). It stops after 2 minutes. Pictures are compared on this Mac and dropped.
import { areThere, wordsOf, type Words } from "../main/tagCheck";
import { BoxFollower, placed, seen as visible, type FollowView, type RegionCheck } from "./boxFollow";
import { FeedFollower, type FeedMap, type Grabber } from "./feedFollow";
import type { ScreenFeed } from "./screenFeed";

type Box = { x: number; y: number; width: number; height: number };
type Check = RegionCheck & { skip?: boolean; quick?: boolean; seen?: boolean[] };
/** Where the page is now, and which of the questions are really there. */
export type TagView = FollowView & { seen: boolean[] };
export type TagWatchDeps = {
  set: (boxes: Box[]) => Promise<{ ok: boolean }>;
  check: () => Promise<Check | null>;
  clear: () => void;
  /** the live picture of the screen; null = there is none (screenshots do it) */
  feed: () => Promise<{ feed: ScreenFeed; map: FeedMap } | null>;
  /** null = no tags */
  show: (view: TagView | null) => void;
  log?: (ev: string, d: Record<string, unknown>) => void;
};
export const WATCH_MS = 2 * 60_000;
const SHOT_MS = 50; // between two screenshots (one takes about 270 ms: a scroll is seen within half a second)
const FEED_MS = 150, FEED_MOVING_MS = 40, LOOK_MS = 300; // the live picture: standing still, moving, and each question looked at

/** The questions' own words in the live picture. */
class LiveWords {
  private all: (Words | null)[];
  constructor(private g: Grabber, private map: FeedMap, private boxes: Box[], view: FollowView, was: boolean[]) {
    this.all = boxes.map((b, i) => ((p) => (p && was[i] ? wordsOf(p) : null))(this.patch(b, view)));
  }
  private patch(b: Box, view: FollowView) {
    const { k, offX, offY } = this.map, z = this.g.size(), at = placed(b, view.map);
    const r = { x: Math.round((at.x + offX) * k), y: Math.round((at.y + offY) * k), w: Math.round(b.width * k), h: Math.round(b.height * k) };
    return z && r.x >= 0 && r.y >= 0 && r.x + r.w <= z.w && r.y + r.h <= z.h ? this.g.gray(r, r.w, r.h) : null;
  }
  there(view: FollowView): boolean[] {
    return this.all.map((q, i) => !!q && areThere(q, this.patch(this.boxes[i], view)));
  }
}

/** Watch these questions (their boxes when the AI read them). Returns the way to stop. */
export function watchTags(boxes: Box[], d: TagWatchDeps): () => void {
  let off = false, timer: ReturnType<typeof setTimeout> | undefined;
  let live: { feed: ScreenFeed; page: FeedFollower; words: LiveWords } | null = null, asked = false, noFrame = 0;
  let seen: boolean[] | null = null, lookedAt = 0, was: Box | null = null;
  const f = new BoxFollower(), until = Date.now() + WATCH_MS;
  const stop = () => {
    if (off) return;
    off = true;
    clearTimeout(timer);
    live?.feed.stop();
    d.clear();
    d.show(null);
    const c = f.cost(Date.now());
    if (c) d.log?.("tag_watch", c[1]);
  };
  const again = (ms: number) => void (timer = setTimeout(() => void tick().catch(stop), ms));
  const show = () => {
    const v = f.view;
    if (v.gone || v.moving || !v.map) seen = null; // (moved: every question is looked at again)
    d.show(seen && { ...v, seen });
  };
  /** The live picture takes over where a screenshot has just seen the questions standing still. */
  const tryFeed = async (from: Box, to: Box, was: boolean[]) => {
    asked = true;
    const got = await d.feed().catch(() => null);
    if (!got) return;
    if (off) return got.feed.stop();
    const page = FeedFollower.start(got.feed, got.map, from, to), words = page && new LiveWords(got.feed, got.map, boxes, f.view, was);
    // (the page must not have moved while that picture was taken)
    const sure = page && (await d.check().catch(() => null));
    if (!off && page && words && sure && !sure.skip && sure.found && !sure.partial && sure.to?.x === to.x && sure.to.y === to.y) live = { feed: got.feed, page, words };
    else got.feed.stop();
  };
  const tick = async () => {
    if (off) return;
    if (Date.now() > until) return stop();
    const t0 = performance.now();
    if (live) {
      const a = live.feed.ok() ? live.page.look() : null;
      if (a) {
        noFrame = 0;
        f.on({ ...a, ms: performance.now() - t0 }, Date.now());
        const still = !f.view.gone && !f.view.moving;
        if (still && (!seen || Date.now() - lookedAt >= LOOK_MS)) (seen = live.words.there(f.view)), (lookedAt = Date.now());
        f.took(performance.now() - t0, a.quick);
        show();
        return again(still ? FEED_MS : FEED_MOVING_MS);
      }
      if (++noFrame < 5) return again(60);
      live.feed.stop(); // no picture any more: screenshots again
      live = null;
      d.show(null);
    }
    const c = await d.check();
    if (off) return;
    if (!c || c.skip) return stop();
    f.took(performance.now() - t0, !!c.quick);
    f.on(c, Date.now());
    seen = c.seen ?? null;
    show();
    const stands = c.found && !c.partial && c.from && c.to && was?.x === c.to.x && was.y === c.to.y;
    was = c.to;
    if (stands && seen && !asked) await tryFeed(c.from!, c.to!, seen);
    again(SHOT_MS);
  };
  void d.set(boxes).then((r) => (r.ok && !off ? again(0) : stop()), stop);
  return stop;
}

/** A question's box where it is now; null = it is not there, or not all of it. */
export function boxNow(b: Box, i: number, v: TagView): Box | null {
  const at = v.seen[i] ? placed(b, v.map) : null;
  return at && visible(at, v.vis) && at;
}
/** The page's window, when it was dragged with the questions (a scroll does not move it). */
export function windowNow(win: Box, v: FollowView): Box {
  const m = v.map;
  if (!m || Math.abs(m.to.x - m.from.x) < 1) return win;
  return { ...win, x: win.x + m.to.x - m.from.x, y: win.y + m.to.y - m.from.y };
}
