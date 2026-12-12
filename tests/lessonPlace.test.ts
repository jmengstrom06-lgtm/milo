// W2: the lesson keeps its place (Day-1 audit, Dec 12: /tmp/day1/homework.md F3 + F5, /tmp/day1/tutor.md gap 2).
// Three ways the student lost his place in a lesson, each run through the real code (no AI, no clock):
//   1. A part the AI wrote no lines for was skipped with no word: B went straight into D, and "part C" got
//      "I only see parts A to E here" although C is printed on the page.
//   2. Everyday wordings ("Milo, start over", "skip it", "explain that again", "still don't get it") needed the
//      online router. With it slow or down he said "Sorry, I missed that".
//   3. "What about problem 39?" (or "what about 2 and 3") inside a lesson on 38 stayed a question about 38.
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem.
// $0: a fake voice, a recorded lesson, no speech API.
import { describe, expect, it } from "vitest";
import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { BoxDirector, LiveLesson, PartSession, isReexplain, livePlan, navMove, planLesson, runParts, type LessonPlan, type PBox, type PStep, type RunEnd } from "../src/main/lessonParts";
import { decideLesson, MISSED, type LessonDo, type LessonState, type RouteSeen } from "../src/main/lessonDecider";

// ---- fixtures: spring problems as they would sit on the page ------------------------------------------------
const WHOLE: PBox = { x: 0, y: 80, width: 640, height: 600 };
const PART_BOX = (i: number): PBox => ({ x: 10, y: 100 + i * 60, width: 600, height: 50 });
const prob = (id: string): SpringProblem => {
  const p = springProblems.find((q) => q.id === id);
  if (!p) throw new Error(`no spring problem ${id}`);
  if (p.held) throw new Error(`${id} is held: release gate only, never used for tests like these`);
  return p;
};
/** The problem exactly as printed: number, title, text, table, and every part's own words. */
const pageText = (p: SpringProblem) =>
  `${p.number}. ${p.title}. ${p.text}${p.table ? "\n" + p.table.map((r) => r.join(" ")).join("\n") : ""}\n${p.parts.map((x) => `${x.label}. ${x.ask}`).join("\n")}`;
const rawParts = (p: SpringProblem) => p.parts.map((x, i) => ({ label: x.label, starts: x.ask.split(" ").slice(0, 4).join(" "), box: PART_BOX(i) }));
/** Two lines for each part of the problem except the ones in `skip` (the AI left those out). */
const linesFor = (p: SpringProblem, skip: string[] = []): PStep[] =>
  p.parts.filter((x) => !skip.includes(x.label)).flatMap((x) => [0, 1].map((k) => ({ part: x.label, say: `Part ${x.label}, line ${k}: ${x.ask}`, write: `${x.label}${k}` })));
/** The lesson's plan, from the real planLesson. */
const planOf = (p: SpringProblem, steps = linesFor(p)) => planLesson({ steps, problem_text: pageText(p), target_label: String(p.number) }, WHOLE, rawParts(p));
/** The decider's view of a lesson on this problem. The printed text rides along (W2: a number printed in the problem
 *  is a value in it, never another problem). */
const stateOf = (p: SpringProblem, over: Partial<LessonState> = {}): LessonState =>
  ({ plan: planOf(p), cur: 0, waiting: false, canResume: false, problemText: pageText(p), ...over }) as LessonState;

const T = { trusted: true }; // "Milo, ..." heard on this Mac, push-to-talk, or typed
const NO_NAME = { trusted: false }; // a line in the reply window: could be anyone near the mic
const DOWN: RouteSeen = null; // the router did not answer (slow, offline, failed)
const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };

// Five-part and four-part problems in four classes (none held).
const ACCT = prob("acct-adjusting"); // #14, parts a-e
const MARK = prob("mark-clv"); // #11, parts a-d
const INSC = prob("insc-bits"); // #15, parts a-d
const ENTR = prob("entr-coffee-cart"); // #10, parts a-e
const ENGL = prob("engl-rhetorical"); // #2, parts a-c
const ACCT_INV = prob("acct-inventory"); // #22, parts a-e

// =================================================================================================================
// 1. A part with no lines is never skipped silently
// =================================================================================================================
describe("W2.1 a printed part the AI wrote no lines for is never skipped in silence", () => {
  const SKIP_C = [ACCT, MARK, INSC, ENTR];

  /** Play the lesson in teach mode, saying "yes" at every "Ready for part X?", and keep everything he says. */
  async function teachThrough(plan: LessonPlan, steps: PStep[], more?: (p: number, k: number) => Promise<boolean>) {
    const said: string[] = [];
    const ends: RunEnd[] = [];
    const director = new BoxDirector(plan, WHOLE);
    const deps = {
      say: async (t: string, onChunk: (c: number) => void) => void (said.push(t), onChunk(0)),
      sleep: async () => {},
      alive: () => true,
      interrupted: () => false,
      onStep: () => {},
      onPart: () => {},
      ...(more ? { more } : {}),
    };
    let end = await runParts(plan, steps, director, { mode: "teach", fromPart: 0 }, deps);
    ends.push(end);
    for (let guard = 0; end.end === "waiting" && guard < 12; guard++) {
      end = await runParts(plan, steps, director, { mode: "teach", fromPart: end.next }, deps);
      ends.push(end);
    }
    return { said, ends };
  }
  /** Part C came up before anything of part D: he said "part C" (asked, announced, or worked it out), or the run
   *  stopped on part C so the app can work it out. Never B straight into D. */
  function cBeforeD(said: string[], ends: RunEnd[], plan: LessonPlan) {
    const firstD = said.findIndex((t) => /^Part d, line|\bready for part d\b/i.test(t));
    const firstC = said.findIndex((t) => /\bpart c\b/i.test(t));
    const iC = plan.parts.findIndex((q) => q.label === "C");
    const stoppedOnC = iC >= 0 && ends.some((e) => e.end !== "done" && e.end !== "waiting" && (e as { part?: number }).part === iC);
    return { firstC, firstD, ok: (firstC >= 0 && (firstD < 0 || firstC < firstD)) || (stoppedOnC && firstD < 0) };
  }

  it.each(SKIP_C.map((p) => [p.id, p] as const))("%s, streamed (the lesson arrives line by line): part C is not jumped over", async (_id, p) => {
    const live = new LiveLesson(livePlan(pageText(p), WHOLE, rawParts(p), String(p.number)), WHOLE);
    for (const s of linesFor(p, ["c"])) live.add(s);
    live.endLines();
    live.finish();
    const { said, ends } = await teachThrough(live.plan, live.steps, (pp, k) => live.waitFor(pp, k));
    const r = cBeforeD(said, ends, live.plan);
    // today: "Part b, line 1" is followed by "Part d, line 0" with no "Ready for part D?" and no word about C
    expect(r.ok, `heard: ${said.map((t) => t.slice(0, 22)).join(" | ")}`).toBe(true);
  });

  it.each(SKIP_C.map((p) => [p.id, p] as const))("%s, the finished lesson: part C is not jumped over", async (_id, p) => {
    const steps = linesFor(p, ["c"]);
    const plan = planOf(p, steps);
    const said: string[] = [];
    const ends: RunEnd[] = [];
    const session = new PartSession(plan, steps, WHOLE, "teach", {
      say: async (t: string, onChunk: (c: number) => void) => void (said.push(t), onChunk(0)),
      sleep: async () => {},
      alive: () => true,
      interrupted: () => false,
      hush: () => {},
      flow: () => false,
      onStep: () => {},
      onPart: () => {},
    });
    let end = await session.go(0);
    ends.push(end);
    for (let guard = 0; end.end === "waiting" && guard < 12; guard++) ends.push((end = await session.go(end.next)));
    const r = cBeforeD(said, ends, plan);
    // today: after part B he asks "Ready for part D?"
    expect(r.ok, `heard: ${said.map((t) => t.slice(0, 22)).join(" | ")}`).toBe(true);
  });

  it.each(SKIP_C.map((p) => [p.id, p] as const))("%s: 'next' from part B lands on part C, and 'part C' is a part he can go to", (_id, p) => {
    const plan = planOf(p, linesFor(p, ["c"]));
    expect(plan.total).toBe(p.parts.length);
    const iB = plan.parts.findIndex((q) => q.label === "B");
    expect(iB).toBeGreaterThanOrEqual(0);
    const next = navMove(plan, iB, { kind: "next" });
    // today: next from B goes to D
    expect("go" in next ? plan.parts[next.go]?.label : next).toBe("C");
    const toC = navMove(plan, 0, { kind: "part", label: "C", only: false });
    // today: "I only see parts A to E here." (C is printed, and that very line names it)
    expect("go" in toC ? plan.parts[toC.go]?.label : toC).toBe("C");
  });

  it("the decider: 'Milo, go to part C' is a move to C, never 'I only see parts A to E here'", () => {
    const st: LessonState = { ...stateOf(ACCT), plan: planOf(ACCT, linesFor(ACCT, ["c"])) };
    const d = decideLesson("Milo, go to part C", st, DOWN, T);
    expect(d).toEqual({ do: "nav", nav: { kind: "part", label: "C", only: false } });
  });

  // ---- what must NOT change ----
  it("guard: every part with lines is still said in order, A to the end, each with one 'Ready for…?'", async () => {
    for (const p of SKIP_C) {
      const steps = linesFor(p);
      const plan = planOf(p, steps);
      const { said } = await teachThrough(plan, steps);
      const heads = said.filter((t) => /^Part [a-e], line 0|^Ready for part/.test(t)).map((t) => t.replace(/, line 0.*$/, "").replace(/\?$/, ""));
      const want = p.parts.flatMap((x, i) => [...(i ? [`Ready for part ${x.label.toUpperCase()}`] : []), `Part ${x.label}`]);
      expect(heads, p.id).toEqual(want);
    }
  });
  it("guard: 'just do part B' (lines for B alone) speaks part B only: no word about A, C or the rest", async () => {
    const steps: PStep[] = [0, 1].map((k) => ({ part: "b", say: `Part b, line ${k}: ${ACCT.parts[1].ask}`, write: `b${k}` }));
    const plan = planOf(ACCT, steps);
    const iB = plan.parts.findIndex((q) => q.label === "B");
    expect(iB).toBeGreaterThanOrEqual(0);
    const said: string[] = [];
    const end = await runParts(plan, steps, new BoxDirector(plan, WHOLE), { mode: "teach", fromPart: iB, only: true }, {
      say: async (t, onChunk) => void (said.push(t), onChunk(0)),
      sleep: async () => {},
      alive: () => true,
      interrupted: () => false,
      onStep: () => {},
      onPart: () => {},
    });
    expect(end).toEqual({ end: "done" });
    expect(said).toEqual(steps.map((s) => s.say));
  });
  it("guard: parts that are not printed in the problem are still never shown or announced", () => {
    const fake = [...rawParts(ENGL), { label: "d", starts: "Write a rebuttal", box: PART_BOX(3) }];
    const steps = [...linesFor(ENGL), { part: "d", say: "Part d, line 0", write: "d0" }];
    const plan = planLesson({ steps, problem_text: pageText(ENGL), target_label: "2" }, WHOLE, fake);
    expect(plan.parts.map((q) => q.label)).toEqual([""]);
    expect(plan.total).toBe(1);
  });
});

// =================================================================================================================
// 2. Everyday wordings work with the router down
// =================================================================================================================
describe("W2.2 everyday lesson wordings are understood on this Mac, with the router down", () => {
  const onC = (p: SpringProblem) => stateOf(p, { cur: 2 });

  it.each([ACCT, MARK, INSC].map((p) => [p.id, p] as const))("%s: 'Milo, start over' from part C goes back to part A", (_id, p) => {
    for (const t of ["Milo, start over", "start over", "Milo, start over from the beginning", "let's start over"]) {
      // today: "Sorry, I missed that. Say it one more time?"
      expect(decideLesson(t, onC(p), DOWN, T), t).toEqual({ do: "nav", nav: { kind: "part", label: "A", only: false } });
    }
  });
  it("'Milo, start over' on a one-part problem says it again from the top", () => {
    const one = planLesson({ steps: [{ say: "First, the setup.", write: "x" }, { say: "Then solve.", write: "y" }], problem_text: pageText(ENTR), target_label: "10" }, WHOLE);
    expect(one.parts).toHaveLength(1);
    expect(decideLesson("Milo, start over", { plan: one, cur: 0, waiting: false, canResume: false }, DOWN, T)).toEqual({ do: "nav", nav: { kind: "repeat" } });
  });

  it.each([ACCT, MARK, INSC].map((p) => [p.id, p] as const))("%s: 'Milo, skip it' / 'skip this part' mid-part goes on to the next part", (_id, p) => {
    const st = stateOf(p, { cur: 1 });
    for (const t of ["Milo, skip it", "skip it", "Milo, skip this part", "skip this part"]) {
      // today "skip it": "Sorry, I missed that" ("skip this part" already works: kept here so a fix can't lose it)
      expect(decideLesson(t, st, DOWN, T), t).toEqual({ do: "nav", nav: { kind: "next" } });
    }
  });

  const AGAIN = ["explain that again", "Milo, explain that again", "explain it again", "go over that again", "can you go over that again", "still don't get it", "I still don't get it"];
  it.each(AGAIN)("'%s' is a new explanation (explain_again), with the router down", (t) => {
    // today: isReexplain is false, so "Sorry, I missed that" (or a question)
    expect(isReexplain(t), t).toBe(true);
    for (const p of [ACCT, MARK, ENGL]) expect(decideLesson(t, stateOf(p, { cur: 1 }), DOWN, T), `${p.id}: ${t}`).toEqual({ do: "explain_again" });
  });
  it.each(AGAIN)("'%s' is a new explanation even when the router picks repeat (repeat = the same words again)", (t) => {
    expect(decideLesson(t, stateOf(MARK, { cur: 1 }), { kind: "lesson", lesson_action: "repeat" }, T), t).toEqual({ do: "explain_again" });
  });

  // ---- what must NOT change ----
  it("guard: 'repeat that' / 'say that again' / 'one more time' still repeat the same words (not a new explanation)", () => {
    for (const t of ["repeat that", "say that again", "one more time", "Milo, repeat that"]) expect(decideLesson(t, stateOf(ACCT, { cur: 1 }), DOWN, T), t).toEqual({ do: "nav", nav: { kind: "repeat" } });
  });
  it("guard: a question that mentions starting over or explaining is still a question, never a move", () => {
    for (const t of ["should I start over?", "do I have to start over on this one?", "I don't get why the salvage value comes off first", "why do we explain the salvage first?"])
      expect(decideLesson(t, stateOf(ACCT, { cur: 1 }), DOWN, T), t).toEqual({ do: "question" });
  });
  it("guard: going over or starting another problem is not this lesson", () => {
    for (const t of ["go over problem 22 again", "let's start over with problem 31", "explain problem 31 again"]) expect(decideLesson(t, stateOf(ACCT, { cur: 1 }), DOWN, T).do, t).toBe("leave");
  });
  it("guard: a bare 'skip it' with no name (a roommate about a song) never moves the lesson", () => {
    const d = decideLesson("skip it", stateOf(ACCT, { cur: 1 }), DOWN, NO_NAME);
    expect(d.do).not.toBe("nav");
  });
});

// =================================================================================================================
// 3. A topic jump leaves the open lesson
// =================================================================================================================
describe("W2.3 another problem named inside a lesson leaves it, even when the router calls it a lesson question", () => {
  // the stats lesson from the Dec 7 run (problem 38, parts a-c), as in tests/lessonDecider.test.ts
  const BOX = { x: 0, y: 0, width: 10, height: 10 };
  const plan38: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
  const st38 = { plan: plan38, cur: 0, waiting: false, canResume: false, problemText: "38. A survey of 500 voters. a. Find the sample proportion. b. Find the margin of error. c. Build the interval." } as LessonState;

  it("'what about problem 39?' in the lesson on 38 (router: lesson / question) leaves", () => {
    // today: "question" (an answer about problem 38)
    expect(decideLesson("what about problem 39?", st38, Q, T).do).toBe("leave");
  });

  // [open problem, what was said]: another problem, by its word or by a bare number not printed in the problem
  const JUMPS: [SpringProblem, string][] = [
    [ACCT_INV, "what about problem 31?"],
    [MARK, "how do I do question 5?"],
    [MARK, "what about 2 and 3"],
    [MARK, "what about 2 and 3?"],
    [MARK, "ok I got it. what about 2 and 3?"],
    [INSC, "can we do 39"],
    [INSC, "number 40 now"],
    [ENTR, "can we do 13"],
    [ENGL, "can we do 5 now"],
    [ACCT, "what about 17"],
    [ACCT, "do 22 next"],
  ];
  it.each(JUMPS.map(([p, t]) => [p.id, t, p] as const))("%s: '%s' leaves (router says lesson / question)", (_id, t, p) => {
    expect(decideLesson(t, stateOf(p), Q, T).do).toBe("leave");
  });
  it.each(JUMPS.map(([p, t]) => [p.id, t, p] as const))("%s: '%s' leaves (router down)", (_id, t, p) => {
    expect(decideLesson(t, stateOf(p), DOWN, T).do).toBe("leave");
  });
  it.each(JUMPS.map(([p, t]) => [p.id, t, p] as const))("%s: '%s' leaves (router says chat)", (_id, t, p) => {
    expect(decideLesson(t, stateOf(p), { kind: "chat" }, T).do).toBe("leave");
  });

  // ---- what must NOT change: values printed in the problem, the open problem's own number, part names ----
  const STAYS: [SpringProblem, string, LessonDo["do"]][] = [
    [ACCT, "why is it 4750?", "question"],
    [ACCT, "where did 54,000 come from?", "question"],
    [ACCT, "where did the 6000 come from", "question"],
    [ACCT, "what about 12", "question"], // "a 12-month insurance policy": a value in the problem
    [ACCT, "what about 6000?", "question"], // "$6,000 salvage value"
    [ACCT, "what about 14", "question"], // the open problem's own number
    [MARK, "why is it 0.94?", "question"],
    [MARK, "what about 95", "question"], // "It costs $95 to acquire"
    [MARK, "why do we use 39 and not 24.18?", "question"],
    [INSC, "what about 8?", "question"], // "1 byte = 8 bits"
    [INSC, "what about 26", "question"], // "an IPv4 /26 subnet"
    [INSC, "why is it 182?", "question"],
    [ENTR, "what about 70?", "question"], // "Monthly profit at 70 cups a day" (part d's own words)
    [ENTR, "do 58 and 70 give the same answer?", "question"],
    [ENGL, "what about 6", "question"], // "the Route 6 bus"
  ];
  it.each(STAYS.map(([p, t, d]) => [p.id, t, d, p] as const))("guard %s: '%s' stays in the lesson", (_id, t, want, p) => {
    expect(decideLesson(t, stateOf(p), Q, T).do).toBe(want);
    expect(decideLesson(t, stateOf(p), DOWN, T).do).not.toBe("leave");
  });
  it("guard: part names are never another problem", () => {
    for (const p of [ACCT, MARK, INSC]) {
      expect(decideLesson("what about part c", stateOf(p), { kind: "lesson", lesson_action: "part", part: "c" }, T), p.id).toEqual({ do: "nav", nav: { kind: "part", label: "C", only: false } });
      expect(decideLesson("what about part c", stateOf(p), DOWN, T), p.id).toEqual({ do: "nav", nav: { kind: "part", label: "C", only: false } });
      expect(decideLesson("go to part 2", stateOf(p), DOWN, T).do, p.id).not.toBe("leave");
    }
  });
  it("guard: the open problem asked for again is the same lesson from the top, not a leave", () => {
    expect(decideLesson("teach me problem 14", stateOf(ACCT, { cur: 2 }), DOWN, T)).toEqual({ do: "nav", nav: { kind: "part", label: "A", only: false } });
  });
  it("guard: the router down and nothing it can be sure of still asks again (never a guess)", () => {
    expect(decideLesson("let's see the second one", stateOf(MARK), DOWN, T)).toEqual({ do: "say", say: MISSED });
  });
});
