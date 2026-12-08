// Talking over Milo (src/renderer/bargeRule.ts). Dec 8, Jake's Mac: the one try that fell short and was logged
// had his voice at 0.101 in the mic, the student's peak at 0.152, and the bar at 0.223.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bargeBar, BARGE_FRAMES, BARGE_FRAMES_ECHO } from "../src/renderer/bargeRule";

describe("the bar to interrupt him", () => {
  it("his voice quiet in the mic (headphones, low volume): the student's own usual level sets the bar, as before", () => {
    expect(bargeBar(0.01, 0.09)).toEqual({ thresh: 0.09 * 0.7, need: BARGE_FRAMES, byEcho: false });
    expect(bargeBar(0.01, 0)).toEqual({ thresh: 0.05, need: BARGE_FRAMES, byEcho: false }); // (never below the floor)
  });
  it("his voice loud in the mic: 1.6 times his voice (it was 2.2), held for longer so his own syllable can't trip it", () => {
    const b = bargeBar(0.08, 0.098);
    expect(b.byEcho).toBe(true);
    expect(b.thresh).toBeCloseTo(0.128, 3);
    expect(b.need).toBe(BARGE_FRAMES_ECHO);
    expect(BARGE_FRAMES_ECHO).toBeGreaterThan(BARGE_FRAMES);
    expect(0.152).toBeGreaterThan(b.thresh); // a normal voice now clears it (the old bar here: 0.176)
  });
  it("the bar is always above his own voice (he must never interrupt himself at his own level)", () => {
    for (const echo of [0.02, 0.05, 0.1, 0.2, 0.4]) for (const user of [0, 0.05, 0.1, 0.2]) expect(bargeBar(echo, user).thresh).toBeGreaterThan(echo * 1.5);
  });
  it("said plainly: when his voice in the mic is as loud as the student's, loudness alone can't tell them apart", () => {
    // the logged case: still short by a hair. The fix for this is the name detector hearing "Milo" over him.
    expect(0.1516).toBeLessThan(bargeBar(0.101, 0.0984).thresh);
  });
  it("the mic uses this one rule", () => {
    const ears = readFileSync(join(__dirname, "..", "src", "renderer", "ears.ts"), "utf8");
    expect(ears).toContain("const { thresh, need } = bargeBar(this.echo, this.userLevel);");
    expect(ears).not.toContain("this.echo * 2.2");
  });
});
