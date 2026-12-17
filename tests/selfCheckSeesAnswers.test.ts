// The self-check sees the student's answers.
// Rule B: the prompt the self-check reviewer gets holds the student's own answers given to the part it reviews
// (the same text the writer got for that part), and nothing for a part the student gave nothing for.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({
  writer: [] as { system: string; user: string }[],
  reviewer: [] as { system: string; user: string }[],
  plan: null as null | { heading: string }[], // when set, the plan call succeeds with these headings
}));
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
    if (name === "final_parts" && ai.plan) {
      return { ok: true, data: { title: "Journal", parts: ai.plan.map((p) => ({ heading: p.heading, goal: "reflect", searches: [] })) } };
    }
    return { ok: false, text: "no plan from the fake AI" }; // finalParts falls back to the spec's own parts
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/profile", () => ({ profileText: () => "", getProfile: () => null }));

import { cleanSpec } from "../src/main/assignmentSpec";
import { REVIEW_BATCH, writeToSpec } from "../src/main/assignmentWriter";

beforeEach(() => {
  ai.writer = [];
  ai.reviewer = [];
  ai.plan = null;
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
const run = (spec: ReturnType<typeof specOf>, answers: Record<string, string | string[]>, selfCheck: boolean) =>
  writeToSpec("brief", spec, answers, { onProgress: () => {}, selfCheck, citeChecker: null, parallel: 1, makeDoc: async () => ({ url: "doc://x" }) });
/** The reviewer prompts that review part n (1-based). */
const reviewing = (n: number) => ai.reviewer.filter((c) => c.user.includes(`### Part ${n}:`));

const A1 = "ZEBRA-ONE I captained the robotics team";
const A2 = "QUOKKA-TWO I mediated a dorm dispute";
const A3 = "NUMBAT-THREE I ran the food drive";

describe("Rule B: the self-check reviewer sees the student's own answers", () => {
  const headings = ["Reflection", "Application to teamwork"];

  it("the reviewer prompt contains the answer given to a part with an exactly matching label", async () => {
    const s = specOf(headings, [{ id: "q1", part: "Reflection" }, { id: "q2", part: "Application to teamwork" }]);
    await run(s, { q1: A1, q2: A2 }, true);
    expect(ai.reviewer.length).toBeGreaterThan(0);
    expect(reviewing(1).map((c) => c.user).join("\n")).toContain(A1);
    expect(reviewing(2).map((c) => c.user).join("\n")).toContain(A2);
  });

  it("an 'all' answer is in the reviewer prompt", async () => {
    const s = specOf(headings, [{ id: "q1", part: "all" }]);
    await run(s, { q1: A1 }, true);
    expect(ai.reviewer.length).toBeGreaterThan(0);
    expect(ai.reviewer.map((c) => c.user).join("\n")).toContain(A1);
  });

  it("when the plan renames the headings, the reviewer still gets the answer for that part", async () => {
    const spec = ["Topic entry 1 (OB)", "Topic entry 2 (OB)"];
    ai.plan = [{ heading: "Topic entry 1 (OB): Motivation" }, { heading: "Topic entry 2 (OB): Teams" }];
    const s = specOf(spec, [{ id: "q1", part: "Topic entry 1 (OB)" }, { id: "q2", part: "Topic entry 2 (OB)" }]);
    await run(s, { q1: A1, q2: A2 }, true);
    // the plan was accepted: the reviewer sees the renamed heading
    expect(reviewing(2).map((c) => c.user).join("\n")).toContain("Teams");
    expect(reviewing(2).map((c) => c.user).join("\n")).toContain(A2);
  });

  it("an answer given as a list (string[]) appears in the reviewer prompt", async () => {
    const s = specOf(headings, [{ id: "q1", part: "Reflection" }]);
    await run(s, { q1: [A1, A2] }, true);
    const p1 = reviewing(1).map((c) => c.user).join("\n");
    expect(p1).toContain(A1);
    expect(p1).toContain(A2);
  });

  it("the answers given to the first batch's parts are in that batch's prompt", async () => {
    const four = ["One", "Two", "Three", "Four"];
    expect(REVIEW_BATCH).toBeLessThan(four.length); // so there are two batches
    const s = specOf(four, [{ id: "q1", part: "One" }, { id: "q2", part: "Three" }]);
    await run(s, { q1: A1, q2: A3 }, true);
    const first = reviewing(1);
    expect(first.length).toBe(1);
    expect(first[0].user).toContain(A1);
    expect(first[0].user).toContain(A3);
  });
});

describe("guards: a reviewer never gets answer text the part didn't get", () => {
  it("guard: a batch whose parts got no answers has none of the student's answer text in its prompt", async () => {
    const four = ["One", "Two", "Three", "Four"];
    expect(REVIEW_BATCH).toBeLessThan(four.length);
    const s = specOf(four, [{ id: "q1", part: "One" }, { id: "q2", part: "Two" }]);
    await run(s, { q1: A1, q2: A2 }, true);
    const last = reviewing(4);
    expect(last.length).toBe(1);
    expect(last[0].user).not.toContain("### Part 1:"); // it really is the other batch
    expect(last[0].user).not.toContain(A1);
    expect(last[0].user).not.toContain(A2);
  });

  it("guard: with no answers at all the reviewer prompt has none of the marker answers and the run completes", async () => {
    const s = specOf(["Reflection", "Application to teamwork"], [{ id: "q1", part: "Reflection" }]);
    const out = await run(s, {}, true);
    expect(out).toBeTruthy();
    expect(ai.reviewer.length).toBeGreaterThan(0);
    const all = ai.reviewer.map((c) => c.user).join("\n");
    for (const m of ["ZEBRA", "QUOKKA", "NUMBAT"]) expect(all).not.toContain(m);
  });
});
