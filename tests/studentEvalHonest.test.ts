// The real-AI student and crowd suites must never score a broken AI answer as a real result. A verdict with no
// score is not a "1/10", a turn with no message and no done:true is not "done", and the error says what came
// back. Runs the real harness code with fetch stubbed (no real AI, no network).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { studentTurn } from "../evals/student/agent";
import { realModel } from "../evals/student/ai";
import { Budget } from "../evals/student/budget";
import { judge } from "../evals/student/judge";
import { runAll, type RunDeps, type Session } from "../evals/student/runner";
import type { MiloTurn, ModelCall, PageView, Scenario, TurnRecord } from "../evals/student/types";

const S: Scenario = {
  id: "test-honest",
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

type Block = Record<string, unknown>;
/** The AI's next answers: these content blocks ("tool" = a call of whatever tool was asked for, with this input). */
function answer(content: Block[] | { tool: unknown }, stop: string, outTok = 20) {
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    if (!String(url).startsWith("https://api.anthropic.com/")) throw new Error(`no network in tests: ${url}`);
    const name = (JSON.parse(init.body) as { tools: { name: string }[] }).tools[0].name;
    const blocks = Array.isArray(content) ? content : [{ type: "tool_use", id: "t1", name, input: content.tool }];
    return new Response(JSON.stringify({ content: blocks, stop_reason: stop, usage: { input_tokens: 10, output_tokens: outTok } }), { status: 200, headers: { "content-type": "application/json" } });
  });
}

const runJudge = () => judge(realModel(), S, TURNS);
const runStudent = () => studentTurn(realModel(), S, TURNS, PAGE, 1, 8);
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
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const STOPS = ["max_tokens", "tool_use"];
const NO_SCORE: [string, Block][] = [
  ["{}", {}],
  ["a reason only", { reason: "x" }],
  ["score null", { score: null }],
  ["score 'n/a'", { score: "n/a" }],
];
const NO_TURN: [string, Block][] = [
  ["{}", {}],
  ["done:false only", { done: false }],
];
const cases = (list: [string, Block][]) => list.flatMap(([name, input]) => STOPS.map((stop) => ({ name, input, stop })));

describe("R1: a verdict with no score is not a verdict", () => {
  it.each(cases(NO_SCORE))("R1 judge rejects a verdict of $name (stop_reason $stop)", async ({ input, stop }) => {
    answer({ tool: input }, stop);
    await expect(runJudge()).rejects.toThrow();
  });

  it("R1 through the runner: a HARNESS line, never a JUDGE score", async () => {
    answer({ tool: {} }, "max_tokens", 200);
    const lines: string[] = [];
    const none = { usd: 0, calls: 0, inTok: 0, outTok: 0 };
    const deps: RunDeps = {
      d2l: { url: "http://fake", events: () => [] } as unknown as RunDeps["d2l"],
      open: async (): Promise<Session> => ({ milo: { turn: async () => MILO }, view: async () => PAGE, close: async () => {} }),
      student: (async () => ({ input: { done: true, message: "" }, usage: {}, usd: 0 })) as ModelCall,
      judge: realModel(),
      budget: new Budget({ maxUsd: 2, maxCalls: 400, maxTurns: 8, maxMinutes: 25 }, () => none),
      log: (l) => lines.push(l),
    };
    const [r] = await runAll([S], deps);
    expect(r.turns).toHaveLength(1);
    expect(r.judge).toBeNull();
    expect(r.failures.map((f) => f.label)).toEqual(["HARNESS"]);
    expect(r.failures[0].why).toMatch(/^the judge failed: /);
    expect(lines.join("\n")).toContain("HARNESS");
    expect(lines.join("\n")).not.toMatch(/JUDGE|\d+\/10/);
  });
});

describe("R2: a real verdict is scored as before", () => {
  it("R2 keeps the score and the reason", async () => {
    answer({ tool: { score: 7, reason: "listed what's due" } }, "tool_use");
    await expect(runJudge()).resolves.toMatchObject({ score: 7, reason: "listed what's due" });
  });

  it("R2 a score with no reason still counts", async () => {
    answer({ tool: { score: 9 } }, "max_tokens");
    await expect(runJudge()).resolves.toMatchObject({ score: 9 });
  });

  it.each([
    [15, 10],
    [0, 1],
    [-3, 1],
  ])("R2 clamps a score of %i to %i", async (given, scored) => {
    answer({ tool: { score: given, reason: "r" } }, "tool_use");
    await expect(runJudge()).resolves.toMatchObject({ score: scored });
  });
});

describe("R3: no message and no done:true is not a turn", () => {
  it.each(cases(NO_TURN))("R3 studentTurn rejects $name (stop_reason $stop)", async ({ input, stop }) => {
    answer({ tool: input }, stop);
    await expect(runStudent()).rejects.toThrow();
  });
});

describe("R4: a real turn works as before", () => {
  it("R4 done:true with no message ends the chat", async () => {
    answer({ tool: { done: true } }, "tool_use");
    await expect(runStudent()).resolves.toMatchObject({ done: true, message: "" });
  });

  it("R4 a message is typed to Milo", async () => {
    answer({ tool: { message: "hi", done: false } }, "tool_use");
    await expect(runStudent()).resolves.toMatchObject({ done: false, message: "hi" });
  });
});

const CALLS: [string, () => Promise<unknown>][] = [
  ["judge", runJudge],
  ["student", runStudent],
];

describe("R5: the error says what came back", () => {
  it.each(CALLS)("R5 %s, prose only: no tool call, the stop_reason and the output tokens", async (_who, call) => {
    answer([{ type: "text", text: "9/10" }], "max_tokens", 187);
    const why = await failure(call());
    expect(why).toContain("no tool call in the answer");
    expect(why).toContain("max_tokens");
    expect(why).toContain("187");
  });

  it.each(CALLS)("R5 %s, empty answer: a different stop_reason and token count are reported too", async (_who, call) => {
    answer([], "end_turn", 43);
    const why = await failure(call());
    expect(why).toContain("no tool call in the answer");
    expect(why).toContain("end_turn");
    expect(why).toContain("43");
  });

  it.each(CALLS)("R5 %s, a tool call with {}: the stop_reason and the output tokens", async (_who, call) => {
    answer({ tool: {} }, "max_tokens", 187);
    const why = await failure(call());
    expect(why).toContain("max_tokens");
    expect(why).toContain("187");
  });
});
