// Jake's rule for the sorter (Dec 19): ask the AI twice; act only when both agree; otherwise ASK THE STUDENT.
// No third "smart" call, and never a silent default. Real code, the existing callTool mock, no real AI.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/google", () => ({ docsCreate: vi.fn(), docsBatch: vi.fn() }));
vi.mock("../src/main/d2l", () => ({ fileBase64: vi.fn() }));
import { callTool } from "../src/main/brain";
import { aiSort, ruleSort, sortAssignment } from "../src/main/assignmentWork";
import type { OpenedAssignment } from "../src/main/assignmentOpen";

const A = (name: string, text: string) => ({ kind: "assignment", course: { name: "MANA 30653", short: "MANA" }, name, due: null, url: "", pdfs: [], text: `Assignment: ${name}\n\n${text}` }) as unknown as OpenedAssignment;
const tool = vi.mocked(callTool);
const said = (type: string) => ({ ok: true, data: { type, topic: "t", words: 0, style: "none", kind: "paper", sources: false, why: type } });
/** What each AI call says, in order: a type, or null = it didn't answer. Any call past the list is a failure. */
function answers(...xs: (string | null)[]) {
  tool.mockReset();
  tool.mockImplementation((async () => {
    throw new Error("unexpected extra AI call");
  }) as never);
  for (const x of xs) tool.mockImplementationOnce((async () => (x ? said(x) : { ok: false, text: "down" })) as never);
}
const modelsAsked = () => tool.mock.calls.map((c) => (c[0] as { model: string }).model);
const a = A("Week 6", "Do the following for Monday.");

describe("both answers agree: acts, exactly as before", () => {
  beforeEach(() => {
    tool.mockReset(); // (braces: a hook that returns the mock would be run as its cleanup)
  });
  for (const t of ["writing", "problems", "other"] as const) {
    it(`both say ${t}: that is the answer, two fast calls, no ask`, async () => {
      answers(t, t);
      const s = await aiSort(a);
      expect(s.type).toBe(t);
      expect(s.ask).toBeUndefined();
      expect(modelsAsked()).toEqual(["fast", "fast"]);
    });
  }
});

describe("the two answers disagree: ask the student, no third call", () => {
  it("writing vs problems: an ask carrying both, and nothing was asked a third time", async () => {
    answers("writing", "problems");
    const s = await aiSort(a);
    expect(s.ask).toEqual(["writing", "problems"]);
    expect(modelsAsked()).toEqual(["fast", "fast"]);
  });
  it("the order the AI answered in does not matter for which two are offered", async () => {
    answers("problems", "other");
    const s = await aiSort(a);
    expect([...(s.ask ?? [])].sort()).toEqual(["other", "problems"]);
    expect(modelsAsked()).toHaveLength(2);
  });
  it("what used to be 'one flaky other is outvoted by the strong model' is now a question", async () => {
    answers("problems", "other");
    expect((await aiSort(a)).ask).toBeDefined();
    expect(modelsAsked()).not.toContain("smart");
  });
});

describe("one answer is missing: ask with the one we have plus the likeliest other, no third call", () => {
  it("first missing, second says problems: choices are problems and writing", async () => {
    answers(null, "problems");
    const s = await aiSort(a);
    expect([...(s.ask ?? [])].sort()).toEqual(["problems", "writing"]);
    expect(s.ask).toContain("problems");
    expect(modelsAsked()).toEqual(["fast", "fast"]);
  });
  it("second missing, first says writing: choices are writing and problems", async () => {
    answers("writing", null);
    const s = await aiSort(a);
    expect([...(s.ask ?? [])].sort()).toEqual(["problems", "writing"]);
    expect(modelsAsked()).toEqual(["fast", "fast"]);
  });
  it("the one answer is 'other': the student is asked between other and writing", async () => {
    answers("other", null);
    const s = await aiSort(a);
    expect([...(s.ask ?? [])].sort()).toEqual(["other", "writing"]);
  });
});

describe("nobody answers: ask, never a silent default", () => {
  it("both calls fail: writing or problems, and the type is never quietly 'writing'", async () => {
    answers(null, null);
    const s = await aiSort(a);
    expect([...(s.ask ?? [])].sort()).toEqual(["problems", "writing"]);
    expect(modelsAsked()).toEqual(["fast", "fast"]);
  });
  it("both calls throw: still an ask", async () => {
    tool.mockReset();
    tool.mockImplementation((async () => {
      throw new Error("network");
    }) as never);
    const s = await aiSort(a);
    expect(s.ask).toBeDefined();
    expect(s.ask).toHaveLength(2);
  });
});

describe("a made-up type from the AI counts as missing", () => {
  it("'essay' and 'problems': one real answer, so ask with problems in the choices", async () => {
    answers("essay", "problems");
    const s = await aiSort(a);
    expect(s.ask).toContain("problems");
    expect(s.ask).toHaveLength(2);
    expect(modelsAsked()).toHaveLength(2);
  });
  it("a bogus type twice is nobody answering", async () => {
    answers("essay", "poem");
    const s = await aiSort(a);
    expect([...(s.ask ?? [])].sort()).toEqual(["problems", "writing"]);
  });
  it("two identical bogus types do not 'agree'", async () => {
    answers("essay", "essay");
    expect((await aiSort(a)).ask).toBeDefined();
  });
});

describe("sure cases by rule are unchanged: no AI call at all", () => {
  beforeEach(() => answers());
  it("a sure problem set", async () => {
    const s = await sortAssignment(A("Short Answer Questions", "1. What is groupthink? 2. Give an example of social loafing."));
    expect(s.type).toBe("problems");
    expect(s.ask).toBeUndefined();
    expect(tool).not.toHaveBeenCalled();
  });
  it("a sure essay", async () => {
    const s = await sortAssignment(A("Persuasive Essay", ""));
    expect(s.type).toBe("writing");
    expect(s.ask).toBeUndefined();
    expect(tool).not.toHaveBeenCalled();
  });
  it("homework on an outside site", async () => {
    const s = await sortAssignment(A("Homework 9", "Complete it in MyLab Statistics."));
    expect(s.type).toBe("other");
    expect(s.ask).toBeUndefined();
    expect(tool).not.toHaveBeenCalled();
  });
  it("ruleSort itself still answers the same", () => {
    expect(ruleSort("Problem Set 7", "")).toBe("problems");
    expect(ruleSort("Assignment 3", "Upload your work here.")).toBeNull();
  });
});

describe("through sortAssignment: an unsure one reaches the AI and comes back as an ask", () => {
  it("two different answers become an ask, two calls", async () => {
    answers("writing", "other");
    const s = await sortAssignment(A("Assignment 3", "Upload your work here."));
    expect(s.ask).toBeDefined();
    expect(tool).toHaveBeenCalledTimes(2);
  });
  it("two matching answers act as before", async () => {
    answers("writing", "writing");
    const s = await sortAssignment(A("Assignment 3", "Upload your work here."));
    expect(s.type).toBe("writing");
    expect(s.ask).toBeUndefined();
  });
});
