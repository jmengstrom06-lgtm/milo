import { describe, expect, it } from "vitest";
import { decideTarget, inRegion, isMiloRegion } from "../src/main/areaRules";

// Dec 6 real runs (sessions 05-39-42 and 05-55-12): with Milo's chat open beside the homework, "help me with this"
// got "Which one? Stats homework (left), or Milo chat (right)?". The click that answered it marked a picked area,
// which sent the lesson down the slow path: 21 s to the lesson, no early box. $0, pure rules.
const box = (x: number) => ({ x, y: 100, width: 600, height: 700 });
const hw = { label: "Stats homework (left)", box: box(0) };
const chat = { label: "Milo chat (right)", box: box(700) };

describe("Milo's own windows are never a choice", () => {
  it("homework + Milo's chat, no pick: the homework, no question", () => {
    expect(decideTarget({ regions: [hw, chat], pick: -1 })).toEqual({ kind: "one", label: hw.label, box: hw.box });
  });
  it("the model picked Milo's chat: still the homework", () => {
    expect(decideTarget({ regions: [hw, chat], pick: 1 })).toEqual({ kind: "one", label: hw.label, box: hw.box });
  });
  it("only Milo's own window on screen: nothing to pick", () => {
    expect(decideTarget({ regions: [chat], pick: 0 })).toEqual({ kind: "none" });
  });
  it("two real things and no pick: he still asks (unchanged), and never lists his own window", () => {
    const essay = { label: "English essay (right)", box: box(1400) };
    const d = decideTarget({ regions: [hw, chat, essay], pick: -1 });
    expect(d.kind).toBe("ask");
    expect(d.kind === "ask" && d.options.map((o) => o.label)).toEqual([hw.label, essay.label]);
  });
  it("a real pick stands (unchanged)", () => {
    const essay = { label: "English essay (right)", box: box(1400) };
    expect(decideTarget({ regions: [hw, essay], pick: 1 })).toEqual({ kind: "one", label: essay.label, box: essay.box });
  });
  it("one real region and nothing else: unchanged (no region is forced)", () => {
    expect(decideTarget({ regions: [hw], pick: -1 })).toEqual({ kind: "none" });
  });
  it("what counts as his own window", () => {
    for (const l of ["Milo chat (right)", "Milo's notebook", "MILO panel", "Chat with Milo (right)", "Milo (right)", "Milo"]) expect(isMiloRegion(l)).toBe(true);
    for (const l of ["Stats homework (left)", "Camilo's essay", "Kilometers worksheet", "Milo's Market case study", "Essay about Milo chat apps"]) expect(isMiloRegion(l)).toBe(false);
  });
});

describe("the locate call and the which-one check run side by side: does the first answer stand?", () => {
  const region = { x: 0, y: 0, width: 800, height: 900 };
  it("the problem it found is inside the picked region: kept (no second call)", () => {
    expect(inRegion({ x: 100, y: 200, width: 500, height: 300 }, region)).toBe(true);
  });
  it("it found something in the other window: looked for again in the picked region", () => {
    expect(inRegion({ x: 900, y: 200, width: 400, height: 300 }, region)).toBe(false);
  });
  it("nothing found, or no region: not kept", () => {
    expect(inRegion(null, region)).toBe(false);
    expect(inRegion({ x: 1, y: 1, width: 10, height: 10 }, null)).toBe(false);
  });
});
