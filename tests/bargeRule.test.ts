// Talking over Milo (src/renderer/bargeRule.ts). Every case here is a miss that was logged on Jake's Mac.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bargeBar, BARGE_HITS, BARGE_WINDOW, talkedOver } from "../src/renderer/bargeRule";

/** Play frames (loudness per frame) against the rule the way the mic does; true = he was interrupted. */
function plays(rms: number[], echo: number, userLevel: number): boolean {
  const { thresh } = bargeBar(echo, userLevel);
  const hits: boolean[] = [];
  let run = 0;
  for (const r of rms) {
    hits.push(r > thresh);
    if (hits.length > BARGE_WINDOW) hits.shift();
    run = r > thresh ? run + 1 : 0;
    if (talkedOver(hits) || (run >= 3 && r > thresh * 1.6)) return true;
  }
  return false;
}

describe("the bar to interrupt him", () => {
  it("his voice quiet in the mic: the student's own usual level sets the bar", () => {
    expect(bargeBar(0.01, 0.09)).toEqual({ thresh: 0.09 * 0.7, byEcho: false });
    expect(bargeBar(0.01, 0)).toEqual({ thresh: 0.05, byEcho: false }); // (never below the floor)
  });
  it("his voice louder in the mic: 1.6 times his voice", () => {
    const b = bargeBar(0.08, 0.098);
    expect(b.byEcho).toBe(true);
    expect(b.thresh).toBeCloseTo(0.128, 3);
  });
  it("Dec 8 p.m.: 'his voice' measured at 0.143 while the student (usual level 0.093) was already talking is not believed", () => {
    const b = bargeBar(0.1433, 0.0927);
    expect(b.thresh).toBeCloseTo(0.0927 * 1.2 * 1.6, 4); // 0.178 (it was 0.230)
    expect(0.1856).toBeGreaterThan(b.thresh); // the peak that was logged now clears it
    // with no idea yet how loud the student is, his measured voice is all there is
    expect(bargeBar(0.1433, 0).thresh).toBeCloseTo(0.1433 * 1.6, 4);
  });
});

describe("talking over him is half a second of speech, gaps allowed (it had to be 6 frames in a row)", () => {
  it("Dec 8 p.m., part B: over the bar on 7 frames, never more than 2 in a row. Now it interrupts", () => {
    // speech as it is: syllables over the bar, gaps under it (bar 0.0617: his voice 0.0384, usual level 0.0755)
    const speech = [0.03, 0.12, 0.2, 0.04, 0.03, 0.15, 0.21, 0.05, 0.09, 0.03, 0.13, 0.04];
    expect(bargeBar(0.0384, 0.0755).thresh).toBeCloseTo(0.0614, 3);
    expect(plays(speech, 0.0384, 0.0755)).toBe(true);
  });
  it("a cough, a click, a door: one or two loud frames never interrupt", () => {
    expect(plays([0.02, 0.3, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02], 0.02, 0.09)).toBe(false);
    expect(plays([0.02, 0.09, 0.09, 0.02, 0.02, 0.02, 0.02, 0.02, 0.09, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.09], 0.02, 0.09)).toBe(false);
    expect(plays([0.02, 0.4, 0.02, 0.02, 0.4, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.4, 0.02, 0.02], 0.02, 0.09)).toBe(false);
  });
  it("his own voice at its own level never interrupts him, however long he talks", () => {
    let s = 3;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const his = Array.from({ length: 600 }, () => 0.02 + rnd() * 0.06); // 0.02 to 0.08: his voice in the mic, peaks at 0.08
    expect(plays(his, 0.08, 0.09)).toBe(false);
    expect(plays(his, 0.08, 0.2)).toBe(false);
  });
  it("clearly louder than the bar: three frames in a row is still enough", () => {
    expect(plays([0.02, 0.3, 0.3, 0.3], 0.02, 0.09)).toBe(true);
  });
  it("Dec 8 review: loud speakers. Once an interruption proved to be his own voice, the bar sits above it (no cap)", () => {
    // his voice really is 2.5 times the student's level in this mic
    const his = Array.from({ length: 200 }, (_, i) => (i % 3 ? 0.25 : 0.1));
    expect(plays(his, 0.25, 0.1)).toBe(true); // (the cap alone: he would interrupt himself)
    const { thresh } = bargeBar(0.25, 0.1, 0.25);
    expect(thresh).toBeCloseTo(0.4, 5);
    expect(his.every((r) => r <= thresh)).toBe(true); // with the proven floor he can't
    expect(bargeBar(0.01, 0.1, 0)).toEqual(bargeBar(0.01, 0.1)); // (no false alarm yet: nothing changes)
  });
  it("said plainly: when his voice in the mic is as loud as the student's, loudness alone can't tell them apart", () => {
    expect(plays(Array(40).fill(0.1), 0.101, 0.0984)).toBe(false); // (the plan for this: saying "Milo" over him)
    expect([BARGE_HITS, BARGE_WINDOW]).toEqual([4, 8]);
  });
  it("the mic uses this one rule", () => {
    const ears = readFileSync(join(__dirname, "..", "src", "renderer", "ears.ts"), "utf8");
    expect(ears).toContain("const { thresh } = bargeBar(this.echo, this.userLevel, this.echoFloor);");
    expect(ears).toContain("if (talkedOver(this.bargeHits) || (this.bargeRun >= BARGE_FRAMES_LOUD && rms > thresh * 1.6)) {");
    expect(ears).not.toContain("this.echo * 2.2");
    expect(ears).toMatch(/this\.bargeSeen = \{ frames: 0, over: 0, run: 0, peak: 0, thresh: 0 \};\s*\n\s*this\.bargeHits = \[\];/); // (each of his lines starts clean)
  });
});
