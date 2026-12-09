// A recording of one real lesson's page, for the replay tests (tests/replayReal.test.ts).
//
// Dec 7: three rounds of fixes passed tests drawn by hand and failed on Jake's real Mac (the browser's toolbar
// cuts the problem off, not the screen's edge). So the tests now replay REAL pictures of a real page through the
// real follower. This file takes those pictures.
//
// Off unless MILO_RECORD=1 (npm run dev:record). Never in the app students install. What is kept, on this Mac
// only, in ~/Milo Logs/replay/<time>/:
//   - a STRIP of the screen: the problem's own column (its width plus a margin), top to bottom, in gray.
//     Not the whole screen: whatever is beside the page is not in it.
//   - where the lesson saw the problem, and what the follower answered for each picture.
// Nothing is uploaded. Jake hands the folder over himself.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Found, Gray } from "./pageFollow";

export const RECORD_ON = process.env.MILO_RECORD === "1";
const MAX_FRAMES = 40;
const MARGIN = 24;

export type ReplayMeta = {
  /** the strip: its left edge on the screen and its size (full pixels) */
  x0: number;
  w: number;
  h: number;
  /** the problem in the lesson's picture (full pixels, screen coordinates) */
  box: { x: number; y: number; width: number; height: number };
  pxPerPt: number;
  label: string;
  frames: { file: string; t: number; found: boolean; dx?: number; dy?: number; partial?: boolean; vis?: { y0: number; y1: number } }[];
};

/** The problem's column out of a full-size gray picture. (pure) */
export function stripOf(full: Gray, x0: number, w: number): Gray {
  const d = new Uint8Array(w * full.h);
  for (let y = 0; y < full.h; y++) d.set(full.d.subarray(y * full.w + x0, y * full.w + x0 + w), y * w);
  return { w, h: full.h, d };
}
/** Which column to keep for a problem at `box` on a screen `screenW` wide. (pure) */
export function stripFor(box: { x: number; width: number }, screenW: number): { x0: number; w: number } {
  const x0 = Math.max(0, Math.floor(box.x) - MARGIN);
  const x1 = Math.min(screenW, Math.ceil(box.x + box.width) + MARGIN);
  return { x0, w: Math.max(1, x1 - x0) };
}

export class ReplayRecorder {
  private meta: ReplayMeta | null = null;
  private dir = "";
  private lastKey = "";
  constructor(private root: string, readonly on = RECORD_ON) {}
  /** A lesson's problem was found: start a new recording with the lesson's own picture. */
  start(full: Gray, box: ReplayMeta["box"], pxPerPt: number, label: string): void {
    if (!this.on) return;
    try {
      const { x0, w } = stripFor(box, full.w);
      this.dir = path.join(this.root, new Date().toISOString().replace(/[:.]/g, "-"));
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      this.meta = { x0, w, h: full.h, box, pxPerPt, label: String(label ?? "").slice(0, 12), frames: [] };
      this.lastKey = "";
      this.write("000-lesson", stripOf(full, x0, w));
      this.flush();
    } catch {
      this.meta = null; // recording must never get in the lesson's way
    }
  }
  /** One look at the page: kept when the answer changed (a new position, gone, back, a different seen part). */
  frame(full: Gray, r: Found): void {
    const m = this.meta;
    if (!this.on || !m || m.frames.length >= MAX_FRAMES || full.h !== m.h || full.w < m.x0 + m.w) return;
    const key = r.found ? `${r.dx},${r.dy},${r.vis?.y0 ?? ""},${r.vis?.y1 ?? ""}` : "gone";
    if (key === this.lastKey) return;
    this.lastKey = key;
    try {
      const file = String(m.frames.length + 1).padStart(3, "0");
      this.write(file, stripOf(full, m.x0, m.w));
      m.frames.push({ file, t: Date.now(), found: r.found, ...(r.found ? { dx: r.dx, dy: r.dy, partial: r.partial, ...(r.vis ? { vis: r.vis } : {}) } : {}) });
      this.flush();
    } catch {
      /* a full disk, a closed folder: the lesson goes on */
    }
  }
  stop(): void {
    this.meta = null;
  }
  private write(name: string, g: Gray) {
    fs.writeFileSync(path.join(this.dir, `${name}.gray.gz`), zlib.gzipSync(Buffer.from(g.d.buffer, g.d.byteOffset, g.d.byteLength), { level: 6 }), { mode: 0o600 });
  }
  private flush() {
    if (this.meta) fs.writeFileSync(path.join(this.dir, "meta.json"), JSON.stringify(this.meta, null, 1), { mode: 0o600 });
  }
}

/** Read one recorded picture back (the tests use this). */
export function readStrip(dir: string, name: string, w: number, h: number): Gray {
  const d = new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(dir, `${name}.gray.gz`))));
  if (d.length !== w * h) throw new Error(`replay picture ${name}: ${d.length} bytes, expected ${w * h}`);
  return { w, h, d };
}
