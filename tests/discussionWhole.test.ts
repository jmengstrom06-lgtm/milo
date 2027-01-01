// The post is really there (lane A, A2). Seen with real AI: the body was the reply to a classmate, and replies was
// empty. The AI is a fake here; discussions.ts is real.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/ownVoice", () => ({ ownVoice: () => "" }));
vi.mock("../src/main/google", () => ({ docsCreate: vi.fn(), docsBatch: vi.fn() }));
vi.mock("../src/main/d2l", () => ({ fileBase64: vi.fn() }));
import { callTool } from "../src/main/brain";
import { draftDiscussion, draftProblem, type Draft } from "../src/main/discussions";

/** n words, no first person, each call with its own tag */
const text = (n: number, tag = "word") => Array.from({ length: n }, (_, i) => `${tag}${i}`).join(" ");
const R = (post: number, body = text(90, `reply${post}x`)) => ({ post, body });

describe("draftProblem", () => {
  const post = { mode: "post" as const, minWords: 200, replies: 2, others: 3 };
  const good = { body: text(220), replies: [R(0), R(1)] };
  const bad = (d: Parameters<typeof draftProblem>[0], w: Parameters<typeof draftProblem>[1] = post) => {
    const p = draftProblem(d, w);
    expect(typeof p === "string" && p.length > 0, String(p)).toBe(true);
  };
  it("a whole draft is fine", () => expect(draftProblem(good, post)).toBeNull());
  it("no post", () => bad({ ...good, body: "" }));
  it("under 60% of the asked words is wrong, 60% is not", () => {
    bad({ ...good, body: text(119) });
    expect(draftProblem({ ...good, body: text(120) }, post)).toBeNull();
  });
  it("no word count asked: under 25 words is wrong, 25 is not", () => {
    const w = { ...post, minWords: 0 };
    bad({ ...good, body: text(24) }, w);
    expect(draftProblem({ ...good, body: text(25) }, w)).toBeNull();
  });
  it("the post is the reply to a classmate (also nearly the same)", () => {
    const reply = text(140, "same");
    bad({ body: reply, replies: [R(0, reply), R(1)] });
    bad({ body: `  ${reply.toUpperCase()}.\n`, replies: [R(0, reply), R(1)] });
  });
  it("fewer usable replies than asked", () => {
    bad({ ...good, replies: [] });
    bad({ ...good, replies: [R(0)] });
    bad({ ...good, replies: [R(0), R(0)] }); // one per classmate
    bad({ ...good, replies: [R(0), R(1, "  ")] });
    bad({ ...good, replies: [R(0), R(7)] }); // no such classmate
  });
  it("never more replies than there are classmates", () => {
    expect(draftProblem({ ...good, replies: [R(0)] }, { ...post, others: 1 })).toBeNull();
    expect(draftProblem({ ...good, replies: [] }, { ...post, others: 0 })).toBeNull();
    expect(draftProblem({ ...good, replies: [] }, { ...post, replies: 0 })).toBeNull();
  });
  it("replies only: the empty post is right, the replies are counted", () => {
    const w = { mode: "replies" as const, minWords: 200, replies: 2, others: 3 };
    expect(draftProblem({ body: "", replies: [R(0), R(2)] }, w)).toBeNull();
    bad({ body: "", replies: [R(2)] }, w);
  });
});

const tool = vi.mocked(callTool);
const OTHERS = [0, 1, 2].map((i) => ({ id: 11 + i, parentId: null, userId: 5 + i, who: `Classmate ${i}`, subject: "s", at: "", text: `Classmate ${i} says conformity comes from wanting to belong to a group at school.` }));
const TOPIC = { forumId: 1, topicId: 2, forum: "Discussions", name: "Week 6", prompt: "Explain conformity in at least 200 words. Reply to two classmates.", due: null, end: null, locked: false };
const out = (body: string, replies = [R(0), R(1)]) => ({ subject: "s", body, replies, checklist: [] });
/** what each writing call gets back (null = the call fails); the after-writing check finds nothing */
function writer(...xs: (ReturnType<typeof out> | null)[]) {
  tool.mockReset();
  tool.mockImplementation((async (_req: unknown, name: string) => {
    if (name !== "discussion_draft") return { ok: true, data: { sentences: [] } };
    const x = xs.length > 1 ? xs.shift()! : xs[0];
    return x ? { ok: true, data: structuredClone(x) } : { ok: false, text: "down" };
  }) as never);
}
const writes = () => tool.mock.calls.filter((c) => c[1] === "discussion_draft").map((c) => c[0] as { messages: unknown });
const draft = (o: Partial<Parameters<typeof draftDiscussion>[0]> = {}) => draftDiscussion({ course: "Psych", topic: TOPIC, posts: OTHERS, me: 9, voice: [], ask: "do my discussion post", ...o });
const got = async (o: Partial<Parameters<typeof draftDiscussion>[0]> = {}) => {
  const r = await draft(o);
  expect("error" in r, JSON.stringify(r)).toBe(false);
  return r as Draft;
};

describe("draftDiscussion asks once more", () => {
  beforeEach(() => tool.mockReset());
  it("a whole draft: one writing call", async () => {
    writer(out(text(220)));
    expect((await got()).body).toBe(text(220));
    expect(writes()).toHaveLength(1);
  });
  it("the post is the reply: asked again with the reason, and the good one is used", async () => {
    const reply = text(140, "same");
    writer(out(reply, [R(0, reply)]), out(text(230)));
    const r = await got();
    expect(r.body).toBe(text(230));
    expect(r.replies).toHaveLength(2);
    expect(writes()).toHaveLength(2);
    expect(JSON.stringify(writes()[1])).not.toBe(JSON.stringify(writes()[0]));
  });
  it("a post that is there beats one that isn't (second try has none)", async () => {
    writer(out(text(220), []), out("", [R(0), R(1)]));
    expect((await got()).body).toBe(text(220));
    expect(writes()).toHaveLength(2);
  });
  it("and when the second call fails, the first post is still given", async () => {
    writer(out(text(220), [R(0)]), null);
    expect((await got()).body).toBe(text(220));
    expect(writes()).toHaveLength(2);
  });
  it("only replies missing after two tries: the post is given, never a third call", async () => {
    writer(out(text(220), []));
    const r = await got();
    expect(r.body).toBe(text(220));
    expect(r.replies).toEqual([]);
    expect(writes()).toHaveLength(2);
  });
  it.each([
    ["no post", out("")],
    ["far too short", out(text(10))],
    ["the post is a reply", out(text(140, "same"), [R(0, text(140, "same")), R(1)])],
  ])("%s, twice: an error, not a draft", async (_n, x) => {
    writer(x);
    const r = await draft();
    expect("error" in r && r.error, JSON.stringify(r)).toBeTruthy();
    expect(writes()).toHaveLength(2);
  });
  it("the student's own change may go under the word count: one call", async () => {
    writer(out(text(220)));
    const previous = await got();
    writer(out(text(60, "short")));
    expect((await got({ previous, change: "make it shorter" })).body).toBe(text(60, "short"));
    expect(writes()).toHaveLength(1);
  });
  it("replies only: one short of two is asked for again, then given", async () => {
    writer(out("", [R(0)]), out("", [R(0), R(1)]));
    const r = await got({ ask: "reply to two classmates" });
    expect(r.replies).toHaveLength(2);
    expect(r.body).toBe("");
    expect(writes()).toHaveLength(2);
  });
  it("one classmate only: one reply is enough", async () => {
    writer(out(text(220), [R(0)]));
    expect((await got({ posts: OTHERS.slice(0, 1) })).replies).toHaveLength(1);
    expect(writes()).toHaveLength(1);
  });
});
