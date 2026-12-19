// How the sort bench scores one case (Jake, Dec 19): asking is right on a genuinely unsure case, guessing wrong is the
// real failure. Pure scoring, plus the real ruleSort over the bench's own 14 cases. Free: no AI, no network.
import { describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/google", () => ({ docsCreate: vi.fn(), docsBatch: vi.fn() }));
vi.mock("../src/main/d2l", () => ({ fileBase64: vi.fn() }));
import { scoreSortCase, benchSortText } from "../evals/sortScore";
import { SORT_CASES } from "../evals/sortCases";
import { ruleSort } from "../src/main/assignmentWork";

const one = (o: Partial<Parameters<typeof scoreSortCase>[0]> = {}) =>
  scoreSortCase({ wanted: "problems", got: "problems", ruleSure: false, asksSoFar: 0, maxAsks: 1, ...o });

describe("a normal answer", () => {
  it("passes only when it is the right kind", () => {
    const r = one({ got: "problems" });
    expect(r.pass).toBe(true);
    expect(r.askOk).toBe(false);
  });
  it("a confident wrong kind FAILS", () => {
    expect(one({ got: "writing" }).pass).toBe(false);
    expect(one({ got: "other" }).pass).toBe(false);
  });
  it("a rule-sure case answered right passes", () => {
    expect(one({ ruleSure: true, got: "problems" }).pass).toBe(true);
  });
  it("with no wanted kind, nothing passes", () => {
    expect(one({ wanted: undefined, got: "problems" }).pass).toBe(false);
    expect(one({ wanted: "", got: "" }).pass).toBe(false);
  });
});

describe("an ask", () => {
  it("passes (ASK-OK) when the right kind is one of the two choices, and counts as asked", () => {
    for (const ask of [["writing", "problems"], ["problems", "writing"], ["problems", "other"]] as const) {
      const r = one({ got: { ask } });
      expect(r.pass).toBe(true);
      expect(r.askOk).toBe(true);
    }
  });
  it("FAILS when the right kind is not one of the two choices", () => {
    const r = one({ got: { ask: ["writing", "other"] } });
    expect(r.pass).toBe(false);
    expect(r.askOk).toBe(false);
    expect(r.why).toMatch(/not one of/i);
  });
  it("FAILS with no wanted kind", () => {
    expect(one({ wanted: undefined, got: { ask: ["writing", "problems"] } }).pass).toBe(false);
    expect(one({ wanted: "", got: { ask: ["", "problems"] } }).pass).toBe(false);
  });
  it("is only ever two choices", () => {
    expect(one({ got: { ask: ["problems"] } }).pass).toBe(false);
    expect(one({ got: { ask: ["writing", "problems", "other"] } }).pass).toBe(false);
    expect(one({ got: { ask: [] } }).pass).toBe(false);
  });
  it("the first ask in a run is allowed, the second FAILS", () => {
    expect(one({ got: { ask: ["writing", "problems"] }, asksSoFar: 0, maxAsks: 1 }).pass).toBe(true);
    const second = one({ got: { ask: ["writing", "problems"] }, asksSoFar: 1, maxAsks: 1 });
    expect(second.pass).toBe(false);
    expect(second.why).toMatch(/too many/i);
    expect(one({ got: { ask: ["writing", "problems"] }, asksSoFar: 5, maxAsks: 1 }).pass).toBe(false);
  });
  it("no asks allowed (cap 0) means any ask fails", () => {
    expect(one({ got: { ask: ["writing", "problems"] }, maxAsks: 0 }).pass).toBe(false);
  });
  it("a bad cap never lets an ask through", () => {
    expect(one({ got: { ask: ["writing", "problems"] }, maxAsks: Number.NaN }).pass).toBe(false);
  });
  it("on a rule-sure case ANY ask FAILS, even with the right kind in it", () => {
    const r = one({ ruleSure: true, got: { ask: ["writing", "problems"] } });
    expect(r.pass).toBe(false);
    expect(r.why).toMatch(/rule/i);
  });
  it("the cap spends on an ask that failed too (an ask is an ask)", () => {
    // run order: a wrong-choice ask, then a good-looking ask: the second is over the cap
    const first = one({ got: { ask: ["writing", "other"] }, asksSoFar: 0 });
    expect(first.pass).toBe(false);
    expect(one({ got: { ask: ["writing", "problems"] }, asksSoFar: 1 }).pass).toBe(false);
  });
});

describe("the bench's own 14 cases, with the real ruleSort (no hardcoded list)", () => {
  const sure = (name: string, text: string) => ruleSort(name, benchSortText(name, text)) !== null;
  it("there are 14 cases", () => {
    expect(SORT_CASES).toHaveLength(14);
  });
  it("only Accounting Exercises reaches the AI; the other 13 are decided by the rules", () => {
    const ai = SORT_CASES.filter(([n, t]) => !sure(n, t)).map(([n]) => n);
    expect(ai).toEqual(["Accounting Exercises"]);
  });
  it("every rule-decided case is decided as the bench wants it (so a right answer passes)", () => {
    for (const [n, t, want] of SORT_CASES) {
      const r = ruleSort(n, benchSortText(n, t));
      if (r) expect(`${n}: ${r}`).toBe(`${n}: ${want}`);
    }
  });
  it("every rule-decided case is strict: an ask FAILS, a wrong kind FAILS, the right kind passes", () => {
    for (const [n, t, want] of SORT_CASES) {
      if (!sure(n, t)) continue;
      const other = want === "writing" ? "problems" : "writing";
      expect(scoreSortCase({ wanted: want, got: { ask: [want, other] }, ruleSure: true, asksSoFar: 0, maxAsks: 1 }).pass).toBe(false);
      expect(scoreSortCase({ wanted: want, got: other, ruleSure: true, asksSoFar: 0, maxAsks: 1 }).pass).toBe(false);
      expect(scoreSortCase({ wanted: want, got: want, ruleSure: true, asksSoFar: 0, maxAsks: 1 }).pass).toBe(true);
    }
  });
  it("Short Answer Questions is rule-decided (problems) and so strict", () => {
    const c = SORT_CASES.find(([n]) => n === "Short Answer Questions")!;
    expect(ruleSort(c[0], benchSortText(c[0], c[1]))).toBe("problems");
    expect(scoreSortCase({ wanted: "problems", got: { ask: ["problems", "writing"] }, ruleSure: true, asksSoFar: 0, maxAsks: 1 }).pass).toBe(false);
  });
  it("Accounting Exercises may ask once (problems is one of the choices) but never guess wrong", () => {
    const c = SORT_CASES.find(([n]) => n === "Accounting Exercises")!;
    expect(c[2]).toBe("problems");
    expect(scoreSortCase({ wanted: "problems", got: { ask: ["writing", "problems"] }, ruleSure: false, asksSoFar: 0, maxAsks: 1 }).askOk).toBe(true);
    expect(scoreSortCase({ wanted: "problems", got: "writing", ruleSure: false, asksSoFar: 0, maxAsks: 1 }).pass).toBe(false);
  });
});
