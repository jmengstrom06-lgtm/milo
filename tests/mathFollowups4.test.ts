// #180 follow-ups, round 4 (PR #179, review blocker 4 and the should-fix that goes with it). judge() in
// src/main/mathcheck.ts lets `lined` (a list judged item by item, one item per computed part) outrank `lessonOne` (the
// one part the lesson's steps are about) whenever every item is a bare value (the `allBare` gate, mathcheck.ts:910-917).
// That gate only looks at the SHAPE of each item. So a right one-part answer made of bare numbers becomes a list when
// it restates a printed given ("$10,000; $800": the sale, then part e's commission) or repeats a value ("2.04 s;
// 2.04 s; 4.08 s": up, down, total). Each item is then judged as a different part and an innocent part is flagged.
// #180 (origin/main) gives a match on all of these, and names only the lesson's part on a wrong one.
// The should-fix: a newline list whose last item is negative ("...\n$2,850\n-$6,550") loses the minus. scan()
// (mathcheck.ts:340-344) skips whitespace, newline included, back to the "$2,850" before it and reads "-" as a
// subtraction, so part e is "stated 6,550". The same list with "; " is a match.
//
// CONTRACT this file asks for (stated by the review):
//   When `lessonOne` is set and the calculator's answer_part is empty, the list reading may judge other parts only
//   if BOTH hold:
//     1. No item equals a number printed in the problem (a restated given).
//     2. No two items have the same value while their parts' computed values differ.
//   Otherwise lessonOne decides, exactly as #180 does.
//   A right newline list is judged the same as the same list with "; " (a line that starts with "-" is a sign).
//
// Every case runs on both roads the app takes (as in tests/mathFollowups2.test.ts and 3):
//   - the lesson (mathFlow.ts checkLessonMath / checkStreamedMath: checkMath(lessonText, answer, ..., problem_text,
//     { steps }), then mathNote), and
//   - milo:part-do (mathFlow.ts checkPartMath: checkMath(partCheckText(...), answer, ..., problem,
//     partCheckOpts(part, steps))),
// with and without calculator units. The calculator's `answer_part` is left empty; the lesson is on one part.
//
// GUARDS that must keep passing (they pass on 2faf245):
//   - "2.04 secs; 25 m; 4.08 secs" on the ball, lesson on c: caught on part b (an improvement over #180, which passes
//     it). No item is printed and no value repeats, so the list reading still applies.
//   - tests/mathFollowups.test.ts, 2 and 3, and tests/mathcheckTruth*.test.ts (all of them). None of their list
//     guards has an item equal to a printed number or a repeated value.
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

// ---------------------------------------------------------------- helpers (same harness as mathFollowups2/3)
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
const heard = (n: { say: string; write: string } | null) => (n ? `${n.say} ${n.write}` : "");
const flagged = (v: MathVerdict) => (v.parts ?? []).filter((p) => p.ok === false).map((p) => p.label);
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

// ---------------------------------------------------------------- the problems
type Kit = { code: string; labels: string[]; units: string[] };
const withUnits = (c: Kit, on: boolean): Calc => ({ code: c.code, labels: c.labels, units: on ? c.units : undefined });

const EXCEL = pageText(P("insc-excel"));
const EXCEL_CALC: Kit = { code: "return [7400*0.05, 10000*0.08];", labels: ["d", "e"], units: ["$", "$"] };
const BANK = pageText(P("acct-bankrec"));
const BANK_CALC: Kit = { code: "return [18420 + 2350 - 3115, 18420 + 2350 - 3115 - 16864];", labels: ["a", "b"], units: ["$", "$"] };
const BITS = pageText(P("insc-bits"));
const BITS_CALC: Kit = { code: "return [parseInt('10110110', 2), parseInt('2F', 16), 4.5*1000*8/60/60, 2**(32-26) - 2];", labels: ["a", "b", "c", "d"], units: ["", "", "minutes", ""] };
const ADJ = pageText(P("acct-adjusting"));
const ADJ_CALC: Kit = {
  code: "return [7200/12*4, (54000-6000)/8*9/12, 9600/6*2, 4750/5*3, 9600/6*2 - 7200/12*4 - (54000-6000)/8*9/12 - 4750/5*3];",
  labels: ["a", "b", "c", "d", "e"],
  units: ["$", "$", "$", "$", "$"],
};
const BALL = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) When does it land?";
const BALL_CALC: Kit = { code: "return [2.04, 20.4, 4.08];", labels: ["a", "b", "c"], units: ["s", "m", "s"] };

const E_STEPS: Step[] = [{ say: "At exactly $10,000 the 8% tier applies, because at least includes $10,000.", write: "10,000 × 0.08 = $800", part: "e" }];
const D_STEPS: Step[] = [{ say: "A $7,400 sale is at least $5,000 but under $10,000, so it gets 5%.", write: "7,400 × 0.05 = $370", part: "d" }];
const BANK_A_STEPS: Step[] = [{ say: "Start from the bank's $18,420, add $2,350 in transit and take off $3,115 outstanding.", write: "18,420 + 2,350 − 3,115 = $17,655", part: "a" }];
const BANK_B_STEPS: Step[] = [{ say: "The adjusted balance is $17,655 and the books show $16,864.", write: "17,655 − 16,864 = $791", part: "b" }];
const BALL_A_STEPS: Step[] = [{ say: "Part A: gravity takes 9.8 m/s off its speed every second, so it stops when the 20 m/s is gone.", write: "t = 20 / 9.8 = 2.04 s", part: "a" }];
const BALL_B_STEPS: Step[] = [{ say: "Part B: it rises for 2.04 seconds at an average speed of 10 m/s.", write: "h = 10 × 2.04 = 20.4 m", part: "b" }];
const BALL_C_STEPS: Step[] = [{ say: "Part C: it rises for 2.04 seconds, then falls for 2.04 seconds.", write: "t = 2 × 2.04 = 4.08 s", part: "c" }];
const BITS_C_STEPS: Step[] = [{ say: "Part C: change gigabytes to megabits, divide by the speed, then by 60 for minutes.", write: "4.5 × 1,000 × 8 / 60 / 60 = 10 minutes", part: "c" }];

type Case = { name: string; given: string; calc: Kit; part: string; steps: Step[]; answer: string; others: string[] };
const others = (c: Kit, part: string) => c.labels.filter((x) => x !== part);
const mk = (name: string, given: string, calc: Kit, part: string, steps: Step[], answers: string[]): Case[] =>
  answers.map((answer) => ({ name, given, calc, part, steps, answer, others: others(calc, part) }));

// ===================================================================================================
// BLOCKER: a right one-part answer of bare numbers that restates a given or repeats a value is not a list
// (these FAIL on 2faf245: an innocent part is flagged; #180 gives a match)
// ===================================================================================================
const RIGHT: Case[] = [
  // restates a printed given
  ...mk("insc-excel part e", EXCEL, EXCEL_CALC, "e", E_STEPS, ["$10,000; $800", "$10,000, $800"]),
  ...mk("insc-excel part d", EXCEL, EXCEL_CALC, "d", D_STEPS, ["$7,400; $370", "$7,400, $370"]),
  ...mk("acct-bankrec part a", BANK, BANK_CALC, "a", BANK_A_STEPS, ["$18,420; $17,655"]),
  ...mk("acct-bankrec part b", BANK, BANK_CALC, "b", BANK_B_STEPS, ["$16,864; $791"]),
  ...mk("3-part ball, lesson on part b", BALL, BALL_CALC, "b", BALL_B_STEPS, ["20 m/s, 2.04 s, 20.4 m"]),
  ...mk("3-part ball, lesson on part a", BALL, BALL_CALC, "a", BALL_A_STEPS, ["20 m/s; 9.8; 2.04 s"]),
  ...mk("insc-bits part c", BITS, BITS_CALC, "c", BITS_C_STEPS, ["4.5 GB, 36,000 Mb, 60 Mbps, 10 minutes"]),
  // repeats a value whose parts' computed values differ (a is 2.04, b is 20.4)
  ...mk("3-part ball, lesson on part c", BALL, BALL_CALC, "c", BALL_C_STEPS, ["2.04 s; 2.04 s; 4.08 s", "2.04 s, 2.04 s, 4.08 s"]),
];

describe("blocker: a restated given or a repeated value makes a bare answer the lesson's part, not a list", () => {
  for (const k of RIGHT)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on);
      const tag = `${k.name}, "${k.answer}" (${u.why})`;

      it(`${tag}: the lesson road is a match, no other part named, no note`, async () => {
        const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
        expect(v.status, show(v)).toBe("match");
        expect(flagged(v), `part ${k.part}'s answer was judged as other parts' (${show(v)})`).toEqual([]);
        for (const o of k.others) expect(v.parts?.find((p) => p.label === o)?.ok, `part ${o} must not be judged from part ${k.part}'s answer (${show(v)})`).not.toBe(false);
        expect(v.parts?.find((p) => p.label === k.part)?.ok, show(v)).toBe(true);
        expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps)).toBeNull();
      }, 30_000);

      it(`${tag}: the full look and the fast look do no redo and add no Heads up`, async () => {
        const L = lessonOf(k.given, k.steps, k.answer);
        setCalc(calc);
        const full = spyRedo(L);
        const r = await checkLessonMath({ ok: true, data: L as never }, `do part ${k.part} for me`, undefined, full.fn);
        expect(full.calls, "a right answer must not be re-done with a 'calculator check' request").toEqual([]);
        expect(r.data.steps).toHaveLength(k.steps.length);
        expect(r.data.steps.map((s) => s.say).join(" ")).not.toMatch(/doesn't match|Heads up|couldn't double-check/i);
        setCalc(calc);
        const fast = spyRedo(L);
        const c = await checkStreamedMath(L as never, `do part ${k.part} for me`, undefined, fast.fn);
        expect(fast.calls).toEqual([]);
        expect(c.extra).toEqual([]);
      }, 30_000);

      it(`${tag}: milo:part-do is a match and keeps the steps; no other part named`, async () => {
        const bare = k.steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        const r = await checkPartMath(TOPIC, k.given, k.part, bare, k.answer);
        expect(r.status).toBe("match");
        expect(r.steps, "a mismatch sends part-do back to a full look; a match keeps the part's steps").toEqual(bare);
        const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
        expect(flagged(v), show(v)).toEqual([]);
        for (const o of k.others) expect(v.parts?.find((p) => p.label === o)?.ok, show(v)).not.toBe(false);
      }, 30_000);
    }

  // wrong answers: still flagged, but only on the part #180 names (the lesson's own part)
  const WRONG: Case[] = [
    ...mk("insc-excel part d", EXCEL, EXCEL_CALC, "d", D_STEPS, ["$7,400; $500"]),
    ...mk("3-part ball, lesson on part c", BALL, BALL_CALC, "c", BALL_C_STEPS, ["2.04 s, 2.04 s, 5 s"]),
    ...mk("insc-excel part e", EXCEL, EXCEL_CALC, "e", E_STEPS, ["$800; $10,000"]),
  ];
  for (const k of WRONG)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on);
      const tag = `${k.name}, "${k.answer}" (${u.why})`;
      const other = new RegExp(`\\bparts? (?:${k.others.join("|")})\\b`);

      it(`${tag}: the lesson road names part ${k.part} only`, async () => {
        const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
        expect(v.status, show(v)).toBe("mismatch");
        expect(flagged(v), show(v)).toEqual([k.part]);
        const line = heard(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps));
        expect(line).toContain(`for part ${k.part}`);
        expect(line).not.toMatch(other);
      }, 30_000);

      it(`${tag}: the redo request (checkLessonMath) asks about part ${k.part} only`, async () => {
        const L = lessonOf(k.given, k.steps, k.answer);
        setCalc(calc);
        const redo = spyRedo(L);
        await checkLessonMath({ ok: true, data: L as never }, `do part ${k.part} for me`, undefined, redo.fn);
        expect(redo.calls).toHaveLength(1);
        expect(redo.calls[0]).toMatch(new RegExp(`part ${k.part}\\b`));
        expect(redo.calls[0]).not.toMatch(other);
      }, 30_000);

      it(`${tag}: milo:part-do is a mismatch on part ${k.part} only`, async () => {
        const bare = k.steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        expect((await checkPartMath(TOPIC, k.given, k.part, bare, k.answer)).steps).toBeNull();
        const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
        expect(v.status, show(v)).toBe("mismatch");
        expect(flagged(v), show(v)).toEqual([k.part]);
      }, 30_000);
    }
});

// ===================================================================================================
// SHOULD-FIX: a right newline list whose last item starts with "-" is a match, the same as with "; "
// (these FAIL on 2faf245: part e is read as 6,550, not -6,550)
// ===================================================================================================
describe('should-fix: a right newline list ending in "-$6,550" is judged the same as the "; " list', () => {
  const RIGHT_VALUES = ["$2,400", "$4,500", "$3,200", "$2,850", "-$6,550"];
  const NEWLINE = RIGHT_VALUES.join("\n");
  const SEMI = RIGHT_VALUES.join("; ");
  const ADJ_STEPS: Record<string, Step[]> = {
    a: [{ say: "Insurance: four of the policy's twelve months are used by December 31.", write: "$7,200 / 12 × 4 = $2,400", part: "a" }],
    b: [{ say: "Depreciation for the nine months from April.", write: "$48,000 / 8 × 9/12 = $4,500", part: "b" }],
    c: [{ say: "Revenue earned for November and December.", write: "$9,600 / 6 × 2 = $3,200", part: "c" }],
    d: [{ say: "Wages for Monday to Wednesday.", write: "3 × $950 = $2,850", part: "d" }],
  };
  for (const part of ["a", "b", "c", "d"])
    for (const u of UNITS) {
      const calc = withUnits(ADJ_CALC, u.on);
      const steps = ADJ_STEPS[part];
      const tag = `acct-adjusting, lesson on part ${part}, the right list one per line (${u.why})`;
      const judged = (v: MathVerdict) => (v.parts ?? []).map((p) => [p.label, p.ok]);

      it(`${tag}: the lesson road is a match with every part judged right, the same as "; ", no note, no redo`, async () => {
        const semi = await lessonVerdict(calc, ADJ, steps, SEMI);
        const v = await lessonVerdict(calc, ADJ, steps, NEWLINE);
        expect(v.status, show(v)).toBe("match");
        expect(judged(v), `the newline list must be judged like the "; " list (${show(v)} vs ${show(semi)})`).toEqual(judged(semi));
        expect(judged(v), show(v)).toEqual(ADJ_CALC.labels.map((x) => [x, true]));
        expect(v.parts?.find((p) => p.label === "e")?.stated, `"-$6,550" on its own line is negative (${show(v)})`).toBe(-6550);
        expect(mathNote(v, NEWLINE, lessonText(TOPIC, steps), steps)).toBeNull();
        const L = lessonOf(ADJ, steps, NEWLINE);
        setCalc(calc);
        const redo = spyRedo(L);
        await checkLessonMath({ ok: true, data: L as never }, `do part ${part} for me`, undefined, redo.fn);
        expect(redo.calls, "a right list must not be re-done").toEqual([]);
        setCalc(calc);
        const fast = spyRedo(L);
        const c = await checkStreamedMath(L as never, `do part ${part} for me`, undefined, fast.fn);
        expect(fast.calls).toEqual([]);
        expect(c.extra).toEqual([]);
      }, 30_000);

      it(`${tag}: milo:part-do is a match with every part judged right, the same as "; ", and keeps the steps`, async () => {
        const semi = await partVerdict(calc, ADJ, part, steps, SEMI);
        const v = await partVerdict(calc, ADJ, part, steps, NEWLINE);
        expect(v.status, show(v)).toBe("match");
        expect(judged(v), `the newline list must be judged like the "; " list (${show(v)} vs ${show(semi)})`).toEqual(judged(semi));
        expect(judged(v), show(v)).toEqual(ADJ_CALC.labels.map((x) => [x, true]));
        const bare = steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        expect((await checkPartMath(TOPIC, ADJ, part, bare, NEWLINE)).steps).toEqual(bare);
      }, 30_000);
    }
});

// ===================================================================================================
// GUARD (passes on 2faf245; must keep passing): no printed item and no repeated value, so still a list
// ===================================================================================================
describe("guard: a bare list with no restated given and no repeated value is still judged part by part", () => {
  const answer = "2.04 secs; 25 m; 4.08 secs";
  for (const u of UNITS) {
    const calc = withUnits(BALL_CALC, u.on);
    it(`3-part ball, lesson on part c, "${answer}" (${u.why}): caught on part b only, both roads; part c is right`, async () => {
      for (const v of [await lessonVerdict(calc, BALL, BALL_C_STEPS, answer), await partVerdict(calc, BALL, "c", BALL_C_STEPS, answer)]) {
        expect(v.status, show(v)).toBe("mismatch");
        expect(flagged(v), show(v)).toEqual(["b"]);
        expect(v.parts?.find((p) => p.label === "c")?.ok, show(v)).toBe(true);
      }
      expect(heard(mathNote(await lessonVerdict(calc, BALL, BALL_C_STEPS, answer), answer, lessonText(TOPIC, BALL_C_STEPS), BALL_C_STEPS))).toMatch(/for part b\b/);
      setCalc(calc);
      expect((await checkPartMath(TOPIC, BALL, "c", BALL_C_STEPS.map(({ say, write }) => ({ say, write })), answer)).steps).toBeNull();
    }, 30_000);
  }
});
