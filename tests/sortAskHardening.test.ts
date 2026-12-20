// A sort that is an ask must never leave a half-made "opened" assignment behind (it carried a placeholder kind, and
// "write" / "solve" would have run on it). Free: the pure rule main.ts uses before it stores the assignment.
import { describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/google", () => ({ docsCreate: vi.fn(), docsBatch: vi.fn() }));
vi.mock("../src/main/d2l", () => ({ fileBase64: vi.fn() }));
import { keepIfSure, sortedFrom, type Sorted } from "../src/main/assignmentWork";

const a = { kind: "assignment", name: "Week 6" } as never;
const slot = { key: "1|Week 6", spec: null };

describe("nothing is kept for write or solve while the student is being asked", () => {
  it("an ask keeps nothing (so write and solve say 'pick the assignment again')", () => {
    const asked: Sorted = { ...sortedFrom(a, { type: "writing", why: "not sure" }), ask: ["writing", "problems"] };
    expect(keepIfSure(asked, slot)).toBeNull();
  });
  it("a sure sort is kept exactly as it was", () => {
    const sure = sortedFrom(a, { type: "problems", why: "rules" });
    expect(keepIfSure(sure, slot)).toBe(slot);
  });
  it("what the student taps is a sure sort, so it is kept", () => {
    const tapped = sortedFrom(a, { type: "writing", topic: "Week 6", why: "you picked it" });
    expect(tapped.ask).toBeUndefined();
    expect(keepIfSure(tapped, slot)).toBe(slot);
  });
});
