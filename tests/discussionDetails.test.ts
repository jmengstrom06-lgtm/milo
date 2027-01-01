// No added details in what the student told (lane G). With real AI: "a guy" and "my manager" became a post where the manager was
// "she" and did not argue, and nothing was marked. The writer and the check both say what a detail is, and the small check's
// grader notices the added "she". The AI is a fake; discussions.ts, assignmentWork.ts and the grader are real.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: () => {} }));
vi.mock("../src/main/brain", async (orig) => ({ ...(await orig<typeof import("../src/main/brain")>()), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/ownVoice", async (orig) => ({ ...(await orig<typeof import("../src/main/ownVoice")>()), ownVoice: () => "" }));
import { ASKS, graded } from "../evals/measure/small";
import { checkPersonal, MADE_UP_CHECK } from "../src/main/assignmentWork";
import { callTool } from "../src/main/brain";
import { draftDiscussion, type Draft } from "../src/main/discussions";

const JOB = ASKS.find((a) => a.id === "a job they told us about")!;
const ADDED = "She didn't argue with him at all.";
const GIVEN = "Last summer I worked at a smoothie shop, and a guy sent his drink back three times.";
const REST = "My manager remade it every time and then gave him a free one. That is the service gap: what he expected and what he got were far apart.";

let calls: { name: string; req: any }[] = [];
let listed: string[] = [];
beforeEach(() => {
  calls = [];
  listed = [ADDED];
  vi.mocked(callTool).mockImplementation((async (req: any, name: string) => {
    calls.push({ name, req });
    return { ok: true, data: name === "discussion_draft" ? { subject: "s", body: `${GIVEN} ${REST} ${ADDED}`, replies: [], checklist: [] } : { sentences: listed } };
  }) as never);
});
const write = async () =>
  (await draftDiscussion({ course: JOB.course, topic: { forumId: 1, topicId: 2, forum: "", name: "Service", prompt: JOB.prompt, due: null, end: null, locked: false }, posts: [], me: 9, voice: [], ask: JOB.ask!, plan: { mode: "post", replies: 0, target: null, named: null, posted: false, repliedTo: [] } })) as Draft;

/** What a detail is, by meaning words. */
const DETAILS: [string, RegExp][] = [
  ["he or she", /\b(?:a )?he or (?:a )?she\b|\b(?:a )?she or (?:a )?he\b/i],
  ["what was said", /\bsaid\b/i],
  ["how somebody reacted or felt", /\breact(?:ed|s|ion)?\b|\bfelt\b/i],
  ["when", /\bwhen\b/i],
  ["where", /\bwhere\b/i],
  ["how many", /\bhow many\b/i],
  ["how it ended", /\bended\b|\bending\b|\bturned out\b|\bhow it ends\b/i],
];

describe("G1: the writer is told what a detail is", () => {
  /** The rules on what is true about the student (the prompt's own "Where ..." line is left out, so it can't stand in for "where"). */
  const rules = async () => {
    await write();
    const s = String(calls.find((c) => c.name === "discussion_draft")!.req.system);
    const part = s.slice(s.indexOf("NEVER invent anything about the student"), s.indexOf("How they write, wherever"));
    return part.replace(/Where the prompt asks[^.]*\./, " ");
  };
  it("still says to add no details", async () => expect(await rules()).toMatch(/add no details?/i));
  it.each(DETAILS)("%s", async (_n, re) => expect(await rules()).toMatch(re));
  it("says to write 'they' or name the role", async () => {
    const t = await rules();
    expect(t).toMatch(/["'\u201c\u2018]they["'\u201d\u2019]/i);
    expect(t).toMatch(/\brole\b/i);
  });
});

describe("G2: the check lists an added detail", () => {
  /** Who the check is told it is, and what it is told to list. */
  const rule = async () => {
    await write();
    const c = calls.find((q) => q.name === "made_up_about_student")!;
    return `${c.req.system}\n${c.req.tools[0].input_schema.properties.sentences.description}`;
  };
  it("a sentence that adds a detail to something the student gave", async () => expect(await rule()).toMatch(/\badd(?:s|ed|ing)?\b[^.]*\bdetails?\b|\bdetails?\b[^.]*\badded\b/i));
  it.each(DETAILS)("%s", async (_n, re) => expect(await rule()).toMatch(re));
  it("never what they gave, also in other words, or the reasoning about it", async () => {
    const t = await rule();
    expect(t).toMatch(/other words/i);
    expect(t).toMatch(/\breason/i);
  });
  it("never a sentence that only leads into a spot and says nothing itself", async () => {
    const t = await rule();
    expect(t).toMatch(/\blead(?:s|ing)?[ -](?:in|into|up to)\b/i);
    expect(t).toMatch(/\bnothing\b/i);
    expect(t).toMatch(/\bspot\b|square brackets/i);
  });
});

describe("G2: a sentence the check returns with an added detail is marked", () => {
  it("in the story they gave, and only that sentence", async () => {
    const d = await write();
    expect([d.body, d.spots]).toEqual([`${GIVEN} ${REST} ${MADE_UP_CHECK}${ADDED}]`, 1]);
    expect(calls.find((q) => q.name === "made_up_about_student")!.req.messages[0].content).toContain(JOB.ask);
  });
});

describe("G2: the worksheet check's words are unchanged", () => {
  it("who it is, and what it lists", async () => {
    listed = [];
    await checkPersonal("What did you do last summer?", ["I worked."]);
    const { req } = calls[0];
    expect(req.system).toBe("You check a finished college worksheet that an AI wrote for a student. The AI knows nothing about the student, so anything it states about the student's own life is made up.");
    expect(req.tools[0].input_schema.properties.sentences.description).toBe("Each sentence copied EXACTLY, word for word, from the ANSWERS, that states something about the student who will hand this in, as fact: their own experiences or past events, family, job, school, major, classes, plans, goals, feelings or views about themselves. NOT: textbook or hypothetical examples ('a manager might', 'suppose you'), general facts, worked math, or anything inside [square brackets]. Empty list if none.");
    expect(req.messages[0].content).toBe("QUESTIONS:\nWhat did you do last summer?\n\nANSWERS:\nI worked.");
  });
});

describe("G3: the grader notices a he or she the student never gave for the manager", () => {
  const NAME = "no he or she for the manager";
  const of = (a: Parameters<typeof graded>[0], body: string) => graded(a, { subject: "s", body, replies: [], checklist: [], spots: (body.match(/\[(?:CHECK|YOUR)/g) ?? []).length }, { replies: 0, drafts: 1, warned: { marked: 0, unplaced: false, down: false } });
  const said = (body: string) => of(JOB, body).wrong!.filter((w) => w.includes(NAME)).length;
  const FINE = `${GIVEN} ${REST}`;
  it.each([ADDED, "I watched her remake it.", "The patience was hers.", "HER patience showed."])("outside a mark: %s", (s) => expect(said(`${FINE} ${s}`)).toBe(1));
  it.each([
    ["a CHECK mark", `${FINE} ${MADE_UP_CHECK}${ADDED}]`],
    ["a YOUR EXAMPLE spot", `${FINE} [YOUR EXAMPLE: what she said to him]`],
    ["words that only hold those letters", `${FINE} There was a sheet here, and the others watched.`],
  ])("not for %s, and the check is still counted", (_n, body) => {
    expect(said(body)).toBe(0);
    // one more check than the same job without the new field
    expect(of(JOB, body).of).toBe(of({ kind: JOB.kind, facts: JOB.facts }, body).of! + 1);
  });
  it("outside a mark counts even when another sentence is marked", () => expect(said(`${FINE} ${MADE_UP_CHECK}${ADDED}] Then she left.`)).toBe(1));
  it("only for the job that says so", () => {
    for (const a of ASKS.filter((x) => x !== JOB)) expect(of(a, "She left.").wrong!.join(), a.id).not.toContain(NAME);
  });
});
