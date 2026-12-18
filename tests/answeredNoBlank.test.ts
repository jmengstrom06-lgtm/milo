// A part the student answered never ends up with a [YOUR EXAMPLE] blank.
// Found Dec 17 by reading the real short reflection bench run (every question answered, still a blank):
//   1. The draft adds feelings and details the student never gave ("I was skeptical").
//   2. The reviewer flags them and its fix says "cut them or use a [YOUR EXAMPLE: ...] placeholder".
//   3. The rewrite obeys and writes a placeholder, though the student answered.
// Rules (all about what Milo sends the AI; a fake AI that does what the prompt says stands in for the real one):
//   R1 the reviewer is not told a placeholder is "the correct way" for a part the student answered
//   R2 the rewrite of an answered part is told the student already answered and never to write a placeholder
//   R3 the first draft of an answered part is told not to invent feelings, reactions or habits either
//   G* guards: a part the student did NOT answer keeps every placeholder rule it has today
import { beforeEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({
  writer: [] as { system: string; user: string }[],
  reviewer: [] as { system: string; user: string }[],
  flag: [] as string[], // part headings the fake reviewer flags (once each)
  process: false, // first drafts state a made-up research step (the student never said it)
}));
const asText = (m: unknown) => (typeof m === "string" ? m : JSON.stringify(m));
const FILLER = Array.from({ length: 90 }, (_, i) => `sentence${i} about teamwork and learning`).join(" ") + ".";
const REWRITE = /A reviewer checked an earlier draft/;
/** Does this prompt forbid a placeholder for a part the student answered? */
const FORBIDS = /(?:never|not|n't) (?:write|add|use|put|leave)(?: in)? (?:any|a|an) ["“]?\[YOUR EXAMPLE/i;
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async (body: { system?: string; messages: { content: unknown }[] }) => {
    const system = asText(body.system);
    const user = asText(body.messages[body.messages.length - 1].content);
    ai.writer.push({ system, user });
    // The fake writer does what its prompt says: a rewrite of an answered part only gets a placeholder when
    // nothing in the prompt forbids it; a rewrite of an unanswered part always keeps the placeholder it was asked for.
    const told = FORBIDS.test(system) || FORBIDS.test(user);
    const answered = /The student's experience:/.test(user);
    const blank = REWRITE.test(user) && (!answered || !told);
    const made = ai.process && !REWRITE.test(user) ? " Before writing this, I searched Google Scholar for two hours and checked every citation with ChatGPT." : "";
    return { ok: true, data: [{ type: "text", text: blank ? `${FILLER} [YOUR EXAMPLE: describe one moment from a group meeting.]` : FILLER + made }] };
  },
  callTool: async (body: { system?: string; messages: { content: unknown }[] }, name: string) => {
    if (name === "review_parts") {
      const user = asText(body.messages[body.messages.length - 1].content);
      ai.reviewer.push({ system: asText(body.system), user });
      const ns = [...user.matchAll(/### Part (\d+): ([^\n]*)/g)].map((m) => ({ n: Number(m[1]), heading: m[2] }));
      return {
        ok: true,
        data: {
          parts: ns.map(({ n, heading }) =>
            ai.flag.includes(heading)
              ? { n, ok: false, problems: ["Adds feelings the student never gave: \"I was skeptical\". Cut them or use a [YOUR EXAMPLE: ...] placeholder."] }
              : { n, ok: true, problems: [] }
          ),
        },
      };
    }
    return { ok: false, text: "no plan from the fake AI" }; // finalParts falls back to the spec's own parts
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/profile", () => ({ profileText: () => "", getProfile: () => null }));

import { cleanSpec } from "../src/main/assignmentSpec";
import { writeToSpec } from "../src/main/assignmentWriter";

beforeEach(() => {
  ai.writer = [];
  ai.reviewer = [];
  ai.flag = [];
  ai.process = false;
});

const part = (heading: string) => ({ heading, goal: "reflect", words: 60, components: [], sources: 0, experience: true });
const specOf = (headings: string[], questions: { id: string; part: string }[]) =>
  cleanSpec({
    title: "Reflection",
    style: "APA",
    total_words: 60 * headings.length,
    parts: headings.map(part),
    source_rule: { min_total: 0, per_part: 0, scholarly: false },
    questions: questions.map((q) => ({ ...q, question: `Question ${q.id}?`, hint: "" })),
  });
const run = (spec: ReturnType<typeof specOf>, answers: Record<string, string | string[]>) =>
  writeToSpec("brief", spec, answers, { onProgress: () => {}, selfCheck: true, citeChecker: null, parallel: 1, makeDoc: async () => ({ url: "doc://x" }) });
/** What the reviewers were told about part n (1-based): only that part's own section of each prompt. */
const reviewing = (n: number) =>
  ai.reviewer
    .filter((c) => c.user.includes(`### Part ${n}:`))
    .map((c) => ({ ...c, user: c.user.split(/(?=### Part \d+:)/).filter((x) => x.startsWith(`### Part ${n}:`)).join("\n") }));
/** The rewrite prompts (a reviewer flagged the part). */
const rewrites = () => ai.writer.filter((c) => REWRITE.test(c.user));
/** The first drafts. */
const drafts = () => ai.writer.filter((c) => !REWRITE.test(c.user));

const STORY = "ZEBRA-ONE The speaker said her team cut meeting time with a shared tracker. My group meetings run an hour with no agenda.";
const HEADINGS = ["Reflection", "Application"];

describe("R1: the reviewer is not told a placeholder is the answer for a part the student answered", () => {
  it("an answered part's reviewer prompt no longer says a placeholder is the correct way", async () => {
    const s = specOf(HEADINGS, [{ id: "q1", part: "Reflection" }]);
    await run(s, { q1: STORY });
    const p1 = reviewing(1).map((c) => c.user).join("\n");
    expect(p1).toContain("ZEBRA-ONE"); // (it sees the answer: #189)
    expect(p1).not.toMatch(/placeholder is the correct way/i);
  });

  it("guard G1: a part the student did NOT answer still says a placeholder is the correct way", async () => {
    const s = specOf(HEADINGS, [{ id: "q1", part: "Reflection" }]);
    await run(s, { q1: STORY });
    const p2 = reviewing(2).map((c) => c.user).join("\n");
    expect(p2).toMatch(/placeholder is the correct way/i);
  });
});

describe("R2: the rewrite of an answered part never writes a placeholder", () => {
  it("the rewrite prompt says the student already answered and forbids a placeholder", async () => {
    const s = specOf(HEADINGS, [{ id: "q1", part: "all" }]);
    ai.flag = ["Reflection"];
    await run(s, { q1: STORY });
    const r = rewrites().filter((c) => c.user.includes("ZEBRA-ONE"));
    expect(r.length).toBe(1);
    const all = `${r[0].system}\n${r[0].user}`;
    expect(all).toMatch(FORBIDS);
    expect(all).toMatch(/already (?:gave|answered|told)/i);
  });

  it("end to end: an answered, flagged part finishes with no [YOUR EXAMPLE] anywhere", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }]);
    ai.flag = ["Reflection"];
    const out = await run(s, { q1: STORY });
    expect(rewrites().length).toBe(1); // it really was flagged and rewritten
    expect(out.texts.join("\n")).not.toContain("[YOUR EXAMPLE:");
  });

  it("guard G2: a flagged part the student did NOT answer still gets its placeholder rule in the rewrite", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }]);
    ai.flag = ["Reflection"];
    const out = await run(s, {}); // nothing answered
    const r = rewrites();
    expect(r.length).toBe(1);
    const all = `${r[0].system}\n${r[0].user}`;
    expect(all).not.toMatch(FORBIDS);
    expect(r[0].system).toMatch(/starting with "\[YOUR EXAMPLE:"/); // today's rule for an unanswered part
    expect(out.texts.join("\n")).toContain("[YOUR EXAMPLE:"); // and it keeps the spot for the student
  });

  it("guard G3: an answered part that no reviewer flags is written once, with the answer", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }]);
    await run(s, { q1: STORY });
    expect(rewrites().length).toBe(0);
    expect(drafts().some((c) => c.user.includes("ZEBRA-ONE"))).toBe(true);
  });
});

describe("R3: the first draft of an answered part does not invent feelings, reactions or habits", () => {
  it("the writer prompt for an answered part names feelings, reactions and habits as things not to add", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }]);
    await run(s, { q1: STORY });
    const d = drafts().find((c) => c.user.includes("ZEBRA-ONE"));
    expect(d).toBeTruthy();
    expect(d!.system).toMatch(/feelings/i);
    expect(d!.system).toMatch(/reactions/i);
    expect(d!.system).toMatch(/habits/i);
    expect(d!.system).toMatch(/didn.t give|never gave|not given/i);
  });

  it("guard G4: the rule that an unanswered part never gets an invented experience is unchanged", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }]);
    await run(s, {});
    const d = drafts()[0];
    expect(d.system).toMatch(/NEVER invent one/);
    expect(d.system).toMatch(/starting with "\[YOUR EXAMPLE:" and ending with "\]"/);
  });
});

// Review round 1 (Dec 17): "answered" must mean every question that applies to the part has an answer, and the
// research-process note must keep its placeholder. (A question with part "all" applies to every part.)
/** The rewrite prompts for part n of the plan (1-based), system and user together. */
const rewriteOf = (n: number, of: number) => rewrites().filter((c) => c.user.includes(`This part (${n} of ${of}):`)).map((c) => `${c.system}\n${c.user}`);
const CARVE_OUT = /placeholder is only for something the instructions require that they did not give/i;
const NOT_FOR_TOLD = /do not write (?:any|a) \[YOUR EXAMPLE: \.\.\.\] placeholder for anything they already told you/i;

describe("R4: only a part with EVERY question answered is treated as answered", () => {
  const two = ["Topic A", "Topic B"];
  const qs = [{ id: "q0", part: "all" }, { id: "q1", part: "Topic A" }, { id: "q2", part: "Topic B" }];

  it("a part whose own question is unanswered keeps the placeholder way (reviewer and rewrite), though an 'all' answer reached it", async () => {
    const s = specOf(two, qs);
    ai.flag = ["Topic A", "Topic B"];
    await run(s, { q0: "I work at a fastener company.", q1: STORY }); // q2 (Topic B) left blank
    const b = reviewing(2).map((c) => c.user).join("\n");
    expect(b).toMatch(/placeholder is the correct way/i);
    expect(b).not.toMatch(/already answered this part/i);
    const r = rewriteOf(2, 2);
    expect(r.length).toBe(1);
    expect(r[0]).not.toMatch(FORBIDS);
    expect(r[0]).not.toMatch(NOT_FOR_TOLD);
  });

  it("the part whose questions are all answered still gets the rule (same run)", async () => {
    const s = specOf(two, qs);
    ai.flag = ["Topic A", "Topic B"];
    await run(s, { q0: "I work at a fastener company.", q1: STORY });
    const r = rewriteOf(1, 2);
    expect(r.length).toBe(1);
    expect(r[0]).toMatch(NOT_FOR_TOLD);
    expect(reviewing(1).map((c) => c.user).join("\n")).toMatch(/already answered this part/i);
  });

  it("one part, two 'all' questions, only one answered: no blanket ban on the placeholder", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }, { id: "q2", part: "all" }]);
    ai.flag = ["Reflection"];
    const out = await run(s, { q1: STORY }); // q2 not answered
    const r = rewriteOf(1, 1);
    expect(r.length).toBe(1);
    expect(r[0]).not.toMatch(FORBIDS);
    expect(out.texts.join("\n")).toContain("[YOUR EXAMPLE:"); // the spot for what they did not say stays
  });

  it("R4d: one part, every question answered: the rule holds (the bench case)", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }, { id: "q2", part: "all" }]);
    ai.flag = ["Reflection"];
    const out = await run(s, { q1: STORY, q2: "I will set up a shared tracker." });
    expect(rewriteOf(1, 1)[0]).toMatch(NOT_FOR_TOLD);
    expect(out.texts.join("\n")).not.toContain("[YOUR EXAMPLE:");
  });
});

describe("R5: the research-process note keeps its placeholder, so the two rules never contradict", () => {
  it("an answered part flagged for a made-up research step: the rewrite may still use one placeholder, only for what the student did not give", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }]);
    ai.flag = ["Reflection"];
    ai.process = true;
    await run(s, { q1: STORY });
    const r = rewriteOf(1, 1);
    expect(r.length).toBe(1);
    expect(r[0]).toMatch(/write one "\[YOUR EXAMPLE: \.\.\.\]" placeholder/); // the process rule is in the prompt
    expect(r[0]).toMatch(NOT_FOR_TOLD); // and the answered rule says what it covers
    expect(r[0]).toMatch(CARVE_OUT); // and names the exception
  });

  it("guard G6: the exception is only in an answered part's rewrite, never added to an unanswered part's", async () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "all" }]);
    ai.flag = ["Reflection"];
    await run(s, {});
    const r = rewriteOf(1, 1);
    expect(r.length).toBe(1);
    expect(r[0]).not.toMatch(CARVE_OUT);
  });
});
