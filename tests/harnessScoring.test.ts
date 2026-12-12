// W5: the paid fake student must score real sessions. Its model door (evals/student/ai.ts) and its judge
// (evals/student/judge.ts), run with a stand-in Anthropic API: no network, no paid calls.
//
// What CI showed (student-eval runs 48941436798, 48731630350, 48660330199, Dec 10-12, claude-haiku-5-5): most
// scenarios end "HARNESS: the judge failed / the student model failed: AI call failed: no tool call in the
// answer" (an HTTP 200 with no tool call), and the rest are judged "1/10: (no reason given)" (a tool call
// with no score) or "10/10 -> (no reason given)" (a score with no reason). The gateway already turns the forced
// tool choice into auto (src/main/gateway.ts safeToolChoice), so a forced choice is not what reaches the API.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown> };
type Reply = { content: Block[]; stop_reason?: string };
/** The stand-in Messages API: gets the body exactly as the real gateway would send it. */
const api = vi.hoisted(() => ({ reply: null as null | ((body: Record<string, unknown>, n: number) => Reply | Response), calls: [] as Record<string, unknown>[] }));

vi.mock("../src/main/gateway", async (orig) => {
  const real = await orig<typeof import("../src/main/gateway")>();
  return {
    ...real,
    // the gateway's own rewrite of the request (forced tool choice -> auto + a rule), then the stand-in model
    anthropic: async (body: Record<string, unknown>) => {
      const sent = real.safeToolChoice(body);
      api.calls.push(sent);
      const r = api.reply!(sent, api.calls.length);
      if (r instanceof Response) return r;
      return new Response(JSON.stringify({ ...r, usage: { input_tokens: 100, output_tokens: 20 } }), { status: 200, headers: { "content-type": "application/json" } });
    },
  };
});

import { realModel } from "../evals/student/ai";
import { judge, judgePrompt } from "../evals/student/judge";
import { runScenario, type RunDeps } from "../evals/student/runner";
import { Budget, meter } from "../evals/student/budget";
import type { ModelCall, MiloTurn, Scenario, TurnRecord } from "../evals/student/types";

const VERDICT = {
  name: "verdict",
  description: "Score how well the student got what they asked for.",
  input_schema: { type: "object", properties: { score: { type: "integer" }, reason: { type: "string" } }, required: ["score", "reason"] },
};
const ask = { system: "You grade a chat.", user: "Score it.", tool: VERDICT, maxTokens: 200 };
const forced = (b: Record<string, unknown>) => ["tool", "any"].includes(String((b.tool_choice as { type?: string } | undefined)?.type));
const refuseForced = () => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "tool_choice forcing a tool is not supported for this model" } }), { status: 400 });

beforeEach(() => {
  api.calls.length = 0;
  api.reply = null;
});

describe("W5 harness model door (evals/student/ai.ts realModel)", () => {
  it("guard (passes today): the newest model refuses a forced tool choice and answers with the tool when it is optional", async () => {
    // proves the forced choice is not what broke CI: the gateway already sends auto
    api.reply = (b) => (forced(b) ? refuseForced() : { content: [{ type: "tool_use", name: "verdict", input: { score: 8, reason: "listed both" } }], stop_reason: "tool_use" });
    const r = await realModel("claude-haiku-5-5")(ask);
    expect(r.input).toEqual({ score: 8, reason: "listed both" });
  });

  it("a model that ignores the tool and answers in plain JSON text still gives the structured answer (CI: 'no tool call in the answer')", async () => {
    api.reply = (b) => (forced(b) ? refuseForced() : { content: [{ type: "text", text: 'Here is my verdict:\n```json\n{"score": 8, "reason": "Listed both things due this week."}\n```' }], stop_reason: "end_turn" });
    const r = await realModel("claude-haiku-5-5")(ask);
    expect(Number(r.input.score)).toBe(8);
    expect(String(r.input.reason)).toMatch(/listed both/i);
  });

  it("a tool call cut off before its required fields is never taken as the answer (CI: '10/10 -> (no reason given)', '1/10 (no reason given)')", async () => {
    // first answer: some thinking out loud, then a tool call the token limit cut short; the next try is whole
    api.reply = (b, n) =>
      forced(b)
        ? refuseForced()
        : n === 1
          ? { content: [{ type: "text", text: "Looking at this chat, Milo listed the lab report and the essay. " }, { type: "tool_use", name: "verdict", input: { score: 9 } }], stop_reason: "max_tokens" }
          : { content: [{ type: "tool_use", name: "verdict", input: { score: 9, reason: "listed what's due" } }], stop_reason: "tool_use" };
    const r = await realModel("claude-haiku-5-5")(ask);
    expect(r.input).toMatchObject({ score: 9, reason: "listed what's due" });
  });
});

// ---------- the judge ----------
const SC: Scenario = { id: "w5-due", goal: "find what's due this week", opener: "whats due", start: { d2l: "/d2l/home" }, expect: {}, success: "lists what's due", turnSecs: 5 };
const turns: TurnRecord[] = [{ student: "whats due", milo: { said: "Lab 4 is due today and Essay 2 tomorrow.", shown: [], route: "test", artifacts: [] as never[], ms: 900 } }];
const judgeSays = (input: Record<string, unknown>): ModelCall => async () => ({ input, usage: { input_tokens: 100, output_tokens: 20 }, usd: 0.001 });

describe("W5 judge reads the score it was given (evals/student/judge.ts)", () => {
  it("guard (passes today): a score sent as a string ('8') is 8", async () => {
    expect((await judge(judgeSays({ score: "8", reason: "listed both" }), SC, turns)).score).toBe(8);
  });
  it("a verdict wrapped in a JSON string under the tool's name is 8, not 1", async () => {
    expect((await judge(judgeSays({ verdict: '{"score": 8, "reason": "listed both"}' }), SC, turns)).score).toBe(8);
  });
  it("a verdict nested under the tool's name is 8, not 1", async () => {
    expect((await judge(judgeSays({ verdict: { score: 8, reason: "listed both" } }), SC, turns)).score).toBe(8);
  });
});

/** The runner with a stub D2L (no writes), a one-turn chat and the given judge. */
function deps(j: ModelCall): RunDeps {
  const m = meter();
  const reply: MiloTurn = { said: "Lab 4 is due today and Essay 2 tomorrow.", shown: [], route: "test", artifacts: [], ms: 900 };
  return {
    d2l: { url: "http://127.0.0.1:1", close: async () => {}, state: () => ({}), events: () => [] },
    open: async () => ({ milo: { turn: async () => reply }, view: async () => ({ url: "x", title: "Homepage", text: "" }), close: async () => {} }),
    student: judgeSays({ done: true, message: "" }),
    judge: j,
    budget: new Budget({ maxUsd: 2, maxCalls: 400, maxTurns: 8, maxMinutes: 25 }, m.read),
    log: () => {},
  };
}

describe("W5 a judge reply with no usable score is a HARNESS error, never a 1/10 student failure", () => {
  for (const [what, input] of [
    ["no score at all", {}],
    ["only a reason", { reason: "Milo listed both" }],
    ["a score that isn't a number", { score: "great", reason: "Milo listed both" }],
  ] as const) {
    it(`${what}: HARNESS, no JUDGE line, no score`, async () => {
      const r = await runScenario(SC, deps(judgeSays(input as Record<string, unknown>)));
      const labels = r.failures.map((f) => f.label);
      expect(labels).toContain("HARNESS");
      expect(labels).not.toContain("JUDGE");
      expect(r.judge).toBeNull();
    });
  }
});

describe("W5 the judge can grade tutoring (light)", () => {
  it("for a learn-it-myself scenario, the judge is given tutor criteria and is not told to ignore how Milo tutors", () => {
    const tutor = {
      ...SC,
      id: "w5-teach-3",
      goal: "learn how to do problem 3 myself (not just get the answer)",
      success: "I can do a problem like 3 on my own afterwards", // (no rubric words here: they must come from the judge's own instructions)
      tutor: true, // a possible explicit marker; the builder may pick another (the goal alone says it is tutoring)
    } as Scenario;
    const { system, user } = judgePrompt(tutor, turns);
    const all = `${system}\n${user}`;
    expect(all).not.toMatch(/not your own idea of how a tutor should act/i);
    expect(all).toMatch(/check(s|ing)? (the student'?s |their )?understanding/i);
    expect(all).toMatch(/one (idea|step) at a time/i);
    expect(all).toMatch(/(different|new) (way|approach)/i);
  });
});
