// The follower, run over REAL pictures of a real page (recorded on a Mac with `npm run dev:record`).
// Dec 7: three rounds of fixes passed hand-drawn tests and failed on Jake's Mac. Hand-drawn pages did not have
// what the real one has (a browser toolbar over the problem). These recordings do. $0, no screen, no AI.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { coarseW, fineW, follow, startFollow, type Gray, type Views } from "../src/main/pageFollow";
import { ReplayRecorder, readStrip, stripFor, stripOf, type ReplayMeta } from "../src/main/replayRecord";

/** Shrink by averaging (the app shrinks the screenshot; the full-size picture decides either way). */
function shrink(g: Gray, w: number): Gray {
  const k = g.w / w;
  const h = Math.max(1, Math.round(g.h / k));
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let yy = Math.floor(y * k); yy < Math.max(Math.floor(y * k) + 1, Math.floor((y + 1) * k)); yy++)
        for (let xx = Math.floor(x * k); xx < Math.max(Math.floor(x * k) + 1, Math.floor((x + 1) * k)); xx++) (sum += g.d[Math.min(g.h - 1, yy) * g.w + Math.min(g.w - 1, xx)]), n++;
      d[y * w + x] = sum / n;
    }
  return { w, h, d };
}
/** The strip as the follower's three sizes (the same ratios as a whole screen: the strip stands in for it). */
const views = (g: Gray, screenW: number): Views => ({ full: g, coarse: shrink(g, Math.max(8, Math.round((g.w * coarseW(screenW)) / screenW))), fine: shrink(g, Math.max(16, Math.round((g.w * fineW(screenW)) / screenW))) });

const EDGE = 12;
const ROOT = "tests/fixtures/replay";
const recordings = fs.existsSync(ROOT) ? fs.readdirSync(ROOT).filter((d) => fs.existsSync(path.join(ROOT, d, "meta.json")) && fs.existsSync(path.join(ROOT, d, "expect.json"))) : [];
type Truth = { screenW: number; frames: Record<string, { found: boolean; dy?: number; dx?: number; vis?: { y0: number; y1: number } | null; note?: string }> };

describe("real recordings: the box is where the problem really is, in every picture", () => {
  // No recording committed yet = this guard is NOT in place. It is listed as a to-do, never as a pass.
  if (!recordings.length) it.todo("a real recording from Jake's Mac (npm run dev:record), with its checked expect.json");
  for (const name of recordings) {
    const dir = path.join(ROOT, name);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")) as ReplayMeta;
    const truth = JSON.parse(fs.readFileSync(path.join(dir, "expect.json"), "utf8")) as Truth;
    it(`${name}: ${meta.frames.length} pictures`, () => {
      const lesson = readStrip(dir, "000-lesson", meta.w, meta.h);
      const f = startFollow(views(lesson, truth.screenW), { x: meta.box.x - meta.x0, y: meta.box.y, width: meta.box.width, height: meta.box.height });
      expect(f, "the problem's picture can be followed").not.toBeNull();
      // (Dec 7: on his 3420-pixel-wide screen NO bands were made, so a cut-off problem was never followed)
      expect(f!.pieces.length - 1, "the problem is cut into bands, so a cut-off problem can be followed").toBeGreaterThanOrEqual(4);
      expect(Object.keys(truth.frames).length, "every picture has a checked truth").toBe(meta.frames.length);
      for (const fr of meta.frames) {
        const want = truth.frames[fr.file];
        const got = follow(f!, views(readStrip(dir, fr.file, meta.w, meta.h), truth.screenW));
        if (!want.found) {
          expect(got.found, `${fr.file}: the problem is not there (${want.note ?? ""}): no box`).toBe(false);
          continue;
        }
        // never a box in the wrong place: if he says where it is, that is exactly where it is
        if (got.found) expect([got.dx, got.dy], `${fr.file}: where the problem is`).toEqual([want.dx ?? 0, want.dy]);
        // enough of it showing: he must find it
        if (want.note !== "too_little") expect(got.found, `${fr.file}: the problem is there and enough of it shows`).toBe(true);
        // what he says can be seen is never more than what can be seen
        if (got.found && got.vis && want.vis) {
          // (to within EDGE pixels: a band whose first few rows are covered still counts when nearly all of its ink
          // shows. 12 pixels is 6 points on his screen: the box's edge, not a box in the wrong place.)
          expect(got.vis.y0, `${fr.file}: seen part starts no higher than the truth`).toBeGreaterThanOrEqual(want.vis.y0 - EDGE);
          expect(got.vis.y1, `${fr.file}: seen part ends no lower than the truth`).toBeLessThanOrEqual(want.vis.y1 + EDGE);
          // ...and he sees most of what is there (the box is not shrunk to a sliver)
          expect(got.vis.y1 - got.vis.y0, `${fr.file}: most of what can be seen is boxed`).toBeGreaterThanOrEqual((want.vis.y1 - want.vis.y0) * 0.75);
        }
        if (got.found && !got.vis && want.vis) expect.fail(`${fr.file}: he says all of it can be seen, but only ${want.vis.y0}..${want.vis.y1} can`);
      }
    }, 120_000);
  }
});

describe("the recorder", () => {
  const page = (shift: number): Gray => {
    const w = 400, h = 300;
    const d = new Uint8Array(w * h).fill(240);
    for (let y = 0; y < h; y++) if ((y + shift) % 20 < 8) d.fill(40, y * w + 100, y * w + 300);
    return { w, h, d };
  };
  const BOX = { x: 100, y: 60, width: 200, height: 120 };
  it("keeps only the problem's own column of the screen, never the whole screen", () => {
    expect(stripFor(BOX, 400)).toEqual({ x0: 76, w: 248 });
    const s = stripOf(page(0), 76, 248);
    expect([s.w, s.h]).toEqual([248, 300]);
    expect(s.d[10 * 248 + (100 - 76)]).toBe(page(0).d[10 * 400 + 100]);
  });
  it("is off unless MILO_RECORD=1: nothing is written", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "milo-replay-off-"));
    const r = new ReplayRecorder(root, false);
    r.start(page(0), BOX, 2, "37");
    r.frame(page(5), { found: true, dx: 0, dy: -5, partial: false });
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("on: the lesson's picture, then one picture per change (not one per look), read back bit for bit", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "milo-replay-on-"));
    const r = new ReplayRecorder(root, true);
    r.start(page(0), BOX, 2, "37");
    r.frame(page(5), { found: true, dx: 0, dy: -5, partial: false });
    r.frame(page(5), { found: true, dx: 0, dy: -5, partial: false }); // the same answer again: not kept
    r.frame(page(9), { found: false });
    const dir = path.join(root, fs.readdirSync(root)[0]);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")) as ReplayMeta;
    expect(meta.frames.map((x) => [x.file, x.found, x.dy])).toEqual([["001", true, -5], ["002", false, undefined]]);
    expect(meta.label).toBe("37");
    expect(readStrip(dir, "001", meta.w, meta.h).d).toEqual(stripOf(page(5), meta.x0, meta.w).d);
    expect(fs.readdirSync(dir).sort()).toEqual(["000-lesson.gray.gz", "001.gray.gz", "002.gray.gz", "meta.json"]);
  });
  it("is only ever switched on by MILO_RECORD=1 (npm run dev:record), and uploads nothing", () => {
    const src = fs.readFileSync("src/main/replayRecord.ts", "utf8");
    expect(src).toMatch(/export const RECORD_ON = process\.env\.MILO_RECORD === "1";/);
    expect(src).not.toMatch(/fetch\(|https?:\/\/|backend\(|net\./);
    expect(JSON.parse(fs.readFileSync("package.json", "utf8")).scripts["dev:record"]).toBe("cross-env MILO_RECORD=1 npm run dev");
  });
});
