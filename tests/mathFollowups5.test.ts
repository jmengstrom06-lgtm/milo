// #180 follow-ups, round 5 (PR #179, review blocker 5 and the should-fix that goes with it).
//
// BLOCKER: a markdown "- " bullet is read as a minus sign. scan() in src/main/mathcheck.ts (the `br` rule,
// mathcheck.ts:342-348) treats a "-" with only a line break before it as a sign, so it can read "$2,850\n-$6,550".
// But a "-" at the start of the text (k < 0) or after a line break is ALSO how a markdown bullet starts: "- $7,200\n-
// $2,400" is read as -7,200 and -2,400. A right answer written as a bullet list is then flagged: the lesson's own part
// is "stated -2,400" (acct-adjusting, lesson on part a), or every item of a right list is wrong (acct-bankrec,
// "- $17,655\n- $791"). #180 (origin/main) gives a match on these.
//
// SHOULD-FIX: with the calculator's answer_part set, judge() skips the list reading (`lined && told === null`,
// mathcheck.ts:936) and judges only the named part (mathcheck.ts:945-948). So a full bare list with a wrong item on
// another part passes: acct-adjusting with answer_part=e and "$2,400; $4,500; $3,200; $2,999; -$6,550" (part d is
// $2,850) is a match, and so is the same list one item per line.
//
// CONTRACT this file asks for (stated by the review):
//   - A "-" followed by a space, at the start of a line or of the text, is a bullet (not a sign) when the text has 2
//     or more such lines. A "-" with no space after it is a sign ("-$6,550", "\n-$6,550"). One lone "- " line is a
//     sign too.
//   - The list reading also runs when answer_part is set, if every item is bare AND no item restates a printed
//     number AND no two items repeat a value (the round-4 gate). A wrong item is then caught on its own part.
//     Otherwise only the named part is judged, as today.
//
// Every case runs on both roads the app takes (as in tests/mathFollowups2.test.ts, 3 and 4):
//   - the lesson (mathFlow.ts checkLessonMath / checkStreamedMath: checkMath(lessonText, answer, ..., problem_text,
//     { steps }), then mathNote), and
//   - milo:part-do (mathFlow.ts checkPartMath: checkMath(partCheckText(...), answer, ..., problem,
//     partCheckOpts(part, steps))),
// with and without calculator units.
//
// GUARDS that must keep passing (they pass on 8acae84):
//   - "$2,400\n$4,500\n$3,200\n$2,850\n-$6,550" is a match with part e stated -6,550 (round 4's newline test, and
//     tests/mathFollowups4.test.ts must still pass whole).
//   - One lone "- $6,550" line (after other lines or alone) is still a negative number.
//   - With answer_part set, round 4's given-plus-result and repeated-value one-part answers still match, judged on
//     the named part only.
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

// ---------------------------------------------------------------- helpers (same harness as mathFollowups2/3/4)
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

// ---------------------------------------------------------------- the problems
type Kit = { code: string; labels: string[]; units: string[] };
const withUnits = (c: Kit, on: boolean, answerPart = ""): Calc => ({ code: c.code, labels: c.labels, units: on ? c.units : undefined, answerPart: answerPart || undefined });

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

const ADJ_A_STEPS: Step[] = [{ say: "Insurance: four of the policy's twelve months are used by December 31.", write: "7,200/12 × 4 = $2,400", part: "a" }];
const ADJ_E_STEPS: Step[] = [{ say: "Earned revenue raises income; insurance, depreciation and wages lower it.", write: "3,200 − 2,400 − 4,500 − 2,850 = −$6,550", part: "e" }];
const E_STEPS: Step[] = [{ say: "At exactly $10,000 the 8% tier applies, because at least includes $10,000.", write: "10,000 × 0.08 = $800", part: "e" }];
const D_STEPS: Step[] = [{ say: "A $7,400 sale is at least $5,000 but under $10,000, so it gets 5%.", write: "7,400 × 0.05 = $370", part: "d" }];
const BANK_A_STEPS: Step[] = [{ say: "Start from the bank's $18,420, add $2,350 in transit and take off $3,115 outstanding.", write: "18,420 + 2,350 − 3,115 = $17,655", part: "a" }];
const BANK_B_STEPS: Step[] = [{ say: "The adjusted balance is $17,655 and the books show $16,864.", write: "17,655 − 16,864 = $791", part: "b" }];
const BALL_A_STEPS: Step[] = [{ say: "Part A: gravity takes 9.8 m/s off its speed every second, so it stops when the 20 m/s is gone.", write: "t = 20 / 9.8 = 2.04 s", part: "a" }];
const BALL_B_STEPS: Step[] = [{ say: "Part B: it rises for 2.04 seconds at an average speed of 10 m/s.", write: "h = 10 × 2.04 = 20.4 m", part: "b" }];
const BALL_C_STEPS: Step[] = [{ say: "Part C: it rises for 2.04 seconds, then falls for 2.04 seconds.", write: "t = 2 × 2.04 = 4.08 s", part: "c" }];
const BITS_C_STEPS: Step[] = [{ say: "Part C: change gigabytes to megabits, divide by the speed, then by 60 for minutes.", write: "4.5 × 1,000 × 8 / 60 / 60 = 10 minutes", part: "c" }];

// `full`: the answer lists every part, so every part is judged (and right); otherwise only "no other part flagged".
type Case = { name: string; given: string; calc: Kit; part: string; steps: Step[]; answer: string; ap: string; others: string[]; full: boolean };
const others = (c: Kit, part: string) => c.labels.filter((x) => x !== part);
const mk = (name: string, given: string, calc: Kit, part: string, steps: Step[], answers: string[], aps: string[], full: boolean): Case[] =>
  answers.flatMap((answer) => aps.map((ap) => ({ name, given, calc, part, steps, answer, ap, others: others(calc, part), full })));
const bullets = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");
const q = (s: string) => JSON.stringify(s);

// the three-road check of a RIGHT answer (as in mathFollowups4)
type Road = "lesson" | "look" | "part";
function rightRoads(k: Case, describeWhy: string, roads: Road[] = ["lesson", "look", "part"]) {
  for (const u of UNITS) {
    const calc = withUnits(k.calc, u.on, k.ap);
    const tag = `${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why})`;

    if (roads.includes("lesson")) it(`${tag}: the lesson road is a match, no part flagged, no note`, async () => {
      const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
      expect(v.status, `${describeWhy} (${show(v)})`).toBe("match");
      expect(flagged(v), `${describeWhy} (${show(v)})`).toEqual([]);
      for (const o of k.others) expect(v.parts?.find((p) => p.label === o)?.ok, `part ${o} must not be flagged (${show(v)})`).not.toBe(false);
      expect(v.parts?.find((p) => p.label === k.part)?.ok, show(v)).toBe(true);
      if (k.full) expect(judged(v), `every part of a right list is judged right (${show(v)})`).toEqual(k.calc.labels.map((x) => [x, true]));
      expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps)).toBeNull();
    }, 30_000);

    if (roads.includes("look")) it(`${tag}: the full look and the fast look do no redo and add no Heads up`, async () => {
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

    if (roads.includes("part")) it(`${tag}: milo:part-do is a match and keeps the steps; no part flagged`, async () => {
      const bare = k.steps.map(({ say, write }) => ({ say, write }));
      setCalc(calc);
      const r = await checkPartMath(TOPIC, k.given, k.part, bare, k.answer);
      expect(r.status, describeWhy).toBe("match");
      expect(r.steps, "a mismatch sends part-do back to a full look; a match keeps the part's steps").toEqual(bare);
      const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
      expect(flagged(v), `${describeWhy} (${show(v)})`).toEqual([]);
      for (const o of k.others) expect(v.parts?.find((p) => p.label === o)?.ok, show(v)).not.toBe(false);
      if (k.full) expect(judged(v), `every part of a right list is judged right (${show(v)})`).toEqual(k.calc.labels.map((x) => [x, true]));
    }, 30_000);
  }
}

// the three-road check of a WRONG answer: flagged on `bad` only
function wrongRoads(k: Case, bad: string, describeWhy: string) {
  for (const u of UNITS) {
    const calc = withUnits(k.calc, u.on, k.ap);
    const tag = `${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why})`;
    const notBad = k.calc.labels.filter((x) => x !== bad);
    const other = new RegExp(`\\bparts? (?:${notBad.join("|")})\\b`);

    it(`${tag}: the lesson road names part ${bad} only`, async () => {
      const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
      expect(v.status, `${describeWhy} (${show(v)})`).toBe("mismatch");
      expect(flagged(v), `${describeWhy} (${show(v)})`).toEqual([bad]);
      const line = heard(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps));
      expect(line).toMatch(new RegExp(`for part ${bad}\\b`));
      expect(line).not.toMatch(other);
    }, 30_000);

    it(`${tag}: the redo request (checkLessonMath) asks about part ${bad} only`, async () => {
      const L = lessonOf(k.given, k.steps, k.answer);
      setCalc(calc);
      const redo = spyRedo(L);
      await checkLessonMath({ ok: true, data: L as never }, `do part ${k.part} for me`, undefined, redo.fn);
      expect(redo.calls, describeWhy).toHaveLength(1);
      // the request starts with the student's own words ("do part e for me"), so only the calculator's added
      // "(A calculator check ... computed <hint>, which doesn't match ...)" is checked: it names the wrong part only
      const hint = /\(A calculator check of this problem computed ([\s\S]*?), which doesn't match/.exec(redo.calls[0])?.[1] ?? "";
      expect(hint, `no calculator check in the redo request: ${redo.calls[0]}`).not.toBe("");
      expect(hint, describeWhy).toMatch(new RegExp(`\\bpart ${bad}: `));
      expect(hint, describeWhy).not.toMatch(other);
    }, 30_000);

    it(`${tag}: milo:part-do is a mismatch on part ${bad} only`, async () => {
      const bare = k.steps.map(({ say, write }) => ({ say, write }));
      setCalc(calc);
      expect((await checkPartMath(TOPIC, k.given, k.part, bare, k.answer)).steps, describeWhy).toBeNull();
      const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
      expect(v.status, `${describeWhy} (${show(v)})`).toBe("mismatch");
      expect(flagged(v), `${describeWhy} (${show(v)})`).toEqual([bad]);
    }, 30_000);
  }
}

// ===================================================================================================
// BLOCKER: markdown "- " bullets are bullets, not minus signs
// (these FAIL on 8acae84: each "- " item is read as a negative number)
// ===================================================================================================
describe('blocker: a markdown "- " bullet list is read as positive values', () => {
  const WHY = 'a "- " bullet is not a minus sign';
  const RIGHT: Case[] = [
    // the review's cases
    ...mk("acct-adjusting, lesson on part a", ADJ, ADJ_CALC, "a", ADJ_A_STEPS, ["- $7,200\n- $2,400"], ["", "a"], false),
    ...mk("acct-bankrec, lesson on part b", BANK, BANK_CALC, "b", BANK_B_STEPS, ["- $17,655\n- $791"], ["b", ""], false),
    // right bullet lists, every item on its own "- " line, in unit and bare forms
    ...mk("acct-bankrec, lesson on part a", BANK, BANK_CALC, "a", BANK_A_STEPS, [bullets(["$17,655", "$791"]), bullets(["17,655", "791"])], [""], true),
    ...mk("acct-bankrec, lesson on part b", BANK, BANK_CALC, "b", BANK_B_STEPS, [bullets(["17,655", "791"])], [""], true),
    ...mk("3-part ball, lesson on part c", BALL, BALL_CALC, "c", BALL_C_STEPS, [bullets(["2.04 s", "20.4 m", "4.08 s"]), bullets(["2.04", "20.4", "4.08"])], [""], true),
    ...mk("insc-bits, lesson on part c", BITS, BITS_CALC, "c", BITS_C_STEPS, [bullets(["182", "47", "10 minutes", "62"]), bullets(["182", "47", "10", "62"])], [""], true),
    ...mk("insc-excel, lesson on part e", EXCEL, EXCEL_CALC, "e", E_STEPS, [bullets(["$370", "$800"]), bullets(["370", "800"])], [""], true),
    ...mk("acct-adjusting, lesson on part a", ADJ, ADJ_CALC, "a", ADJ_A_STEPS, [bullets(["$2,400", "$4,500", "$3,200", "$2,850", "-$6,550"]), bullets(["2,400", "4,500", "3,200", "2,850", "-6,550"])], [""], true),
  ];
  for (const k of RIGHT) rightRoads(k, WHY);

  // with answer_part empty, a bullet list's part a must not be flagged (it is $17,655, not -$17,655)
  for (const u of UNITS)
    it(`acct-bankrec, lesson on part b, "- $17,655\\n- $791" (answer_part empty, ${u.why}): part a is not flagged and is stated +17,655`, async () => {
      const calc = withUnits(BANK_CALC, u.on);
      for (const v of [await lessonVerdict(calc, BANK, BANK_B_STEPS, "- $17,655\n- $791"), await partVerdict(calc, BANK, "b", BANK_B_STEPS, "- $17,655\n- $791")]) {
        const a = v.parts?.find((p) => p.label === "a");
        expect(a?.ok, `${WHY} (${show(v)})`).not.toBe(false);
        if (a && a.stated !== null) expect(a.stated, show(v)).toBe(17655);
        const b = v.parts?.find((p) => p.label === "b");
        expect(b?.stated, show(v)).toBe(791);
      }
    }, 30_000);

  // the "- -$6,550" item: a bullet, then a sign
  for (const u of UNITS)
    it(`acct-adjusting, lesson on part a, a bullet list ending "- -$6,550" (${u.why}): part e is stated -6,550, part a +2,400`, async () => {
      const ans = bullets(["$2,400", "$4,500", "$3,200", "$2,850", "-$6,550"]);
      const v = await lessonVerdict(withUnits(ADJ_CALC, u.on), ADJ, ADJ_A_STEPS, ans);
      expect(v.parts?.find((p) => p.label === "e")?.stated, show(v)).toBe(-6550);
      expect(v.parts?.find((p) => p.label === "a")?.stated, `${WHY} (${show(v)})`).toBe(2400);
    }, 30_000);

  // a wrong bullet list is caught on its own wrong part only (never on every part)
  const WRONG: [Case, string][] = [
    [mk("acct-bankrec, lesson on part b", BANK, BANK_CALC, "b", BANK_B_STEPS, [bullets(["$17,655", "$891"])], [""], true)[0], "b"],
    [mk("3-part ball, lesson on part c", BALL, BALL_CALC, "c", BALL_C_STEPS, [bullets(["2.04 s", "25 m", "4.08 s"])], [""], true)[0], "b"],
    [mk("insc-bits, lesson on part c", BITS, BITS_CALC, "c", BITS_C_STEPS, [bullets(["182", "45", "10 minutes", "62"])], [""], true)[0], "b"],
  ];
  for (const [k, bad] of WRONG) wrongRoads(k, bad, WHY);
});

// ===================================================================================================
// GUARDS (pass on 8acae84; must keep passing): a "-" with no space is a sign, and so is one lone "- " line
// ===================================================================================================
describe("guard: a minus sign at the start of a line is still negative", () => {
  const NEWLINE = "$2,400\n$4,500\n$3,200\n$2,850\n-$6,550";
  const ONE_DASH_LINE = "$2,400\n$4,500\n$3,200\n$2,850\n- $6,550";
  for (const answer of [NEWLINE, ONE_DASH_LINE])
    for (const u of UNITS) {
      const calc = withUnits(ADJ_CALC, u.on);
      it(`acct-adjusting, lesson on part a, ${q(answer)} (${u.why}): a match on both roads with part e stated -6,550`, async () => {
        for (const v of [await lessonVerdict(calc, ADJ, ADJ_A_STEPS, answer), await partVerdict(calc, ADJ, "a", ADJ_A_STEPS, answer)]) {
          expect(v.status, show(v)).toBe("match");
          expect(judged(v), show(v)).toEqual(ADJ_CALC.labels.map((x) => [x, true]));
          expect(v.parts?.find((p) => p.label === "e")?.stated, show(v)).toBe(-6550);
        }
        const bare = ADJ_A_STEPS.map(({ say, write }) => ({ say, write }));
        setCalc(calc);
        expect((await checkPartMath(TOPIC, ADJ, "a", bare, answer)).steps).toEqual(bare);
      }, 30_000);
    }

  for (const answer of ["- $6,550", "-$6,550"])
    for (const u of UNITS) {
      const calc = withUnits(ADJ_CALC, u.on);
      it(`acct-adjusting, lesson on part e, the lone answer ${q(answer)} (${u.why}): negative, a match on part e, both roads`, async () => {
        for (const v of [await lessonVerdict(calc, ADJ, ADJ_E_STEPS, answer), await partVerdict(calc, ADJ, "e", ADJ_E_STEPS, answer)]) {
          expect(v.status, show(v)).toBe("match");
          expect(flagged(v), show(v)).toEqual([]);
          expect(v.parts?.find((p) => p.label === "e")?.stated, show(v)).toBe(-6550);
        }
      }, 30_000);
    }
});

const RIGHT_SEMI = "$2,400; $4,500; $3,200; $2,850; -$6,550";
const RIGHT_LINES = "$2,400\n$4,500\n$3,200\n$2,850\n-$6,550";
const adjE = (answer: string): Case => ({ name: "acct-adjusting, lesson on part e", given: ADJ, calc: ADJ_CALC, part: "e", steps: ADJ_E_STEPS, answer, ap: "e", others: others(ADJ_CALC, "e"), full: false });

// ===================================================================================================
// SHOULD-FIX: with answer_part set, a full bare list still gets the list reading
// (these FAIL on 8acae84: only the named part is judged, so a wrong part d passes)
// ===================================================================================================
describe("should-fix: with answer_part set, a full bare list is judged part by part", () => {
  const WHY = "with answer_part set, a full bare list (nothing restated, nothing repeated) is still judged item by item";
  const WRONG_SEMI = "$2,400; $4,500; $3,200; $2,999; -$6,550";
  const WRONG_LINES = "$2,400\n$4,500\n$3,200\n$2,999\n-$6,550";
  for (const answer of [WRONG_SEMI, WRONG_LINES]) wrongRoads(adjE(answer), "d", WHY);

  // the right list: every part judged (and right), not only part e
  for (const answer of [RIGHT_SEMI, RIGHT_LINES]) rightRoads({ ...adjE(answer), full: true }, WHY, ["lesson", "part"]);
});

// ===================================================================================================
// GUARDS (pass on 8acae84; must keep passing): with answer_part set, a right full list is not re-done, and round 4's
// one-part answers (a restated given, a repeated value) are judged on the named part only, and match
// ===================================================================================================
describe("guard: with answer_part set, a right full list is a match with no redo, and a one-part answer is judged on its part only", () => {
  // a right full list with answer_part=e: no redo, no Heads up (passes today: only part e is judged, and it is right)
  for (const answer of [RIGHT_SEMI, RIGHT_LINES]) rightRoads(adjE(answer), "a right list must not be re-done", ["look"]);

  const ONE: Case[] = [
    ...mk("insc-excel part e", EXCEL, EXCEL_CALC, "e", E_STEPS, ["$10,000; $800", "$10,000, $800"], ["e"], false),
    ...mk("insc-excel part d", EXCEL, EXCEL_CALC, "d", D_STEPS, ["$7,400; $370", "$7,400, $370"], ["d"], false),
    ...mk("acct-bankrec part a", BANK, BANK_CALC, "a", BANK_A_STEPS, ["$18,420; $17,655"], ["a"], false),
    ...mk("acct-bankrec part b", BANK, BANK_CALC, "b", BANK_B_STEPS, ["$16,864; $791"], ["b"], false),
    ...mk("3-part ball, lesson on part b", BALL, BALL_CALC, "b", BALL_B_STEPS, ["20 m/s, 2.04 s, 20.4 m"], ["b"], false),
    ...mk("3-part ball, lesson on part a", BALL, BALL_CALC, "a", BALL_A_STEPS, ["20 m/s; 9.8; 2.04 s"], ["a"], false),
    ...mk("insc-bits part c", BITS, BITS_CALC, "c", BITS_C_STEPS, ["4.5 GB, 36,000 Mb, 60 Mbps, 10 minutes"], ["c"], false),
    ...mk("3-part ball, lesson on part c", BALL, BALL_CALC, "c", BALL_C_STEPS, ["2.04 s; 2.04 s; 4.08 s", "2.04 s, 2.04 s, 4.08 s"], ["c"], false),
  ];
  for (const k of ONE) {
    rightRoads(k, "a one-part answer stays one part");
    for (const u of UNITS)
      it(`${k.name}, ${q(k.answer)} (answer_part=${k.ap}, ${u.why}): only part ${k.part} is judged, on both roads`, async () => {
        const calc = withUnits(k.calc, u.on, k.ap);
        for (const v of [await lessonVerdict(calc, k.given, k.steps, k.answer), await partVerdict(calc, k.given, k.part, k.steps, k.answer)])
          expect(judged(v), show(v)).toEqual([[k.part, true]]);
      }, 30_000);
  }
});
