// #180 follow-ups, round 3 (PR #179, review blocker 3 and the should-fix that goes with it). judge() in
// src/main/mathcheck.ts lets `lined` (a list judged item by item, one item per computed part) outrank `lessonOne` (the
// one part the lesson's steps are about) when every item is "bare". `BARE` (mathcheck.ts:907, used at :908-909)
// accepts a number followed by ANY single word, and a "%" item even when the lesson's part is in dollars. So a right
// one-part answer like "$800 commission; $10,000 sale", "8%; $800" or "2.04 up; 2.04 down; 4.08 total" becomes a
// list: each piece is judged as a different part and an innocent part is flagged. #180 (origin/main) never did that.
// The other side: a list with an approximate prefix ("about $2,400; about $4,500; ...") is NOT bare today, so the
// lesson's one part decides, the other items are never checked, and a wrong one passes. A "≈" list is worse: it is
// a false alarm on every case (#180 flags it too).
//
// CONTRACT this file asks for (stated by the review):
//   A list item is bare only if all of these hold:
//     - it is an optional approximate prefix ("about", "approximately", "approx.", "roughly", "around", "nearly",
//       "~", "≈"), an optional sign, an optional "$", then a number;
//     - the number is followed by nothing, "%", or a REAL unit word from a fixed list. The list is the unit
//       vocabulary mathcheck.ts already knows: the calculator's units ("$", "%", "units", "months", "minutes",
//       "ratio"), COUNT_UNIT (units, items, pieces, people, persons, students, customers, employees, workers,
//       shares), the scale words (thousand, million, billion, trillion, k, m, mm, mn, b, bn), DOLLARS_AFTER
//       (dollars, usd), and time, length and data units (s, sec, seconds, m, meters, min, minutes, h, hours, days,
//       weeks, months, years, cups, cans, GB, MB, KB, bits, bytes, and so on).
//   When the lesson covers exactly one part, a "%" item is not bare.
//   Descriptors are never units: total, up, down, net, adjusted, bank, commission, sale, increase, error, rising,
//   falling.
//   A list of bare items is judged part by part, in the printed order; anything else is decided by the lesson's part.
//
// Every case runs on both roads the app takes (as in tests/mathFollowups2.test.ts):
//   - the lesson (mathFlow.ts checkLessonMath / checkStreamedMath: checkMath(lessonText, answer, ..., problem_text,
//     { steps }), then mathNote), and
//   - milo:part-do (mathFlow.ts checkPartMath: checkMath(partCheckText(...), answer, ..., problem,
//     partCheckOpts(part, steps))),
// with and without calculator units. The calculator's `answer_part` is left empty (the case that lets `lined` fire).
//
// GUARDS that must keep passing (they pass on 48d695f):
//   - tests/mathFollowups.test.ts and tests/mathFollowups2.test.ts (all of them), tests/mathcheckTruth*.test.ts.
//   - A bare list with real units ("2.04 s; 20.4 m; 4.08 s", "2.04 sec; 20.4 meters; 4.08 seconds",
//     "331,977 units", "16.67 months") is still judged part by part, and a wrong item is caught on its own part.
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

// ---------------------------------------------------------------- helpers (same harness as mathFollowups2)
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
const EXCEL = P("insc-excel");
const EXCEL_CALC = { code: "return [7400*0.05, 10000*0.08];", labels: ["d", "e"], units: ["$", "$"] };
const BANK = P("acct-bankrec");
const BANK_CALC = { code: "return [18420 + 2350 - 3115, 18420 + 2350 - 3115 - 16864];", labels: ["a", "b"], units: ["$", "$"] };
const BALL = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) When does it land?";
const BALL_CALC = { code: "return [2.04, 20.4, 4.08];", labels: ["a", "b", "c"], units: ["s", "m", "s"] };

const E_STEPS: Step[] = [{ say: "At exactly $10,000 the 8% tier applies, because at least includes $10,000.", write: "10,000 × 0.08 = $800", part: "e" }];
const D_STEPS: Step[] = [{ say: "A $7,400 sale is at least $5,000 but under $10,000, so it gets 5%.", write: "7,400 × 0.05 = $370", part: "d" }];
const BANK_A_STEPS: Step[] = [{ say: "Start from the bank's $18,420, add $2,350 in transit and take off $3,115 outstanding.", write: "18,420 + 2,350 − 3,115 = $17,655", part: "a" }];
const BANK_B_STEPS: Step[] = [{ say: "The adjusted balance is $17,655 and the books show $16,864.", write: "17,655 − 16,864 = $791", part: "b" }];
const BALL_C_STEPS: Step[] = [{ say: "Part C: it rises for 2.04 seconds, then falls for 2.04 seconds.", write: "t = 2 × 2.04 = 4.08 s", part: "c" }];

type Case = { name: string; given: string; calc: typeof EXCEL_CALC; part: string; steps: Step[]; answer: string; others: string[] };
const withUnits = (c: typeof EXCEL_CALC, on: boolean): Calc => ({ code: c.code, labels: c.labels, units: on ? c.units : undefined });

// ===================================================================================================
// BLOCKER: BARE takes any word for a unit, and a "%" item on a dollar part (these FAIL on 48d695f)
// ===================================================================================================
/** Right one-part answers: a "%" item or a descriptor word ("commission", "up", "net") makes them not a list. */
const RIGHT: Case[] = [
  { name: "insc-excel part e", given: pageText(EXCEL), calc: EXCEL_CALC, part: "e", steps: E_STEPS, answer: "8%; $800", others: ["d"] },
  { name: "insc-excel part e", given: pageText(EXCEL), calc: EXCEL_CALC, part: "e", steps: E_STEPS, answer: "$800 commission; $10,000 sale", others: ["d"] },
  { name: "insc-excel part d", given: pageText(EXCEL), calc: EXCEL_CALC, part: "d", steps: D_STEPS, answer: "5%, $370", others: ["e"] },
  { name: "insc-excel part d", given: pageText(EXCEL), calc: EXCEL_CALC, part: "d", steps: D_STEPS, answer: "$370 commission, 5 percent", others: ["e"] },
  { name: "acct-bankrec part b", given: pageText(BANK), calc: BANK_CALC, part: "b", steps: BANK_B_STEPS, answer: "$791 increase, $791 net", others: ["a"] },
  { name: "acct-bankrec part a", given: pageText(BANK), calc: BANK_CALC, part: "a", steps: BANK_A_STEPS, answer: "$17,655 adjusted, $18,420 bank", others: ["b"] },
  { name: "3-part ball, lesson on part c", given: BALL, calc: BALL_CALC, part: "c", steps: BALL_C_STEPS, answer: "2.04 up; 2.04 down; 4.08 total", others: ["a", "b"] },
  { name: "3-part ball, lesson on part c", given: BALL, calc: BALL_CALC, part: "c", steps: BALL_C_STEPS, answer: "2.04 rising; 2.04 falling; 4.08 total", others: ["a", "b"] },
];

describe("blocker: a number then a descriptor word, or a % item on a dollar part, is not a bare list item", () => {
  for (const k of RIGHT)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on);
      const tag = `${k.name}, "${k.answer}" (${u.why})`;

      it(`${tag}: the lesson road is a match, no part flagged, no note`, async () => {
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

      it(`${tag}: milo:part-do is a match and keeps the steps; no other part flagged`, async () => {
        const bare = k.steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        const r = await checkPartMath(TOPIC, k.given, k.part, bare, k.answer);
        expect(r.status).toBe("match");
        expect(r.steps, "a mismatch sends part-do back to a full look; a match keeps the part's steps").toEqual(bare);
        const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
        expect(flagged(v), show(v)).toEqual([]);
      }, 30_000);
    }

  // answers #180 already flagged: still flagged, but only on the part #180 named (the lesson's own part)
  const FLAGGED: Case[] = [
    { name: "insc-excel part e", given: pageText(EXCEL), calc: EXCEL_CALC, part: "e", steps: E_STEPS, answer: "$800, 8%", others: ["d"] },
    { name: "insc-excel part d", given: pageText(EXCEL), calc: EXCEL_CALC, part: "d", steps: D_STEPS, answer: "$370, 5%", others: ["e"] },
    { name: "acct-bankrec part b", given: pageText(BANK), calc: BANK_CALC, part: "b", steps: BANK_B_STEPS, answer: "$791 increase; $54 error", others: ["a"] },
  ];
  for (const k of FLAGGED)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on);
      const tag = `${k.name}, "${k.answer}" (${u.why})`;
      const other = new RegExp(`part ${k.others[0]}\\b|parts ${k.others[0]}\\b`);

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
// SHOULD-FIX: a list with an approximate prefix is bare, judged part by part (these FAIL on 48d695f)
// ===================================================================================================
const CODE: Record<string, { code: string; labels: string[]; units: string[]; right: string[] }> = {
  "acct-adjusting": { code: "return [7200/12*4, (54000-6000)/8*9/12, 9600/6*2, 4750/5*3, 9600/6*2 - 7200/12*4 - (54000-6000)/8*9/12 - 4750/5*3];", labels: ["a", "b", "c", "d", "e"], units: ["$", "$", "$", "$", "$"], right: ["$2,400", "$4,500", "$3,200", "$2,850", "-$6,550"] },
  "acct-inventory": { code: "return [200*12+300*13+220*14.5, 100*15+400*14.5+220*13, (200*12+300*13+400*14.5+100*15)/1000*280, 720*25-(200*12+300*13+220*14.5), 100*15+400*14.5+220*13-(200*12+300*13+220*14.5)];", labels: ["a", "b", "c", "d", "e"], units: ["$", "$", "$", "$", "$"], right: ["$9,490", "$10,160", "$3,808", "$8,510", "$670"] },
  "acct-bankrec": { code: BANK_CALC.code, labels: ["a", "b"], units: ["$", "$"], right: ["$17,655", "$791"] },
  "mark-channel-breakeven": { code: "const p = 2.99*0.65*0.88, c = p - 1.15; return [p, c, Math.ceil(186000/c), 236000/c];", labels: ["a", "b", "c", "d"], units: ["$", "$", "units", "units"], right: ["$1.71", "$0.5603", "331,977", "421,218"] },
  "mark-clv": { code: "const m = 39*0.62; return [m, m*0.94/(1.01-0.94), m*0.94/(1.01-0.94)-95, 1/0.06];", labels: ["a", "b", "c", "d"], units: ["$", "$", "$", "months"], right: ["$24.18", "$324.70", "$229.70", "16.67"] },
  "insc-excel": { code: EXCEL_CALC.code, labels: ["d", "e"], units: ["$", "$"], right: ["$370", "$800"] },
  "insc-bits": { code: "return [parseInt('10110110', 2), parseInt('2F', 16), 4.5*1000*8/60/60, 2**(32-26) - 2];", labels: ["a", "b", "c", "d"], units: ["", "", "minutes", ""], right: ["182", "47", "10", "62"] },
  "entr-market-size": { code: "return [310000*420, 62000*0.45*420, 62000*0.45*0.06, 62000*0.45*0.06*420];", labels: ["a", "b", "c", "d"], units: ["$", "$", "", "$"], right: ["$130,200,000", "$11,718,000", "1,674", "$703,080"] },
  "entr-unit-economics": { code: "const m = 28 - 11.5; return [m, 64/m, m/0.08, m/0.08/64];", labels: ["a", "b", "c", "d"], units: ["$", "months", "$", "ratio"], right: ["$16.50", "3.88", "$206.25", "3.22"] },
  "entr-coffee-cart": { code: "return [Math.ceil(3900/3.35), Math.ceil(3900/3.35/26), 58*26*3.35-3900, 70*26*3.35-5700];", labels: ["a", "b", "c", "d"], units: ["", "", "$", "$"], right: ["1,165", "45", "$1,151.80", "$397"] },
};
const PREFIXES = ["about ", "approximately ", "approx. ", "roughly ", "around ", "nearly ", "~", "≈ ", "≈"];
/** The lesson is on the problem's last part; its steps state that part's right value. */
const lastStep = (id: string): { part: string; steps: Step[] } => {
  const k = CODE[id];
  const part = k.labels[k.labels.length - 1];
  const last = k.right[k.right.length - 1];
  return { part, steps: [{ say: `So part ${part} comes out to ${last}.`, write: `= ${last}`, part }] };
};
const listOf = (vals: string[], pre: string, sep: string) => vals.map((v) => pre + v).join(sep);

describe("should-fix: a right list with an approximate prefix is a match, every part judged", () => {
  // every problem with "about" and with "≈" (#180 flags every "≈" one), both separators, both roads, both unit modes
  const RIGHT_APPROX: [string, string, string][] = [];
  for (const id of Object.keys(CODE)) for (const pre of ["about ", "≈ "]) RIGHT_APPROX.push([id, pre, pre === "about " ? "; " : ", "]);
  // and every prefix once, spread over the problems
  PREFIXES.forEach((pre, i) => RIGHT_APPROX.push([Object.keys(CODE)[i % 10], pre, i % 2 ? ", " : "; "]));
  for (const [id, pre, sep] of RIGHT_APPROX)
    for (const u of UNITS) {
      const k = CODE[id];
      const calc: Calc = { code: k.code, labels: k.labels, units: u.on ? k.units : undefined };
      const answer = listOf(k.right, pre, sep);
      const { part, steps } = lastStep(id);
      const tag = `${id}, lesson on part ${part}, "${answer}" (${u.why})`;

      it(`${tag}: the lesson road is a match with every part judged right, no note`, async () => {
        const v = await lessonVerdict(calc, pageText(P(id)), steps, answer);
        expect(v.status, show(v)).toBe("match");
        expect((v.parts ?? []).map((p) => p.label), `the list must be judged part by part (${show(v)})`).toEqual(k.labels);
        expect((v.parts ?? []).every((p) => p.ok === true), show(v)).toBe(true);
        expect(mathNote(v, answer, lessonText(TOPIC, steps), steps)).toBeNull();
        setCalc(calc);
        const redo = spyRedo(lessonOf(pageText(P(id)), steps, answer));
        await checkLessonMath({ ok: true, data: lessonOf(pageText(P(id)), steps, answer) as never }, `do part ${part} for me`, undefined, redo.fn);
        expect(redo.calls, "a right list must not be re-done").toEqual([]);
      }, 30_000);

      it(`${tag}: milo:part-do is a match with every part judged right, and keeps the steps`, async () => {
        const v = await partVerdict(calc, pageText(P(id)), part, steps, answer);
        expect(v.status, show(v)).toBe("match");
        expect((v.parts ?? []).map((p) => p.label), `the list must be judged part by part (${show(v)})`).toEqual(k.labels);
        expect((v.parts ?? []).every((p) => p.ok === true), show(v)).toBe(true);
        const bare = steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        expect((await checkPartMath(TOPIC, pageText(P(id)), part, bare, answer)).steps).toEqual(bare);
      }, 30_000);
    }
});

describe("should-fix: a wrong list with an approximate prefix is caught on the wrong part", () => {
  // [problem, wrong part, its wrong value (well off the computed one), prefix, separator, road, calculator units?]
  // The lesson is on the last part, whose item is right. Every prefix is used; both roads; both unit modes.
  const SAMPLE: [string, string, string, string, string, "lesson" | "part-do", boolean][] = [
    ["acct-adjusting", "a", "$2,640", "about ", "; ", "lesson", false],
    ["acct-adjusting", "b", "$4,950", "≈ ", ", ", "part-do", true],
    ["acct-adjusting", "c", "$3,520", "roughly ", "; ", "lesson", true],
    ["acct-inventory", "a", "$10,439", "approximately ", ", ", "part-do", false],
    ["acct-inventory", "b", "$11,176", "~", "; ", "lesson", false],
    ["acct-inventory", "c", "$4,189", "≈", "; ", "part-do", true],
    ["acct-bankrec", "a", "$19,421", "about ", "; ", "part-do", true],
    ["acct-bankrec", "a", "$15,890", "≈ ", ", ", "lesson", false],
    ["mark-channel-breakeven", "a", "$1.88", "around ", "; ", "lesson", true],
    ["mark-channel-breakeven", "c", "365,175", "approx. ", ", ", "part-do", false],
    ["mark-clv", "a", "$26.60", "nearly ", ", ", "part-do", true],
    ["mark-clv", "b", "$357.17", "≈ ", "; ", "lesson", true],
    ["insc-excel", "d", "$407", "about ", ", ", "lesson", false],
    ["insc-excel", "d", "$333", "≈", "; ", "part-do", false],
    ["insc-excel", "d", "$444", "~", ", ", "lesson", true],
    ["insc-bits", "a", "200", "roughly ", "; ", "part-do", true],
    ["insc-bits", "b", "52", "≈ ", ", ", "lesson", false],
    ["entr-market-size", "a", "$143,220,000", "approximately ", "; ", "lesson", true],
    ["entr-market-size", "c", "1,841", "around ", ", ", "part-do", false],
    ["entr-unit-economics", "b", "4.27", "about ", "; ", "part-do", true],
    ["entr-unit-economics", "c", "$226.88", "nearly ", ", ", "lesson", false],
    ["entr-coffee-cart", "a", "1,282", "approx. ", "; ", "lesson", true],
    ["entr-coffee-cart", "c", "$1,266.98", "≈ ", "; ", "part-do", false],
    ["entr-coffee-cart", "b", "50", "~", ", ", "part-do", true],
  ];
  for (const [id, wrong, bad, pre, sep, road, on] of SAMPLE) {
    const k = CODE[id];
    const vals = k.right.map((v, i) => (k.labels[i] === wrong ? bad : v));
    const answer = listOf(vals, pre, sep);
    const { part, steps } = lastStep(id);
    it(`${id}, lesson on part ${part}, "${answer}" (${road}${on ? ", calculator units" : ""}): caught on part ${wrong} only`, async () => {
      const calc: Calc = { code: k.code, labels: k.labels, units: on ? k.units : undefined };
      const given = pageText(P(id));
      const v = road === "lesson" ? await lessonVerdict(calc, given, steps, answer) : await partVerdict(calc, given, part, steps, answer);
      expect(v.status, show(v)).toBe("mismatch");
      expect(flagged(v), show(v)).toEqual([wrong]);
      expect(v.parts?.find((p) => p.label === part)?.ok, `part ${part} (the lesson's, right) must not be blamed (${show(v)})`).toBe(true);
      if (road === "part-do") {
        setCalc(calc);
        expect((await checkPartMath(TOPIC, given, part, steps.map(({ say, write }) => ({ say, write })), answer)).steps).toBeNull();
      } else expect(heard(mathNote(v, answer, lessonText(TOPIC, steps), steps))).toMatch(new RegExp(`for part ${wrong}\\b`));
    }, 30_000);
  }
});

// ===================================================================================================
// GUARDS (pass on 48d695f; must keep passing): a bare list with REAL units is still judged part by part
// ===================================================================================================
describe("guard: a bare list with real unit words is judged part by part", () => {
  const BALL_LISTS = ["2.04 s; 20.4 m; 4.08 s", "2.04 sec; 20.4 meters; 4.08 seconds", "2.04 seconds, 20.4 m, 4.08 seconds"];
  for (const answer of BALL_LISTS)
    for (const u of UNITS) {
      const calc = withUnits(BALL_CALC, u.on);
      it(`3-part ball, lesson on part c, "${answer}" (${u.why}): a match on both roads, every part judged right`, async () => {
        for (const v of [await lessonVerdict(calc, BALL, BALL_C_STEPS, answer), await partVerdict(calc, BALL, "c", BALL_C_STEPS, answer)]) {
          expect(v.status, show(v)).toBe("match");
          expect((v.parts ?? []).map((p) => [p.label, p.ok]), show(v)).toEqual([["a", true], ["b", true], ["c", true]]);
        }
      }, 30_000);
      const wrongB = answer.replace("20.4", "25");
      it(`3-part ball, lesson on part c, "${wrongB}" (${u.why}): caught on part b only, both roads`, async () => {
        for (const v of [await lessonVerdict(calc, BALL, BALL_C_STEPS, wrongB), await partVerdict(calc, BALL, "c", BALL_C_STEPS, wrongB)]) {
          expect(v.status, show(v)).toBe("mismatch");
          expect(flagged(v), show(v)).toEqual(["b"]);
        }
      }, 30_000);
    }

  // spring problems whose list items carry the calculator's own unit words
  const UNIT_LISTS: [string, string, string, "lesson" | "part-do", boolean][] = [
    ["mark-channel-breakeven", "c", "$1.71; $0.5603; 365,175 units; 421,218 units", "lesson", false],
    ["mark-channel-breakeven", "b", "$1.71, $0.62, 331,977 units, 421,218 units", "part-do", true],
    ["mark-clv", "a", "$26.60; $324.70; $229.70; 16.67 months", "part-do", false],
    ["entr-unit-economics", "b", "$16.50, 4.27 months, $206.25, 3.22", "lesson", true],
    ["insc-bits", "a", "200; 47; 10 minutes; 62", "lesson", true],
  ];
  for (const [id, wrong, answer, road, on] of UNIT_LISTS)
    it(`${id}, "${answer}" (${road}${on ? ", calculator units" : ""}): caught on part ${wrong} only; the right list is a match`, async () => {
      const k = CODE[id];
      const calc: Calc = { code: k.code, labels: k.labels, units: on ? k.units : undefined };
      const given = pageText(P(id));
      const { part, steps } = lastStep(id);
      const judge = (a: string) => (road === "lesson" ? lessonVerdict(calc, given, steps, a) : partVerdict(calc, given, part, steps, a));
      const v = await judge(answer);
      expect(v.status, show(v)).toBe("mismatch");
      expect(flagged(v), show(v)).toEqual([wrong]);
      const right = answer.split(/[,;] /).map((x, i) => x.replace(/^[^ ]+/, k.right[i])).join(answer.includes("; ") ? "; " : ", ");
      const r = await judge(right);
      expect(r.status, `${right}: ${show(r)}`).toBe("match");
      expect((r.parts ?? []).map((p) => p.label), show(r)).toEqual(k.labels);
    }, 30_000);
});
