// A change to a discussion draft: what the student wrote stays theirs, and a made-up story never turns into theirs because
// it stood in the last draft. The AI is a fake.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/ownVoice", () => ({ ownVoice: () => "" }));
vi.mock("../src/main/google", () => ({ docsCreate: vi.fn(), docsBatch: vi.fn() }));
vi.mock("../src/main/d2l", () => ({ fileBase64: vi.fn() }));
import { MADE_UP_CHECK } from "../src/main/assignmentWork";
import { callTool } from "../src/main/brain";
import { draftDiscussion, openSpots, type Draft } from "../src/main/discussions";
import { noAnswer } from "../src/main/noAnswer";
import { DiscussionCard } from "../src/renderer/WritingCards";

const STORY = "Last Friday my friends all picked pizza.";
const previous: Draft = { subject: "s", body: `I coach a soccer team. ${MADE_UP_CHECK}${STORY}]`, replies: [{ parentId: 11, to: "Sarah Lee", excerpt: "", body: "My sister said the same, Sarah." }], checklist: [], spots: 1 };

it("the writer and the check get the student's own words, post and replies; what stood in a spot is not theirs", async () => {
  const asked: { name: string; text: string; what: string }[] = [];
  vi.mocked(callTool).mockImplementation((async (q: any, name: string) => {
    asked.push({ name, text: q.messages[0].content, what: q.what });
    return { ok: true, data: name === "discussion_draft" ? { subject: "s", body: `I coach a soccer team. ${STORY}`, replies: [], checklist: [] } : { sentences: [STORY] } };
  }) as never);
  const r = await draftDiscussion({ course: "Psych", topic: { forumId: 1, topicId: 2, forum: "", name: "Week 6", prompt: "What is conformity?", due: null, end: null, locked: false }, posts: [], me: 9, voice: [], ask: "", previous, change: "Shorter" });
  const [write, check] = asked;
  for (const q of [write, check]) expect(q.text).toContain("My sister said the same, Sarah.");
  expect(write.text).toContain(STORY);
  const gave = check.text.slice(0, check.text.indexOf("\n\nPROMPT:\n"));
  expect(gave).toContain("I coach a soccer team.");
  expect(gave).not.toContain(STORY);
  expect([write.what, check.what]).toEqual(["paper", "paper"]);
  expect(r).toMatchObject({ body: previous.body, spots: 1 });
});
it("a draft the check never cleared is checked again, even when the change took every \"I\" and \"my\" out of it, and its line has lost its brackets", async () => {
  const quiet = "Working at a coffee shop last summer showed how people conform to each other.";
  vi.mocked(callTool).mockImplementation((async (_q: any, name: string) => (name === "discussion_draft" ? { ok: true, data: { subject: "s", body: quiet, replies: [], checklist: [] } } : { ok: false, text: "down" })) as never);
  const last = { ...previous, body: `CHECK: Milo couldn\u2019t double-check this. Keep it only if it's true.\n\n${STORY}` };
  const r = (await draftDiscussion({ course: "Psych", topic: { forumId: 1, topicId: 2, forum: "", name: "Week 6", prompt: "What is conformity?", due: null, end: null, locked: false }, posts: [], me: 9, voice: [], ask: "", previous: last, change: "No first person", plan: { mode: "post", replies: 0, target: null, named: null, posted: false, repliedTo: [] } })) as Draft;
  expect(r.body).toMatch(/^\[CHECK: Milo couldn't double-check this\./);
  expect(r.body).toContain(quiet);
});
it("a spot whose last bracket is gone is still open", () => expect(openSpots({ body: "Fine. [YOUR EXAMPLE: a time you", replies: [] })).toBe(1));
it.each([
  ["couldn't double-check", "Milo couldn't double-check this. Anything here about you (your life, experiences, plans) is not from you: keep it only if it's true."],
  ["may have written", "Milo may have written something about you that isn't from you (one sentence, starting \"Last Friday my friends\"). Keep it only if it's true."],
])("the \"%s\" line is one open spot, with its brackets or without, in the post or a reply", (_name, line) => {
  for (const l of [line, line.replace(/'/g, "\u2019")])
    for (const t of [`[CHECK: ${l}]`, `[CHECK: ${l}`, `CHECK: ${l}]`, `CHECK: ${l}`, `[${l}]`, l]) {
      const body = `${t}\n\n${STORY}`;
      expect([t, openSpots({ body, replies: [] })]).toEqual([t, 1]);
      expect([t, openSpots({ body: "Fine.", replies: [{ body: "Good point." }, { body }] })]).toEqual([t, 1]);
      expect([t, openSpots({ body: `${t} [YOUR EXAMPLE: a time]`, replies: [{ body }] })]).toEqual([t, t.startsWith("[") && !t.endsWith("]") ? 2 : 3]); // (an open bracket runs on to the next "]")
    }
  expect(openSpots({ body: STORY, replies: [] })).toBe(0);
});
it("the symbol for sodium is an answer", () => expect([noAnswer("Na"), noAnswer("na"), noAnswer("NA")]).toEqual([false, true, true]));
it("replies alone can be posted from the card, and it says the spots", () => {
  const card = (body: string) => renderToStaticMarkup(createElement(DiscussionCard, { r: { ok: true, course: "Psych", topic: "Week 6", prompt: "", due: null, req: { minWords: 0, replies: 1 }, already: true, repliesOnly: true, url: "", voice: false, draft: { ...previous, body: "", replies: [{ ...previous.replies[0], body }] } } as never, style: {}, hover: () => {}, busy: false, onChange: () => {}, onPost: () => {}, onClose: () => {} })).replace(/<!-- -->/g, "");
  expect(card("Good point.")).not.toMatch(/disabled/);
  expect(card("  ")).toMatch(/disabled/);
  expect(card("[CHECK: this] and [ADD: that]")).toContain("! 2 spots to fill in");
});
