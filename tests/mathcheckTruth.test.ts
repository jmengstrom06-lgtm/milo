// W1 (Day-1 report F1 and F6, critical: "a wrong answer stated as right"). These tests run the real math check
// (src/main/mathcheck.ts) on the spring homework in evals/materials/spring/problems.ts (never a `held` problem) and
// prove what the student is told. They were written to FAIL on main at 7b4215e for these causes:
//   - `agrees` leaves a stated number out of the comparison when it equals a number printed in the problem, so a
//     wrong part that happens to be printed passes (problem 14 "d) $4,750" for $2,850);
//   - `close` allows 0.5% relative error, so near misses pass ($2,407 for $2,400, 1045 for 1046);
//   - only the final `answer` is compared, never the result each part states in the lesson's steps;
//   - `isQuantitative` needs a digit in the answer, so an answer in words is `not_math` and nothing is said;
//   - `numbersIn` reads "-$6,550", "a decrease of $6,550" and "($6,550)" as +6,550, and "0.489-0.652" as a
//     subtraction, so right answers get "doesn't match".
//
// The tolerance these tests define: a stated number matches the computed one when they differ by no more than HALF
// A UNIT OF THE LAST DIGIT THE ANSWER STATES. "$2,400" allows 0.5, "$2,400.00" allows 0.005, "0.69" allows 0.005,
// "16.7" allows 0.05. Never a percentage. So 0.6866 written "0.69" is right, and $2,407 for $2,400 is wrong.
//
// Signals asserted (the public API as it exists today):
//   - agrees(computed, answer, given) -> boolean;
//   - checkMath(problem, answer, jpeg, run, given) -> MathVerdict; the app (main.ts:962 and :1028) only calls it
//     when isQuantitative(...) is true;
//   - mathNote(verdict, finalAnswer) -> { say, write } | null: what Milo SAYS. null means the answer is presented
//     as checked. "unchecked" is the existing never-silent signal ("I couldn't double-check this answer...").
// Naming the wrong part has no field today. The tests assert on what the student hears (mathNote's say/write
// mention "part d"), so any implementation that tells him which part is off passes.
import { describe, expect, it, vi } from "vitest";

// The AI that writes the calculator code is stubbed: it returns `ai.code` on every call (a correct program that
// returns every part's value, in part order, as the checker would ask for when it checks each part).
const ai = vi.hoisted(() => ({ code: "return 0;" }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async () => ({ ok: true, data: { code: ai.code, checkable: true } }),
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, isNumeric, type NumericPart, type SpringProblem } from "../evals/materials/spring/problems";
import { agrees, checkMath, isQuantitative, mathNote, numbersIn } from "../src/main/mathcheck";

// ---------------------------------------------------------------- helpers
/** A spring problem by id. Held problems are for the release gate only: using one here is a test bug. */
function P(id: string): SpringProblem {
  const p = springProblems.find((q) => q.id === id);
  if (!p) throw new Error(`no spring problem ${id}`);
  if (p.held) throw new Error(`${id} is held (release gate only): never use it in a test`);
  return p;
}
/** The problem as printed on the page (text, table, part asks): what the app passes as `given`. */
const pageText = (p: SpringProblem) =>
  `${p.number}. ${p.title}. ${p.text}${p.table ? " " + p.table.map((r) => r.join(" ")).join(" ") : ""} ${p.parts.map((x) => `${x.label}. ${x.ask}`).join(" ")}`;

/** What a correct calculator program returns for each non-held numeric part, worked from the problem's own givens
 *  (unrounded, except where the part itself says to round up). Checked against the answer key below. */
const PRICE = 2.99 * 0.65 * 0.88;
const CONTRIB = PRICE - 1.15;
const MARGIN = 39 * 0.62;
const COMPUTED: Record<string, number> = {
  "acct-adjusting.a": (7200 / 12) * 4,
  "acct-adjusting.b": ((54000 - 6000) / 8) * (9 / 12),
  "acct-adjusting.c": (9600 / 6) * 2,
  "acct-adjusting.d": (4750 / 5) * 3,
  "acct-adjusting.e": (9600 / 6) * 2 - (7200 / 12) * 4 - ((54000 - 6000) / 8) * (9 / 12) - (4750 / 5) * 3,
  "acct-inventory.a": 200 * 12 + 300 * 13 + 220 * 14.5,
  "acct-inventory.b": 100 * 15 + 400 * 14.5 + 220 * 13,
  "acct-inventory.c": ((200 * 12 + 300 * 13 + 400 * 14.5 + 100 * 15) / 1000) * 280,
  "acct-inventory.d": 720 * 25 - (200 * 12 + 300 * 13 + 220 * 14.5),
  "acct-inventory.e": 100 * 15 + 400 * 14.5 + 220 * 13 - (200 * 12 + 300 * 13 + 220 * 14.5),
  "acct-bankrec.a": 18420 + 2350 - 3115,
  "acct-bankrec.b": 18420 + 2350 - 3115 - 16864,
  "mark-channel-breakeven.a": PRICE,
  "mark-channel-breakeven.b": CONTRIB,
  "mark-channel-breakeven.c": Math.ceil(186000 / CONTRIB),
  "mark-channel-breakeven.d": 236000 / CONTRIB,
  "mark-clv.a": MARGIN,
  "mark-clv.b": (MARGIN * 0.94) / (1 + 0.01 - 0.94),
  "mark-clv.c": (MARGIN * 0.94) / (1 + 0.01 - 0.94) - 95,
  "mark-clv.d": 1 / 0.06,
  "insc-excel.d": 7400 * 0.05,
  "insc-excel.e": 10000 * 0.08,
  "insc-bits.a": parseInt("10110110", 2),
  "insc-bits.b": parseInt("2F", 16),
  "insc-bits.c": (4.5 * 1000 * 8) / 60 / 60,
  "insc-bits.d": 2 ** (32 - 26) - 2,
  "entr-market-size.a": 310000 * 420,
  "entr-market-size.b": 62000 * 0.45 * 420,
  "entr-market-size.c": 62000 * 0.45 * 0.06,
  "entr-market-size.d": 62000 * 0.45 * 0.06 * 420,
  "entr-unit-economics.a": 28 - 11.5,
  "entr-unit-economics.b": 64 / (28 - 11.5),
  "entr-unit-economics.c": (28 - 11.5) / 0.08,
  "entr-unit-economics.d": (28 - 11.5) / 0.08 / 64,
  "entr-coffee-cart.a": Math.ceil(3900 / (4.75 - 1.4)),
  "entr-coffee-cart.b": Math.ceil(3900 / (4.75 - 1.4) / 26),
  "entr-coffee-cart.c": 58 * 26 * (4.75 - 1.4) - 3900,
  "entr-coffee-cart.d": 70 * 26 * (4.75 - 1.4) - 5700,
};
const numericParts = (p: SpringProblem) => p.parts.filter(isNumeric);
const computedFor = (p: SpringProblem) => numericParts(p).map((x) => COMPUTED[`${p.id}.${x.label}`]);
const NON_HELD_NUMERIC = springProblems.filter((p) => !p.held && p.parts.some(isNumeric));

/** The key written the way a student-facing answer writes it: whole numbers with commas, money with cents, other
 *  decimals as the key has them. */
function fmt(x: NumericPart, v = x.answer): string {
  const a = Math.abs(v);
  if (Number.isInteger(a)) return a.toLocaleString("en-US");
  const places = (String(a).split(".")[1] ?? "").length;
  const p = x.unit === "$" ? Math.max(2, places) : places;
  return a.toLocaleString("en-US", { minimumFractionDigits: p, maximumFractionDigits: p });
}
/** Three natural ways to state a positive part's right answer. */
function phrasings(x: NumericPart): string[] {
  const f = fmt(x);
  switch (x.unit) {
    case "$":
      return [`$${f}`, `${f} dollars`, `The answer is $${f}.`];
    case "units":
      return [`${f} units`, `It comes to ${f}.`, `= ${f}`];
    case "minutes":
      return [`${f} minutes`, `It takes ${f} minutes.`, `${f} min`];
    case "months":
      return [`${f} months`, `about ${f} months`, `It takes ${f} months.`];
    case "ratio":
      return [`${f}`, `a ratio of ${f}`, `LTV/CAC = ${f}`];
    default:
      return [`${f}`, `The answer is ${f}.`, `= ${f}`];
  }
}
/** One answer for every numeric part, in three common layouts. */
const fullAnswers = (p: SpringProblem): string[] => {
  const parts = numericParts(p);
  const v = (x: NumericPart) => (x.unit === "$" ? `${x.answer < 0 ? "-" : ""}$${fmt(x)}` : `${x.answer < 0 ? "-" : ""}${fmt(x)}`);
  return [
    parts.map((x) => `${x.label}) ${v(x)}`).join(" "),
    parts.map((x) => `(${x.label}) ${v(x)}`).join("; "),
    parts.map((x) => `Part ${x.label.toUpperCase()}: ${v(x)}`).join(", "),
  ];
};
/** What Milo says or writes about the check ("" when he presents the answer as checked). */
const heard = (n: { say: string; write: string } | null) => (n ? `${n.say} ${n.write}` : "");
/** The text main.ts hands checkMath for a lesson: the topic, then each step's spoken and written line. */
const lessonText = (topic: string, steps: { say: string; write: string }[]) => `${topic}. ${steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;

const ADJ = () => P("acct-adjusting");
const ADJ_ALL = [2400, 4500, 3200, 2850, -6550];

// ---------------------------------------------------------------- sanity: the computed table is right
describe("test data: the calculator values come from the givens and match every non-held answer key", () => {
  it("every non-held numeric part has a computed value within the key's tolerance", () => {
    for (const p of NON_HELD_NUMERIC)
      for (const x of numericParts(p)) {
        const c = COMPUTED[`${p.id}.${x.label}`];
        expect(c, `${p.id} ${x.label}`).toBeTypeOf("number");
        expect(Math.abs(c - x.answer), `${p.id} ${x.label}: computed ${c}, key ${x.answer}`).toBeLessThanOrEqual(x.tol + 1e-9);
      }
  });
});

// ---------------------------------------------------------------- 1. a wrong part equal to a printed number
describe("1. a wrong part that equals a number printed in the problem is caught", () => {
  const cases: { id: string; wrong: string; right: string; why: string }[] = [
    { id: "acct-adjusting", wrong: "a) $2,400 b) $4,500 c) $3,200 d) $4,750 e) -6,550", right: "a) $2,400 b) $4,500 c) $3,200 d) $2,850 e) -6,550", why: "d) accrued a full week ($4,750 is printed) instead of three days ($2,850)" },
    { id: "acct-bankrec", wrong: "a) $18,420 b) $791", right: "a) $17,655 b) $791", why: "a) the unadjusted bank balance ($18,420 is printed) instead of $17,655" },
    { id: "mark-clv", wrong: "a) $39 b) $324.70 c) $229.70 d) 16.67 months", right: "a) $24.18 b) $324.70 c) $229.70 d) 16.67 months", why: "a) the price ($39 is printed) instead of the margin $24.18" },
    { id: "entr-coffee-cart", wrong: "a) 1,165 cups b) 60 cups c) $1,151.80 d) $397", right: "a) 1,165 cups b) 45 cups c) $1,151.80 d) $397", why: "b) the barista's capacity (60 is printed) instead of break-even 45 a day" },
    { id: "insc-bits", wrong: "a) 182 b) 47 c) 60 minutes d) 62", right: "a) 182 b) 47 c) 10 minutes d) 62", why: "c) the connection speed (60 is printed) instead of 10 minutes" },
  ];
  for (const c of cases) {
    it(`${c.id}: ${c.why} -> agrees is false`, () => {
      const p = P(c.id);
      expect(agrees(computedFor(p), c.wrong, pageText(p))).toBe(false);
    });
    it(`${c.id}: the same answer with that part right still agrees (guard)`, () => {
      const p = P(c.id);
      expect(agrees(computedFor(p), c.right, pageText(p))).toBe(true);
    });
  }
  it("problem 14 end to end (calculator returns every part): the $4,750 trap is not a match and Milo says to check it", async () => {
    ai.code = "return [7200/12*4, (54000-6000)/8*9/12, 9600/6*2, 4750/5*3, 9600/6*2 - 7200/12*4 - (54000-6000)/8*9/12 - 4750/5*3];";
    const answer = "a) $2,400 b) $4,500 c) $3,200 d) $4,750 e) -6,550";
    const v = await checkMath("Year-end adjusting entries, parts a to e", answer, undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("match");
    expect(mathNote(v, answer)).not.toBeNull();
  });
});

// ---------------------------------------------------------------- 2. near misses (half a unit of the last digit)
describe("2. near misses are caught; true rounding is accepted (half a unit of the last stated digit, never a %)", () => {
  it("$2,407 for $2,400 is wrong", () => {
    expect(agrees([2400], "$2,407")).toBe(false);
  });
  it("problem 14 with a) $2,407 and every other part right is wrong", () => {
    expect(agrees(ADJ_ALL, "a) $2,407 b) $4,500 c) $3,200 d) $2,850 e) -6,550", pageText(ADJ()))).toBe(false);
  });
  it("1045 for 1046 is wrong", () => {
    expect(agrees([1046], "1045")).toBe(false);
  });
  it("$2,400.40 for $2,400 is wrong (cents were stated, so the allowance is half a cent)", () => {
    expect(agrees([2400], "$2,400.40")).toBe(false);
  });
  it("a rate 0.688 for 0.6866 is wrong (three places stated: allowance 0.0005)", () => {
    expect(agrees([0.6866], "The rate is 0.688")).toBe(false);
  });
  it("problem 10 (coffee cart): 1,164 cups for a round-up break-even of 1,165 is wrong", () => {
    const p = P("entr-coffee-cart");
    expect(agrees(computedFor(p), "a) 1,164 cups b) 45 cups c) $1,151.80 d) $397", pageText(p))).toBe(false);
  });
  it("problem 11 (CLV): $325.70 for $324.70 is wrong", () => {
    const p = P("mark-clv");
    expect(agrees([COMPUTED["mark-clv.b"]], "CLV is $325.70", pageText(p))).toBe(false);
  });
  it("problem 4 (spreadsheet): a $371 commission for $370 is wrong", () => {
    const p = P("insc-excel");
    expect(agrees([COMPUTED["insc-excel.d"]], "$371", pageText(p))).toBe(false);
  });
  it("problem 3 (market size): a SAM of $11,750,000 for $11,718,000 is wrong", () => {
    const p = P("entr-market-size");
    expect(agrees([COMPUTED["entr-market-size.b"]], "SAM = $11,750,000", pageText(p))).toBe(false);
  });
  it("guard: a rate 0.69 for 0.70, and 0.70 for 0.6866, are wrong", () => {
    expect(agrees([0.7], "0.69")).toBe(false);
    expect(agrees([0.6866], "0.70")).toBe(false);
  });
  it("guard: true rounding stays right (0.6866 as 0.69 when asked for 2 places, $2,400.00, $324.70, $1.71, 16.7)", () => {
    expect(agrees([0.68657], "0.69", "Find the rate. Round to 2 decimal places.")).toBe(true);
    expect(agrees([2400], "$2,400.00")).toBe(true);
    expect(agrees([COMPUTED["mark-clv.b"]], "$324.70", pageText(P("mark-clv")))).toBe(true);
    expect(agrees([COMPUTED["mark-channel-breakeven.a"]], "$1.71", pageText(P("mark-channel-breakeven")))).toBe(true);
    expect(agrees([COMPUTED["mark-clv.d"]], "about 16.7 months", pageText(P("mark-clv")))).toBe(true);
  });
});

// ---------------------------------------------------------------- 3. every part's stated result is checked
describe("3. every number a part states is checked, not only the final answer, and the wrong part is named", () => {
  const ADJ_STEPS = (d: string) => [
    { say: "Part a. The policy costs $7,200 for 12 months, so $600 a month, and September to December is 4 months.", write: "a) $7,200 / 12 × 4 = $2,400" },
    { say: "Part b. Cost minus salvage is $48,000, that's $6,000 a year, and April 1 to December 31 is 9 months.", write: "b) $48,000 / 8 × 9/12 = $4,500" },
    { say: "Part c. $9,600 over six months is $1,600 a month, and November and December are earned.", write: "c) $9,600 / 6 × 2 = $3,200" },
    { say: "Part d. A day's pay is $950, and Monday to Wednesday is 3 days.", write: `d) 3 × $950 = ${d}` },
    { say: "Part e. Earned revenue raises income, the other three lower it.", write: "e) Net change = −6,550" },
  ];
  const COFFEE_STEPS = (c: string) => [
    { say: "Part a. Each cup contributes $3.35, so divide the fixed cost by that and round up.", write: "a) $3,900 / $3.35 = 1,164.2, so 1,165 cups" },
    { say: "Part b. Spread that over 26 days and round up.", write: "b) 1,165 / 26 = 44.8, so 45 cups a day" },
    { say: "Part c. 58 cups a day is 1,508 cups a month.", write: `c) 1,508 × $3.35 − $3,900 = ${c}` },
    { say: "Part d. 70 a day needs the second barista, so fixed cost is $5,700.", write: "d) 1,820 × $3.35 − $5,700 = $397" },
  ];
  const CLV_STEPS = (b: string) => [
    { say: "Part a. Margin is 62% of $39.", write: "a) $39 × 0.62 = $24.18" },
    { say: "Part b. Retention is 0.94, not the 6% churn.", write: `b) $24.18 × 0.94 / (1 + 0.01 − 0.94) = ${b}` },
    { say: "Part c. Take off the $95 to acquire.", write: "c) $324.70 − $95 = $229.70" },
    { say: "Part d. Average stay is one over churn.", write: "d) 1 / 0.06 = 16.67 months" },
  ];
  const lessons = [
    { id: "acct-adjusting", topic: "Year-end adjusting entries", wrong: ADJ_STEPS("$2,580"), right: ADJ_STEPS("$2,850"), final: "e) −6,550", part: "d", code: `return [${ADJ_ALL.join(",")}];` },
    { id: "entr-coffee-cart", topic: "Break-even with a step cost", wrong: COFFEE_STEPS("$1,115.80"), right: COFFEE_STEPS("$1,151.80"), final: "d) $397", part: "c", code: "return [Math.ceil(3900/3.35), Math.ceil(3900/3.35/26), 58*26*3.35-3900, 70*26*3.35-5700];" },
    { id: "mark-clv", topic: "Customer lifetime value", wrong: CLV_STEPS("$342.70"), right: CLV_STEPS("$324.70"), final: "d) 16.67 months", part: "b", code: "const m = 39*0.62; return [m, m*0.94/(1.01-0.94), m*0.94/(1.01-0.94)-95, 1/0.06];" },
  ];
  for (const l of lessons) {
    it(`${l.id}: part ${l.part} is wrong in the lesson, the final answer is right -> not a match, and Milo names part ${l.part}`, async () => {
      ai.code = l.code;
      const v = await checkMath(lessonText(l.topic, l.wrong), l.final, undefined, undefined, pageText(P(l.id)));
      expect(v.status).not.toBe("match");
      const note = mathNote(v, l.final);
      expect(note).not.toBeNull();
      expect(heard(note)).toMatch(new RegExp(`part\\s*\\(?${l.part}\\b`, "i"));
    });
    it(`${l.id}: the same lesson with every part right is a match with nothing added (guard: middle steps never alarm)`, async () => {
      ai.code = l.code;
      const v = await checkMath(lessonText(l.topic, l.right), l.final, undefined, undefined, pageText(P(l.id)));
      expect(v.status).toBe("match");
      expect(mathNote(v, l.final)).toBeNull();
    });
  }
  it("problem 22 (inventory): an answer listing every part with b) wrong is flagged, and the note names part b", async () => {
    const p = P("acct-inventory");
    ai.code = "return [9490, 10160, 3808, 8510, 670];";
    const answer = "a) $9,490 b) $10,610 c) $3,808 d) $8,510 e) $670";
    const v = await checkMath("Inventory cost flow (periodic), parts a to e", answer, undefined, undefined, pageText(p));
    expect(v.status).not.toBe("match");
    expect(heard(mathNote(v, answer))).toMatch(/part\s*\(?b\b/i);
  });
});

// ---------------------------------------------------------------- 4. negatives and ranges
describe("4. negatives and ranges are read right", () => {
  for (const s of ["-$6,550", "a decrease of $6,550", "($6,550)", "Net income decreases by $6,550"]) {
    it(`"${s}" matches -6,550 (problem 14 e)`, () => {
      expect(agrees([-6550], s)).toBe(true);
      expect(agrees(ADJ_ALL.slice(4), s, pageText(ADJ()))).toBe(true);
    });
  }
  it('numbersIn reads "-$6,550" as -6550', () => {
    expect(numbersIn("e) -$6,550")).toEqual([-6550]);
  });
  it("problem 14's full right answer with e) -$6,550 agrees", () => {
    expect(agrees(ADJ_ALL, "a) $2,400 b) $4,500 c) $3,200 d) $2,850 e) -$6,550", pageText(ADJ()))).toBe(true);
  });
  it("a sign error is caught: -$6,550 stated when the calculator got +6,550", () => {
    expect(agrees([6550], "-$6,550")).toBe(false);
  });
  it("guard: an increase stated for a decrease is caught (the problem 14 e trap)", () => {
    expect(agrees([-6550], "Net income goes up by $6,550")).toBe(false);
    expect(agrees([-6550], "an increase of $6,550", pageText(ADJ()))).toBe(false);
  });
  it('"0.489-0.652" is an interval, not 0.489 minus 0.652', () => {
    expect(numbersIn("0.489-0.652")).toEqual([0.489, 0.652]);
    expect(agrees([0.489, 0.652], "0.489-0.652")).toBe(true);
  });
  it("a margin and an interval written with a hyphen agree (Dec 7 stats problem)", () => {
    const given = "38. In the sample of 142 casual dining restaurants, 81 earned a profit of less than $50,000 last year. a. point estimate b. margin of error and a 95% confidence interval";
    expect(agrees([0.08141997819334246, 0.48900255701792517, 0.6518425134046101], "margin 0.0814, interval 0.489-0.652", given)).toBe(true);
  });
  it("checkMath: a right interval written 0.489-0.652 is a match with nothing added", async () => {
    ai.code = "return [0.489, 0.652];";
    const v = await checkMath("A 95% confidence interval for p, n = 142, 81 successes", "0.489-0.652", undefined, undefined, "In a sample of 142 restaurants 81 earned a profit. Find a 95% interval.");
    expect(v.status).toBe("match");
    expect(mathNote(v, "0.489-0.652")).toBeNull();
  });
  it('guard: "0.489 to 0.652" and "0.489 – 0.652" are intervals too', () => {
    expect(agrees([0.489, 0.652], "0.489 to 0.652")).toBe(true);
    expect(agrees([0.489, 0.652], "0.489 – 0.652")).toBe(true);
  });
  it("guard: a wrong interval end is still caught (0.95 next to a printed 95%)", () => {
    expect(agrees([0.489, 0.652], "0.489-0.95", "Build a 95% confidence interval.")).toBe(false);
  });
});

// ---------------------------------------------------------------- 5. answers in words
describe("5. an answer in words is checked or said out loud as not checked, never passed in silence", () => {
  it("the app's gate (main.ts:962, :1028 call checkMath only when isQuantitative) lets a worded answer through", () => {
    // If the builder removes that gate from main.ts instead, change this test to match; the two below still hold.
    expect(isQuantitative("Depreciation expense. Cost minus salvage over 8 years, times 9/12", "four thousand five hundred dollars")).toBe(true);
  });
  it("a right answer in words: checked (match) or a spoken 'not double-checked' note", async () => {
    ai.code = "return (54000-6000)/8*9/12;";
    const answer = "four thousand five hundred dollars";
    const v = await checkMath("Depreciation on the press for the year: nine months of straight line", answer, undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("not_math");
    if (v.status !== "match") expect(mathNote(v, answer)?.say).toBeTruthy();
  });
  it("a wrong answer in words (the problem 14 d trap, four thousand seven hundred fifty dollars) is never a silent pass", async () => {
    ai.code = "return 4750/5*3;";
    const answer = "four thousand seven hundred fifty dollars";
    const v = await checkMath("Wages to accrue at December 31 (a Wednesday)", answer, undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("not_math");
    expect(v.status).not.toBe("match");
    expect(mathNote(v, answer)?.say).toBeTruthy();
  });
  it('"two thousand four hundred" for $2,400 is checked or flagged as unchecked, never not_math', async () => {
    ai.code = "return 7200/12*4;";
    const answer = "two thousand four hundred";
    const v = await checkMath("Insurance expense to record at December 31", answer, undefined, undefined, pageText(ADJ()));
    expect(v.status).not.toBe("not_math");
    if (v.status !== "match") expect(mathNote(v, answer)?.say).toBeTruthy();
  });
});

// ---------------------------------------------------------------- 6. no false alarm on right answers
describe("6. no false alarm: every non-held spring answer key, stated naturally, agrees", () => {
  for (const p of NON_HELD_NUMERIC)
    for (const x of numericParts(p)) {
      if (x.answer < 0) continue; // the one negative key (problem 14 e) is in group 4
      it(`${p.id} ${x.label} (${fmt(x)}): three phrasings agree`, () => {
        const c = COMPUTED[`${p.id}.${x.label}`];
        for (const s of phrasings(x)) expect(agrees([c], s, pageText(p)), `"${s}" vs computed ${c}`).toBe(true);
      });
    }
  for (const p of NON_HELD_NUMERIC) {
    if (numericParts(p).some((x) => x.answer < 0)) continue; // problem 14 (negative e) is in group 4
    if (numericParts(p).length < 2) continue;
    it(`${p.id}: the whole answer in three layouts agrees`, () => {
      for (const s of fullAnswers(p)) expect(agrees(computedFor(p), s, pageText(p)), s).toBe(true);
    });
  }
  it("problem 14 e, the one negative key, in three phrasings agrees (Day-1 F6: fails today)", () => {
    for (const s of ["-$6,550", "a decrease of $6,550", "($6,550)"]) expect(agrees([COMPUTED["acct-adjusting.e"]], s, pageText(ADJ())), s).toBe(true);
  });
  it("problem 14, the whole answer in three layouts (with -$6,550) agrees (Day-1 F6: fails today)", () => {
    for (const s of fullAnswers(ADJ())) expect(agrees(computedFor(ADJ()), s, pageText(ADJ())), s).toBe(true);
  });
});
