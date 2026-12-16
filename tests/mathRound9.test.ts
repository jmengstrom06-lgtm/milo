// #179 round 9 (PR #179): Jake narrowed the PR. A wrong answer is never passed as checked, a right answer is never
// newly flagged vs main. When Milo cannot confirm, the verdict is "unchecked" with its spoken note, never "match".
//  A. Another part's value (a part nobody named, one-part gate): exact match, or a TRUE half-up rounding at the stated
//     places within 0.5% = match; anything else close = unchecked with a note; clearly wrong = mismatch.
//  B. Part label lead: the first value after "Part a:" is dropped only when reused as an operand later in the same
//     line; otherwise it is checked, and a wrong one is flagged on every road.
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

const ADJ = pageText(P("acct-adjusting"));
const ADJ_CALC: Kit = { code: "return [2400,4500,3200,2850,-6550];", labels: ["a", "b", "c", "d", "e"], units: ["$", "$", "$", "$", "$"] };
const ADJ_B: Step[] = [{ say: "Part B: nine months of straight-line depreciation.", write: "(54,000 - 6,000) / 8 × 9/12 = $4,500", part: "b" }];
const BALL = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) How long is it in the air?";
const BALL_CALC: Kit = { code: "return [20/9.8,400/19.6,40/9.8];", labels: ["a", "b", "c"], units: ["s", "m", "s"] };
const BALL_A: Step[] = [{ say: "Part A: it stops when the speed is zero.", write: "t = 20 / 9.8 = 2.04 s", part: "a" }];
// the 4-part shop problem (as the reviewer's probes build it inline), lesson on part d
const SHOP = "8. Bluebonnet Supply sells one product.\n(a) What is the contribution margin ratio?\n(b) What is the average cost per order?\n(c) What is the inventory turnover?\n(d) How many units must it sell to break even?";
const SHOP_CALC: Kit = { code: "return [0.5603,1046.4,12.3456,421218];", labels: ["a", "b", "c", "d"], units: ["", "$", "", "units"] };
const SHOP_PCT: Kit = { code: "return [56.03,1046.4,12.3456,421218];", labels: ["a", "b", "c", "d"], units: ["%", "$", "", "units"] };
const SHOP_D: Step[] = [{ say: "Part D: fixed costs over contribution.", write: "236,000 / 0.5603 = 421,218 units", part: "d" }];
// exact halves: 0.145 -> 0.15, 2.675 -> 2.68, 1.005 -> 1.01 (round HALF-UP at the stated places)
const HALF_CALC: Kit = { code: "return [0.145,2.675,1.005,421218];", labels: ["a", "b", "c", "d"], units: ["", "", "", "units"] };
const semi = (xs: string[]) => xs.join("; ");

type Case = { name: string; given: string; calc: Kit; part: string; steps: Step[]; answer: string; ap: string };
const mk = (name: string, given: string, calc: Kit, part: string, steps: Step[], answers: string[], aps: string[]): Case[] =>
  answers.flatMap((answer) => aps.map((ap) => ({ name, given, calc, part, steps, answer, ap })));

// ===================================================================================================
// A1: a true rounding on a part nobody named is a match with no note (round 9 spec)
// ===================================================================================================
describe("A1: another part's value that is a true half-up rounding (within 0.5%) is a match, no note", () => {
  const TRUE: Case[] = [
    ...mk("shop, lesson on d", SHOP, SHOP_CALC, "d", SHOP_D, ["0.56; $1,046; 12.35; 421,218", "0.56; $1,046.40; 12.35; 421,218", "56%; $1,046.40; 12.35; 421,218", "0.56\n$1,046\n12.35\n421,218"], ["d", ""]),
    ...mk("shop (calculator 56.03 unit %), lesson on d", SHOP, SHOP_PCT, "d", SHOP_D, ["0.56; $1,046.40; 12.35; 421,218", "0.56; $1,046; 12.35; 421,218", "56%; $1,046.40; 12.35; 421,218"], ["d", ""]),
    ...mk("exact halves, lesson on d", SHOP, HALF_CALC, "d", SHOP_D, ["0.15; 2.68; 1.01; 421,218"], ["d", ""]),
    ...mk("acct-adjusting right list, lesson on b", ADJ, ADJ_CALC, "b", ADJ_B, ["$2,400; $4,500; $3,200; $2,850; -$6,550"], ["b", "", "e"]),
    ...mk("ball right list, lesson on a", BALL, BALL_CALC, "a", BALL_A, ["2.04 s; 20.4 m; 4.08 s"], ["a", "", "c"]),
  ];
  for (const k of TRUE)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on, k.ap);
      it(`${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why}): match, nothing flagged, no note`, async () => {
        const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
        expect(v.status, show(v)).toBe("match");
        expect(flagged(v), show(v)).toEqual([]);
        expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps), show(v)).toBeNull();
        const w = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
        expect(w.status, show(w)).toBe("match");
      }, 30_000);
    }
});

// ===================================================================================================
// A2: close but not a true rounding within 0.5%: "unchecked" with the note, NEVER match
// ===================================================================================================
describe("A2: another part's value that is close but not a true rounding is unchecked with a note, never match", () => {
  const CLOSE: Case[] = [
    ...mk("acct-adjusting, lesson on b", ADJ, ADJ_CALC, "b", ADJ_B, ["$2,400; $4,500; $3,200; $2,850; -$6,500", "$2,400; $4,500; $3,200; $2,900; -$6,550", "$2,400\n$4,500\n$3,200\n$2,850\n-$6,500"], ["b", "", "e"]),
    ...mk("ball, lesson on a", BALL, BALL_CALC, "a", BALL_A, ["2.04 s; 20.4 m; 4 s"], ["a", "", "c"]),
    ...mk("shop, lesson on d: 1,000 for 1,046.4", SHOP, SHOP_CALC, "d", SHOP_D, ["0.56; $1,000; 12.35; 421,218"], ["d", ""]),
    ...mk("shop, lesson on d: 1,050 for 1,046.4", SHOP, SHOP_CALC, "d", SHOP_D, ["0.56; $1,050; 12.35; 421,218"], ["d", ""]),
    ...mk("shop, lesson on d: 12 for 12.3456", SHOP, SHOP_CALC, "d", SHOP_D, ["0.56; $1,046.40; 12; 421,218"], ["d", ""]),
  ];
  for (const k of CLOSE)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on, k.ap);
      const tag = `${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why})`;
      const WHY = "close but not a true rounding within 0.5% is unchecked with a spoken note, never a match";
      it(`${tag}: lesson road is unchecked with a note`, async () => {
        const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
        expect(v.status, `${WHY} (${show(v)})`).toBe("unchecked");
        expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps), WHY).not.toBeNull();
      }, 30_000);
      it(`${tag}: milo:part-do is unchecked, never match`, async () => {
        const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
        expect(v.status, `${WHY} (${show(v)})`).toBe("unchecked");
        const bare = k.steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        const r = await checkPartMath(TOPIC, k.given, k.part, bare, k.answer);
        expect(r.status, WHY).not.toBe("match");
      }, 30_000);
      it(`${tag}: the full look and the fast look do something, never silence`, async () => {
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
// A3: clearly wrong on another part is still a mismatch
// ===================================================================================================
describe("A3: a clearly wrong value on another part is a mismatch", () => {
  const WRONG: Case[] = [
    ...mk("shop, lesson on d", SHOP, SHOP_CALC, "d", SHOP_D, ["0.56; $2,000; 12.35; 421,218", "0.90; $1,046.40; 12.35; 421,218"], ["d", ""]),
    ...mk("acct-adjusting, lesson on b", ADJ, ADJ_CALC, "b", ADJ_B, ["$2,400; $4,500; $3,200; $2,850; -$9,000"], ["b", ""]),
  ];
  for (const k of WRONG)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on, k.ap);
      it(`${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why}): mismatch with a note`, async () => {
        const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
        expect(v.status, show(v)).toBe("mismatch");
        expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps), show(v)).not.toBeNull();
      }, 30_000);
    }
});

// ===================================================================================================
// B: part label lead. The first value after "Part a:" is dropped only when it is reused as an operand later in the
// same line. Otherwise it is checked, and a wrong one is flagged on every road.
// ===================================================================================================
const EXPENSE_TAILS = [
  "$2,300 is the expense, since 7,200 / 12 × 4 = $2,400",
  "2,300 dollars is the expense, since 7,200 / 12 × 4 = $2,400",
  "$2,300 total, since 7,200 / 12 × 4 = $2,400",
  "$2,300. Check: 7,200 / 12 × 4 = $2,400",
  "$2,300, since 7,200 / 12 × 4 = $2,400",
  "$2,300 in expense, because 7,200 / 12 × 4 = $2,400",
  "$2,300 will be expensed: 7,200 / 12 × 4 = $2,400",
  "$2,300 (7,200 / 12 × 4 = $2,400)",
  "$2,300 expense = 7,200 / 12 × 4 = $2,400",
  "$2,300 for four months, since 7,200 / 12 × 4 = $2,400",
  "$2,300; 7,200 / 12 × 4 = $2,400",
];
const B_STEP: Step = ADJ_B[0];
describe("B1: a wrong value right after a part label that is not reused as an operand is flagged on every road", () => {
  for (const tail of EXPENSE_TAILS)
    for (const u of UNITS) {
      const A_WRONG: Step = { say: `Part a: ${tail}`, write: "", part: "a" };
      const tag = `${q(A_WRONG.say)} (${u.why})`;
      const calc = withUnits(ADJ_CALC, u.on, "");
      it(`${tag}: lesson road flags part a with a note`, async () => {
        for (const answer of ["b) $4,500", "$4,500"]) {
          const steps = [A_WRONG, B_STEP];
          const v = await lessonVerdict(calc, ADJ, steps, answer);
          expect(v.status, `the lesson says $2,300 for part a (calculator 2,400): ${show(v)}`).toBe("mismatch");
          expect(flagged(v), show(v)).toContain("a");
          expect(mathNote(v, answer, lessonText(TOPIC, steps), steps), show(v)).not.toBeNull();
        }
      }, 30_000);
      it(`${tag}: milo:part-do (checkPartMath) flags it`, async () => {
        const v = await partVerdict(calc, ADJ, "a", [A_WRONG], "$2,400");
        expect(v.status, show(v)).toBe("mismatch");
        setCalc(calc);
        const r = await checkPartMath(TOPIC, ADJ, "a", [{ say: A_WRONG.say, write: A_WRONG.write }], "$2,400");
        expect(r.status).toBe("mismatch");
      }, 30_000);
      it(`${tag}: the full look (checkLessonMath) and the fast look (checkStreamedMath) act`, async () => {
        const steps = [A_WRONG, B_STEP];
        const L = lessonOf(ADJ, steps, "b) $4,500");
        setCalc(calc);
        const full = spyRedo(L);
        const r = await checkLessonMath({ ok: true, data: L as never }, "do part b for me", undefined, full.fn);
        expect(full.calls.length + (r.data.steps.length - steps.length), "full look").toBeGreaterThan(0);
        setCalc(calc);
        const fast = spyRedo(L);
        const c = await checkStreamedMath(L as never, "do part b for me", undefined, fast.fn);
        expect(fast.calls.length + c.extra.length, "fast look").toBeGreaterThan(0);
      }, 30_000);
    }
});

describe("B2: ball part c: '4.5 ...' stated after the label with the write 't = 40 / 9.8 = 4.08 s' is flagged on every road", () => {
  const SAYS = ["4.5 seconds is the total time in the air.", "4.5 s total, since it rises and falls for the same time."];
  for (const say of SAYS)
    for (const u of UNITS) {
      const steps: Step[] = [{ say, write: "t = 40 / 9.8 = 4.08 s", part: "c" }];
      const tag = `${q(say)} (${u.why})`;
      const calc = withUnits(BALL_CALC, u.on, "");
      it(`${tag}: lesson road flags part c with a note`, async () => {
        const v = await lessonVerdict(calc, BALL, steps, "4.08 s");
        expect(v.status, show(v)).toBe("mismatch");
        expect(flagged(v), show(v)).toContain("c");
        expect(mathNote(v, "4.08 s", lessonText(TOPIC, steps), steps), show(v)).not.toBeNull();
      }, 30_000);
      it(`${tag}: milo:part-do flags it`, async () => {
        const v = await partVerdict(calc, BALL, "c", steps, "4.08 s");
        expect(v.status, show(v)).toBe("mismatch");
        setCalc(calc);
        const r = await checkPartMath(TOPIC, BALL, "c", steps.map(({ say: s, write }) => ({ say: s, write })), "4.08 s");
        expect(r.status).toBe("mismatch");
      }, 30_000);
      it(`${tag}: the full look and the fast look act`, async () => {
        const L = lessonOf(BALL, steps, "4.08 s");
        setCalc(calc);
        const full = spyRedo(L);
        const r = await checkLessonMath({ ok: true, data: L as never }, "do part c for me", undefined, full.fn);
        expect(full.calls.length + (r.data.steps.length - steps.length), "full look").toBeGreaterThan(0);
        setCalc(calc);
        const fast = spyRedo(L);
        const c = await checkStreamedMath(L as never, "do part c for me", undefined, fast.fn);
        expect(fast.calls.length + c.extra.length, "fast look").toBeGreaterThan(0);
      }, 30_000);
    }
});

describe("B3 guard: a label-lead value reused as an operand is working, not a false alarm", () => {
  const RIGHT = ["Part a: $600 a month for 4 months = $2,400", "Part a: $600 is the monthly cost, so 600 × 4 = $2,400"];
  for (const say of RIGHT)
    for (const answer of ["b) $4,500", "a) $2,400 b) $4,500"])
      for (const u of UNITS) {
        it(`${q(say)}, ${q(answer)} (${u.why}): match, part a not flagged, no note`, async () => {
          const steps: Step[] = [{ say, write: "", part: "a" }, B_STEP];
          const v = await lessonVerdict(withUnits(ADJ_CALC, u.on, ""), ADJ, steps, answer);
          expect(v.status, show(v)).toBe("match");
          expect(flagged(v), show(v)).toEqual([]);
          expect(mathNote(v, answer, lessonText(TOPIC, steps), steps), show(v)).toBeNull();
        }, 30_000);
      }
});
