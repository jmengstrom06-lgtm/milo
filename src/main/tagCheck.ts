// Is this question really there, under its tag? The page is followed as a whole (pageFollow.ts); this looks at each
// question's own words where they should be now. Another window over it, a page that changed, half of it scrolled away:
// no tag. One number, letter or sign that is another: no tag either, however long the question is ("12 x 7" on a drill
// that shows "19 x 8" now would leave a wrong answer beside it). What the student types well beside the words does not
// count. Pure, on this Mac.
import type { Gray } from "./pageFollow";

/** The words of one question: its picture, and where there is ink or it is near ("near": 1). */
export type Words = Gray & { near: Uint8Array };
const INK = 60; // gray levels away from the paper
const FEWEST = 24; // pixels of ink that can be recognized
const REACH = { x: 6, y: 3 }; // pixels around the ink that belong to it: a stroke may have come there
const OTHER = 72; // gray levels: more than another smoothing of the same edge
const BLOCK = 4, MANY = 3; // so many of these in a block of 4 x 4 pixels: a stroke came or went
const SHIFTS = [0, -0.5, 0.5]; // pixels: a page that scrolls stops between two of them

export function wordsOf(g: Gray): Words | null {
  const { w, h, d } = g, count = new Uint32Array(256), near = new Uint8Array(w * h);
  for (const v of d) count[v]++;
  const paper = count.indexOf(Math.max(...count));
  let ink = 0;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      if (Math.abs(d[i] - paper) <= INK) continue;
      ink++;
      for (let r = Math.max(0, y - REACH.y); r <= Math.min(h - 1, y + REACH.y); r++) near.fill(1, r * w + Math.max(0, x - REACH.x), r * w + Math.min(w, x + REACH.x + 1));
    }
  return ink < FEWEST ? null : { w, h, d, near };
}
export function areThere(q: Words, now: Gray | null): boolean {
  if (!now || now.w !== q.w || now.h !== q.h) return false;
  return SHIFTS.some((dy) => SHIFTS.some((dx) => same(q, now, dx, dy)));
}
/** Is it the same picture, (dx, dy) further? Every stroke counts. */
function same({ w, h, d, near }: Words, now: Gray, dx: number, dy: number): boolean {
  const right = Math.sign(dx), down = Math.sign(dy) * w, bad = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      if (!near[i]) continue;
      // (half a pixel further: the mean of a pixel and the one beside it; at the edge there is none)
      const r = x + right < 0 || x + right >= w ? 0 : right, s = i + down < 0 || i + down >= w * h ? 0 : down;
      if (Math.abs(now.d[i] - (d[i] + d[i + r] + d[i + s] + d[i + r + s]) / 4) <= OTHER) continue;
      bad[i] = 1;
      if (crowd(bad, w, x, y)) return false;
    }
  return true;
}
/** Are there too many bad pixels in a block with this one, the last of them, in its lowest row? */
function crowd(bad: Uint8Array, w: number, x: number, y: number): boolean {
  for (let x0 = Math.max(0, x - BLOCK + 1); x0 <= x; x0++) {
    let n = 0;
    for (let r = Math.max(0, y - BLOCK + 1); r <= y; r++) for (let c = x0; c < Math.min(w, x0 + BLOCK); c++) n += bad[r * w + c];
    if (n >= MANY) return true;
  }
  return false;
}

type Box = { x: number; y: number; width: number; height: number };
/** The box around all of these. */
export function around(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
}
