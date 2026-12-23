// Is this question really there, under its tag? The page is followed as a whole (pageFollow.ts); this looks at each
// question's own words where they should be now. Another window over it, a page that changed, half of it scrolled away:
// no tag. What the student types beside the words does not count. Pure, on this Mac.
import type { Gray } from "./pageFollow";

/** The words of one question: which pixels have ink, and how dark they are. */
export type Words = { w: number; h: number; at: Uint32Array; shade: Uint8Array };
const INK = 60; // gray levels away from the paper
const FEWEST = 24; // pixels of ink that can be recognized
const GONE = 0.2; // of its ink may look different (a cursor, a hover)

export function wordsOf(g: Gray): Words | null {
  const count = new Uint32Array(256);
  for (const v of g.d) count[v]++;
  const paper = count.indexOf(Math.max(...count)), at: number[] = [];
  for (let i = 0; i < g.d.length; i++) if (Math.abs(g.d[i] - paper) > INK) at.push(i);
  return at.length < FEWEST ? null : { w: g.w, h: g.h, at: Uint32Array.from(at), shade: Uint8Array.from(at, (i) => g.d[i]) };
}
export function areThere(q: Words, now: Gray | null): boolean {
  if (!now || now.w !== q.w || now.h !== q.h) return false;
  let bad = 0;
  for (let k = 0; k < q.at.length; k++) if (Math.abs(now.d[q.at[k]] - q.shade[k]) > INK) bad++;
  return bad <= GONE * q.at.length;
}

type Box = { x: number; y: number; width: number; height: number };
/** The box around all of these. */
export function around(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
}
