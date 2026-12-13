// #180 follow-ups, round 2 (PR #179, review blocker 2). The `lined` check in src/main/mathcheck.ts judge() (a list
// with one item per computed value, checked item by item in the printed order) now runs BEFORE `lessonOne` (the one
// part the lesson's steps are about). It fires whenever the calculator leaves `answer_part` empty and the answer
// splits into exactly n comma- or semicolon-separated pieces (n = the number of computed values). Each piece is then
// judged as a different part, so a one-part answer that happens to have a comma in it ("$800, which is 8% of
// $10,000") becomes a list: part d is "stated $800, computed $370", a false alarm #180 (origin/main) never gave.
// It also mis-assigns parts and misstates values: the part's unit falls back to the piece it was handed (judge()'s
// `unit = ... e.shown?.pct ? "%"`), so Milo says "my calculator check got 800% for part e" for a dollar part.
//
// CONTRACT this file asks for (stated by the review):
//   `lined` may outrank `lessonOne` only when either
//     - the list's item at the lessonOne part's position agrees with what the lesson's steps say for that part, or
//     - every item states exactly one result.
//   Otherwise lessonOne decides. A unit always comes from that part's own item or the part's computed unit.
//   The contract is a limit on `lined`, not a licence: the pinned cases below are binding where they ask for more.
//   ("rise 2.04 s; fall 2.04 s; total 4.08 s", "8% rate, so $800" and "$370; the 5% tier" each have an item at the
//   lesson part's position that agrees with the steps, and all must still be a match with no other part named.)
//
// Every blocker case runs on both roads the app takes:
//   - the lesson (main.ts lookFull / the fast look -> src/main/mathFlow.ts checkLessonMath / checkStreamedMath:
//     checkMath(lessonText, answer, ..., problem_text, { steps }), then mathNote), and
//   - milo:part-do (mathFlow.ts checkPartMath: checkMath(partCheckText(...), answer, ..., problem,
//     partCheckOpts(part, steps))).
// The calculator gives part labels (and, in the "units given" runs, units); its `answer_part` is left empty, which is
// the case that lets `lined` fire.
//
// GUARDS that must keep passing (they pass on 67a90bc):
//   - 30 wrong lists from the spring problems that #180 passed as checked and 67a90bc catches (one wrong item, the
//     lesson's own part right and last). Found by running origin/main's and 67a90bc's checkMath on wrong lists
//     (1,552 such cases across the 10 non-held numeric spring problems, both roads, ", " and "; ", with and without
//     calculator units); this is a spread of them, three per problem.
//   - With `answer_part` set, the behavior is #180's (lined never fires there).
//   - tests/mathFollowups.test.ts (all of it, including "explain it again" with a list answer in printed order).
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

// ---------------------------------------------------------------- helpers
function P(id: string): SpringProblem {
  const p = springProblems.find((q) => q.id === id);
  if (!p) throw new Error(`no spring problem ${id}`);
  if (p.held) throw new Error(`${id} is held (release gate only): never use it in a test`);
  return p;
}
/** The problem as printed on the page: what the app passes as `given` / problem_text. */
const pageText = (p: SpringProblem) =>
  `${p.number}. ${p.title}. ${p.text}${p.table ? " " + p.table.map((r) => r.join(" ")).join(" ") : ""} ${p.parts.map((x) => `${x.label}. ${x.ask}`).join(" ")}`;
type Step = { say: string; write: string; part?: string };
/** What mathFlow.ts gives the calculator for a lesson (lessonText there; not exported). */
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
/** The lesson road's verdict (mathFlow.ts verdict()): steps carry their own `part`. */
const lessonVerdict = (c: Calc, given: string, steps: Step[], answer: string) => (setCalc(c), checkMath(lessonText(TOPIC, steps), answer, undefined, undefined, given, { steps }));
/** milo:part-do's verdict (mathFlow.ts checkPartMath's own call), for its parts. */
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
/** A redo that must not happen, counting its calls (it hands back the same lesson). */
const spyRedo = (L: unknown) => {
  const calls: string[] = [];
  const fn = async (request: string) => (calls.push(request), { ok: true as const, data: L as never });
  return { calls, fn };
};

// ---------------------------------------------------------------- the problems
const EXCEL = P("insc-excel");
const EXCEL_CALC = { code: "return [7400*0.05, 10000*0.08];", labels: ["d", "e"] };
const BANK = P("acct-bankrec");
const BANK_CALC = { code: "return [18420 + 2350 - 3115, 18420 + 2350 - 3115 - 16864];", labels: ["a", "b"] };
const BALL = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) When does it land?";
const BALL_CALC = { code: "return [2.04, 20.4, 4.08];", labels: ["a", "b", "c"] };

const E_STEPS: Step[] = [
  { say: "At exactly $10,000 the 8% tier applies, because at least includes $10,000.", write: "10,000 × 0.08 = $800", part: "e" },
];
const D_STEPS: Step[] = [{ say: "A $7,400 sale is at least $5,000 but under $10,000, so it gets 5%.", write: "7,400 × 0.05 = $370", part: "d" }];
const BANK_B_STEPS: Step[] = [{ say: "The adjusted balance is $17,655 and the books show $16,864.", write: "17,655 − 16,864 = $791", part: "b" }];
const BALL_C_STEPS: Step[] = [{ say: "Part C: it rises for 2.04 seconds, then falls for 2.04 seconds.", write: "t = 2 × 2.04 = 4.08 s", part: "c" }];

type Case = { name: string; given: string; calc: Calc; units: string[]; part: string; steps: Step[]; answer: string; others: string[] };
/** Right one-part answers that have a comma or semicolon in them: each must be a match, and no other part named. */
const RIGHT: Case[] = [
  { name: "insc-excel part e", given: pageText(EXCEL), calc: EXCEL_CALC, units: ["$", "$"], part: "e", steps: E_STEPS, answer: "$800, which is 8% of $10,000", others: ["d"] },
  { name: "insc-excel part e", given: pageText(EXCEL), calc: EXCEL_CALC, units: ["$", "$"], part: "e", steps: E_STEPS, answer: "8% rate, so $800", others: ["d"] },
  { name: "insc-excel part d", given: pageText(EXCEL), calc: EXCEL_CALC, units: ["$", "$"], part: "d", steps: D_STEPS, answer: "$370, which is 5% of $7,400", others: ["e"] },
  { name: "insc-excel part d", given: pageText(EXCEL), calc: EXCEL_CALC, units: ["$", "$"], part: "d", steps: D_STEPS, answer: "$370; the 5% tier", others: ["e"] },
  { name: "acct-bankrec part b", given: pageText(BANK), calc: BANK_CALC, units: ["$", "$"], part: "b", steps: BANK_B_STEPS, answer: "$791, an increase of $791", others: ["a"] },
  { name: "3-part ball, lesson on part c", given: BALL, calc: BALL_CALC, units: ["s", "m", "s"], part: "c", steps: BALL_C_STEPS, answer: "rise 2.04 s; fall 2.04 s; total 4.08 s", others: ["a", "b"] },
];
/** The calculator with no units (the unit then comes from what was stated) and with its units. */
const UNITS: { why: string; units: (k: Case) => string[] | undefined }[] = [
  { why: "no calculator units", units: () => undefined },
  { why: "calculator units given", units: (k) => k.units },
];

// ===================================================================================================
// BLOCKER 2: a one-part answer with a comma or semicolon is not a list (these FAIL on 67a90bc)
// ===================================================================================================
describe("blocker 2: `lined` outranks `lessonOne` and turns a one-part answer into a list (false alarms #180 never gave)", () => {
  for (const k of RIGHT)
    for (const u of UNITS) {
      const calc = { ...k.calc, units: u.units(k) };
      const tag = `${k.name}, "${k.answer}" (${u.why})`;

      it(`${tag}: the lesson road is a match, no part flagged, no note`, async () => {
        const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
        expect(v.status, show(v)).toBe("match");
        expect(flagged(v), `part ${k.part}'s answer was judged as other parts' (${show(v)})`).toEqual([]);
        for (const o of k.others) expect(v.parts?.find((p) => p.label === o)?.ok, `part ${o} must not be judged from part ${k.part}'s answer`).not.toBe(false);
        expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps)).toBeNull();
      }, 30_000);

      it(`${tag}: the full look (checkLessonMath) and the fast look (checkStreamedMath) do no redo and add no Heads up`, async () => {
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

      it(`${tag}: milo:part-do (checkPartMath) is a match and keeps the steps; no other part flagged`, async () => {
        const bare = k.steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        const r = await checkPartMath(TOPIC, k.given, k.part, bare, k.answer);
        expect(r.status).toBe("match");
        expect(r.steps, "a mismatch sends part-do back to a full look; a match keeps the part's steps").toEqual(bare);
        const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
        expect(flagged(v), show(v)).toEqual([]);
      }, 30_000);

      // the unit leak shows where the calculator gives no units and another piece of the answer is a percent
      if (u.units(k) === undefined && /\d%/.test(k.answer))
        it(`${tag}: no value is shown with a unit taken from another item ("800%" for a dollar part)`, async () => {
          for (const v of [await lessonVerdict(calc, k.given, k.steps, k.answer), await partVerdict(calc, k.given, k.part, k.steps, k.answer)]) {
            // none of these parts is a percent: a "%" unit can only have come from another piece of the answer
            expect((v.parts ?? []).filter((p) => p.unit === "%"), show(v)).toEqual([]);
            for (const p of v.parts ?? []) expect([undefined, "$"], `part ${p.label} is a dollar part`).toContain(p.unit);
            const line = heard(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps));
            expect(line).not.toMatch(/\d%/);
          }
        }, 30_000);
    }

  // a wrong total on the 3-part ball, lesson on part c: only part c is named, never part b ("fall 2.04 s" is not
  // part b's 20.4 m)
  const WRONG_TOTAL: { why: string; steps: Step[] }[] = [
    { why: "steps and answer both say 4.5", steps: [{ say: "Part C: it rises for 2.04 seconds, then falls for 2.46 seconds.", write: "t = 2.04 + 2.46 = 4.5 s", part: "c" }] },
    { why: "steps say 4.08, the answer says 4.5", steps: BALL_C_STEPS },
  ];
  const WRONG_ANSWER = "rise 2.04 s; fall 2.04 s; total 4.5 s";
  for (const w of WRONG_TOTAL)
    for (const u of UNITS) {
      const calc = { ...BALL_CALC, units: u.units({ units: ["s", "m", "s"] } as Case) };
      const tag = `3-part ball, lesson on part c, "${WRONG_ANSWER}" (${w.why}; ${u.why})`;

      it(`${tag}: the lesson road names part c only, with the calculator's 4.08`, async () => {
        const v = await lessonVerdict(calc, BALL, w.steps, WRONG_ANSWER);
        expect(v.status).toBe("mismatch");
        expect(flagged(v), show(v)).toEqual(["c"]);
        expect(v.parts?.find((p) => p.label === "c")).toMatchObject({ ok: false, computed: 4.08 });
        const line = heard(mathNote(v, WRONG_ANSWER, lessonText(TOPIC, w.steps), w.steps));
        expect(line).toContain("4.08 for part c");
        expect(line).not.toMatch(/part b|parts b|20\.4/);
      }, 30_000);

      it(`${tag}: the redo request (checkLessonMath) asks about part c only`, async () => {
        const L = lessonOf(BALL, w.steps, WRONG_ANSWER);
        setCalc(calc);
        const redo = spyRedo(L);
        const r = await checkLessonMath({ ok: true, data: L as never }, "do part c for me", undefined, redo.fn);
        expect(redo.calls).toHaveLength(1);
        expect(redo.calls[0]).toMatch(/part c: 4\.08/);
        expect(redo.calls[0]).not.toMatch(/part b/);
        const said = r.data.steps.map((s) => `${s.say} ${s.write}`).join(" ");
        expect(said).toContain("4.08 for part c");
        expect(said).not.toMatch(/part b|parts b|20\.4/);
      }, 30_000);

      it(`${tag}: milo:part-do is a mismatch on part c only`, async () => {
        const bare = w.steps.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        expect((await checkPartMath(TOPIC, BALL, "c", bare, WRONG_ANSWER)).steps).toBeNull();
        const v = await partVerdict(calc, BALL, "c", w.steps, WRONG_ANSWER);
        expect(v.status).toBe("mismatch");
        expect(flagged(v), show(v)).toEqual(["c"]);
      }, 30_000);
    }
});

// ===================================================================================================
// GUARDS (pass on 67a90bc; must keep passing)
// ===================================================================================================
describe("guard: wrong lists #180 passed as checked stay caught (a spread of the 1,552 found)", () => {
  const CODE: Record<string, { code: string; labels: string[]; units: string[] }> = {
    "acct-adjusting": { code: "return [7200/12*4, (54000-6000)/8*9/12, 9600/6*2, 4750/5*3, 9600/6*2 - 7200/12*4 - (54000-6000)/8*9/12 - 4750/5*3];", labels: ["a", "b", "c", "d", "e"], units: ["$", "$", "$", "$", "$"] },
    "acct-inventory": { code: "return [200*12+300*13+220*14.5, 100*15+400*14.5+220*13, (200*12+300*13+400*14.5+100*15)/1000*280, 720*25-(200*12+300*13+220*14.5), 100*15+400*14.5+220*13-(200*12+300*13+220*14.5)];", labels: ["a", "b", "c", "d", "e"], units: ["$", "$", "$", "$", "$"] },
    "acct-bankrec": { code: BANK_CALC.code, labels: ["a", "b"], units: ["$", "$"] },
    "mark-channel-breakeven": { code: "const p = 2.99*0.65*0.88, c = p - 1.15; return [p, c, Math.ceil(186000/c), 236000/c];", labels: ["a", "b", "c", "d"], units: ["$", "$", "units", "units"] },
    "mark-clv": { code: "const m = 39*0.62; return [m, m*0.94/(1.01-0.94), m*0.94/(1.01-0.94)-95, 1/0.06];", labels: ["a", "b", "c", "d"], units: ["$", "$", "$", "months"] },
    "insc-excel": { code: EXCEL_CALC.code, labels: ["d", "e"], units: ["$", "$"] },
    "insc-bits": { code: "return [parseInt('10110110', 2), parseInt('2F', 16), 4.5*1000*8/60/60, 2**(32-26) - 2];", labels: ["a", "b", "c", "d"], units: ["", "", "minutes", ""] },
    "entr-market-size": { code: "return [310000*420, 62000*0.45*420, 62000*0.45*0.06, 62000*0.45*0.06*420];", labels: ["a", "b", "c", "d"], units: ["$", "$", "", "$"] },
    "entr-unit-economics": { code: "const m = 28 - 11.5; return [m, 64/m, m/0.08, m/0.08/64];", labels: ["a", "b", "c", "d"], units: ["$", "months", "$", "ratio"] },
    "entr-coffee-cart": { code: "return [Math.ceil(3900/3.35), Math.ceil(3900/3.35/26), 58*26*3.35-3900, 70*26*3.35-5700];", labels: ["a", "b", "c", "d"], units: ["", "", "$", "$"] },
  };
  // [problem, the lesson's part (its item is right and last), the wrong part, the answer, road, calculator units?]
  const SAMPLE: [string, string, string, string, "lesson" | "part-do", boolean][] = [
    ["acct-adjusting", "e", "a", "$2,640, $4,500, $3,200, $2,850, -$6,550", "lesson", false],
    ["acct-adjusting", "e", "b", "$2,400; $4,950; $3,200; $2,850; -$6,550", "part-do", true],
    ["acct-adjusting", "e", "c", "$2,400; $4,500; $3,520; $2,850; -$6,550", "lesson", true],
    ["acct-inventory", "e", "a", "$10,439, $10,160, $3,808, $8,510, $670", "part-do", false],
    ["acct-inventory", "e", "b", "$9,490, $11,176, $3,808, $8,510, $670", "lesson", false],
    ["acct-inventory", "e", "c", "$9,490; $10,160; $4,189; $8,510; $670", "part-do", true],
    ["acct-bankrec", "b", "a", "$19,421; $791", "lesson", true],
    ["acct-bankrec", "b", "a", "$15,890, $791", "part-do", false],
    ["acct-bankrec", "b", "a", "$17,656, $791", "lesson", false],
    ["mark-channel-breakeven", "d", "a", "$1.88; $0.5603; 331,977; 421,218", "part-do", true],
    ["mark-channel-breakeven", "d", "b", "$1.71; $0.6200; 331,977; 421,218", "lesson", true],
    ["mark-channel-breakeven", "d", "c", "$1.71, $0.5603, 365,175, 421,218", "part-do", false],
    ["mark-clv", "d", "a", "$26.60, $324.70, $229.70, 16.67", "lesson", false],
    ["mark-clv", "d", "b", "$24.18; $357.17; $229.70; 16.67", "part-do", true],
    ["mark-clv", "d", "c", "$24.18; $324.70; $252.67; 16.67", "lesson", true],
    ["insc-excel", "e", "d", "$407, $800", "part-do", false],
    ["insc-excel", "e", "d", "$333, $800", "lesson", false],
    ["insc-excel", "e", "d", "$371; $800", "part-do", true],
    ["insc-bits", "d", "a", "200; 47; 10; 62", "lesson", true],
    ["insc-bits", "d", "b", "182, 52, 10, 62", "part-do", false],
    ["insc-bits", "d", "c", "182, 47, 11, 62", "lesson", false],
    ["entr-market-size", "d", "a", "$143,220,000; $11,718,000; 1,674; $703,080", "part-do", true],
    ["entr-market-size", "d", "b", "$130,200,000; $12,889,800; 1,674; $703,080", "lesson", true],
    ["entr-market-size", "d", "c", "$130,200,000, $11,718,000, 1,841, $703,080", "part-do", false],
    ["entr-unit-economics", "d", "a", "$18.15, 3.88, $206.25, 3.22", "lesson", false],
    ["entr-unit-economics", "d", "b", "$16.50; 4.27; $206.25; 3.22", "part-do", true],
    ["entr-unit-economics", "d", "c", "$16.50; 3.88; $226.88; 3.22", "lesson", true],
    ["entr-coffee-cart", "d", "a", "1,282, 45, $1,151.80, $397", "part-do", false],
    ["entr-coffee-cart", "d", "b", "1,165, 50, $1,151.80, $397", "lesson", false],
    ["entr-coffee-cart", "d", "c", "1,165; 45; $1,266.98; $397", "part-do", true],
  ];
  for (const [id, part, wrong, answer, road, withUnits] of SAMPLE)
    it(`${id}, lesson on part ${part}, "${answer}" (${road}${withUnits ? ", calculator units" : ""}): caught on part ${wrong} only`, async () => {
      const k = CODE[id];
      const calc: Calc = { code: k.code, labels: k.labels, units: withUnits ? k.units : undefined };
      const given = pageText(P(id));
      const last = answer.split(/[,;] /).pop()!;
      const steps: Step[] = [{ say: `So part ${part} comes out to ${last}.`, write: `= ${last}`, part }];
      const v = road === "lesson" ? await lessonVerdict(calc, given, steps, answer) : await partVerdict(calc, given, part, steps, answer);
      expect(v.status, show(v)).toBe("mismatch");
      expect(flagged(v), show(v)).toEqual([wrong]);
      expect(v.parts?.find((p) => p.label === part)?.ok, `part ${part} (the lesson's, right) must not be blamed`).not.toBe(false);
      if (road === "part-do") {
        setCalc(calc);
        expect((await checkPartMath(TOPIC, given, part, steps.map(({ say, write }) => ({ say, write })), answer)).steps).toBeNull();
      } else expect(heard(mathNote(v, answer, lessonText(TOPIC, steps), steps))).toMatch(new RegExp(`for part ${wrong}\\b`));
    }, 30_000);

  it("the ball, lesson on part c: a right list in printed order is a match; a wrong middle item is caught on part b", async () => {
    const right = await lessonVerdict(BALL_CALC, BALL, BALL_C_STEPS, "2.04 s; 20.4 m; 4.08 s");
    expect(right.status, show(right)).toBe("match");
    const wrong = await lessonVerdict(BALL_CALC, BALL, BALL_C_STEPS, "2.04 s; 25 m; 4.08 s");
    expect(wrong.status, show(wrong)).toBe("mismatch");
    expect(flagged(wrong)).toEqual(["b"]);
  }, 30_000);
});

describe("guard: with answer_part set, the behavior is #180's", () => {
  for (const k of RIGHT)
    it(`${k.name}, "${k.answer}", answer_part "${k.part}": a match on both roads, only part ${k.part} judged`, async () => {
      const calc = { ...k.calc, answerPart: k.part };
      for (const v of [await lessonVerdict(calc, k.given, k.steps, k.answer), await partVerdict(calc, k.given, k.part, k.steps, k.answer)]) {
        expect(v.status, show(v)).toBe("match");
        expect((v.parts ?? []).map((p) => p.label)).toEqual([k.part]);
      }
    }, 30_000);

  it('3-part ball, "rise 2.04 s; fall 2.04 s; total 4.5 s", answer_part "c": part c only, said as 4.08', async () => {
    const steps: Step[] = [{ say: "Part C: it rises for 2.04 seconds, then falls for 2.46 seconds.", write: "t = 2.04 + 2.46 = 4.5 s", part: "c" }];
    const answer = "rise 2.04 s; fall 2.04 s; total 4.5 s";
    const v = await lessonVerdict({ ...BALL_CALC, answerPart: "c" }, BALL, steps, answer);
    expect(v.status).toBe("mismatch");
    expect(flagged(v)).toEqual(["c"]);
    expect(mathNote(v, answer, lessonText(TOPIC, steps), steps)!.say).toMatch(/^Heads up: my calculator check got 4\.08 for part c, which doesn't match\./);
  }, 30_000);
});
