// The hard spend guard for test runs (src/main/evalSpendCap.ts, hooked into usage.ts): over MILO_EVAL_MAX_USD a
// bench stops before its next AI call and fails. Off when the variable isn't set (the app never sets it).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { _setStopForTests, capFromEnv, capMessage, checkBeforeCall, costLogTotal, spendCap } from "../src/main/evalSpendCap";
import { anthropic } from "../src/main/gateway";
import { costOf, guard, record } from "../src/main/usage";

const saved = { cap: process.env.MILO_EVAL_MAX_USD, log: process.env.MILO_COST_LOG };
afterEach(() => {
  if (saved.cap === undefined) delete process.env.MILO_EVAL_MAX_USD;
  else process.env.MILO_EVAL_MAX_USD = saved.cap;
  if (saved.log === undefined) delete process.env.MILO_COST_LOG;
  else process.env.MILO_COST_LOG = saved.log;
  _setStopForTests((m) => {
    throw new Error(m);
  });
});

describe("the cap", () => {
  it("reads MILO_EVAL_MAX_USD; unset, empty, zero or junk = no cap", () => {
    expect(capFromEnv({ MILO_EVAL_MAX_USD: "3" })).toBe(3);
    expect(capFromEnv({ MILO_EVAL_MAX_USD: " 0.5 " })).toBe(0.5);
    for (const v of [undefined, "", "0", "-1", "lots"]) expect(capFromEnv({ MILO_EVAL_MAX_USD: v })).toBeNull();
  });
  it("counts spend and is over only past the cap", () => {
    const c = spendCap(1, 0.25);
    expect(c.add(0.5)).toBe(false);
    expect(c.add(0.25)).toBe(false); // exactly at the cap is still fine
    expect(c.add(0.01)).toBe(true);
    expect(c.spent()).toBeCloseTo(1.01, 6);
    expect(spendCap(null).add(1000)).toBe(false);
  });
  it("adds up a cost log the same way the nightly does (streamed calls too; bad lines skipped)", () => {
    expect(costLogTotal(['{"usd":0.1}', '{"usd":0.2,"stream":true}', "{bad", ""].join("\n"))).toBeCloseTo(0.3, 6);
  });
  it("says plainly that the run fails", () => {
    expect(capMessage(3.2, 3)).toMatch(/^FAIL COST CAP: .*\$3\.20.*\$3\.00 cap.*FAILS/);
  });
});

describe("wired into every AI call (usage.ts)", () => {
  // dev mode: record() keeps these fake calls out of the saved daily tally (no usage.json written)
  const dev = process.env.MILO_DEV;
  beforeAll(() => void (process.env.MILO_DEV = "1"));
  afterAll(() => (dev === undefined ? delete process.env.MILO_DEV : (process.env.MILO_DEV = dev)));
  const big = { input_tokens: 200_000, output_tokens: 20_000 }; // Sonnet: $0.40 + $0.20 = $0.60
  it("fails the run once a call takes it over the cap, and refuses every later call before it is sent", () => {
    const stops: string[] = [];
    _setStopForTests((m) => void stops.push(m));
    process.env.MILO_EVAL_MAX_USD = "1";
    delete process.env.MILO_COST_LOG;
    checkBeforeCall();
    record("claude-sonnet-5-5", big, false);
    expect(stops).toEqual([]);
    record("claude-sonnet-5-5", big, false, true); // streamed calls count
    expect(stops[0]).toMatch(/FAIL COST CAP: this run has spent \$1\.20/);
    const g = guard("claude-sonnet-5-5", false, "work");
    expect(g.refuse).toMatch(/^FAIL COST CAP/);
    expect(guard("claude-haiku-5-5", false, "chat").refuse).toBeTruthy(); // even the small model
    expect(stops.length).toBe(3);
    expect(costOf("claude-sonnet-5-5", big)).toBeCloseTo(0.6, 6);
  });
  it("counts what earlier processes of the same job already logged", () => {
    const stops: string[] = [];
    _setStopForTests((m) => void stops.push(m));
    const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cap-")), "cost.jsonl");
    fs.writeFileSync(log, '{"usd":0.9}\n');
    process.env.MILO_COST_LOG = log;
    process.env.MILO_EVAL_MAX_USD = "1";
    checkBeforeCall();
    expect(stops).toEqual([]);
    record("claude-sonnet-5-5", { input_tokens: 100_000 }, false); // +$0.20 -> $1.10
    expect(stops.length).toBe(1);
    // and this call was written to the log too (the end-of-job check sees it)
    expect(fs.readFileSync(log, "utf8").trim().split("\n").length).toBe(2);
  });
  it("counts web searches ($0.01 each, beside the tokens) in the log and under the cap, whole answers and streamed ones", async () => {
    const stops: string[] = [], realFetch = globalThis.fetch, key = process.env.ANTHROPIC_API_KEY;
    _setStopForTests((m) => void stops.push(m));
    const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cap-")), "cost.jsonl"), lines = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
    process.env.MILO_COST_LOG = log;
    process.env.MILO_EVAL_MAX_USD = "0.09";
    process.env.ANTHROPIC_API_KEY = "none";
    const usage = { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: 4 } }; // $0.003 + $0.04
    globalThis.fetch = (async (_u: unknown, o: { body: string }) => (JSON.parse(o.body).stream
      ? new Response([{ type: "message_start", message: { model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 1 } } }, { type: "message_delta", delta: {}, usage: { output_tokens: 100, server_tool_use: { web_search_requests: 4 } } }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""))
      : new Response(JSON.stringify({ content: [], usage })))) as unknown as typeof fetch;
    try {
      const ask = { max_tokens: 10, messages: [{ role: "user", content: "hi" }] };
      await (await anthropic(ask)).text();
      await (await anthropic({ ...ask, stream: true })).text();
      await expect.poll(() => lines().length).toBe(2);
      for (const l of lines()) expect(l).toMatchObject({ usd: 0.043, searches: 4 });
      expect(stops).toEqual([]); // $0.086
      record("claude-sonnet-5-5", { server_tool_use: { web_search_requests: 1 } }, false);
      expect(stops).toHaveLength(1); // $0.096
      record("claude-sonnet-5-5", { input_tokens: 10 }, false);
      expect(lines().at(-1)).not.toHaveProperty("searches");
      expect(costOf("claude-sonnet-5-5", usage)).toBeCloseTo(0.003, 6); // a student's daily budget is as before
    } finally {
      globalThis.fetch = realFetch;
      if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = key;
    }
  });
  it("the gateway never sends a call once the run is over its cap", async () => {
    _setStopForTests(() => {});
    process.env.MILO_EVAL_MAX_USD = "0.01";
    delete process.env.MILO_COST_LOG;
    checkBeforeCall();
    record("claude-sonnet-5-5", { input_tokens: 100_000 }, false); // $0.20
    const realFetch = globalThis.fetch;
    let sent = 0;
    globalThis.fetch = (async () => (sent++, new Response("{}"))) as typeof fetch;
    try {
      const res = await anthropic({ max_tokens: 10, messages: [{ role: "user", content: "hi" }] });
      expect(res.status).toBe(429);
      expect(await res.text()).toMatch(/FAIL COST CAP/);
      expect(sent).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
  it("does nothing when no cap is set", () => {
    const stops: string[] = [];
    _setStopForTests((m) => void stops.push(m));
    delete process.env.MILO_EVAL_MAX_USD;
    delete process.env.MILO_COST_LOG;
    checkBeforeCall();
    record("claude-sonnet-5-5", { input_tokens: 10_000 }, false);
    expect(guard("claude-sonnet-5-5", false, "work").refuse).toBeUndefined();
    expect(stops).toEqual([]);
  });
});
