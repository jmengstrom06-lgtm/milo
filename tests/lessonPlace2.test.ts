// W2 round 2 (PR #181, independent review of 6ea7cb1: "Do not merge"). Behavior tests, run through the real code
// (no AI, no clock, no screen). Each group says what was wrong and the contract the fix must keep.
//   B1  While his check question waits, an answer needs a real signal: "let me think", "sorry", "Jessica", "brb"
//       were graded "not quite". "I don't know" / "I give up" get help, never a grade.
//   B1b The wait for an answer ends after one graded answer, and only starts when he really said "Your turn".
//   S3  A part filled in a TEACH or HINT lesson is filled in that lesson's mode (no final answer handed over).
//   S4  No long silence while a part is filled: a second short line by ~7 s, and the mood says he is thinking.
//   S5  Values he worked out in the lesson ("what about 670") are not other problems; "or" is never a jump; while
//       he waits on an answer, "3 and 5" is the answer, not a jump.
//   S6  Real jumps that were missed: "what about seventy seven", "let's go to 77", "do 77", "77 next", "and 77?".
//   Nit A fill already running is not started again by "next".
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem.
//
// CONTRACTS the fix must expose (named here so the tests can reach them; see the report for the full list):
//   - parse(text, ctx): ctx may carry `answerKey` (his check question + the lesson's answer) and `problemText`.
//   - LessonState may carry `answerKey` and `workedText` (every line he said or wrote in this lesson, and the
//     parts' answers). `problemText` is already there.
//   - lessonDecider.awaitingAfter(prev, ev): ev = { kind: "said", text } | { kind: "graded" } | { kind: "start" }.
//   - brain.doPartFromText({ problem, topic, part, taught, mode }): mode "teach" | "help" | "do" (absent = "do").
//   - lessonParts.fillAloud(label, fill, { say, mood }): says "Let me work out part X.", sets mood "thinking", and
//     says "Still working on it." if the fill has not come back within 7 s. Returns what fill returns.
//   - PartSession / runParts: one fill per part at a time, shared by a newer go() while it is still running.
import { afterEach, describe, expect, it, vi } from "vitest";

// ---- the AI, stubbed: every request is kept, and it answers with the tool it was asked for -------------------
const sent = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("../src/main/gateway", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    anthropic: async (body: Record<string, unknown>) => {
      sent.push(body);
      const tools = (body.tools as { name: string }[] | undefined) ?? [];
      const name = (body.tool_choice as { name?: string } | undefined)?.name ?? tools[0]?.name ?? "do_one_part";
      const input = { ok: true, steps: [{ say: "First move.", write: "x" }, { say: "Second move.", write: "y" }], answer: "2400" };
      return new Response(JSON.stringify({ content: [{ type: "tool_use", id: "t1", name, input }] }), { status: 200, headers: { "content-type": "application/json" } });
    },
    limitText: async () => null,
  };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { parse } from "../src/renderer/commands";
import * as LD from "../src/main/lessonDecider";
import { decideLesson, type LessonState, type RouteSeen } from "../src/main/lessonDecider";
import * as LP from "../src/main/lessonParts";
import { PartSession, planLesson, type PBox, type PStep } from "../src/main/lessonParts";
import * as brain from "../src/main/brain";

afterEach(() => {
  vi.useRealTimers();
});

// ---- fixtures -----------------------------------------------------------------------------------------------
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

const ACCT = prob("acct-adjusting"); // #14, a-e
const ACCT_INV = prob("acct-inventory"); // #22, a-e
const BANKREC = prob("acct-bankrec"); // #31, a-c
const MARK = prob("mark-clv"); // #11, a-d
const INSC_X = prob("insc-excel"); // #4, a-e
const INSC = prob("insc-bits"); // #15, a-d
const ENTR = prob("entr-coffee-cart"); // #10, a-e

/** What he said and wrote in a taught lesson on each problem (the worked values the review named live here). */
const WORKED: Record<string, Record<string, string[]>> = {
  "acct-adjusting": {
    a: ["Part a. Insurance is 7,200 over 12 months, so 600 a month.", "September 1 to December 31 is 4 months: 4 times 600 is 2,400."],
    b: ["Part b. Depreciable cost is 54,000 minus 6,000, so 48,000, over 8 years is 6,000 a year.", "April 1 to December 31 is 9 months: 6,000 times 9/12 is 4,500."],
    c: ["Part c. 9,600 over 6 months is 1,600 a month.", "November and December: 2 times 1,600 is 3,200."],
    d: ["Part d. 4,750 over 5 days is 950 a day.", "Monday, Tuesday, Wednesday: 3 times 950 is 2,850."],
    e: ["Part e. Minus 2,400, minus 4,500, plus 3,200, minus 2,850.", "Net income goes down by 6,550."],
  },
  "acct-inventory": {
    a: ["Part a. FIFO: 200 at 12, 300 at 13, then 220 at 14.50.", "2,400 plus 3,900 plus 3,190 is 9,490."],
    b: ["Part b. LIFO: 100 at 15, 400 at 14.50, then 220 at 13.", "1,500 plus 5,800 plus 2,860 is 10,160."],
    c: ["Part c. Average cost: 13,600 over 1,000 units is 13.60.", "Ending inventory is 280 units times 13.60, so 3,808."],
    d: ["Part d. Sales are 720 times 25, so 18,000.", "18,000 minus 9,490 is 8,510."],
    e: ["Part e. LIFO cost is higher.", "10,160 minus 9,490 is 670."],
  },
  "acct-bankrec": {
    a: ["Part a. Bank side: 18,420 plus 2,350 minus 3,115.", "The true cash balance is 17,655."],
    b: ["Part b. Book side: 16,864 minus 45 minus 610 plus 1,500 minus 54.", "17,655 minus 16,864 is a net adjustment of 791."],
    c: ["Part c. Entries for what the books don't know yet.", "The service charge, the NSF check, the note, and the 54 dollar error."],
  },
  "mark-clv": {
    a: ["Part a. Margin is price times gross margin.", "39 times 0.62 is 24.18."],
    b: ["Part b. Retention r is 1 minus 0.06, so 0.94.", "24.18 times 0.94 over 1 plus 0.01 minus 0.94 is 324.70."],
    c: ["Part c. Take off what it costs to get them.", "324.70 minus 95 is 229.70."],
    d: ["Part d. Average stay is 1 over churn.", "1 over 0.06 is 16.67 months."],
  },
  "insc-excel": {
    a: ["Part a. Two conditions need SUMIFS, sum range first.", "=SUMIFS(E2:E201,B2:B201,\"West\",D2:D201,\"Laptop\")"],
    b: ["Part b. Counting with one condition is COUNTIF.", "=COUNTIF(E2:E201,\">5000\")"],
    c: ["Part c. Test the bigger cutoff first.", "=IF(E2>=10000,E2*0.08,IF(E2>=5000,E2*0.05,E2*0.02))"],
    d: ["Part d. 7,400 is at least 5,000 but under 10,000.", "7,400 times 0.05 is 370."],
    e: ["Part e. At least 10,000 includes 10,000.", "10,000 times 0.08 is 800."],
  },
  "insc-bits": {
    a: ["Part a. Add the place values that are on.", "128 plus 32 plus 16 plus 4 plus 2 is 182."],
    b: ["Part b. 2F is 2 sixteens and 15.", "2 times 16 plus 15 is 47."],
    c: ["Part c. 4.5 GB is 4,500 MB, times 8 is 36,000 megabits.", "36,000 over 60 is 600 seconds, which is 10 minutes."],
    d: ["Part d. A /26 leaves 6 host bits: 64 addresses.", "64 minus 2 is 62 usable hosts."],
  },
  "entr-coffee-cart": {
    a: ["Part a. Each cup earns 4.75 minus 1.40, so 3.35.", "3,900 over 3.35 is 1,164.2, round up to 1,165."],
    b: ["Part b. Spread it over the days.", "1,165 over 26 is 44.8, round up to 45."],
    c: ["Part c. 58 a day is 1,508 cups a month.", "1,508 times 3.35 is 5,051.80, minus 3,900 is 1,151.80."],
    d: ["Part d. 70 a day is over 60: a second barista, fixed cost 5,700.", "1,820 cups times 3.35 is 6,097, minus 5,700 is 397."],
    e: ["Part e. No.", "Profit falls from 1,151.80 to 397."],
  },
};
const workedSteps = (p: SpringProblem): PStep[] => p.parts.flatMap((x) => (WORKED[p.id]?.[x.label] ?? []).map((say) => ({ part: x.label, say, write: say })));
const workedText = (p: SpringProblem) => [...workedSteps(p).map((s) => s.say), ...p.parts.map(ansOf).filter(Boolean)].join("\n");
const planOf = (p: SpringProblem, steps = workedSteps(p)) => planLesson({ steps, problem_text: pageText(p), target_label: String(p.number) }, WHOLE, rawParts(p));

/** The decider's view of a taught lesson on this problem: the printed text, what he worked out, and (when his check
 *  question waits) what the answer could draw on. */
type Key = { check: string; answer: string };
const KEYS: Record<string, Key> = {
  "acct-adjusting": { check: "So what do you get for the insurance expense at December 31?", answer: "$2,400" },
  "insc-excel": { check: "So which function adds up the amounts for two conditions?", answer: "SUMIFS" },
  "mark-clv": { check: "So how many months does the average subscriber stay?", answer: "16.67 months" },
};
const keyOf = (p: SpringProblem) => (KEYS[p.id] ? `${KEYS[p.id].check} ${KEYS[p.id].answer}` : "");
const stateOf = (p: SpringProblem, awaitingAnswer = false, over: Partial<LessonState> = {}): LessonState =>
  ({
    plan: planOf(p),
    cur: p.parts.length - 1,
    waiting: false,
    canResume: false,
    problemText: pageText(p),
    workedText: workedText(p),
    awaitingAnswer,
    ...(awaitingAnswer ? { answerKey: keyOf(p) } : {}),
    ...over,
  }) as LessonState;
/** parse()'s view while his check question waits (built as a variable: the extra fields are the contract). */
const awaitCtx = (p: SpringProblem | null) => {
  const ctx = { inLesson: true, awaitingAnswer: true, pendingAsk: false, ...(p ? { answerKey: keyOf(p), problemText: pageText(p) } : {}) };
  return ctx;
};
const lessonCtx = (p: SpringProblem) => {
  const ctx = { inLesson: true, awaitingAnswer: false, pendingAsk: false, problemText: pageText(p) };
  return ctx;
};

const T = { trusted: true };
const NO_NAME = { trusted: false };
const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };
const CHAT: RouteSeen = { kind: "chat" };
const DOWN: RouteSeen = null;
const ROUTES: [string, RouteSeen][] = [["router: lesson/question", Q], ["router: chat", CHAT], ["router down", DOWN]];

// =================================================================================================================
// B1. While his check question waits, an answer needs a real signal
// =================================================================================================================
describe("B1 while he waits on his check question, talk that is not an answer is never graded", () => {
  const NOT_ANSWERS = [
    "let me think", "hold on let me check", "uh let me see", "I'm thinking",
    "I have no idea", "I don't remember", "I forgot", "no clue", "I give up", "stuck",
    "not yet", "I'm not ready", "working on it", "just a sec", "one moment",
    "sorry", "pardon", "sorry what", "cool thanks", "perfect thanks milo", "that makes sense", "I think so", "ok so",
    "slower", "louder", "mom's calling", "pizza tonight", "Jessica", "brb", "I hate accounting",
  ];
  const CONTEXTS = [ACCT, INSC_X, MARK];
  it.each(NOT_ANSWERS)("'%s' is not an answer (parse), on three problems with his check question pending", (t) => {
    for (const p of CONTEXTS) {
      // today: most of these come back { kind: "answer" } and are graded "not quite"
      expect(parse(t, awaitCtx(p)).kind, `${p.id}: ${t}`).not.toBe("answer");
    }
  });
  it.each(NOT_ANSWERS)("'%s' is not an answer (lesson decider), whatever the router says", (t) => {
    for (const p of CONTEXTS)
      for (const [rn, rt] of ROUTES) {
        // today: { do: "answer" } (spokenAnswer takes any short line that is not a question or a control)
        expect(decideLesson(t, stateOf(p, true), rt, NO_NAME).do, `${p.id} / ${rn}: ${t}`).not.toBe("answer");
      }
  });
  it.each(["I don't know", "I give up"])("'%s' while he waits gets help (a hint or a new explanation), never a grade", (t) => {
    for (const p of CONTEXTS) {
      expect(parse(t, awaitCtx(p)).kind, `${p.id}: ${t}`).not.toBe("answer");
      for (const [rn, rt] of ROUTES) {
        // today: "question" (router), "Sorry, I missed that" (down), "leave" (chat), or a graded "not quite"
        expect(["explain_again", "hint"], `${p.id} / ${rn}: ${t}`).toContain(decideLesson(t, stateOf(p, true), rt, NO_NAME).do);
      }
    }
  });

  // ---- guards: what has a real signal still answers ----
  const ANSWERS: [string, SpringProblem | null, RegExp][] = [
    ["mafic", null, /mafic/i], // (no key known: as before)
    ["point six nine", MARK, /point six nine/i],
    ["0.69", MARK, /0\.69/],
    ["C", INSC_X, /^c$/i],
    ["false", ACCT, /false/i],
    ["the second one", INSC_X, /second one/i],
    ["sixteen point six seven months", MARK, /sixteen point six seven/i],
    ["SUMIFS", INSC_X, /sumifs/i],
    ["I got 0.69", MARK, /0\.69/],
    ["it's 2,400 dollars", ACCT, /2,400/],
  ];
  it.each(ANSWERS.map(([t, p, re]) => [t, p?.id ?? "no key", p, re] as const))("guard: '%s' (%s) is still an answer, in parse and the decider", (t, _id, p, re) => {
    const got = parse(t, awaitCtx(p));
    expect(got.kind, t).toBe("answer");
    expect((got as { text?: string }).text ?? "", t).toMatch(re);
    const st = p ? stateOf(p, true) : ({ plan: planLesson({ steps: [{ say: "First.", write: "x" }, { say: "Then.", write: "y" }] }, WHOLE), cur: 0, waiting: false, canResume: false, awaitingAnswer: true } as LessonState);
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
  });
  it("guard: with no check question pending, none of it is an answer", () => {
    for (const t of [...NOT_ANSWERS, ...ANSWERS.map(([s]) => s)]) {
      expect(parse(t, lessonCtx(MARK)).kind, t).not.toBe("answer");
      expect(decideLesson(t, stateOf(MARK, false), Q, NO_NAME).do, t).not.toBe("answer");
    }
  });
});

// =================================================================================================================
// B1b. The wait for an answer: one graded answer, and only after he really asked
// =================================================================================================================
type AwaitEv = { kind: "said"; text: string } | { kind: "graded" } | { kind: "start" };
const awaitingAfter = (LD as unknown as { awaitingAfter?: (prev: boolean, ev: AwaitEv) => boolean }).awaitingAfter;
const needAwaiting = () => {
  // contract: lessonDecider exports awaitingAfter(prev, ev), and App.tsx keeps awaitingAnswer with it (today the
  // wait is worked out inline in App.tsx from "lesson finished + teach + has a check question")
  expect(typeof awaitingAfter, "lessonDecider.awaitingAfter(prev, ev) is exported").toBe("function");
  return awaitingAfter!;
};

describe("B1b the wait for an answer starts only at 'Your turn' and ends after one graded answer", () => {
  it("'Your turn. What do you get?' (and the typed form) starts the wait", () => {
    const f = needAwaiting();
    expect(f(false, { kind: "said", text: "Your turn. What do you get?" })).toBe(true);
    expect(f(false, { kind: "said", text: "Your turn. Give the last part a shot." })).toBe(true);
  });
  it("one graded answer ends it: a second short line after the grade is not graded again", () => {
    const f = needAwaiting();
    let w = f(false, { kind: "said", text: "Your turn. What do you get?" });
    expect(w).toBe(true);
    expect(decideLesson("2400", stateOf(ACCT, w), Q, NO_NAME).do).toBe("answer");
    w = f(w, { kind: "graded" });
    expect(w).toBe(false);
    // what he says back to the grade ("not quite...") is not graded again
    w = f(w, { kind: "said", text: "Not quite. Check how many months of the policy have passed." });
    expect(w).toBe(false);
    expect(decideLesson("2,400", stateOf(ACCT, w), Q, NO_NAME).do).not.toBe("answer");
    expect(parse("sixteen", { inLesson: true, awaitingAnswer: w, pendingAsk: false }).kind).not.toBe("answer");
  });
  it("a section lesson's wrap-up, a problem queue's next line, a do-mode finish and a plain 'That's the move!' never start it", () => {
    const f = needAwaiting();
    for (const text of [
      "That's section 3. Next up, problem 14.",
      "Insurance expense is the part of the policy used up so far.",
      "On to problem 15.",
      "Done! Check it over and you're good.",
      "That's the move!",
    ])
      expect(f(false, { kind: "said", text }), text).toBe(false);
  });
  it("a new lesson starts with no wait", () => {
    const f = needAwaiting();
    expect(f(true, { kind: "start" })).toBe(false);
  });
});

// =================================================================================================================
// S3. A part filled in a teach or hint lesson keeps the lesson's mode
// =================================================================================================================
describe("S3 a missing part in a teach / hint lesson is filled in that mode, not as 'do it for me'", () => {
  const doPart = brain.doPartFromText as unknown as (a: { problem: string; topic: string; part: string; taught: string; mode?: "teach" | "help" | "do" }) => Promise<unknown>;
  const asks = async (mode?: "teach" | "help" | "do") => {
    sent.length = 0;
    await doPart({ problem: pageText(ACCT), topic: "adjusting entries", part: "C", taught: "", ...(mode ? { mode } : {}) });
    expect(sent.length, "one AI request").toBeGreaterThan(0);
    const b = sent[0];
    return { system: JSON.stringify(b.system), all: JSON.stringify({ system: b.system, tools: b.tools, messages: b.messages }) };
  };
  // the do-mode demands: the last step states the final answer / do only part C / give its answer
  const DEMANDS_ANSWER = /the last (?:one|step) states the final answer|end with the final answer|\bdo only part\b|asked you to do\b|give its answer/i;
  const WITHHOLDS = /(?:do not|don't|never|without) (?:state|stating|give|giving|say|saying|reveal|revealing)[^.]{0,40}answer|stop one move before/i;
  const LEAVES_LAST = /(?:last|final) (?:move|step)[^.]{0,80}(?:student|them|they|themselves|their)|(?:student|them|they)[^.]{0,80}(?:last|final) (?:move|step)/i;

  it("teach: the request uses the teach rules (no final answer; the last move is left to the student)", async () => {
    const r = await asks("teach");
    // today: the mode is dropped; the request says "DO ONLY part C ... end with the final answer"
    expect(r.all).not.toMatch(DEMANDS_ANSWER);
    expect(r.system.includes(JSON.stringify(brain.MODE_RULES.teach).slice(1, -1)) || (WITHHOLDS.test(r.system) && LEAVES_LAST.test(r.system)), r.system.slice(0, 400)).toBe(true);
  });
  it("hint: the request uses the hint rules (nudges, not the solution)", async () => {
    const r = await asks("help");
    expect(r.all).not.toMatch(DEMANDS_ANSWER);
    expect(r.system.includes(JSON.stringify(brain.MODE_RULES.help).slice(1, -1)) || /hints?,? not the (?:full )?(?:solution|answer)|(?:do not|don't|never) (?:give|state|solve)[^.]{0,40}(?:answer|solution)/i.test(r.system), r.system.slice(0, 400)).toBe(true);
  });
  it("guard: 'do it for me' (mode do, or no mode) still works the part through to its final answer", async () => {
    for (const m of ["do", undefined] as const) {
      const r = await asks(m);
      expect(r.all, String(m)).toMatch(DEMANDS_ANSWER);
      expect(r.system, String(m)).toMatch(/final answer/i);
    }
  });
});

// =================================================================================================================
// S4. No long silence while a part is filled
// =================================================================================================================
type FillHooks = { say: (text: string) => unknown; mood: (m: string) => void };
const fillAloud = (LP as unknown as { fillAloud?: <T>(label: string, fill: () => Promise<T>, h: FillHooks) => Promise<T> }).fillAloud;
const needFillAloud = () => {
  // contract: lessonParts exports fillAloud(label, fill, { say, mood }); App.tsx's fillPart runs the fill through it
  // (today App.tsx says "Let me work out part C." and then nothing for up to 20 s)
  expect(typeof fillAloud, "lessonParts.fillAloud(label, fill, { say, mood }) is exported").toBe("function");
  return fillAloud!;
};
const later = <T,>() => {
  let done!: (v: T) => void;
  const p = new Promise<T>((r) => (done = r));
  return { p, done };
};
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("S4 while a part is worked out he is never quiet for long", () => {
  it("'Let me work out part C.' right away, the mood is thinking, and 'Still working on it.' by 7 s if it has not come back", async () => {
    const f = needFillAloud();
    vi.useFakeTimers();
    const said: string[] = [];
    const moods: string[] = [];
    const work = later<boolean>();
    const run = f("C", () => work.p, { say: (t) => void said.push(t), mood: (m) => void moods.push(m) });
    await flush();
    expect(said).toEqual(["Let me work out part C."]);
    expect(moods).toContain("thinking");
    await vi.advanceTimersByTimeAsync(7000);
    expect(said.length, said.join(" | ")).toBeGreaterThanOrEqual(2);
    expect(said[1]).toMatch(/^still working on it\.?$/i);
    work.done(true);
    await expect(run).resolves.toBe(true);
  });
  it("guard: a fill back in 3 s says nothing more, and hands back what it got", async () => {
    const f = needFillAloud();
    vi.useFakeTimers();
    const said: string[] = [];
    const work = later<string>();
    const run = f("B", () => work.p, { say: (t) => void said.push(t), mood: () => {} });
    await vi.advanceTimersByTimeAsync(3000);
    work.done("lines");
    await expect(run).resolves.toBe("lines");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(said).toEqual(["Let me work out part B."]);
  });
});

// =================================================================================================================
// Nit. A fill already running is not started again by "next"
// =================================================================================================================
describe("Nit: 'next' while part C is being worked out does not work it out a second time", () => {
  it("one 'Let me work out part C.', one fill, and the newer run says C's lines", async () => {
    const steps = workedSteps(ACCT).filter((s) => s.part !== "c");
    const plan = planOf(ACCT, steps);
    const iC = plan.parts.findIndex((q) => q.label === "C");
    expect(iC).toBe(2);
    const said: string[] = [];
    let fills = 0;
    const gate = later<void>();
    const session = new PartSession(plan, steps, WHOLE, "teach", {
      say: async (t, onChunk) => void (said.push(t), onChunk(0)),
      sleep: async () => {},
      alive: () => true,
      interrupted: () => false,
      hush: () => {},
      flow: () => false,
      onStep: () => {},
      onPart: () => {},
      fillPart: async (p) => {
        fills++;
        said.push(`Let me work out part ${plan.parts[p].label}.`);
        await gate.p;
        if (!plan.parts[p].steps.length)
          for (const say of ["Part c. Earned so far: two months of six.", "Two times 1,600."]) {
            plan.parts[p].steps.push(steps.length);
            steps.push({ part: "c", say, write: say });
          }
        plan.order = plan.parts.flatMap((q) => q.steps);
        return true;
      },
    });
    const first = session.go(iC); // (B ended; "next" lands on C, which has no lines: it is being worked out)
    await flush();
    expect(fills).toBe(1);
    const second = session.go(iC); // "next" again while it is still being worked out
    await flush();
    gate.done();
    const [, end2] = await Promise.all([first, second]);
    // today: the newer run starts its own fill: two "Let me work out part C." and two AI calls
    expect(fills, said.join(" | ")).toBe(1);
    expect(said.filter((t) => t === "Let me work out part C.")).toHaveLength(1);
    expect(said).toContain("Part c. Earned so far: two months of six.");
    expect(end2).toEqual({ end: "waiting", next: iC + 1 });
  });
});

// =================================================================================================================
// S5. Topic-jump false positives
// =================================================================================================================
describe("S5 a value he worked out is a question about this problem, never another problem", () => {
  // [problem, what was said]: N is a worked value (in his lines or a part's answer), not printed on the page
  const WORKED_ASKS: [SpringProblem, string][] = [
    [ACCT_INV, "what about 670"],
    [BANKREC, "what about 791"],
    [INSC_X, "what about 370"],
    [INSC_X, "what about 800"],
    [INSC, "what about 182"],
    [INSC, "what about 47"],
    [INSC, "what about 10"],
    [INSC, "what about 62"],
    [ENTR, "what about 45"],
    [ENTR, "what about 397"],
    [ACCT, "what about 9"],
  ];
  it.each(WORKED_ASKS.map(([p, t]) => [p.id, t, p] as const))("%s: '%s' stays in the lesson", (_id, t, p) => {
    for (const [rn, rt] of ROUTES) {
      // today: "leave" (a number not printed in the problem is taken for another problem)
      expect(decideLesson(t, stateOf(p), rt, T).do, `${rn}: ${t}`).not.toBe("leave");
    }
    expect(parse(t, lessonCtx(p)).kind, t).not.toBe("goto");
  });

  it.each(["3 and 5", "2 or 3", "what about 2 or 3"])("'%s' with no answer pending does not leave ('or' is never a jump; a bare list is not a request)", (t) => {
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(MARK), rt, T).do, `${rn}: ${t}`).not.toBe("leave");
  });
  it.each(["3 and 5", "2 or 3"])("'%s' while he waits on his check question is the answer, in parse and the decider alike", (t) => {
    expect(parse(t, awaitCtx(MARK)).kind, t).toBe("answer");
    for (const [rn, rt] of ROUTES) {
      // today: the decider calls it another problem ("leave") while parse grades it: they disagree
      expect(decideLesson(t, stateOf(MARK, true), rt, NO_NAME).do, `${rn}: ${t}`).toBe("answer");
    }
  });

  // ---- guards: real jumps still leave, with his worked lines known ----
  const JUMPS: [SpringProblem, string][] = [
    [MARK, "what about problem 39"],
    [MARK, "what about question 5"],
    [ENTR, "can we do 13"],
    [ACCT, "do 22 next"],
  ];
  it.each(JUMPS.map(([p, t]) => [p.id, t, p] as const))("guard %s: '%s' still leaves", (_id, t, p) => {
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, stateOf(p), rt, T).do, `${rn}: ${t}`).toBe("leave");
  });
  it("guard: a jump said while he waits is still a jump, not an answer", () => {
    expect(decideLesson("what about problem 39", stateOf(MARK, true), Q, T).do).toBe("leave");
    expect(parse("what about problem 39", awaitCtx(MARK)).kind).not.toBe("answer");
  });
});

// =================================================================================================================
// S6. Topic-jump false negatives
// =================================================================================================================
describe("S6 another problem asked for by a bare number or in words leaves the lesson", () => {
  // 2, 3 and 77 are neither printed in these problems nor worked out in their lessons
  const JUMPS = ["what about two and three", "what about seventy seven", "let's go to 77", "let's move on to 77", "do 77", "try 77", "77 next", "now 77", "and 77?"];
  it.each(JUMPS.flatMap((t) => [MARK, ENTR].map((p) => [p.id, t, p] as const)))("%s: '%s' leaves", (_id, t, p) => {
    for (const [rn, rt] of ROUTES) {
      // today: "question" (router) or "Sorry, I missed that" (router down)
      expect(decideLesson(t, stateOf(p), rt, T).do, `${rn}: ${t}`).toBe("leave");
    }
  });
  it.each(JUMPS)("'%s' in a lesson is not taken by parse for a computer task or an answer (the lesson door reads it)", (t) => {
    // today: "let's go to 77" is a computer task (with the router down he says "Sorry, I missed that")
    expect(["task", "answer", "look", "chain"]).not.toContain(parse(t, lessonCtx(MARK)).kind);
  });
});
