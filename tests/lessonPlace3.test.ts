// W2 round 3 (PR #181, review of c0f1840: "Do not merge"). Behavior tests, run through the real code (no AI, no
// clock, no screen). The direction ("master" rule): one AI judge decides what a reply means; code only keeps out
// what is surely not an answer and holds the rules of the wait. Each group says what was wrong and the contract.
//   B1  A wrong grade leaves ONE more spoken try. A right grade, a second wrong grade, giving up, a new lesson or any
//       lesson move ends the wait. The lesson's own finish (and "skip ahead") arms it.
//   B2  With an answer key, a real wrong answer in words ("SUMIF", "slippery slope", "felsic") is still graded: a
//       short reply that is not never-answer talk or room talk is a candidate answer and goes to the grader, and the
//       grader may say "that wasn't an answer" (not_an_answer): then no grade, and the wait stays.
//   S1  A fill that was stopped or closed says nothing more ("Still working on it." after a stop).
//   S2  One fill per part across BOTH roads (the run's own fill and the app's "next"): one request, one line.
//   S4  The wait starts only from the lesson's own finish, never from any said line that starts "Your turn".
//   S5  "Skip ahead" on a finished teach lesson with a check question arms the wait (same event as finish).
//   S6  "no idea", "no clue", "I'm not sure", "not sure", "I don't know how", "pass" = gives up -> a new explanation.
//   S7  Number words printed in the problem are printed ("nineteen years"); "go to 19", "jump to 19", "skip to 19",
//       "let's do twenty two" are jumps; "problem 3.5" is never problem 3.
//   S8  "2850?" while he waits is an answer on both roads; "is it 2850?" stays a question.
//   S9  While a part is filled, a line at least every 8 s until the 20 s timeout (7 s, ~14 s).
//   S10 A part filled in teach mode never shows its hidden answer (unless that number is printed in the problem).
//   Nit "Ready for part C?" comes before "Let me work out part C."; a no-name "it's 5 o'clock" is not graded.
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem.
//
// CONTRACTS the fix must expose (see the report for the full list):
//   lessonDecider:
//     - NO_WAIT: AnswerWait, and answerWait(prev: AnswerWait, ev: WaitEvent): AnswerWait. AnswerWait has `on`
//       (he is waiting on the student's answer). WaitEvent =
//         { kind: "start" }                                   a new lesson: off
//         { kind: "finish"; mode; check: boolean; section?: boolean }   the lesson's finish() or skipAhead():
//                                                             on only for teach/help with a check question, not a section
//         { kind: "graded"; correct: boolean }                right: off. wrong: on for ONE more try, then off
//         { kind: "gave_up" } | { kind: "move" }              off (move = nav, replay, resume, start over)
//         { kind: "said"; text }                              never changes it ("Your turn." from the Study deck too)
//     - afterCheck(prev: AnswerWait, r: { correct; feedback; not_an_answer? }) -> { wait, graded, say, offerHelp }:
//       what the app does with the grader's reply (App.onFeedback uses it).
//   brain: CHECK_TOOL has a boolean `not_an_answer`; checkAnswer hands it back. doPartFromText in teach mode drops
//     (or refills) a step that shows the part's hidden answer when that number is not printed in the problem.
//   lessonParts: fillAloud(label, fill, { say, mood, alive? }): nothing more is said once alive() is false; nudges
//     at 7 s and ~14 s. PartSession.fill(part): the one fill per part, shared by runParts and the app's nav.
import { afterEach, describe, expect, it, vi } from "vitest";

// ---- the AI, stubbed: every request is kept; it answers with the tool asked for, from a queue -----------------
const ai = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[], queue: [] as Record<string, unknown>[] }));
vi.mock("../src/main/gateway", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    anthropic: async (body: Record<string, unknown>) => {
      ai.sent.push(body);
      const tools = (body.tools as { name: string }[] | undefined) ?? [];
      const name = (body.tool_choice as { name?: string } | undefined)?.name ?? tools[0]?.name ?? "tool";
      const input = ai.queue.length > 1 ? ai.queue.shift()! : (ai.queue[0] ?? { ok: true });
      return new Response(JSON.stringify({ content: [{ type: "tool_use", id: "t1", name, input }] }), { status: 200, headers: { "content-type": "application/json" } });
    },
    limitText: async () => null,
  };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { parse } from "../src/renderer/commands";
import * as LD from "../src/main/lessonDecider";
import { decideLesson, givesUp, otherProblem, type LessonState, type RouteSeen } from "../src/main/lessonDecider";
import * as LP from "../src/main/lessonParts";
import { BoxDirector, PartSession, planLesson, runParts, type PBox, type PStep } from "../src/main/lessonParts";
import * as brain from "../src/main/brain";

afterEach(() => {
  vi.useRealTimers();
  ai.sent.length = 0;
  ai.queue.length = 0;
});

// ---- fixtures -----------------------------------------------------------------------------------------------
const WHOLE: PBox = { x: 0, y: 80, width: 640, height: 600 };
const PART_BOX = (i: number): PBox => ({ x: 10, y: 100 + i * 60, width: 600, height: 50 });
const prob = (id: string): SpringProblem => {
  const p = springProblems.find((q) => q.id === id);
  if (!p) throw new Error(`no spring problem ${id}`);
  if (p.held) throw new Error(`${id} is held: release gate only, never used for tests like these`);
  return p;
};
const pageText = (p: SpringProblem) =>
  `${p.number}. ${p.title}. ${p.text}${p.table ? "\n" + p.table.map((r) => r.join(" ")).join("\n") : ""}\n${p.parts.map((x) => `${x.label}. ${x.ask}`).join("\n")}`;
const ansOf = (x: SpringProblem["parts"][number]) => ("answer" in x ? String(x.answer) : "");
const rawParts = (p: SpringProblem) => p.parts.map((x, i) => ({ label: x.label, starts: x.ask.split(" ").slice(0, 4).join(" "), answer: ansOf(x), box: PART_BOX(i) }));
/** Two plain lines per part (no numbers in them), except the parts in `skip`. */
const linesFor = (p: SpringProblem, skip: string[] = []): PStep[] =>
  p.parts.filter((x) => !skip.includes(x.label)).flatMap((x) => [0, 1].map((k) => ({ part: x.label, say: `Part ${x.label}, ${k ? "then the method" : "first the setup"}.`, write: `${x.label}${k ? "ii" : "i"}` })));
const planOf = (p: SpringProblem, steps = linesFor(p)) => planLesson({ steps, problem_text: pageText(p), target_label: String(p.number) }, WHOLE, rawParts(p));

const ACCT = prob("acct-adjusting"); // #14, a-e ("six months", "$4,750 for a five-day week": d = 2,850)
const MARK = prob("mark-clv"); // #11, a-d
const MPOS = prob("mark-positioning"); // #17, a-c
const INSC_X = prob("insc-excel"); // #4, a-e
const INSC_SQL = prob("insc-sql"); // #9, a-c
const ENGL = prob("engl-rhetorical"); // #2, a-c ("nineteen years")
const ESRC = prob("engl-source"); // #5, a-b
const ETHS = prob("engl-thesis"); // #8, a-b

/** His check question and the lesson's answer, per lesson. */
const KEY = {
  wages: "So what amount of wages should be accrued at December 31? $2,850",
  sumifs: "So which function adds up the amounts for two conditions? SUMIFS",
  fallacy: "So which fallacy is the last sentence? false dilemma",
  sortcol: "So which column in Orders would you sort by to list the newest orders first? OrderDate",
  yesno: "So does a lower churn rate raise CLV? Yes",
  clvdir: "So what happens to CLV when churn falls? It rises",
  segbase: "So which segmentation base is the buyers' age? demographic",
  rock: "So what kind of rock is basalt? mafic",
  purpose: "So what is wrong with the source's purpose? A mattress company profits from it",
  thesis: "So what is the second problem with the thesis? It is vague",
};
/** The decider's view of a finished lesson on this problem, waiting (or not) on his check question. */
const stateOf = (p: SpringProblem | null, awaitingAnswer: boolean, answerKey = "", over: Partial<LessonState> = {}): LessonState =>
  ({
    plan: p ? planOf(p) : planLesson({ steps: [{ say: "First, the setup.", write: "x" }, { say: "Then the method.", write: "y" }] }, WHOLE),
    cur: p ? p.parts.length - 1 : 0,
    waiting: false,
    canResume: false,
    ...(p ? { problemText: pageText(p) } : {}),
    awaitingAnswer,
    ...(awaitingAnswer && answerKey ? { answerKey } : {}),
    ...over,
  }) as LessonState;
/** parse()'s view while his check question waits (a variable: the extra fields are the contract). */
const awaitCtx = (p: SpringProblem | null, answerKey: string) => {
  const ctx = { inLesson: true, awaitingAnswer: true, pendingAsk: false, answerKey, ...(p ? { problemText: pageText(p) } : {}) };
  return ctx;
};

const T = { trusted: true };
const NO_NAME = { trusted: false };
const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };
const CHAT: RouteSeen = { kind: "chat" };
const DOWN: RouteSeen = null;
const ROUTES: [string, RouteSeen][] = [["router: lesson/question", Q], ["router: chat", CHAT], ["router down", DOWN]];

// ---- the wait, as a contract ------------------------------------------------------------------------------------
type AnswerWait = { on: boolean };
type WaitEvent =
  | { kind: "start" }
  | { kind: "finish"; mode: "teach" | "help" | "do"; check: boolean; section?: boolean }
  | { kind: "graded"; correct: boolean }
  | { kind: "gave_up" }
  | { kind: "move" }
  | { kind: "said"; text: string };
type Check = { correct: boolean; feedback: string; not_an_answer?: boolean };
type AfterCheck = { wait: AnswerWait; graded: boolean; say: string; offerHelp: boolean };
const W = LD as unknown as { NO_WAIT?: AnswerWait; answerWait?: (prev: AnswerWait, ev: WaitEvent) => AnswerWait; afterCheck?: (prev: AnswerWait, r: Check) => AfterCheck };
const needWait = () => {
  // contract: lessonDecider exports NO_WAIT and answerWait(prev, ev) (today only awaitingAfter(prev: boolean, ev),
  // which has no second try, starts from any said "Your turn..." line, and is never ended by a lesson move)
  expect(typeof W.answerWait, "lessonDecider.answerWait(prev, ev) is exported").toBe("function");
  expect(W.NO_WAIT, "lessonDecider.NO_WAIT is exported").toBeTruthy();
  expect(W.NO_WAIT!.on).toBe(false);
  return { f: W.answerWait!, none: W.NO_WAIT! };
};
const needAfterCheck = () => {
  expect(typeof W.afterCheck, "lessonDecider.afterCheck(prev, result) is exported").toBe("function");
  return W.afterCheck!;
};
const fold = (evs: WaitEvent[]) => {
  const { f, none } = needWait();
  return evs.reduce((w, ev) => f(w, ev), none);
};
const FINISH: WaitEvent = { kind: "finish", mode: "teach", check: true };
const YOUR_TURN: WaitEvent = { kind: "said", text: "Your turn. What do you get?" };
const WRONG: WaitEvent = { kind: "graded", correct: false };
const RIGHT: WaitEvent = { kind: "graded", correct: true };
const FEEDBACK: WaitEvent = { kind: "said", text: "Not quite. Count the work days from Monday to Wednesday." };

// =================================================================================================================
// B1. One more spoken try after a wrong grade
// =================================================================================================================
describe("B1 after a wrong grade the student gets ONE more spoken try", () => {
  const RETRIES = ["2,850", "I got 2850", "twenty eight fifty", "oh it's 2850"];
  it.each(RETRIES)("finish -> wrong grade -> '%s' is graded (every route)", (t) => {
    const w = fold([FINISH, YOUR_TURN, WRONG, FEEDBACK]);
    // today: the first grade ends the wait, so the second try goes to chat (or "Sorry, I missed that")
    expect(w.on, "a wrong grade re-arms the wait").toBe(true);
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(ACCT, w.on, KEY.wages), rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
  });
  it("a right grade ends it: a short number after it is not graded", () => {
    const w = fold([FINISH, YOUR_TURN, RIGHT, { kind: "said", text: "Nice! That's it." }]);
    expect(w.on).toBe(false);
    for (const [rn, rt] of ROUTES) expect(decideLesson("2850", stateOf(ACCT, w.on, KEY.wages), rt, NO_NAME).do, rn).not.toBe("answer");
  });
  it("a second wrong grade ends it: a third try is not graded", () => {
    const w = fold([FINISH, YOUR_TURN, WRONG, FEEDBACK, WRONG, FEEDBACK]);
    expect(w.on).toBe(false);
    for (const [rn, rt] of ROUTES) expect(decideLesson("2850", stateOf(ACCT, w.on, KEY.wages), rt, NO_NAME).do, rn).not.toBe("answer");
  });
  it.each<[string, WaitEvent]>([
    ["he gave up", { kind: "gave_up" }],
    ["a lesson move (nav, replay, resume)", { kind: "move" }],
    ["a new lesson", { kind: "start" }],
  ])("%s ends it, on the first try and on the retry", (_n, ev) => {
    expect(fold([FINISH, ev]).on).toBe(false);
    expect(fold([FINISH, WRONG, ev]).on).toBe(false);
  });
  it("a new finish after a move arms it again, with a fresh retry", () => {
    expect(fold([FINISH, WRONG, { kind: "move" }, FINISH, WRONG]).on).toBe(true);
  });
  it("afterCheck: right -> off, graded; wrong -> one retry, graded; wrong again -> off and help is offered", () => {
    const after = needAfterCheck();
    const on = fold([FINISH]);
    const right = after(on, { correct: true, feedback: "Nice! 2,850." });
    expect(right).toMatchObject({ graded: true, offerHelp: false });
    expect(right.wait.on).toBe(false);
    expect(right.say).toContain("Nice! 2,850.");
    const w1 = after(on, { correct: false, feedback: "Not quite. Count the days." });
    expect(w1).toMatchObject({ graded: true, offerHelp: false });
    expect(w1.wait.on, "one more try").toBe(true);
    expect(w1.say).toContain("Not quite. Count the days.");
    const w2 = after(w1.wait, { correct: false, feedback: "Still not it." });
    expect(w2.graded).toBe(true);
    expect(w2.wait.on, "two wrong: the wait ends").toBe(false);
    expect(w2.offerHelp, "two wrong: he offers help").toBe(true);
  });
});

// =================================================================================================================
// B2. The AI judges what is an answer: a real wrong answer in words is graded
// =================================================================================================================
describe("B2 with an answer key, a short reply in words is a candidate answer and goes to the grader", () => {
  const CANDIDATES: [string, SpringProblem | null, string][] = [
    ["SUMIF", INSC_X, KEY.sumifs],
    ["COUNTIFS", INSC_X, KEY.sumifs],
    ["VLOOKUP", INSC_X, KEY.sumifs],
    ["IF", INSC_X, KEY.sumifs],
    ["it's VLOOKUP", INSC_X, KEY.sumifs],
    ["sum ifs", INSC_X, KEY.sumifs], // (== SUMIFS once the space is gone)
    ["slippery slope", ENGL, KEY.fallacy],
    ["ad hominem", ENGL, KEY.fallacy],
    ["straw man", ENGL, KEY.fallacy],
    ["yes", MARK, KEY.yesno],
    ["no", MARK, KEY.yesno],
    ["the date", INSC_SQL, KEY.sortcol],
    ["psychographic", MPOS, KEY.segbase],
    ["it goes up", MARK, KEY.clvdir],
    ["felsic", null, KEY.rock],
    ["it's biased", ESRC, KEY.purpose],
    ["it's too broad", ETHS, KEY.thesis],
  ];
  it.each(CANDIDATES.map(([t, p, k]) => [t, p?.id ?? "no problem text", p, k] as const))("'%s' (%s) is an answer for the grader, whatever the router says", (t, _id, p, k) => {
    for (const [rn, rt] of ROUTES) {
      // today: no "real signal" (no digit, no word from the key or the problem), so it goes to chat or "missed"
      expect(decideLesson(t, stateOf(p, true, k), rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
      expect(decideLesson(t, stateOf(p, true, k), rt, T).do, `trusted / ${rn}: ${t}`).toBe("answer");
    }
    expect(parse(t, awaitCtx(p, k)).kind, `parse: ${t}`).toBe("answer");
  });
  it("'sum ifs' reaches the grader as what was said", () => {
    const d = decideLesson("sum ifs", stateOf(INSC_X, true, KEY.sumifs), DOWN, NO_NAME);
    expect(d.do).toBe("answer");
    expect((d as { text?: string }).text ?? "").toMatch(/sum ?ifs/i);
  });

  // ---- guards: never-answer talk and room talk are still never candidates ----
  const NEVER = ["let me think", "thanks", "brb", "mom's calling", "I hate accounting", "Jessica", "hold on let me check", "sorry", "I'm thinking"];
  it.each(NEVER)("guard: '%s' is not a candidate (parse and decider, every route, keyed lessons)", (t) => {
    for (const [p, k] of [[INSC_X, KEY.sumifs], [ENGL, KEY.fallacy], [ACCT, KEY.wages]] as const) {
      expect(parse(t, awaitCtx(p, k)).kind, `${p.id}: ${t}`).not.toBe("answer");
      for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(p, true, k), rt, NO_NAME).do, `${p.id} / ${rn}: ${t}`).not.toBe("answer");
    }
  });
  it("guard: a question and a long line of talk are not candidates", () => {
    for (const t of ["is it VLOOKUP?", "what is a straw man?", "I was thinking about the game last night honestly"]) {
      expect(parse(t, awaitCtx(INSC_X, KEY.sumifs)).kind, t).not.toBe("answer");
      for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(INSC_X, true, KEY.sumifs), rt, NO_NAME).do, `${rn}: ${t}`).not.toBe("answer");
    }
  });
  it("guard: with no check question pending, none of the candidates is an answer", () => {
    for (const [t, p] of CANDIDATES) for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(p, false), rt, NO_NAME).do, `${rn}: ${t}`).not.toBe("answer");
  });
});

describe("B2 the grader may say 'that wasn't an answer': then nothing is graded and the wait stays", () => {
  const lesson = {
    found: true,
    target: null,
    topic: "spreadsheet formulas",
    intro: "",
    steps: [{ say: "Two conditions need a function that takes several criteria.", write: "two criteria" }],
    answer: "SUMIFS",
    check_question: "So which function adds up the amounts for two conditions?",
    summary: "",
  } as unknown as Parameters<typeof brain.checkAnswer>[0];
  it("check_answer has a boolean not_an_answer, and checkAnswer hands it back", async () => {
    ai.queue.push({ correct: false, feedback: "That didn't sound like an answer.", not_an_answer: true });
    const r = await brain.checkAnswer(lesson, "Jessica");
    expect(ai.sent.length).toBeGreaterThan(0);
    const tool = ((ai.sent[0].tools as { name: string; input_schema: { properties: Record<string, { type?: string }> } }[]) ?? []).find((x) => x.name === "check_answer");
    // today: the tool has only correct and feedback, so the AI has no way to say "that wasn't an answer"
    expect(tool?.input_schema.properties.not_an_answer?.type, "check_answer.not_an_answer is a boolean").toBe("boolean");
    expect(r.ok).toBe(true);
    expect((r as { data?: Check }).data?.not_an_answer).toBe(true);
  });
  it("afterCheck with not_an_answer: not graded, nothing graded is said, the wait (and the retry) stays", () => {
    const after = needAfterCheck();
    for (const start of [fold([FINISH]), fold([FINISH, WRONG])]) {
      const r = after(start, { correct: false, feedback: "Not quite. Think about two conditions.", not_an_answer: true });
      expect(r.graded).toBe(false);
      expect(r.offerHelp).toBe(false);
      expect(r.wait.on, "the wait stays").toBe(true);
      expect(r.say).not.toMatch(/not quite|correct|nice|wrong|right/i);
    }
    // ...and a not-answer does not use up the retry: a wrong grade after it still leaves one more try
    const a = after(fold([FINISH]), { correct: false, feedback: "", not_an_answer: true });
    expect(after(a.wait, { correct: false, feedback: "Not quite." }).wait.on).toBe(true);
  });
});

// =================================================================================================================
// S1 / S9. fillAloud: quiet once stopped, and never quiet for more than 8 s while it runs
// =================================================================================================================
type FillHooks = { say: (text: string) => unknown; mood: (m: string) => void; alive?: () => boolean };
const fillAloud = (LP as unknown as { fillAloud?: <T>(label: string, fill: () => Promise<T>, h: FillHooks) => Promise<T> }).fillAloud;
const later = <T,>() => {
  let done!: (v: T) => void;
  const p = new Promise<T>((r) => (done = r));
  return { p, done };
};
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("S1 a fill that was stopped or closed says nothing more", () => {
  it("stop at 3 s: no 'Still working on it.' at 7 s", async () => {
    expect(typeof fillAloud).toBe("function");
    vi.useFakeTimers();
    const said: string[] = [];
    let live = true;
    const work = later<boolean>();
    const run = fillAloud!("C", () => work.p, { say: (t) => void said.push(t), mood: () => {}, alive: () => live });
    await flush();
    expect(said).toEqual(["Let me work out part C."]);
    await vi.advanceTimersByTimeAsync(3000);
    live = false; // "stop", or the lesson was closed
    await vi.advanceTimersByTimeAsync(5000);
    // today: alive is not read, so "Still working on it." is said over a stopped lesson
    expect(said, said.join(" | ")).toEqual(["Let me work out part C."]);
    work.done(false);
    await run.catch(() => {});
  });
  it("guard: alive the whole time, the 7 s line is still said", async () => {
    vi.useFakeTimers();
    const said: string[] = [];
    const work = later<boolean>();
    const run = fillAloud!("C", () => work.p, { say: (t) => void said.push(t), mood: () => {}, alive: () => true });
    await vi.advanceTimersByTimeAsync(7000);
    expect(said[1] ?? "").toMatch(/^still working on it\.?$/i);
    work.done(true);
    await expect(run).resolves.toBe(true);
  });
});

describe("S9 while a part is filled he speaks at least every 8 s until the 20 s timeout", () => {
  it("lines at 0 s, 7 s and about 14 s: no gap over 8 s before 20 s", async () => {
    expect(typeof fillAloud).toBe("function");
    vi.useFakeTimers();
    const at: number[] = [];
    const t0 = Date.now();
    const work = later<boolean>();
    const run = fillAloud!("D", () => work.p, { say: () => void at.push(Date.now() - t0), mood: () => {}, alive: () => true });
    await vi.advanceTimersByTimeAsync(20_000); // (the app's own timeout ends the fill here)
    work.done(false);
    await run.catch(() => {});
    const marks = [...at, 20_000];
    const gaps = marks.slice(1).map((m, i) => m - marks[i]);
    // today: one nudge at 7 s, then 13 s of silence until the timeout
    expect(Math.max(...gaps), `lines at ${at.join(", ")} ms`).toBeLessThanOrEqual(8000);
    expect(at[1]).toBeGreaterThanOrEqual(6000);
    expect(at[1]).toBeLessThanOrEqual(8000);
  });
});

// =================================================================================================================
// S2. One fill per part across both roads
// =================================================================================================================
describe("S2 'next' while part C is being worked out makes no second request, on either road", () => {
  const build = () => {
    const steps = linesFor(ACCT, ["c"]);
    const plan = planOf(ACCT, steps);
    const iC = plan.parts.findIndex((q) => q.label === "C");
    const said: string[] = [];
    const n = { fills: 0 };
    const gate = later<void>();
    const session = new PartSession(plan, steps, WHOLE, "teach", {
      say: async (t, onChunk) => void (said.push(t), onChunk(0)),
      sleep: async () => {},
      alive: () => true,
      interrupted: () => false,
      hush: () => {},
      flow: () => false,
      onStep: () => {},
      onPart: () => {},
      fillPart: async (p) => {
        n.fills++;
        said.push(`Let me work out part ${plan.parts[p].label}.`);
        await gate.p;
        if (!plan.parts[p].steps.length)
          for (const say of ["Part c, two months of six.", "Part c, so two of the six monthly shares."]) {
            plan.parts[p].steps.push(steps.length);
            steps.push({ part: "c", say, write: say });
          }
        plan.order = plan.parts.flatMap((q) => q.steps);
        return true;
      },
    });
    const shared = (session as unknown as { fill?: (p: number) => Promise<boolean> }).fill;
    return { plan, steps, iC, said, n, gate, session, shared };
  };
  it("the run is filling C, then the app's nav asks for C: one fill, one 'Let me work out part C.'", async () => {
    const { iC, said, n, gate, session, shared } = build();
    expect(iC).toBe(2);
    // contract: PartSession.fill(part) is the one fill per part; App's nav calls it instead of its own fillPart
    expect(typeof shared, "PartSession.fill(part) is exposed").toBe("function");
    const run = session.go(iC);
    await flush();
    expect(n.fills).toBe(1);
    const nav = shared!.call(session, iC); // "next" said while it is still being worked out (the App nav road)
    await flush();
    gate.done();
    await Promise.all([run, nav]);
    expect(n.fills, said.join(" | ")).toBe(1);
    expect(said.filter((t) => t === "Let me work out part C.")).toHaveLength(1);
  });
  it("the app's nav is filling C, then the run reaches C: still one fill", async () => {
    const { iC, said, n, gate, session, shared } = build();
    expect(typeof shared, "PartSession.fill(part) is exposed").toBe("function");
    const nav = shared!.call(session, iC);
    await flush();
    const run = session.go(iC);
    await flush();
    gate.done();
    const [, end] = await Promise.all([nav, run]);
    expect(n.fills, said.join(" | ")).toBe(1);
    expect(said.filter((t) => t === "Let me work out part C.")).toHaveLength(1);
    expect(said).toContain("Part c, two months of six.");
    expect(end).toEqual({ end: "waiting", next: iC + 1 });
  });
});

// =================================================================================================================
// S4 / S5. The wait starts only from the lesson's own finish (and skip ahead)
// =================================================================================================================
describe("S4 no said line starts the wait, only the lesson's finish", () => {
  it.each(["Your turn.", "Your turn. What do you get?", "Your turn. Give the last part a shot.", "your turn, flip the card"])("said '%s' does not start it", (text) => {
    // today: awaitingAfter starts the wait from any said line that begins "Your turn" (the Study deck says "Your turn.")
    expect(fold([{ kind: "start" }, { kind: "said", text }]).on, text).toBe(false);
  });
  it("said lines never end it either (an aside, the grade's own words)", () => {
    expect(fold([FINISH, { kind: "said", text: "That's the move!" }, FEEDBACK]).on).toBe(true);
  });
});

describe("S5 the finish event (finish() and skip ahead alike) arms the wait only for a check question in teach or help", () => {
  it("teach or help with a check question: on", () => {
    expect(fold([{ kind: "start" }, { kind: "finish", mode: "teach", check: true }]).on).toBe(true);
    expect(fold([{ kind: "start" }, { kind: "finish", mode: "help", check: true }]).on).toBe(true);
  });
  it("guard: do mode, no check question, or a whole section's wrap-up: off", () => {
    expect(fold([{ kind: "finish", mode: "do", check: true }]).on).toBe(false);
    expect(fold([{ kind: "finish", mode: "teach", check: false }]).on).toBe(false);
    expect(fold([{ kind: "finish", mode: "teach", check: true, section: true }]).on).toBe(false);
  });
});

// =================================================================================================================
// S6. Giving up, in more words
// =================================================================================================================
describe("S6 'no idea', 'not sure', 'pass'... while he waits get a new explanation, on every route", () => {
  const GIVE_UP = ["no idea", "no clue", "I'm not sure", "not sure", "I don't know how", "pass"];
  it.each(GIVE_UP)("'%s' gives up", (t) => {
    // today: norm strips the leading "no" ("no idea" -> "idea"), and the others are not in the list
    expect(givesUp(t), t).toBe(true);
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, `${rn}: ${t}`).toBe("explain_again");
  });
  it("guard: 'I don't know' and 'I give up' still give up; 'no, part c' and 'not yet' do not", () => {
    expect(givesUp("I don't know")).toBe(true);
    expect(givesUp("I give up")).toBe(true);
    expect(givesUp("no, part c")).toBe(false);
    expect(givesUp("not yet")).toBe(false);
  });
});

// =================================================================================================================
// S7. Topic jumps
// =================================================================================================================
describe("S7 a number word printed in the problem is printed; 'go to 19' is a jump", () => {
  it.each([
    [ENGL.id, "what about nineteen", ENGL], // "I have driven a city bus in this town for nineteen years"
    [ACCT.id, "what about six", ACCT], // "six months of printing"
  ] as const)("%s: '%s' stays in the lesson (the number is printed in words)", (_id, t, p) => {
    for (const [rn, rt] of ROUTES) {
      // today: printed numbers are read as digits only, so "nineteen" is taken for problem 19
      expect(decideLesson(t, stateOf(p, false), rt, T).do, `${p.id} / ${rn}: ${t}`).not.toBe("leave");
    }
    expect(otherProblem(t, planOf(p), pageText(p))).toBeNull();
  });
  it.each(["go to 19", "jump to 19", "skip to 19", "let's do twenty two"])("'%s' leaves (19 and 22 are not printed or worked out)", (t) => {
    for (const [rn, rt] of ROUTES) {
      // today: "go to" / "jump to" / "skip to" without "let's", and "do" + a number in words, are not read as asks
      expect(decideLesson(t, stateOf(MARK, false), rt, T).do, `${rn}: ${t}`).toBe("leave");
    }
  });
  it("'what about problem 3.5' is never problem 3", () => {
    // today: the decimal point is dropped, so it names problem 3
    expect(otherProblem("what about problem 3.5", planOf(MARK), pageText(MARK))).not.toBe("3");
  });
  it("guards: digits printed still count, a number word not printed is still a jump, real jumps still leave, a part is a part", () => {
    expect(decideLesson("what about six", stateOf(MARK, false), Q, T).do).not.toBe("leave"); // (6% is printed)
    expect(decideLesson("what about nineteen", stateOf(MARK, false), Q, T).do).toBe("leave");
    expect(decideLesson("what about problem 39", stateOf(ENGL, false), DOWN, T).do).toBe("leave");
    expect(decideLesson("go to part c", stateOf(ACCT, false, "", { cur: 0 }), DOWN, T).do).toBe("nav");
  });
});

// =================================================================================================================
// S8. A bare short answer with a question mark
// =================================================================================================================
describe("S8 '2850?' while he waits is an answer on both roads; 'is it 2850?' stays a question", () => {
  it("'2850?' and '2,850?' are answers (parse, and the no-name decider on every route)", () => {
    for (const t of ["2850?", "2,850?"]) {
      expect(parse(t, awaitCtx(ACCT, KEY.wages)).kind, t).toBe("answer");
      // today: the decider throws out any line that ends in "?" before it looks at it
      for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
    }
  });
  it("guard: 'is it 2850?' is a question on both roads", () => {
    expect(parse("is it 2850?", awaitCtx(ACCT, KEY.wages)).kind).not.toBe("answer");
    for (const [rn, rt] of ROUTES) expect(decideLesson("is it 2850?", stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, rn).not.toBe("answer");
  });
});

// =================================================================================================================
// S10. Teach mode never shows a filled part's hidden answer
// =================================================================================================================
describe("S10 a part filled in teach mode never shows its hidden answer", () => {
  const LEAK = { ok: true, steps: [{ say: "Two months of the six have been delivered.", write: "2 of 6 months" }, { say: "So 2 times 1,600 is 3,200 earned.", write: "2 x 1,600 = 3,200" }], answer: "$3,200" };
  const nums = (s: string) => (s.replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  const shows = (steps: { say: string; write: string }[], n: number) => steps.some((s) => nums(`${s.say} ${s.write}`).includes(n));
  it("teach: a step with 3,200 (not printed in the problem) is dropped or refilled", async () => {
    ai.queue.push(LEAK);
    const r = await brain.doPartFromText({ problem: pageText(ACCT), topic: "adjusting entries", part: "C", taught: "", mode: "teach" });
    expect(r.ok).toBe(true);
    const steps = (r as { data: { steps: { say: string; write: string }[] } }).data.steps;
    // today: the AI's steps come back as they are, so the student hears and sees 3,200 in a teach lesson
    expect(shows(steps, 3200), JSON.stringify(steps)).toBe(false);
    expect(steps.length, "the other step is kept").toBeGreaterThan(0);
  });
  it("guard: do mode keeps the answer step", async () => {
    ai.queue.push(LEAK);
    const r = await brain.doPartFromText({ problem: pageText(ACCT), topic: "adjusting entries", part: "C", taught: "", mode: "do" });
    expect(shows((r as { data: { steps: { say: string; write: string }[] } }).data.steps, 3200)).toBe(true);
  });
  it("guard: in teach mode a number printed in the problem is kept even when it is the answer", async () => {
    ai.queue.push({ ok: true, steps: [{ say: "The salvage value is 6,000.", write: "salvage 6,000" }, { say: "It comes off the cost first.", write: "cost - salvage" }], answer: "6000" });
    const r = await brain.doPartFromText({ problem: pageText(ACCT), topic: "depreciation", part: "B", taught: "", mode: "teach" });
    const steps = (r as { data: { steps: { say: string; write: string }[] } }).data.steps;
    expect(steps).toHaveLength(2);
    expect(shows(steps, 6000)).toBe(true);
  });
});

// =================================================================================================================
// Nits
// =================================================================================================================
describe("Nit: in a teach lesson 'Ready for part C?' comes before 'Let me work out part C.'", () => {
  it("B ends, he asks about C, and only then works C out", async () => {
    const steps = linesFor(ACCT, ["c"]);
    const plan = planOf(ACCT, steps);
    const director = new BoxDirector(plan, WHOLE);
    const said: string[] = [];
    const deps = {
      say: async (t: string, onChunk: (c: number) => void) => void (said.push(t), onChunk(0)),
      sleep: async () => {},
      alive: () => true,
      interrupted: () => false,
      onStep: () => {},
      onPart: () => {},
      fillPart: async (p: number) => {
        said.push(`Let me work out part ${plan.parts[p].label}.`);
        for (const say of ["Part c, two months of six.", "Part c, the earned share."]) {
          plan.parts[p].steps.push(steps.length);
          steps.push({ part: "c", say, write: say });
        }
        plan.order = plan.parts.flatMap((q) => q.steps);
        return true;
      },
    };
    let end = await runParts(plan, steps, director, { mode: "teach", fromPart: 1 }, deps);
    for (let g = 0; end.end === "waiting" && g < 6; g++) end = await runParts(plan, steps, director, { mode: "teach", fromPart: end.next }, deps);
    const ready = said.indexOf("Ready for part C?");
    const work = said.indexOf("Let me work out part C.");
    expect(ready, said.join(" | ")).toBeGreaterThanOrEqual(0);
    expect(work, said.join(" | ")).toBeGreaterThanOrEqual(0);
    // today: C is worked out first ("Let me work out part C."), then "Ready for part C?"
    expect(work, said.join(" | ")).toBeGreaterThan(ready);
    expect(said).toContain("Part c, two months of six.");
  });
});

describe("Nit: a no-name room line with a digit is not graded", () => {
  it("'it's 5 o'clock' (no Milo) while he waits is not an answer, on every route", () => {
    for (const [rn, rt] of ROUTES) {
      // today: "it's" + a digit is taken for an answer and graded
      expect(decideLesson("it's 5 o'clock", stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, rn).not.toBe("answer");
    }
  });
  it("guard: 'it's 2,850' (no Milo) is still an answer", () => {
    for (const [rn, rt] of ROUTES) expect(decideLesson("it's 2,850", stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, rn).toBe("answer");
  });
});
