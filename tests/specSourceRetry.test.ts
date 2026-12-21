// The spec step sometimes returns an empty source_rule even though the brief states a source minimum
// (CI bench "spec: journal from a syllabus" failed 3 times with "0 sources (scholarly false)").
// Pins: statesSourceMinimum (pure), sourceRuleUnread (pure), and buildSpec's one-retry rule.
import { afterEach, describe, expect, it, vi } from "vitest";

type Reply = { ok: true; data: Record<string, unknown> } | { ok: false; text: string } | "throw";
const ai = vi.hoisted(() => ({ queues: {} as Record<string, unknown[]>, calls: [] as { name: string; body: unknown }[] }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async (body: unknown, name: string) => {
    ai.calls.push({ name, body });
    const q = ai.queues[name] ?? [];
    const r = (q.length > 1 ? q.shift() : q[0]) as Reply | undefined; // the last answer repeats
    if (r === "throw") throw new Error("network down");
    return r ?? { ok: false, text: "no answer queued" };
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

import { buildSpec, sourceRuleUnread, statesSourceMinimum } from "../src/main/assignmentSpec";

afterEach(() => {
  ai.queues = {};
  ai.calls = [];
});

// the research lines of the journal brief in evals/run-assignments.ts (JOURNAL)
const JOURNAL = `Assignment: Journaling/Research Assignment (Organizational Behavior and Strategy)
Instructions:
Complete the journaling and research assignment as described in the syllabus.

What the syllabus says about it:
Final submission: Friday, Dec. 4, by 11:59 p.m. 300 points.
Core deliverable: six topic entries, each three full content pages, plus a two-page integrative synthesis and application plan.
Research minimum: at least two qualifying peer-reviewed sources per topic and at least 12 distinct qualifying sources across the journal. The assigned textbooks may be cited but don't count toward the minimum.
AI policy: AI may only be used to find peer-reviewed articles and for grammar help (e.g. Grammarly).`;
const REFLECTION = "Assignment: Reflection 3\nInstructions:\nIn 500 words, reflect on Tuesday's guest lecture: what surprised you and how it will change how you work in teams.";
const WITH_COUNT = "Assignment: Brief\nInstructions:\nWrite a 900-word paper on campus bike lanes using at least 5 scholarly sources.";

describe("statesSourceMinimum: only when the brief itself states a source count", () => {
  it.each([
    ["the journal brief", JOURNAL],
    ["at least three scholarly", "Use at least three scholarly sources."],
    ["minimum in parentheses", "Sources (minimum 5)"],
    ["number before the noun", "5 references required"],
    ["no fewer than, number word", "no fewer than four peer-reviewed articles"],
    ["the policy brief", "Write a 1,500-word policy brief in APA, using at least 5 scholarly sources."],
  ])("true: %s", (_n, text) => expect(statesSourceMinimum(text)).toBe(true));

  it.each([
    ["the short reflection", REFLECTION],
    ["no count, cite in APA", "cite your sources in APA"],
    ["no outside sources", "Use no outside sources."],
    ["the number is pages", "Write at least 12 pages. A works cited list goes at the end."],
    ["empty", ""],
    ["a source or two", "Include a source or two"],
  ])("false: %s", (_n, text) => expect(statesSourceMinimum(text)).toBe(false));
});

describe("sourceRuleUnread: only the all-empty shape", () => {
  const empty = { minTotal: 0, perPart: 0, scholarly: false, notCounted: "" };
  it("the empty shape is unread", () => expect(sourceRuleUnread(empty)).toBe(true));
  it("a minimum, a per-part count, scholarly, or a not-counted note each make it read", () => {
    expect(sourceRuleUnread({ ...empty, minTotal: 12 })).toBe(false);
    expect(sourceRuleUnread({ ...empty, perPart: 2 })).toBe(false);
    expect(sourceRuleUnread({ ...empty, scholarly: true })).toBe(false);
    expect(sourceRuleUnread({ ...empty, notCounted: "the textbook" })).toBe(false);
  });
});

describe("buildSpec retries the first step once when the source rule is empty and the brief states a count", () => {
  const EMPTY_RULE = { min_total: 0, per_part: 0, scholarly: false, not_counted: "" };
  const GOOD_RULE = { min_total: 12, per_part: 2, scholarly: true, not_counted: "the textbooks" };
  const first = (source_rule: unknown, extra: Record<string, unknown> = {}): Reply => ({
    ok: true,
    data: { title: "First title", style: "APA", total_words: 900, part_headings: ["Intro", "Body"], source_rule, ...extra },
  });
  const parts: Reply = { ok: true, data: { parts: [{ heading: "Intro", goal: "g", words: 450, structure: "", sources: 1, experience: false }, { heading: "Body", goal: "g", words: 450, structure: "", sources: 1, experience: false }] } };
  const count = (name: string) => ai.calls.filter((c) => c.name === name).length;
  const setup = (specReplies: Reply[]) => {
    ai.queues = { assignment_spec: specReplies, assignment_parts: [parts] };
  };

  it("1: empty first answer, count stated, retry reads 12 -> uses 12; 2 spec calls, 1 parts call", async () => {
    setup([first(EMPTY_RULE), first(GOOD_RULE)]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.sourceRule.minTotal).toBe(12);
    expect(s?.sourceRule.scholarly).toBe(true);
    expect(count("assignment_spec")).toBe(2);
    expect(count("assignment_parts")).toBe(1);
  });

  it("the retry happens before the parts step", async () => {
    setup([first(EMPTY_RULE), first(GOOD_RULE)]);
    await buildSpec(WITH_COUNT);
    expect(ai.calls.map((c) => c.name)).toEqual(["assignment_spec", "assignment_spec", "assignment_parts"]);
  });

  it("2: a good first answer -> one spec call, no retry", async () => {
    setup([first(GOOD_RULE)]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.sourceRule.minTotal).toBe(12);
    expect(count("assignment_spec")).toBe(1);
  });

  it("3: empty rule but the brief states no count -> no retry, 0 sources", async () => {
    setup([first(EMPTY_RULE), first(GOOD_RULE)]);
    const s = await buildSpec(REFLECTION);
    expect(s?.sourceRule.minTotal).toBe(0);
    expect(count("assignment_spec")).toBe(1);
  });

  it("4: empty twice with a count stated -> exactly 2 spec calls, 0 sources, no crash", async () => {
    setup([first(EMPTY_RULE), first(EMPTY_RULE)]);
    const s = await buildSpec(WITH_COUNT);
    expect(s).not.toBeNull();
    expect(s?.sourceRule.minTotal).toBe(0);
    expect(count("assignment_spec")).toBe(2);
    expect(count("assignment_parts")).toBe(1);
  });

  it("5a: the retry throws -> the first answer is kept, no crash", async () => {
    setup([first(EMPTY_RULE), "throw"]);
    const s = await buildSpec(WITH_COUNT);
    expect(s).not.toBeNull();
    expect(s?.title).toBe("First title");
    expect(s?.sourceRule.minTotal).toBe(0);
    expect(count("assignment_spec")).toBe(2);
    expect(count("assignment_parts")).toBe(1);
  });

  it("5b: the retry is not ok -> the first answer is kept, no crash", async () => {
    setup([first(EMPTY_RULE), { ok: false, text: "overloaded" }]);
    const s = await buildSpec(WITH_COUNT);
    expect(s).not.toBeNull();
    expect(s?.title).toBe("First title");
    expect(s?.parts.length).toBe(2);
    expect(count("assignment_spec")).toBe(2);
  });

  it("6: only the retry's source_rule is used; its title and part headings are ignored", async () => {
    setup([first(EMPTY_RULE), first(GOOD_RULE, { title: "Retry title", part_headings: ["Z1", "Z2", "Z3"], total_words: 5000 })]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.sourceRule.minTotal).toBe(12);
    expect(s?.title).toBe("First title");
    expect(s?.parts.map((p) => p.heading)).toEqual(["Intro", "Body"]);
    const partsBody = JSON.stringify(ai.calls.find((c) => c.name === "assignment_parts")?.body);
    expect(partsBody).toContain("Intro");
    expect(partsBody).not.toContain("Z1");
  });

  it("a retry that is also unread by per_part only still counts if per_part > 0", async () => {
    setup([first(EMPTY_RULE), first({ ...EMPTY_RULE, per_part: 2 })]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.sourceRule.perPart).toBe(2);
    expect(count("assignment_spec")).toBe(2);
  });

  it("7a: source_rule as a JSON string that parses is read -> no retry", async () => {
    setup([first(JSON.stringify(GOOD_RULE)), first({ ...GOOD_RULE, min_total: 99 })]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.sourceRule.minTotal).toBe(12);
    expect(count("assignment_spec")).toBe(1);
  });

  it("7b: source_rule as a string that does not parse into a rule (\"12\") counts as unread -> retry", async () => {
    setup([first("12"), first(GOOD_RULE)]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.sourceRule.minTotal).toBe(12);
    expect(count("assignment_spec")).toBe(2);
  });

  it("a missing source_rule counts as unread -> retry", async () => {
    setup([first(undefined), first(GOOD_RULE)]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.sourceRule.minTotal).toBe(12);
    expect(count("assignment_spec")).toBe(2);
  });
});

describe("statesSourceMinimum gives the same answer every time", () => {
  it("the same brief called 6 times in a row is true every time", () => {
    const brief = "Write a 1200-word essay. Use 6 scholarly sources and APA style.";
    const results = Array.from({ length: 6 }, () => statesSourceMinimum(brief));
    expect(results).toEqual([true, true, true, true, true, true]);
  });

  it("briefs that only match the 'number then source word' shape stay true on repeat calls (call order must not matter)", () => {
    const briefs = [
      "You need 4 sources.",
      "Use 5-7 scholarly sources",
      "Include 3 credible sources",
      "Use 6 scholarly sources and APA style.",
      "Bring 8 references.",
      "Cite 2 articles.",
    ];
    for (const brief of briefs) {
      expect([brief, statesSourceMinimum(brief)]).toEqual([brief, true]);
      expect([brief, statesSourceMinimum(brief)]).toEqual([brief, true]);
    }
  });

  it("interleaving true and false briefs gives true, false, true, false exactly", () => {
    const yes = "Use 6 scholarly sources and APA style.";
    const no = "Cite your sources in APA.";
    const results = [yes, no, yes, no].map((b) => statesSourceMinimum(b));
    expect(results).toEqual([true, false, true, false]);
  });
});
