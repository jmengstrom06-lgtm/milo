// W2 round 4 (PR #181, review of 8f6a327). Behavior tests, run through the real code (no AI, no clock, no screen).
// Each group says what was wrong and the contract the fix must keep.
//   B1  The answer wait starts from the check question as it is WHEN "Your turn" is said. The fast look fills
//       check_question late (Object.assign on the live lesson), so the finish event must be worked out at finish /
//       skip ahead time from the live lesson, never saved when the lesson starts.
//   B2  No names list: "SAM", "Sam", "it's SAM", "I think it's sam" answer "TAM, SAM, or SOM?" and are graded. A word
//       in his check question, the lesson's answer or the problem is never blocked as a name. A name that is not in
//       the problem is never graded as right by code (the judge says not_an_answer, or it never reaches the judge).
//   S1  Walk-through yes / no: only a short reply (4 words at most) while the offer is open counts. Any lesson move
//       closes the offer, so a later "yes" to "Ready for part C?" moves to C.
//   S2  Grading feedback timing: thinking at once, a short line at ~2 s, a spoken give-up at ~8 s and the notebook
//       back to idle (never stuck "checking"); a grade that comes back after the lesson changed is dropped.
//   S3  A TYPED answer the judge calls not_an_answer gets a short line, not silence.
//   S4  hideAnswer hides only the part's final value (and its rounded forms and its words), never the working.
//   S5  Thinking talk while he waits ("let me think", "hmm", "okay", "one sec") is decided on the Mac: nothing.
//   Nits "no idea honestly", "beats me" give up; "sure" answers a yes / no check; "WHERE" answers a SQL clause check.
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem.
//
// CONTRACTS the fix must expose (see the report for the App.tsx lines that must call them):
//   lessonDecider:
//     - finishEvent(lesson, mode, opts: { outro?: string }): WaitEvent. Read at the moment of finish() / skipAhead()
//       from the LIVE lesson: { kind: "finish", mode, check: check_question is non-empty now, section: !!opts.outro }.
//     - walkOffer(prev, ev) with NO_OFFER: { open: boolean; at: number }. ev = { kind: "offer"; at } opens it; a
//       WaitEvent "move" | "start" | "gave_up" | "finish" closes it; "said" never changes it.
//     - walkReply(text, offerOpen: boolean): "yes" | "no" | null. Only a reply of 4 words at most, only while open.
//     - afterCheck(prev, r, how?: { typed?: boolean }): typed + not_an_answer -> say NOT_HEARD_ANSWER
//       ("I didn't catch an answer there. What do you get?"); spoken + not_an_answer stays quiet.
//     - decideOnMac / decideLesson: while he waits on the answer, thinking talk -> { do: "none" } (nothing said, no
//       router call). LessonDo gains { do: "none" }.
//   lessonParts:
//     - gradeFlow(check, { say, mood, checking, alive }): Promise<result | null>. checking(true) + mood "thinking" at
//       once; a short line at ~2 s if not back; at ~8 s a spoken give-up, checking(false), resolves null; a result
//       after alive() turned false resolves null and says nothing; checking(false) always at the end.
//   brain:
//     - hideAnswer(steps, answer, problem): the final value is the number after the last "=" (or "≈") in the answer,
//       else its first number. Only that value, its rounded forms (24.2 for 24.18) and its words ("six hundred
//       seventy" for 670) hide a step, and never when printed in the problem.
import fs from "node:fs";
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
import { decideLesson, decideOnMac, givesUp, type LessonState, type RouteSeen } from "../src/main/lessonDecider";
import * as LP from "../src/main/lessonParts";
import { planLesson, type PBox, type PStep } from "../src/main/lessonParts";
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
const linesFor = (p: SpringProblem): PStep[] =>
  p.parts.flatMap((x) => [0, 1].map((k) => ({ part: x.label, say: `Part ${x.label}, ${k ? "then the method" : "first the setup"}.`, write: `${x.label}${k ? "ii" : "i"}` })));
const planOf = (p: SpringProblem) => planLesson({ steps: linesFor(p), problem_text: pageText(p), target_label: String(p.number) }, WHOLE, rawParts(p));

const ACCT = prob("acct-adjusting"); // #14 (d: wages accrued = 2,850)
const MARK = prob("mark-clv"); // #11
const INSC_SQL = prob("insc-sql"); // #9
const ENTR = prob("entr-market-size"); // #3 (TAM, SAM, SOM)

/** His check question and the lesson's answer, per lesson. */
const KEY = {
  wages: "So what amount of wages should be accrued at December 31? $2,850",
  yesno: "So does a lower churn rate raise CLV? Yes",
  sam: "So which market counts only the students on the four campuses without in-unit laundry: TAM, SAM, or SOM? SAM",
  where: "So which SQL clause keeps only the Fort Worth customers before the GROUP BY? WHERE",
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

// ---- the wait, as a contract (round 3: answerWait / afterCheck exist) -----------------------------------------
type AnswerWait = { on: boolean; wrong?: number };
type WaitEvent =
  | { kind: "start" }
  | { kind: "finish"; mode: "teach" | "help" | "do"; check: boolean; section?: boolean }
  | { kind: "graded"; correct: boolean }
  | { kind: "gave_up" }
  | { kind: "move" }
  | { kind: "said"; text: string };
type Check = { correct: boolean; feedback: string; not_an_answer?: boolean };
type AfterCheck = { wait: AnswerWait; graded: boolean; say: string; offerHelp: boolean };
type LiveLesson = { check_question?: string | null; answer?: string; steps?: unknown[] };
type WalkOffer = { open: boolean; at: number };
type WalkEv = WaitEvent | { kind: "offer"; at: number };
const C = LD as unknown as {
  NO_WAIT: AnswerWait;
  answerWait: (prev: AnswerWait, ev: WaitEvent) => AnswerWait;
  afterCheck: (prev: AnswerWait, r: Check, how?: { typed?: boolean }) => AfterCheck;
  finishEvent?: (lesson: LiveLesson | null | undefined, mode: "teach" | "help" | "do", opts?: { outro?: string }) => WaitEvent;
  NO_OFFER?: WalkOffer;
  walkOffer?: (prev: WalkOffer, ev: WalkEv) => WalkOffer;
  walkReply?: (text: string, offerOpen: boolean) => "yes" | "no" | null;
  NOT_HEARD_ANSWER?: string;
};
const fold = (evs: WaitEvent[], from: AnswerWait = C.NO_WAIT) => evs.reduce((w, ev) => C.answerWait(w, ev), from);
const appSrc = () => fs.readFileSync("src/renderer/App.tsx", "utf8");
const notebookSrc = () => fs.readFileSync("src/renderer/Notebook.tsx", "utf8");

// =================================================================================================================
// B1. The wait starts from the check question as it is when "Your turn" is said
// =================================================================================================================
describe("B1 the finish event is worked out at finish time from the live lesson", () => {
  const needFinishEvent = () => {
    // contract: lessonDecider.finishEvent(lesson, mode, opts). Today App.tsx saves finishEv at speakLesson start
    // (check: !!L.check_question), while the fast look fills check_question later with Object.assign.
    expect(typeof C.finishEvent, "lessonDecider.finishEvent(lesson, mode, opts) is exported").toBe("function");
    return C.finishEvent!;
  };
  it("fast look: the lesson starts with check_question '', it is filled later, finish -> the wait is on", () => {
    const fe = needFinishEvent();
    // the live lesson as lookLive builds it before the whole lesson is in
    const L: LiveLesson = { check_question: "", answer: "", steps: [] };
    const atStart = fe(L, "teach", {}); // (what App.tsx saves today, at speakLesson start)
    expect(fold([{ kind: "start" }, atStart]).on, "frozen at start: no question yet, so no wait (the bug)").toBe(false);
    // the whole lesson comes in: lookLive merges it into the SAME object
    Object.assign(L, { check_question: "So what amount of wages should be accrued at December 31?", answer: "$2,850" });
    const atFinish = fe(L, "teach", {});
    expect(atFinish).toMatchObject({ kind: "finish", mode: "teach", check: true });
    const w = fold([{ kind: "start" }, atFinish]);
    expect(w.on, "worked out at finish: the wait is on").toBe(true);
    // ...so his spoken answer is graded
    for (const [rn, rt] of ROUTES) expect(decideLesson("2850", stateOf(ACCT, w.on, KEY.wages), rt, NO_NAME).do, rn).toBe("answer");
  });
  it("skip ahead reads it the same way (help mode too)", () => {
    const fe = needFinishEvent();
    const L: LiveLesson = { check_question: "" };
    Object.assign(L, { check_question: "So does a lower churn rate raise CLV?" });
    expect(fold([{ kind: "start" }, fe(L, "help", {})]).on).toBe(true);
  });
  it("guards: no question (empty or blank), do mode, or a section's wrap-up: off", () => {
    const fe = needFinishEvent();
    expect(fold([fe({ check_question: "" }, "teach", {})]).on).toBe(false);
    expect(fold([fe({ check_question: "   " }, "teach", {})]).on).toBe(false);
    expect(fold([fe(null, "teach", {})]).on).toBe(false);
    expect(fold([fe({ check_question: "So what is it?" }, "do", {})]).on).toBe(false);
    expect(fold([fe({ check_question: "So what is it?" }, "teach", { outro: "Next up: lab 3." })]).on).toBe(false);
  });
  it("App.tsx: finish() and skipAhead() work it out with finishEvent; it is no longer saved at speakLesson start", () => {
    const app = appSrc();
    // today: finishEv.current = { kind: "finish", mode: m, check: !!L.check_question, ... } at speakLesson start
    expect(app, "the finish event is not frozen from L at speakLesson start").not.toMatch(/finishEv\.current\s*=\s*\{[^}]*check:\s*!!L\.check_question/);
    expect((app.match(/\bfinishEvent\(/g) ?? []).length, "finishEvent( is called in finish() and in skipAhead()").toBeGreaterThanOrEqual(2);
  });
});

// =================================================================================================================
// B2. No names list: a word in the check question, the answer or the problem is never blocked
// =================================================================================================================
describe("B2 'SAM' answers 'TAM, SAM, or SOM?' (#3): no names list blocks it", () => {
  const SAMS = ["SAM", "Sam", "it's SAM", "I think it's sam", "sam."];
  it.each(SAMS)("'%s' is graded (decider on every route, sure or not, and parse)", (t) => {
    for (const [rn, rt] of ROUTES) {
      // today: "sam" is in a hard-coded list of names called across the room, so it is never an answer
      const d = decideLesson(t, stateOf(ENTR, true, KEY.sam), rt, NO_NAME);
      expect(d.do, `${rn}: ${t}`).toBe("answer");
      expect((d as { text?: string }).text ?? "", `${rn}: ${t}`).toMatch(/sam/i);
      expect(decideLesson(t, stateOf(ENTR, true, KEY.sam), rt, T).do, `trusted / ${rn}: ${t}`).toBe("answer");
    }
    expect(parse(t, awaitCtx(ENTR, KEY.sam)).kind, `parse: ${t}`).toBe("answer");
  });
  it("guard: with no check question pending, 'SAM' is not an answer", () => {
    for (const [rn, rt] of ROUTES) expect(decideLesson("SAM", stateOf(ENTR, false), rt, NO_NAME).do, rn).not.toBe("answer");
  });
  it.each(["Jessica", "mom"])("guard: '%s' (not in the problem) is never graded as right by code: not an answer, or the judge's not_an_answer grades nothing", (t) => {
    for (const [rn, rt] of ROUTES) {
      const d = decideLesson(t, stateOf(ENTR, true, KEY.sam), rt, NO_NAME);
      if (d.do !== "answer") continue;
      // it reached the judge: the judge says it was not an answer, and nothing is graded
      const r = C.afterCheck(fold([{ kind: "finish", mode: "teach", check: true }]), { correct: false, feedback: "", not_an_answer: true });
      expect(r.graded, `${rn}: ${t}`).toBe(false);
      expect(r.wait.on, `${rn}: ${t}`).toBe(true);
    }
  });
});

// =================================================================================================================
// S1. Walk-through yes / no
// =================================================================================================================
describe("S1 'Want me to walk through it?': only a short reply while the offer is open counts", () => {
  const need = () => {
    expect(typeof C.walkReply, "lessonDecider.walkReply(text, offerOpen) is exported").toBe("function");
    return C.walkReply!;
  };
  it.each<[string, "yes" | "no"]>([
    ["yes", "yes"],
    ["yeah walk me through it", "yes"],
    ["sure", "yes"],
    ["walk me through it", "yes"],
    ["no thanks", "no"],
    ["nope", "no"],
  ])("open: '%s' -> %s", (t, want) => {
    expect(need()(t, true)).toBe(want);
  });
  it.each(["no wait, why divide by five?", "yeah I'll be down in a minute", "yes but why is it three days and not five"])("open: '%s' is not a yes or no (too long, or a question)", (t) => {
    // today: App.tsx reads any line that STARTS with yes / no as the reply, whatever follows
    expect(need()(t, true)).toBeNull();
  });
  it("closed: 'yes' and 'no thanks' are not replies to it", () => {
    expect(need()("yes", false)).toBeNull();
    expect(need()("no thanks", false)).toBeNull();
  });
  it("a lesson move closes the offer: then 'yes' to 'Ready for part C?' moves to C", () => {
    expect(typeof C.walkOffer, "lessonDecider.walkOffer(prev, ev) is exported").toBe("function");
    expect(C.NO_OFFER, "lessonDecider.NO_OFFER is exported").toBeTruthy();
    const reply = need();
    const open = C.walkOffer!(C.NO_OFFER!, { kind: "offer", at: 1000 });
    expect(open.open).toBe(true);
    expect(C.walkOffer!(open, { kind: "said", text: "Want me to walk through it?" }).open, "a said line never closes it").toBe(true);
    for (const ev of [{ kind: "move" }, { kind: "start" }, { kind: "gave_up" }, { kind: "finish", mode: "teach", check: true }] as WaitEvent[]) {
      const after = C.walkOffer!(open, ev);
      expect(after.open, `${ev.kind} closes the offer`).toBe(false);
      expect(reply("yes", after.open), `${ev.kind}: "yes" is not a walk-through reply`).toBeNull();
    }
    // he went on to part B ("next"), finished it and asked "Ready for part C?": "yes" is a move to C
    const st = stateOf(ACCT, false, "", { cur: 1, waiting: true });
    const d = decideLesson("yes", st, Q, NO_NAME);
    expect(d).toMatchObject({ do: "nav", nav: { kind: "next" } });
  });
  it("App.tsx: homeworkRoute asks walkReply, and go() closes the offer", () => {
    const app = appSrc();
    expect(app, "homeworkRoute uses walkReply").toMatch(/\bwalkReply\(/);
    const go = app.slice(app.indexOf("const go = async (part: number"), app.indexOf("const end = await session.go(part"));
    expect(go.length).toBeGreaterThan(0);
    // today: go() sends { kind: "move" } to the wait but leaves walkAsk open
    expect(go, "go() closes the walk-through offer").toMatch(/walkOffer\(|walkAsk\.current\s*=\s*null/);
  });
});

// =================================================================================================================
// S2. Grading feedback timing
// =================================================================================================================
type GradeHooks = { say: (t: string) => unknown; mood: (m: string) => void; checking: (on: boolean) => void; alive: () => boolean };
const gradeFlow = (LP as unknown as { gradeFlow?: <R>(check: () => Promise<R>, h: GradeHooks) => Promise<R | null> }).gradeFlow;
const later = <V,>() => {
  let done!: (v: V) => void;
  let fail!: (e: unknown) => void;
  const p = new Promise<V>((r, j) => ((done = r), (fail = j)));
  return { p, done, fail };
};
const watch = (alive: () => boolean = () => true) => {
  const t0 = Date.now();
  const said: { at: number; text: string }[] = [];
  const moods: string[] = [];
  const checking: boolean[] = [];
  const h: GradeHooks = { say: (text) => void said.push({ at: Date.now() - t0, text }), mood: (m) => void moods.push(m), checking: (on) => void checking.push(on), alive };
  return { said, moods, checking, h };
};
const GRADE = { correct: false, feedback: "Not quite. Count the work days." };

describe("S2 grading: thinking at once, a line at ~2 s, a spoken give-up at ~8 s, never stuck 'checking'", () => {
  const need = () => {
    expect(typeof gradeFlow, "lessonParts.gradeFlow(check, { say, mood, checking, alive }) is exported").toBe("function");
    return gradeFlow!;
  };
  it("a grade that never comes back: thinking now, a short line by ~2 s, a give-up by ~8 s, back to idle", async () => {
    const flow = need();
    vi.useFakeTimers();
    const w = watch();
    const work = later<typeof GRADE>();
    let out: unknown = "pending";
    const run = flow(() => work.p, w.h).then((v) => (out = v));
    await vi.advanceTimersByTimeAsync(10);
    expect(w.checking[0], "checking shows at once").toBe(true);
    expect(w.moods, "the thinking look at once").toContain("thinking");
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.said, "nothing said in the first second").toEqual([]);
    await vi.advanceTimersByTimeAsync(1500); // 2.5 s
    expect(w.said.length, "a short line by ~2 s").toBe(1);
    expect(w.said[0].at).toBeGreaterThanOrEqual(1500);
    expect(w.said[0].text.split(/\s+/).length, w.said[0].text).toBeLessThanOrEqual(6);
    await vi.advanceTimersByTimeAsync(6000); // 8.5 s
    expect(w.said.length, "a spoken give-up by ~8 s").toBe(2);
    expect(w.said[1].at).toBeGreaterThanOrEqual(7000);
    expect(w.said[1].at).toBeLessThanOrEqual(9000);
    expect(w.said[1].text.trim().length).toBeGreaterThan(0);
    expect(w.said[1].text).not.toBe(w.said[0].text);
    expect(w.checking.at(-1), "the notebook is back to idle").toBe(false);
    expect(out, "gave up: no grade").toBeNull();
    // the grade turns up late: dropped, nothing more is said
    work.done(GRADE);
    await vi.advanceTimersByTimeAsync(100);
    await run;
    expect(out).toBeNull();
    expect(w.said.length).toBe(2);
  });
  it("a grade back in 1 s: no extra line, back to idle, the grade is handed on", async () => {
    const flow = need();
    vi.useFakeTimers();
    const w = watch();
    const work = later<typeof GRADE>();
    const run = flow(() => work.p, w.h);
    await vi.advanceTimersByTimeAsync(1000);
    work.done(GRADE);
    await expect(run).resolves.toEqual(GRADE);
    await vi.advanceTimersByTimeAsync(9000);
    expect(w.said, "nothing said by the flow").toEqual([]);
    expect(w.checking[0]).toBe(true);
    expect(w.checking.at(-1)).toBe(false);
  });
  it("a grade back at 5 s: the ~2 s line, then the grade, and no give-up after", async () => {
    const flow = need();
    vi.useFakeTimers();
    const w = watch();
    const work = later<typeof GRADE>();
    const run = flow(() => work.p, w.h);
    await vi.advanceTimersByTimeAsync(5000);
    work.done(GRADE);
    await expect(run).resolves.toEqual(GRADE);
    await vi.advanceTimersByTimeAsync(9000);
    expect(w.said.length, w.said.map((s) => s.text).join(" | ")).toBe(1);
    expect(w.checking.at(-1)).toBe(false);
  });
  it("the lesson changed while grading: the grade that comes back is dropped and nothing is said", async () => {
    const flow = need();
    vi.useFakeTimers();
    let live = true;
    const w = watch(() => live);
    const work = later<typeof GRADE>();
    const run = flow(() => work.p, w.h);
    await vi.advanceTimersByTimeAsync(1000);
    live = false; // "next", a new lesson, closed
    await vi.advanceTimersByTimeAsync(2000);
    work.done(GRADE);
    await expect(run).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(9000);
    expect(w.said, "nothing said over the new lesson").toEqual([]);
    expect(w.checking.at(-1), "never stuck checking").toBe(false);
  });
  it("a check that fails: back to idle, no grade", async () => {
    const flow = need();
    vi.useFakeTimers();
    const w = watch();
    const work = later<typeof GRADE>();
    const run = flow(() => work.p, w.h);
    await vi.advanceTimersByTimeAsync(500);
    work.fail(new Error("offline"));
    await expect(run).resolves.toBeNull();
    expect(w.checking.at(-1)).toBe(false);
  });
  it("wiring: the notebook's check (or App's gradeAnswer) runs through gradeFlow", () => {
    // today: Notebook.check awaits window.milo.check with no timer, so "checking" can stay on for good
    expect(`${appSrc()}\n${notebookSrc()}`).toMatch(/\bgradeFlow\(/);
  });
});

// =================================================================================================================
// S3. A typed answer the judge calls not_an_answer gets a line
// =================================================================================================================
describe("S3 a typed not-an-answer gets a short line, not silence", () => {
  const ON = () => fold([{ kind: "finish", mode: "teach", check: true }]);
  it("typed: 'I didn't catch an answer there. What do you get?', nothing graded, the wait stays", () => {
    const r = C.afterCheck(ON(), { correct: false, feedback: "", not_an_answer: true }, { typed: true });
    expect(r.graded).toBe(false);
    expect(r.wait.on).toBe(true);
    expect(r.offerHelp).toBe(false);
    // today: say is "" (silence)
    expect(r.say, "a short line").toMatch(/didn'?t catch an answer/i);
    expect(r.say).toMatch(/what do you get\?\s*$/i);
    expect(r.say).not.toMatch(/not quite|correct|nice|wrong/i);
    expect(C.NOT_HEARD_ANSWER, "lessonDecider.NOT_HEARD_ANSWER is exported").toBe(r.say);
  });
  it("guard: spoken (room talk) stays quiet, as before", () => {
    expect(C.afterCheck(ON(), { correct: false, feedback: "", not_an_answer: true }).say).toBe("");
    expect(C.afterCheck(ON(), { correct: false, feedback: "", not_an_answer: true }, { typed: false }).say).toBe("");
  });
  it("wiring: the notebook says whether the answer was typed, and App hands it to afterCheck", () => {
    expect(notebookSrc(), "Notebook passes typed to onFeedback").toMatch(/\btyped\b/);
    expect(appSrc(), "App.onFeedback passes typed to afterCheck").toMatch(/afterCheck\([^;]*\btyped\b/);
  });
});

// =================================================================================================================
// S4. hideAnswer hides only the final value
// =================================================================================================================
type Step = { say: string; write: string };
/** Normal teach steps for one numeric part of each of the 10 non-held problems with numeric parts: the working,
 *  never the final value. The AI's answer is written the way it often is: the working, then "= final". */
const NORMAL: { id: string; part: string; answer: string; steps: Step[] }[] = [
  {
    id: "acct-adjusting",
    part: "d",
    answer: "3 days × $950 = $2,850",
    steps: [
      { say: "A five-day week pays 4,750, so one day is 950.", write: "$4,750 ÷ 5 = $950 a day" },
      { say: "December 29, 30 and 31 are Monday to Wednesday, so 3 days.", write: "Mon, Tue, Wed = 3 days" },
      { say: "Now multiply the days by the daily wage.", write: "3 days × $950" },
    ],
  },
  {
    id: "acct-inventory",
    part: "e",
    answer: "$10,160 − $9,490 = $670",
    steps: [
      { say: "LIFO cost of goods sold is 10,160.", write: "LIFO COGS = $10,160" },
      { say: "FIFO cost of goods sold is 9,490.", write: "FIFO COGS = $9,490" },
      { say: "Higher cost means lower income, so subtract FIFO from LIFO.", write: "$10,160 − $9,490" },
    ],
  },
  {
    id: "acct-bankrec",
    part: "b",
    answer: "$1,500 − $45 − $610 − $54 = $791",
    steps: [
      { say: "The note the bank collected adds 1,500.", write: "+ $1,500 note" },
      { say: "The service charge, the NSF check and the 54 dollar error come off.", write: "− $45 − $610 − $54" },
      { say: "Add those up for the net change.", write: "1,500 − 45 − 610 − 54" },
    ],
  },
  {
    id: "mark-channel-breakeven",
    part: "a",
    answer: "$2.99 × 0.65 × 0.88 = $1.71",
    steps: [
      { say: "The retailer keeps 35 percent, so it pays 65 percent of 2.99.", write: "$2.99 × 0.65 = $1.94" },
      { say: "The distributor keeps 12 percent of that.", write: "× 0.88" },
      { say: "Multiply the two shares.", write: "$2.99 × 0.65 × 0.88" },
    ],
  },
  {
    id: "mark-clv",
    part: "a",
    answer: "$39 × 0.62 = $24.18",
    steps: [
      { say: "Margin is 62 percent of the 39 dollar price.", write: "m = $39 × 0.62" },
      { say: "Multiply the price by the margin rate.", write: "39 × 0.62" },
    ],
  },
  {
    id: "insc-excel",
    part: "d",
    answer: "$7,400 × 0.05 = $370",
    steps: [
      { say: "7,400 is at least 5,000 but under 10,000.", write: "$5,000 ≤ $7,400 < $10,000" },
      { say: "So the 5 percent rate applies.", write: "rate = 0.05" },
      { say: "Multiply the sale by that rate.", write: "$7,400 × 0.05" },
    ],
  },
  {
    id: "insc-bits",
    part: "c",
    answer: "4.5 × 8,000 = 36,000 Mb ÷ 60 = 600 s = 10 minutes",
    steps: [
      { say: "4.5 gigabytes is 4,500 megabytes, times 8 is 36,000 megabits.", write: "4.5 × 1,000 × 8 = 36,000 Mb" },
      { say: "At 60 megabits a second that is 600 seconds.", write: "36,000 ÷ 60 = 600 s" },
      { say: "Now turn the seconds into minutes.", write: "600 s ÷ 60" },
    ],
  },
  {
    id: "entr-market-size",
    part: "c",
    answer: "62,000 × 0.45 × 0.06 = 1,674 customers",
    steps: [
      { say: "45 percent of 62,000 is 27,900 students without in-unit laundry.", write: "62,000 × 0.45 = 27,900" },
      { say: "They can win 6 percent of that group.", write: "× 0.06" },
      { say: "Multiply the group by 6 percent.", write: "27,900 × 0.06" },
    ],
  },
  {
    id: "entr-unit-economics",
    part: "c",
    answer: "$16.50 × 12.5 = $206.25",
    steps: [
      { say: "Contribution is 28 minus 11.50, so 16.50 a month.", write: "$28 − $11.50 = $16.50" },
      { say: "Lifetime is 1 over 8 percent, so 12.5 months.", write: "1 ÷ 0.08 = 12.5 months" },
      { say: "Multiply the contribution by the lifetime.", write: "$16.50 × 12.5" },
    ],
  },
  {
    id: "entr-coffee-cart",
    part: "d",
    answer: "70 × 26 × $3.35 − $5,700 = $397",
    steps: [
      { say: "70 a day is over 60, so the second barista comes in and fixed cost is 5,700.", write: "$3,900 + $1,800 = $5,700" },
      { say: "Each cup contributes 3.35.", write: "$4.75 − $1.40 = $3.35" },
      { say: "70 cups for 26 days is 1,820 cups.", write: "70 × 26 = 1,820" },
      { say: "Now the contribution minus the fixed cost.", write: "1,820 × $3.35 − $5,700" },
    ],
  },
];
const nums = (s: string) => (s.replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

describe("S4 hideAnswer hides only the part's final value, never the working", () => {
  it("the fixtures are what they say: 10 non-held problems, and no normal step shows the final value", () => {
    expect(new Set(NORMAL.map((n) => n.id)).size).toBe(10);
    for (const n of NORMAL) {
      const p = prob(n.id); // (throws on a held problem)
      const part = p.parts.find((x) => x.label === n.part)!;
      const final = Number((part as { answer: number }).answer);
      expect(Number.isFinite(final), `${n.id} ${n.part} is numeric`).toBe(true);
      for (const s of n.steps) expect(nums(`${s.say} ${s.write}`), `${n.id}: ${s.write}`).not.toContain(final);
    }
  });
  it.each(NORMAL.map((n) => [n.id, n.part, n] as const))("%s part %s: every normal teach step stays", (_id, _part, n) => {
    const kept = brain.hideAnswer(n.steps, n.answer, pageText(prob(n.id)));
    // today: every number in the answer's working (950, 0.62, 27,900...) hides a step, so the working is dropped
    // (for mark-clv every step goes, and the part fails to fill)
    expect(kept.length, `kept: ${kept.map((s) => s.write).join(" | ")}`).toBeGreaterThan(0);
    expect(kept).toEqual(n.steps);
  });
  it("a step that shows the final ('3 days × $950 = $2,850') goes; the working ('3 days × $950') stays", () => {
    const n = NORMAL[0];
    const leak: Step = { say: "So 3 times 950 is 2,850.", write: "3 days × $950 = $2,850" };
    const kept = brain.hideAnswer([...n.steps, leak], n.answer, pageText(ACCT));
    expect(kept).not.toContainEqual(leak);
    expect(kept).toEqual(n.steps);
    // and with the answer written as the bare value
    expect(brain.hideAnswer([...n.steps, leak], "$2,850", pageText(ACCT))).toEqual(n.steps);
  });
  it("a rounded form of the final (24.2 for 24.18) goes too", () => {
    const n = NORMAL.find((x) => x.id === "mark-clv")!;
    const leak: Step = { say: "That's about 24.2 dollars a month.", write: "m ≈ $24.2" };
    const kept = brain.hideAnswer([...n.steps, leak], n.answer, pageText(MARK));
    expect(kept).not.toContainEqual(leak);
    expect(kept).toEqual(n.steps);
  });
  it("the final said in words ('six hundred seventy' for 670) goes too", () => {
    const n = NORMAL.find((x) => x.id === "acct-inventory")!;
    const leak: Step = { say: "So LIFO income is six hundred seventy dollars lower.", write: "LIFO income is lower" };
    const kept = brain.hideAnswer([...n.steps, leak], n.answer, pageText(prob("acct-inventory")));
    expect(kept).not.toContainEqual(leak);
    expect(kept).toEqual(n.steps);
  });
  it("through doPartFromText (teach): the working comes back, the final step does not", async () => {
    const n = NORMAL[0];
    const leak: Step = { say: "So 3 times 950 is 2,850.", write: "3 days × $950 = $2,850" };
    ai.queue.push({ ok: true, steps: [...n.steps, leak], answer: n.answer });
    const r = await brain.doPartFromText({ problem: pageText(ACCT), topic: "adjusting entries", part: "D", taught: "", mode: "teach" });
    // today: 3 and 950 hide every step, so it fails with "the part came back with only its answer"
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((r as { data: { steps: Step[] } }).data.steps).toEqual(n.steps);
  });
  it("guard: do mode keeps every step, the final one too", async () => {
    const n = NORMAL[0];
    const leak: Step = { say: "So 3 times 950 is 2,850.", write: "3 days × $950 = $2,850" };
    ai.queue.push({ ok: true, steps: [...n.steps, leak], answer: n.answer });
    const r = await brain.doPartFromText({ problem: pageText(ACCT), topic: "adjusting entries", part: "D", taught: "", mode: "do" });
    expect((r as { data: { steps: Step[] } }).data.steps).toEqual([...n.steps, leak]);
  });
});

// =================================================================================================================
// S5. Thinking talk while he waits: decided on the Mac, nothing said
// =================================================================================================================
describe("S5 'let me think', 'hmm', 'okay', 'one sec' while he waits: nothing (on the Mac, no router)", () => {
  const THINK = ["let me think", "hmm", "okay", "one sec", "hmm, let me think"];
  it.each(THINK)("'%s' -> { do: 'none' } on the Mac and on every route", (t) => {
    const st = stateOf(ACCT, true, KEY.wages);
    // today: no Mac decision (the router is asked: chat leaves, lesson/question answers it as a question, router
    // down says "Sorry, I missed that"), and "one sec" is a stop
    expect(decideOnMac(t, st), `on the Mac: ${t}`).toEqual({ do: "none" });
    for (const [rn, rt] of ROUTES) {
      expect(decideLesson(t, st, rt, NO_NAME), `${rn}: ${t}`).toEqual({ do: "none" });
      expect(decideLesson(t, st, rt, T), `trusted / ${rn}: ${t}`).toEqual({ do: "none" });
    }
  });
  it("guards: an answer is still an answer, 'I don't know' still gets help, 'stop' still stops; not waiting, 'one sec' still stops", () => {
    const st = stateOf(ACCT, true, KEY.wages);
    expect(decideLesson("2850", st, DOWN, NO_NAME).do).toBe("answer");
    expect(decideLesson("I don't know", st, DOWN, NO_NAME).do).toBe("explain_again");
    expect(decideLesson("stop", st, DOWN, NO_NAME).do).toBe("stop");
    expect(decideLesson("one sec", stateOf(ACCT, false), DOWN, NO_NAME).do).toBe("stop");
  });
});

// =================================================================================================================
// Nits
// =================================================================================================================
describe("Nit: 'no idea honestly' and 'beats me' give up", () => {
  it.each(["no idea honestly", "beats me"])("'%s' -> a new explanation on every route", (t) => {
    // today: neither is in the give-up list
    expect(givesUp(t), t).toBe(true);
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, `${rn}: ${t}`).toBe("explain_again");
  });
});

describe("Nit: 'sure' answers a yes / no check question", () => {
  it("'sure' to 'does a lower churn rate raise CLV?' is graded (decider and parse)", () => {
    // today: "sure" is a nod, never an answer, even to a yes / no question
    for (const [rn, rt] of ROUTES) expect(decideLesson("sure", stateOf(MARK, true, KEY.yesno), rt, NO_NAME).do, rn).toBe("answer");
    expect(parse("sure", awaitCtx(MARK, KEY.yesno)).kind).toBe("answer");
  });
  it("guard: 'sure' to 'what amount of wages...?' is not an answer", () => {
    for (const [rn, rt] of ROUTES) expect(decideLesson("sure", stateOf(ACCT, true, KEY.wages), rt, NO_NAME).do, rn).not.toBe("answer");
  });
});

describe("Nit: 'WHERE' answers a check about SQL clauses (#9)", () => {
  it.each(["WHERE", "where clause", "the where clause", "it's WHERE"])("'%s' is graded (decider and parse)", (t) => {
    // today: "where" starts a question, so the clause's own name is never an answer
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(INSC_SQL, true, KEY.where), rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
    expect(parse(t, awaitCtx(INSC_SQL, KEY.where)).kind, `parse: ${t}`).toBe("answer");
  });
  it.each(["where is that?", "where do I put it"])("guard: '%s' is still a question", (t) => {
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(INSC_SQL, true, KEY.where), rt, NO_NAME).do, `${rn}: ${t}`).not.toBe("answer");
    expect(parse(t, awaitCtx(INSC_SQL, KEY.where)).kind).not.toBe("answer");
  });
});
