// A discussion post never makes up the student's life, and a post with an open spot never goes up (lane A, A1; the
// handler checks of A2). The AI, D2L and the screen are fakes; discussions.ts, assignmentWork.ts and main.ts are real.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handlers: new Map<string, any>(),
  copied: [] as string[],
  opened: [] as unknown[],
  posted: [] as any[],
  /** every call to the AI, by tool name */
  calls: [] as { name: string; req: any }[],
  /** the writer's drafts, one for each writing call (the last one repeats) */
  drafts: [] as any[],
  /** what the after-writing check copies out, one for each check call; null = it is down. */
  checks: [] as (string[] | null)[],
  prompt: "",
}));

vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: () => {}, saveClip: () => {} }));
vi.mock("../src/main/ownVoice", async (orig) => ({ ...(await orig<typeof import("../src/main/ownVoice")>()), ownVoice: () => "" }));
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<typeof import("../src/main/brain")>()),
  persona: () => "You are Milo.",
  callTool: async (req: any, name: string) => {
    h.calls.push({ name, req });
    if (name === "discussion_draft") {
      const d = h.drafts.length > 1 ? h.drafts.shift() : h.drafts[0];
      return { ok: true, data: structuredClone(d) };
    }
    // the check: it can only copy out what it was shown
    const next = h.checks.length ? h.checks.shift()! : [];
    const shown = req.messages.map((m: any) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    return next ? { ok: true, data: { sentences: next.filter((s) => shown.includes(s)) } } : { ok: false, text: "down" };
  },
}));
const TOPIC = { forumId: 1, topicId: 2, forum: "Discussions", name: "Week 6: Conformity", due: null, end: null, locked: false };
const CLASSMATE = { id: 11, parentId: null, userId: 5, who: "Sarah Lee", subject: "s", at: "", text: "I think conformity mostly comes from wanting to belong, and the Asch line study shows how far people will go." };
const COURSE = { id: 7, name: "General Psychology", short: "Psych", code: "PSYC 10213" };
vi.mock("../src/main/d2l", async (orig) => ({
  ...(await orig<typeof import("../src/main/d2l")>()),
  discussionTopics: async () => [{ ...TOPIC, prompt: h.prompt }],
  topicPosts: async () => [CLASSMATE, ...h.posted.map((p, i) => ({ ...CLASSMATE, id: 100 + i, userId: 9 }))],
  myUserId: async () => 9,
  courses: async () => [COURSE],
  postToTopic: async (...a: any[]) => (h.posted.push(a), { postId: 100 + h.posted.length - 1 }),
}));
vi.mock("../src/main/classPick", async (orig) => ({
  ...(await orig<typeof import("../src/main/classPick")>()),
  pickD2lClass: async () => ({ course: COURSE, how: "named", options: [], ask: null, item: null, all: [COURSE] }),
  namesOtherClass: async () => false,
}));
vi.mock("../src/main/focus", async (orig) => ({ ...(await orig<typeof import("../src/main/focus")>()), activeTab: async () => ({ url: "", title: "" }) }));
vi.mock("../src/main/bridge", async (orig) => ({ ...(await orig<typeof import("../src/main/bridge")>()), call: async (...a: unknown[]) => (h.opened.push(a), {}) }));
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  const app = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop) });
  return {
    ...stub,
    app,
    clipboard: { writeText: async (t: string) => void h.copied.push(t), readText: async () => "" },
    shell: { openExternal: async (u: string) => void h.opened.push(u) },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: () => {}, once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
  };
});

import { draftDiscussion, openSpots, spotsText, type Draft } from "../src/main/discussions";
import { DiscussionCard } from "../src/renderer/WritingCards";

const STORY = "Last Friday my friends all picked pizza and I went along even though I wanted tacos.";
const OPINION = "I think Asch's study matters because it shows how quietly a group can push people.";
const ABOUT = "I did the reading, and I agree with Sarah that belonging is a big part of it.";
const PROMPT = "Describe a time you saw conformity in your own life. Reply to one classmate.";
const body = (extra = "") => `${OPINION} Conformity is changing what you do to match a group, even when nobody asks you to. ${ABOUT} It shows up in small choices more than in big ones, and that is why it is easy to miss until later.${extra ? ` ${extra}` : ""}`;
const REPLY = "I like your point about belonging, Sarah. Do you think the Asch result would change if one other person disagreed first?";
const wrote = (b = body(), reply = REPLY) => ({ subject: "Conformity", body: b, replies: [{ post: 0, body: reply }], checklist: [] });
const write = (o: Partial<Parameters<typeof draftDiscussion>[0]> = {}) =>
  draftDiscussion({ course: "General Psychology", topic: { ...TOPIC, prompt: PROMPT }, posts: [CLASSMATE], me: 9, voice: [], ask: "do my discussion post", ...o });
const ok = (r: Awaited<ReturnType<typeof draftDiscussion>>) => {
  expect("error" in r, JSON.stringify(r)).toBe(false);
  return r as Draft & { spots: number };
};
const writes = () => h.calls.filter((c) => c.name === "discussion_draft");
const checks = () => h.calls.filter((c) => c.name !== "discussion_draft");
const said = (c: { req: any }) => [c.req.system, ...c.req.messages.map((m: any) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))].join("\n");

beforeEach(() => {
  Object.assign(h, { copied: [], opened: [], posted: [], calls: [], drafts: [wrote()], checks: [], prompt: PROMPT });
});

describe("1. the writer is told never to invent the student", () => {
  it.each([
    ["post", PROMPT, "do my discussion post"],
    ["replies", PROMPT, "reply to two classmates"],
  ])("in %s mode: never invent, and a [YOUR EXAMPLE: ...] spot where theirs is needed", async (_m, prompt, ask) => {
    ok(await write({ topic: { ...TOPIC, prompt }, ask }));
    const sys = writes()[0].req.system as string;
    expect(sys).toMatch(/never (invent|make up)[^\n]{0,80}(about the student|about them|their life)/i);
    expect(sys).toContain("[YOUR EXAMPLE:");
  });
  it("past posts are for the voice, never facts for this post", async () => {
    ok(await write({ voice: ["Last summer I worked as a lifeguard and saw this a lot."] }));
    const sys = writes()[0].req.system as string;
    expect(sys).toMatch(/voice/i);
    expect(sys).toMatch(/never[^.\n]{0,60}\bfacts?\b|\bnot\b[^.\n]{0,30}\bfacts?\b/i);
  });
  it("what the student gave reaches the writer (their ask; their change and last draft)", async () => {
    ok(await write({ ask: "do my discussion post, I saw it when my soccer team all shaved their heads" }));
    expect(said(writes()[0])).toContain("my soccer team all shaved their heads");
    h.calls = [];
    const previous = ok(await write());
    h.calls = [];
    ok(await write({ previous: { ...previous, body: "My roommate and I both switched majors." }, change: "add that it was in the fall" }));
    expect(said(writes()[0])).toContain("My roommate and I both switched majors.");
    expect(said(writes()[0])).toContain("add that it was in the fall");
  });
});

describe("2. the check after writing", () => {
  it("a made-up story is marked [CHECK: ...] where it is, and counted as a spot", async () => {
    h.drafts = [wrote(body(STORY))];
    h.checks = [[STORY], [STORY], [STORY]];
    const r = ok(await write());
    expect(r.body).toMatch(/\[CHECK:[^\]]*Last Friday my friends all picked pizza[^\]]*\]/);
    expect(r.body).toContain(OPINION);
    expect(r.spots).toBe(1);
    expect(openSpots(r)).toBe(1);
  });
  it("a made-up story in a reply is marked too", async () => {
    h.drafts = [wrote(body(), `${REPLY} ${STORY}`)];
    h.checks = [[STORY], [STORY], [STORY]];
    const r = ok(await write());
    expect(r.replies[0].body).toMatch(/\[CHECK:[^\]]*Last Friday/);
    expect(r.body).toBe(body());
    expect(r.spots).toBe(1);
  });
  it("the check is told what does not count (opinions, the classmate's post, the reading) and what the student gave", async () => {
    await write({ ask: "do my discussion post, my soccer team all shaved their heads" });
    expect(checks().length).toBeGreaterThan(0);
    const told = checks().map((c) => said(c) + JSON.stringify(c.req.tools)).join("\n");
    expect(told).toMatch(/opinion/i);
    expect(told).toMatch(/classmate/i);
    expect(told).toMatch(/reading/i);
    expect(told).toContain("my soccer team all shaved their heads");
  });
  it("on a change, the check knows the student's change and last draft are theirs", async () => {
    const previous = ok(await write());
    h.calls = [];
    await write({ previous: { ...previous, body: "My roommate and I both switched majors." }, change: "add that it was in the fall" });
    const told = checks().map(said).join("\n");
    expect(told).toContain("add that it was in the fall");
    expect(told).toContain("My roommate and I both switched majors.");
  });
  it("opinions and reactions the check does not flag are left exactly as written", async () => {
    h.checks = [[], [], []];
    const r = ok(await write());
    expect(r.body).toBe(body());
    expect(r.replies[0].body).toBe(REPLY);
    expect(writes()).toHaveLength(1);
  });
  it("a draft with nothing to fill says 0 spots", async () => {
    expect(ok(await write()).spots).toBe(0);
  });
  it("down once: asked again, and what it finds is still marked", async () => {
    h.drafts = [wrote(body(STORY))];
    h.checks = [null, [STORY], [STORY], [STORY]];
    const r = ok(await write());
    expect(checks().length).toBeGreaterThanOrEqual(2);
    expect(r.body).toMatch(/\[CHECK:[^\]]*Last Friday/);
  });
  it("down twice: nothing in first person is handed over unmarked, post or reply", async () => {
    h.drafts = [wrote(body(STORY), `${REPLY} ${STORY}`)];
    h.checks = Array(12).fill(null);
    const r = ok(await write());
    expect(checks().length).toBeGreaterThanOrEqual(2);
    expect(r.body).toContain("[CHECK:");
    expect(r.replies[0].body).toContain("[CHECK:");
    expect(r.spots).toBeGreaterThanOrEqual(2);
  });
  it("the writer's own spots are counted, post and replies", async () => {
    h.drafts = [wrote(body("[YOUR EXAMPLE: a time you went along with a group]"), `${REPLY} [YOUR EXAMPLE: one time you spoke up]`)];
    expect(ok(await write()).spots).toBe(2);
  });
});

describe("3. open spots", () => {
  const d = (b: string, ...r: string[]) => ({ body: b, replies: r.map((x) => ({ body: x })) });
  it.each([
    ["[YOUR EXAMPLE: a time you went along]", 1],
    ["[YOUR NAME] and [YOUR OPINION: what you think]", 2],
    ["[CHECK: Milo can't know this about you. Keep it only if it's true: I was there.]", 1],
    ["[ADD: the reading your professor means]", 1],
    ["Asch (1951) found this [1], and \"they [the group] agreed\" [sic].", 0],
    ["No brackets at all, just your check of my example.", 0],
  ])("%s", (text, n) => expect(openSpots(d(text))).toBe(n));
  it("counts replies too", () => {
    expect(openSpots(d("fine", "[CHECK: this]", "fine", "[ADD: that] and [YOUR EXAMPLE: x]"))).toBe(3);
    expect(openSpots(d("", "[YOUR EXAMPLE: x]"))).toBe(1);
  });
  it("said in a plain sentence with the number, no em dash", () => {
    for (const n of [1, 3]) {
      const t = spotsText(n);
      expect(t).toContain(String(n));
      expect(t).toMatch(/spot/i);
      expect(t).toMatch(/fill/i);
      expect(t).not.toContain("\u2014");
    }
  });
  it("words inside a spot don't count on the card", () => {
    const r = { ok: true, course: "Psych", topic: "Week 6", prompt: "", due: null, req: { minWords: 0, replies: 0 }, already: false, repliesOnly: false, url: "", voice: false, draft: { subject: "s", body: "One two three. [YOUR EXAMPLE: a time you went along with a group]", replies: [], checklist: [], spots: 1 } };
    const html = renderToStaticMarkup(createElement(DiscussionCard, { r: r as never, style: {}, hover: () => {}, busy: false, onChange: () => {}, onPost: () => {}, onClose: () => {} })).replace(/<!-- -->/g, "");
    expect(html).toContain(" 3 words");
  });
});

describe("the app's handlers (main.ts)", () => {
  const call = (c: string, ...a: unknown[]) => h.handlers.get(c)!({ sender: { send() {} } }, ...a);
  const draft = async () => {
    if (!h.handlers.has("milo:discussion-draft")) await import("../src/main/main");
    await call("milo:discussion-close");
    return call("milo:discussion-draft", { portal: "https://d2l.tcu.edu", ask: "do my psych discussion post" });
  };
  const nothingWentOut = () => expect([h.posted, h.copied, h.opened]).toEqual([[], [], []]);

  it("a draft with spots, none filled: refused before anything is posted or copied, and still there to post once filled", async () => {
    h.drafts = [wrote(body("[YOUR EXAMPLE: a time you went along with a group]"))];
    const r = await draft();
    expect(r).toMatchObject({ ok: true, draft: { spots: 1 } });
    h.copied = [], h.opened = [];
    const sent = (b: string, reply: string) => call("milo:discussion-post", { subject: "s", body: b, replies: [{ parentId: 11, to: "Sarah Lee", body: reply }] });
    const no = await sent(r.draft.body, REPLY);
    expect(no).toEqual({ ok: false, text: spotsText(1) });
    nothingWentOut();
    expect(await sent(body(), REPLY)).toMatchObject({ ok: true, posted: 2 });
  }, 60_000);
  it("a spot only in a reply stops the whole thing: the post does not go up either", async () => {
    await draft();
    h.copied = [], h.opened = [];
    const no = await call("milo:discussion-post", { subject: "s", body: body(), replies: [{ parentId: 11, to: "Sarah Lee", body: "[CHECK: is this you?] [ADD: one thing]" }] });
    expect(no).toEqual({ ok: false, text: spotsText(2) });
    nothingWentOut();
  }, 60_000);
  it("no post after two tries: he says he could not write it (A2)", async () => {
    h.drafts = [{ subject: "s", body: "", replies: [], checklist: [] }];
    const r = await draft();
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/could ?n.t write|could not write/i);
    expect(writes()).toHaveLength(2);
  }, 60_000);
});
