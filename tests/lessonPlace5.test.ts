// W2 round 5 (PR #181, review of 8895430). Behavior tests, run through the real code (no AI, no clock, no screen).
// The goal: a student working a problem with Milo always knows where they are, is asked "Your turn" with his check
// question, and has the answer they give graded. Nothing is dropped in silence, and the answer is never shown early.
// Each group says what was wrong and the contract the fix must keep.
//
//   B1  "Your turn" and the answer wait come from the lesson as it is when the lesson is FINISHED, whichever comes
//       first: finish() or the fast look's merge of the whole lesson (the Object.assign that fills check_question).
//       Today finish() reads check_question once; in the fast look the "done" event can end the run (and run finish())
//       before the merge, so "Your turn" is skipped and the wait never starts.
//   B2  A line with a number in it ("Um, 2850", "okay 2,850") is never thinking talk: it is graded. Pure filler ("um",
//       "hmm let me think", "wait", "hold on") is still nothing while he waits.
//   S1  A TYPED answer (the chat box) reaches the grader as typed: a not_an_answer then gets NOT_HEARD_ANSWER, never
//       silence. App.gradeAnswer(text, spoken) hands it on; the notebook's check(answer, { typed }) takes it.
//   S2  After the grading give-up line ("Sorry, I couldn't check that one. Try it again?") the mic opens again, as it
//       does after any line of his that asks the student something.
//   S3  An answer given while one is being graded never vanishes. CONTRACT CHOSEN: it is ACKNOWLEDGED (he says
//       GRADE_BUSY_LINE), not queued. That fits the code as it is: the notebook already keeps one check at a time
//       (its `checking` flag), and the wait's tries (afterCheck) count one grade per answer, so a queued second grade
//       could land after the wait has ended.
//   S4  While a grade is slow he is never quiet for longer than the design's own first wait allows (GRADE_SLOW_MS,
//       2 s) plus 1 s of slack: a keep-alive line between "Checking your answer." and the give-up at ~8 s.
//   S5  Reactions and small talk ("lol", "that's crazy", "haha") never start the checking flow (never an answer).
//   S6  Thinking talk: "let me see", "uh so", "okay um", "give me a sec" are thinking; "is it 12?", "I think 2850"
//       are not.
//   S7  hideAnswer hides every form of the part's final value: after an arrow ("→ $2,850"), in millions ("$130.2M",
//       "130.2 million", "$130,200,000" in any pairing), after parenthesized working ("(3 days × $950) $2,850"), and a
//       letter answer stated as the answer ("(answer: B)"). The working, and a "Part B" heading, stay.
//   E2E ask, lesson, "Your turn", answer, graded: on the normal path and on the fast look.
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem.
//
// CONTRACTS the fix must expose:
//   lessonDecider:
//     - NO_TURN: TurnState, and yourTurn(prev, ev) -> { state, say: string | null, wait: WaitEvent | null }.
//       ev = { kind: "start" }                                   a new lesson (speakLesson)
//          | { kind: "finish"; lesson; mode; outro?; byVoice }   finish() (the run ended)
//          | { kind: "lesson_in"; lesson; mode; outro?; byVoice } the fast look merged the whole lesson in
//          | { kind: "move" }                                    nav, replay, resume, start over
//       Once the lesson is finished AND has a check question (teach / help, no section wrap-up), "Your turn..." is
//       said exactly once (say starts with "Your turn.") and wait is a finish event with check: true, whichever of
//       finish / lesson_in comes first. A move after finish (and before the late check question) cancels it.
//     - isThinkingTalk(text): false for any line with a digit; "wait" and "hold on" are thinking talk.
//     - spokenAnswer / decideLesson: "lol", "that's crazy"... are never answers.
//   lessonParts:
//     - GRADE_BUSY_LINE: a short line said when an answer comes in while one is being graded.
//   Notebook (src/renderer/Notebook.tsx):
//     - handle.check(answer, how?: { typed?: boolean }): typed passed on to onFeedback.
//     - grading.listen?(): called once after the give-up line has been said (only while the lesson is still up).
//     - a second check while one runs: grading.say(GRADE_BUSY_LINE), and no second grade request.
//     - while a grade is slow: no silent stretch over GRADE_SLOW_MS + 1 s (lines said through grading.say).
//   App.tsx: finish() and lookLive's merge call yourTurn; gradeAnswer(text, spoken) passes typed on; the grading
//     object passes listen.
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---- React, reduced to what the notebook uses, so its check() runs for real without a DOM -----------------------
// (useState keeps slots and re-renders at once on a set; useImperativeHandle fills the ref on every render, as React
// does with no deps; forwardRef hands back the render function)
const RH = vi.hoisted(() => ({ slots: [] as unknown[], i: 0, render: null as null | (() => void) }));
vi.mock("react", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    default: real,
    forwardRef: (fn: unknown) => fn,
    useImperativeHandle: (ref: { current: unknown } | null, make: () => unknown) => {
      if (ref) ref.current = make();
    },
    useState: (init: unknown) => {
      const k = RH.i++;
      if (!(k in RH.slots)) RH.slots[k] = typeof init === "function" ? (init as () => unknown)() : init;
      const set = (v: unknown) => {
        RH.slots[k] = typeof v === "function" ? (v as (x: unknown) => unknown)(RH.slots[k]) : v;
        RH.render?.();
      };
      return [RH.slots[k], set];
    },
  };
});
// ---- the AI, stubbed (hideAnswer lives in brain.ts, which imports the gateway) -----------------------------------
vi.mock("../src/main/gateway", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return { ...real, anthropic: async () => new Response("{}", { status: 500 }), limitText: async () => null };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { parse } from "../src/renderer/commands";
import * as LD from "../src/main/lessonDecider";
import { afterCheck, answerWait, decideLesson, decideOnMac, isThinkingTalk, NO_WAIT, NOT_HEARD_ANSWER, spokenAnswer, type AnswerWait, type LessonState, type RouteSeen, type WaitEvent } from "../src/main/lessonDecider";
import * as LP from "../src/main/lessonParts";
import { GRADE_GIVE_UP_LINE, GRADE_SLOW_LINE, GRADE_SLOW_MS, LiveLesson, livePlan, PartSession, planLesson, type LessonPlan, type PBox, type PStep } from "../src/main/lessonParts";
import * as brain from "../src/main/brain";
import Notebook from "../src/renderer/Notebook";

type Win = { milo: { check: (lesson: unknown, a: string) => Promise<unknown> } };
const g = globalThis as unknown as { window?: Win };

beforeEach(() => {
  g.window = { milo: { check: async () => ({ ok: true, data: { correct: true, feedback: "Nice." } }) } };
});
afterEach(() => {
  vi.useRealTimers();
  RH.render = null;
  RH.slots = [];
  delete g.window;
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
const linesFor = (p: SpringProblem): PStep[] =>
  p.parts.flatMap((x) => [0, 1].map((k) => ({ part: x.label, say: `Part ${x.label}, ${k ? "then the method" : "first the setup"}.`, write: `${x.label}${k ? "ii" : "i"}` })));
const planOf = (p: SpringProblem) => planLesson({ steps: linesFor(p), problem_text: pageText(p), target_label: String(p.number) }, WHOLE, rawParts(p));

const ACCT = prob("acct-adjusting"); // #14 (d: wages accrued = 2,850)
const MARK = prob("mark-clv"); // #11
const INSC_SQL = prob("insc-sql"); // #9
const ENTR = prob("entr-market-size"); // #3 (a: TAM = $130,200,000; b: SAM = $11,718,000)

const CHECK = {
  wages: "So what amount of wages should be accrued at December 31?",
  yesno: "So does a lower churn rate raise CLV?",
  sam: "So which market counts only the students on the four campuses without in-unit laundry: TAM, SAM, or SOM?",
  where: "So which SQL clause keeps only the Fort Worth customers before the GROUP BY?",
};
/** His check question and the lesson's answer, per lesson (what a spoken answer is read against). */
const KEY = {
  wages: `${CHECK.wages} $2,850`,
  yesno: `${CHECK.yesno} Yes`,
  sam: `${CHECK.sam} SAM`,
  where: `${CHECK.where} WHERE`,
};
const stateOf = (p: SpringProblem, awaitingAnswer: boolean, answerKey = "", over: Partial<LessonState> = {}): LessonState =>
  ({
    plan: planOf(p),
    cur: p.parts.length - 1,
    waiting: false,
    canResume: false,
    problemText: pageText(p),
    awaitingAnswer,
    ...(awaitingAnswer && answerKey ? { answerKey } : {}),
    ...over,
  }) as LessonState;
const awaitCtx = (p: SpringProblem, answerKey: string) => ({ inLesson: true, awaitingAnswer: true, pendingAsk: false, answerKey, problemText: pageText(p) });

const T = { trusted: true };
const NO_NAME = { trusted: false };
const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };
const CHAT: RouteSeen = { kind: "chat" };
const DOWN: RouteSeen = null;
const ROUTES: [string, RouteSeen][] = [["router: lesson/question", Q], ["router: chat", CHAT], ["router down", DOWN]];
const fold = (evs: (WaitEvent | null)[], from: AnswerWait = NO_WAIT) => evs.reduce((w, ev) => (ev ? answerWait(w, ev) : w), from);
const appSrc = () => fs.readFileSync("src/renderer/App.tsx", "utf8");
const notebookSrc = () => fs.readFileSync("src/renderer/Notebook.tsx", "utf8");
const slice = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  if (a < 0) return "";
  const b = src.indexOf(to, a + from.length);
  return src.slice(a, b < 0 ? undefined : b);
};

// ---- the "Your turn" contract (B1) ----------------------------------------------------------------------------
type Mode = "teach" | "help" | "do";
type LessonLike = { check_question?: string | null; answer?: string; steps?: unknown[] };
type TurnState = Record<string, unknown>;
type TurnEv =
  | { kind: "start" }
  | { kind: "finish"; lesson: LessonLike; mode: Mode; outro?: string; byVoice: boolean }
  | { kind: "lesson_in"; lesson: LessonLike; mode: Mode; outro?: string; byVoice: boolean }
  | { kind: "move" };
type TurnOut = { state: TurnState; say: string | null; wait: WaitEvent | null };
const TURN = LD as unknown as { NO_TURN?: TurnState; yourTurn?: (prev: TurnState, ev: TurnEv) => TurnOut };
const needTurn = () => {
  expect(typeof TURN.yourTurn, "lessonDecider.yourTurn(prev, ev) is exported").toBe("function");
  expect(TURN.NO_TURN, "lessonDecider.NO_TURN is exported").toBeTruthy();
  return TURN.yourTurn!;
};
/** Runs the events; every line said and every wait event, in order. */
const turns = (evs: TurnEv[]) => {
  const yourTurn = needTurn();
  let s = TURN.NO_TURN!;
  const said: string[] = [];
  const waits: (WaitEvent | null)[] = [];
  for (const ev of evs) {
    const o = yourTurn(s, ev);
    s = o.state;
    if (o.say) said.push(o.say);
    waits.push(o.wait);
  }
  return { said, waits, wait: fold(waits), asked: said.filter((t) => /^\s*your turn\b/i.test(t)).length };
};

// ---- the notebook, mounted for real (its check() runs gradeFlow and window.milo.check) --------------------------
type Handle = { check: (answer: string, how?: { typed?: boolean }) => void };
type Feedback = { text: string; correct: boolean; how: { not_an_answer?: boolean; graded?: boolean; typed?: boolean } };
type Grading = { say: (t: string) => unknown; mood: (m: string) => void; alive: () => () => boolean; listen?: () => void };
const LESSON = {
  found: true,
  target: null,
  topic: "Adjusting entries",
  intro: "Problem 14.",
  steps: linesFor(ACCT),
  answer: "$2,850",
  check_question: CHECK.wages,
  summary: "",
};
function mountNotebook(o: { grading?: Partial<Grading>; lesson?: typeof LESSON } = {}) {
  RH.slots = [];
  const ref: { current: Handle | null } = { current: null };
  const feedback: Feedback[] = [];
  const said: { at: number; text: string }[] = [];
  const t0 = Date.now();
  const grading: Grading = {
    say: (t) => void said.push({ at: Date.now() - t0, text: t }),
    mood: () => {},
    alive: () => () => true,
    ...o.grading,
  };
  const props = {
    lesson: o.lesson ?? LESSON,
    plan: null,
    mode: "teach" as const,
    revealed: LESSON.steps.length,
    finished: true,
    style: {},
    hover: () => {},
    onSkip: () => {},
    onClose: () => {},
    onSwitchMode: () => {},
    onFeedback: (text: string, correct: boolean, how: Feedback["how"] = {}) => void feedback.push({ text, correct, how }),
    grading,
    onMic: () => {},
    listening: false,
  };
  const render = Notebook as unknown as (p: typeof props, r: typeof ref) => unknown;
  RH.render = () => {
    RH.i = 0;
    render(props, ref);
  };
  RH.render();
  return { ref, feedback, said, grading };
}
const later = <V,>() => {
  let done!: (v: V) => void;
  const p = new Promise<V>((r) => (done = r));
  return { p, done };
};
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

// =================================================================================================================
// B1. "Your turn" and the wait, whichever comes first: finish() or the fast look's merge
// =================================================================================================================
describe("B1 'Your turn' is asked and the wait starts whenever the finished lesson has a check question", () => {
  const FULL = (): LessonLike => ({ check_question: CHECK.wages, answer: "$2,850" });
  it("normal path: finish with the check question -> 'Your turn.', the wait is on, and '2850' is graded", () => {
    const r = turns([{ kind: "start" }, { kind: "finish", lesson: FULL(), mode: "teach", byVoice: true }]);
    expect(r.asked, r.said.join(" | ")).toBe(1);
    expect(r.said.at(-1)).toMatch(/^Your turn\./);
    expect(r.wait.on).toBe(true);
    for (const [rn, rt] of ROUTES) expect(decideLesson("2850", stateOf(ACCT, r.wait.on, KEY.wages), rt, NO_NAME).do, rn).toBe("answer");
  });
  it("fast look: finish() runs BEFORE the merge fills check_question -> 'Your turn.' when it arrives, and the wait starts", () => {
    // the live lesson as lookLive builds it (check_question "") and the run ended on the "done" event
    const L: LessonLike = { check_question: "", answer: "", steps: [] };
    const yourTurn = needTurn();
    const a = yourTurn(yourTurn(TURN.NO_TURN!, { kind: "start" }).state, { kind: "finish", lesson: L, mode: "teach", byVoice: true });
    expect(a.say ?? "", "no check question yet: not 'Your turn' (nothing to answer)").not.toMatch(/your turn/i);
    expect(fold([a.wait]).on, "no check question yet: no wait").toBe(false);
    // today's bug: nothing after this point ever asks "Your turn" or starts the wait
    Object.assign(L, FULL()); // (lookLive: Object.assign(cur, merged))
    const b = yourTurn(a.state, { kind: "lesson_in", lesson: L, mode: "teach", byVoice: true });
    expect(b.say ?? "", "the check question arrived after finish(): 'Your turn.' now").toMatch(/^Your turn\./);
    expect(b.wait).toMatchObject({ kind: "finish", mode: "teach", check: true });
    const w = fold([a.wait, b.wait]);
    expect(w.on, "the wait is on").toBe(true);
    for (const [rn, rt] of ROUTES) expect(decideLesson("2850", stateOf(ACCT, w.on, KEY.wages), rt, NO_NAME).do, rn).toBe("answer");
  });
  it("fast look: the merge comes BEFORE finish() -> 'Your turn.' once, at finish (not at the merge, while he is still teaching)", () => {
    const L: LessonLike = { check_question: "" };
    Object.assign(L, FULL());
    const yourTurn = needTurn();
    const s0 = yourTurn(TURN.NO_TURN!, { kind: "start" }).state;
    const m = yourTurn(s0, { kind: "lesson_in", lesson: L, mode: "help", byVoice: false });
    expect(m.say ?? "", "not finished yet: no 'Your turn' over the lesson").not.toMatch(/your turn/i);
    expect(fold([m.wait]).on, "not finished yet: no wait").toBe(false);
    const f = yourTurn(m.state, { kind: "finish", lesson: L, mode: "help", byVoice: false });
    expect(f.say ?? "").toMatch(/^Your turn\./);
    expect(fold([m.wait, f.wait]).on).toBe(true);
  });
  it("never twice: finish with the question, then the merge -> one 'Your turn', and a wrong try is not reset by the merge", () => {
    const yourTurn = needTurn();
    const L = FULL();
    let w = NO_WAIT;
    const s0 = yourTurn(TURN.NO_TURN!, { kind: "start" }).state;
    const f = yourTurn(s0, { kind: "finish", lesson: L, mode: "teach", byVoice: true });
    w = fold([f.wait], w);
    expect(f.say ?? "").toMatch(/^Your turn\./);
    w = answerWait(w, { kind: "graded", correct: false }); // one wrong try
    expect(w).toMatchObject({ on: true, wrong: 1 });
    const m = yourTurn(f.state, { kind: "lesson_in", lesson: L, mode: "teach", byVoice: true });
    expect(m.say ?? "", "asked already").not.toMatch(/your turn/i);
    w = fold([m.wait], w);
    expect(w, "the merge leaves the wait as it was (one try left)").toMatchObject({ on: true, wrong: 1 });
  });
  it("guards: a move after finish cancels the late 'Your turn'; do mode and a section's wrap-up never ask; no check question never asks", () => {
    const L: LessonLike = { check_question: "" };
    const late = (mode: Mode, outro?: string, moved = false) => {
      const evs: TurnEv[] = [{ kind: "start" }, { kind: "finish", lesson: L, mode, outro, byVoice: true }];
      if (moved) evs.push({ kind: "move" });
      evs.push({ kind: "lesson_in", lesson: { ...FULL() }, mode, outro, byVoice: true });
      return turns(evs);
    };
    const moved = late("teach", undefined, true);
    expect(moved.asked, "moved on (\"go back to a\") before the question arrived").toBe(0);
    expect(moved.wait.on).toBe(false);
    for (const r of [late("do"), late("teach", "Next up: lab 3."), turns([{ kind: "start" }, { kind: "finish", lesson: FULL(), mode: "do", byVoice: true }])]) {
      expect(r.asked, r.said.join(" | ")).toBe(0);
      expect(r.wait.on).toBe(false);
    }
    const none = turns([{ kind: "start" }, { kind: "finish", lesson: { check_question: "  " }, mode: "teach", byVoice: true }, { kind: "lesson_in", lesson: { check_question: "" }, mode: "teach", byVoice: true }]);
    expect(none.asked).toBe(0);
    expect(none.wait.on).toBe(false);
  });
  it("a new lesson starts clean: the old finish never carries into it", () => {
    const r = turns([
      { kind: "start" },
      { kind: "finish", lesson: { check_question: "" }, mode: "teach", byVoice: true },
      { kind: "start" }, // a new problem
      { kind: "lesson_in", lesson: FULL(), mode: "teach", byVoice: true }, // its lesson is in, it is not finished
    ]);
    expect(r.asked).toBe(0);
    expect(r.wait.on).toBe(false);
  });
  it("App.tsx: finish() and the fast look's merge both go through yourTurn", () => {
    const app = appSrc();
    const fin = slice(app, "const finish = async (tok: number)", "const fillFailed");
    expect(fin.length, "finish() found").toBeGreaterThan(0);
    // today: finish() says "Your turn" from L.check_question as it is at that moment, and nothing asks again later
    expect(fin, "finish() asks yourTurn").toMatch(/\byourTurn\(/);
    const merge = slice(app, "Object.assign(cur, merged)", "return LIVE_DONE");
    expect(merge.length, "lookLive's merge found").toBeGreaterThan(0);
    expect(merge, "after the merge fills check_question, lookLive asks yourTurn").toMatch(/\byourTurn\(/);
  });
});

// =================================================================================================================
// B2. A line with a number is never thinking talk
// =================================================================================================================
describe("B2 'Um, 2850' is an answer, not thinking talk; pure filler is still nothing", () => {
  const NUMBERED = ["Um, 2850", "um 2850", "okay 2,850", "uh, $2,850", "so, 2850", "uh... 2,850", "hmm, 2850", "okay so 2850"];
  /** (a test title may not hold "$": vitest reads it as a variable) */
  const label = (t: string) => t.replace(/\$/g, "USD ");
  it.each(NUMBERED.map((t) => [label(t), t]))("'%s' -> not thinking talk, and graded on the Mac and on every route", (_l, t) => {
    // today: isThinkingTalk drops every non-letter first, so "Um, 2850" reads as "um" and is dropped in silence
    expect(isThinkingTalk(t), t).toBe(false);
    const st = stateOf(ACCT, true, KEY.wages);
    expect(decideOnMac(t, st), `on the Mac: ${t}`).not.toEqual({ do: "none" });
    for (const [rn, rt] of ROUTES) {
      const d = decideLesson(t, st, rt, NO_NAME);
      expect(d.do, `${rn}: ${t}`).toBe("answer");
      expect((d as { text?: string }).text ?? "", `${rn}: ${t}`).toMatch(/2[.,]?85/);
      expect(decideLesson(t, st, rt, T).do, `trusted / ${rn}: ${t}`).toBe("answer");
    }
  });
  it.each(["hmm, twelve", "uh, point six nine", "um, seven fifty", "okay so twenty eight fifty", "uh one", "hmm 2850 dollars", "um, 2.85 thousand"])("guard: a number word, or a number with a unit ('%s'), is not thinking talk", (t) => {
    expect(isThinkingTalk(t), t).toBe(false);
  });
  it.each(["um", "hmm let me think", "wait", "hold on", "hmm", "um, one second"])("pure filler '%s' while he waits -> nothing (on the Mac and every route)", (t) => {
    // today: "wait" and "hold on" are stops while he waits on the answer
    const st = stateOf(ACCT, true, KEY.wages);
    expect(isThinkingTalk(t), t).toBe(true);
    expect(decideOnMac(t, st), `on the Mac: ${t}`).toEqual({ do: "none" });
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, NO_NAME), `${rn}: ${t}`).toEqual({ do: "none" });
  });
  it("guard: not waiting, 'wait' and 'hold on' still stop him", () => {
    for (const t of ["wait", "hold on"]) expect(decideLesson(t, stateOf(ACCT, false), DOWN, NO_NAME).do, t).toBe("stop");
  });
});

// =================================================================================================================
// S1. A typed answer is graded as typed
// =================================================================================================================
describe("S1 a typed answer (the chat box) reaches the grader as typed: never the silent spoken path", () => {
  it("notebook: check(answer, { typed: true }) that the judge calls not_an_answer -> onFeedback says typed, and he says NOT_HEARD_ANSWER", async () => {
    g.window!.milo.check = async () => ({ ok: true, data: { correct: false, feedback: "", not_an_answer: true } });
    const nb = mountNotebook();
    nb.ref.current!.check("twenty eight", { typed: true });
    await flush();
    expect(nb.feedback.length, "the grade came back").toBe(1);
    // today: the notebook takes any answer handed to check() as said (typed = spoken === undefined)
    expect(nb.feedback[0].how.typed, "typed is passed on").toBe(true);
    const r = afterCheck(fold([{ kind: "finish", mode: "teach", check: true }]), { correct: false, feedback: "", not_an_answer: true }, { typed: !!nb.feedback[0].how.typed });
    expect(r.say).toBe(NOT_HEARD_ANSWER);
    expect(r.wait.on, "still waiting").toBe(true);
  });
  it("notebook: a typed real answer is graded and says typed", async () => {
    const nb = mountNotebook();
    nb.ref.current!.check("2850", { typed: true });
    await flush();
    expect(nb.feedback).toEqual([{ text: "Nice.", correct: true, how: expect.objectContaining({ typed: true }) }]);
  });
  it("guard: a said answer (no typed flag) stays spoken: a not_an_answer is quiet", async () => {
    g.window!.milo.check = async () => ({ ok: true, data: { correct: false, feedback: "", not_an_answer: true } });
    const nb = mountNotebook();
    nb.ref.current!.check("jessica");
    await flush();
    expect(nb.feedback[0].how.typed ?? false).toBe(false);
    expect(afterCheck(fold([{ kind: "finish", mode: "teach", check: true }]), { correct: false, feedback: "", not_an_answer: true }, { typed: false }).say).toBe("");
  });
  it("App.tsx: gradeAnswer(text, spoken) hands typed to the notebook, and every caller passes spoken", () => {
    const app = appSrc();
    // today: const gradeAnswer = (text: string) => { notebookRef.current?.check(text); }
    expect(app, "gradeAnswer takes spoken").toMatch(/const gradeAnswer = \(\s*text[^,)]*,\s*spoken\b/);
    const body = slice(app, "const gradeAnswer = (", "\n  };");
    expect(body, "gradeAnswer passes typed (from spoken) to check").toMatch(/\.check\(\s*text\s*,[^)]*\b(?:spoken|typed)\b/);
    const calls = app.match(/\bgradeAnswer\(([^()]|\([^()]*\))*\)/g) ?? [];
    expect(calls.length, "gradeAnswer is called").toBeGreaterThanOrEqual(2);
    for (const c of calls) expect(c, "every call passes spoken").toMatch(/,/);
    expect(notebookSrc(), "the notebook's handle passes the typed flag").toMatch(/check:\s*\(\s*a\b[^)]*,\s*\w+/);
  });
});

// =================================================================================================================
// S2. The mic opens again after the grading give-up line
// =================================================================================================================
describe("S2 after 'Sorry, I couldn't check that one. Try it again?' the mic opens again", () => {
  it("a grade that never comes back: the give-up line, then grading.listen() once, after the line is said", async () => {
    vi.useFakeTimers();
    g.window!.milo.check = () => new Promise(() => {}); // never back
    let listened = 0;
    let lineDone = false;
    const nb = mountNotebook({
      grading: {
        say: (t: string) => new Promise<void>((r) => setTimeout(() => ((lineDone = t === GRADE_GIVE_UP_LINE || lineDone), r()), 1500)),
        listen: () => {
          listened++;
          // (the mic opens after the line, never over it)
          expect(lineDone, "listen comes after the give-up line was said").toBe(true);
        },
      },
    });
    nb.ref.current!.check("2850");
    await vi.advanceTimersByTimeAsync(7900);
    expect(listened, "nothing yet").toBe(0);
    await vi.advanceTimersByTimeAsync(4000); // the give-up at ~8 s, said by ~9.5 s
    // today: the notebook returns on a null grade and nobody listens again: the student must press a key
    expect(listened, "the mic opens again once").toBe(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(listened).toBe(1);
  });
  it("guard: the lesson changed while grading -> no line and no listen", async () => {
    vi.useFakeTimers();
    g.window!.milo.check = () => new Promise(() => {});
    let live = true;
    let listened = 0;
    const nb = mountNotebook({ grading: { alive: () => () => live, listen: () => void listened++ } });
    nb.ref.current!.check("2850");
    await vi.advanceTimersByTimeAsync(1000);
    live = false;
    await vi.advanceTimersByTimeAsync(12000);
    expect(listened).toBe(0);
    expect(nb.said.map((s) => s.text)).not.toContain(GRADE_GIVE_UP_LINE);
  });
  it("App.tsx: the grading hooks pass listen (it listens when the lesson is by voice, as after his other lines)", () => {
    const grading = slice(appSrc(), "grading={{", "onMic={talk}");
    expect(grading.length).toBeGreaterThan(0);
    expect(grading, "grading.listen is wired").toMatch(/\blisten\s*[:(]/);
    expect(notebookSrc(), "the notebook calls grading.listen").toMatch(/\blisten\b/);
  });
});

// =================================================================================================================
// S3. An answer given while one is being graded is acknowledged, never dropped in silence
// =================================================================================================================
describe("S3 an answer during grading is ACKNOWLEDGED (GRADE_BUSY_LINE), never dropped in silence", () => {
  const BUSY = (LP as unknown as { GRADE_BUSY_LINE?: string }).GRADE_BUSY_LINE;
  it("lessonParts.GRADE_BUSY_LINE is a short line that grades nothing", () => {
    expect(typeof BUSY, "lessonParts.GRADE_BUSY_LINE is exported").toBe("string");
    expect(BUSY!.trim().length).toBeGreaterThan(0);
    expect(BUSY!.split(/\s+/).length, BUSY).toBeLessThanOrEqual(10);
    expect(BUSY).not.toMatch(/correct|not quite|wrong|nice/i);
    expect(BUSY).not.toBe(GRADE_SLOW_LINE);
    expect(BUSY).not.toBe(GRADE_GIVE_UP_LINE);
  });
  it("a second answer while the first is checked: he says GRADE_BUSY_LINE; one grade request; the first grade still lands", async () => {
    vi.useFakeTimers();
    const first = later<unknown>();
    const asked: string[] = [];
    g.window!.milo.check = (_l, a) => (asked.push(a), first.p);
    const nb = mountNotebook();
    nb.ref.current!.check("2750");
    await vi.advanceTimersByTimeAsync(500);
    nb.ref.current!.check("wait, 2850");
    await vi.advanceTimersByTimeAsync(10);
    // today: `if (!a || checking) return;` drops it with nothing said
    expect(nb.said.map((s) => s.text), "acknowledged out loud").toContain(BUSY);
    expect(asked, "not queued: one grade request").toEqual(["2750"]);
    first.done({ ok: true, data: { correct: false, feedback: "Not quite. Count the work days." } });
    await vi.advanceTimersByTimeAsync(10);
    expect(nb.feedback.map((f) => f.text)).toEqual(["Not quite. Count the work days."]);
  });
  it("guard: after the grade is back, the next answer is graded as usual (no busy line)", async () => {
    const nb = mountNotebook();
    nb.ref.current!.check("2750");
    await flush();
    nb.ref.current!.check("2850");
    await flush();
    expect(nb.feedback.length).toBe(2);
    expect(nb.said.map((s) => s.text)).not.toContain(BUSY ?? "(no busy line)");
  });
});

// =================================================================================================================
// S4. No long silence while a grade is slow
// =================================================================================================================
describe("S4 while a grade is slow he is never quiet longer than GRADE_SLOW_MS + 1 s (a keep-alive before the give-up)", () => {
  const LIMIT = GRADE_SLOW_MS + 1000;
  const SPEAK_MS = 1500; // ("Checking your answer." takes about 1.5 s to say)
  it("a grade that never comes back: no gap over the limit from the start to the give-up line", async () => {
    vi.useFakeTimers();
    g.window!.milo.check = () => new Promise(() => {});
    const t0 = Date.now();
    const lines: { start: number; end: number; text: string }[] = [];
    const nb = mountNotebook({
      grading: {
        say: (t: string) => {
          const row = { start: Date.now() - t0, end: Infinity, text: t };
          lines.push(row);
          return new Promise<void>((r) => setTimeout(() => ((row.end = Date.now() - t0), r()), SPEAK_MS));
        },
      },
    });
    nb.ref.current!.check("2850");
    await vi.advanceTimersByTimeAsync(12000);
    const give = lines.findIndex((l) => l.text === GRADE_GIVE_UP_LINE);
    expect(give, lines.map((l) => `${l.start}:${l.text}`).join(" | ")).toBeGreaterThan(0);
    expect(lines[0].start, "the first line by ~2 s").toBeLessThanOrEqual(LIMIT);
    for (let i = 1; i <= give; i++) {
      const gap = lines[i].start - lines[i - 1].end;
      // today: "Checking your answer." ends at 3.5 s and the give-up comes at 8 s: 4.5 s of silence
      expect(gap, `quiet from ${lines[i - 1].end} ms to ${lines[i].start} ms (before "${lines[i].text}")`).toBeLessThanOrEqual(LIMIT);
    }
  });
  it("guard: a grade back at 3 s -> nothing more is said after it (no keep-alive over the feedback)", async () => {
    vi.useFakeTimers();
    const work = later<unknown>();
    g.window!.milo.check = () => work.p;
    const nb = mountNotebook();
    nb.ref.current!.check("2850");
    await vi.advanceTimersByTimeAsync(3000);
    work.done({ ok: true, data: { correct: true, feedback: "Nice." } });
    await vi.advanceTimersByTimeAsync(10);
    const n = nb.said.length;
    await vi.advanceTimersByTimeAsync(10000);
    expect(nb.said.length, nb.said.map((s) => s.text).join(" | ")).toBe(n);
    expect(nb.feedback.length).toBe(1);
  });
});

// =================================================================================================================
// S5. Reactions and small talk never start the checking flow
// =================================================================================================================
describe("S5 'lol', 'that's crazy' and other reactions never start checking (never an answer)", () => {
  const REACTIONS = ["lol", "that's crazy", "haha", "wow", "omg", "that's wild", "bruh", "lmao", "oh wow", "that's so cool"];
  it.each(REACTIONS)("'%s' while he waits -> not an answer (spokenAnswer, the decider on every route, parse)", (t) => {
    // today: any short reply with a key goes to the grader, so "lol" shows "checking" and "Checking your answer."
    expect(spokenAnswer(t, { answerKey: KEY.wages, problemText: pageText(ACCT) }), t).toBeNull();
    for (const [rn, rt] of ROUTES) {
      expect(decideLesson(t, stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, `${rn}: ${t}`).not.toBe("answer");
      expect(decideLesson(t, stateOf(ACCT, true, KEY.wages), rt, T).do, `trusted / ${rn}: ${t}`).not.toBe("answer");
    }
    expect(parse(t, awaitCtx(ACCT, KEY.wages)).kind, `parse: ${t}`).not.toBe("answer");
  });
  it("guards: real answers in words are still graded", () => {
    const cases: [string, SpringProblem, string][] = [
      ["SAM", ENTR, KEY.sam],
      ["it's SAM", ENTR, KEY.sam],
      ["WHERE", INSC_SQL, KEY.where],
      ["yes", MARK, KEY.yesno],
      ["2850", ACCT, KEY.wages],
      ["that's 2850", ACCT, KEY.wages],
    ];
    for (const [t, p, key] of cases) {
      for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(p, true, key), rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
      expect(parse(t, awaitCtx(p, key)).kind, `parse: ${t}`).toBe("answer");
    }
  });
});

// =================================================================================================================
// S6. Thinking talk: the gaps
// =================================================================================================================
describe("S6 'let me see', 'uh so', 'okay um', 'give me a sec' are thinking; 'is it 12?', 'I think 2850' are not", () => {
  it.each(["let me see", "uh so", "okay um", "give me a sec", "um let me see", "hmm okay"])("'%s' -> nothing while he waits", (t) => {
    const st = stateOf(ACCT, true, KEY.wages);
    expect(isThinkingTalk(t), t).toBe(true);
    expect(decideOnMac(t, st)).toEqual({ do: "none" });
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, NO_NAME), `${rn}: ${t}`).toEqual({ do: "none" });
  });
  it("'is it 12?' is a question, never thinking talk", () => {
    expect(isThinkingTalk("is it 12?")).toBe(false);
    for (const [rn, rt] of ROUTES) {
      const d = decideLesson("is it 12?", stateOf(ACCT, true, KEY.wages), rt, NO_NAME);
      expect(d.do, rn).not.toBe("none");
      expect(d.do, rn).not.toBe("answer");
    }
  });
  it("'I think 2850' is the answer, never thinking talk", () => {
    expect(isThinkingTalk("I think 2850")).toBe(false);
    for (const [rn, rt] of ROUTES) expect(decideLesson("I think 2850", stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, rn).toBe("answer");
  });
});

// =================================================================================================================
// S7. hideAnswer hides every form of the final value, and keeps the working
// =================================================================================================================
type Step = { say: string; write: string };
const WAGES: Step[] = [
  { say: "A five-day week pays 4,750, so one day is 950.", write: "$4,750 ÷ 5 = $950 a day" },
  { say: "December 29, 30 and 31 are Monday to Wednesday, so 3 days.", write: "Mon, Tue, Wed = 3 days" },
  { say: "Now multiply the days by the daily wage.", write: "3 days × $950" },
];
const TAM: Step[] = [
  { say: "There are 310,000 college students in the area.", write: "310,000 students" },
  { say: "Each one spends about 420 dollars a year on laundry.", write: "$420 a year" },
  { say: "Multiply the students by what each spends.", write: "310,000 × $420" },
];
const SAM_STEPS: Step[] = [
  { say: "The four campuses have 62,000 students.", write: "62,000 students" },
  { say: "Only the 45 percent without in-unit laundry buy, so 27,900 students.", write: "62,000 × 0.45 = 27,900" },
  { say: "Multiply them by 420 dollars a year.", write: "27,900 × $420" },
];
describe("S7 hideAnswer: arrows, millions, parentheses and letter answers are hidden; the working stays", () => {
  it("the fixtures are what they say: no working step shows the final value", () => {
    expect(Number(ansOf(ACCT.parts[3]))).toBe(2850);
    expect(Number(ansOf(ENTR.parts[0]))).toBe(130200000);
    expect(Number(ansOf(ENTR.parts[1]))).toBe(11718000);
    const nums = (s: string) => (s.replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (const s of WAGES) expect(nums(`${s.say} ${s.write}`)).not.toContain(2850);
    for (const s of TAM) expect(nums(`${s.say} ${s.write}`)).not.toContain(130200000);
    for (const s of SAM_STEPS) expect(nums(`${s.say} ${s.write}`)).not.toContain(11718000);
  });
  it.each<[string, string, Step]>([
    ["arrow in the answer, arrow in the step", "3 days × $950 → $2,850", { say: "So that comes to 2,850.", write: "3 × $950 → $2,850" }],
    ["ASCII arrow", "3 days × $950 -> $2,850", { say: "", write: "3 × 950 -> 2,850" }],
    ["arrow answer, plain step", "3 days × $950 → $2,850", { say: "That gives 2,850 dollars of wages.", write: "" }],
  ])("arrows (%s): the final step goes, the working stays", (_why, answer, leak) => {
    // today: finalValue takes the number after the last "=" or "≈", else the FIRST number: 3. So the working
    // ("3 days") is hidden and 2,850 is shown.
    expect(brain.hideAnswer([...WAGES, leak], answer, pageText(ACCT))).toEqual(WAGES);
  });
  it.each<[string, string, Step]>([
    ["answer in full, step in M", "310,000 × $420 = $130,200,000", { say: "", write: "= $130.2M" }],
    ["answer in full, step in million", "310,000 × $420 = $130,200,000", { say: "That's 130.2 million dollars a year.", write: "" }],
    ["answer in M, step in full", "310,000 × $420 = $130.2M", { say: "", write: "= $130,200,000" }],
    ["answer in M, step in million", "310,000 × $420 = $130.2M", { say: "About 130.2 million a year.", write: "" }],
    ["answer in million, step in full", "310,000 × $420 = 130.2 million dollars", { say: "", write: "$130,200,000 a year" }],
    ["answer in million, step in M", "310,000 × $420 = 130.2 million dollars", { say: "", write: "$130.2M" }],
  ])("millions (%s): hidden; the working stays", (_why, answer, leak) => {
    // today: the value is compared as written, so 130,200,000 and 130.2 (million) are different numbers
    expect(brain.hideAnswer([...TAM, leak], answer, pageText(ENTR))).toEqual(TAM);
  });
  it("millions, rounded: 'about $11.7 million' for $11,718,000 is hidden; the working (27,900) stays", () => {
    const leak: Step = { say: "So SAM is about 11.7 million dollars.", write: "" };
    expect(brain.hideAnswer([...SAM_STEPS, leak], "62,000 × 0.45 × $420 = $11,718,000", pageText(ENTR))).toEqual(SAM_STEPS);
  });
  it.each<[string, string, Step]>([
    ["working in parentheses first", "(3 days × $950) $2,850", { say: "", write: "(3 × $950) $2,850" }],
    ["working in parentheses, then a colon", "Wages to accrue (3 days × $950): $2,850", { say: "So we accrue 2,850.", write: "" }],
    ["the final in parentheses in the step", "$2,850", { say: "", write: "Wages Payable (2,850)" }],
    ["the final in parentheses in both", "3 days × $950 = (2,850)", { say: "", write: "(2,850)" }],
  ])("parentheses (%s): hidden; the working stays", (_why, answer, leak) => {
    // today: with the working in parentheses first and no "=", the final value is taken to be 3
    expect(brain.hideAnswer([...WAGES, leak], answer, pageText(ACCT))).toEqual(WAGES);
  });
  it.each<[string, string, Step]>([
    ["'(answer: B)'", "B", { say: "", write: "(answer: B)" }],
    ["'So the answer is B.'", "B", { say: "So the answer is B.", write: "" }],
    ["'(answer: B)' for the answer '(B) SAM'", "(B) SAM", { say: "", write: "(answer: B)" }],
  ])("a letter answer stated as the answer (%s) is hidden; 'Part B' headings and the working stay", (_why, answer, leak) => {
    const steps: Step[] = [{ say: "Part B, first the setup.", write: "Bi" }, ...SAM_STEPS];
    // today: an answer with no number hides nothing at all
    expect(brain.hideAnswer([...steps, leak], answer, pageText(ENTR))).toEqual(steps);
  });
});

// =================================================================================================================
// E2E. ask, lesson, "Your turn", answer, graded: the normal path and the fast look
// =================================================================================================================
describe("E2E a student works problem 14 with Milo: ask, lesson, 'Your turn', answer, graded", () => {
  /** A voice that says each line at once (and starts its first chunk). */
  const voice = () => {
    const said: string[] = [];
    return { said, say: async (t: string, onChunk: (i: number) => void) => void (said.push(t), onChunk(0)) };
  };
  const hooks = (v: ReturnType<typeof voice>, more?: (p: number, k: number) => Promise<boolean>) => ({
    say: v.say,
    sleep: async () => {},
    alive: () => true,
    interrupted: () => false,
    hush: () => {},
    onStep: () => {},
    onPart: () => {},
    ...(more ? { more } : {}),
  });
  /** Teach the lesson to the end: "next" after each "Ready for part X?". The run's last end, for finish(). */
  const teachAll = async (s: PartSession, plan: LessonPlan, last?: () => void) => {
    let part = 0;
    for (let guard = 0; guard < 10; guard++) {
      const run = s.go(part);
      if (part === plan.parts.length - 1 && last) {
        await flush();
        last(); // (the fast look: the "done" event ends the last part)
      }
      const end = await run;
      if (end.end === "waiting") {
        part = end.next; // the student says "next"
        continue;
      }
      return end;
    }
    throw new Error("the lesson never ended");
  };
  /** The answer, said: decided like the app does, graded through the real notebook, then the wait moves. */
  const answerIt = async (said: string, wait: AnswerWait) => {
    const st = stateOf(ACCT, wait.on, wait.on ? KEY.wages : "");
    const d = decideLesson(said, st, Q, NO_NAME);
    expect(d.do, `"${said}" while he waits`).toBe("answer");
    const asked: string[] = [];
    g.window!.milo.check = async (_l, a) => (asked.push(a), { ok: true, data: { correct: /2,?850/.test(a), feedback: /2,?850/.test(a) ? "Yes! 2,850." : "Not quite." } });
    const nb = mountNotebook();
    nb.ref.current!.check((d as { text: string }).text);
    await flush();
    expect(asked.length, "the answer went to the grader").toBe(1);
    expect(nb.feedback.length, "the grade came back").toBe(1);
    const f = nb.feedback[0];
    return afterCheck(wait, { correct: f.correct, feedback: f.text, not_an_answer: f.how.not_an_answer }, { typed: !!f.how.typed });
  };

  it("normal path: the whole lesson, 'Your turn.', '2850' -> graded right, the wait ends", async () => {
    expect(parse("teach me problem 14", { inLesson: false, awaitingAnswer: false }).kind, "the ask is a look at the problem").not.toBe("chat");
    const L = { ...LESSON, steps: linesFor(ACCT) };
    const plan = planLesson({ steps: L.steps, problem_text: pageText(ACCT), target_label: "14" }, WHOLE, rawParts(ACCT));
    const LABELS = ACCT.parts.map((p) => p.label.toUpperCase());
    expect(plan.parts.map((p) => p.label)).toEqual(LABELS);
    const v = voice();
    const s = new PartSession(plan, L.steps, WHOLE, "teach", hooks(v));
    const end = await teachAll(s, plan);
    expect(end.end).toBe("done");
    expect(v.said.filter((t) => /^Ready for part/.test(t))).toEqual(LABELS.slice(1).map((l) => `Ready for part ${l}?`));
    // finish()
    const yourTurn = needTurn();
    const f = yourTurn(yourTurn(TURN.NO_TURN!, { kind: "start" }).state, { kind: "finish", lesson: L, mode: "teach", byVoice: true });
    expect(f.say ?? "").toMatch(/^Your turn\./);
    const wait = fold([f.wait]);
    expect(wait.on).toBe(true);
    const r = await answerIt("2850", wait);
    expect(r.graded).toBe(true);
    expect(r.say).toBe("Yes! 2,850.");
    expect(r.wait.on, "answered right: no longer waiting").toBe(false);
  });

  it("fast look: the run ends on 'done' before the whole lesson is merged; 'Your turn.' comes with the check question; '2850' is graded", async () => {
    const live = new LiveLesson(livePlan(pageText(ACCT), WHOLE, rawParts(ACCT), "14"), WHOLE);
    expect(live.plan.parts.map((p) => p.label)).toEqual(ACCT.parts.map((p) => p.label.toUpperCase()));
    for (const st of linesFor(ACCT)) live.add(st);
    live.endLines(); // (steps_done: every line written; the last part waits for "done")
    // the live lesson as lookLive builds it: no check question yet
    const liveL = { found: true, target: null, topic: "", intro: "Problem 14.", steps: live.steps, answer: "", check_question: "", summary: "" };
    const v = voice();
    const s = new PartSession(live.plan, live.steps, WHOLE, "teach", hooks(v, (p, k) => live.waitFor(p, k)));
    const end = await teachAll(s, live.plan, () => live.finish()); // ("done" arrives: the run ends)
    expect(end.end).toBe("done");
    const yourTurn = needTurn();
    const s0 = yourTurn(TURN.NO_TURN!, { kind: "start" }).state;
    const f = yourTurn(s0, { kind: "finish", lesson: liveL, mode: "teach", byVoice: true }); // finish(): check_question is still ""
    expect(f.say ?? "").not.toMatch(/your turn/i);
    // ...then window.milo.look resolves and lookLive merges the whole lesson into the same object
    Object.assign(liveL, { ...LESSON, intro: liveL.intro, steps: live.steps });
    const m = yourTurn(f.state, { kind: "lesson_in", lesson: liveL, mode: "teach", byVoice: true });
    expect(m.say ?? "", "'Your turn.' once the check question is in").toMatch(/^Your turn\./);
    const wait = fold([f.wait, m.wait]);
    expect(wait.on, "the wait started").toBe(true);
    const r = await answerIt("Um, 2850", wait);
    expect(r.graded).toBe(true);
    expect(r.wait.on).toBe(false);
  });
});
