// The "not sure" card's words (Dec 19): one plain question for every pair, spoken after "I'm not sure what X needs."
// Free: pure functions only.
import { describe, expect, it } from "vitest";
import { askLine, askOrder, askQuestion } from "../src/renderer/askKind";

describe("the question reads plainly for every pair", () => {
  it("writing or problems", () => {
    expect(askQuestion(["writing", "problems"])).toBe("Is this writing, or problem work?");
    expect(askQuestion(["problems", "writing"])).toBe("Is this problem work, or writing?");
  });
  it("a pair with something else always ends on 'something else'", () => {
    expect(askQuestion(["writing", "other"])).toBe("Is this writing, or something else?");
    expect(askQuestion(["other", "writing"])).toBe("Is this writing, or something else?");
    expect(askQuestion(["problems", "other"])).toBe("Is this problem work, or something else?");
    expect(askQuestion(["other", "problems"])).toBe("Is this problem work, or something else?");
  });
  it("the buttons follow the same order as the question", () => {
    expect(askOrder(["other", "writing"])).toEqual(["writing", "other"]);
    expect(askOrder(["other", "problems"])).toEqual(["problems", "other"]);
    expect(askOrder(["problems", "writing"])).toEqual(["problems", "writing"]);
    expect(askOrder(["writing", "other"])).toEqual(["writing", "other"]);
  });
  it("a bad pair (same twice, wrong length, unknown) falls back to writing or problem work", () => {
    for (const bad of [["writing", "writing"], ["other", "other"], ["writing"], [], undefined, ["quiz", "writing"], ["writing", "problems", "other"]] as unknown[]) {
      expect(askOrder(bad as never)).toEqual(["writing", "problems"]);
      expect(askQuestion(bad as never)).toBe("Is this writing, or problem work?");
    }
  });
  it("every question is one short question", () => {
    for (const a of ["writing", "problems", "other"] as const)
      for (const b of ["writing", "problems", "other"] as const) {
        const q = askQuestion([a, b]);
        expect(q).toMatch(/^Is this [a-z ]+, or [a-z ]+\?$/);
        expect(q.split(/\s+/).length).toBeLessThanOrEqual(10);
        expect(q).not.toMatch(/—|–/);
      }
  });
});

describe("the spoken line", () => {
  it("says it is not sure, then asks", () => {
    expect(askLine("Week 6", ["writing", "problems"])).toBe("I'm not sure what Week 6 needs. Is this writing, or problem work?");
    expect(askLine("Lab 2", ["other", "problems"])).toBe("I'm not sure what Lab 2 needs. Is this problem work, or something else?");
  });
});
