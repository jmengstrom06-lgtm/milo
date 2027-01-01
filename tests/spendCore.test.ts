// The sums behind the monthly limit: prices, the most a call can cost, what may be asked, and reading a streamed answer's counts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as C from "../backend/milo/spendCore";
import { fitsOf, GIVEN_TEXT, JOB_LIMIT_TEXT, jobOf, JOBS, jobText, leftOf, type Month } from "../backend/milo/spendCore";
import { WHATS } from "../src/main/costPlan";
import { safeToolChoice } from "../src/main/gateway";
import { outOfAI } from "../src/main/limitWords";
import { costOf } from "../src/main/usage";
import { wav } from "./helpers/spendPg";

const SONNET = "claude-sonnet-5-5", HAIKU = "claude-haiku-5-5";
const ask = (o: object = {}) => ({ model: SONNET, max_tokens: 1000, messages: [{ role: "user", content: "hello" }], ...o });
const body = (o: object = {}) => {
  const r = C.cleanBody(ask(o));
  if (!r.ok) throw new Error(r.error);
  return r.body;
};
const bytes = (s: string) => new TextEncoder().encode(s);
const sse = (...e: object[]) => e.map((x) => `event: x\ndata: ${JSON.stringify(x)}\n\n`).join("");
const START = { type: "message_start", message: { usage: { input_tokens: 1000, cache_read_input_tokens: 500, output_tokens: 1 } } };
const words = (t: string) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } });
const END = { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 200 } };
const Z: C.Size = { base: 2000, cache: "", searches: 0, maxTokens: 5000 };

describe("prices", () => {
  it("are the app's own, for every kind of token, short and long", () => {
    for (const m of [SONNET, HAIKU])
      for (const [i, o, r, w] of [[1000, 0, 0, 0], [0, 1000, 0, 0], [0, 0, 1000, 0], [0, 0, 0, 1000], [1234, 567, 89000, 4321], [100_000, 10, 0, 0], [100_001, 10, 0, 0], [50_000, 10, 30_000, 30_000]]) {
        const app = costOf(m, { input_tokens: i, output_tokens: o, cache_read_input_tokens: r, cache_creation_input_tokens: w }) * 1e6;
        const server = C.costMicros(m, { ...C.NONE, in: i, out: o, read: r, write: w });
        expect(server, `${m} ${i} ${o} ${r} ${w}`).toBeGreaterThanOrEqual(app - 0.01);
        expect(server - app).toBeLessThan(1);
      }
  });
  it("an hour in the cache is twice the input price; a search is a cent; the service's own count is read right", () => {
    expect(C.costMicros(SONNET, { ...C.NONE, writeHour: 1000 })).toBe(4000);
    expect(C.costMicros(HAIKU, { ...C.NONE, searches: 3 })).toBe(30_000);
    expect(C.tokensOf({ input_tokens: 5, output_tokens: 6, cache_read_input_tokens: null, cache_creation_input_tokens: 10, cache_creation: { ephemeral_5m_input_tokens: 7, ephemeral_1h_input_tokens: 3 }, server_tool_use: { web_search_requests: 2 } })).toEqual({ in: 5, out: 6, read: 0, write: 7, writeHour: 3, searches: 2 });
    for (const x of [null, {}, "x", { input_tokens: "5" }]) expect(C.tokensOf(x)).toBeNull();
  });
});

describe("what may be asked", () => {
  it("only known models and tools; no files from somewhere else", () => {
    for (const m of ["claude-haiku-5-5x", "claude-fable-5-2", "claude-opus-5-5", "gpt", "", null, "constructor", "__proto__"]) expect(C.cleanBody(ask({ model: m })), String(m)).toEqual({ ok: false, error: "bad_model" });
    for (const m of [[], "x", null, [1], Array(61).fill({ role: "user", content: "x" })]) expect(C.cleanBody(ask({ messages: m }))).toMatchObject({ ok: false });
    const web = { type: "web_search_20250305", name: "web_search" };
    for (const t of [[{ type: "code_execution_20250825", name: "x" }], [{ type: "web_fetch_20250910", name: "x" }], [web, web], "x", [null]]) expect(C.cleanBody(ask({ tools: t }))).toMatchObject({ ok: false, error: "bad_tools" });
    for (const source of [{ type: "url", url: "https://x" }, { type: "file", file_id: "f" }, {}]) for (const type of ["image", "document"]) {
      expect(C.cleanBody(ask({ messages: [{ role: "user", content: [{ type, source }] }] })).ok).toBe(false);
      expect(C.cleanBody(ask({ messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [{ type, source }] }] }] })).ok).toBe(false);
    }
  });
  it("the size of an answer and the searches have a top; what could cost more, or the small model refuses, is dropped", () => {
    expect(body({ max_tokens: 9e9 }).max_tokens).toBe(C.MOST.tokens);
    for (const m of [undefined, -5, "x", NaN, null]) expect(body({ max_tokens: m }).max_tokens).toBe(1024);
    expect(body({ max_tokens: 20_000 }).max_tokens).toBe(20_000); // (a paper's long part)
    const web = (n?: unknown) => ((body({ tools: [{ type: "web_search_20250305", name: "web_search", max_uses: n }] }).tools as { max_uses: number }[])[0].max_uses);
    expect([web(5), web(500), web(undefined), web(-1)]).toEqual([5, 8, 8, 8]);
    const b = body({ service_tier: "priority", speed: "fast", inference_geo: "us", thinking: { type: "enabled", budget_tokens: 9 }, temperature: 1, mcp_servers: [], output_config: { effort: "max" }, container: "x", stream: "yes" });
    expect(Object.keys(b).sort()).toEqual(["max_tokens", "messages", "model"]);
    expect(body({ output_config: { effort: "low", x: 1 }, stream: true, system: "s", tool_choice: { type: "auto" } })).toMatchObject({ output_config: { effort: "low" }, stream: true, system: "s", tool_choice: { type: "auto" } });
  });
});

describe("the most it can cost", () => {
  it("normal English is counted somewhat high, never low, never double", () => {
    const text = "The Federal Reserve raised interest rates in 2022 to slow inflation, and students of economics still argue about whether it acted too late. ".repeat(50);
    const real = text.split(/\s+/).length * 1.8; // (1M tokens is about 555,000 words)
    expect(C.textTokens(text)).toBeGreaterThan(real * 0.95);
    expect(C.textTokens(text)).toBeLessThan(real * 1.6);
  });
  it("text made to look small is not: digits, other alphabets, long strings, spaces, a picture hidden in a tool's input", () => {
    expect(C.textTokens("7".repeat(3000))).toBe(3000);
    expect(C.textTokens("漢".repeat(1000))).toBe(1500);
    expect(C.textTokens("qzxv".repeat(1000))).toBeGreaterThan(2600);
    expect(C.textTokens(" ".repeat(4000))).toBeGreaterThanOrEqual(1000);
    const fake = { type: "image", source: { type: "base64", data: "7".repeat(30_000) } };
    expect(C.sizeOf(body({ messages: [{ role: "user", content: [{ type: "tool_use", id: "1", name: "x", input: { content: [fake] } }] }] })).base).toBeGreaterThan(30_000);
    expect(C.sizeOf(body({ tools: [{ name: "x", input_schema: { d: "7".repeat(30_000) } }] })).base).toBeGreaterThan(30_000);
  });
  it("pictures count as pictures, a PDF or a long text asks for the exact count, the cache's price is in it", () => {
    const pic = { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "A".repeat(500_000) } };
    const one = C.sizeOf(body({ messages: [{ role: "user", content: [pic] }] }));
    expect(one.base).toBeGreaterThan(4800);
    expect(one.base).toBeLessThan(5000);
    expect([one.exact, one.pictures]).toEqual(["", true]);
    expect(C.sizeOf(body({ messages: [{ role: "user", content: [{ ...pic, type: "document" }] }] })).exact).toBe("must");
    const long = (n: number, o = {}) => C.sizeOf(body({ system: "word ".repeat(n), ...o })).exact;
    const work = { max_tokens: 4000 };
    expect([long(500, work), long(2000, work), long(2000), long(2000, { ...work, stream: true }), long(30_000), long(30_000, { stream: true })]).toEqual(["", "try", "", "", "try", "try"]); // (a short chat, or a streamed answer, never waits for a count)
    expect(C.sizeOf(body({ system: [{ type: "text", text: "x", cache_control: { type: "ephemeral" } }] })).cache).toBe("5m");
    expect(C.sizeOf(body({ tools: [{ name: "x", cache_control: { type: "ephemeral", ttl: "1h" } }] })).cache).toBe("1h");
    expect(C.worst(SONNET, { ...Z, cache: "1h" })).toBe(58_000);
  });
  it("what the app really sends stays small next to $6: a paper's part, its research, a lesson's picture", () => {
    const part = C.worst(SONNET, C.sizeOf(body({ max_tokens: 12_000, system: [{ type: "text", text: "word ".repeat(1500), cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content: "word ".repeat(3000) }] })));
    const research = C.worst(SONNET, C.sizeOf(body({ max_tokens: 5000, system: "word ".repeat(300), tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }] })));
    expect(part).toBeLessThan(170_000);
    expect(research).toBeGreaterThan(150_000);
    expect(research).toBeLessThan(450_000);
    expect(C.worst(HAIKU, C.sizeOf(body({ max_tokens: 12_000 })))).toBeLessThan(10_000);
  });
});

describe("the small model's rules, a running call, voice", () => {
  it("a forced tool becomes a rule in words; thinking blocks and the rest stay as they are; the request given is not changed", () => {
    const messages = [{ role: "assistant", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: "a" }] }, { role: "user", content: "go on" }];
    const b = body({ system: "You are Milo.", messages, tool_choice: { type: "tool", name: "plan" }, tools: [{ name: "plan", input_schema: {} }], output_config: { effort: "high" } });
    const s = C.forSmall(b);
    expect(s).toMatchObject({ model: HAIKU, tool_choice: { type: "auto" }, output_config: { effort: "high" }, messages });
    expect(JSON.stringify(s.system)).toContain("calling the plan tool exactly once");
    expect(b).toMatchObject({ model: SONNET, system: "You are Milo.", tool_choice: { type: "tool" } });
    expect(C.forSmall(body({ tool_choice: { type: "auto" } })).system).toBeUndefined();
  });
  it("what a running call can have cost grows with time, never above what is held", () => {
    const z = { ...Z, maxTokens: 20_000, searches: 5 }, all = C.worst(SONNET, z);
    const at = [0, 20_000, 60_000, 400_000].map((ms) => C.soFar(SONNET, z, ms, all));
    expect(at[0]).toBeGreaterThan(4000);
    expect(at[1]).toBeGreaterThanOrEqual(at[0]);
    expect(at[2]).toBeGreaterThan(at[1]);
    expect(at[3]).toBe(all);
    expect(C.soFar(SONNET, { ...Z, maxTokens: 20_000 }, 0, 9e9)).toBe(4000 + 24_000); // (20 s ahead: it may be killed just before the next one)
  });
  it("voice settings keep to their range; seconds come from a real WAV only", () => {
    expect(C.voiceSettings({ stability: 0.4, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true, speed: 1.05 })).toEqual(C.voiceSettings(null));
    expect(C.voiceSettings({ stability: 9, speed: 50, style: "x", model: "big", use_speaker_boost: false })).toEqual({ stability: 1, similarity_boost: 0.8, style: 0.35, use_speaker_boost: false, speed: 1.2 });
    const w = wav(3);
    expect(C.wavSeconds(w)).toBeCloseTo(3, 2);
    const odd = (at: number, v: number) => {
      const c = w.slice();
      new DataView(c.buffer).setUint16(at, v, true);
      return C.wavSeconds(c);
    };
    expect([odd(20, 85), odd(34, 8), odd(22, 9), C.wavSeconds(new Uint8Array(5000)), C.wavSeconds(new Uint8Array(3))]).toEqual([null, null, null, null, null]);
  });
});

describe("a streamed answer's counts, read on the side", () => {
  const fed = (s: string, by = 1e9) => {
    const m = new C.StreamMeter(), b = bytes(s);
    for (let i = 0; i < b.length; i += by) m.feed(b.slice(i, i + by));
    return m;
  };
  it("whole, or in pieces of any size, with letters cut in half and other line ends", () => {
    const s = sse(START, words("héé 漢字 🙂"), END, { type: "message_stop" });
    for (const t of [s, s.replace(/\n/g, "\r\n"), s.trimEnd()]) for (const by of [1, 2, 3, 7, 50, 1e9])
      expect(fed(t, by).settle("end", SONNET, Z, 1000, 9e9)).toMatchObject({ status: "done", cost: 1000 * 2 + 50 + 2000, tokens: { in: 1000, read: 500, out: 200 } });
  });
  it("stopped after its last count: the true cost; stopped halfway: what it read, and at least what it can have written", () => {
    expect(fed(sse(START, words("x"), END)).settle("cut", SONNET, Z, 9e6, 9e9)).toMatchObject({ status: "done", cost: 4050 });
    const cut = fed(sse(START, words("a".repeat(1000)))).settle("cut", SONNET, Z, 1000, 9e9);
    expect(cut).toMatchObject({ status: "cut", tokens: { out: 400 } });
    expect(fed(sse(START)).settle("cut", SONNET, Z, 10_000, 9e9).tokens.out).toBe(1200); // (he was thinking: nothing shown yet)
    expect(fed(sse(START)).settle("cut", SONNET, Z, 9e6, 9e9).tokens.out).toBe(5000);
    expect(fed(sse(START)).settle("cut", SONNET, Z, 9e6, 100).cost).toBe(100);
    expect(fed("").settle("cut", SONNET, Z, 1000, 9e9).cost).toBe(4000 + 1200); // (before the first sign: what he was given to read)
  });
  it("an error before any words costs nothing, after some it does; no count at all: all that was held", () => {
    const err = { type: "error", error: { type: "overloaded_error" } };
    expect(fed(sse(START, err)).settle("end", SONNET, Z, 5000, 777)).toMatchObject({ status: "released", cost: 0 });
    expect(fed("").settle("broke", SONNET, Z, 5000, 777)).toMatchObject({ status: "released", cost: 0 });
    expect(fed(sse(START, words("hi"), err)).settle("end", SONNET, Z, 5000, 9e9).cost).toBeGreaterThan(2000);
    expect(fed("data: {nope\n\ndata: 5\n\nhello").settle("end", SONNET, Z, 5000, 777)).toMatchObject({ status: "cut", cost: 777 });
  });
  it("searches seen in a stopped answer are paid; a huge line is let go, the counts after it still read", () => {
    const web = { type: "content_block_start", index: 1, content_block: { type: "server_tool_use", name: "web_search" } };
    expect(fed(sse(START, web, web)).settle("cut", SONNET, { ...Z, searches: 5 }, 0, 9e9)).toMatchObject({ tokens: { searches: 2 } });
    expect(fed(sse(START) + `data: "${"x".repeat(9e6)}"\n\n` + sse(END), 1e6).settle("end", SONNET, Z, 0, 9e9)).toMatchObject({ status: "done", cost: 4050 });
  });
});

it("what the student is told: percent and a date, never dollars or a long dash", () => {
  expect([0, 74, 75, 89, 90, 99, 100].map(C.levelOf)).toEqual(["ok", "ok", "warn", "warn", "small", "small", "paused"]);
  expect(C.monthOf({ percent: 250.7, resets: "2027-01-01" })).toEqual({ percent: 100, level: "paused", resets: "2027-01-01" });
  for (const x of [null, {}, { percent: "5", resets: "2027-01-01" }, { percent: 5, resets: "soon\r\nx: y" }]) expect(C.monthOf(x)).toBeNull();
  const guest = C.monthText(C.monthOf({ percent: 100, resets: "2027-01-01", guest: true })!);
  expect(guest).toMatch(/Sign in with your email/);
  expect(guest).not.toMatch(/[$\u2014]/);
  for (const percent of [95, 100]) {
    const t = C.monthText({ percent, level: C.levelOf(percent), resets: "2027-01-01" });
    expect(t).toContain("January 1");
    expect(t).not.toMatch(/[$\u2014]/);
  }
});

describe("the everyday lane", () => {
  const WEB = { type: "web_search_20250305", name: "web_search", max_uses: 4 }, T = { name: "draw", input_schema: {} };
  const small = (o: object = {}) => C.everyday(body({ model: HAIKU, ...o })), chat = (o: object = {}) => C.everyday(body({ stream: true, max_tokens: 6000, tools: [WEB, T], ...o }));
  const pic = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }, user = (...content: unknown[]) => ({ messages: [{ role: "user", content }] });

  it("a small question goes first, exactly as it is", () => {
    const b = body({ model: HAIKU, max_tokens: 1500, tools: [T], system: [{ type: "text", text: "x", cache_control: { type: "ephemeral" } }] });
    expect(C.everyday(b)).toEqual({ first: true, body: b });
    expect(C.everyday(b)!.body).toBe(b);
  });
  it("what only looks small doesn't", () => {
    const words = "x7#".repeat(20_000);
    for (const [why, o] of Object.entries({
      long: { max_tokens: 1501 }, web: { tools: [WEB, T] }, hour: { system: [{ type: "text", text: "x", cache_control: { type: "ephemeral", ttl: "1h" } }] }, picture: user(pic),
      "a picture a tool gave": user({ type: "tool_result", tool_use_id: "t", content: [pic] }), "a file as text": user({ type: "document", source: { type: "text", media_type: "text/plain", data: "x" } }),
      "a file in a tool's answer": user({ type: "tool_result", tool_use_id: "t", content: [{ type: "document", source: { type: "content", content: [pic] } }] }), "a file kept elsewhere": user({ type: "container_upload", file_id: "f" }),
      "a picture among the rules": { system: [pic] }, "too much to read": { messages: [{ role: "user", content: words }] }, "too much in the rules": { system: words }, "too much in a tool": { tools: [{ ...T, description: words }] },
    })) expect(small(o)?.first ?? false, why).toBe(false);
    // the words of a picture inside a tool's input are only words
    expect(C.everyday(body({ model: HAIKU, messages: [{ role: "assistant", content: [{ type: "tool_use", id: "t", name: "draw", input: pic }] }, { role: "user", content: "ok" }] }))?.first).toBe(true);
  });
  it("a chat becomes a small one: no web, short, and he is told; what was given is not changed", () => {
    const given = body({ stream: true, max_tokens: 6000, tools: [WEB, T], tool_choice: { type: "auto" }, system: "You are Milo.", output_config: { effort: "high" } }), was = structuredClone(given), got = C.everyday(given)!;
    expect(got.first).toBe(false);
    expect(got.body).toMatchObject({ model: HAIKU, max_tokens: 1500, stream: true, tools: [T], tool_choice: { type: "auto" }, output_config: { effort: "low" }, system: [{ text: "You are Milo." }, { text: expect.stringMatching(/can't look anything up.*quicker version/) }] });
    expect(given).toEqual(was);
    const bare = chat({ tools: undefined, max_tokens: 900 })!.body;
    expect([bare.max_tokens, "tools" in bare, "tool_choice" in bare]).toEqual([900, false, false]);
    expect(chat({ model: HAIKU })).toMatchObject({ first: false, body: { tools: [T] } }); // (the phone's small one has the web too)
    expect(C.cleanBody(got.body)).toEqual({ ok: true, body: got.body });
  });
  it("a job never does: not in one piece, not a tool that must answer (as the app itself says it), not a look-up, not long", () => {
    for (const o of [{ stream: false }, { max_tokens: 6001 }, { tools: [WEB] }, { tool_choice: { type: "tool", name: "draw" } }, { tool_choice: { type: "any" } }, user(pic), { messages: [{ role: "user", content: "x7#".repeat(20_000) }] }, { messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] }]) expect(chat(o), JSON.stringify(o).slice(0, 80)).toBeNull();
    for (const tool_choice of [{ type: "tool", name: "draw" }, { type: "any" }]) for (const system of ["You are Milo.", [{ type: "text", text: "You are Milo." }]]) expect(chat(safeToolChoice({ tool_choice, system }))).toBeNull();
  });
  it("earlier searches are taken out whole: no half of a pair, no mark into them, no empty message", () => {
    const cite = [{ type: "web_search_result_location", url: "https://x", encrypted_index: "E" }];
    const messages = [
      { role: "user", content: "a" },
      { role: "assistant", content: [{ type: "server_tool_use", id: "s", name: "web_search", input: { query: "q" } }, { type: "web_search_tool_result", tool_use_id: "s", content: [{ type: "web_search_result", url: "https://x", encrypted_content: "E" }] }, { type: "text", text: "It is 5.", citations: cite }] },
      { role: "user", content: "b" },
      { role: "assistant", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "server_tool_use", id: "s2", name: "web_search", input: {} }] },
      { role: "user", content: "c" },
    ];
    const got = chat({ messages })!.body.messages as { content: unknown }[];
    expect(got[1].content).toEqual([{ type: "text", text: "It is 5." }]);
    expect(got[3].content).toEqual([{ type: "text", text: "(I was working on that.)" }]);
    expect(JSON.stringify(got)).not.toMatch(/server_tool|web_search|encrypted/);
    expect((messages[1].content as unknown[]).length).toBe(3);
  });
  it("a label only keeps out: a job that says so never becomes small, and 'chat' lets nothing in", () => {
    const b = body({ stream: true, max_tokens: 6000, tools: [WEB, T] }), job = body({ max_tokens: 6000 });
    for (const w of ["homework", "paper", "files", "study", "make", "other"]) expect(C.everyday(b, w), w).toBeNull();
    for (const w of [null, "chat"]) expect([C.everyday(b, w)?.first, C.everyday(job, w)]).toEqual([false, null]);
    expect(C.everyday(body({ model: HAIKU }), "homework")?.first).toBe(true); // (small already: nothing is made worse)
  });
  it("no thinking of any kind goes along, also not next to a tool's answer", () => {
    const think = { type: "thinking", thinking: "t", signature: "s" }, hid = { type: "redacted_thinking", data: "x" }, use = { type: "tool_use", id: "t", name: "draw", input: {} };
    const got = chat({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: [think, { type: "text", text: "b" }, hid] }, { role: "user", content: "c" }, { role: "assistant", content: [think, use] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] }] })!.body.messages as { content: unknown }[];
    expect(got.map((m) => m.content)).toEqual(["a", [{ type: "text", text: "b" }], "c", [use], [{ type: "tool_result", tool_use_id: "t", content: "ok" }]]);
  });
  it("a long talk loses its oldest questions, each whole, until it fits; the newest one with its tools always stays", () => {
    const math = "x^2+3x-7=0; ".repeat(1000), use = (id: string) => ({ role: "assistant", content: [{ type: "tool_use", id, name: "draw", input: {} }] }), back = (id: string, content = math) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] });
    const turn = (n: number) => [{ role: "user", content: `q${n} ${math}` }, use(`t${n}`), back(`t${n}`), { role: "assistant", content: `a${n}` }];
    const messages = [...[1, 2, 3, 4].flatMap(turn), { role: "user", content: "the newest" }, use("t5"), back("t5", "ok")];
    const whole = body({ stream: true, max_tokens: 6000, tools: [WEB, T], messages });
    expect(C.sizeOf(whole).base).toBeGreaterThan(C.EVERY.input);
    const got = C.everyday(whole)!, left = got.body.messages as { role: string; content: unknown }[];
    expect(C.sizeOf(got.body).base).toBeLessThanOrEqual(C.EVERY.input);
    expect(left).toEqual(messages.slice(-left.length)); // (the end of it, nothing changed)
    expect(left.length).toBeGreaterThan(3);
    expect((left.length - 3) % 4).toBe(0); // (whole turns: it starts with a question)
    expect(left[0].role).toBe("user");
    const uses = JSON.stringify(left).match(/"id":"t\d"/g)!.length;
    expect(JSON.stringify(left).match(/"tool_use_id"/g)).toHaveLength(uses);
    expect(JSON.stringify(got.body.system)).toContain("start of this talk was too long");
    expect(JSON.stringify(chat()!.body.system)).not.toContain("start of this talk");
    // the newest alone is too much: refused, never cut
    expect(chat({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: math.repeat(6) }] })).toBeNull();
    expect(chat({ messages: [{ role: "user", content: "a" }, use("t"), back("t", math.repeat(6))] })).toBeNull();
  });
  it("the dearest question there is stays under what the database counts with", () => {
    expect(C.costMicros(HAIKU, { ...C.NONE, write: C.EVERY.input, out: C.EVERY.tokens })).toBeLessThan(6000);
  });
  it("labels are the app's own; 300 minutes of class are the database's number", () => {
    expect(C.WHATS).toEqual([...WHATS]);
    expect(["chat", "nope", 5, undefined, null].map(C.whatOf)).toEqual(["chat", "other", "other", null, null]);
    expect(readFileSync(new URL("../supabase/migrations/20270102000000_everyday.sql", import.meta.url), "utf8")).toContain(`> ${300 * 60 * C.VOICE.lecture} then`);
  });
  it("every line is known as a limit, has no dollars, and says when, also after the day ended and in summer", () => {
    const m = (everyday?: C.Everyday): C.Month => ({ percent: 100, level: "paused", resets: "2027-01-01", everyday });
    const lines = [...C.EVERYDAY, undefined].flatMap((e) => [C.monthText(m(e)), C.monthText(m(e), new Date(), true)]).concat(C.lectureText(m()));
    for (const l of lines) (expect(outOfAI(l), l).toBe(true), expect(l).toMatch(/January 1/), expect(l).not.toMatch(/[$\u2014]/));
    expect(C.monthText(m("day"), new Date("2026-12-30T18:00:00Z"))).toContain("start again today at 6 PM");
    expect(C.monthText(m("day"), new Date("2026-12-31T03:00:00Z"))).toContain("start again tomorrow at 6 PM");
    expect(C.monthText(m("day"), new Date("2027-04-10T18:00:00Z"))).toContain("today at 7 PM");
  });
});

describe("big jobs: the table, what fits, what is left", () => {
  const M: Month = { percent: 40, level: "ok", resets: "2027-02-01" };
  it("a job costs its usual size when none is said; odd sizes are the usual one; an unknown kind is none", () => {
    for (const k of Object.keys(JOBS)) {
      const j = jobOf(k)!, t = JOBS[k];
      expect(jobOf(k, t.std)).toEqual(j);
      expect(j.usual).toBeLessThan(j.room);
      expect(j.stop).toBe(Math.min(3 * j.room, j.room + 2_500_000)); // (a loop never costs more than can be given back in a month, beside a normal one)
      for (const x of [j.usual, j.room, j.stop]) expect(Number.isInteger(x), k).toBe(true);
      for (const odd of [0, -3, NaN, Infinity, "5", null, {}]) expect(jobOf(k, odd), k).toEqual(j);
      if (t.unit) expect(jobOf(k, 1)!.room).toBeLessThan(j.room);
    }
    for (const k of ["", "toString", "__proto__", undefined, 7]) expect(jobOf(k)).toBeNull();
  });
  it("a very large one is never cut to a smaller: it is as dear as it is, and says how much fits", () => {
    expect(jobOf("book", 900)!.size).toBe(900);
    expect(jobOf("book", 900)!.room).toBeGreaterThan(9_000_000);
    expect(fitsOf(jobOf("book", 900)!, 9_000_000)).toBe(811);
    expect(jobOf("homework", 100)!.room).toBeGreaterThan(jobOf("homework", 60)!.room);
    expect(Number.isSafeInteger(jobOf("homework", 1e15, 1e15)!.room)).toBe(true);
  });
  it("pages, screens and pictures that go along cost on top, where a kind has them", () => {
    expect(jobOf("homework", 15)).toEqual(jobOf("homework", 15, 5));
    expect(jobOf("homework", 15, 0)!.room).toBeLessThan(jobOf("homework", 15)!.room);
    expect(jobOf("homework", 1, 36)!.room).toBeGreaterThan(388_500); // (its first call alone can hold that)
    // on Go: a usual homework with 60% of the month used, a very large one in a new month, one problem of 40 screens with 70% used
    for (const p of [0, 1, 4, 5, 10, 20]) expect(jobOf("homework", 15, p)!.room, String(p)).toBeLessThanOrEqual(1_200_000);
    expect(jobOf("homework", 30, 40)!.room).toBeLessThanOrEqual(3_000_000);
    expect(jobOf("homework", 1, 40)!.room).toBeLessThanOrEqual(900_000);
    expect(fitsOf(jobOf("homework", 15, 20)!, 600_000)).toBeGreaterThanOrEqual(6);
    expect(fitsOf(jobOf("homework", 30, 40)!, 900_000)).toBeGreaterThanOrEqual(6);
    expect(jobOf("practice_exam", 8, 80)!.room).toBeGreaterThan(626_000);
    expect(jobOf("deck", 10, 50)).toEqual(jobOf("deck", 10));
    for (const k of Object.keys(JOBS)) for (const odd of [-1, NaN, "9", null]) expect(jobOf(k, 3, odd)).toEqual(jobOf(k, 3));
  });
  it("what fits is the most that fits: one more wouldn't", () => {
    for (const k of Object.keys(JOBS)) for (const free of [0, 300_000, 600_000, 1_000_000, 2_500_000]) for (const pages of [undefined, 20]) {
      const j = jobOf(k, 45, pages)!, n = fitsOf(j, free);
      expect(n).toBeLessThanOrEqual(j.size);
      if (n && !JOBS[k].along) expect(jobOf(k, n, j.pages)!.room).toBeLessThanOrEqual(free);
      if (JOBS[k].unit && !JOBS[k].whole && !JOBS[k].along && n < j.size) expect(jobOf(k, n + 1, j.pages)!.room).toBeGreaterThan(free);
    }
    expect(fitsOf(jobOf("mac_job")!, 500_000)).toBe(0); // (nobody wants the first 20 clicks of something)
  });
  it("filling in on screen: fewer problems stand on fewer screens", () => {
    const j = jobOf("fill", 30, 30)!, n = fitsOf(j, 600_000);
    expect(j.room).toBeLessThan(1_200_000);
    expect(n).toBeGreaterThanOrEqual(10);
    expect(jobOf("fill", n, Math.ceil((30 * n) / 30))!.room).toBeLessThanOrEqual(600_000);
    expect(jobOf("fill", n + 1, n + 1)!.room).toBeGreaterThan(600_000);
    expect(jobText("room", M, j, n)).toContain(`the first ${n} problems`);
    expect(leftOf(9e6)).not.toHaveProperty("fill");
  });
  it("left: so many could really start one after the other at their usual cost", () => {
    for (const free of [0, 300_000, 2_000_000, 9_000_000]) for (const [k, n] of Object.entries(leftOf(free))) {
      const j = jobOf(k)!;
      if (n) expect(free - (n - 1) * j.usual).toBeGreaterThanOrEqual(j.room);
      expect(free - n * j.usual).toBeLessThan(j.room);
    }
    expect(leftOf(9_000_000)).toMatchObject({ homework: 102, long_paper: 5 });
  });
  it("in words: what fits, when it starts again, never a dollar or a dash", () => {
    const j = jobOf("homework", 20)!, deck = jobOf("deck")!, whys = ["room", "busy", "paused", "guest", "day", "used", "closing"] as const;
    expect(jobText("room", M, j, 5)).toBe("There isn't enough left of this month's AI for all of that. There is enough for the first 5 problems, if you want that. It starts again February 1.");
    expect(jobText("room", M, j, 1)).toContain("the first problem,");
    expect(jobText("busy", M, deck, 4)).toContain("enough for 4 slides");
    expect(jobText("room", M, j, 0)).not.toContain("enough for");
    expect(jobText("paused", M, j, 0, "2027-01-08")).toContain("until January 8");
    for (const w of whys) for (const k of Object.keys(JOBS)) for (const n of [0, 1, 3]) expect(jobText(w, M, jobOf(k)!, n)).not.toMatch(/[$\u2014]|undefined|null|NaN|unlimited/);
    for (const t of [JOB_LIMIT_TEXT, ...Object.values(GIVEN_TEXT)]) expect(t).not.toMatch(/[$\u2014]/);
  });
});
