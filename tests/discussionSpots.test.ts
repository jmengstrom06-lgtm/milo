// A spot stays a spot when the check lists the sentence around it (M1), and Milo's own warning words can't go up with a
// post when the student cut their beginning (M2). The AI is a fake.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/ownVoice", () => ({ ownVoice: () => "" }));
vi.mock("../src/main/google", () => ({ docsCreate: vi.fn(), docsBatch: vi.fn() }));
vi.mock("../src/main/d2l", () => ({ fileBase64: vi.fn() }));
import { MADE_UP_CHECK, markMadeUp, solveText, spotCount } from "../src/main/assignmentWork";
import { callClaude, callTool } from "../src/main/brain";
import { draftDiscussion, openSpots, type Draft } from "../src/main/discussions";
import { UNCHECKED, UNPLACED } from "../src/main/paperFormat";

const SPOT = "[YOUR EXAMPLE: a time you spoke up. Say who was there.]";
const STORY = "Last Friday the whole soccer team picked pizza.";
const GRANDMA = "My grandma Rosa raised bees in Ohio, like";
const AFTER_SPOT = "and that is why I quit my job at the campus bakery the very next week.";
const mark = (s: string) => `${MADE_UP_CHECK}${s}]`;

// sentences whose words outside the spot only lead into it (or say nothing by themselves)
const LEAD_INS: [string, string][] = [
  ["the sentence that showed it", `The moment that changed how I speak was ${SPOT}.`],
  ["a short lead-in", `For me it was ${SPOT}.`],
  ["a short lead-in with a colon", `Here is a moment that shows it: ${SPOT}`],
  ["a short tail", `${SPOT} shows this well.`],
  ["the spot alone", SPOT],
  ["an ADD spot", "The reading I mean is [ADD: the title your professor named]."],
  ["a lower-case spot", "For me it was [your example: a time you went along]."],
  ["two spots", "I felt it at [YOUR EXAMPLE: where] with [YOUR EXAMPLE: who]."],
];

describe("M1: markMadeUp keeps a spot a spot", () => {
  it.each(LEAD_INS)("%s: nothing is marked, and it is not reported as missed", (_n, s) => {
    const body = `Conformity is common.\n${s}\nAsch showed it.`;
    expect(markMadeUp(body, [s])).toEqual({ body, marked: 0, missed: [] });
  });
  it("a fact before the spot is marked up to the spot", () => {
    const m = markMadeUp(`${GRANDMA} ${SPOT}.`, [`${GRANDMA} ${SPOT}.`]);
    expect(m.missed).toEqual([]);
    expect(m.marked).toBe(1);
    expect(m.body.startsWith(`${MADE_UP_CHECK}My grandma Rosa raised bees in Ohio`)).toBe(true);
    expect(m.body).toMatch(/Ohio, like\] ?\[YOUR EXAMPLE:/);
    expect(m.body).toContain(SPOT);
    expect(spotCount(m.body)).toBe(2);
    expect(openSpots({ body: m.body, replies: [] })).toBe(2);
  });
  it("a fact after the spot is marked, and only that part", () => {
    const s = `${SPOT} ${AFTER_SPOT}`, m = markMadeUp(s, [s]);
    expect(m.missed).toEqual([]);
    expect(m.marked).toBe(1);
    expect(m.body.startsWith(`${SPOT} ${MADE_UP_CHECK}and that is why I quit`)).toBe(true);
    expect(m.body).toContain("the very next week");
    expect(spotCount(m.body)).toBe(2);
  });
  it("another sentence listed beside a lead-in is still marked", () => {
    const lead = `The moment that changed how I speak was ${SPOT}.`;
    expect(markMadeUp(`${lead} ${STORY}`, [lead, STORY])).toEqual({ body: `${lead} ${mark(STORY)}`, marked: 1, missed: [] });
  });
});

describe("M1: stays as today", () => {
  it("a sentence with no spot is marked whole, short ones too", () => {
    expect(markMadeUp(`I am 20. ${STORY}`, ["I am 20.", STORY])).toEqual({ body: `${mark("I am 20.")} ${mark(STORY)}`, marked: 2, missed: [] });
  });
  it("brackets that are no spot are turned round inside the mark", () => {
    const s = "Last year I led [company name] through a merger.";
    expect(markMadeUp(s, [s])).toEqual({ body: mark("Last year I led (company name) through a merger."), marked: 1, missed: [] });
  });
  it("a spot in the next sentence is left alone", () => {
    expect(markMadeUp(`${STORY} ${SPOT}`, [STORY]).body).toBe(`${mark(STORY)} ${SPOT}`);
  });
  it("words already inside a spot are not marked and not missed", () => {
    expect(markMadeUp(SPOT, ["a time you spoke up."])).toEqual({ body: SPOT, marked: 0, missed: [] });
  });
  it("a sentence that is nowhere is still missed", () => {
    expect(markMadeUp(SPOT, ["My dad owns a bakery in Plano."]).missed).toEqual(["My dad owns a bakery in Plano."]);
  });
});

const OPENING = "Conformity is changing what you do to match a group, even when nobody asks you to. It shows up in small choices more than in big ones, and that is why it is easy to miss until later.";
const REPLY = "I like your point about belonging, Sarah. Do you think one person disagreeing first would change it?";
const LEAD = `The moment that changed how I speak was ${SPOT}.`;
const wrote = { body: "", reply: "", listed: [] as string[] };
beforeEach(() => {
  vi.mocked(callTool).mockImplementation((async (_q: unknown, name: string) => ({
    ok: true,
    data: name === "discussion_draft" ? { subject: "s", body: wrote.body, replies: [{ post: 0, body: wrote.reply }], checklist: [] } : { sentences: wrote.listed },
  })) as never);
});
async function draft(body: string, reply: string, listed: string[]): Promise<Draft> {
  Object.assign(wrote, { body, reply, listed });
  const r = await draftDiscussion({
    course: "Psych",
    topic: { forumId: 1, topicId: 2, forum: "", name: "Week 6", prompt: "Describe a time you saw conformity in your own life. Reply to one classmate.", due: null, end: null, locked: false },
    posts: [{ id: 11, parentId: null, userId: 5, who: "Sarah Lee", subject: "s", at: "", text: "I think conformity mostly comes from wanting to belong, and the Asch line study shows how far people will go." }],
    me: 9,
    voice: [],
    ask: "do my discussion post",
  });
  expect("error" in r, JSON.stringify(r)).toBe(false);
  return r as Draft;
}

describe("M1: the post and the replies", () => {
  it("a lead-in in the post: the post is as written, one spot", async () => {
    const r = await draft(`${OPENING} ${LEAD}`, REPLY, [LEAD]);
    expect([r.body, r.replies[0].body, r.spots]).toEqual([`${OPENING} ${LEAD}`, REPLY, 1]);
  });
  it("a lead-in in a reply: the reply is as written, one spot", async () => {
    const r = await draft(OPENING, `${REPLY} ${LEAD}`, [LEAD]);
    expect([r.body, r.replies[0].body, r.spots]).toEqual([OPENING, `${REPLY} ${LEAD}`, 1]);
  });
  it.each(["post", "reply"])("a fact before the spot in the %s is marked, the spot stays", async (where) => {
    const s = `${GRANDMA} ${SPOT}.`;
    const r = await draft(where === "post" ? `${OPENING} ${s}` : OPENING, where === "post" ? REPLY : `${REPLY} ${s}`, [s]);
    const t = where === "post" ? r.body : r.replies[0].body;
    expect(t).toContain(`${MADE_UP_CHECK}My grandma Rosa`);
    expect(t).toContain(SPOT);
    expect(t).not.toContain("(YOUR EXAMPLE");
    expect(r.spots).toBe(2);
  });
});

describe("M1: the homework", () => {
  const homework = async (answer: string, listed: string[]) => {
    vi.mocked(callClaude).mockResolvedValue({ ok: true, data: [{ type: "text", text: answer }] } as never);
    wrote.listed = listed;
    const r = await solveText({ text: "1. What is conformity? 2. Describe a time you spoke up." });
    if (!r.ok) throw new Error(r.text);
    return r;
  };
  const ONE = "1. Conformity is matching a group.";
  it("a lead-in: the answers are as written, one spot", async () => {
    const answer = `${ONE}\n2. ${LEAD}`;
    expect(await homework(answer, [LEAD])).toEqual({ ok: true, body: answer, spots: 1 });
  });
  it("a fact before the spot is marked, the spot stays", async () => {
    const r = await homework(`${ONE}\n2. ${GRANDMA} ${SPOT}.`, [`${GRANDMA} ${SPOT}.`]);
    expect(r.body).toContain(`2. ${MADE_UP_CHECK}My grandma Rosa`);
    expect(r.body).toContain(SPOT);
    expect(r.spots).toBe(2);
  });
});

const curly = (t: string) => t.replace(/'/g, "\u2019");
const KEEP = "Keep it only if it's true, or replace it with your own:";
// what is left when the beginning of a mark or of a whole-draft line is cut off
const LEFT: [string, string][] = [
  ["the sentence mark", `${KEEP} ${STORY}]`],
  ["the sentence mark, no bracket", `${KEEP} ${STORY}`],
  ["the sentence mark, nothing after", KEEP],
  ["the couldn't-check line", "Anything here about you (your life, experiences, plans) is not from you: keep it only if it's true.]"],
  ["the may-have-written line", `that isn't from you (one sentence, starting "${STORY}"). Keep it only if it's true.]`],
];
const TYPED: [string, (t: string) => string][] = [
  ["as written", (t) => t],
  ["curly", curly],
  ["double spaces", (t) => t.replace(/ /g, "  ")],
  ["non-breaking spaces", (t) => t.replace(/ /g, "\u00a0")],
  ["one double space", (t) => t.replace(/only if/i, "only  if")],
  ["a line break inside", (t) => t.replace(/only if/i, "only\nif")],
  ["capitals", (t) => t.toUpperCase()],
  ["small letters", (t) => t.toLowerCase()],
];
const spots = (body: string, ...replies: string[]) => openSpots({ body, replies: replies.map((r) => ({ body: r })) });

describe("M2: Milo's warning words with their beginning cut are an open spot", () => {
  it.each(LEFT.flatMap(([n, t]) => TYPED.map(([how, f]) => [`${n}, ${how}`, f(t)])))("%s", (_n, t) => {
    expect(spots(t)).toBe(1);
    expect(spots(`Conformity is common. ${t}`)).toBe(1);
    expect(spots("Fine.", t)).toBe(1);
  });
});

describe("M2: stays as today", () => {
  const line = (l: string) => `[CHECK: ${l}. Anything here about you (your life, experiences, plans) is not from you: keep it only if it's true.]`;
  const unplaced = `[CHECK: ${UNPLACED} that isn't from you (one sentence, starting "${STORY}"). Keep it only if it's true.]`;
  it.each([mark(STORY), line(UNCHECKED), unplaced].flatMap((t) => [t, t.slice(1, -1), curly(t.slice(1, -1))]))("a whole mark is still one spot, not two: %s", (t) => {
    expect(spots(t)).toBe(1);
  });
  it.each([
    "Keep it only if it's true.",
    "My rule for gossip is to keep it only if it's true.",
    "I would keep it only if it's true, or throw it out.",
    "Take the template and replace it with your own: that was the advice.",
    "Asch said you can keep it or replace it with your own.",
    "Anything here about you matters to me, Sarah.",
    "That idea is not from you, it is from Asch.",
    "If it's true, keep it.",
  ])("ordinary student text never counts: %s", (t) => expect([spots(t), spots("Fine.", t)]).toEqual([0, 0]));
});

// words before a spot that state something about the student's life: marked, and the mark stops where the spot starts
const STATED: [string, string][] = [
  ["something they did", "I kept bees in the yard at"],
  ["a job", "I worked nights at"],
  ["did it once", "I once sold honey at"],
  ["did it, inside a longer lead-in", "The summer I kept bees behind the old house was"],
  ["a lead-in of 9 words", "The thing that showed it to me most was"],
  ["family", "My dad was fired, like"],
  ["family, with an apostrophe", "My brother's name is"],
];
const ONLY_LEADS: string[] = ["The moment that changed how I speak was", "I felt it at", "The moment I noticed it was", "The place I saw it most was"];

describe("markMadeUp: how far the words before a spot may go", () => {
  it.each(STATED)("%s: marked up to the spot", (_n, before) => {
    const s = `${before} ${SPOT}.`;
    expect(markMadeUp(s, [s])).toEqual({ body: `${mark(before)} ${SPOT}.`, marked: 1, missed: [] });
  });
  it.each(ONLY_LEADS)("only a lead-in, not marked: %s", (before) => {
    const s = `${before} ${SPOT}.`;
    expect(markMadeUp(s, [s])).toEqual({ body: s, marked: 0, missed: [] });
  });
});

// A topic and a new post that say nothing about the student, so only the last draft's mark can call the check.
const PLAIN = "Conformity is a change in behaviour to match a group, even when nobody asks for it. It shows up in small choices more than in big ones.";
describe("a change after a cut warning line", () => {
  const change = async (lastBody: string) => {
    Object.assign(wrote, { body: PLAIN, reply: "", listed: [] });
    vi.mocked(callTool).mockClear();
    const r = await draftDiscussion({
      course: "Psych",
      topic: { forumId: 1, topicId: 2, forum: "", name: "Week 6", prompt: "Define conformity.", due: null, end: null, locked: false },
      posts: [],
      me: 9,
      voice: [],
      ask: "",
      change: "make it shorter",
      previous: { subject: "s", body: lastBody, replies: [], checklist: [], spots: 1 },
    });
    expect("error" in r, JSON.stringify(r)).toBe(false);
    return vi.mocked(callTool).mock.calls.filter((c) => c[1] === "made_up_about_student").map((c) => String((c[0] as { messages: { content: unknown }[] }).messages[0].content));
  };
  it("with no warning words in the last draft, no check is needed", async () => {
    expect(await change(PLAIN)).toEqual([]);
  });
  it.each(LEFT)("%s: checked again, and the cut line is not the student's words", async (_n, cut) => {
    const checks = await change(`${PLAIN}\n\n${cut}`);
    expect(checks.length).toBe(1);
    const gave = checks[0].split("POST AND REPLIES")[0];
    expect(gave).toContain("make it shorter");
    expect(gave).not.toMatch(/keep it only if|replace it with your own|from you|soccer team/i);
  });
});
