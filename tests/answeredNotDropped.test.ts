// An answered question is never dropped, and the self-check sees the student's answers.
// Rule A: an answered question whose part label matches no part reaches every part, like an "all" answer.
// Rule B: the self-check reviewer's prompt holds the student's own answers given to the part it reviews.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { system: string; user: string };
const ai = vi.hoisted(() => ({ writer: [] as { system: string; user: string }[], reviewer: [] as { system: string; user: string }[] }));
const asText = (m: unknown) => (typeof m === "string" ? m : JSON.stringify(m));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async (body: { system?: string; messages: { content: unknown }[] }) => {
    ai.writer.push({ system: asText(body.system), user: asText(body.messages[body.messages.length - 1].content) });
    const text = Array.from({ length: 80 }, (_, i) => `sentence${i} about teamwork and learning`).join(" ") + ".";
    return { ok: true, data: [{ type: "text", text }] };
  },
  callTool: async (body: { system?: string; messages: { content: unknown }[] }, name: string) => {
    if (name === "review_parts") {
      const user = asText(body.messages[body.messages.length - 1].content);
      ai.reviewer.push({ system: asText(body.system), user });
      const ns = [...user.matchAll(/### Part (\d+):/g)].map((m) => Number(m[1]));
      return { ok: true, data: { parts: ns.map((n) => ({ n, ok: true, problems: [] })) } };
    }
    return { ok: false, text: "no plan from the fake AI" }; // finalParts falls back to the spec's own parts
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/profile", () => ({ profileText: () => "", getProfile: () => null }));

import { cleanSpec } from "../src/main/assignmentSpec";
import { experienceFor, writeToSpec } from "../src/main/assignmentWriter";

beforeEach(() => {
  ai.writer = [];
  ai.reviewer = [];
});

const part = (heading: string) => ({ heading, goal: "reflect", words: 60, components: [], sources: 0, experience: true });
const specOf = (headings: string[], questions: { id: string; part: string }[]) =>
  cleanSpec({
    title: "Journal",
    style: "APA",
    total_words: 60 * headings.length,
    parts: headings.map(part),
    source_rule: { min_total: 0, per_part: 0, scholarly: false },
    questions: questions.map((q) => ({ ...q, question: `Question ${q.id}?`, hint: "" })),
  });
const run = (spec: ReturnType<typeof specOf>, answers: Record<string, string>, selfCheck: boolean) =>
  writeToSpec("brief", spec, answers, { onProgress: () => {}, selfCheck, citeChecker: null, parallel: 1, makeDoc: async () => ({ url: "doc://x" }) });
const writerFor = (n: number, total: number) => ai.writer.filter((c) => c.user.includes(`This part (${n} of ${total})`));

const A1 = "ZEBRA-ONE I captained the robotics team";
const A2 = "QUOKKA-TWO I mediated a dorm dispute";

describe("Rule A: experienceFor never drops an answered question", () => {
  const headings = ["Reflection", "Application to teamwork"];
  const unmatched = ["Applying it to teams", "Teams", "both parts", "whole paper"];
  it.each(unmatched)("label %j matches no part: its answer reaches every part", (label) => {
    const s = specOf(headings, [{ id: "q1", part: "Reflection" }, { id: "q2", part: label }]);
    const a = { q1: A1, q2: A2 };
    expect(experienceFor(s, a, headings[0], 0)).toContain(A2);
    expect(experienceFor(s, a, headings[1], 1)).toContain(A2);
  });
  it("guard: exact label, 'all', part-number label behave as before", () => {
    const s = specOf(headings, [{ id: "q1", part: "Reflection" }, { id: "q2", part: "all" }, { id: "q3", part: "Part 2" }]);
    const a = { q1: A1, q2: A2, q3: "NUMBAT-THREE" };
    expect(experienceFor(s, a, headings[0], 0)).toBe(`${A1}\n\n${A2}`);
    expect(experienceFor(s, a, headings[1], 1)).toBe(`${A2}\n\nNUMBAT-THREE`);
  });
  it("guard: a label that matches one part stays with that part only", () => {
    const s = specOf(headings, [{ id: "q1", part: "Reflection" }]);
    expect(experienceFor(s, { q1: A1 }, headings[1], 1)).toBe("");
  });
  it("guard: an unanswered question gives nothing, even with an unmatched label", () => {
    const s = specOf(headings, [{ id: "q1", part: "whole paper" }]);
    expect(experienceFor(s, { q1: "   " }, headings[0], 0)).toBe("");
    expect(experienceFor(s, {}, headings[1], 1)).toBe("");
  });
});

describe("Rule A end to end: the writer of every part gets the answered question", () => {
  const headings = ["Reflection", "Application to teamwork"];
  it.each(["Applying it to teams", "Teams", "both parts", "whole paper"])("label %j: part 2's writer gets q2's answer and isn't told the student gave nothing", async (label) => {
    const s = specOf(headings, [{ id: "q1", part: "Reflection" }, { id: "q2", part: label }]);
    await run(s, { q1: A1, q2: A2 }, false);
    const w2 = writerFor(2, 2);
    expect(w2.length).toBeGreaterThan(0);
    for (const c of w2) {
      expect(c.user).toContain(A2);
      expect(c.system).not.toMatch(/haven't given it/);
    }
  });
  it("guard: part 1 still gets its own answer; a part with no answers is still told so and gets nothing", async () => {
    const s = specOf(headings, [{ id: "q1", part: "Reflection" }, { id: "q2", part: "Reflection" }]);
    await run(s, { q1: A1, q2: "" }, false);
    expect(writerFor(1, 2)[0].user).toContain(A1);
    const w2 = writerFor(2, 2)[0];
    expect(w2.user).not.toContain(A1);
    expect(w2.system).toMatch(/haven't given it/);
  });
});

describe("Rule B: the self-check reviewer sees the student's own answers", () => {
  const headings = ["Reflection", "Application to teamwork"];
  it("the reviewer prompt contains the answers given to the parts it reviews", async () => {
    const s = specOf(headings, [{ id: "q1", part: "Reflection" }, { id: "q2", part: "Application to teamwork" }]);
    await run(s, { q1: A1, q2: A2 }, true);
    const all = ai.reviewer.map((c) => c.user).join("\n");
    expect(ai.reviewer.length).toBeGreaterThan(0);
    expect(all).toContain(A1);
    expect(all).toContain(A2);
  });
  it("an 'all' answer is in the reviewer prompt too", async () => {
    const s = specOf(headings, [{ id: "q1", part: "all" }]);
    await run(s, { q1: A1 }, true);
    expect(ai.reviewer.map((c) => c.user).join("\n")).toContain(A1);
  });
  it("guard: a part the student gave nothing for has no answer text in its reviewer prompt", async () => {
    // 4 parts review in two batches (3 + 1): part 4 is alone in the second batch and has no answers
    const four = ["One", "Two", "Three", "Four"];
    const s = specOf(four, [{ id: "q1", part: "One" }]);
    await run(s, { q1: A1 }, true);
    const lastBatch = ai.reviewer.filter((c) => c.user.includes("### Part 4:"));
    expect(lastBatch.length).toBe(1);
    expect(lastBatch[0].user).not.toContain(A1);
    const firstBatch = ai.reviewer.filter((c) => c.user.includes("### Part 1:"));
    expect(firstBatch[0].user).toContain(A1);
  });
});
