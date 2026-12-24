// The fake student and the judge must have room to answer, and an answer cut off by the token limit must be
// asked again with more room (a resend of the same request is cut off the same way). Runs the real harness code
// with fetch stubbed (no real AI, no network).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { studentTurn } from "../evals/student/agent";
import { realModel } from "../evals/student/ai";
import { judge } from "../evals/student/judge";
import type { MiloTurn, PageView, Scenario, TurnRecord } from "../evals/student/types";
import { costOf, usageSession } from "../src/main/usage";

const S: Scenario = {
  id: "test-room",
  goal: "find what's due",
  opener: "whats due this week",
  start: { d2l: "/d2l/home" },
  turnSecs: 5,
  expect: {},
  success: "lists what's due",
};
const PAGE: PageView = { url: "http://fake/d2l/home", title: "Homepage", text: "Homepage" };
const MILO: MiloTurn = { said: "Your lab report is due Friday.", shown: [], route: "test", artifacts: [], ms: 5 };
const TURNS: TurnRecord[] = [{ student: S.opener, milo: MILO, page: PAGE }];

const TOOL = { name: "answer", description: "Answer.", input_schema: { type: "object", properties: { x: { type: "string" } } } };
const N = 500;
const ask = () => realModel()({ system: "s", user: "u", tool: TOOL, maxTokens: N });

/** One answer from the AI. `input` = a call of the asked tool (or of `tool`) with this input; without it, `text` only. */
type Answer = { input?: Record<string, unknown>; tool?: string; text?: string; stop: string; inTok?: number; outTok?: number };
const GOOD: Answer = { input: { x: "ok" }, stop: "tool_use" };
const PROSE_CUT: Answer = { text: "Well, the", stop: "max_tokens" };
const EMPTY_INPUT_CUT: Answer = { input: {}, stop: "max_tokens" };
const PROSE_ENDED: Answer = { text: "no thanks", stop: "end_turn" };

/** Stubs fetch to give these answers in order (the last one repeats); returns each request's max_tokens. */
function answers(...list: Answer[]): number[] {
  const asked: number[] = [];
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    if (!String(url).startsWith("https://api.anthropic.com/")) throw new Error(`no network in tests: ${url}`);
    const body = JSON.parse(init.body) as { max_tokens: number; tools: { name: string }[] };
    const a = list[Math.min(asked.length, list.length - 1)];
    asked.push(body.max_tokens);
    const content = a.input ? [{ type: "tool_use", id: "t1", name: a.tool ?? body.tools[0].name, input: a.input }] : [{ type: "text", text: a.text ?? "" }];
    const usage = { input_tokens: a.inTok ?? 10, output_tokens: a.outTok ?? 20 };
    return new Response(JSON.stringify({ content, stop_reason: a.stop, usage }), { status: 200, headers: { "content-type": "application/json" } });
  });
  return asked;
}

/** The error text of a call that must fail. */
async function failure(p: Promise<unknown>): Promise<string> {
  return p.then(
    (v) => {
      throw new Error(`expected a failure, got ${JSON.stringify(v)}`);
    },
    (e: Error) => e.message
  );
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
  vi.stubEnv("MILO_DEV", "1"); // the usage meter stays in memory
  vi.stubEnv("MILO_COST_LOG", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("T1: room to answer", () => {
  it("T1 the student's request allows at least 1000 output tokens", async () => {
    const asked = answers({ input: { done: false, message: "hi" }, stop: "tool_use" });
    await studentTurn(realModel(), S, TURNS, PAGE, 1, 8);
    expect(asked[0]).toBeGreaterThanOrEqual(1000);
  });

  it("T1 the judge's request allows at least 800 output tokens", async () => {
    const asked = answers({ input: { score: 7, reason: "r" }, stop: "tool_use" });
    await judge(realModel(), S, TURNS);
    expect(asked[0]).toBeGreaterThanOrEqual(800);
  });
});

describe("T2: a cut-off answer is asked again with double the room", () => {
  it.each<[string, Answer]>([
    ["prose only", PROSE_CUT],
    ["a tool call with {}", EMPTY_INPUT_CUT],
    ["a call of some other tool", { input: { x: "no" }, tool: "other", stop: "max_tokens" }],
  ])("T2 cut off with %s, then a good call: resolves with it, second request doubled", async (_shape, cut) => {
    const asked = answers(cut, GOOD);
    await expect(ask()).resolves.toMatchObject({ input: { x: "ok" } });
    expect(asked).toEqual([N, 2 * N]);
  });

  it.each<[string, Answer, string[]]>([
    ["prose only", PROSE_CUT, ["no tool call in the answer"]],
    ["a tool call with {}", EMPTY_INPUT_CUT, []],
  ])("T2 cut off three times with %s: N, 2N, 4N, then an error that says so", async (_shape, cut, words) => {
    const asked = answers({ ...cut, outTok: 111 }, { ...cut, outTok: 222 }, { ...cut, outTok: 433 });
    const why = await failure(ask());
    expect(asked).toEqual([N, 2 * N, 4 * N]);
    for (const w of ["max_tokens", "433", ...words]) expect(why).toContain(w);
  });

  it("T2+T3 cut off, then a failure that is no cut-off: the room doubles once and then stays", async () => {
    const asked = answers(PROSE_CUT, PROSE_ENDED, GOOD);
    await expect(ask()).resolves.toMatchObject({ input: { x: "ok" } });
    expect(asked).toEqual([N, 2 * N, 2 * N]);
  });
});

describe("T3: no cut-off, no doubling", () => {
  it("T3 no tool call with end_turn: the next request has the same max_tokens", async () => {
    const asked = answers(PROSE_ENDED, GOOD);
    await expect(ask()).resolves.toMatchObject({ input: { x: "ok" } });
    expect(asked).toEqual([N, N]);
  });

  it("T3 a tool call with {} that was not cut off is returned, not retried", async () => {
    const asked = answers({ input: {}, stop: "tool_use" }, GOOD);
    await expect(ask()).resolves.toMatchObject({ input: {}, stop: "tool_use" });
    expect(asked).toEqual([N]);
  });

  it("T3 a usable tool call is returned even when the stop_reason is max_tokens", async () => {
    const asked = answers({ input: { x: "partly" }, stop: "max_tokens" }, GOOD);
    await expect(ask()).resolves.toMatchObject({ input: { x: "partly" } });
    expect(asked).toEqual([N]);
  });
});

describe("T4: the number of attempts is unchanged", () => {
  it("T4 a good first answer makes one request", async () => {
    const asked = answers(GOOD);
    await ask();
    expect(asked).toEqual([N]);
  });

  it("T4 three failures that are no cut-off: three requests of the same size, then an error", async () => {
    const asked = answers(PROSE_ENDED);
    await expect(ask()).rejects.toThrow("no tool call in the answer");
    expect(asked).toEqual([N, N, N]);
  });
});

describe("T5: a retried attempt is paid for the same way, cut off or not", () => {
  // end_turn is how a retry is counted today: the run's meter has every attempt, the returned cost the last one.
  it.each(["end_turn", "max_tokens"])("T5 first answer unusable (%s): the meter has both attempts, the result the second", async (stop) => {
    const first = { input_tokens: 1000, output_tokens: 400 };
    const second = { input_tokens: 10, output_tokens: 20 };
    answers({ text: "hm", stop, inTok: first.input_tokens, outTok: first.output_tokens }, { ...GOOD, inTok: second.input_tokens, outTok: second.output_tokens });
    await new Promise((r) => setTimeout(r, 20)); // let earlier tests' calls finish being metered
    const before = { ...usageSession() };
    const r = await ask();
    // the meter reads the answer on the side, a moment after the call returns
    await vi.waitFor(() => expect(usageSession().calls - before.calls).toBe(2));
    const after = usageSession();
    const model = "claude-haiku-5-5";
    expect(after.cost - before.cost).toBeCloseTo(costOf(model, first) + costOf(model, second), 10);
    expect(after.inTok - before.inTok).toBe(first.input_tokens + second.input_tokens);
    expect(after.outTok - before.outTok).toBe(first.output_tokens + second.output_tokens);
    expect(r.usd).toBeCloseTo(costOf(model, second), 10);
    expect(r.usage).toEqual(second);
  });
});
