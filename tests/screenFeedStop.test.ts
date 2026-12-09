// Dec 8 overnight review: the second (quarter-size) screen stream was left running on three paths where the feed
// gives up, so macOS kept its recording indicator on with nothing able to stop it. (Frames never left the Mac.)
// Every way out of startScreenFeed that returns null must stop every stream that was opened.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("the screen feed never leaves a capture running", () => {
  const src = readFileSync(join(__dirname, "..", "src", "renderer", "screenFeed.ts"), "utf8");
  it("a small stream that can't play is stopped", () => {
    const open = src.slice(src.indexOf("async function openStream("), src.indexOf("const SMALL = "));
    expect(open).toMatch(/let stream: MediaStream \| null = null;/);
    expect(open).toMatch(/catch \{\s*\n\s*stream\?\.getTracks\(\)\.forEach\(\(t\) => t\.stop\(\)\);/);
  });
  it("giving up after the small stream is open stops both streams", () => {
    const start = src.slice(src.indexOf("const low = await openStream("), src.indexOf("let live = true;"));
    const outs = start.split("return null;").slice(0, -1);
    expect(outs.length).toBe(2);
    for (const o of outs) {
      const tail = o.slice(-220);
      expect(tail).toContain("stream.getTracks().forEach((t) => t.stop());");
      expect(tail).toContain("stopLow();");
    }
  });
  it("stop() stops both", () => {
    const stop = src.slice(src.indexOf("    stop() {"));
    expect(stop).toContain("stream.getTracks().forEach((t) => t.stop());");
    expect(stop).toContain("low?.stream.getTracks().forEach((t) => t.stop());");
  });
});
