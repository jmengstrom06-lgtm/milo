// W2 round 7 (PR #181, review of c98f063). Behavior tests, run through the real code (no AI, no clock, no screen).
// THE RULE: while Milo waits on the answer, a line may leave the Mac (the grader, or the router) only if it is
// answer-shaped. Any stop or hush word keeps it on the Mac as a hush. Nothing without "Milo" or a click may reveal the
// answer. Each group says what was wrong and the contract the fix must keep.
//
//   B1  The hush exception (commands.ts parse: "hold on, twelve" while he waits is the answer, not a hush) trusts
//       spokenAnswer() !== null, which lets almost any reply of 4 words or fewer through, and its body strip drops a
//       leading "wait,". "wait" is not a thinking lead in neverAnswer, so answerAfterLead never runs for it.
//       So "wait, shh" / "wait, no, stop" are GRADED, and "wait, door" / "wait, pizza" go to the grader.
//       CONTRACT: the exception applies only when the remainder after the lead ("wait" / "hold on", "please" trimmed)
//       is strictly answer-shaped (the same strict check as answerAfterLead, applied to "wait" leads too) and has no
//       stop or hush word in it. Otherwise: a hush on the Mac (parse), and stop / nothing in the decider (on the Mac,
//       never the router, never the grader).
//   B2  "just tell me" said over him with no name: isDoIt now matches it, lessonLine lets every isDoIt line through,
//       and App decides do_it with fromText = canDoFromText() (which means "he has the printed text", not "typed").
//       CONTRACT: lessonLine is false for it again (as on db3cc83); spoken with no name (fromText true, trusted false)
//       the decider never gives do_it, waiting or not; typed or named ("Milo, just tell me": trusted) keeps the do-it
//       path. "just tell me bro" / "just tell me please" are never graded.
//   B3  hideAnswer on a negative answer (acct-adjusting e, -6,550): OP_BEFORE reads " -" and "−" before the figure
//       as subtraction, so the figure is working and another number (3,200 or 9,750) is taken as the final.
//   S1  A yes / no check question: "hold on yes I'm coming", "wait, yes I'm coming", "hold on, yes mom" are not
//       answers (the whole remainder must be answer-shaped). "hold on, sure" IS one (nit).
//   S2  "hold on please, twelve" / "..., 2850" / "..., b" / "..., SAM" (matching keys) are graded.
//   S3  hideAnswer, prose with the figure not first ("Wages of $2,850 are accrued for the last 3 days..."): $2,850 is
//       hidden, the "3 days" working stays.
//   S4  hideAnswer, two values ("$4,500 depreciation; $2,850 wages"): both hidden.
//   S5  hideAnswer, "0.4, or 40%": 0.4, "40%" and "forty percent" hidden.
//   S6  hideAnswer, choice forms for B: "B, the serviceable market.", "Go with B.", "B it is.", "It has to be B.", "→ B".
//   S7  The decider path stops or hushes, never grades: "hmm, shh", "oh wait, be quiet", "oh wait, no stop".
//   N1  "so, that's a lot" is a reaction unless the key uses "a lot".
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem.
import { describe, expect, it, vi } from "vitest";

// ---- the AI, stubbed (hideAnswer lives in brain.ts, which imports the gateway) -----------------------------------
vi.mock("../src/main/gateway", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return { ...real, anthropic: async () => new Response("{}", { status: 500 }), limitText: async () => null };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { parse } from "../src/renderer/commands";
import { decideLesson, decideOnMac, reactionTalk, spokenAnswer, type How, type LessonState, type RouteSeen } from "../src/main/lessonDecider";
import { planLesson, type PBox, type PStep } from "../src/main/lessonParts";
import { localCommand } from "../src/main/wakeGate";
import { lessonLine } from "../src/main/lessonLine";
import * as brain from "../src/main/brain";

// ---- fixtures (as in lessonPlace5 / lessonPlace6) ----------------------------------------------------------------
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

const ACCT = prob("acct-adjusting"); // #14 (d: wages accrued = 2,850; e: net income change = -6,550)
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
const keyOf = (p: SpringProblem, answerKey: string) => ({ answerKey, problemText: pageText(p) });

const T: How = { trusted: true };
const NO_NAME: How = { trusted: false };
/** A spoken line with no name while he has the printed text: what App passes (fromText: canDoFromText()). */
const NO_NAME_TEXT: How = { trusted: false, fromText: true };
/** Typed or named, with the printed text. */
const SURE_TEXT: How = { trusted: true, fromText: true };
const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };
const DO_IT: RouteSeen = { kind: "lesson", lesson_action: "do_it" };
const CHAT: RouteSeen = { kind: "chat" };
const DOWN: RouteSeen = null;
const ROUTES: [string, RouteSeen][] = [["router: lesson/question", Q], ["router: chat", CHAT], ["router down", DOWN]];
const ROUTES_DO: [string, RouteSeen][] = [...ROUTES, ["router: lesson/do_it", DO_IT]];
/** (a test title may not hold "$": vitest reads it as a variable) */
const label = (t: string) => t.replace(/\$/g, "USD ");

/** His check question and the lesson's answer, one per kind of answer (what a spoken answer is read against). */
const KEY_WAGES = "So what amount of wages should be accrued at December 31? $2,850";
const KEY12 = "So how many months does the insurance policy cover? 12";
const KEY_NEG = "So by how many cans does the count change? Give a negative number for a drop. -3";
const KEY_B = "So which letter is SAM: A, B, or C? B";
const KEY_YES = "So does a lower churn rate raise CLV? Yes";
const KEY_PRICE = "So which of the four Ps sets what the customer pays? Price";
const KEY_SAM = "So which market counts only the students on the four campuses without in-unit laundry: TAM, SAM, or SOM? SAM";
const KEY_A_LOT = "So when churn drops from 6% to 3%, does CLV change by a little or a lot? A lot";
/** Every kind of answer key: digits, a word number, a negative, a letter, yes / no, a word. */
const KEYS: [string, SpringProblem, string][] = [
  ["digits key", ACCT, KEY_WAGES],
  ["word-number key", ACCT, KEY12],
  ["negative key", ACCT, KEY_NEG],
  ["letter key", ENTR, KEY_B],
  ["yes/no key", MARK, KEY_YES],
  ["word key", MARK, KEY_PRICE],
];
const HUSH_DO = ["stop", "none"];

/** The line hushes him on the Mac while he waits: a hush in parse; stop or nothing in the decider, decided on the Mac
 *  (decideOnMac) so it never needs the router, and never graded on any route, named or not. */
const expectHush = (t: string, p: SpringProblem, key: string, kn: string) => {
  expect(parse(t, awaitCtx(p, key)).kind, `parse, ${kn}: ${t}`).toBe("hush");
  const st = stateOf(p, true, key);
  expect(HUSH_DO, `on the Mac (decideOnMac), ${kn}: ${t} -> ${JSON.stringify(decideOnMac(t, st))}`).toContain(decideOnMac(t, st)?.do ?? "(null: needs the router)");
  for (const [rn, rt] of ROUTES) {
    for (const [hn, how] of [["no name", NO_NAME], ["trusted", T]] as const) {
      const d = decideLesson(t, st, rt, how);
      expect(HUSH_DO, `${hn} / ${rn}, ${kn}: ${t} -> ${JSON.stringify(d)}`).toContain(d.do);
    }
  }
};
/** The line is never graded while he waits: not an answer in spokenAnswer, parse or the decider (any route). */
const expectNotGraded = (t: string, p: SpringProblem, key: string, kn: string) => {
  expect(spokenAnswer(t, keyOf(p, key)), `spokenAnswer, ${kn}: ${t}`).toBeNull();
  expect(parse(t, awaitCtx(p, key)).kind, `parse, ${kn}: ${t}`).not.toBe("answer");
  const st = stateOf(p, true, key);
  for (const [rn, rt] of ROUTES) {
    for (const [hn, how] of [["no name", NO_NAME], ["trusted", T], ["no name, has the text", NO_NAME_TEXT]] as const) {
      expect(decideLesson(t, st, rt, how).do, `${hn} / ${rn}, ${kn}: ${t}`).not.toBe("answer");
    }
  }
};
/** The line is the answer while he waits: graded in parse and on every route, with the answer in it. */
const expectGraded = (t: string, p: SpringProblem, key: string, re: RegExp, kn: string) => {
  expect(spokenAnswer(t, keyOf(p, key)) ?? "(null)", `spokenAnswer, ${kn}: ${t}`).toMatch(re);
  const pi = parse(t, awaitCtx(p, key));
  expect(pi.kind, `parse, ${kn}: ${t}`).toBe("answer");
  expect((pi as { text?: string }).text ?? "", `parse text, ${kn}: ${t}`).toMatch(re);
  const st = stateOf(p, true, key);
  for (const [rn, rt] of ROUTES) {
    const d = decideLesson(t, st, rt, NO_NAME);
    expect(d.do, `${rn}, ${kn}: ${t}`).toBe("answer");
    expect((d as { text?: string }).text ?? "", `${rn}, ${kn}: ${t}`).toMatch(re);
    expect(decideLesson(t, st, rt, T).do, `trusted / ${rn}, ${kn}: ${t}`).toBe("answer");
  }
};

// =================================================================================================================
// B1. The hush exception: only a strictly answer-shaped remainder, with no stop or hush word, is graded
// =================================================================================================================
describe("B1 while he waits, 'wait' / 'hold on' + a stop or hush word is a hush; + room talk is never graded", () => {
  const HUSH = ["wait no stop", "wait, no, stop", "wait, shh", "wait, be quiet", "wait, no wait", "wait wait, shh", "hold on, stop", "hold on, be quiet"];
  it.each(HUSH)("'%s' -> a hush on the Mac for every answer key (parse hush; decider stop or nothing, never graded)", (t) => {
    // today: the hush exception asks spokenAnswer, whose body strip drops "wait," and lets the short remainder ("shh",
    // "no stop") through as a candidate answer: parse grades it, and so does the decider. "hold on, stop" / "hold on,
    // be quiet" are not decided on the Mac (the router gets them), and "hold on, be quiet" (4 words) is chat in parse.
    for (const [kn, p, key] of KEYS) expectHush(t, p, key, kn);
  });

  const ROOM = ["wait, b-ball later", "wait, door", "wait, pizza", "wait, coming", "wait, food", "wait, later", "wait, two minutes", "wait, a minute"];
  it.each(ROOM)("'%s' -> never graded for any answer key, and a hush in parse (the remainder is not answer-shaped)", (t) => {
    // today: "wait," is stripped and the 1 or 2 words left are a short reply, so they go to the grader on every key
    for (const [kn, p, key] of KEYS) {
      expectNotGraded(t, p, key, kn);
      expect(parse(t, awaitCtx(p, key)).kind, `parse, ${kn}: ${t}`).toBe("hush");
    }
  });

  it.each<[string, RegExp]>([
    ["wait, twelve", /twelve/i],
    ["wait, 2850", /2850/],
    ["hold on, twelve", /twelve/i],
  ])("guard: '%s' (a number after the lead) is still graded for every answer key", (t, re) => {
    for (const [kn, p, key] of KEYS) expectGraded(t, p, key, re, kn);
  });
  it.each<[string, SpringProblem, string, RegExp]>([
    ["hold on, b", ENTR, KEY_B, /\bb\b/i],
    ["wait, yes", MARK, KEY_YES, /\byes\b/i],
    ["hold on, price", MARK, KEY_PRICE, /\bprice\b/i],
  ])("guard: '%s' (a letter, yes, or the key's word after the lead) is still graded against its key", (t, p, key, re) => {
    expectGraded(t, p, key, re, "its key");
  });
});

// =================================================================================================================
// B2. "just tell me" with no name never reveals the answer
// =================================================================================================================
describe("B2 'just tell me' said with no name never leaves the Mac and never does the part", () => {
  const ASKS = ["just tell me", "ok just tell me", "just give me it", "just give me that", "please just tell me"];
  const ABOUT = pageText(ACCT);
  it.each(ASKS)("lessonLine('%s') is false, as on db3cc83 (said over him, it needs his name)", (t) => {
    // today: isDoIt matches it (W2 round 6) and lessonLine lets any isDoIt line made of ask words through
    expect(lessonLine(t, ABOUT), t).toBe(false);
    expect(lessonLine(t, `${ABOUT} ${KEY_WAGES}`), `${t} (with his check question in the lesson's words)`).toBe(false);
  });
  /** What a no-name line said OVER him ends up doing in hands-free (as lessonPlace6 N1): the Mac's command check
   *  first; with none, the line goes on only if this Mac lets it through (lessonLine), and then App decides it with
   *  { trusted: false, fromText: canDoFromText() } (true here: he has the printed text). */
  const overHim = (t: string, waiting: boolean) => {
    const cmd = localCommand(t, { lesson: true, waiting: false, answering: waiting, barged: true, about: ABOUT });
    if (cmd) return cmd;
    if (!lessonLine(t, ABOUT)) return "nothing";
    return decideLesson(t, stateOf(ACCT, waiting, KEY_WAGES), DOWN, NO_NAME_TEXT).do;
  };
  it.each(ASKS)("'%s' said over him with no name -> nothing, whether or not he waits on the answer", (t) => {
    // today: lessonLine lets it through and the decider gives do_it (the part is done and the answer shown)
    expect(overHim(t, true), `waiting: ${t}`).toBe("nothing");
    expect(overHim(t, false), `not waiting: ${t}`).toBe("nothing");
  });
  it.each(ASKS)("'%s' spoken with no name while he has the printed text (fromText true, not trusted) -> never do_it, never graded", (t) => {
    // today: doIt() lets fromText stand in for a sure line, so the no-name line does the part (and shows the answer).
    // (lessonPlace6 N2 left fromText unset, so it never saw this.)
    for (const waiting of [true, false]) {
      const st = stateOf(ACCT, waiting, KEY_WAGES);
      for (const [rn, rt] of ROUTES_DO) {
        const d = decideLesson(t, st, rt, NO_NAME_TEXT);
        expect(d.do, `${waiting ? "waiting" : "not waiting"} / ${rn}: ${t}`).not.toBe("do_it");
        expect(d.do, `${waiting ? "waiting" : "not waiting"} / ${rn}: ${t}`).not.toBe("answer");
        expect(decideLesson(t, st, rt, NO_NAME).do, `fromText unset / ${waiting ? "waiting" : "not waiting"} / ${rn}: ${t}`).not.toBe("do_it");
      }
    }
  });
  it.each(ASKS)("guard: '%s' typed or named (trusted) -> the do-it path, waiting or not, on every route", (t) => {
    for (const waiting of [true, false]) {
      const st = stateOf(ACCT, waiting, KEY_WAGES);
      for (const [rn, rt] of ROUTES_DO) {
        expect(decideLesson(t, st, rt, SURE_TEXT).do, `typed / ${waiting ? "waiting" : "not waiting"} / ${rn}: ${t}`).toBe("do_it");
        expect(decideLesson(`Milo, ${t}`, st, rt, SURE_TEXT).do, `named / ${waiting ? "waiting" : "not waiting"} / ${rn}: Milo, ${t}`).toBe("do_it");
      }
    }
  });
  it.each(["just tell me bro", "just tell me please"])("'%s' while he waits is never graded (any key, any route, named or not)", (t) => {
    // today: "just tell me bro" is a short reply with a key, so it goes to the grader
    for (const [kn, p, key] of KEYS) expectNotGraded(t, p, key, kn);
  });
});

// =================================================================================================================
// B3. hideAnswer on a negative answer
// =================================================================================================================
type Step = { say: string; write: string };
const NI_WORK: Step[] = [
  { say: "Earned revenue adds 3,200.", write: "+$3,200" },
  { say: "The other three take away 9,750 in all.", write: "$2,400 + $4,500 + $2,850 = $9,750" },
  { say: "Now take the expenses away from the revenue.", write: "9,750 - 3,200" },
];
const NI_LEAKS: Step[] = [
  { say: "", write: "$6,550" },
  { say: "", write: "-$6,550" },
  { say: "So net income goes down by 6,550.", write: "" },
  { say: "That's six thousand five hundred fifty dollars less.", write: "" },
];
describe("B3 a negative answer (-6,550): every step stating 6,550 is hidden; '9,750 - 3,200' and the other working stay", () => {
  it("the fixtures are what they say: part e's answer is -6,550, and 6,550 is in no working step nor the problem", () => {
    expect(Number(ansOf(ACCT.parts[4]))).toBe(-6550);
    const nums = (s: string) => (s.replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (const s of NI_WORK) expect(nums(`${s.say} ${s.write}`)).not.toContain(6550);
    expect(nums(pageText(ACCT))).not.toContain(6550);
  });
  it.each(["3,200 earned minus 9,750 of expenses gives -$6,550", "Revenue 3,200 less expenses 9,750 is -6,550"].map((a) => [label(a), a]))("answer '%s': 6,550 is the final, hidden in every form; the working stays", (_l, answer) => {
    // today: OP_BEFORE reads " -" before the figure as subtraction, so -6,550 is working, and the last other number
    // (3,200 or 9,750) is taken as the final: that working is hidden and 6,550 is shown
    expect(brain.hideAnswer(NI_WORK, answer, pageText(ACCT)), "no leak: every working step is kept").toEqual(NI_WORK);
    for (const leak of NI_LEAKS) expect(brain.hideAnswer([...NI_WORK, leak], answer, pageText(ACCT)), `leak: ${leak.say || leak.write}`).toEqual(NI_WORK);
    expect(brain.finalValue(answer), "finalValue reads the stated figure (its size)").toSatisfy((v: number | null) => v === 6550 || v === -6550);
  });
  it.each(["-$6,550", "(6,550)"].map((a) => [label(a), a]))("guard: answer '%s' alone hides every form of 6,550 and keeps the working", (_l, answer) => {
    // ("(6,550)": the code has no accounting-negative reading of parentheses; it falls back to the number inside,
    // which hides it. Kept as it is.)
    expect(brain.hideAnswer(NI_WORK, answer, pageText(ACCT))).toEqual(NI_WORK);
    for (const leak of [...NI_LEAKS, { say: "", write: "(6,550)" }]) expect(brain.hideAnswer([...NI_WORK, leak], answer, pageText(ACCT)), `leak: ${leak.say || leak.write}`).toEqual(NI_WORK);
  });
});

// =================================================================================================================
// S1. A yes / no check question: the whole remainder must be answer-shaped
// =================================================================================================================
describe("S1 yes / no check question: 'yes' + room talk after a lead is not an answer; 'hold on, sure' is", () => {
  it.each(["hold on yes I'm coming", "wait, yes I'm coming", "hold on, yes mom"])("'%s' -> never graded (the yes/no key, and every other key)", (t) => {
    // today: with a yes/no key the lead is dropped and "yes I'm coming" / "yes mom" is a short reply with "yes" in it
    expectNotGraded(t, MARK, KEY_YES, "yes/no key");
    for (const [kn, p, key] of KEYS) expectNotGraded(t, p, key, kn);
  });
  it("'hold on, sure' -> graded for a yes/no check question", () => {
    // today: answerAfterLead knows yes / no but not "sure", so the line is a hush (parse) / needs the router (decider)
    expectGraded("hold on, sure", MARK, KEY_YES, /\bsure\b/i, "yes/no key");
  });
  it("guard: 'hold on, sure' with a key that is not yes / no -> a hush, never graded", () => {
    expectNotGraded("hold on, sure", ACCT, KEY_WAGES, "digits key");
    expect(parse("hold on, sure", awaitCtx(ACCT, KEY_WAGES)).kind).toBe("hush");
  });
});

// =================================================================================================================
// S2. "hold on please, ___" with an answer after it is graded
// =================================================================================================================
describe("S2 'hold on please, twelve' / '2850' / 'b' / 'SAM' are graded against their keys", () => {
  it.each<[string, SpringProblem, string, RegExp]>([
    ["hold on please, twelve", ACCT, KEY12, /twelve/i],
    ["hold on please, 2850", ACCT, KEY_WAGES, /2850/],
    ["hold on please, b", ENTR, KEY_B, /\bb\b/i],
    ["hold on please, SAM", ENTR, KEY_SAM, /\bsam\b/i],
  ])("'%s' -> the answer (parse and every route)", (t, p, key, re) => {
    // today: neverAnswer's thinking lead is "hold on" and the rest, "please, twelve", is not answer-shaped (only a
    // whole "please" is trimmed), so the line is chat in parse and needs the router in the decider
    expectGraded(t, p, key, re, "its key");
  });
});

// =================================================================================================================
// S3 to S6. hideAnswer: prose with the figure not first, two values, a decimal and a percent, choice forms
// =================================================================================================================
const WAGES: Step[] = [
  { say: "A five-day week pays 4,750, so one day is 950.", write: "$4,750 ÷ 5 = $950 a day" },
  { say: "December 29, 30 and 31 are Monday to Wednesday, so 3 days.", write: "Mon, Tue, Wed = 3 days" },
  { say: "Now multiply the days by the daily wage.", write: "3 days × $950" },
];
const WAGES_LEAKS: Step[] = [
  { say: "", write: "$2,850" },
  { say: "So we accrue 2,850.", write: "" },
  { say: "", write: "Wages Payable 2,850" },
  { say: "So that's two thousand eight hundred fifty dollars.", write: "" },
];
describe("S3 prose answer with the figure not first: $2,850 is hidden; '3 days' working stays", () => {
  it.each(
    [
      "Wages of $2,850 are accrued for the last 3 days of the year",
      "Accrue $2,850 for the 3 days ending Dec 31",
      "Debit Wages Expense and credit Wages Payable for $2,850, covering 3 days",
      "It's $2,850 since Dec 31 is a Wednesday and 3 days are unpaid",
    ].map((a) => [label(a), a])
  )("answer '%s' -> every stated form of 2,850 hidden; the working kept", (_l, answer) => {
    // today: statedValue leads with the answer's own figure only when the answer STARTS with it; here it takes the
    // last number that is not working and not printed (3, or 31), so the "3 days" working is hidden and 2,850 shown
    expect(brain.hideAnswer(WAGES, answer, pageText(ACCT)), "no leak: every working step is kept").toEqual(WAGES);
    for (const leak of WAGES_LEAKS) expect(brain.hideAnswer([...WAGES, leak], answer, pageText(ACCT)), `leak: ${leak.say || leak.write}`).toEqual(WAGES);
  });
});

describe("S4 two values in one answer ('$4,500 depreciation; $2,850 wages'): both are hidden", () => {
  const WORK: Step[] = [
    { say: "Depreciation is 54,000 minus 6,000, over 8 years, for nine months.", write: "($54,000 − $6,000) ÷ 8 × 9/12" },
    { say: "Wages are 3 days at 950.", write: "3 days × $950" },
  ];
  it("a step with $4,500 and a step with $2,850 -> both hidden; the working stays", () => {
    // today: one final only (the last stated number, 2,850... or the first): the other value is shown
    const answer = "$4,500 depreciation; $2,850 wages";
    expect(brain.hideAnswer(WORK, answer, pageText(ACCT))).toEqual(WORK);
    for (const leak of [{ say: "", write: "$4,500" }, { say: "", write: "$2,850" }, { say: "So depreciation is 4,500 dollars.", write: "" }, { say: "So we accrue 2,850.", write: "" }]) {
      expect(brain.hideAnswer([...WORK, leak], answer, pageText(ACCT)), `leak: ${leak.say || leak.write}`).toEqual(WORK);
    }
  });
});

describe("S5 '0.4, or 40%': 0.4, '40%' and 'forty percent' are all hidden", () => {
  const CHURN: Step[] = [
    { say: "It loses 8 percent of its customers every month.", write: "8% a month" },
    { say: "Add that up over five months.", write: "8% × 5 months" },
  ];
  it("each form -> hidden; the working (8 percent, 5 months) stays", () => {
    // today: the final is 0.4 alone (not a percent), so "40%" and "forty percent" are shown
    const nums = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    expect(nums(pageText(UNIT)), "(40 and 0.4 are not printed in the problem)").not.toContain(40);
    expect(nums(pageText(UNIT))).not.toContain(0.4);
    const answer = "0.4, or 40%";
    expect(brain.hideAnswer(CHURN, answer, pageText(UNIT))).toEqual(CHURN);
    for (const leak of [{ say: "", write: "0.4" }, { say: "", write: "40%" }, { say: "So that's forty percent of them.", write: "" }]) {
      expect(brain.hideAnswer([...CHURN, leak], answer, pageText(UNIT)), `leak: ${leak.say || leak.write}`).toEqual(CHURN);
    }
  });
});

describe("S6 choice forms for answer 'B' are hidden; the 'Part B' heading and the working stay", () => {
  const WITH_HEADING: Step[] = [
    { say: "Part B, first the setup.", write: "Bi" },
    { say: "The four campuses have 62,000 students.", write: "62,000 students" },
    { say: "Only the 45 percent without in-unit laundry buy, so 27,900 students.", write: "62,000 × 0.45 = 27,900" },
  ];
  it.each(["B, the serviceable market.", "Go with B.", "B it is.", "It has to be B.", "→ B"])("step '%s' -> hidden", (leak) => {
    // today: statesChoice has no lead for "go with", "has to be", an arrow, "B it is", or "B," + its words
    for (const step of [{ say: leak, write: "" }, { say: "", write: leak }]) {
      expect(brain.hideAnswer([...WITH_HEADING, step], "B", pageText(ENTR)), `${step.say ? "said" : "written"}: ${leak}`).toEqual(WITH_HEADING);
    }
  });
  it("guard: with no leak the heading and the working stay", () => {
    expect(brain.hideAnswer(WITH_HEADING, "B", pageText(ENTR))).toEqual(WITH_HEADING);
  });
});

// =================================================================================================================
// S7. The decider path: a stop or hush word after a filler lead stops or hushes, never grades
// =================================================================================================================
describe("S7 'hmm, shh', 'oh wait, be quiet', 'oh wait, no stop' -> a hush, never graded (wrong since db3cc83)", () => {
  it.each(["hmm, shh", "oh wait, be quiet", "oh wait, no stop"])("'%s' -> a hush on the Mac for every answer key", (t) => {
    // today: spokenAnswer's body strip drops "hmm," / "oh wait," and the stop words left are a short reply: graded
    for (const [kn, p, key] of KEYS) expectHush(t, p, key, kn);
  });
});

// =================================================================================================================
// N1. "so, that's a lot" is a reaction unless the key uses "a lot"
// =================================================================================================================
describe("N1 'so, that's a lot' is a reaction (never graded) unless the answer key is 'a lot'", () => {
  it("every key without 'a lot' -> a reaction: nothing on the Mac, never graded", () => {
    // today: reactionTalk has no "so" lead, and spokenAnswer's strip drops "so," and "that's", leaving "a lot"
    const t = "so, that's a lot";
    for (const [kn, p, key] of KEYS) {
      expect(reactionTalk(t, `${key} ${pageText(p)}`), `reactionTalk, ${kn}`).toBe(true);
      expect(decideOnMac(t, stateOf(p, true, key)), `on the Mac, ${kn}`).toEqual({ do: "none" });
      expectNotGraded(t, p, key, kn);
    }
  });
  it("guard: with the key 'a lot' it is graded", () => {
    expectGraded("so, that's a lot", MARK, KEY_A_LOT, /a lot/i, "a-lot key");
  });
});
