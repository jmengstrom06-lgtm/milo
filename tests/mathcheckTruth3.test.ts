// W1 round 3 (independent review of c28b79b: "Do not merge"). These tests run the real math check
// (src/main/mathcheck.ts) and prove what the student is told. They were written to FAIL on c28b79b for these causes:
//   B1 with no part structure, a value stated in prose ("The mean is 17 and ...") is never compared: only the final
//      number is, and a restated printed number is skipped (16 is printed, 90 is printed);
//   B2 a one-line LaTeX answer loses its part labels after a closing "$" ("a) $\$24.18$ b) $\$324.70$ ...");
//   B3 a part whose only value is in parentheses ("d) $(4,750)", "d) (about $4,750)", "e) $(8,450)") states nothing,
//      so it is skipped in silence while the whole answer passes;
//   S1 trailing zeros make any round number "rounded, not checked" however far off it is (-$10,000 for -$6,550);
//   S2 a hedge with a unit word ("2,850 dollars or 4,750 dollars") drops the second, printed alternative;
//   S3 a redo is re-checked from its text only, so a wrong step labeled only by its `part` field is forgotten;
//   S4 a ratio "3.22:1" is read as its final "1";
//   S5 with no part structure, an answer equal to the calculator's LAST value passes even when it answers another
//      part;
//   nits: the general "doesn't match" line prints raw floats and names no part; writeValue forces a decimal on a
//      count the student wrote whole, and writes 1e-5 as "0".
//
// Every blocker has a failing case AND a guard (a right answer that must stay a match, or a wrong one that must stay
// caught), so a fix that says "unchecked" everywhere, or "match" everywhere, does not pass.
//
// CONTRACTS this file asks the builder to expose (all optional; leaving them out must keep today's calls working):
//   - mathNote(verdict, finalAnswer, lessonText?, steps?) takes a 4th argument `steps` (the redo's steps with their
//     own `part` field, { part?, say, write }); with it the redo is re-checked from those steps, like checkMath's
//     opts.steps. main.ts must pass the redo's steps there (the redo path at main.ts ~1035 and the note at ~974/1042).
//   - writeValue(x, unit?, dec?) keeps the places the student wrote (dec 0 for a count -> no decimals) and never
//     writes a nonzero value as "0".
// Signals asserted: checkMath(...).status, agrees(...), mathNote(...) (null = presented as checked), writeValue(...).
// Only non-held spring problems are used (P() throws on a held one), plus made-up problems.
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
import { agrees, checkMath, mathNote, type MathVerdict } from "../src/main/mathcheck";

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
const lessonText = (topic: string, steps: Step[]) => `${topic}. ${steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;
const heard = (n: { say: string; write: string } | null) => (n ? `${n.say} ${n.write}` : "");
const check = checkMath as unknown as (problem: string, answer: string, jpeg?: string, run?: unknown, given?: string, opts?: { steps?: Step[] }) => Promise<MathVerdict>;
// mathNote with the 4th `steps` argument this file asks for (S3)
const note = mathNote as unknown as (v: MathVerdict, finalAnswer: string, lesson?: string, steps?: Step[]) => { say: string; write: string } | null;
const calc = (code: string, parts?: unknown, units?: unknown, answer_part?: unknown) => {
  ai.code = code;
  ai.parts = parts;
  ai.units = units;
  ai.answer_part = answer_part;
};
beforeEach(() => calc("return 0;"));
/** The status of the real check for a calculator program and an answer to a printed problem. */
const status = async (code: string, parts: unknown, answer: string, given: string, topic = "Homework", units?: unknown) => {
  calc(code, parts, units);
  return (await checkMath(topic, answer, undefined, undefined, given)).status;
};

const ADJ = () => P("acct-adjusting");
const ADJ_CODE = "return [7200/12*4, (54000-6000)/8*9/12, 9600/6*2, 4750/5*3, 9600/6*2 - 7200/12*4 - (54000-6000)/8*9/12 - 4750/5*3];";
const AE = ["a", "b", "c", "d", "e"];
const AD = ["a", "b", "c", "d"];
const MCB_CODE = "const p = 2.99*0.65*0.88, c = p - 1.15; return [p, c, Math.ceil(186000/c), 236000/c];";
const CLV_CODE = "const m = 39*0.62; return [m, m*0.94/(1.01-0.94), m*0.94/(1.01-0.94)-95, 1/0.06];";
const UNIT_CODE = "const m = 28 - 11.5; return [m, 64/m, m/0.08, m/0.08/64];";
const MKT_CODE = "return [310000*420, 62000*0.45*420, 62000*0.45*0.06, 62000*0.45*0.06*420];";
const COFFEE_CODE = "return [Math.ceil(3900/3.35), Math.ceil(3900/3.35/26), 58*26*3.35-3900, 70*26*3.35-5700];";
const BITS_CODE = "return [parseInt('10110110', 2), parseInt('2F', 16), 4.5*1000*8/60/60, 2**(32-26) - 2];";
const EXCEL_CODE = "return [7400*0.05, 10000*0.08];";

// ---------------------------------------------------------------- B1
describe("B1. no part structure: every value stated in prose is compared, not only the last one", () => {
  // made-up problems with no lettered parts; the calculator gives no labels
  const STATS = "Find the mean and the standard deviation (population) of 4, 8, 15, 16, 23, 42";
  const STATS_CODE = "const x = [4, 8, 15, 16, 23, 42], m = x.reduce((a, b) => a + b) / x.length; return [m, Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length)];";
  const SALE = "A bake sale sold 150 cookies at $2 each and 240 brownies at $3 each. Find the total revenue and the average price per item.";
  const SALE_CODE = "return [150*2 + 240*3, (150*2 + 240*3) / 390];";
  const DRIVE = "A driver goes 100 miles in 2 hours, stops, then goes 90 miles in 2 hours. Find the average speed on each leg.";
  const DRIVE_CODE = "return [100/2, 90/2];";
  const wrong: [string, string, string, string][] = [
    ["mean 17 for 18", STATS, STATS_CODE, "The mean is 17 and the standard deviation is 12.32."],
    ["mean 16 for 18 (16 is printed)", STATS, STATS_CODE, "The mean is 16 and the standard deviation is 12.32."],
    ["revenue $240 for $1,020", SALE, SALE_CODE, "Total revenue is $240 and the average price is $2.62."],
    ["first leg 90 mph for 50 (90 is printed)", DRIVE, DRIVE_CODE, "She averaged 90 mph on the first leg, then 45 mph on the second."],
  ];
  for (const [why, given, code, answer] of wrong) {
    it(`${why}: "${answer}" -> not a match`, async () => {
      expect(await status(code, undefined, answer, given, given)).not.toBe("match");
    });
  }
  for (const answer of ["The mean is 18 and the standard deviation is 12.32.", "mean = 18, sd = 12.32"]) {
    it(`guard: the right "${answer}" -> match`, async () => {
      expect(await status(STATS_CODE, undefined, answer, STATS, STATS)).toBe("match");
    });
  }
  it('guard: the right "Total revenue is $1,020 and the average price is $2.62." -> match', async () => {
    expect(await status(SALE_CODE, undefined, "Total revenue is $1,020 and the average price is $2.62.", SALE, SALE)).toBe("match");
  });
  it('guard: the right "She averaged 50 mph on the first leg, then 45 mph on the second." -> match', async () => {
    expect(await status(DRIVE_CODE, undefined, "She averaged 50 mph on the first leg, then 45 mph on the second.", DRIVE, DRIVE)).toBe("match");
  });
});

// ---------------------------------------------------------------- B2
describe("B2. a one-line LaTeX answer keeps its part labels after a closing $", () => {
  const right: [string, string, unknown, string][] = [
    ["mark-clv", CLV_CODE, AD, "a) $\\$24.18$ b) $\\$324.70$ c) $\\$229.70$ d) $16.67$ months"],
    ["mark-channel-breakeven", MCB_CODE, AD, "a) $\\$1.71$ b) $\\$0.5603$ c) $331{,}977$ cans d) $421{,}218$ cans"],
    ["insc-bits", BITS_CODE, AD, "a) $182$ b) $47$ c) $10$ minutes d) $62$"],
    ["entr-unit-economics", UNIT_CODE, AD, "a) $\\$16.50$ b) $3.88$ months c) $\\$206.25$ d) $3.22$"],
    ["entr-coffee-cart", COFFEE_CODE, AD, "a) $1{,}165$ cups b) $45$ cups c) $\\$1{,}151.80$ d) $\\$397$"],
  ];
  for (const [id, code, parts, answer] of right) {
    it(`${id}: the right "${answer}" -> match`, async () => {
      expect(await status(code, parts, answer, pageText(P(id)), P(id).title)).toBe("match");
    });
  }
  const wrong: [string, string, unknown, string, string][] = [
    ["insc-excel", EXCEL_CODE, ["d", "e"], "d) $\\$370$ e) $\\$8$", "e is $800, not $8"],
    ["mark-clv", CLV_CODE, AD, "a) $\\$24.18$ b) $\\$324.70$ c) $\\$229.70$ d) $24.18$ months", "d is 16.67 months, not part a's 24.18"],
    ["mark-channel-breakeven", MCB_CODE, AD, "a) $\\$1.71$ b) $\\$186{,}000$ c) $331{,}977$ cans d) $421{,}218$ cans", "b is $0.5603, not the printed $186,000"],
  ];
  for (const [id, code, parts, answer, why] of wrong) {
    it(`${id}: "${answer}" (${why}) -> not a match`, async () => {
      expect(await status(code, parts, answer, pageText(P(id)), P(id).title)).not.toBe("match");
    });
  }
  it('guard: insc-excel "d) $\\$370$ e) $\\$800$" -> match', async () => {
    expect(await status(EXCEL_CODE, ["d", "e"], "d) $\\$370$ e) $\\$800$", pageText(P("insc-excel")), "Spreadsheet formulas")).toBe("match");
  });
});

// ---------------------------------------------------------------- B3
describe("B3. a part whose answer is in parentheses is compared (or said as not checked), never skipped in silence", () => {
  const ABC = "a) $2,400 b) $4,500 c) $3,200";
  for (const answer of [
    `${ABC} d) $(4,750) e) -$6,550`,
    `${ABC} d) (about $4,750) e) -$6,550`,
    `${ABC} d) $2,850 e) $(8,450)`,
    `${ABC} d) $2,850 e) $(9,600)`,
  ]) {
    it(`acct-adjusting "${answer}" -> not a match`, async () => {
      expect(await status(ADJ_CODE, AE, answer, pageText(ADJ()), "Year-end adjusting entries")).not.toBe("match");
    });
  }
  it('guard: accounting negative "e) ($6,550)" for -6,550 -> match', async () => {
    expect(await status(ADJ_CODE, AE, `${ABC} d) $2,850 e) ($6,550)`, pageText(ADJ()), "Year-end adjusting entries")).toBe("match");
  });
  it('guard: accounting negative "e) $(6,550)" for -6,550 -> not a mismatch', async () => {
    expect(await status(ADJ_CODE, AE, `${ABC} d) $2,850 e) $(6,550)`, pageText(ADJ()), "Year-end adjusting entries")).not.toBe("mismatch");
  });
  it('guard: an aside after a right value ("c) 10 minutes (600 seconds)") keeps the match', async () => {
    expect(await status(BITS_CODE, AD, "a) 182 b) 47 c) 10 minutes (600 seconds) d) 62", pageText(P("insc-bits")), "Data representation")).toBe("match");
  });
});

// ---------------------------------------------------------------- S1
describe("S1. a round number is 'rounded, not checked' only when it is close (about 5%) or the problem asks for it", () => {
  const far: [string, string, unknown, string, string][] = [
    ["acct-adjusting", ADJ_CODE, AE, "a) $2,400 b) $4,500 c) $3,200 d) $2,850 e) -$10,000", "-$10,000 for -$6,550"],
    ["entr-market-size", MKT_CODE, AD, "a) $100,000,000", "$100,000,000 for $130.2M"],
    ["entr-market-size", MKT_CODE, AD, "b) $10,000,000", "$10,000,000 for $11,718,000"],
    ["acct-adjusting", ADJ_CODE, AE, "b) $5,000", "$5,000 for $4,500"],
    ["acct-adjusting", ADJ_CODE, AE, "a) $2,000", "$2,000 for $2,400"],
  ];
  for (const [id, code, parts, answer, why] of far) {
    it(`${id}: ${why} -> mismatch`, async () => {
      expect(await status(code, parts, answer, pageText(P(id)), P(id).title)).toBe("mismatch");
    });
  }
  for (const [answer, why] of [["b) $12M", "$12M for $11.718M"], ["d) $700,000", "$700,000 for $703,080"]]) {
    it(`guard: entr-market-size ${why} -> not a mismatch (close rounding)`, async () => {
      expect(await status(MKT_CODE, AD, answer, pageText(P("entr-market-size")), "TAM, SAM, SOM")).not.toBe("mismatch");
    });
  }
  it("guard: entr-market-size b) $11,718,000 stays a match", async () => {
    expect(await status(MKT_CODE, AD, "b) $11,718,000", pageText(P("entr-market-size")), "TAM, SAM, SOM")).toBe("match");
  });
  it('guard: "about 2,000" for 1,960 (2% off, the problem asks for the nearest thousand) is not a mismatch', async () => {
    expect(await status("return 1960;", undefined, "about 2,000", "A town has 1,960 homes. How many homes, rounded to the nearest thousand?", "Rounding")).not.toBe("mismatch");
  });
});

// ---------------------------------------------------------------- S2
describe("S2. a hedge with a unit word (\"X dollars or Y dollars\") is not a match", () => {
  const wrong: [string, string, unknown, string][] = [
    ["acct-adjusting", ADJ_CODE, AE, "a) $2,400 b) $4,500 c) $3,200 d) 2,850 dollars or 4,750 dollars e) -$6,550"],
    ["mark-channel-breakeven", MCB_CODE, AD, "a) $1.71 b) $0.5603 c) 331,977 units or 186,000 units d) 421,218 units"],
    ["insc-bits", BITS_CODE, AD, "a) 182 b) 47 c) 10 minutes or 1 minute d) 62"],
  ];
  for (const [id, code, parts, answer] of wrong) {
    it(`${id}: "${answer}" -> not a match`, async () => {
      expect(await status(code, parts, answer, pageText(P(id)), P(id).title)).not.toBe("match");
    });
  }
  it('guard: "d) 2,850 dollars" (no hedge) -> match', async () => {
    expect(await status(ADJ_CODE, AE, "a) $2,400 b) $4,500 c) $3,200 d) 2,850 dollars e) -$6,550", pageText(ADJ()), "Year-end adjusting entries")).toBe("match");
  });
  it('guard: a trailing qualifier ("d) 421,218 cans to earn a $50,000 profit") -> match', async () => {
    expect(await status(MCB_CODE, AD, "a) $1.71 b) $0.5603 c) 331,977 cans d) 421,218 cans to earn a $50,000 profit", pageText(P("mark-channel-breakeven")), "Channel margins")).toBe("match");
  });
});

// ---------------------------------------------------------------- S3
describe("S3. a redo is re-checked from the redo's own steps (mathNote's 4th argument: steps)", () => {
  const STEPS = (d: string): Step[] => [
    { part: "a", say: "The policy costs $7,200 for 12 months, and four have passed.", write: "$7,200 / 12 × 4 = $2,400" },
    { part: "b", say: "Nine months of depreciation.", write: "$48,000 / 8 × 9/12 = $4,500" },
    { part: "c", say: "Two months earned.", write: "$9,600 / 6 × 2 = $3,200" },
    { part: "d", say: "Wages owed at year end at $950 a day.", write: d },
    { part: "e", say: "Revenue up, the rest down.", write: "Net change = −$6,550" },
  ];
  const WRONG_D = "$950 × 5 = $4,750";
  const FINAL = "e) −$6,550";
  const first = async () => {
    calc(ADJ_CODE, AE);
    const steps = STEPS(WRONG_D);
    return check(lessonText("Year-end adjusting entries", steps), FINAL, undefined, undefined, pageText(ADJ()), { steps });
  };
  it("the first check flags part d (labeled only by its step field)", async () => {
    const v = await first();
    expect(v.status).toBe("mismatch");
  });
  it("a redo that repeats the wrong step d with the right final answer is still flagged, part d named", async () => {
    const v = await first();
    const redo = STEPS(WRONG_D);
    const n = note(v, FINAL, lessonText("Year-end adjusting entries", redo), redo);
    expect(n).not.toBeNull();
    expect(heard(n)).toMatch(/part\s*\(?d\b/i);
  });
  it("guard: a redo that fixes step d ($950 × 3 = $2,850) clears the note", async () => {
    const v = await first();
    const redo = STEPS("$950 × 3 = $2,850");
    expect(note(v, FINAL, lessonText("Year-end adjusting entries", redo), redo)).toBeNull();
  });
});

// ---------------------------------------------------------------- S4
describe('S4. a ratio "3.22:1" reads 3.22', () => {
  const U = () => pageText(P("entr-unit-economics"));
  it('"d) 3.22:1" for an LTV/CAC of 3.22 -> match', async () => {
    expect(await status(UNIT_CODE, AD, "a) $16.50 b) 3.88 months c) $206.25 d) 3.22:1", U(), "Unit economics")).toBe("match");
  });
  it('"LTV:CAC = 3.22:1" agrees with 3.22', () => {
    expect(agrees([3.22265625], "LTV:CAC = 3.22:1", U())).toBe(true);
  });
  it('guard: "d) 3.12:1" -> not a match, and "d) 3.22" -> match', async () => {
    expect(await status(UNIT_CODE, AD, "a) $16.50 b) 3.88 months c) $206.25 d) 3.12:1", U(), "Unit economics")).not.toBe("match");
    expect(await status(UNIT_CODE, AD, "a) $16.50 b) 3.88 months c) $206.25 d) 3.22", U(), "Unit economics")).toBe("match");
  });
});

// ---------------------------------------------------------------- S5
describe("S5. unlabeled calculator, no answer_part: an answer equal to the LAST value is judged by the lesson's own part", () => {
  // made-up problem: values [60, 48, 8]; a wrong part-b answer ($8: 20% of the cost) equals part c's right value
  const LETTERED = "A store buys a jacket for $40 and marks it up 50%. a. What is the selling price? b. During a sale the selling price is discounted 20%. What is the sale price? c. What is the store's profit at the sale price?";
  const PLAIN = "A store buys a jacket for $40 and marks it up 50%. During a sale the selling price is discounted 20%. Find the selling price, the sale price, and the store's profit at the sale price.";
  const CODE = "const s = 40*1.5, q = s*0.8; return [s, q, q - 40];";
  const B_STEPS = (w: string): Step[] => [{ part: "b", say: "The sale takes 20% off.", write: w }];
  it("steps with a part field (b): a wrong $8 (equal to part c) is compared to part b -> not a match", async () => {
    calc(CODE, undefined);
    const steps = B_STEPS("$40 × 0.20 = $8");
    const v = await check(lessonText("Sale price", steps), "$8", undefined, undefined, LETTERED, { steps });
    expect(v.status).not.toBe("match");
  });
  it("guard: steps with a part field (b) and the right $48 -> match", async () => {
    calc(CODE, undefined);
    const steps = B_STEPS("$60 × 0.80 = $48");
    const v = await check(lessonText("Sale price", steps), "$48", undefined, undefined, LETTERED, { steps });
    expect(v.status).toBe("match");
  });
  it("no structure at all (no labels, no steps, no printed parts): a lone $8 on a sale-price lesson -> not a match", async () => {
    calc(CODE, undefined);
    const v = await checkMath("Sale price. The sale takes 20% off the price: $40 × 0.20 = $8.", "$8", undefined, undefined, PLAIN);
    expect(v.status).not.toBe("match");
  });
  it("guard: no structure at all, a value equal to no computed number ($12) -> not a match", async () => {
    calc(CODE, undefined);
    const v = await checkMath("Sale price. The sale takes 20% off the price: $60 × 0.20 = $12.", "$12", undefined, undefined, PLAIN);
    expect(v.status).not.toBe("match");
  });
  it("guard: no structure at all, a right lesson on the profit ($8) is not a false alarm", async () => {
    calc(CODE, undefined);
    const v = await checkMath("Profit at the sale price. $60 × 0.80 = $48, and $48 − $40 = $8.", "$8", undefined, undefined, PLAIN);
    expect(v.status).not.toBe("mismatch");
  });
});

// ---------------------------------------------------------------- nits
describe("nits", () => {
  it('the general "doesn\'t match" line names the part and writes values like the problem ("-$6,550"), not raw floats', async () => {
    calc(ADJ_CODE, AE, ["$", "$", "$", "$", "$"]);
    const answer = "Net income for 2026 falls by $6,505";
    const v = await checkMath("Year-end adjusting entries", answer, undefined, undefined, pageText(ADJ()));
    expect(v.status).toBe("mismatch");
    const n = heard(mathNote(v, answer));
    expect(n).toMatch(/part\s*\(?e\b/i);
    expect(n).toMatch(/[-−]\$6,550/);
    expect(n).not.toMatch(/\b2400\b|\b4500\b|\b3200\b/);
  });
  it('writeValue(421218.3, "units", 0) -> "421,218" (the student wrote a whole count)', () => {
    expect(MC.writeValue(421218.3, "units", 0)).toBe("421,218");
  });
  it('writeValue(1e-5, "") is not "0"', () => {
    const s = MC.writeValue(1e-5, "");
    expect(s).not.toBe("0");
    expect(s).toMatch(/[1-9]/);
  });
});
