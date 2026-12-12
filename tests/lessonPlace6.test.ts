// W2 round 6 (PR #181, review of db3cc83). Behavior tests, run through the real code (no AI, no clock, no screen).
// Each group says what was wrong and the contract the fix must keep.
//
//   B1  hideAnswer on a PROSE answer ("$2,850, which is 3 days at $950", "$2,850 for 3 days", "$2,850 accrued for
//       Dec. 29, 30 and 31"): the final value is the answer's own figure, $2,850. Every step that states $2,850 (in any
//       form) is hidden, and the working ("3 days × $950", "December 29, 30 and 31") stays. Today finalOf, with no
//       cut, takes the LAST number outside parentheses (950, 3 or 31), so the working is hidden and $2,850 is shown.
//   B2  A word, letter or short-word answer after a thinking lead ("hold on, twelve", "let me think, price", "hold
//       on, b") is the answer: it reaches the grader on every route. Pure filler ("hold on", "let me think") is still
//       thinking. Today neverAnswer only lets a DIGIT through after the lead.
//   S1  Two skips ahead in a row during the fast look never lose its check question and answer. CONTRACT CHOSEN: a
//       pure helper pair, as round 5 did for yourTurn (exported from lessonDecider or lessonParts):
//         NO_SKIPS: SkipChain
//         skipChain(prev, from, to): SkipChain      a skip ahead ended run `from` and started run `to`
//         onlySkips(chain, id, now): boolean        true when id !== now and every run change from id to now was a
//                                                   skip ahead (the fast look's merge may still fill that lesson in)
//       App.tsx's skipAhead records through skipChain and its skippedOnly reads through onlySkips. (The App wiring
//       itself can only be pinned by its source shape: refs, runId and the live merge are not reachable here.)
//   S2  A letter or word answer is hidden however it is stated ("The correct choice is B.", "B is right.", "(B) is the
//       one.", "B. SAM", "That's SAM, the serviceable part.", "The right one is SAM."), and a percent answer in its
//       decimal form ("40%" as "0.40", "0.4"). A "Part B" heading, the article "a" and the word "I" stay.
//   S3  A cut inside parentheses ("12,000 units (= $600,000 in sales)"): both stated values are hidden (12,000 units
//       and $600,000), and the working stays.
//   S4  "that's a lot" / "so much" is graded when the lesson's answer IS "a lot" / "so much": the key check covers
//       the whole reaction phrase, not only single adjectives.
//   N1  "hold on please" while he waits on the answer is thinking talk, the same whether or not the student talked
//       over him ("please" is trimmed the same way everywhere). Today the Mac's command check trims it (thinking,
//       nothing) but the decider does not (isStop trims it, isThinkingTalk does not: a stop).
//   N2  "just tell me" while he waits on the answer is never graded. CONTRACT CHOSEN: it is a request, decided the
//       same as "just tell me the answer" (the do-it path, which asks for his name when the line was not sure).
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem, except
// S3, whose answer form ("12,000 units (= $600,000 in sales)") has no spring problem: a small break-even fixture.
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";

// ---- the AI, stubbed (hideAnswer lives in brain.ts, which imports the gateway) -----------------------------------
vi.mock("../src/main/gateway", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return { ...real, anthropic: async () => new Response("{}", { status: 500 }), limitText: async () => null };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { parse } from "../src/renderer/commands";
import * as LD from "../src/main/lessonDecider";
import { decideLesson, decideOnMac, isThinkingTalk, reactionTalk, spokenAnswer, type LessonState, type RouteSeen } from "../src/main/lessonDecider";
import * as LP from "../src/main/lessonParts";
import { planLesson, type PBox, type PStep } from "../src/main/lessonParts";
import { localCommand } from "../src/main/wakeGate";
import { lessonLine } from "../src/main/lessonLine";
import * as brain from "../src/main/brain";

// ---- fixtures (as in lessonPlace5) ---------------------------------------------------------------------------
const WHOLE: PBox = { x: 0, y: 80, width: 640, height: 600 };
const PART_BOX = (i: number): PBox => ({ x: 10, y: 100 + i * 60, width: 600, height: 50 });
const prob = (id: string): SpringProblem => {
  const p = springProblems.find((q) => q.id === id);
  if (!p) throw new Error(`no spring problem ${id}`);
  if (p.held) throw new Error(`${id} is held: release gate only, never used for tests like these`);
  return p;
};
const pageText = (p: SpringProblem) =>
  `${p.number}. ${p.title}. ${p.text}${p.table ? "\n" + p.table.map((r) => r.join(" ")).join("\n") : ""}\n${p.parts.map((x) => `${x.label}. ${x.ask}`).join("\n")}`;
const ansOf = (x: SpringProblem["parts"][number]) => ("answer" in x ? String(x.answer) : "");
const rawParts = (p: SpringProblem) => p.parts.map((x, i) => ({ label: x.label, starts: x.ask.split(" ").slice(0, 4).join(" "), answer: ansOf(x), box: PART_BOX(i) }));
const linesFor = (p: SpringProblem): PStep[] =>
  p.parts.flatMap((x) => [0, 1].map((k) => ({ part: x.label, say: `Part ${x.label}, ${k ? "then the method" : "first the setup"}.`, write: `${x.label}${k ? "ii" : "i"}` })));
const planOf = (p: SpringProblem) => planLesson({ steps: linesFor(p), problem_text: pageText(p), target_label: String(p.number) }, WHOLE, rawParts(p));

const ACCT = prob("acct-adjusting"); // #14 (d: wages accrued = 2,850)
const MARK = prob("mark-clv"); // #11
const ENTR = prob("entr-market-size"); // #3
const UNIT = prob("entr-unit-economics"); // #7

const stateOf = (p: SpringProblem, awaitingAnswer: boolean, answerKey = ""): LessonState =>
  ({
    plan: planOf(p),
    cur: p.parts.length - 1,
    waiting: false,
    canResume: false,
    problemText: pageText(p),
    awaitingAnswer,
    ...(awaitingAnswer && answerKey ? { answerKey } : {}),
  }) as LessonState;
const awaitCtx = (p: SpringProblem, answerKey: string) => ({ inLesson: true, awaitingAnswer: true, pendingAsk: false, answerKey, problemText: pageText(p) });

const T = { trusted: true };
const NO_NAME = { trusted: false };
const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };
const CHAT: RouteSeen = { kind: "chat" };
const DOWN: RouteSeen = null;
const ROUTES: [string, RouteSeen][] = [["router: lesson/question", Q], ["router: chat", CHAT], ["router down", DOWN]];
const appSrc = () => fs.readFileSync("src/renderer/App.tsx", "utf8");
const slice = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  if (a < 0) return "";
  const b = src.indexOf(to, a + from.length);
  return src.slice(a, b < 0 ? undefined : b);
};
/** (a test title may not hold "$": vitest reads it as a variable) */
const label = (t: string) => t.replace(/\$/g, "USD ");

type Step = { say: string; write: string };

// =================================================================================================================
// B1. hideAnswer on a prose answer: the stated figure is the final value; the working stays
// =================================================================================================================
const WAGES: Step[] = [
  { say: "A five-day week pays 4,750, so one day is 950.", write: "$4,750 ÷ 5 = $950 a day" },
  { say: "December 29, 30 and 31 are Monday to Wednesday, so 3 days.", write: "Mon, Tue, Wed = 3 days" },
  { say: "Now multiply the days by the daily wage.", write: "3 days × $950" },
];
/** The final value, stated in several forms (each one alone is a step that gives the answer away). */
const WAGES_LEAKS: Step[] = [
  { say: "", write: "$2,850" },
  { say: "So we accrue 2,850.", write: "" },
  { say: "That's 2,850 dollars of wages.", write: "" },
  { say: "", write: "Wages Payable 2,850" },
  { say: "So that's two thousand eight hundred fifty dollars.", write: "" },
];
const PROSE = [
  "$2,850, which is 3 days at $950",
  "$2,850 — 3 days × $950",
  "$2,850; 3 days x $950",
  "2,850 dollars, 3 days times 950",
  "$2,850 for 3 days",
  "$2,850 in accrued wages for the 3 unpaid days",
  "$2,850 accrued for Dec. 29, 30 and 31",
  "$2,850 in wages for Dec 29-31",
];
describe("B1 hideAnswer on a prose answer: every step stating $2,850 is hidden; '3 days × $950' and the dates stay", () => {
  it("the fixtures are what they say: no working step shows 2,850, and 2,850 is not printed in the problem", () => {
    expect(Number(ansOf(ACCT.parts[3]))).toBe(2850);
    const nums = (s: string) => (s.replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (const s of WAGES) expect(nums(`${s.say} ${s.write}`)).not.toContain(2850);
    expect(nums(pageText(ACCT))).not.toContain(2850);
  });
  it.each(PROSE.map((a) => [label(a), a]))("answer '%s': each stated form of 2,850 is hidden, and the working stays", (_l, answer) => {
    // today: finalOf has no cut here, so it takes the LAST number outside parentheses (950, 3 or 31): the working
    // ("$950 a day", "3 days × $950", "December 29, 30 and 31") is hidden, or nothing is (31 is printed in the
    // problem), and 2,850 is shown
    expect(brain.hideAnswer(WAGES, answer, pageText(ACCT)), "no leak: every working step is kept").toEqual(WAGES);
    for (const leak of WAGES_LEAKS) {
      expect(brain.hideAnswer([...WAGES, leak], answer, pageText(ACCT)), `leak: ${leak.say || leak.write}`).toEqual(WAGES);
    }
  });
  it("finalValue reads the stated figure of a prose answer", () => {
    for (const a of PROSE) expect(brain.finalValue(a), a).toBe(2850);
  });
});

// =================================================================================================================
// B2. A word, letter or short-word answer after a thinking lead reaches the grader
// =================================================================================================================
/** His check question and the lesson's answer (what a spoken answer is read against). */
const KEY12 = "So how many months does the insurance policy cover? 12";
const KEY_NEG = "So by how many cans does the count change? Give a negative number for a drop. -3";
const KEY_B = "So which letter is SAM: A, B, or C? B";
const KEY_YES = "So does a lower churn rate raise CLV? Yes";
const KEY_PRICE = "So which of the four Ps sets what the customer pays? Price";
const LEAD_CASES: [string, SpringProblem, string, RegExp][] = [
  ["hold on, twelve", ACCT, KEY12, /twelve/i],
  ["hang on, twelve", ACCT, KEY12, /twelve/i],
  ["hold on twenty", ACCT, KEY12, /twenty/i],
  ["let me think, twelve", ACCT, KEY12, /twelve/i],
  ["let me see, twelve", ACCT, KEY12, /twelve/i],
  ["one sec, twelve", ACCT, KEY12, /twelve/i],
  ["give me a sec, twelve", ACCT, KEY12, /twelve/i],
  ["hold on, it's twelve", ACCT, KEY12, /twelve/i],
  ["hold on, I think it's twelve", ACCT, KEY12, /twelve/i],
  ["not yet, twelve", ACCT, KEY12, /twelve/i],
  ["hold on, negative three", ACCT, KEY_NEG, /negative three/i],
  ["hold on, b", ENTR, KEY_B, /\bb\b/i],
  ["hold on, yes", MARK, KEY_YES, /\byes\b/i],
  ["hold on, price", MARK, KEY_PRICE, /\bprice\b/i],
  ["let me think, price", MARK, KEY_PRICE, /\bprice\b/i],
];
describe("B2 'hold on, twelve', 'let me think, price', 'hold on, b' are answers: graded on every route", () => {
  it("guard: the bare answers are graded today (so only the lead is in the way)", () => {
    const bare: [string, SpringProblem, string][] = [
      ["twelve", ACCT, KEY12],
      ["negative three", ACCT, KEY_NEG],
      ["b", ENTR, KEY_B],
      ["yes", MARK, KEY_YES],
      ["price", MARK, KEY_PRICE],
      ["hold on, 12", ACCT, KEY12],
    ];
    for (const [t, p, key] of bare) for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(p, true, key), rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
  });
  it.each(LEAD_CASES.map(([t, p, k, re]) => [t, p, k, re] as const))("'%s' while he waits -> not thinking talk, and the answer on every route", (t, p, key, re) => {
    // today: neverAnswer matches the thinking lead and lets only a DIGIT through after it, so the word answer is
    // dropped (router down: "Sorry, I missed that"; router: a question to chat)
    expect(isThinkingTalk(t), t).toBe(false);
    const st = stateOf(p, true, key);
    expect(spokenAnswer(t, { answerKey: key, problemText: pageText(p) }) ?? "(null)", `spokenAnswer: ${t}`).toMatch(re);
    for (const [rn, rt] of ROUTES) {
      const d = decideLesson(t, st, rt, NO_NAME);
      expect(d.do, `${rn}: ${t}`).toBe("answer");
      expect((d as { text?: string }).text ?? "", `${rn}: ${t}`).toMatch(re);
      expect(decideLesson(t, st, rt, T).do, `trusted / ${rn}: ${t}`).toBe("answer");
    }
  });
  it.each(["hold on", "let me think", "hang on", "one sec", "give me a sec", "hold on, let me think", "let me see"])("guard: pure filler '%s' while he waits is still thinking (nothing, every route)", (t) => {
    const st = stateOf(ACCT, true, KEY12);
    expect(isThinkingTalk(t), t).toBe(true);
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, NO_NAME), `${rn}: ${t}`).toEqual({ do: "none" });
  });
  it("guard: 'not yet' alone is never graded (every route)", () => {
    for (const [rn, rt] of ROUTES) expect(decideLesson("not yet", stateOf(ACCT, true, KEY12), rt, NO_NAME).do, rn).not.toBe("answer");
  });
});

// =================================================================================================================
// S1. Two skips ahead during the fast look never lose its check question and answer
// =================================================================================================================
type SkipChain = unknown;
type SkipApi = { NO_SKIPS?: SkipChain; skipChain?: (prev: SkipChain, from: number, to: number) => SkipChain; onlySkips?: (chain: SkipChain, id: number, now: number) => boolean };
const skipApi = (): Required<SkipApi> => {
  const from = [LD, LP].map((m) => m as unknown as SkipApi).find((m) => typeof m.skipChain === "function");
  expect(from, "skipChain / onlySkips / NO_SKIPS are exported from lessonDecider or lessonParts").toBeTruthy();
  expect(typeof from!.onlySkips, "onlySkips(chain, id, now) is exported").toBe("function");
  expect(from!.NO_SKIPS, "NO_SKIPS is exported").toBeTruthy();
  return from as Required<SkipApi>;
};
describe("S1 two skips ahead in a row: the fast look's merge still fills the lesson that is up", () => {
  it("one skip (run 1 -> 2): run 1's look still counts at run 2; run 2 itself is not 'skipped'", () => {
    const { NO_SKIPS, skipChain, onlySkips } = skipApi();
    const c = skipChain(NO_SKIPS, 1, 2);
    expect(onlySkips(c, 1, 2)).toBe(true);
    expect(onlySkips(c, 2, 2), "the run that is up is not a skipped one").toBe(false);
    expect(onlySkips(NO_SKIPS, 1, 2), "no skip: a run change is not a skip").toBe(false);
  });
  it("two skips (1 -> 2 -> 3): run 1's look still counts at run 3 (today: skipFrom keeps only the last skip, 2 -> 3)", () => {
    const { NO_SKIPS, skipChain, onlySkips } = skipApi();
    const c = skipChain(skipChain(NO_SKIPS, 1, 2), 2, 3);
    expect(onlySkips(c, 1, 3), "the look that started at run 1 still merges its check question and answer").toBe(true);
    expect(onlySkips(c, 2, 3)).toBe(true);
    const c3 = skipChain(c, 3, 4);
    expect(onlySkips(c3, 1, 4), "three skips: still the same lesson").toBe(true);
  });
  it("guards: any other run change (a new look, a close) between skips breaks the chain", () => {
    const { NO_SKIPS, skipChain, onlySkips } = skipApi();
    // skip 1 -> 2, then a new look bumps 2 -> 3 (no skip), then skip 3 -> 4
    const c = skipChain(skipChain(NO_SKIPS, 1, 2), 3, 4);
    expect(onlySkips(c, 1, 4), "run 1's lesson was replaced by a new look").toBe(false);
    expect(onlySkips(c, 2, 4)).toBe(false);
    expect(onlySkips(c, 3, 4)).toBe(true);
    // skip 1 -> 2, then a new look bumps to 3: run 1 no longer counts at 3
    expect(onlySkips(skipChain(NO_SKIPS, 1, 2), 1, 3)).toBe(false);
    expect(onlySkips(skipChain(NO_SKIPS, 1, 2), 7, 2), "an unrelated run").toBe(false);
  });
  it("App.tsx (source shape): skipAhead records the skip through skipChain; skippedOnly reads through onlySkips", () => {
    const app = appSrc();
    const skip = slice(app, "const skipAhead = () => {", "\n  };");
    expect(skip.length, "skipAhead found").toBeGreaterThan(0);
    // today: skipFrom.current = { from, to: runId.current } (the second skip forgets the first)
    expect(skip, "skipAhead goes through skipChain").toMatch(/\bskipChain\(/);
    const only = app.match(/const skippedOnly = [^\n]*/)?.[0] ?? slice(app, "skippedOnly", "\n");
    expect(only, "skippedOnly goes through onlySkips").toMatch(/\bonlySkips\(/);
  });
});

// =================================================================================================================
// S2. Letter, word and percent answers are hidden however they are stated
// =================================================================================================================
const SAM_STEPS: Step[] = [
  { say: "The four campuses have 62,000 students.", write: "62,000 students" },
  { say: "Only the 45 percent without in-unit laundry buy, so 27,900 students.", write: "62,000 × 0.45 = 27,900" },
  { say: "Multiply them by 420 dollars a year.", write: "27,900 × $420" },
];
const WITH_HEADING: Step[] = [{ say: "Part B, first the setup.", write: "Bi" }, ...SAM_STEPS];
describe("S2 letter, word and percent answers: hidden in every form; 'Part B', 'a' and 'I' stay", () => {
  it.each<[string, Step]>([
    ["The correct choice is B.", { say: "The correct choice is B.", write: "" }],
    ["B is right.", { say: "B is right.", write: "" }],
    ["(B) is the one.", { say: "", write: "(B) is the one." }],
    ["B. SAM", { say: "", write: "B. SAM" }],
  ])("answer 'B', step '%s' -> hidden; the 'Part B' heading and the working stay", (_l, leak) => {
    // today: statesChoice only knows "the answer is", "pick / choose" and "it's / that's" leads
    expect(brain.hideAnswer([...WITH_HEADING, leak], "B", pageText(ENTR))).toEqual(WITH_HEADING);
  });
  it.each<[string, Step]>([
    ["That's SAM, the serviceable part.", { say: "That's SAM, the serviceable part.", write: "" }],
    ["The right one is SAM.", { say: "The right one is SAM.", write: "" }],
  ])("answer '(B) SAM', step '%s' -> hidden; the heading and the working stay", (_l, leak) => {
    // today: "That's SAM" counts only when the sentence ends right after it; "the right one is" is not a lead
    expect(brain.hideAnswer([...WITH_HEADING, leak], "(B) SAM", pageText(ENTR))).toEqual(WITH_HEADING);
  });
  it.each<[string, Step]>([
    ["0.40", { say: "So that's 0.40 of them.", write: "" }],
    ["0.4", { say: "", write: "8% × 5 = 0.4" }],
  ])("answer '40 percent', step with '%s' -> hidden; the working (8 percent, 5 months) stays", (_l, leak) => {
    const churn: Step[] = [
      { say: "It loses 8 percent of its customers every month.", write: "8% a month" },
      { say: "Add that up over five months.", write: "8% × 5 months" },
    ];
    const nums = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    expect(nums(pageText(UNIT)), "(40 and 0.4 are not printed in the problem)").not.toContain(40);
    expect(nums(pageText(UNIT))).not.toContain(0.4);
    // today: 40% is read as 40, and 0.40 / 0.4 are other numbers
    expect(brain.hideAnswer([...churn, leak], "40%", pageText(UNIT))).toEqual(churn);
  });
  it("guards: answer 'A' keeps 'Part A', 'A campus has...' and the article 'a'; answer 'I' keeps the word 'I'", () => {
    const forA: Step[] = [
      { say: "Part A, first the setup.", write: "Ai" },
      { say: "A campus has about 15,500 students.", write: "62,000 ÷ 4" },
      { say: "Take a look at a single campus.", write: "a campus" },
    ];
    expect(brain.hideAnswer(forA, "A", pageText(ENTR))).toEqual(forA);
    expect(brain.hideAnswer(forA, "(A) TAM", pageText(ENTR))).toEqual(forA);
    const forI: Step[] = [
      { say: "I would start with the four campuses.", write: "62,000 students" },
      { say: "Then I multiply by 420 dollars.", write: "× $420" },
    ];
    expect(brain.hideAnswer(forI, "I", pageText(ENTR))).toEqual(forI);
  });
});

// =================================================================================================================
// S3. A cut inside parentheses: both stated values are hidden
// =================================================================================================================
const BE_PROBLEM =
  "5. Break-even. A campus print shop has fixed costs of $180,000 a year. Each poster sells for $50 and costs $35 to make.\n" +
  "a. How many posters must it sell to break even?\nb. What are break-even sales in dollars?";
const BE_WORK: Step[] = [
  { say: "Each poster adds 50 minus 35, so 15 dollars.", write: "$50 − $35 = $15" },
  { say: "Divide the fixed costs by that 15.", write: "$180,000 ÷ $15" },
];
describe("S3 '12,000 units (= $600,000 in sales)': 12,000 units and $600,000 are both hidden; the working stays", () => {
  const ANSWER = "12,000 units (= $600,000 in sales)";
  it("each stated value (12,000 units in several forms, and $600,000) -> hidden", () => {
    const leaks: Step[] = [
      { say: "", write: "= 12,000 units" },
      { say: "That's 12,000 units.", write: "" },
      { say: "So it needs twelve thousand units.", write: "" },
      { say: "", write: "$600,000 in sales" },
    ];
    // today: the "=" inside the parentheses is the last cut, so only $600,000 is the final; "12,000 units" is shown
    for (const leak of leaks) expect(brain.hideAnswer([...BE_WORK, leak], ANSWER, BE_PROBLEM), `leak: ${leak.say || leak.write}`).toEqual(BE_WORK);
  });
  it("guard: with no leak the working stays", () => {
    expect(brain.hideAnswer(BE_WORK, ANSWER, BE_PROBLEM)).toEqual(BE_WORK);
  });
});

// =================================================================================================================
// S4. "that's a lot" / "so much" is graded when it IS the lesson's answer
// =================================================================================================================
const KEY_A_LOT = "So when churn drops from 6% to 3%, does CLV change by a little or a lot? A lot";
const KEY_SO_MUCH = "So compared with the rent, how much does the fixed cost weigh: not much or so much? So much";
const KEY_WAGES = "So what amount of wages should be accrued at December 31? $2,850";
describe("S4 'that's a lot' / 'so much' is graded when the answer key is 'a lot' / 'so much'", () => {
  it.each<[string, string]>([
    ["that's a lot", KEY_A_LOT],
    ["that's so much", KEY_SO_MUCH],
  ])("'%s' -> not a reaction, and the answer on every route (and in parse)", (t, key) => {
    // today: reactionTalk only spares single adjectives the key uses; "a lot" / "so much" are always a reaction
    expect(reactionTalk(t, `${key} ${pageText(MARK)}`), t).toBe(false);
    const st = stateOf(MARK, true, key);
    expect(decideOnMac(t, st)?.do, `on the Mac: ${t}`).not.toBe("none");
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
    expect(parse(t, awaitCtx(MARK, key)).kind, `parse: ${t}`).toBe("answer");
  });
  it("guard: the bare phrases ('a lot', 'so much') are graded against their keys today", () => {
    const bare: [string, string][] = [
      ["a lot", KEY_A_LOT],
      ["so much", KEY_SO_MUCH],
    ];
    for (const [t, key] of bare) for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(MARK, true, key), rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
  });
  it("guard: with any other answer key, 'that's a lot' and 'that's so much' are still reactions (never graded)", () => {
    for (const t of ["that's a lot", "that's so much"]) {
      expect(reactionTalk(t, `${KEY_WAGES} ${pageText(ACCT)}`), t).toBe(true);
      for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(ACCT, true, KEY_WAGES), rt, NO_NAME).do, `${rn}: ${t}`).not.toBe("answer");
    }
  });
});

// =================================================================================================================
// N1. "hold on please" while he waits: thinking talk, talked over or not
// =================================================================================================================
describe("N1 'hold on please' while he waits on the answer is thinking talk, whether or not he was talked over", () => {
  const PLEASE = ["hold on please", "hold on, please", "one sec please"];
  const ABOUT = pageText(ACCT);
  /** What a no-name line ends up doing in hands-free (wakeGate.once): the Mac's command check first (a command is
   *  run); with none, a line NOT said over him stays on this Mac (nothing); a line said over him that this Mac lets
   *  through (lessonLine) goes on to the decider as words ("said:"), and the decider's "none" is nothing too. */
  const outcome = (t: string, barged: boolean) => {
    const cmd = localCommand(t, { lesson: true, waiting: false, answering: true, barged, about: ABOUT });
    if (cmd) return cmd;
    if (!barged || !lessonLine(t, ABOUT)) return "nothing";
    const d = decideLesson(t, stateOf(ACCT, true, KEY_WAGES), DOWN, NO_NAME);
    return d.do === "none" ? "nothing" : d.do;
  };
  it.each(PLEASE)("'%s' -> thinking talk: nothing from the decider (every route) and no stop command", (t) => {
    // today: localCommand trims "please" (thinking, no command), but the decider does not: isThinkingTalk keeps
    // "please" (false) and isStop trims it (true), so the line is a stop
    expect(isThinkingTalk(t), t).toBe(true);
    const st = stateOf(ACCT, true, KEY_WAGES);
    expect(decideOnMac(t, st), `on the Mac: ${t}`).toEqual({ do: "none" });
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, NO_NAME), `${rn}: ${t}`).toEqual({ do: "none" });
    expect(localCommand(t, { lesson: true, waiting: false, answering: true }), "no command").toBeNull();
  });
  it.each(PLEASE)("'%s' -> the same outcome talked over or not: nothing, never a stop", (t) => {
    // today: not talked over, the Mac's command check reads it as thinking (nothing); said over him, it goes on as
    // words and the decider makes it a stop
    const plain = outcome(t, false);
    const over = outcome(t, true);
    expect(over, `talked over vs not: ${t}`).toBe(plain);
    expect(over).toBe("nothing");
  });
  it("guard: not waiting on an answer, 'hold on please' still stops him (the decider and the Mac's command check)", () => {
    for (const t of PLEASE) {
      expect(decideLesson(t, stateOf(ACCT, false), DOWN, NO_NAME).do, t).toBe("stop");
      expect(localCommand(t, { lesson: true, waiting: false }), t).toBe("cmd:stop");
    }
  });
});

// =================================================================================================================
// N2. "just tell me" is a request, never an answer
// =================================================================================================================
describe("N2 'just tell me' while he waits is a request (as 'just tell me the answer'), never graded", () => {
  it.each(["just tell me", "ok just tell me"])("'%s' -> not an answer; decided as 'just tell me the answer' on every route", (t) => {
    // today: a short reply with a key goes to the grader, so "just tell me" is graded as the student's answer
    const key = { answerKey: KEY_WAGES, problemText: pageText(ACCT) };
    expect(spokenAnswer(t, key), t).toBeNull();
    const st = stateOf(ACCT, true, KEY_WAGES);
    for (const [rn, rt] of ROUTES) {
      for (const [hn, how] of [["no name", NO_NAME], ["trusted", T]] as const) {
        const d = decideLesson(t, st, rt, how);
        expect(d.do, `${hn} / ${rn}: ${t}`).not.toBe("answer");
        expect(d, `${hn} / ${rn}: ${t} decides as "just tell me the answer"`).toEqual(decideLesson("just tell me the answer", st, rt, how));
      }
    }
    expect(parse(t, awaitCtx(ACCT, KEY_WAGES)).kind, `parse: ${t}`).not.toBe("answer");
  });
  it("guard: 'just tell me the answer' itself is never graded either", () => {
    const st = stateOf(ACCT, true, KEY_WAGES);
    for (const [rn, rt] of ROUTES) expect(decideLesson("just tell me the answer", st, rt, NO_NAME).do, rn).not.toBe("answer");
  });
});
