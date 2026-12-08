import { readFileSync } from "node:fs";
import { join } from "node:path";
// The box follows from a live picture of the screen (Jake's decision, Dec 7): the same follower, fed frames
// instead of 0.27 s screenshots. $0: drawn frames, no screen.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { Gray } from "../src/main/pageFollow";
import { FeedFollower, FULL_EVERY_MS, PEEK_SAME, type Grabber } from "../src/renderer/feedFollow";

const W = 1440, H = 900, PAGE_H = 3000;
function page(seed = 1): Gray {
  const d = new Uint8Array(W * PAGE_H).fill(245);
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 20; y < PAGE_H - 20; y += 26) {
    let x = 60 + Math.floor(rnd() * 40);
    while (x < 900) {
      const w = 12 + Math.floor(rnd() * 60);
      for (let r = 0; r < 12; r++) d.fill(30 + Math.floor(rnd() * 40), (y + r) * W + x, (y + r) * W + Math.min(900, x + w));
      x += w + 8 + Math.floor(rnd() * 20);
    }
  }
  return { w: W, h: PAGE_H, d };
}
const P = page();
/** The screen with the page scrolled to `top`, under a browser toolbar `bar` pixels tall. */
function frame(top: number, bar = 0): Gray {
  const d = new Uint8Array(W * H).fill(200);
  for (let y = 0; y < H; y++) {
    const py = y + top;
    if (py >= 0 && py < PAGE_H) d.set(P.d.subarray(py * W, py * W + W), y * W);
  }
  const chrome = page(55);
  for (let y = 0; y < bar; y++) d.set(chrome.d.subarray(y * W, y * W + W), y * W);
  return { w: W, h: H, d };
}
/** A feed whose current frame the test sets. Scaling by averaging, as a browser's canvas does. */
function feed() {
  let cur: Gray | null = frame(300);
  let reads = 0;
  const g: Grabber = {
    size: () => (cur ? { w: cur.w, h: cur.h } : null),
    gray(rect, outW, outH) {
      if (!cur) return null;
      reads++;
      const d = new Uint8Array(outW * outH);
      const kx = rect.w / outW, ky = rect.h / outH;
      for (let y = 0; y < outH; y++)
        for (let x = 0; x < outW; x++) {
          let sum = 0, n = 0;
          for (let yy = Math.floor(rect.y + y * ky); yy < Math.max(Math.floor(rect.y + y * ky) + 1, Math.floor(rect.y + (y + 1) * ky)); yy++)
            for (let xx = Math.floor(rect.x + x * kx); xx < Math.max(Math.floor(rect.x + x * kx) + 1, Math.floor(rect.x + (x + 1) * kx)); xx++) (sum += cur.d[Math.min(cur.h - 1, yy) * cur.w + Math.min(cur.w - 1, xx)]), n++;
          d[y * outW + x] = sum / n;
        }
      return { w: outW, h: outH, d };
    },
  };
  return { g, show: (f: Gray | null) => void (cur = f), reads: () => reads };
}
// a Retina-like screen: 2 feed pixels per point, the overlay starts 25 points below the screen's top (the menu bar)
const MAP = { k: 2, offX: 0, offY: 25 };
const FROM = { x: 30, y: 125, width: 420, height: 200 }; // the problem (points): feed px (60, 300, 840, 400)
const start = () => {
  const s = feed();
  return { ...s, f: FeedFollower.start(s.g, MAP, FROM, FROM)! };
};

describe("following from live frames", () => {
  it("nothing moved: the quick look says so and reads only the problem's small patch", () => {
    const { f, reads } = start();
    const before = reads();
    const a = f.look()!;
    expect(a).toMatchObject({ found: true, to: FROM, vis: null, settled: true, quick: true });
    expect(reads() - before).toBe(1);
  });
  it("the quick look is trusted for 1.5 s at most: then an exact check of the problem's own patch (never the whole frame)", () => {
    const { f, reads } = start();
    const t0 = performance.now();
    const before = reads();
    expect(f.look(() => t0 + 200)).toMatchObject({ quick: true });
    expect(reads() - before).toBe(1);
    expect(f.look(() => t0 + FULL_EVERY_MS + 300)).toMatchObject({ found: true, to: FROM, settled: true });
    expect(reads() - before).toBe(3); // + its patch at full size, + the small patch for the next quick looks
  });
  it("that exact check catches what the small patch can't see: it finds the problem 2 pixels on", () => {
    const { f, show } = start();
    const t0 = performance.now();
    show(frame(302)); // one point: at a quarter of the size this can pass for "nothing changed"
    const a = f.look(() => t0 + FULL_EVERY_MS + 10)!;
    expect(a.to!.y).toBe(FROM.y - 1);
  });
  it("no new frame from the screen: nothing is read at all (Jake's Mac: reading on every look cost 19% of a core)", () => {
    const s = feed();
    let fresh = true;
    s.g.changed = () => {
      const c = fresh;
      fresh = false;
      return c;
    };
    const f = FeedFollower.start(s.g, MAP, FROM, FROM)!;
    const t0 = performance.now();
    f.look(() => t0 + 10); // (the first look sees the starting frame)
    const before = s.reads();
    for (let i = 1; i <= 8; i++) expect(f.look(() => t0 + 10 + i * 100)).toMatchObject({ found: true, to: FROM, quick: true });
    expect(s.reads() - before).toBe(0);
    fresh = true; // the screen changed: it is looked at again
    s.show(frame(320));
    expect(f.look(() => t0 + 1000)!.to!.y).toBe(FROM.y - 10);
  });
  it("gone, and the screen is not changing: one small read per look, no search", () => {
    const { f, show, reads } = start();
    const t0 = performance.now();
    show(frame(1900));
    expect(f.look(() => t0 + 100)).toMatchObject({ found: false });
    const before = reads();
    expect(f.look(() => t0 + 600)).toMatchObject({ found: false, quick: true });
    expect(reads() - before).toBe(1);
    show(frame(280)); // it scrolls back
    expect(f.look(() => t0 + 1100)!.to).toEqual({ ...FROM, y: FROM.y + 10 });
  });
  it("a scroll: the box is where the problem is in the very next frame (points, exact)", () => {
    const { f, show } = start();
    show(frame(300 + 138));
    const a = f.look()!;
    expect(a).toMatchObject({ found: true, settled: false, quick: false });
    expect(a.to).toEqual({ ...FROM, y: FROM.y - 69 }); // 138 feed pixels = 69 points
    expect(f.look()).toMatchObject({ settled: true, quick: true }); // and it has stopped
  });
  it("frame after frame of a scroll: right every time", () => {
    const { f, show } = start();
    for (const dy of [10, 34, 80, 150, 151, 90, 0]) {
      show(frame(300 + dy));
      expect(f.look()!.to!.y).toBe(FROM.y - dy / 2);
    }
  });
  it("half under the browser's toolbar: followed, and only the part below the toolbar counts as seen", () => {
    const { f, show } = start();
    show(frame(640, 180)); // its top would be at y = -40 px; the toolbar covers down to 180 px
    const a = f.look()!;
    expect(a).toMatchObject({ found: true, partial: true });
    expect(a.to!.y).toBe(FROM.y - 170);
    expect(a.vis!.top).toBeGreaterThanOrEqual(180 / 2 - MAP.offY); // never above the toolbar's bottom edge (points)
    expect(a.vis!.bottom).toBe(a.to!.y + FROM.height);
  });
  it("gone: no box; back: found again where it is", () => {
    const { f, show } = start();
    show(frame(1900));
    expect(f.look()).toMatchObject({ found: false, to: null });
    show(frame(260));
    expect(f.look()!.to).toEqual({ ...FROM, y: FROM.y + 20 });
  });
  it("a blinking cursor in the problem is not a move", () => {
    const { f, show } = start();
    const fr = frame(300);
    for (let y = 350; y < 372; y++) fr.d.fill(20, y * W + 400, y * W + 403);
    show(fr);
    expect(f.look()).toMatchObject({ found: true, to: FROM });
  });
  it("no frame right now: no answer (the last one stands), and it carries on when frames return", () => {
    const { f, show } = start();
    show(null);
    expect(f.look()).toBeNull();
    show(frame(320));
    expect(f.look()!.to!.y).toBe(FROM.y - 10);
  });
  it("it can't start on a blank patch or with no frame (the app keeps using screenshots)", () => {
    const s = feed();
    s.show({ w: W, h: H, d: new Uint8Array(W * H).fill(240) });
    expect(FeedFollower.start(s.g, MAP, FROM, FROM)).toBeNull();
    s.show(null);
    expect(FeedFollower.start(s.g, MAP, FROM, FROM)).toBeNull();
  });
  it("started after the page had already moved since the lesson: answers stay relative to the lesson's box", () => {
    const s = feed();
    s.show(frame(340)); // the app has just confirmed the problem 20 points higher than the lesson saw it
    const at = { ...FROM, y: FROM.y - 20 };
    const f = FeedFollower.start(s.g, MAP, FROM, at)!;
    expect(f.look()).toMatchObject({ from: FROM, to: at });
    s.show(frame(360));
    expect(f.look()!.to).toEqual({ ...FROM, y: FROM.y - 30 });
  });
});

describe("the feed stays on this Mac", () => {
  const feedSrc = fs.readFileSync("src/renderer/screenFeed.ts", "utf8");
  const follow = fs.readFileSync("src/renderer/feedFollow.ts", "utf8");
  it("frames are read, compared and dropped: nothing is saved, sent, or handed to main", () => {
    for (const src of [feedSrc, follow]) expect(src).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|window\.milo\.|toDataURL|toBlob|MediaRecorder|localStorage/);
    expect(feedSrc).toMatch(/audio: false/);
    expect(PEEK_SAME).toBeLessThanOrEqual(2);
  });
  it("it is on only while a lesson's box is up, and off the moment the lesson ends", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    const eff = app.slice(app.indexOf("// ---- the live screen feed"), app.indexOf("// ---- end of the live screen feed"));
    expect(eff).toMatch(/if \(!followOn\) return;/);
    expect(eff).toMatch(/feed\?\.stop\(\);/);
    expect(eff).toMatch(/startScreenFeed\(/);
    // ...and not while Milo is paused, once the lesson has finished, or after two minutes with nothing said
    expect(eff).toMatch(/const feedWanted = \(\) => !paused && !finishedRef\.current && Date\.now\(\) - lastSayAt\.current < FEED_QUIET_MS;/);
    expect(eff).toMatch(/if \(!feedWanted\(\)\) dropFeed\(/);
    expect(app).toMatch(/const FEED_QUIET_MS = 120_000;/);
    expect(app.match(/startScreenFeed\(/g)?.length).toBe(1);
  });
});

describe("Dec 8, Jake's Mac: a still page is looked at less often (14% of a core, target 3%)", () => {
  it("fast while it moves, slower the longer it has been still, fast again the moment it moves", async () => {
    const { feedDelay, FEED_DELAYS } = await import("../src/renderer/feedFollow");
    expect(feedDelay({ found: true, settled: false }, 0)).toBe(40);
    expect(feedDelay({ found: true, settled: false }, 60_000)).toBe(40); // (moving is moving, however long it was still)
    expect(feedDelay({ found: false, settled: true }, 60_000)).toBe(150);
    expect(feedDelay({ found: true, settled: true }, 500)).toBe(100);
    expect(feedDelay({ found: true, settled: true }, 3000)).toBe(300);
    expect(feedDelay({ found: true, settled: true }, 20_000)).toBe(600);
    // one quick look was 17 ms of work on his Mac: at rest that must stay under the 3% target
    expect(17 / FEED_DELAYS.asleep).toBeLessThan(0.03);
  });
  it("the app uses it, and counts stillness from the last time the page moved", () => {
    const app = readFileSync(join(__dirname, "..", "src", "renderer", "App.tsx"), "utf8");
    expect(app).toContain("feedDelay(a, Date.now() - feedMovedAt)");
    expect(app).toContain("if (!a.found || !a.settled) feedMovedAt = Date.now();");
  });
});

