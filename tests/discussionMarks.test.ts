// Milo's own warning words never go up with a post, brackets or not (D1), and a last draft that held one of his CHECK marks
// is checked again however quiet the change made it (D2). The AI is a fake.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/ownVoice", () => ({ ownVoice: () => "" }));
vi.mock("../src/main/google", () => ({ docsCreate: vi.fn(), docsBatch: vi.fn() }));
vi.mock("../src/main/d2l", () => ({ fileBase64: vi.fn() }));
import { MADE_UP_CHECK, spotCount } from "../src/main/assignmentWork";
import { callTool } from "../src/main/brain";
import { draftDiscussion, openSpots, type Draft } from "../src/main/discussions";
import { notCleared, UNCHECKED, UNPLACED, wordsWritten } from "../src/main/paperFormat";

const STORY = "Last Friday the whole soccer team picked pizza.";
const curly = (t: string) => t.replace(/'/g, "\u2019");
const WARNING = MADE_UP_CHECK.slice("[CHECK: ".length); // "Milo can't know this about you. ... with your own: "
/** The sentence mark as Milo writes it, and as it looks after the student took brackets (or "CHECK:") off. */
const sentenceMarks = (s: string): [string, string][] =>
  [
    ["as written", `${MADE_UP_CHECK}${s}]`],
    ["closing bracket gone", `${MADE_UP_CHECK}${s}`],
    ["opening bracket gone", `CHECK: ${WARNING}${s}]`],
    ["both brackets gone", `CHECK: ${WARNING}${s}`],
    ["CHECK: gone, both brackets there", `[${WARNING}${s}]`],
    ["CHECK: and opening bracket gone", `${WARNING}${s}]`],
    ["CHECK: and closing bracket gone", `[${WARNING}${s}`],
    ["CHECK: and both brackets gone", `${WARNING}${s}`],
  ].flatMap(([n, t]) => [[n, t], [`${n}, curly`, curly(t)]] as [string, string][]);
const post = (body: string, ...replies: string[]) => openSpots({ body, replies: replies.map((r) => ({ body: r })) });

describe("D1: the sentence mark is one open spot", () => {
  it.each(sentenceMarks(STORY))("%s", (_n, mark) => {
    expect(post(mark)).toBe(1);
    expect(post(`Conformity is common. ${mark}`)).toBe(1);
    expect(post("Fine.", "Good point.", mark)).toBe(1);
    // with another spot in a later paragraph. (An open bracket runs on to the next "]", as it always has.)
    expect(post(`${mark}\n\n[YOUR EXAMPLE: a time]`)).toBe(mark.startsWith("[") && !mark.endsWith("]") ? 1 : 2);
    expect(post(mark, "[YOUR EXAMPLE: a time]")).toBe(2);
  });
  it("two bare marks are two spots, on two lines or one", () => {
    const a = `CHECK: ${WARNING}${STORY}`, b = `${WARNING}My sister coaches.`;
    expect(post(`${a}\n\n${b}`)).toBe(2);
    expect(post(`${a} ${b}`)).toBe(2);
  });
});

describe("D1: YOUR EXAMPLE in capitals is one open spot", () => {
  it.each([
    "[YOUR EXAMPLE: a time you went along]",
    "[YOUR EXAMPLE: a time you went along",
    "{YOUR EXAMPLE: a time you went along}",
    "YOUR EXAMPLE: a time you went along]",
    "YOUR EXAMPLE: a time you went along",
  ])("%s", (t) => {
    expect(post(t)).toBe(1);
    expect(post(`Conformity is common. ${t}`)).toBe(1);
    expect(post("Fine.", t)).toBe(1);
    expect(post(`${t}\n\nMore words.`, "[YOUR EXAMPLE: another]")).toBe(2);
  });
});

describe("D1: stays as today", () => {
  it.each([
    "I like your example about Plato.",
    "Your example: the bees shows it well.",
    "your example: the bees",
    "I can't know this about you.",
    "I can\u2019t know this about you, Sarah.",
    "He wrote it that way [sic] on purpose.",
    "Asch found this [1].",
    "Press the [ADD] button.",
  ])("ordinary text never counts: %s", (t) => expect([post(t), post("Fine.", t)]).toEqual([0, 0]));
  it("notCleared means the two whole-draft lines only", () => {
    for (const [, mark] of sentenceMarks(STORY)) expect(notCleared(mark)).toBe(false);
    expect(notCleared("YOUR EXAMPLE: a time")).toBe(false);
    expect([notCleared(UNCHECKED), notCleared(curly(UNCHECKED)), notCleared(UNPLACED)]).toEqual([true, true, true]);
  });
  it("a bracketed mark's words are not counted as written, and paper spots are the bracketed ones", () => {
    expect(wordsWritten(`One two three. ${MADE_UP_CHECK}${STORY}] [YOUR EXAMPLE: a time]`)).toBe(3);
    expect(wordsWritten("I like your example about Plato.")).toBe(6);
    expect(spotCount(`${MADE_UP_CHECK}${STORY}] [YOUR EXAMPLE: a time]`)).toBe(2);
    expect(spotCount("I like your example about Plato [1].")).toBe(0);
  });
});

const QUIET = "Working at a coffee shop last summer showed how people conform to each other.";
const BEFORE = "Conformity is common.", AFTER = "Asch showed how far a group can push.", REPLY = "Belonging matters a lot, Sarah.";
const asked: { name: string; text: string }[] = [];
beforeEach(() => {
  asked.length = 0;
  vi.mocked(callTool).mockImplementation((async (q: any, name: string) => {
    asked.push({ name, text: q.messages[0].content });
    return { ok: true, data: name === "discussion_draft" ? { subject: "s", body: QUIET, replies: [], checklist: [] } : { sentences: [QUIET] } };
  }) as never);
});
/** A change to a last draft, where neither the prompt nor the new text looks personal. */
async function change(body: string, reply = REPLY) {
  const previous: Draft = { subject: "s", body, replies: [{ parentId: 11, to: "Sarah Lee", excerpt: "", body: reply }], checklist: [], spots: 0 };
  const r = (await draftDiscussion({ course: "Psych", topic: { forumId: 1, topicId: 2, forum: "", name: "Week 6", prompt: "What is conformity?", due: null, end: null, locked: false }, posts: [], me: 9, voice: [], ask: "", previous, change: "Shorter", plan: { mode: "post", replies: 0, target: null, named: null, posted: false, repliedTo: [] } })) as Draft;
  const check = asked.find((q) => q.name !== "discussion_draft");
  return { r, check, gave: check?.text.slice(0, check.text.indexOf("\n\nPROMPT:\n")) ?? "" };
}
const flagged = (r: Draft) => expect([r.body, r.spots]).toEqual([`${MADE_UP_CHECK}${QUIET}]`, 1]);

describe("D2: a last draft with a sentence mark is checked again", () => {
  it.each(sentenceMarks(STORY))("in the post, %s", async (_n, mark) => {
    const { r, check, gave } = await change(`${BEFORE} ${mark}\n\n${AFTER}`);
    expect(check).toBeDefined();
    flagged(r);
    // the marked sentence is not theirs, and Milo's words are not something they gave; the rest is
    expect(gave).not.toContain(STORY);
    expect(gave).not.toMatch(/Milo can.t know/);
    expect(gave).toContain(BEFORE);
    // (an open bracket with no end swallows what follows, as it always has)
    if (!(mark.startsWith("[") && !mark.endsWith("]"))) for (const t of [AFTER, REPLY]) expect(gave).toContain(t);
  });
  it.each(sentenceMarks(STORY))("in a reply only, %s", async (_n, mark) => {
    const { r, check, gave } = await change(`${BEFORE}\n\n${AFTER}`, `${REPLY} ${mark}`);
    expect(check).toBeDefined();
    flagged(r);
    expect(gave).not.toContain(STORY);
    expect(gave).not.toMatch(/Milo can.t know/);
    for (const t of [BEFORE, AFTER, REPLY]) expect(gave).toContain(t);
  });
});

describe("D2: stays as today", () => {
  const line = (l: string) => `${l}. Keep it only if it's true.`;
  it.each([UNCHECKED, UNPLACED].flatMap((l) => [`[CHECK: ${line(l)}]`, `CHECK: ${line(l)}`, line(l), curly(line(l))]))("a whole-draft line: checked again, and none of the last draft is given: %s", async (l) => {
    const { r, check, gave } = await change(`${l}\n\n${BEFORE} ${STORY}`);
    expect(check).toBeDefined();
    flagged(r);
    for (const t of [BEFORE, STORY, REPLY]) expect(gave).not.toContain(t);
  });
  it.each([
    ["no mark", `${BEFORE} ${STORY}`],
    ["ordinary brackets", `${BEFORE} Asch wrote [sic] this [1].`],
    ["only a YOUR EXAMPLE spot", `${BEFORE} [YOUR EXAMPLE: a time]`],
  ])("%s: no check where nothing looks personal", async (_n, body) => {
    const { r, check } = await change(body);
    expect(check).toBeUndefined();
    expect([r.body, r.spots]).toEqual([QUIET, 0]);
  });
});
