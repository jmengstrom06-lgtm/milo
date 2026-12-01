// Prompt caching (src/main/gateway.ts withCache) and what the real call paths send: the big stable parts of
// each request must carry cache_control, the parts that change per call must not, and nothing breaks the
// API's rules (at most 4 breakpoints, no empty blocks, the marker never sent).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));
import { anthropic, CACHE_BREAK, streamUsage, withCache } from "../src/main/gateway";
import { askMilo, sweepPlan, teachFromScreen } from "../src/main/brain";
import { answerClasses } from "../src/main/classesAsk";

type B = Record<string, any>;
const marks = (body: B) => JSON.stringify(body).split('"cache_control"').length - 1;

describe("withCache", () => {
  it("caches the tools on their own AND the system prompt, so tools still hit when the prompt changes", () => {
    const out = withCache({ system: "rules", tools: [{ name: "a" }, { name: "b" }], messages: [{ role: "user", content: "hi" }] }) as B;
    expect(out.tools[0].cache_control).toBeUndefined();
    expect(out.tools[1].cache_control).toEqual({ type: "ephemeral" });
    expect(out.system).toEqual([{ type: "text", text: "rules", cache_control: { type: "ephemeral" } }]);
    expect(out.messages[0].content).toBe("hi"); // one message: nothing to reuse next time, so no breakpoint
  });
  it("splits a system prompt at CACHE_BREAK: only the stable front is cached, the marker is never sent", () => {
    const out = withCache({ system: `stable rules\n${CACHE_BREAK}skip: 1, 2`, messages: [] }) as B;
    expect(out.system).toEqual([
      { type: "text", text: "stable rules\n", cache_control: { type: "ephemeral" } },
      { type: "text", text: "skip: 1, 2" },
    ]);
    expect(JSON.stringify(out)).not.toContain(CACHE_BREAK);
  });
  it("a CACHE_BREAK with nothing after it (or before it) is just removed", () => {
    expect((withCache({ system: `all stable${CACHE_BREAK}` }) as B).system).toEqual([{ type: "text", text: "all stable", cache_control: { type: "ephemeral" } }]);
    expect((withCache({ system: `${CACHE_BREAK}all new` }) as B).system).toEqual([{ type: "text", text: "all new", cache_control: { type: "ephemeral" } }]);
  });
  it("the split also works inside a block system prompt (callTool adds its rule as a block)", () => {
    const out = withCache({ system: [{ type: "text", text: `front${CACHE_BREAK}back` }, { type: "text", text: "\n\nAlways call the tool." }] }) as B;
    expect(out.system.map((b: B) => [b.text, !!b.cache_control])).toEqual([["front", true], ["back", false], ["\n\nAlways call the tool.", false]]);
  });
  it("a conversation caches everything up to the newest message (the next turn reads the history)", () => {
    const msgs = [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }];
    const out = withCache({ system: "s", messages: msgs }) as B;
    expect(out.messages[2].content).toEqual([{ type: "text", text: "c", cache_control: { type: "ephemeral" } }]);
    expect(out.messages[0].content).toBe("a");
    expect(msgs[2].content).toBe("c"); // the caller's copy is untouched
  });
  it("keeps the caller's own breakpoints and never goes over the API's 4", () => {
    const content = (n: number) => Array.from({ length: n }, (_, i) => ({ type: "text", text: `x${i}`, cache_control: { type: "ephemeral" } }));
    const two = withCache({ system: "s", tools: [{ name: "t" }], messages: [{ role: "user", content: content(2) }, { role: "assistant", content: "ok" }, { role: "user", content: "q" }] }) as B;
    expect(marks(two)).toBe(4); // tools + system + the caller's 2; the conversation mark is skipped (caller placed its own)
    const four = withCache({ system: "s", tools: [{ name: "t" }], messages: [{ role: "user", content: content(4) }] }) as B;
    expect(marks(four)).toBe(4);
    expect(four.tools[0].cache_control).toBeUndefined();
  });
  it("never marks an empty block", () => {
    const out = withCache({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: [{ type: "text", text: " " }] }] }) as B;
    expect(marks(out)).toBe(0);
  });
});

describe("what the real call paths send", () => {
  let sent: B[] = [];
  const reply = (input: B, name: string) => new Response(JSON.stringify({ content: [{ type: "tool_use", name, input }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200 });
  beforeEach(() => {
    sent = [];
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ANTHROPIC_API_KEY;
  });
  const capture = (answer: (b: B) => Response) =>
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const b = JSON.parse(init.body);
      sent.push(b);
      return answer(b);
    });

  it("classes: the D2L data block is cached (the same for every question), the question is not", async () => {
    capture((b) => reply({ answer: "86.4%", rows: [], action: { kind: "none" } }, b.tools[0].name));
    const snap = { at: 0, all: true, classes: [] };
    await answerClasses("what's my grade in stats", snap as never, Date.parse("2026-11-27T18:00:00Z"));
    await answerClasses("am I passing biology", snap as never, Date.parse("2026-11-27T18:00:00Z"));
    expect(sent).toHaveLength(2);
    for (const b of sent) {
      const [data, q] = b.messages[0].content;
      expect(data.text).toMatch(/^D2L data:/);
      expect(data.cache_control).toEqual({ type: "ephemeral" });
      expect(q.cache_control).toBeUndefined();
      expect(b.tools.at(-1).cache_control).toEqual({ type: "ephemeral" });
      expect(marks(b)).toBeLessThanOrEqual(4);
    }
    // everything up to and including the data is identical between the two questions: that is what gets reused
    const prefix = (b: B) => JSON.stringify([b.tools, b.system, b.messages[0].content[0]]);
    expect(prefix(sent[0])).toBe(prefix(sent[1]));
  });

  it("worksheet sweep: the instructions are cached, the per-call skip list and ask are not", async () => {
    capture((b) => reply({ questions: [], more_below: false }, b.tools[0].name));
    await sweepPlan("aGk=", { width: 1280, height: 800 }, [], "fill in this worksheet", "Jake");
    await sweepPlan("aGk=", { width: 1280, height: 800 }, ["1", "2", "3"], "fill in this worksheet", "Jake");
    for (const b of sent) {
      expect(b.system[0].cache_control).toEqual({ type: "ephemeral" });
      expect(b.system[0].text).toMatch(/Skip questions that already have an answer filled in/);
      expect(b.system[0].text).not.toMatch(/already done|What the student asked/);
      expect(b.system.slice(1).some((x: B) => x.cache_control)).toBe(false);
      expect(b.tools.at(-1).cache_control).toEqual({ type: "ephemeral" });
      expect(JSON.stringify(b)).not.toContain(CACHE_BREAK);
    }
    expect(sent[1].system.map((x: B) => x.text).join("")).toMatch(/already done: 1, 2, 3/);
    expect(JSON.stringify(sent[0].system[0])).toBe(JSON.stringify(sent[1].system[0]));
  });

  it("the full sweep prompt reads exactly as before (the split adds and removes nothing)", async () => {
    capture((b) => reply({ questions: [], more_below: false }, b.tools[0].name));
    await sweepPlan("aGk=", { width: 1280, height: 800 }, ["4"], "do it", "Jake");
    const text = sent[0].system.map((x: B) => x.text).join("");
    expect(text).toMatch(/radio\/checkbox\)\. Also skip these, already done: 4\./);
    expect(text).toMatch(/Always respond by calling the worksheet tool exactly once\. Do not reply with plain text\.$/);
  });

  it("teach: the big lesson tool definition is cached even though the system prompt depends on the mode", async () => {
    capture((b) => reply({ found: false, topic: "", intro: "", steps: [], answer: "", check_question: "", summary: "" }, b.tools[0].name));
    await teachFromScreen("aGk=", { width: 1280, height: 800 }, "teach", "help");
    await teachFromScreen("aGk=", { width: 1280, height: 800 }, "do", "help");
    for (const b of sent) expect(b.tools.at(-1).cache_control).toEqual({ type: "ephemeral" });
    expect(JSON.stringify(sent[0].tools)).toBe(JSON.stringify(sent[1].tools));
  });

  it("chat: the clock line is after the break, so the persona and rules stay cached all day", async () => {
    capture(() => new Response(JSON.stringify({ content: [{ type: "text", text: "hey" }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 }));
    await askMilo([{ role: "user", content: "hey milo" }, { role: "assistant", content: "hey" }, { role: "user", content: "what's up" }]);
    const b = sent[0];
    expect(b.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(b.system[0].text).not.toMatch(/Right now it is/);
    expect(b.system[1].text).toMatch(/^Right now it is/);
    expect(b.messages.at(-1).content[0].cache_control).toEqual({ type: "ephemeral" }); // the conversation so far
  });
});

describe("streamed answers are metered too", () => {
  const sse = (events: B[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const e of events) c.enqueue(new TextEncoder().encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
        c.close();
      },
    });
  const EVENTS = [
    { type: "message_start", message: { model: "claude-sonnet-5-5", usage: { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hi" } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 42 } },
    { type: "message_stop" },
  ];
  it("reads the token counts from the stream's events", async () => {
    expect(await streamUsage(sse(EVENTS))).toEqual({ model: "claude-sonnet-5-5", usage: { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0, output_tokens: 42 } });
    expect(await streamUsage(sse([{ type: "ping" }]))).toBeNull();
  });
  it("a streamed call writes its cost line (stream: true) and the caller still gets every byte", async () => {
    const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "milo-cost-")), "cost.jsonl");
    process.env.MILO_COST_LOG = log;
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
    vi.stubGlobal("fetch", async () => new Response(sse(EVENTS), { status: 200, headers: { "content-type": "text/event-stream" } }));
    try {
      const res = await anthropic({ max_tokens: 10, stream: true, messages: [{ role: "user", content: "hi" }] });
      const text = await res.text();
      expect(text).toContain('"output_tokens":42');
      expect(text.split("data:").length - 1).toBe(EVENTS.length);
      await new Promise((r) => setTimeout(r, 20));
      const lines = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ model: "claude-sonnet-5-5", in: 100, out: 42, read: 2000, stream: true });
      expect(lines[0].usd).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
      delete process.env.MILO_COST_LOG;
      delete process.env.ANTHROPIC_API_KEY;
    }
  });
});
