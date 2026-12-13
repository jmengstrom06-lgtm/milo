// #180 follow-ups, round 6 (PR #179): the list gate, made principled.
//
// BLOCKER: with the lesson on one part (or answer_part set), judge() in src/main/mathcheck.ts reads an answer as a
// list of every part whenever its items are bare, restate no printed number and repeat no value (round 4's gate,
// widened to answer_part in round 5: `listOk`, mathcheck.ts:944, used at :945). An answer whose WORKING happens to
// hold n bare values passes that gate, so each value is compared with another part's result and the right answer is
// flagged on parts it never meant to answer:
//   - the ball, lesson on part b: "2.04 s; 10 m/s; 20.4 m" (time, average speed, height) flags parts b and c;
//   - entr-coffee-cart, lesson on part d: "1,820 cups; $6,097; $5,700; $397" (cups, revenue, cost, profit) flags
//     parts a, b and c;
//   - acct-adjusting, lesson on part e, worked vertically ("$3,200\n- $2,400\n- $4,500\n- $2,850\n----------\n-$6,550",
//     the same ending "($6,550)", or "$3,200\n-$2,400\n-$4,500\n-$2,850\n-$6,550") flags parts a to c, or a to d.
// The same happens with answer_part empty, set to the lesson's part, or set to another part (a).
//
// OVERSEER RULE this file asks for:
//   When the lesson covers one part (lessonOne) OR answer_part names a part, the list reading may judge other parts
//   only if every item but at most one equals its own part's computed value.
//     - one slip is still caught, on its own part (tests/mathFollowups2-5 hold those guards);
//     - otherwise the named part decides, exactly as #180 does (the lesson's part first, then answer_part);
//     - when the lesson covers no part or all parts AND answer_part is empty, the list reading works as today.
// Every case below has two or more items that are not their own part's value, so only the named part is judged.
//
// Every case runs on both roads the app takes (as in tests/mathFollowups2-5):
//   - the lesson (mathFlow.ts checkLessonMath / checkStreamedMath: checkMath(lessonText, answer, ..., problem_text,
//     { steps }), then mathNote), and
//   - milo:part-do (mathFlow.ts checkPartMath: checkMath(partCheckText(...), answer, ..., problem,
//     partCheckOpts(part, steps))),
// with and without calculator units. Every test here FAILS on 5b389b6.
// The AI is stubbed (no network, no paid calls); the calculator is the real sandbox worker.
import { describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({ code: "return 0;", parts: undefined as unknown, units: undefined as unknown, answer_part: undefined as unknown }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async () => ({
    ok: true,
    data: {
      code: ai.code,
      checkable: true,
      ...(ai.parts !== undefined ? { parts: ai.parts } : {}),
      ...(ai.units !== undefined ? { units: ai.units } : {}),
      ...(ai.answer_part !== undefined ? { answer_part: ai.answer_part } : {}),
    },
  }),
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { checkMath, mathNote, type MathVerdict } from "../src/main/mathcheck";
import { checkLessonMath, checkPartMath, checkStreamedMath, partCheckOpts, partCheckText } from "../src/main/mathFlow";

// ---------------------------------------------------------------- helpers (same harness as mathFollowups2-5)
function P(id: string): SpringProblem {
  const p = springProblems.find((q) => q.id === id);
  if (!p) throw new Error(`no spring problem ${id}`);
  if (p.held) throw new Error(`${id} is held (release gate only): never use it in a test`);
  return p;
}
const pageText = (p: SpringProblem) =>
  `${p.number}. ${p.title}. ${p.text}${p.table ? " " + p.table.map((r) => r.join(" ")).join(" ") : ""} ${p.parts.map((x) => `${x.label}. ${x.ask}`).join(" ")}`;
type Step = { say: string; write: string; part?: string };
const lessonText = (topic: string, steps: Step[]) => `${topic}. ${steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;
const TOPIC = "Homework";
const flagged = (v: MathVerdict) => (v.parts ?? []).filter((p) => p.ok === false).map((p) => p.label);
const judged = (v: MathVerdict) => (v.parts ?? []).filter((p) => p.ok !== null).map((p) => [p.label, p.ok]);
const show = (v: MathVerdict) => `${v.status} ${JSON.stringify(v.parts)}`;

type Calc = { code: string; labels: string[]; units?: string[]; answerPart?: string };
const setCalc = (c: Calc) => {
  ai.code = c.code;
  ai.parts = c.labels;
  ai.units = c.units;
  ai.answer_part = c.answerPart;
};
const lessonVerdict = (c: Calc, given: string, steps: Step[], answer: string) => (setCalc(c), checkMath(lessonText(TOPIC, steps), answer, undefined, undefined, given, { steps }));
const partVerdict = (c: Calc, given: string, part: string, steps: Step[], answer: string) => {
  setCalc(c);
  const bare = steps.map(({ say, write }) => ({ say, write }));
  return checkMath(partCheckText(TOPIC, given, part, bare), answer, undefined, undefined, given, partCheckOpts(part, bare));
};
const lessonOf = (given: string, steps: Step[], answer: string) => ({
  found: true,
  target: { x: 100, y: 100, width: 600, height: 300 },
  topic: TOPIC,
  intro: "Let's do it.",
  problem_text: given,
  steps,
  answer,
  check_question: "",
  summary: "",
});
const spyRedo = (L: unknown) => {
  const calls: string[] = [];
  const fn = async (request: string) => (calls.push(request), { ok: true as const, data: L as never });
  return { calls, fn };
};
const UNITS: { why: string; on: boolean }[] = [
  { why: "no calculator units", on: false },
  { why: "calculator units given", on: true },
];
const apTag = (ap: string) => (ap ? `answer_part=${ap}` : "answer_part empty");
const q = (s: string) => JSON.stringify(s);

// ---------------------------------------------------------------- the problems
type Kit = { code: string; labels: string[]; units: string[] };
const withUnits = (c: Kit, on: boolean, answerPart = ""): Calc => ({ code: c.code, labels: c.labels, units: on ? c.units : undefined, answerPart: answerPart || undefined });

const BALL = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) When does it land?";
const BALL_CALC: Kit = { code: "return [2.04, 20.4, 4.08];", labels: ["a", "b", "c"], units: ["s", "m", "s"] };
const COFFEE = pageText(P("entr-coffee-cart"));
const COFFEE_CALC: Kit = {
  code: "return [Math.ceil(3900/3.35), Math.ceil(Math.ceil(3900/3.35)/26), 58*26*3.35 - 3900, 70*26*3.35 - 5700];",
  labels: ["a", "b", "c", "d"],
  units: ["units", "units", "$", "$"],
};
const ADJ = pageText(P("acct-adjusting"));
const ADJ_CALC: Kit = {
  code: "return [7200/12*4, (54000-6000)/8*9/12, 9600/6*2, 4750/5*3, 9600/6*2 - 7200/12*4 - (54000-6000)/8*9/12 - 4750/5*3];",
  labels: ["a", "b", "c", "d", "e"],
  units: ["$", "$", "$", "$", "$"],
};

const BALL_B_STEPS: Step[] = [{ say: "Part B: it rises for 2.04 seconds at an average speed of 10 m/s.", write: "h = 10 × 2.04 = 20.4 m", part: "b" }];
const COFFEE_D_STEPS: Step[] = [
  { say: "At 70 cups a day the cart sells 1,820 cups a month, and it needs a second barista, so fixed cost is $5,700.", write: "1,820 × $3.35 = $6,097; $6,097 − $5,700 = $397", part: "d" },
];
const ADJ_E_STEPS: Step[] = [{ say: "Earned revenue raises income; insurance, depreciation and wages lower it.", write: "3,200 − 2,400 − 4,500 − 2,850 = −$6,550", part: "e" }];

// the answers: each one's working holds as many bare values as the calculator computed, and two or more of them are
// not their own part's value
const BALL_ANS = "2.04 s; 10 m/s; 20.4 m"; // a's 2.04 is right; 10 is no part's, 20.4 is b's (not c's)
const COFFEE_ANS = "1,820 cups; $6,097; $5,700; $397"; // only d's $397 is its own part's value
const ADJ_RULE = "$3,200\n- $2,400\n- $4,500\n- $2,850\n----------\n-$6,550"; // a, b, c are not their own part's value
const ADJ_PAREN = "$3,200\n- $2,400\n- $4,500\n- $2,850\n----------\n($6,550)";
const ADJ_SIGNS = "$3,200\n-$2,400\n-$4,500\n-$2,850\n-$6,550"; // a, b, c, d are not their own part's value

type Case = { name: string; given: string; calc: Kit; part: string; steps: Step[]; answer: string; ap: string };
const mk = (name: string, given: string, calc: Kit, part: string, steps: Step[], answers: string[], aps: string[]): Case[] =>
  answers.flatMap((answer) => aps.map((ap) => ({ name, given, calc, part, steps, answer, ap })));

// the three-road check: a match, only the named part judged (and right), nothing else named, no note, no redo
function namedPartOnly(k: Case, describeWhy: string) {
  for (const u of UNITS) {
    const calc = withUnits(k.calc, u.on, k.ap);
    const tag = `${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why})`;

    it(`${tag}: the lesson road is a match, only part ${k.part} judged, no note`, async () => {
      const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
      expect(v.status, `${describeWhy} (${show(v)})`).toBe("match");
      expect(flagged(v), `${describeWhy} (${show(v)})`).toEqual([]);
      expect(judged(v), `${describeWhy}: only part ${k.part} is judged (${show(v)})`).toEqual([[k.part, true]]);
      expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps), show(v)).toBeNull();
    }, 30_000);

    it(`${tag}: the full look and the fast look do no redo and add no Heads up`, async () => {
      const L = lessonOf(k.given, k.steps, k.answer);
      setCalc(calc);
      const full = spyRedo(L);
      const r = await checkLessonMath({ ok: true, data: L as never }, `do part ${k.part} for me`, undefined, full.fn);
      expect(full.calls, `${describeWhy}: a right answer must not be re-done with a 'calculator check' request`).toEqual([]);
      expect(r.data.steps).toHaveLength(k.steps.length);
      expect(r.data.steps.map((s) => s.say).join(" ")).not.toMatch(/doesn't match|Heads up|couldn't double-check/i);
      setCalc(calc);
      const fast = spyRedo(L);
      const c = await checkStreamedMath(L as never, `do part ${k.part} for me`, undefined, fast.fn);
      expect(fast.calls, describeWhy).toEqual([]);
      expect(c.extra, describeWhy).toEqual([]);
    }, 30_000);

    it(`${tag}: milo:part-do is a match, keeps the steps, and judges only part ${k.part}`, async () => {
      const bare = k.steps.map(({ say, write }) => ({ say, write }));
      setCalc(calc);
      const r = await checkPartMath(TOPIC, k.given, k.part, bare, k.answer);
      expect(r.status, describeWhy).toBe("match");
      expect(r.steps, "a mismatch sends part-do back to a full look; a match keeps the part's steps").toEqual(bare);
      const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
      expect(v.status, `${describeWhy} (${show(v)})`).toBe("match");
      expect(flagged(v), `${describeWhy} (${show(v)})`).toEqual([]);
      expect(judged(v), `${describeWhy}: only part ${k.part} is judged (${show(v)})`).toEqual([[k.part, true]]);
    }, 30_000);
  }
}

// ===================================================================================================
// BLOCKER: working that holds n bare values is not a list of every part
// (these FAIL on 5b389b6: the list reading flags two or more parts the answer never meant to answer)
// ===================================================================================================
describe("blocker: with the lesson on one part, an answer whose items are mostly not their own part's values is judged on that part only", () => {
  const WHY = "two or more items are not their own part's value, so the named part decides";
  const CASES: Case[] = [
    // the lesson's own part, answer_part empty, and answer_part set to another part (a)
    ...mk("3-part ball, lesson on part b", BALL, BALL_CALC, "b", BALL_B_STEPS, [BALL_ANS], ["b", "", "a"]),
    ...mk("entr-coffee-cart, lesson on part d", COFFEE, COFFEE_CALC, "d", COFFEE_D_STEPS, [COFFEE_ANS], ["d", "", "a"]),
    ...mk("acct-adjusting, lesson on part e", ADJ, ADJ_CALC, "e", ADJ_E_STEPS, [ADJ_RULE, ADJ_PAREN, ADJ_SIGNS], ["e", "", "a"]),
  ];
  for (const k of CASES) namedPartOnly(k, WHY);
});
