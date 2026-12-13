// W1 round 2 (independent review of ba2dab5: "Do not merge"). These tests run the real math check
// (src/main/mathcheck.ts) and prove what the student is told. They were written to FAIL on ba2dab5 for these causes:
//   B1 a single-part or unlabeled answer on a multi-part problem is a false alarm (the calculator returns every
//      part; an unlabeled answer had to contain all of them);
//   B2 a part step with two results ("ME = ... = 0.0814, CI = 0.489-0.652") only keeps what follows the last "=";
//   B3 a step that names other parts mid-sentence ("Add (c) and subtract (a), (b) and (d): ...") is cut into parts;
//   B4 LaTeX ("\$2{,}850", "2\,850", "-\$6{,}550", "1.302 \times 10^{8}", "\approx") is misread;
//   B5 with no usable calculator labels a part is passed when its number equals ANY computed number (a swapped
//      a/b passes), and extra numbers inside a part ("$2,400 or $4,800") pass;
//   B6 an unlabeled list passes with a wrong part (a printed number is skipped) or with parts swapped;
//   B7 coarse rounding ("$12 million" for $11,718,000, "$230" for $229.70) is presented as checked.
//   Should-fix: S1 a step's own `part` field, S2 a part result without "=", S3 percent units, S4 "130.2M dollars",
//   S5 spreadsheet formulas, S6 mislabeled calculator parts, S7 the corrected values written like the problem.
//
// Every blocker has a failing case AND a guard (a right answer that must stay a match, or a wrong one that must stay
// caught), so a fix that just says "unchecked" everywhere, or "match" everywhere, does not pass.
//
// CONTRACTS this file asks the builder to expose (all optional inputs; leaving them out must keep today's calls
// working):
//   - the calculator tool's output (stubbed below) may carry, besides `code`, `parts`, `checkable`:
//       `units`: one unit per returned number ("$", "%", "units", "months", ""), "%" meaning the number IS a
//                percent (95 = 95%);
//       `answer_part`: the part label the proposed answer is for, when the answer covers only one part.
//   - checkMath(problem, answer, jpeg, run, given, opts) takes a 6th argument `opts = { steps }`: the lesson's steps
//     with their own `part` field ({ part?, say, write }), so a step labeled only by its field is still checked.
//   - mathcheck exports fixNote(verdict, correctedAnswer) -> { say, write }: the "Quick fix" line main.ts writes
//     when a redo fixed a slip (today it is built inline in main.ts with raw floats).
// Signals asserted: checkMath(...).status ("match" | "mismatch" | "unchecked"), agrees(...), numbersIn(...),
// mathNote(...) (null = presented as checked; "unchecked" must be SAID).
// Only non-held spring problems are used (P() throws on a held one). The Dec 7 stats problem is the one from the
// Mac test that round 1 also uses.
import { beforeEach, describe, expect, it, vi } from "vitest";

// The AI that writes the calculator code is stubbed: it returns `ai.code` (run for real in the sandbox), and
// `ai.parts` / `ai.units` / `ai.answer_part` when set.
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
import * as MC from "../src/main/mathcheck";
import { agrees, checkMath, mathNote, numbersIn, type MathVerdict } from "../src/main/mathcheck";

// ---------------------------------------------------------------- helpers
function P(id: string): SpringProblem {
  const p = springProblems.find((q) => q.id === id);
  if (!p) throw new Error(`no spring problem ${id}`);
  if (p.held) throw new Error(`${id} is held (release gate only): never use it in a test`);
  return p;
}
const pageText = (p: SpringProblem) =>
  `${p.number}. ${p.title}. ${p.text}${p.table ? " " + p.table.map((r) => r.join(" ")).join(" ") : ""} ${p.parts.map((x) => `${x.label}. ${x.ask}`).join(" ")}`;
type Step = { part?: string; say: string; write: string };
/** The text main.ts hands checkMath for a lesson: the topic, then each step's spoken and written line. */
const lessonText = (topic: string, steps: Step[]) => `${topic}. ${steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;
/** The text main.ts:874 hands checkMath for "do part X": topic, the problem, "Part X:", each step's line. */
const partDoText = (topic: string, problem: string, part: string, steps: Step[]) => `${topic}\n${problem}\nPart ${part}:\n${steps.map((s) => s.write || s.say).join("\n")}`;
const heard = (n: { say: string; write: string } | null) => (n ? `${n.say} ${n.write}` : "");
// checkMath with the 6th `opts` argument this file asks for (S1)
const check = checkMath as unknown as (problem: string, answer: string, jpeg?: string, run?: unknown, given?: string, opts?: { steps?: Step[] }) => Promise<MathVerdict>;
const calc = (code: string, parts?: unknown, units?: unknown, answer_part?: unknown) => {
  ai.code = code;
  ai.parts = parts;
  ai.units = units;
  ai.answer_part = answer_part;
};
beforeEach(() => calc("return 0;"));

const ADJ = () => P("acct-adjusting");
const ADJ_CODE = "return [7200/12*4, (54000-6000)/8*9/12, 9600/6*2, 4750/5*3, 9600/6*2 - 7200/12*4 - (54000-6000)/8*9/12 - 4750/5*3];";
const ADJ_ALL = [2400, 4500, 3200, 2850, -6550];
const AE = ["a", "b", "c", "d", "e"];
const MCB_CODE = "const p = 2.99*0.65*0.88, c = p - 1.15; return [p, c, Math.ceil(186000/c), 236000/c];";
const CLV_CODE = "const m = 39*0.62; return [m, m*0.94/(1.01-0.94), m*0.94/(1.01-0.94)-95, 1/0.06];";
const UNIT_CODE = "const m = 28 - 11.5; return [m, 64/m, m/0.08, m/0.08/64];";
const MKT_CODE = "return [310000*420, 62000*0.45*420, 62000*0.45*0.06, 62000*0.45*0.06*420];";
const COFFEE_CODE = "return [Math.ceil(3900/3.35), Math.ceil(3900/3.35/26), 58*26*3.35-3900, 70*26*3.35-5700];";
const AD = ["a", "b", "c", "d"];

/** Problem 14's right lesson, labeled the way round 1 writes it; `e` replaces part e's written line. */
const ADJ_STEPS = (d = "$2,850", e = "e) Net change = −6,550"): Step[] => [
  { say: "Part a. The policy costs $7,200 for 12 months, so $600 a month, and September to December is 4 months.", write: "a) $7,200 / 12 × 4 = $2,400" },
  { say: "Part b. Cost minus salvage is $48,000, that's $6,000 a year, and April 1 to December 31 is 9 months.", write: "b) $48,000 / 8 × 9/12 = $4,500" },
  { say: "Part c. $9,600 over six months is $1,600 a month, and November and December are earned.", write: "c) $9,600 / 6 × 2 = $3,200" },
  { say: "Part d. A day's pay is $950, and Monday to Wednesday is 3 days.", write: `d) 3 × $950 = ${d}` },
  { say: "Part e. Earned revenue raises income, the other three lower it.", write: e },
];

// ---------------------------------------------------------------- B1
describe("B1. a single-part or unlabeled answer on a multi-part problem is not a false alarm", () => {
  const C_LESSON = (result: string) => lessonText("Unearned revenue earned", [{ say: "The customer paid $9,600 for six months, and two of them have passed.", write: `9,600 / 6 × 2 = ${result}` }]);
  it('a lesson on part c alone ("9,600 / 6 × 2 = 3,200"), answer "$3,200", calculator returns every part -> match', async () => {
    calc(ADJ_CODE, AE, undefined, "c");
    const v = await checkMath(C_LESSON("3,200"), "$3,200", undefined, undefined, pageText(ADJ()));
    expect(v.status).toBe("match");
    expect(mathNote(v, "$3,200")).toBeNull();
  });
  it("guard: the same part-c lesson with a wrong value that equals no part (3,600) is not a match", async () => {
    calc(ADJ_CODE, AE, undefined, "c");
    const v = await checkMath(C_LESSON("3,600"), "$3,600", undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("match");
  });
  it("guard: a wrong part-c value that happens to equal part a's value (2,400) is not a match", async () => {
    calc(ADJ_CODE, AE, undefined, "c");
    const lesson = lessonText("Unearned revenue earned", [{ say: "Two of the six months have passed, and that's a fourth of it.", write: "9,600 / 6 × 1.5 = 2,400" }]);
    const v = await checkMath(lesson, "$2,400", undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("match");
  });
  it("guard: an answer that disagrees with the lesson's own result (lesson 3,200, answer $3,300) is not a match", async () => {
    calc(ADJ_CODE, AE, undefined, "c");
    const v = await checkMath(C_LESSON("3,200"), "$3,300", undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("match");
  });

  for (const answer of ["Net income for 2026 falls by $6,550", "The four adjustments lower net income by $6,550", "At Dec. 31, 2026 net income is down $6,550"]) {
    it(`a right fully labeled lesson with the worded final answer "${answer}" -> match`, async () => {
      calc(ADJ_CODE, AE);
      const v = await checkMath(lessonText("Year-end adjusting entries", ADJ_STEPS()), answer, undefined, undefined, pageText(ADJ()));
      expect(v.status).toBe("match");
      expect(mathNote(v, answer)).toBeNull();
    });
  }
  for (const answer of ["Net income for 2026 falls by $6,505", "Net income for 2026 rises by $6,550", "The four adjustments raise net income by $6,550"]) {
    it(`guard: the same lesson with the wrong final answer "${answer}" is not a match`, async () => {
      calc(ADJ_CODE, AE);
      const v = await checkMath(lessonText("Year-end adjusting entries", ADJ_STEPS()), answer, undefined, undefined, pageText(ADJ()));
      expect(v.status).not.toBe("match");
    });
  }

  // problem 14 printed with numbered parts (1-5), as some textbooks do
  const NUMBERED = `${ADJ().number}. ${ADJ().title}. ${ADJ().text} ${ADJ().parts.map((x, i) => `${i + 1}. ${x.ask}`).join(" ")}`;
  const PART2 = (r: string): Step[] => [
    { say: "Cost minus salvage first.", write: "$54,000 − $6,000 = $48,000" },
    { say: "Spread over 8 years.", write: "$48,000 / 8 = $6,000 a year" },
    { say: "It was bought April 1, so 9 months.", write: `$6,000 × 9/12 = ${r}` },
  ];
  it('"do part 2" (numbered parts), right $4,500, calculator labels 1-5 -> match (the part-do path says ok)', async () => {
    calc(ADJ_CODE, ["1", "2", "3", "4", "5"]);
    const v = await checkMath(partDoText("Depreciation", NUMBERED, "2", PART2("$4,500")), "$4,500", undefined, undefined, NUMBERED);
    expect(v.status).toBe("match");
  });
  it('"do part 2", right $4,500, calculator gave no labels -> not a mismatch', async () => {
    calc(ADJ_CODE, []);
    const v = await checkMath(partDoText("Depreciation", NUMBERED, "2", PART2("$4,500")), "$4,500", undefined, undefined, NUMBERED);
    expect(v.status).not.toBe("mismatch");
  });
  it('guard: "do part 2" with a wrong $2,400 (part 1\'s value) is not a match', async () => {
    calc(ADJ_CODE, ["1", "2", "3", "4", "5"]);
    const v = await checkMath(partDoText("Depreciation", NUMBERED, "2", PART2("$2,400")), "$2,400", undefined, undefined, NUMBERED);
    expect(v.status).not.toBe("match");
  });
});

// ---------------------------------------------------------------- B2
describe("B2. two results in one part's step (Dec 7 stats problem) are both read", () => {
  const GIVEN = "38. In the sample of 142 casual dining restaurants, 81 earned a profit of less than $50,000 last year. a. point estimate b. margin of error and a 95% confidence interval";
  const CODE = "const p = 81/142, me = 1.96*Math.sqrt(p*(1-p)/142); return [p, me, p-me, p+me];";
  const LABELS = ["a", "b", "b", "b"];
  const STEPS = (b: string): Step[] => [
    { say: "Part a. The point estimate is the share under $50,000.", write: "a) p̂ = 81/142 = 0.5704" },
    { say: "Part b. Margin of error, then the interval.", write: b },
  ];
  const ANSWER = "a) 0.5704 b) ME 0.0814, CI 0.489–0.652";
  for (const b of ["b) ME = 1.96 × 0.0415 = 0.0814, CI = 0.489–0.652", "b) ME = 1.96 × 0.0415 = 0.0814. CI = 0.5704 − 0.0814 = 0.489 to 0.5704 + 0.0814 = 0.652"]) {
    it(`step "${b}" -> match`, async () => {
      calc(CODE, LABELS);
      const v = await checkMath(lessonText("Proportion estimate and interval", STEPS(b)), ANSWER, undefined, undefined, GIVEN);
      expect(v.status).toBe("match");
      expect(mathNote(v, ANSWER)).toBeNull();
    });
  }
  for (const b of ["b) ME = 1.96 × 0.0415 = 0.0841, CI = 0.489–0.652", "b) ME = 1.96 × 0.0415 = 0.0814, CI = 0.489–0.625"]) {
    it(`guard: a wrong result in the two-result step ("${b}") is not a match`, async () => {
      calc(CODE, LABELS);
      const v = await checkMath(lessonText("Proportion estimate and interval", STEPS(b)), ANSWER, undefined, undefined, GIVEN);
      expect(v.status).not.toBe("match");
    });
  }
});

// ---------------------------------------------------------------- B3
describe("B3. a step that names other parts mid-sentence is not split into those parts", () => {
  const E1 = (t: string) => `Add (c) and subtract (a), (b) and (d): 3,200 − 2,400 − 4,500 − 2,850 = ${t}`;
  const E2 = (t: string) => `Net = part c − part a − part b − part d = ${t}`;
  for (const [name, e] of [["Add (c) and subtract (a), (b) and (d)", E1], ["Net = part c − part a − part b − part d", E2]] as const)
    for (const answer of ["−$6,550", "e) −$6,550"]) {
      it(`"${name} ... = −6,550", answer "${answer}" -> match`, async () => {
        calc(ADJ_CODE, AE);
        const v = await checkMath(lessonText("Year-end adjusting entries", ADJ_STEPS("$2,850", e("−6,550"))), answer, undefined, undefined, pageText(ADJ()));
        expect(v.status).toBe("match");
        expect(mathNote(v, answer)).toBeNull();
      });
      it(`guard: "${name} ... = −6,505" (wrong total), answer "${answer}" -> not a match`, async () => {
        calc(ADJ_CODE, AE);
        const v = await checkMath(lessonText("Year-end adjusting entries", ADJ_STEPS("$2,850", e("−6,505"))), answer, undefined, undefined, pageText(ADJ()));
        expect(v.status).not.toBe("match");
      });
    }
  it("guard: with the mid-sentence names, a wrong part d step is still caught and named", async () => {
    calc(ADJ_CODE, AE);
    const v = await checkMath(lessonText("Year-end adjusting entries", ADJ_STEPS("$4,750", E1("−6,550"))), "e) −$6,550", undefined, undefined, pageText(ADJ()));
    expect(v.status).toBe("mismatch");
    expect(heard(mathNote(v, "e) −$6,550"))).toMatch(/part\s*\(?d\b/i);
  });
});

// ---------------------------------------------------------------- B4
describe("B4. LaTeX in the steps and the answer is read right (brain.ts asks for step math in LaTeX)", () => {
  it('"$2\\,850$" and "\\$2{,}850" read 2,850', () => {
    expect(agrees([2850], "$2\\,850$")).toBe(true);
    expect(agrees([2850], "d) $3 \\times \\$950 = \\$2{,}850$")).toBe(true);
  });
  it('the answer "$-6{,}550$" matches -6,550 and keeps its sign', () => {
    expect(agrees([-6550], "$-6{,}550$")).toBe(true);
    expect(agrees([6550], "$-6{,}550$")).toBe(false);
  });
  it('"$1.302 \\times 10^{8}$" is 130,200,000 (problem 3 a)', () => {
    expect(agrees([130200000], "$1.302 \\times 10^{8}$", pageText(P("entr-market-size")))).toBe(true);
  });
  it("guard: a wrong power of ten (10^{7}) and a wrong LaTeX value (\\$2{,}580) are not matches", () => {
    expect(agrees([130200000], "$1.302 \\times 10^{7}$", pageText(P("entr-market-size")))).toBe(false);
    expect(agrees([2850], "d) $3 \\times \\$950 = \\$2{,}580$")).toBe(false);
  });
  const LATEX = (d: string, e: string): Step[] => [
    { say: "Part a. Four months of the policy.", write: "a) $\\$7{,}200 / 12 \\times 4 = \\$2{,}400$" },
    { say: "Part b. Nine months of depreciation.", write: "b) $\\$48{,}000 / 8 \\times 9/12 = \\$4{,}500$" },
    { say: "Part c. Two months earned.", write: "c) $\\$9{,}600 / 6 \\times 2 = \\$3{,}200$" },
    { say: "Part d. Monday to Wednesday.", write: `d) $3 \\times \\$950 = ${d}$` },
    { say: "Part e. Revenue up, the rest down.", write: `e) $3{,}200 - 2{,}400 - 4{,}500 - 2{,}850 = ${e}$` },
  ];
  it("problem 14's right lesson written in LaTeX, answer \"e) $-6{,}550$\" -> match", async () => {
    calc(ADJ_CODE, AE);
    const v = await checkMath(lessonText("Year-end adjusting entries", LATEX("\\$2{,}850", "-\\$6{,}550")), "e) $-6{,}550$", undefined, undefined, pageText(ADJ()));
    expect(v.status).toBe("match");
  });
  it("guard: the LaTeX lesson with part d wrong (\\$2{,}580) is a mismatch naming part d", async () => {
    calc(ADJ_CODE, AE);
    const v = await checkMath(lessonText("Year-end adjusting entries", LATEX("\\$2{,}580", "-\\$6{,}550")), "e) $-6{,}550$", undefined, undefined, pageText(ADJ()));
    expect(v.status).toBe("mismatch");
    expect(heard(mathNote(v, "e) $-6{,}550$"))).toMatch(/part\s*\(?d\b/i);
  });
  it("guard: the LaTeX lesson with part e's sign dropped (= \\$6{,}550) is not a match", async () => {
    calc(ADJ_CODE, AE);
    const v = await checkMath(lessonText("Year-end adjusting entries", LATEX("\\$2{,}850", "\\$6{,}550")), "e) $-6{,}550$", undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("match");
  });
  const CLV = (d: string): Step[] => [
    { say: "Part a. Margin is 62% of $39.", write: "a) $39 × 0.62 = $24.18" },
    { say: "Part b. Retention is 0.94.", write: "b) $24.18 × 0.94 / (1 + 0.01 − 0.94) = $324.70" },
    { say: "Part c. Take off the $95.", write: "c) $324.70 − $95 = $229.70" },
    { say: "Part d. Average stay is one over churn.", write: `d) $\\frac{1}{0.06} \\approx ${d}$ months` },
  ];
  it('"\\approx" states a result: a wrong "\\approx 61.67" in part d is caught (the final answer is right)', async () => {
    calc(CLV_CODE, AD);
    const v = await checkMath(lessonText("Customer lifetime value", CLV("61.67")), "d) 16.67 months", undefined, undefined, pageText(P("mark-clv")));
    expect(v.status).not.toBe("match");
  });
  it('guard: the right "\\approx 16.67" is a match', async () => {
    calc(CLV_CODE, AD);
    const v = await checkMath(lessonText("Customer lifetime value", CLV("16.67")), "d) 16.67 months", undefined, undefined, pageText(P("mark-clv")));
    expect(v.status).toBe("match");
  });
});

// ---------------------------------------------------------------- B5
describe("B5. missing or unusable calculator labels never let a wrong part pass", () => {
  const TOPIC = "Year-end adjusting entries, parts a and b";
  for (const [name, parts] of [["no labels ([])", []], ['labels "1" to "5"', ["1", "2", "3", "4", "5"]], ["4 labels for 5 values", ["a", "b", "c", "d"]]] as const) {
    it(`swapped "a) $4,500 b) $2,400" with ${name} -> not a match`, async () => {
      calc(ADJ_CODE, parts);
      const v = await checkMath(TOPIC, "a) $4,500 b) $2,400", undefined, undefined, pageText(ADJ()));
      expect(v.status).not.toBe("match");
    });
    it(`guard: the right "a) $2,400 b) $4,500" with ${name} -> not a mismatch`, async () => {
      calc(ADJ_CODE, parts);
      const v = await checkMath(TOPIC, "a) $2,400 b) $4,500", undefined, undefined, pageText(ADJ()));
      expect(v.status).not.toBe("mismatch");
    });
  }
  it("guard: with no labels, the right answer is a match (the problem's own parts a-e give the order)", async () => {
    calc(ADJ_CODE, []);
    const v = await checkMath(TOPIC, "a) $2,400 b) $4,500", undefined, undefined, pageText(ADJ()));
    expect(v.status).toBe("match");
  });
  const PART_B = (r: string): Step[] => [
    { say: "Cost minus salvage, over 8 years.", write: "$48,000 / 8 = $6,000 a year" },
    { say: "Bought April 1.", write: `$6,000 × 9/12 = ${r}` },
  ];
  it('"do part b" with a wrong $2,400 (part a\'s value) and no labels -> not a match', async () => {
    calc(ADJ_CODE, []);
    const v = await checkMath(partDoText("Depreciation", pageText(ADJ()), "b", PART_B("$2,400")), "$2,400", undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("match");
  });
  it('guard: "do part b" with the right $4,500 and no labels -> match', async () => {
    calc(ADJ_CODE, []);
    const v = await checkMath(partDoText("Depreciation", pageText(ADJ()), "b", PART_B("$4,500")), "$4,500", undefined, undefined, pageText(ADJ()));
    expect(v.status).toBe("match");
  });
  const REST = "b) $4,500 c) $3,200 d) $2,850 e) -$6,550";
  for (const a of ["a) $2,400 or $4,800", "a) = $2,400, so $4,800"]) {
    it(`extra numbers inside a part ("${a}") -> not a match`, () => {
      expect(agrees(ADJ_ALL, `${a} ${REST}`, pageText(ADJ()))).toBe(false);
    });
  }
  it("guard: a part's middle numbers before its result still agree (a) $7,200 / 12 × 4 = $2,400)", () => {
    expect(agrees(ADJ_ALL, `a) $7,200 / 12 × 4 = $2,400 ${REST}`, pageText(ADJ()))).toBe(true);
    expect(agrees(ADJ_ALL, `a) $2,400 ${REST}`, pageText(ADJ()))).toBe(true);
  });
});

// ---------------------------------------------------------------- B6
describe("B6. an unlabeled list is checked in order, a printed number gets no pass (the W1 trap)", () => {
  const PLAIN: Step[] = [
    { say: "Insurance first: $600 a month for four months.", write: "$7,200 / 12 × 4 = $2,400" },
    { say: "Depreciation for nine months.", write: "$48,000 / 8 × 9/12 = $4,500" },
    { say: "Revenue earned for two months.", write: "$9,600 / 6 × 2 = $3,200" },
    { say: "Wages for Monday to Wednesday.", write: "3 × $950 = $2,850" },
    { say: "Add the revenue, subtract the rest.", write: "$3,200 − $2,400 − $4,500 − $2,850 = −$6,550" },
  ];
  const run = async (answer: string) => {
    calc(ADJ_CODE, AE);
    return checkMath(lessonText("Year-end adjusting entries", PLAIN), answer, undefined, undefined, pageText(ADJ()));
  };
  for (const answer of [
    "$2,400, $4,500, $3,200, $4,750, −$6,550",
    "$4,500, $2,400, $3,200, $2,850, −$6,550",
    "1) $4,500 2) $2,400 3) $3,200 4) $2,850 5) −$6,550",
    "i) $4,500 ii) $2,400 iii) $3,200 iv) $2,850 v) −$6,550",
  ]) {
    it(`"${answer}" -> not a match`, async () => {
      expect((await run(answer)).status).not.toBe("match");
    });
  }
  for (const answer of ["$2,400, $4,500, $3,200, $2,850, −$6,550", "1) $2,400 2) $4,500 3) $3,200 4) $2,850 5) −$6,550"]) {
    it(`guard: the right list "${answer}" -> match`, async () => {
      expect((await run(answer)).status).toBe("match");
    });
  }
  it('guard: the right "i) ... v)" list -> not a mismatch', async () => {
    expect((await run("i) $2,400 ii) $4,500 iii) $3,200 iv) $2,850 v) −$6,550")).status).not.toBe("mismatch");
  });
});

// ---------------------------------------------------------------- B7
describe("B7. coarse rounding is said out loud as not checked, never passed as checked and never a false alarm", () => {
  // exact passes; a part's rounding rule requires that precision; otherwise money whose computed cents are not zero
  // must be stated to the cent, and other values need half a unit of their last digit <= 0.5% of the value
  const coarse: { id: string; code: string; answer: string; why: string }[] = [
    { id: "mark-channel-breakeven", code: MCB_CODE, answer: "b) $1", why: "$1 for $0.5603" },
    { id: "mark-channel-breakeven", code: MCB_CODE, answer: "b) $0.6", why: "$0.6 for $0.5603" },
    { id: "entr-market-size", code: MKT_CODE, answer: "b) $12 million", why: "$12 million for $11,718,000" },
    { id: "entr-market-size", code: MKT_CODE, answer: "a) $0.1 billion", why: "$0.1 billion for $130.2 million" },
    { id: "mark-channel-breakeven", code: MCB_CODE, answer: "d) 0.42 million cans", why: "0.42 million cans for 421,218" },
    { id: "mark-clv", code: CLV_CODE, answer: "c) $230", why: "$230 for $229.70" },
    { id: "entr-unit-economics", code: UNIT_CODE, answer: "b) 3.9 months", why: "3.9 for 3.88" },
    { id: "entr-unit-economics", code: UNIT_CODE, answer: "c) $206", why: "$206 for $206.25" },
    { id: "entr-coffee-cart", code: COFFEE_CODE, answer: "c) $1,152", why: "$1,152 for $1,151.80" },
    { id: "mark-channel-breakeven", code: MCB_CODE, answer: "a) $1.7", why: "$1.7 when part a asks for the nearest cent ($1.71)" },
  ];
  for (const c of coarse) {
    it(`${c.id}: ${c.why} -> "unchecked", said out loud`, async () => {
      calc(c.code, AD);
      const v = await checkMath(`${P(c.id).title}`, c.answer, undefined, undefined, pageText(P(c.id)));
      expect(v.status).toBe("unchecked");
      expect(mathNote(v, c.answer)?.say).toBeTruthy();
    });
  }
  const exact: { id: string; code: string; answer: string; parts?: string[]; given?: string }[] = [
    { id: "mark-clv", code: CLV_CODE, answer: "d) 16.7 months" },
    { id: "mark-clv", code: CLV_CODE, answer: "b) $324.70" },
    { id: "mark-channel-breakeven", code: MCB_CODE, answer: "a) $1.71" },
    { id: "entr-unit-economics", code: UNIT_CODE, answer: "b) 3.88 months" },
    { id: "entr-coffee-cart", code: COFFEE_CODE, answer: "c) $1,151.80" },
    { id: "entr-market-size", code: MKT_CODE, answer: "b) $11,718,000" },
    { id: "acct-adjusting", code: ADJ_CODE, answer: "a) $2,400.00", parts: AE },
  ];
  for (const g of exact) {
    it(`guard: ${g.id} "${g.answer}" stays a match`, async () => {
      calc(g.code, g.parts ?? AD);
      const v = await checkMath(P(g.id).title, g.answer, undefined, undefined, pageText(P(g.id)));
      expect(v.status).toBe("match");
    });
  }
  it('guard: "0.69" for 0.6866 when the problem says "Round to 2 decimal places" stays a match', async () => {
    calc("return 0.68657;");
    const v = await checkMath("Find the rate", "0.69", undefined, undefined, "Find the rate. Round to 2 decimal places.");
    expect(v.status).toBe("match");
  });
  it('guard: "c) 332,143 d) 421,429" carried from the rounded $1.71 (part a says round; c and d don\'t say) -> not a mismatch', async () => {
    calc(MCB_CODE, AD);
    const v = await checkMath(P("mark-channel-breakeven").title, "c) 332,143 cans d) 421,429 cans", undefined, undefined, pageText(P("mark-channel-breakeven")));
    expect(v.status).not.toBe("mismatch");
  });
  for (const [id, code, answer] of [["entr-market-size", MKT_CODE, "b) $13 million"], ["mark-clv", CLV_CODE, "c) $240"]] as const) {
    it(`guard: coarse AND wrong at its own precision ("${answer}") is not a match`, async () => {
      calc(code, AD);
      const v = await checkMath(P(id).title, answer, undefined, undefined, pageText(P(id)));
      expect(v.status).not.toBe("match");
    });
  }
});

// ---------------------------------------------------------------- should-fix
describe("S1. a step's own `part` field labels it (checkMath's 6th argument: { steps })", () => {
  const STEPS = (d: string): Step[] => [
    { part: "a", say: "The policy costs $7,200 for 12 months, and four have passed.", write: "$7,200 / 12 × 4 = $2,400" },
    { part: "b", say: "Nine months of depreciation.", write: "$48,000 / 8 × 9/12 = $4,500" },
    { part: "c", say: "Two months earned.", write: "$9,600 / 6 × 2 = $3,200" },
    { part: "d", say: "Monday to Wednesday at $950 a day.", write: `3 × $950 = ${d}` },
    { part: "e", say: "Revenue up, the rest down.", write: "Net change = −$6,550" },
  ];
  it("part d wrong in a step labeled only by its field -> not a match, and Milo names part d", async () => {
    calc(ADJ_CODE, AE);
    const steps = STEPS("$2,580");
    const v = await check(lessonText("Year-end adjusting entries", steps), "e) −$6,550", undefined, undefined, pageText(ADJ()), { steps });
    expect(v.status).not.toBe("match");
    expect(heard(mathNote(v, "e) −$6,550"))).toMatch(/part\s*\(?d\b/i);
  });
  it("guard: the same lesson with every part right -> match", async () => {
    calc(ADJ_CODE, AE);
    const steps = STEPS("$2,850");
    const v = await check(lessonText("Year-end adjusting entries", steps), "e) −$6,550", undefined, undefined, pageText(ADJ()), { steps });
    expect(v.status).toBe("match");
  });
});

describe('S2. a part result written without "=" is compared', () => {
  for (const [wrong, right] of [["d) Accrue a full week: $4,750", "d) Accrue three days: $2,850"], ["d) 5 × $950 → $4,750", "d) 3 × $950 → $2,850"]]) {
    it(`"${wrong}" -> not a match, part d named`, async () => {
      calc(ADJ_CODE, AE);
      const v = await checkMath(lessonText("Year-end adjusting entries", ADJ_STEPS().map((s, i) => (i === 3 ? { say: "Part d. Wages owed at year end.", write: wrong } : s))), "e) −6,550", undefined, undefined, pageText(ADJ()));
      expect(v.status).not.toBe("match");
      expect(heard(mathNote(v, "e) −6,550"))).toMatch(/part\s*\(?d\b/i);
    });
    it(`guard: "${right}" -> match`, async () => {
      calc(ADJ_CODE, AE);
      const v = await checkMath(lessonText("Year-end adjusting entries", ADJ_STEPS().map((s, i) => (i === 3 ? { say: "Part d. Wages owed at year end.", write: right } : s))), "e) −6,550", undefined, undefined, pageText(ADJ()));
      expect(v.status).toBe("match");
    });
  }
});

describe("S3. percent: the calculator gives each number's unit (tool output `units`, \"%\" = the number is a percent)", () => {
  const GIVEN = "A screening test was given to 20 patients who have the condition, and it flagged 19 of them. What percent of these patients did it flag?";
  it('"0.95%" for a computed 0.95 (a share: 95%) is not a match', async () => {
    calc("return 19/20;");
    const v = await checkMath("Share of patients flagged", "0.95%", undefined, undefined, GIVEN);
    expect(v.status).not.toBe("match");
  });
  it('guard: "95%" and "0.95" for a computed 0.95 are matches', async () => {
    calc("return 19/20;");
    expect((await checkMath("Share of patients flagged", "95%", undefined, undefined, GIVEN)).status).toBe("match");
    expect((await checkMath("Share of patients flagged", "0.95", undefined, undefined, GIVEN)).status).toBe("match");
  });
  it('"0.95" for a computed 95 whose unit is "%" is not a false alarm', async () => {
    calc("return 19/20*100;", undefined, ["%"]);
    const v = await checkMath("Share of patients flagged", "0.95", undefined, undefined, GIVEN);
    expect(v.status).not.toBe("mismatch");
  });
  it('guard: for a computed 95 with unit "%", "95%" is a match and "0.95%" / "9.5%" are not', async () => {
    calc("return 19/20*100;", undefined, ["%"]);
    expect((await checkMath("Share of patients flagged", "95%", undefined, undefined, GIVEN)).status).toBe("match");
    expect((await checkMath("Share of patients flagged", "0.95%", undefined, undefined, GIVEN)).status).not.toBe("match");
    expect((await checkMath("Share of patients flagged", "9.5%", undefined, undefined, GIVEN)).status).not.toBe("match");
  });
});

describe('S4. "130.2M dollars" (no $ sign) reads 130,200,000', () => {
  it('"a) 130.2M dollars" agrees with a TAM of 130,200,000', () => {
    expect(agrees([130200000, 11718000, 1674, 703080], "a) 130.2M dollars b) $11,718,000 c) 1,674 d) $703,080", pageText(P("entr-market-size")))).toBe(true);
  });
  it('guard: "a) 131.2M dollars" does not, and "130.2 million dollars" still does', () => {
    expect(agrees([130200000, 11718000, 1674, 703080], "a) 131.2M dollars b) $11,718,000 c) 1,674 d) $703,080", pageText(P("entr-market-size")))).toBe(false);
    expect(agrees([130200000], "130.2 million dollars")).toBe(true);
  });
});

describe("S5. spreadsheet formula parts never cause a false mismatch (E2 is a cell, not the number 2)", () => {
  const ANSWER = 'a) =SUMIFS(E2:E201,B2:B201,"West",D2:D201,"Laptop") b) =COUNTIF(E2:E201,">5000") c) =IF(E2>=10000, E2*0.08, IF(E2>=5000, E2*0.05, E2*0.02)) d) $370 e) $800';
  for (const [name, parts] of [["no labels", []], ['labels ["d","e"]', ["d", "e"]]] as const) {
    it(`the right answer with formula parts a-c, calculator ${name} -> not a mismatch`, async () => {
      calc("return [7400*0.05, 10000*0.08];", parts);
      const v = await checkMath("Spreadsheet formulas", ANSWER, undefined, undefined, pageText(P("insc-excel")));
      expect(v.status).not.toBe("mismatch");
    });
  }
  it('guard: a wrong commission "d) $740" next to the formulas is not a match', async () => {
    calc("return [7400*0.05, 10000*0.08];", ["d", "e"]);
    const v = await checkMath("Spreadsheet formulas", ANSWER.replace("d) $370", "d) $740"), undefined, undefined, pageText(P("insc-excel")));
    expect(v.status).not.toBe("match");
  });
});

describe("S6. mislabeled calculator parts [b,a,c,d,e]: the problem's own parts win", () => {
  it("the right answer is not flagged", async () => {
    calc(ADJ_CODE, ["b", "a", "c", "d", "e"]);
    const v = await checkMath("Year-end adjusting entries, parts a to e", "a) $2,400 b) $4,500 c) $3,200 d) $2,850 e) -$6,550", undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("mismatch");
  });
  it("a swapped a/b answer is not passed", async () => {
    calc(ADJ_CODE, ["b", "a", "c", "d", "e"]);
    const v = await checkMath("Year-end adjusting entries, parts a to e", "a) $4,500 b) $2,400 c) $3,200 d) $2,850 e) -$6,550", undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("match");
  });
});

describe("S7. the values Milo writes are formatted like the problem (to the cent), never raw floats", () => {
  const MCB = () => P("mark-channel-breakeven");
  const WRONG = "a) $1.98 b) $0.5603 c) 331,977 cans d) 421,218 cans";
  const FIXED = "a) $1.71 b) $0.5603 c) 331,977 cans d) 421,218 cans";
  it('the "fixed" notebook line (mathcheck.fixNote) writes part a as $1.71, not 1.7103', async () => {
    calc(MCB_CODE, AD, ["$", "$", "units", "units"]);
    const v = await checkMath(MCB().title, WRONG, undefined, undefined, pageText(MCB()));
    expect(v.status).toBe("mismatch");
    const fixNote = (MC as unknown as { fixNote?: (v: MathVerdict, answer: string) => { say: string; write: string } }).fixNote;
    expect(typeof fixNote, "mathcheck must export fixNote(verdict, correctedAnswer)").toBe("function");
    const n = fixNote!(v, FIXED);
    expect(n.write).toMatch(/\$1\.71(?!\d)/);
    expect(heard(n)).not.toMatch(/1\.710/);
    expect(heard(n)).toMatch(/part\s*a\b/i);
  });
  it('the "doesn\'t match" note (mathNote) says $1.71 for part a, not 1.7103', async () => {
    calc(MCB_CODE, AD, ["$", "$", "units", "units"]);
    const v = await checkMath(MCB().title, WRONG, undefined, undefined, pageText(MCB()));
    const n = heard(mathNote(v, WRONG));
    expect(n).toMatch(/\$1\.71(?!\d)/);
    expect(n).not.toMatch(/1\.710/);
  });
  it('CLV: a wrong b) $342.70 gets "$324.70" in the note, not 324.7029', async () => {
    calc(CLV_CODE, AD, ["$", "$", "$", "months"]);
    const answer = "a) $24.18 b) $342.70 c) $229.70 d) 16.67 months";
    const v = await checkMath(P("mark-clv").title, answer, undefined, undefined, pageText(P("mark-clv")));
    const n = heard(mathNote(v, answer));
    expect(n).toMatch(/\$324\.70(?!\d)/);
    expect(n).not.toMatch(/324\.702/);
  });
});

// ---------------------------------------------------------------- nits
describe("nits", () => {
  it('"$130,200,000.01" for 130,200,000 is not a match (the allowance for cents is half a cent, not 0.13)', () => {
    expect(agrees([130200000], "$130,200,000.01")).toBe(false);
  });
  it('guard: "$130,200,000.00" and "$130,200,000" are matches', () => {
    expect(agrees([130200000], "$130,200,000.00")).toBe(true);
    expect(agrees([130200000], "$130,200,000")).toBe(true);
  });
  it('"(1,674)" in a count, not money, stays positive', () => {
    const ns = numbersIn("SOM: 6% of the 27,900 eligible students (1,674)");
    expect(ns).toContain(1674);
    expect(ns).not.toContain(-1674);
  });
  it('guard: "($6,550)" in money stays negative', () => {
    expect(numbersIn("e) ($6,550)")).toEqual([-6550]);
  });
});
