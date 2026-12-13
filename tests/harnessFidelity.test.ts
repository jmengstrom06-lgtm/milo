// W5 round 2 (PR #179 review): the paid fake-student harness must test the app the student would really use,
// and must score what it can score. Five gaps the review found, each a behavior test here:
//   1. the student's "done" turn ({ done: true } with no message) is an answer, not a cut-off reply to retry;
//   2. a judge that keeps giving a real score with no reason is scored on the last try, never a HARNESS error;
//   3. the chat history sent during a lesson is the app's (App.tsx chatHistory + lessonQuestionNote): the lesson's
//      spoken lines are never in it;
//   4. the calculator check runs in the headless Milo exactly where the app runs it (src/main/main.ts lookFull /
//      the fast look's finish, and milo:part-do), through the app's own code (checkMath + the runMath worker);
//   5. "look at problem 3" (homework, no teach / do said) asks "teach it, or do it?" first, like the app
//      (App.tsx routeNow look case -> handleThis -> askTeachOrDo), and the lesson starts once they choose.
// The AI is stubbed (no network, no paid calls). The calculator is the real sandbox worker.
import { beforeEach, describe, expect, it, vi } from "vitest";

// ---------- the stand-in Messages API (harness model door) ----------
type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown> };
type Reply = { content: Block[]; stop_reason?: string };
const api = vi.hoisted(() => ({ reply: null as null | ((body: Record<string, unknown>, n: number) => Reply | Response), calls: [] as Record<string, unknown>[] }));

vi.mock("../src/main/gateway", async (orig) => {
  const real = await orig<typeof import("../src/main/gateway")>();
  return {
    ...real,
    anthropic: async (body: Record<string, unknown>) => {
      const sent = real.safeToolChoice(body);
      api.calls.push(sent);
      if (!api.reply) return new Response(JSON.stringify({ type: "error", error: { type: "api_error", message: "no network in tests" } }), { status: 400 });
      const r = api.reply(sent, api.calls.length);
      if (r instanceof Response) return r;
      return new Response(JSON.stringify({ ...r, usage: { input_tokens: 100, output_tokens: 20 } }), { status: 200, headers: { "content-type": "application/json" } });
    },
  };
});

// ---------- Milo's AI (headless lesson), stubbed ----------
type Hist = { role: string; content: string }[];
type ToolReply = { ok: true; data: { code: string; checkable: boolean } } | { ok: false; text: string };
const ai = vi.hoisted(() => ({
  route: (_text: string): Record<string, unknown> => ({ kind: "chat" }),
  teach: [] as { mode: string; request: string; hints: Record<string, unknown> }[],
  lessonFor: null as null | ((mode: string, request: string, hints: Record<string, unknown>) => unknown),
  chats: [] as { role: string; content: string }[][],
  doPart: [] as { part: string; problem: string }[],
  /** The calculator check's AI step (src/main/mathcheck.ts checkMath -> callTool "compute"): the code it writes. */
  compute: (_text: string): ToolReply => ({ ok: false, text: "unset" }),
  computeAsks: [] as string[],
}));

vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  return {
    ...real,
    classify: async (text: string) => ai.route(text),
    askMilo: async (h: Hist) => (ai.chats.push(h.map((m) => ({ role: m.role, content: String(m.content) }))), { ok: true, text: "CHAT ANSWER" }),
    teachFromScreen: async (_b64: string, _size: unknown, mode: string, request: string, hints: Record<string, unknown> = {}) => {
      ai.teach.push({ mode, request, hints });
      return { ok: true, data: ai.lessonFor ? ai.lessonFor(mode, request, hints) : LESSON };
    },
    doPartFromText: async (a: { part: string; problem: string }) => (ai.doPart.push(a), { ok: true, data: { ok: true, steps: [{ say: PART_B_LINE, write: "h = 20.4 m" }], answer: "20.4 m" } }),
    checkAnswer: async () => ({ ok: true, data: { correct: true, feedback: "Right." } }),
    callTool: async (body: { messages?: { content?: unknown }[] }, name: string) => {
      if (name !== "compute") return { ok: false, text: "no network in tests" };
      const c = body.messages?.[0]?.content;
      const text = Array.isArray(c) ? c.map((x: { text?: string }) => x?.text ?? "").join("\n") : String(c ?? "");
      ai.computeAsks.push(text);
      return ai.compute(text);
    },
  };
});
vi.mock("../src/main/d2l", async (orig) => ({ ...(await orig<typeof import("../src/main/d2l")>()), courses: async () => [] }));

import { realModel } from "../evals/student/ai";
import { studentTurn } from "../evals/student/agent";
import { judge } from "../evals/student/judge";
import { runScenario, type RunDeps } from "../evals/student/runner";
import { Budget, meter } from "../evals/student/budget";
import { headlessMilo } from "../evals/student/milo";
import { lessonQuestionNote } from "../src/main/lessonDecider";
import { readyLine } from "../src/main/lessonParts";
import type { MiloTurn, Scenario, TurnRecord } from "../evals/student/types";

const forced = (b: Record<string, unknown>) => ["tool", "any"].includes(String((b.tool_choice as { type?: string } | undefined)?.type));
const toolNamed = (b: Record<string, unknown>) => String(((b.tools as { name?: string }[] | undefined) ?? [])[0]?.name ?? "");

// ---------- a recorded three-part problem (what teachFromScreen hands back) ----------
const PROBLEM = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) When does it land?";
const INTRO = "Let's do problem 3.";
const A1 = "Part A: at the very top the ball's speed is zero.";
const A2 = "So the time is 20 over 9.8, about 2.04 seconds.";
const B1 = "Part B: use v squared over 2 g for the height.";
const B2 = "That comes out to about 20.4 meters.";
const C1 = "Part C: it lands after twice the rise time, 4.08 seconds.";
const PART_B_LINE = "Part B done: v squared over 2 g is 20.4 meters.";
const LESSON = {
  found: true,
  target: { x: 100, y: 100, width: 600, height: 300 },
  target_label: "3",
  topic: "Projectile motion",
  intro: INTRO,
  problem_text: PROBLEM,
  steps: [
    { say: A1, write: "v = 0 at the top", part: "a" },
    { say: A2, write: "t = 20/9.8 = 2.04 s", part: "a" },
    { say: B1, write: "h = v²/2g", part: "b" },
    { say: B2, write: "h = 20.4 m", part: "b" },
    { say: C1, write: "t = 4.08 s", part: "c" },
  ],
  parts: [
    { label: "a", starts: "How long until it stops rising?", answer: "2.04 s", x: 100, y: 150, width: 600, height: 60 },
    { label: "b", starts: "How high does it go?", answer: "20.4 m", x: 100, y: 230, width: 600, height: 60 },
    { label: "c", starts: "When does it land?", answer: "4.08 s", x: 100, y: 310, width: 600, height: 60 },
  ],
  answer: "2.04 s; 20.4 m; 4.08 s",
  check_question: "How long would it rise if thrown at 10 m/s?",
  summary: "",
};
/** The same lesson with a slip in part C (the calculator gets 4.08, the lesson says 4.5). */
const SLIP = "Part C: it lands after 4.5 seconds.";
const LESSON_SLIP = { ...LESSON, steps: [...LESSON.steps.slice(0, 4), { say: SLIP, write: "t = 4.5 s", part: "c" }], answer: "2.04 s; 20.4 m; 4.5 s" };

const page = {
  screenshot: async () => Buffer.from("jpeg"),
  url: () => "http://127.0.0.1:1/worksheet",
  title: async () => "Worksheet",
  evaluate: async () => PROBLEM,
  context: () => ({ newPage: async () => page }),
  goto: async () => null,
  mouse: { click: async () => {}, move: async () => {}, wheel: async () => {} },
  keyboard: { press: async () => {}, type: async () => {} },
  waitForTimeout: async () => {},
};
const fresh = () => headlessMilo({ portal: "http://127.0.0.1:1", page: () => page as never });
const router = (map: Record<string, Record<string, unknown>>) => (text: string) => map[text] ?? { kind: "chat" };
const text = (t: { said: string; shown: string[]; artifacts: { text: string }[] }) => [t.said, ...t.shown, ...t.artifacts.map((a) => a.text)].join("\n");

/** The calculator's code for a check (the real sandbox runs it): the lesson's check, or a part's (milo:part-do). */
const isPartCheck = (t: string) => /\nPart [A-Z]{1,2}:\n/.test(t);
const code = (c: string): ToolReply => ({ ok: true, data: { code: c, checkable: true } });
const RIGHT = (t: string) => (isPartCheck(t) ? code("return 20.4;") : code("return [2.04, 20.4, 4.08];"));

beforeEach(() => {
  api.calls.length = 0;
  api.reply = null;
  ai.teach.length = 0;
  ai.chats.length = 0;
  ai.doPart.length = 0;
  ai.computeAsks.length = 0;
  ai.lessonFor = null;
  ai.compute = RIGHT;
  ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" }, "do problem 3 for me": { kind: "look", mode: "do" } });
});

// ===================================================================================================
// 1. the student's "done" turn
// ===================================================================================================
const SC: Scenario = { id: "w5-due", goal: "find what's due this week", opener: "whats due", start: { d2l: "/d2l/home" }, expect: {}, success: "lists what's due", turnSecs: 5 };
const turns: TurnRecord[] = [{ student: "whats due", milo: { said: "Lab 4 is due today and Essay 2 tomorrow.", shown: [], route: "test", artifacts: [] as never[], ms: 900 } }];
const view = { url: "http://127.0.0.1:1/d2l/home", title: "Homepage", text: "Lab 4 due today" };

describe("W5 round 2: the student's 'done' turn is an answer (evals/student/ai.ts with the student_turn tool)", () => {
  it("{ done: true } with no message is taken on the first try (the tool says 'Then message is empty'), never retried", async () => {
    api.reply = (b) => (forced(b) ? new Response("{}", { status: 400 }) : { content: [{ type: "tool_use", name: "student_turn", input: { done: true, why: "got the list" } }], stop_reason: "tool_use" });
    const move = await studentTurn(realModel("claude-haiku-5-5"), SC, turns, view, 1, 8);
    expect(move.done).toBe(true);
    expect(api.calls.length, "a finished student's turn must not be asked again (each retry is a paid call)").toBe(1);
  });

  it("{ done: true } with no message on every try ends the chat as done, never a HARNESS error", async () => {
    api.reply = () => ({ content: [{ type: "tool_use", name: "student_turn", input: { done: true } }], stop_reason: "tool_use" });
    await expect(studentTurn(realModel("claude-haiku-5-5"), SC, turns, view, 1, 8)).resolves.toMatchObject({ done: true, message: "" });
  });

  it("guard (passes today): { done: false } with no message is still asked again (message is needed when not done)", async () => {
    api.reply = (_b, n) => (n === 1 ? { content: [{ type: "tool_use", name: "student_turn", input: { done: false } }], stop_reason: "max_tokens" } : { content: [{ type: "tool_use", name: "student_turn", input: { done: false, message: "what about next week" } }], stop_reason: "tool_use" });
    const move = await studentTurn(realModel("claude-haiku-5-5"), SC, turns, view, 1, 8);
    expect(api.calls.length).toBe(2);
    expect(move).toMatchObject({ done: false, message: "what about next week" });
  });
});

// ===================================================================================================
// 2. a judge with a real score and no reason
// ===================================================================================================
const VERDICT_ONLY_SCORE = (score: number) => (b: Record<string, unknown>) => (toolNamed(b) === "verdict" ? { content: [{ type: "tool_use", name: "verdict", input: { score } }], stop_reason: "tool_use" } : { content: [], stop_reason: "end_turn" });

function deps(): RunDeps {
  const m = meter();
  const reply: MiloTurn = { said: "Lab 4 is due today and Essay 2 tomorrow.", shown: [], route: "test", artifacts: [], ms: 900 };
  return {
    d2l: { url: "http://127.0.0.1:1", close: async () => {}, state: () => ({}), events: () => [] },
    open: async () => ({ milo: { turn: async () => reply }, view: async () => view, close: async () => {} }),
    student: async () => ({ input: { done: true, message: "" }, usage: { input_tokens: 1, output_tokens: 1 }, usd: 0 }),
    judge: realModel("claude-haiku-5-5"),
    budget: new Budget({ maxUsd: 2, maxCalls: 400, maxTurns: 8, maxMinutes: 25 }, m.read),
    log: () => {},
  };
}

describe("W5 round 2: a judge that keeps giving a real score with no reason is scored (evals/student/ai.ts + judge.ts)", () => {
  it("the judge's model door still asks again (it may be cut off), then takes the score on the last try: 3/10, '(no reason given)'", async () => {
    api.reply = VERDICT_ONLY_SCORE(3);
    const j = await judge(realModel("claude-haiku-5-5"), SC, turns);
    expect(j.score).toBe(3);
    expect(j.reason).toBe("(no reason given)");
    expect(api.calls.length, "the first tries are still retried with more room (a cut-off verdict is never the first answer taken)").toBe(3);
  });

  it("the runner scores it (JUDGE 3/10), not HARNESS", async () => {
    api.reply = VERDICT_ONLY_SCORE(3);
    const r = await runScenario(SC, deps());
    const labels = r.failures.map((f) => f.label);
    expect(labels).not.toContain("HARNESS");
    expect(r.judge).toMatchObject({ score: 3, reason: "(no reason given)" });
    expect(r.failures.find((f) => f.label === "JUDGE")?.why).toMatch(/^3\/10/);
  });

  it("guard (passes today): a verdict with no score on every try is still HARNESS (never a made-up score)", async () => {
    api.reply = (b) => (toolNamed(b) === "verdict" ? { content: [{ type: "tool_use", name: "verdict", input: { reason: "Milo listed both" } }], stop_reason: "tool_use" } : { content: [], stop_reason: "end_turn" });
    const r = await runScenario(SC, deps());
    expect(r.failures.map((f) => f.label)).toContain("HARNESS");
    expect(r.judge).toBeNull();
  });
});

// ===================================================================================================
// 3. the chat history during a lesson is the app's
// ===================================================================================================
const LESSON_LINES = [INTRO, A1, A2];

describe("W5 round 2: a question during a lesson sends the app's chat history (App.tsx chatHistory + lessonQuestionNote)", () => {
  beforeEach(() => {
    ai.route = router({
      "teach me problem 3": { kind: "look", mode: "teach" },
      "why is the speed zero at the top?": { kind: "lesson", lesson_action: "question" },
      "and why 9.8?": { kind: "lesson", lesson_action: "question" },
    });
  });

  it("no spoken lesson line is in the history (the app's messages never hold them: he says them, the notebook shows them)", async () => {
    const m = fresh();
    await m.turn("teach me problem 3");
    await m.turn("why is the speed zero at the top?");
    const h = ai.chats.at(-1)!;
    expect(h, "askMilo was called for the lesson question").toBeTruthy();
    const before = h.slice(0, -1).map((x) => x.content).join("\n");
    for (const line of LESSON_LINES) expect(before, `lesson line in the chat history: ${line}`).not.toContain(line);
    expect(h.filter((x) => x.role === "assistant").map((x) => x.content).join("\n")).not.toContain(readyLine("B"));
  });

  it("the question goes as the app sends it: '(We're working on \"topic\" on my screen.)', the words, then the lesson note", async () => {
    const m = fresh();
    await m.turn("teach me problem 3");
    await m.turn("why is the speed zero at the top?");
    const last = ai.chats.at(-1)!.at(-1)!;
    expect(last.role).toBe("user");
    expect(last.content.startsWith(`(We're working on "Projectile motion" on my screen.) why is the speed zero at the top?\n`)).toBe(true);
    const note = lessonQuestionNote({ problem: "3", part: "A", topic: "Projectile motion", lastSaid: "" });
    expect(last.content).toContain(note.slice(0, note.indexOf("You just said")));
  });

  it("a second question carries the first question and its answer (what the app's chat keeps), still no lesson lines", async () => {
    const m = fresh();
    await m.turn("teach me problem 3");
    await m.turn("why is the speed zero at the top?");
    await m.turn("and why 9.8?");
    const h = ai.chats.at(-1)!;
    const before = h.slice(0, -1);
    expect(before.some((x) => x.role === "assistant" && x.content.includes("CHAT ANSWER"))).toBe(true);
    const all = before.map((x) => x.content).join("\n");
    for (const line of LESSON_LINES) expect(all).not.toContain(line);
  });
});

// ===================================================================================================
// 4. the calculator check, through the app's own code
// ===================================================================================================
describe("W5 round 2: the headless Milo runs the app's calculator check (checkMath + runMath, the AI stubbed)", () => {
  it("guard: the stand-in calculator really runs in the sandbox worker and disagrees with the slip", async () => {
    const { checkMath } = await import("../src/main/mathcheck");
    const v = await checkMath(`Projectile motion. ${LESSON_SLIP.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, LESSON_SLIP.answer, undefined, undefined, PROBLEM);
    expect(v).toMatchObject({ status: "mismatch", computed: [2.04, 20.4, 4.08] });
  }, 30_000);

  it("after a lesson: a calculator mismatch re-does the lesson with the computed value (main.ts lookFull), and the corrected answer is shown", async () => {
    ai.lessonFor = (_m, request) => (/calculator check/i.test(request) ? LESSON : LESSON_SLIP);
    const t = await fresh().turn("do problem 3 for me");
    expect(ai.computeAsks.length, "the lesson's answer was never checked").toBeGreaterThan(0);
    expect(ai.teach.length).toBe(2);
    expect(ai.teach[1].request).toMatch(/calculator check/i);
    expect(ai.teach[1].request).toContain("4.08");
    expect(text(t)).toContain("2.04 s; 20.4 m; 4.08 s");
    expect(t.shown.join("\n")).not.toContain("4.5 s; ");
  }, 30_000);

  it("after a lesson: a mismatch the redo doesn't fix is flagged in the lesson ('Heads up: my calculator check got ...')", async () => {
    ai.lessonFor = () => LESSON_SLIP;
    const t = await fresh().turn("do problem 3 for me");
    // the app's line for this lesson (main.ts lookStreamed -> src/main/mathFlow.ts checkStreamedMath, #180's
    // part-by-part mathNote), built with the app's own code so this pin follows the app's wording
    const { checkStreamedMath } = await import("../src/main/mathFlow");
    const app = await checkStreamedMath(LESSON_SLIP as never, "do problem 3 for me", undefined, async () => ({ ok: true as const, data: LESSON_SLIP as never }));
    const note = app.extra.at(-1)!;
    // #180: the wrong part is named with the calculator's value for it (part c: about 4.08, never the lesson's 4.5)
    const m = /^Heads up: my calculator check got (\d+(?:\.\d+)?) for part c, which doesn't match\. Check part c before you use it\.$/.exec(note.say);
    expect(m, `the app's line: ${note.say}`).toBeTruthy();
    expect(Math.abs(Number(m![1]) - 4.08)).toBeLessThan(0.05);
    expect(t.said).toContain(note.say);
    expect(text(t)).toContain(note.write);
  }, 30_000);

  it("after a lesson: a check that can't run is said ('couldn't double-check'), never a silent pass", async () => {
    ai.compute = () => ({ ok: false, text: "timed out" });
    const t = await fresh().turn("do problem 3 for me");
    expect(text(t)).toMatch(/couldn'?t double-check this answer/i);
  }, 30_000);

  it("do part B: a calculator mismatch on the part's answer falls back to a full look at the page (milo:part-do -> fromPage)", async () => {
    ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" }, "do part b for me": { kind: "lesson", lesson_action: "do_it", part: "b" } });
    ai.compute = (t) => (isPartCheck(t) ? code("return 99;") : RIGHT(t));
    const m = fresh();
    await m.turn("teach me problem 3");
    const looks = ai.teach.length;
    const t = await m.turn("do part b for me");
    expect(ai.doPart.length).toBe(1);
    expect(ai.computeAsks.some(isPartCheck), "the part's answer was never checked").toBe(true);
    expect(ai.teach.length, "a part whose answer failed the check is looked at again the full way").toBe(looks + 1);
    expect(ai.teach.at(-1)!.mode).toBe("do");
    expect(t.said).not.toContain(PART_B_LINE); // the unchecked answer is never said
  }, 30_000);

  it("do part B: a part check that can't run adds the app's line ('couldn't double-check that one ... check the last number yourself')", async () => {
    ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" }, "do part b for me": { kind: "lesson", lesson_action: "do_it", part: "b" } });
    ai.compute = (t) => (isPartCheck(t) ? { ok: false, text: "timed out" } : RIGHT(t));
    const m = fresh();
    await m.turn("teach me problem 3");
    const t = await m.turn("do part b for me");
    expect(t.said).toContain(PART_B_LINE);
    expect(t.said).toContain("I couldn't double-check that one with my calculator, so check the last number yourself.");
  }, 30_000);

  it("guard: a lesson the calculator agrees with is taught as it came (one look, no extra lines)", async () => {
    const t = await fresh().turn("teach me problem 3");
    expect(ai.teach.length).toBe(1);
    expect(text(t)).not.toMatch(/calculator|double-check/i);
  }, 30_000);
});

// ===================================================================================================
// 5. "teach it, or do it?" first, when they didn't say how
// ===================================================================================================
describe("W5 round 2: homework with no teach / do said gets the app's question first (App.tsx look case -> handleThis)", () => {
  beforeEach(() => {
    ai.route = router({ "look at problem 3": { kind: "look", mode: "teach" }, "teach me problem 3": { kind: "look", mode: "teach" } });
  });

  it("'look at problem 3': he asks 'teach it, or do it and show my work?' and starts no lesson yet (the lesson waits for the answer)", async () => {
    const t = await fresh().turn("look at problem 3");
    expect(t.said).toMatch(/teach it, or do it and show my work\?/i);
    expect(ai.teach.length, "the lesson (the expensive call) starts only once they answer").toBe(0);
  });

  it("then 'teach it': the lesson for 'look at problem 3' in teach mode, part A first", async () => {
    const m = fresh();
    await m.turn("look at problem 3");
    const t = await m.turn("teach it");
    expect(ai.teach.map((x) => [x.mode, x.request])).toEqual([["teach", "look at problem 3"]]);
    expect(text(t)).toContain(A1);
    expect(text(t)).not.toContain(B1);
  });

  it("then 'do it and show your work': the lesson for 'look at problem 3' in do mode", async () => {
    const m = fresh();
    await m.turn("look at problem 3");
    await m.turn("do it and show your work");
    expect(ai.teach.map((x) => [x.mode, x.request])).toEqual([["do", "look at problem 3"]]);
  });

  it("guard (passes today): 'teach me problem 3' said how, so he teaches at once", async () => {
    const t = await fresh().turn("teach me problem 3");
    expect(ai.teach.length).toBe(1);
    expect(text(t)).toContain(A1);
  });
});
