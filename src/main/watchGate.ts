// Watch Me Work: is it time to look at the screen again? A look costs a picture, so only when the screen changed, stood still
// since the last time it was compared (every few seconds, on this Mac, for free), and half a minute after the last look.
import { saves } from "./costPlan";

export const GAP_MS = 30_000;
/** A screen that never stands still (a video beside their work) is looked at all the same, this far apart. */
export const RESTLESS_MS = 120_000;

/** Two tiny pictures of the screen (4 bytes a pixel): did it change? (pure) */
export function changed(a: Buffer | null, b: Buffer): boolean {
  if (!a || a.length !== b.length) return true;
  let diff = 0;
  for (let i = 0; i < b.length; i += 4) diff += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return diff / (b.length / 4) > 2.5; // average change per pixel
}

export class WatchGate {
  private seen: Buffer | null = null; // at the last look
  private before: Buffer | null = null; // the last time it was compared
  private at = 0;
  /** `asked`: the student wants a look now. The first look is made at once too. */
  look(now: Buffer, asked: boolean, time = Date.now()): boolean {
    const moving = changed(this.before, now), since = time - this.at;
    this.before = now;
    if (!asked && !changed(this.seen, now)) return false;
    if (!asked && this.seen && saves("WATCH") && (since < GAP_MS || (moving && since < RESTLESS_MS))) return false;
    this.seen = now;
    this.at = time;
    return true;
  }
  reset(): void {
    this.seen = this.before = null;
  }
}
