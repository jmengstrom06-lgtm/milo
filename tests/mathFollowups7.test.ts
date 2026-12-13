// #180 follow-ups, round 7 (PR #179): the list gate must never be worse than #180 on a right answer.
//
// BLOCKER 1: a two-part problem, answered with a working value and then the right answer.
//   Round 6's gate (src/main/mathcheck.ts:949-954, `wrongItems() <= 1` in `listOk`) lets the list reading judge the
//   other parts when at most one item is not its own part's value. With n = 2, every "working; answer" pair has
//   exactly one such item, so it is read as a list of both parts and the OTHER part is flagged:
//     - $40 shirt, 25% off, 8% tax, lesson on part b: "$2.40; $32.40" (the tax, then the total) flags part a;
//     - 4.5 GB at 60 Mbps, lesson on part b: "36,000 Mb; 600 s" (megabits, then seconds) flags part a;
//     - the 2-part ball, lesson on part b: "19.6; 20.4 m" and "400; 20.4 m" (2g or v², then the height) flag part a.
//   The same happens with the newline and "- " bullet forms, and with answer_part empty, set to the lesson's part, or
//   set to the other part (a). #180 (origin/main) judges only the lesson's part there: a match.
//
// CONTRACT 1 this file asks for:
//   Under the one-part gate (the lesson covers one part, or answer_part names a part), a wrong item on ANOTHER part
//   whose value appears among the lesson's own numbers (its steps' working) is working, not a list item: the named
//   part decides. A wrong item whose value is NOT in the lesson is a slip, and is caught on its own part
//   ("$33; $32.40", "4,100 MB; 600 s", "2.4 s; 20.4 m", and the "$407, $800" pins in tests/mathFollowups2 and 3).
//
// BLOCKER 2: a right answer newly "unchecked" where #180 says match.
//   checkList (mathcheck.ts:955-956, defined at :913-917) puts a "rounded" verdict on parts #180 never judged.
//   mark-channel-breakeven, lesson on part d, no calculator units, "1.71; 0.56; 331,977; 421,218": part b's 0.56
//   (for 0.5603) comes back "rounded", so the whole right answer is "rounded more than I can check" and the student
//   hears a note. #180 judges part d only: a match, no note.
//
// CONTRACT 2 this file asks for:
//   Under the one-part gate, a "rounded" verdict on a part other than the named one is skipped (that part is not
//   what the answer is for). Every other unchecked reason stays, a rounded NAMED part stays unchecked, and a wrong
//   item is still caught ("130,200,000, 11,718,000, 2,026, 703,080" must not become a match).
//
// Every case runs on both roads the app takes (as in tests/mathFollowups2-6):
//   - the lesson (mathFlow.ts checkLessonMath / checkStreamedMath: checkMath(lessonText, answer, ..., problem_text,
//     { steps }), then mathNote), and
//   - milo:part-do (mathFlow.ts checkPartMath: checkMath(partCheckText(...), answer, ..., problem,
//     partCheckOpts(part, steps))),
// with and without calculator units, and with answer_part empty / the lesson's part / another part.
// Every test in the two "blocker" blocks FAILS on 4e633e1. The "guard" blocks pass there and must keep passing.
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

// small made-up two-part problems (as earlier rounds made up the ball)
const SHIRT = "7. A $40 shirt is 25% off, then 8% sales tax is added.\n(a) What is the sale price?\n(b) What is the total with tax?";
const SHIRT_CALC: Kit = { code: "return [40*0.75, 40*0.75*1.08];", labels: ["a", "b"], units: ["$", "$"] };
const SHIRT_B_STEPS: Step[] = [{ say: "Part B: the tax is 8% of the sale price, added on top.", write: "$30 × 0.08 = $2.40; $30 + $2.40 = $32.40", part: "b" }];

const DATA = "5. A 4.5 GB file downloads over a 60 Mbps link.\n(a) How many megabytes is the file?\n(b) How many seconds does the download take?";
const DATA_CALC: Kit = { code: "return [4.5*1000, 4.5*1000*8/60];", labels: ["a", "b"], units: ["MB", "s"] };
const DATA_B_STEPS: Step[] = [{ say: "Part B: turn megabytes into megabits, then divide by the link speed.", write: "4,500 × 8 = 36,000 Mb; 36,000 / 60 = 600 s", part: "b" }];

const BALL2 = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?";
const BALL2_CALC: Kit = { code: "return [20/9.8, 400/19.6];", labels: ["a", "b"], units: ["s", "m"] };
const BALL2_B_STEPS: Step[] = [{ say: "Part B: the height is the speed squared over twice g.", write: "h = 400 / 19.6 = 20.4 m", part: "b" }];

// the three ways a student (or the lesson) writes two values: on one line, on two lines, as "- " bullets
const FORMS: [string, (xs: string[]) => string][] = [
  ["semicolon", (xs) => xs.join("; ")],
  ["newline", (xs) => xs.join("\n")],
  ["bullets", (xs) => xs.map((s) => `- ${s}`).join("\n")],
];
const forms = (xs: string[]) => FORMS.map(([, j]) => j(xs));
const APS = ["b", "", "a"]; // the lesson's own part, answer_part empty, the other part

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
// BLOCKER 1: a working value from the lesson, then the right answer, is not a list of both parts
// (these FAIL on 4e633e1: one item is "wrong" for part a, which is within `wrongItems() <= 1`, so part a is flagged)
// ===================================================================================================
describe("blocker 1: two parts, lesson on part b, the lesson's own working value then the right answer: only part b is judged", () => {
  const WHY = "the first item is the lesson's own working (it is in the lesson's steps), not part a's answer, so part b decides";
  const CASES: Case[] = [
    ...mk("$40 shirt, lesson on part b", SHIRT, SHIRT_CALC, "b", SHIRT_B_STEPS, forms(["$2.40", "$32.40"]), APS),
    ...mk("4.5 GB download, lesson on part b", DATA, DATA_CALC, "b", DATA_B_STEPS, forms(["36,000 Mb", "600 s"]), APS),
    ...mk("2-part ball, lesson on part b", BALL2, BALL2_CALC, "b", BALL2_B_STEPS, [...forms(["19.6", "20.4 m"]), ...forms(["400", "20.4 m"])], APS),
  ];
  for (const k of CASES) namedPartOnly(k, WHY);
});

// ===================================================================================================
// GUARD 1 (passes on 4e633e1; must keep passing): a real slip on the other part is still caught on that part
// ===================================================================================================
describe("guard 1: two parts, lesson on part b, a wrong part a whose value is NOT in the lesson is caught on part a only", () => {
  const SLIPS: Case[] = [
    ...mk("$40 shirt, lesson on part b", SHIRT, SHIRT_CALC, "b", SHIRT_B_STEPS, forms(["$33", "$32.40"]), APS),
    ...mk("4.5 GB download, lesson on part b", DATA, DATA_CALC, "b", DATA_B_STEPS, forms(["4,100 MB", "600 s"]), APS),
    ...mk("2-part ball, lesson on part b", BALL2, BALL2_CALC, "b", BALL2_B_STEPS, forms(["2.4 s", "20.4 m"]), APS),
  ];
  for (const k of SLIPS)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on, k.ap);
      it(`${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why}): caught on part a only, on both roads`, async () => {
        for (const v of [await lessonVerdict(calc, k.given, k.steps, k.answer), await partVerdict(calc, k.given, k.part, k.steps, k.answer)]) {
          expect(v.status, show(v)).toBe("mismatch");
          expect(flagged(v), show(v)).toEqual(["a"]);
          expect(v.parts?.find((p) => p.label === "b")?.ok, `part b (the lesson's, right) must not be blamed (${show(v)})`).not.toBe(false);
        }
        setCalc(calc);
        const bare = k.steps.map(({ say, write }) => ({ say, write }));
        expect((await checkPartMath(TOPIC, k.given, k.part, bare, k.answer)).steps, "a slip sends part-do back to a full look").toBeNull();
      }, 30_000);
    }

  // the right two-item list stays a match with both parts right
  const RIGHT: Case[] = [
    ...mk("$40 shirt, lesson on part b", SHIRT, SHIRT_CALC, "b", SHIRT_B_STEPS, forms(["$30", "$32.40"]), APS),
    ...mk("4.5 GB download, lesson on part b", DATA, DATA_CALC, "b", DATA_B_STEPS, forms(["4,500 MB", "600 s"]), APS),
    ...mk("2-part ball, lesson on part b", BALL2, BALL2_CALC, "b", BALL2_B_STEPS, forms(["2.04 s", "20.4 m"]), APS),
  ];
  for (const k of RIGHT)
    for (const u of UNITS) {
      const calc = withUnits(k.calc, u.on, k.ap);
      it(`${k.name}, ${q(k.answer)} (${apTag(k.ap)}, ${u.why}): the right answers are a match on both roads, nothing flagged`, async () => {
        for (const v of [await lessonVerdict(calc, k.given, k.steps, k.answer), await partVerdict(calc, k.given, k.part, k.steps, k.answer)]) {
          expect(v.status, show(v)).toBe("match");
          expect(flagged(v), show(v)).toEqual([]);
          expect(v.parts?.find((p) => p.label === "b")?.ok, show(v)).toBe(true);
        }
      }, 30_000);
    }
});

// ===================================================================================================
// BLOCKER 2: a right list whose other part is rounded is a match, as on #180
// (these FAIL on 4e633e1: part b's 0.56 is "rounded", so the answer is "rounded more than I can check")
// ===================================================================================================
const CHAN = pageText(P("mark-channel-breakeven"));
const CHAN_CALC: Kit = { code: "const p = 2.99*0.65*0.88, c = p - 1.15; return [p, c, Math.ceil(186000/c), 236000/c];", labels: ["a", "b", "c", "d"], units: ["$", "$", "units", "units"] };
const CHAN_D_STEPS: Step[] = [{ say: "Part D: work it out.", write: "236,000 / 0.5603 = 421,218 cans", part: "d" }];
const CHAN_APS = ["d", "", "a"];
const CHAN_RIGHT = [
  "1.71; 0.56; 331,977; 421,218",
  "1.71, 0.56, 331,977, 421,218",
  "1.71\n0.56\n331,977\n421,218",
  "- 1.71\n- 0.56\n- 331,977\n- 421,218",
  "1.71; .56; 331,977; 421,218",
  "$1.71; 0.56; 331,977; 421,218",
];

describe("blocker 2: mark-channel-breakeven, lesson on part d, no calculator units: a right list with part b rounded is a match, with no 'rounded' note", () => {
  const WHY = "part d (the lesson's) is right; a 'rounded' verdict on another part is skipped, as #180 never judged it";
  for (const k of mk("mark-channel-breakeven, lesson on part d", CHAN, CHAN_CALC, "d", CHAN_D_STEPS, CHAN_RIGHT, CHAN_APS)) {
    const calc = withUnits(k.calc, false, k.ap);
    const tag = `${k.name}, ${q(k.answer)} (${apTag(k.ap)}, no calculator units)`;

    it(`${tag}: the lesson road is a match, part d right, nothing flagged, no note`, async () => {
      const v = await lessonVerdict(calc, k.given, k.steps, k.answer);
      expect(v.status, `${WHY} (${show(v)})`).toBe("match");
      expect(v.why, `no "rounded more than I can check" (${show(v)})`).toBeUndefined();
      expect(flagged(v), show(v)).toEqual([]);
      expect(v.parts?.find((p) => p.label === "d")?.ok, show(v)).toBe(true);
      expect(mathNote(v, k.answer, lessonText(TOPIC, k.steps), k.steps), show(v)).toBeNull();
    }, 30_000);

    it(`${tag}: the full look and the fast look do no redo and add no note`, async () => {
      const L = lessonOf(k.given, k.steps, k.answer);
      setCalc(calc);
      const full = spyRedo(L);
      const r = await checkLessonMath({ ok: true, data: L as never }, "do part d for me", undefined, full.fn);
      expect(full.calls, WHY).toEqual([]);
      expect(r.data.steps, "no 'rounded, not double-checked' step is added").toHaveLength(k.steps.length);
      expect(r.data.steps.map((s) => `${s.say} ${s.write}`).join(" ")).not.toMatch(/doesn't match|Heads up|couldn't double-check|rounded/i);
      setCalc(calc);
      const fast = spyRedo(L);
      const c = await checkStreamedMath(L as never, "do part d for me", undefined, fast.fn);
      expect(fast.calls, WHY).toEqual([]);
      expect(c.extra, WHY).toEqual([]);
    }, 30_000);

    it(`${tag}: milo:part-do is a match and keeps the steps`, async () => {
      const bare = k.steps.map(({ say, write }) => ({ say, write }));
      setCalc(calc);
      const r = await checkPartMath(TOPIC, k.given, k.part, bare, k.answer);
      expect(r.status, WHY).toBe("match");
      expect(r.steps).toEqual(bare);
      const v = await partVerdict(calc, k.given, k.part, k.steps, k.answer);
      expect(v.status, `${WHY} (${show(v)})`).toBe("match");
      expect(v.why, show(v)).toBeUndefined();
      expect(flagged(v), show(v)).toEqual([]);
      expect(v.parts?.find((p) => p.label === "d")?.ok, show(v)).toBe(true);
    }, 30_000);
  }
});

// ===================================================================================================
// GUARD 2 (passes on 4e633e1; must keep passing)
// ===================================================================================================
describe("guard 2: skipping another part's 'rounded' verdict lets nothing wrong through", () => {
  const both = async (calc: Calc, given: string, part: string, steps: Step[], answer: string) => [await lessonVerdict(calc, given, steps, answer), await partVerdict(calc, given, part, steps, answer)];

  // with calculator units the same right lists are already a match
  for (const k of mk("mark-channel-breakeven, lesson on part d", CHAN, CHAN_CALC, "d", CHAN_D_STEPS, CHAN_RIGHT, CHAN_APS))
    it(`${k.name}, ${q(k.answer)} (${apTag(k.ap)}, calculator units given): a match on both roads, no note`, async () => {
      for (const v of await both(withUnits(k.calc, true, k.ap), k.given, k.part, k.steps, k.answer)) {
        expect(v.status, show(v)).toBe("match");
        expect(flagged(v), show(v)).toEqual([]);
        expect(v.parts?.find((p) => p.label === "d")?.ok, show(v)).toBe(true);
      }
    }, 30_000);

  // one slip on another part (its value is not in the lesson) is caught on its own part, rounded neighbor or not
  for (const answer of ["1.71; 0.66; 331,977; 421,218", "1.71\n0.66\n331,977\n421,218", "- 1.71\n- 0.66\n- 331,977\n- 421,218", "1.88; 0.56; 331,977; 421,218", "1.71; 0.56; 365,175; 421,218"])
    for (const ap of CHAN_APS)
      for (const u of UNITS)
        it(`mark-channel-breakeven, lesson on part d, ${q(answer)} (${apTag(ap)}, ${u.why}): the slip is not a match, and part d is not blamed`, async () => {
          const wrong = /0\.66/.test(answer) ? "b" : /1\.88/.test(answer) ? "a" : "c";
          for (const v of await both(withUnits(CHAN_CALC, u.on, ap), CHAN, "d", CHAN_D_STEPS, answer)) {
            expect(v.status, show(v)).toBe("mismatch");
            expect(flagged(v), show(v)).toEqual([wrong]);
          }
        }, 30_000);

  // the NAMED part rounded stays "rounded more than I can check": only other parts' rounded verdicts are skipped
  for (const ap of CHAN_APS)
    for (const u of UNITS)
      it(`mark-channel-breakeven, lesson on part d rounded to "420,000 cans" (${apTag(ap)}, ${u.why}): part d itself rounded is never a match`, async () => {
        const steps: Step[] = [{ say: "Part D: work it out.", write: "236,000 / 0.5603 = about 420,000 cans", part: "d" }];
        for (const answer of ["420,000 cans", "$1.71; $0.5603; 331,977; 420,000"])
          for (const v of await both(withUnits(CHAN_CALC, u.on, ap), CHAN, "d", steps, answer)) {
            expect(v.status, `${q(answer)}: ${show(v)}`).toBe("unchecked");
            expect(v.why, show(v)).toBe("rounded more than I can check");
          }
      }, 30_000);
});

// entr-market-size, lesson on part d, part c wrong (2,026 for 1,674): pinned exactly as 4e633e1 answers it
const MKT = pageText(P("entr-market-size"));
const MKT_CALC: Kit = { code: "return [310000*420, 62000*0.45*420, 62000*0.45*0.06, 62000*0.45*0.06*420];", labels: ["a", "b", "c", "d"], units: ["$", "$", "", "$"] };
const MKT_D_STEPS: Step[] = [{ say: "Part D: work it out.", write: "1,674 × 420 = $703,080", part: "d" }];
const MKT_SLIP = "130,200,000, 11,718,000, 2,026, 703,080";
// 4e633e1: part c's 2,026 is not read as a result (ok: null, "not all stated"), so the answer is unchecked with
// "no calculator value for part c". That is not a "rounded" verdict: contract 2 leaves it as it is.
const MKT_WHY = "no calculator value for part c";
const MKT_PIN = { lesson: ["unchecked", MKT_WHY, []], part: ["unchecked", MKT_WHY, []] };

describe('guard 2: entr-market-size, lesson on part d, "130,200,000, 11,718,000, 2,026, 703,080" (part c wrong) never becomes a match', () => {
  for (const ap of ["d", "", "a"])
    for (const u of UNITS)
      it(`${q(MKT_SLIP)} (${apTag(ap)}, ${u.why}): not a match on either road, and the same verdict as on 4e633e1`, async () => {
        const calc = withUnits(MKT_CALC, u.on, ap);
        const lesson = await lessonVerdict(calc, MKT, MKT_D_STEPS, MKT_SLIP);
        const part = await partVerdict(calc, MKT, "d", MKT_D_STEPS, MKT_SLIP);
        for (const v of [lesson, part]) {
          expect(v.status, show(v)).not.toBe("match");
          expect(v.parts?.find((p) => p.label === "c")?.ok, `part c (2,026 for 1,674) is never called right (${show(v)})`).toBeNull();
          expect(v.parts?.find((p) => p.label === "d")?.ok, `part d (the lesson's, right) is not blamed (${show(v)})`).not.toBe(false);
        }
        expect({ lesson: [lesson.status, lesson.why, flagged(lesson)], part: [part.status, part.why, flagged(part)] }).toEqual(MKT_PIN);
        setCalc(calc);
        const bare = MKT_D_STEPS.map(({ say, write }) => ({ say, write }));
        expect((await checkPartMath(TOPIC, MKT, "d", bare, MKT_SLIP)).status).not.toBe("match");
      }, 30_000);
});
