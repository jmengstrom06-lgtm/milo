// #179 round 8 (PR #179): two blockers a fresh reviewer reproduced (main says mismatch/flagged, 7914cf3 says match).
//
// BLOCKER 1 (src/main/mathcheck.ts ~975, round 7 "skip another part's rounded verdict"): a rounded WRONG value on a
//   part nobody named passes silently. acct-adjusting (calculator [2400, 4500, 3200, 2850, -6550]), lesson covers
//   part b only: "$2,400; $4,500; $3,200; $2,850; -$6,500" (e wrong), "...; $2,900; -$6,550" (d wrong),
//   "...; -$6,600" (e wrong); and a 3-part ball (key 2.04, 20.4, 4.08), lesson on part a, "2.04 s; 20.4 m; 4 s".
//   REQUIRED: never "match". It must be a mismatch or "unchecked", with a spoken note. Holds on the lesson road
//   (checkMath + mathNote), the full look (checkLessonMath), the fast look (checkStreamedMath) and milo:part-do.
//   GUARDS: the fully right list is a match with no note; a true decimal rounding (0.56 for 0.5603) is still accepted.
//
// BLOCKER 2 (mathcheck.ts ~581, LABEL_LEAD): a lesson step "Part a: $2,300 is the expense, since 7,200 / 12 x 4 =
//   $2,400" (wrong stated value right after a part label) plus a correct part b step, answer "b) $4,500" (also
//   "Part b: $4,500", "a) $2,400 b) $4,500"): main flags part a, 7914cf3 says match. REQUIRED: flagged again.
//   GUARD: "Part a: $600 a month for 4 months = $2,400" stays a match.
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

// ---------------------------------------------------------------- helpers (same harness as mathFollowups2-6)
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
const show = (v: MathVerdict) => `${v.status} ${JSON.stringify(v.parts)}${v.why ? ` (${v.why})` : ""}`;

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
const APS = ["b", "", "e"];

const ADJ = pageText(P("acct-adjusting"));
const ADJ_CALC: Kit = { code: "return [2400,4500,3200,2850,-6550];", labels: ["a", "b", "c", "d", "e"], units: ["$", "$", "$", "$", "$"] };
const ADJ_B: Step[] = [{ say: "Part B: nine months of straight-line depreciation.", write: "(54,000 - 6,000) / 8 × 9/12 = $4,500", part: "b" }];

const BALL = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) How long is it in the air?";
const BALL_CALC: Kit = { code: "return [20/9.8,400/19.6,40/9.8];", labels: ["a", "b", "c"], units: ["s", "m", "s"] };
const BALL_A: Step[] = [{ say: "Part A: it stops when the speed is zero.", write: "t = 20 / 9.8 = 2.04 s", part: "a" }];

type Case = { name: string; given: string; calc: Kit; part: string; steps: Step[]; answer: string; ap: string };
const mk = (name: string, given: string, calc: Kit, part: string, steps: Step[], answers: string[], aps: string[]): Case[] =>
  answers.flatMap((answer) => aps.map((ap) => ({ name, given, calc, part, steps, answer, ap })));
const semi = (xs: string[]) => xs.join("; ");

// ===================================================================================================
// BLOCKER 1: a rounded WRONG value on another part is never a match (FAILS on 7914cf3)
// ===================================================================================================
const WRONG_ADJ = [
  "$2,400; $4,500; $3,200; $2,850; -$6,500",
  "$2,400; $4,500; $3,200; $2,900; -$6,550",
  "$2,400; $4,500; $3,200; $2,850; -$6,600",
  "$2,400\n$4,500\n$3,200\n$2,850\n-$6,500",
];
describe("blocker 1: a wrong value on a part the lesson does not cover is never a match", () => {
  const CASES: Case[] = [
    ...mk("acct-adjusting, lesson on part b", ADJ, ADJ_CALC, "b", ADJ_B, WRONG_ADJ, APS),
    ...mk("3-part ball, lesson on part a", BALL, BALL_CALC, "a", BALL_A, [semi(["2.04 s", "20.4 m", "4 s"])], ["a", "", "c"]),
  ];
  for (const k of CASES)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on, k.ap);
      const tag = `${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why})`;
      const WHY = "a wrong value on another part must be a mismatch or unchecked with a spoken note, never a match";

      it(`${tag}: the lesson road is not a match and has a spoken note`, async () => {
        const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
        expect(v.status, `${WHY} (${show(v)})`).not.toBe("match");
        expect(["mismatch", "unchecked"], show(v)).toContain(v.status);
        expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps), `${WHY} (${show(v)})`).not.toBeNull();
      }, 30_000);

      it(`${tag}: milo:part-do is not a match`, async () => {
        const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
        expect(v.status, `${WHY} (${show(v)})`).not.toBe("match");
        const bare = k.steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        const r = await checkPartMath(TOPIC, k.given, k.part, bare, k.answer);
        expect(r.status, WHY).not.toBe("match");
      }, 30_000);

      it(`${tag}: the full look and the fast look do something (redo or a Heads up), never silence`, async () => {
        const L = lessonOf(k.given, k.steps, k.answer);
        setCalc(calc);
        const full = spyRedo(L);
        const r = await checkLessonMath({ ok: true, data: L as never }, `do part ${k.part} for me`, undefined, full.fn);
        expect(full.calls.length + (r.data.steps.length - k.steps.length), `${WHY}: full look`).toBeGreaterThan(0);
        setCalc(calc);
        const fast = spyRedo(L);
        const c = await checkStreamedMath(L as never, `do part ${k.part} for me`, undefined, fast.fn);
        expect(fast.calls.length + c.extra.length, `${WHY}: fast look`).toBeGreaterThan(0);
      }, 30_000);
    }
});

// ===================================================================================================
// GUARD 1 (passes on 7914cf3; must keep passing): the right list is no false alarm; a true rounding is accepted
// ===================================================================================================
describe("guard 1: the fully right list is a match with no note; a true decimal rounding is still skipped", () => {
  const RIGHT: Case[] = [
    ...mk("acct-adjusting, lesson on part b", ADJ, ADJ_CALC, "b", ADJ_B, ["$2,400; $4,500; $3,200; $2,850; -$6,550", "$2,400\n$4,500\n$3,200\n$2,850\n-$6,550"], APS),
    ...mk("3-part ball, lesson on part a", BALL, BALL_CALC, "a", BALL_A, [semi(["2.04 s", "20.4 m", "4.08 s"])], ["a", "", "c"]),
  ];
  for (const k of RIGHT)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on, k.ap);
      it(`${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why}): match, nothing flagged, no note`, async () => {
        for (const v of [await lessonVerdict(calc, k.given, k.steps, k.answer), await partVerdict(calc, k.given, k.part, k.steps, k.answer)]) {
          expect(v.status, show(v)).toBe("match");
          expect(flagged(v), show(v)).toEqual([]);
        }
        const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
        expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps), show(v)).toBeNull();
      }, 30_000);
    }

  const CHAN = pageText(P("mark-channel-breakeven"));
  const CHAN_CALC: Kit = { code: "const p = 2.99*0.65*0.88, c = p - 1.15; return [p, c, Math.ceil(186000/c), 236000/c];", labels: ["a", "b", "c", "d"], units: ["$", "$", "units", "units"] };
  const CHAN_D: Step[] = [{ say: "Part D: work it out.", write: "236,000 / 0.5603 = 421,218 cans", part: "d" }];
  for (const ap of ["d", "", "a"])
    for (const answer of ["1.71; 0.56; 331,977; 421,218", "1.71\n0.56\n331,977\n421,218"]) {
      it(`mark-channel-breakeven, lesson on part d, ${q(answer)} (${apTag(ap)}, no calculator units): 0.56 for 0.5603 is still a match, no note`, async () => {
        const calc = withUnits(CHAN_CALC, false, ap);
        const v = await lessonVerdict(calc, CHAN, CHAN_D, answer);
        expect(v.status, show(v)).toBe("match");
        expect(mathNote(v, answer, lessonText(TOPIC, CHAN_D), CHAN_D), show(v)).toBeNull();
        const w = await partVerdict(calc, CHAN, "d", CHAN_D, answer);
        expect(w.status, show(w)).toBe("match");
      }, 30_000);
    }
});

// ===================================================================================================
// BLOCKER 2: a wrong value stated right after a part label is flagged again (FAILS on 7914cf3)
// ===================================================================================================
const A_WRONG: Step = { say: "Part a: $2,300 is the expense, since 7,200 / 12 × 4 = $2,400", write: "", part: "a" };
const A_RIGHT: Step = { say: "Part a: $600 a month for 4 months = $2,400", write: "", part: "a" };
const B_STEP: Step = ADJ_B[0];
describe("blocker 2: a lesson step 'Part a: $2,300 ... = $2,400' is flagged on part a, whatever the answer covers", () => {
  for (const answer of ["b) $4,500", "Part b: $4,500", "a) $2,400 b) $4,500", "$4,500"])
    for (const ap of ["b", ""])
      for (const u of UNITS) {
        it(`${q(answer)} (${apTag(ap)}, ${u.why}): part a is flagged, not a match`, async () => {
          const calc = withUnits(ADJ_CALC, u.on, ap);
          const steps = [A_WRONG, B_STEP];
          const v = await lessonVerdict(calc, ADJ, steps, answer);
          expect(v.status, `the lesson says $2,300 for part a (calculator 2,400): ${show(v)}`).toBe("mismatch");
          expect(flagged(v), show(v)).toContain("a");
          expect(mathNote(v, answer, lessonText(TOPIC, steps), steps), show(v)).not.toBeNull();
        }, 30_000);
      }
});
describe("guard 2: a right value after a part label is no false alarm", () => {
  for (const answer of ["b) $4,500", "a) $2,400 b) $4,500"])
    for (const u of UNITS) {
      it(`"Part a: $600 a month for 4 months = $2,400", ${q(answer)} (${u.why}): match, part a not flagged`, async () => {
        const calc = withUnits(ADJ_CALC, u.on, "");
        const steps = [A_RIGHT, B_STEP];
        const v = await lessonVerdict(calc, ADJ, steps, answer);
        expect(v.status, show(v)).toBe("match");
        expect(flagged(v), show(v)).toEqual([]);
      }, 30_000);
    }
});
