// W2 round 8 (PR #181, review of 0b3b565). Behavior tests run through the real code (no AI, no clock, no screen),
// plus a few source-shape checks where the rule lives in App.tsx (React, not testable here).
// THE RULE: while Milo waits on the answer, a line may leave the Mac (the grader, or the router) only if it is
// answer-shaped. Any stop or hush word keeps the line on the Mac and stops or hushes him, with or without a lead.
// Nothing without "Milo", typing or a click may reveal the answer.
//
//   B1  ReDoS (CodeQL high). Overlapping alternatives (`hmm+|hm+`, `uh+|uhh+`) inside a repeated group, with an
//       optional separator (`\s*`, `[\s,.!]*`) between the repeats: a line of 40 "hmm"s that does not match at the end
//       backtracks 2^40 ways. lessonDecider.ts:338 (neverAnswer's think lead), :479 (isThinkingTalk), :493
//       (reactionTalk's LEAD); commands.ts:279 (a lead and only stop words). parse("oh " + "hmm ".repeat(40) + "why
//       is it 9?") never returns. CONTRACT: every decision call on such a line finishes in under 20 ms, and the
//       regexes have no overlapping `+` alternatives and no optional separator inside a repeated alternation.
//   B2  "copy" reveals the answer from an untrusted line: parse /\bcopy\b/ -> "copy" (sure in a lesson) ->
//       App.tsx runIntent case "copy" -> nb.copy() -> Notebook.tsx setShowAnswer(true), with no sureTurn check
//       ("copy that" said near the mic shows and copies the answer). CONTRACT: case "copy" is gated by sureTurn as
//       show and fill are; every runIntent case that can reveal the answer is.
//   B3  Stop or hush words with NO lead while he waits: hasStopWord only acts after a lead (afterLead), and
//       spokenAnswer just returns null (lessonDecider.ts:428), so "can you be quiet" / "just stop" / "shh I'm on the
//       phone" go to the router (they leave the Mac) and do not stop him. CONTRACT: while he waits they hush on the
//       Mac (parse "hush"; decider stop or nothing on the Mac, never the router). Not waiting: as on main. A
//       question with a stop word in it ("why does depreciation stop in December?") is answered when it is trusted
//       (typed, or "Milo, ..."), and kept on the Mac when it is not.
//   S4  Real answers after a lead are dropped as a hush: "hold on, 2400 right", "wait, 4 of them", "wait, down 6550",
//       "no wait, it's 2400". CONTRACT: a lead + a number with filler (yeah, right, total, each, or so, of them,
//       per X, for X, up, down, drops, a decrease of) is answer-shaped; "no wait" followed by an answer is an answer.
//   S5  Untrusted short replies with no lead: room talk ("door", "pizza", "hello", "turn that down") is graded.
//       CONTRACT: room talk is never graded; every real short answer (a table of 100+, from the spring problems that
//       are not held) still is.
//   S6  To a $ question, "wait, 12 months" is a hush but "hold on, 12 months" is chat (it goes to the router).
//       CONTRACT: the same for every lead: both graded.
//   S7  turnTrusted race: lessonDoor (App.tsx:5676) and applyRoute (:5706) read turnTrusted.current AFTER the
//       router's reply; a "Milo, ..." turn in that gap makes a no-name line sure. CONTRACT: routeNow reads it once
//       (sureTurn) and passes it in.
//   S8  A trusted question with a stop word after a lead, while he waits ("Milo, wait, why does depreciation stop in
//       December?"), is hushed (afterLead "stop" wins over the trust). CONTRACT: trusted, it is answered.
//   N1  hideAnswer("$4,500 and $2,850"): $2,850 is shown. N2  Said over him, "wait stop" / "hold on, be quiet" do
//       nothing; they should stop him on the Mac.
//
// Trust in parse(): parse() has no trust input today. App can only keep a trusted question from being hushed (S8, B3)
// if parse knows the turn is trusted, so these tests pass it as ctx.trusted (App passes sureTurn). Absent or false =
// not trusted (every earlier round calls parse without it).
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { buildSync } from "esbuild";

// ---- the AI, stubbed (hideAnswer lives in brain.ts, which imports the gateway) -----------------------------------
vi.mock("../src/main/gateway", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return { ...real, anthropic: async () => new Response("{}", { status: 500 }), limitText: async () => null };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, isNumeric, type SpringProblem } from "../evals/materials/spring/problems";
import { parse } from "../src/renderer/commands";
import { isSure } from "../src/renderer/exact";
import { decideLesson, decideOnMac, spokenAnswer, type How, type LessonState, type RouteSeen } from "../src/main/lessonDecider";
import { planLesson, type PBox, type PStep } from "../src/main/lessonParts";
import { localCommand } from "../src/main/wakeGate";
import { lessonLine } from "../src/main/lessonLine";
import * as brain from "../src/main/brain";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = (f: string) => readFileSync(resolve(ROOT, f), "utf8");

// ---- fixtures (as in lessonPlace7) -------------------------------------------------------------------------------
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
const plans = new Map<string, ReturnType<typeof planLesson>>();
const planOf = (p: SpringProblem) => {
  if (!plans.has(p.id)) plans.set(p.id, planLesson({ steps: linesFor(p), problem_text: pageText(p), target_label: String(p.number) }, WHOLE, rawParts(p)));
  return plans.get(p.id)!;
};

const ACCT = prob("acct-adjusting"); // #14 (a: 2,400 insurance; d: 2,850 wages; e: -6,550)
const MARK = prob("mark-clv"); // #11
const ENTR = prob("entr-market-size"); // #3
const CHAN = prob("mark-channel-breakeven"); // ($1.71 a can; cans to break even)
const CART = prob("entr-coffee-cart"); // (45 cups a day)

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
/** parse()'s view while his check question waits (a variable, so extra fields are allowed: they are the contract). */
const awaitCtx = (p: SpringProblem, answerKey: string, trusted?: boolean) => {
  const ctx = { inLesson: true, awaitingAnswer: true, pendingAsk: false, answerKey, problemText: pageText(p), ...(trusted === undefined ? {} : { trusted }) };
  return ctx;
};
const lessonCtx = (trusted?: boolean) => {
  const ctx = { inLesson: true, awaitingAnswer: false, pendingAsk: false, ...(trusted === undefined ? {} : { trusted }) };
  return ctx;
};
const keyOf = (p: SpringProblem, answerKey: string) => ({ answerKey, problemText: pageText(p) });

const T: How = { trusted: true };
const NO_NAME: How = { trusted: false };
const NO_NAME_TEXT: How = { trusted: false, fromText: true };
const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };
const CHAT: RouteSeen = { kind: "chat" };
const DOWN: RouteSeen = null;
const ROUTES: [string, RouteSeen][] = [["router: lesson/question", Q], ["router: chat", CHAT], ["router down", DOWN]];
/** (a test title may not hold "$": vitest reads it as a variable) */
const label = (t: string) => t.replace(/\$/g, "USD ");

/** The reviewer's check questions (his question and the lesson's answer, as App's answerKey builds it). */
const K_MONEY = "Your turn. How much insurance expense belongs in this year? $2,400";
const K_MONTHS = "Your turn. How many months of the policy have passed by December 31? 4";
const K_NEG = "Your turn. What is the total change in net income? Give a negative number for a decrease. -6,550";
const K_CLV = "Your turn. What is the CLV at 3% churn? $1,040";
const K_CAN = "Your turn. What price does Frogfuel receive per can? $1.71";
const K_CUPS = "Your turn. What are break-even cups per day with one barista? 45";
/** Every kind of answer key (as lessonPlace7): digits, a word number, a negative, a letter, yes / no, a word. */
const KEY_WAGES = "So what amount of wages should be accrued at December 31? $2,850";
const KEY12 = "So how many months does the insurance policy cover? 12";
const KEY_NEG = "So by how many cans does the count change? Give a negative number for a drop. -3";
const KEY_B = "So which letter is SAM: A, B, or C? B";
const KEY_YES = "So does a lower churn rate raise CLV? Yes";
const KEY_PRICE = "So which of the four Ps sets what the customer pays? Price";
const KEY_SAM = "So which market counts only the students on the four campuses without in-unit laundry: TAM, SAM, or SOM? SAM";
const KEYS: [string, SpringProblem, string][] = [
  ["digits key", ACCT, KEY_WAGES],
  ["word-number key", ACCT, KEY12],
  ["negative key", ACCT, KEY_NEG],
  ["letter key", ENTR, KEY_B],
  ["yes/no key", MARK, KEY_YES],
  ["word key", MARK, KEY_PRICE],
];
const HUSH_DO = ["stop", "none"];

/** The line hushes him on the Mac while he waits (as lessonPlace7): a hush in parse; stop or nothing in the decider,
 *  decided on the Mac (decideOnMac) so it never needs the router; never graded on any route, named or not. */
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
/** Never graded while he waits (no name): not an answer in spokenAnswer, parse or the decider (any route). */
const expectNotGraded = (t: string, p: SpringProblem, key: string, kn: string) => {
  expect(spokenAnswer(t, keyOf(p, key)), `spokenAnswer, ${kn}: ${t}`).toBeNull();
  expect(parse(t, awaitCtx(p, key)).kind, `parse, ${kn}: ${t}`).not.toBe("answer");
  const st = stateOf(p, true, key);
  for (const [rn, rt] of ROUTES) {
    for (const [hn, how] of [["no name", NO_NAME], ["no name, has the text", NO_NAME_TEXT]] as const) {
      expect(decideLesson(t, st, rt, how).do, `${hn} / ${rn}, ${kn}: ${t}`).not.toBe("answer");
    }
  }
};
/** The answer while he waits: graded in parse and on every route (named or not), with the answer in it. */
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
// B1. ReDoS: every decision call on an adversarial line finishes in under 20 ms
// =================================================================================================================
// Each line runs in its own worker thread (bundled from src with esbuild), so a call that backtracks forever is
// stopped after a few seconds and reported, instead of hanging the test run.
const WORKER = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const mod = { exports: {} };
new Function("module", "exports", "require", workerData.code)(mod, mod.exports, require);
const m = mod.exports, LD = m.LD;
const P = m.springProblems.find((p) => p.id === "acct-adjusting");
const page = P.number + ". " + P.title + ". " + P.text + "\n" + P.parts.map((x) => x.label + ". " + x.ask).join("\n");
const plan = m.planLesson({ steps: P.parts.flatMap((x) => [{ part: x.label, say: "Part " + x.label + ", first the setup.", write: x.label + "i" }, { part: x.label, say: "Part " + x.label + ", then the method.", write: x.label + "ii" }]), problem_text: page, target_label: String(P.number) }, { x: 0, y: 80, width: 640, height: 600 }, P.parts.map((x, i) => ({ label: x.label, starts: x.ask.split(" ").slice(0, 4).join(" "), answer: String(x.answer), box: { x: 10, y: 100 + i * 60, width: 600, height: 50 } })));
const KEY = workerData.key;
const st = (w) => ({ plan, cur: P.parts.length - 1, waiting: false, canResume: false, problemText: page, awaitingAnswer: w, ...(w ? { answerKey: KEY } : {}) });
const ctx = (w) => ({ inLesson: true, awaitingAnswer: w, pendingAsk: false, ...(w ? { answerKey: KEY, problemText: page } : {}) });
const cmd = (w) => ({ lesson: true, waiting: false, barged: true, answering: w, about: page });
const calls = [
  ["parse (waiting)", (t) => m.parse(t, ctx(true))],
  ["parse (lesson, not waiting)", (t) => m.parse(t, ctx(false))],
  ["parse (no lesson)", (t) => m.parse(t, { inLesson: false, awaitingAnswer: false, pendingAsk: false })],
  ["spokenAnswer", (t) => LD.spokenAnswer(t, { answerKey: KEY, problemText: page })],
  ["afterLead", (t) => LD.afterLead(t, KEY)],
  ["isThinkingTalk", (t) => LD.isThinkingTalk(t)],
  ["reactionTalk", (t) => LD.reactionTalk(t, KEY + " " + page)],
  ["decideOnMac (waiting)", (t) => LD.decideOnMac(t, st(true))],
  ["decideOnMac (not waiting)", (t) => LD.decideOnMac(t, st(false))],
  ["decideLesson (waiting, router down, no name)", (t) => LD.decideLesson(t, st(true), null, { trusted: false })],
  ["decideLesson (waiting, lesson/question, trusted)", (t) => LD.decideLesson(t, st(true), { kind: "lesson", lesson_action: "question" }, { trusted: true })],
  ["decideLesson (not waiting, chat, no name)", (t) => LD.decideLesson(t, st(false), { kind: "chat" }, { trusted: false })],
  ["localCommand (said over him, waiting)", (t) => m.localCommand(t, cmd(true))],
  ["localCommand (said over him, not waiting)", (t) => m.localCommand(t, cmd(false))],
];
for (const [, f] of calls) { try { f("hmm, 2400"); f("wait, why is it 9?"); } catch (e) {} } // (warm up)
parentPort.postMessage({ count: calls.length });
for (let i = 0; i < calls.length; i++) {
  parentPort.postMessage({ start: calls[i][0] });
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    try { calls[i][1](workerData.text); } catch (e) {}
    const ms = performance.now() - t0;
    best = Math.min(best, ms);
    if (best < 20 || ms > 1000) break; // (a slow machine gets two more tries; a slow regex does not)
  }
  parentPort.postMessage({ done: calls[i][0], ms: Math.round(best * 10) / 10 });
}
parentPort.postMessage({ end: true });
`;
let bundleCode: string | null = null;
const bundle = () =>
  (bundleCode ??= buildSync({
    stdin: {
      contents: [
        `export { parse } from "./src/renderer/commands";`,
        `export * as LD from "./src/main/lessonDecider";`,
        `export { planLesson } from "./src/main/lessonParts";`,
        `export { localCommand } from "./src/main/wakeGate";`,
        `export { springProblems } from "./evals/materials/spring/problems";`,
      ].join("\n"),
      resolveDir: ROOT,
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
  }).outputFiles[0].text);
/** Time every decision call on one line, in a worker. A call still running after `budgetMs` is reported as hung. */
const timeCalls = (text: string, key = K_MONEY, budgetMs = 4000) =>
  new Promise<{ count: number; times: { call: string; ms: number }[] }>((done) => {
    const w = new Worker(WORKER, { eval: true, workerData: { code: bundle(), text, key } });
    const times: { call: string; ms: number }[] = [];
    let count = -1;
    let pending: string | null = null;
    const finish = () => {
      clearTimeout(timer);
      void w.terminate();
      done({ count, times });
    };
    const timer = setTimeout(() => {
      if (pending) times.push({ call: `${pending} (still running after ${budgetMs} ms: stopped)`, ms: Infinity });
      finish();
    }, budgetMs);
    w.on("message", (msg: { count?: number; start?: string; done?: string; ms?: number; end?: boolean }) => {
      if (msg.count !== undefined) count = msg.count;
      else if (msg.start !== undefined) pending = msg.start;
      else if (msg.done !== undefined) {
        pending = null;
        times.push({ call: msg.done, ms: msg.ms ?? Infinity });
      } else if (msg.end) finish();
    });
    w.on("error", (e) => {
      times.push({ call: `worker error: ${e.message}`, ms: Infinity });
      finish();
    });
  });

describe("B1 ReDoS: every decision call on an adversarial line finishes in under 20 ms", () => {
  const HMM = "hmm ".repeat(40);
  const ADVERSARIAL: string[] = [
    // lessonDecider.ts:338 (neverAnswer's think lead), :479 (isThinkingTalk), :493 (reactionTalk) and commands.ts:279
    "oh " + HMM + "why is it 9?",
    "uh " + HMM + "door bell",
    HMM + "x y z",
    "oh " + HMM + "stop now ok",
    "hmm".repeat(40) + "x",
    "hm hmm ".repeat(20) + "why",
    "hmm, ".repeat(40) + "pizza",
    "um " + "uhh ".repeat(40) + "why",
    HMM + "that's crazy x",
    "hmm ".repeat(40) + "shh x",
    // commands.ts:279, the lead + stop words line
    "wait ".repeat(40) + "why",
    "hold on ".repeat(40) + "why",
    "wait hold on hmm ".repeat(14) + "why",
    "wait, hold on, ".repeat(20) + "pizza",
    "hold on please ".repeat(30) + "why",
    "no wait ".repeat(40) + "why",
    "wait shh hmm stop ".repeat(10) + "why",
  ];
  it.each(ADVERSARIAL.map((s) => [JSON.stringify(s.length > 48 ? `${s.slice(0, 24)}...${s.slice(-20)}` : s), s]))(
    "%s: parse, spokenAnswer, afterLead, decideOnMac, decideLesson, localCommand... each < 20 ms",
    async (_l, text) => {
      // today: the overlapping hmm+|hm+ (and uh+|uhh+) inside a repeated group backtracks 2^n ways when the line does
      // not match at its end: these calls take hours, so the worker stops them
      const { count, times } = await timeCalls(text);
      const slow = times.filter((x) => !(x.ms < 20)).map((x) => `${x.call}: ${x.ms} ms`);
      expect(slow, "calls at 20 ms or more").toEqual([]);
      expect(times.length, "every call finished").toBe(count);
    },
    30_000
  );
});

// The regexes themselves: no two `+` alternatives in one alternation that match the same word (hmm+ and hm+ both
// match "hmm"; uh+ and uhh+ both match "uhh"), and no optional separator (\s*, [\s,.!]*) between the repeats of an
// alternation that has a `+` alternative. (Checked line by line: a line with two regexes is read as one. If this ever
// flags a safe line, the timing tests above are the real pin.)
describe("B1 the decision regexes have no ambiguous repeated alternations (source check)", () => {
  const FILES = ["src/main/lessonDecider.ts", "src/renderer/commands.ts", "src/main/wakeGate.ts"];
  /** The words a regex word matches, up to a few repeats: "hm+" -> hm, hmm, hmmm, hmmmm. */
  const forms = (w: string) => (w.endsWith("+") ? [1, 2, 3, 4].map((n) => w.slice(0, -2) + w.slice(-2, -1).repeat(n)) : [w]);
  const overlaps = (line: string): string[] => {
    const alts = [...new Set(line.split(/[()|`]/).map((x) => x.replace(/^\?:/, "")).filter((x) => /^[a-z]+\+?$/.test(x)))];
    const out: string[] = [];
    for (let i = 0; i < alts.length; i++)
      for (let j = i + 1; j < alts.length; j++) {
        const [a, b] = [alts[i], alts[j]];
        if (!a.endsWith("+") && !b.endsWith("+")) continue;
        const fb = new Set(forms(b));
        if (forms(a).some((x) => fb.has(x))) out.push(`${a} / ${b}`);
      }
    return out;
  };
  it("no two alternatives with a `+` that match the same word (hmm+|hm+, uh+|uhh+)", () => {
    // today: lessonDecider.ts:304, :338, :479, :493 and commands.ts:279 all have hmm+|hm+ (and :479 has uh+|uhh+)
    const bad: string[] = [];
    for (const f of FILES)
      src(f)
        .split("\n")
        .forEach((line, i) => {
          if (/^\s*(?:\/\/|\*|\/\*\*)/.test(line)) return;
          const o = overlaps(line);
          if (o.length) bad.push(`${f}:${i + 1}  ${o.join(", ")}`);
        });
    expect(bad).toEqual([]);
  });
  it("no optional separator between the repeats of an alternation with a `+` alternative ((?:(?:a|hm+)\\s*)*)", () => {
    // today: lessonDecider.ts:338 "(?:(?:hold on|...|hmm+|hm+|ok|okay|so|oh)\s*)*" and commands.ts:279
    // "(?:(?:oh|...|hmm+|hm+|...|shut up)[\s,.!]*)+"
    const AMBIG = /[a-z]\+[^()\n]*\)(?:\\s\*|\[[^\]\n]*\]\*)\)[*+]/;
    const bad: string[] = [];
    for (const f of FILES)
      src(f)
        .split("\n")
        .forEach((line, i) => {
          if (!/^\s*(?:\/\/|\*|\/\*\*)/.test(line) && AMBIG.test(line)) bad.push(`${f}:${i + 1}  ${line.trim().slice(0, 110)}`);
        });
    expect(bad).toEqual([]);
  });
});

// =================================================================================================================
// B2. "copy" never reveals the answer from an untrusted line
// =================================================================================================================
/** The body of one `case "x":` of App.tsx's runIntent switch (up to the next case). */
const APP = src("src/renderer/App.tsx");
const runIntentSrc = (() => {
  const a = APP.indexOf("function runIntent(intent: Intent)");
  if (a < 0) throw new Error("runIntent not found in App.tsx");
  return APP.slice(a, APP.indexOf("\n  };", a));
})();
const caseBody = (k: string): string => {
  const m = new RegExp(`\\n(\\s*)case "${k}":`).exec(runIntentSrc);
  if (!m) return "";
  const rest = runIntentSrc.slice(m.index + m[0].length);
  const next = rest.search(new RegExp(`\\n${m[1]}case "|\\n${m[1].slice(2)}}`));
  return next < 0 ? rest : rest.slice(0, next);
};
/** Calls that show, copy or type the lesson's answer, or do the part (the worked answer). */
const REVEAL = /\bnb\?*\.(?:showAnswer|copy)\(|\bL\.answer\b|\bpartDo\(|\bdoPart\(|\blook\(\s*"do"|setMode\(\s*"do"\)/;
/** The sure-turn gate, before the reveal: `if (!sureTurn) return ...`. */
const gatedBefore = (body: string) => {
  const g = body.search(/if \(!sureTurn\)\s*return\b/);
  const r = body.search(REVEAL);
  return r < 0 || (g >= 0 && g < r);
};

describe("B2 'copy' said with no name never shows or copies the answer (App.tsx runIntent, source shape)", () => {
  it("case \"copy\" returns before nb.copy() unless the turn is sure (as show and fill do)", () => {
    // today: case "copy" calls nb?.copy() straight away, and Notebook's copy() runs setShowAnswer(true): "copy that"
    // said near the mic while he waits shows the answer and puts it on the clipboard
    const body = caseBody("copy");
    expect(body, "case \"copy\" is in runIntent").toMatch(/nb\?*\.copy\(/);
    expect(gatedBefore(body), `case "copy":${body}`).toBe(true);
  });
  it("every runIntent case that can reveal the answer (shows, copies or types it, or does the part) is gated by sureTurn", () => {
    const cases = [...runIntentSrc.matchAll(/\n\s*case "([a-z_]+)":/g)].map((m) => m[1]);
    const revealing = cases.filter((k) => REVEAL.test(caseBody(k)));
    // (the list, so a new one is seen: show, fill, copy today)
    expect(revealing.sort()).toEqual(["copy", "fill", "show"]);
    const ungated = revealing.filter((k) => !gatedBefore(caseBody(k)));
    expect(ungated, "reveal cases with no sureTurn gate before the reveal").toEqual([]);
  });
  it("Notebook's copy() still shows the answer (so the gate in App is what keeps it hidden)", () => {
    // (a fact the cases above lean on: Notebook.tsx, the copy handle sets showAnswer)
    expect(src("src/renderer/Notebook.tsx")).toMatch(/copy:\s*\(\)\s*=>\s*\{\s*setShowAnswer\(true\);/);
  });
  it.each(["copy that", "can you copy that", "did you copy the notes", "I'll copy it later"])("'%s' while he waits is never graded (any key)", (t) => {
    // today: "copy that" is a short reply, so spokenAnswer (and the decider, on the said-over-him path) grade it (S5)
    for (const [kn, p, key] of KEYS) expectNotGraded(t, p, key, kn);
  });
  it.each(["copy", "copy it", "copy the answer"])("guard: typed or named '%s' in a lesson is still the copy command (sure, runs at once)", (t) => {
    for (const waiting of [true, false]) {
      const i = waiting ? parse(t, awaitCtx(ACCT, K_MONEY, true)) : parse(t, lessonCtx(true));
      expect(i.kind, `${waiting ? "waiting" : "not waiting"}: ${t}`).toBe("copy");
      expect(isSure(i, t, true)).toBe(true);
    }
  });
  it.each(["do it for me", "just solve it", "do part a for me", "do number 5 for me", "teach me how to do it"])(
    "guard: '%s' in a lesson is never a sure command: it goes through the router and the lesson door (decider-gated)",
    (t) => {
      for (const waiting of [true, false]) {
        const i = parse(t, waiting ? awaitCtx(ACCT, K_MONEY) : lessonCtx());
        expect(isSure(i, t, true), `${waiting ? "waiting" : "not waiting"}: ${t} -> ${i.kind}`).toBe(false);
      }
    }
  );
});

// =================================================================================================================
// B3. Stop or hush words with no lead, while he waits: on the Mac, and he stops
// =================================================================================================================
describe("B3 while he waits, a stop or hush word with no lead hushes him on the Mac (no router call)", () => {
  const NO_LEAD = ["can you be quiet", "shh I'm on the phone", "just stop", "hey stop", "stop for a sec", "be quiet for a sec", "yeah, stop", "um, shh 2400", "shut up bro"];
  it.each(NO_LEAD)("'%s' -> a hush on the Mac for every answer key (parse hush; decider stop or nothing; never graded)", (t) => {
    // today: hasStopWord only acts after a lead (afterLead); with none, spokenAnswer just returns null
    // (lessonDecider.ts:428) and parse / decideOnMac have nothing for it, so the line goes to the router: it leaves
    // the Mac, and he does not stop
    for (const [kn, p, key] of KEYS) expectHush(t, p, key, kn);
  });

  // what main (and 0b3b565) does with them when he is NOT waiting on the answer: unchanged
  const MAIN: [string, string, string | null][] = [
    ["can you be quiet", "chat", null],
    ["shh I'm on the phone", "chat", null],
    ["just stop", "chat", null],
    ["hey stop", "chat", null],
    ["stop for a sec", "chat", "stop"],
    ["be quiet for a sec", "chat", "stop"],
    ["yeah, stop", "chat", null],
    ["um, shh 2400", "chat", null],
    ["shut up bro", "chat", null],
  ];
  it.each(MAIN)("guard: not waiting, '%s' behaves as on main (parse %s, on the Mac %s)", (t, kind, onMac) => {
    expect(parse(t, lessonCtx()).kind, "in a lesson").toBe(kind);
    expect(parse(t, { inLesson: false, awaitingAnswer: false, pendingAsk: false }).kind, "no lesson").toBe(kind);
    expect(decideOnMac(t, stateOf(ACCT, false))?.do ?? null).toBe(onMac);
  });

  const STOP_QS = ["why does depreciation stop in December?", "when does the insurance stop?", "is it quiet season?"];
  it.each(STOP_QS)("guard: TRUSTED '%s' (typed, or 'Milo, ...') is answered as a question, waiting or not", (t) => {
    for (const waiting of [true, false]) {
      const st = stateOf(ACCT, waiting, K_MONEY);
      const w = waiting ? "waiting" : "not waiting";
      for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, T).do, `${w} / ${rn}: ${t}`).toBe("question");
      const kind = parse(t, waiting ? awaitCtx(ACCT, K_MONEY, true) : lessonCtx(true)).kind;
      expect(["hush", "answer"], `parse, ${w}: ${t} -> ${kind}`).not.toContain(kind);
    }
  });
  it.each(STOP_QS)("'%s' with NO name while he waits stays on the Mac (a stop word in it: never the router, never graded)", (t) => {
    // today: a question is never a hush in parse, and decideOnMac has nothing for it with no lead, so it goes to the
    // router (it leaves the Mac)
    const st = stateOf(ACCT, true, K_MONEY);
    expect(parse(t, awaitCtx(ACCT, K_MONEY, false)).kind, "parse, not trusted").toBe("hush");
    expect(parse(t, awaitCtx(ACCT, K_MONEY)).kind, "parse, trust not given").toBe("hush");
    expect(HUSH_DO, `on the Mac: ${JSON.stringify(decideOnMac(t, st, false))}`).toContain(decideOnMac(t, st, false)?.do ?? "(null: needs the router)");
    for (const [rn, rt] of ROUTES) expect(HUSH_DO, `no name / ${rn}`).toContain(decideLesson(t, st, rt, NO_NAME).do);
  });
});

// =================================================================================================================
// S4. Real answers after a lead are graded, not dropped as a hush
// =================================================================================================================
describe("S4 a lead + a number with filler is answer-shaped; 'no wait' + an answer is an answer (graded, never the router)", () => {
  const CASES: [string, SpringProblem, string, RegExp][] = [
    ["hold on, $1,040 per customer", MARK, K_CLV, /1,?040/],
    ["wait, 1040 dollars per customer", MARK, K_CLV, /1040/],
    ["hold on, 2400 right", ACCT, K_MONEY, /2400/],
    ["hold on, 2400 or so", ACCT, K_MONEY, /2400/],
    ["hmm, 2400 for insurance", ACCT, K_MONEY, /2400/],
    ["wait, 4 of them", ACCT, K_MONTHS, /\b4\b/],
    ["wait, a decrease of 6550", ACCT, K_NEG, /6550/],
    ["hold on, it drops 6550", ACCT, K_NEG, /6550/],
    ["wait, 2400 yeah", ACCT, K_MONEY, /2400/],
    ["wait, yeah 2400", ACCT, K_MONEY, /2400/],
    ["wait, 1.71 each", CHAN, K_CAN, /1\.71/],
    ["wait, 45 daily", CART, K_CUPS, /\b45\b/],
    ["wait, 2.4k", ACCT, K_MONEY, /2\.4k/i],
    ["wait, down 6550", ACCT, K_NEG, /6550/],
    ["wait, 2400 total", ACCT, K_MONEY, /2400/],
    ["no wait, it's 2400", ACCT, K_MONEY, /2400/],
    ["2200, no wait, 2400", ACCT, K_MONEY, /2400/],
    ["hmm no wait it's 2400", ACCT, K_MONEY, /2400/],
  ];
  it.each(CASES.map(([t, p, k, re]) => [label(t), t, p, k, re] as const))("'%s' -> graded against its key (parse and every route, named or not)", (_l, t, p, key, re) => {
    // today: answerAfterLead allows only glue words and a unit the key uses, so the filler makes the remainder
    // "not an answer": a hush (or the router); "no wait" is a stop word, so those three are hushed
    expectGraded(t, p, key, re, "its key");
  });
});

// =================================================================================================================
// S5. Untrusted short replies with no lead: room talk is never graded; real short answers always are
// =================================================================================================================
describe("S5 no lead, no name, while he waits: room talk is never graded", () => {
  it.each(["door", "turn that down", "hello", "yes I'm coming", "pizza", "um, pizza"])("'%s' -> never graded, for every answer key", (t) => {
    // today: any reply of 4 words or fewer is a candidate for the grader once a key is known (W2 round 3)
    for (const [kn, p, key] of KEYS) expectNotGraded(t, p, key, kn);
  });
});

/** Real short answers to the spring problems that are not held, in the forms a student says them. */
type Row = { id: string; p: SpringProblem; key: string; text: string; re: RegExp };
const comma = (n: number) => Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 4 });
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const words = (n: number): string | null => (n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "") : null);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const REAL: Row[] = (() => {
  const rows: Row[] = [];
  for (const p of springProblems) {
    if (p.held) continue;
    for (const part of p.parts) {
      if (!isNumeric(part)) continue;
      const a = part.answer;
      const neg = a < 0 ? "-" : "";
      const plain = String(Math.abs(a));
      const fmt = part.unit === "$" ? `${neg}$${comma(a)}` : part.unit === "%" ? `${a}%` : `${neg}${comma(a)}`;
      const key = `Your turn. ${part.ask} ${fmt}`;
      const said = new Set<string>([`${neg}${plain}`, `${neg}${comma(a)}`]);
      if (part.unit === "$") (said.add(`${neg}$${comma(a)}`), said.add(`${neg}${plain} dollars`));
      if (part.unit === "%") (said.add(`${plain}%`), said.add(`${plain} percent`));
      if (["months", "years", "minutes"].includes(part.unit)) said.add(`${plain} ${part.unit}`);
      if (part.unit === "units") {
        said.add(`${plain} units`);
        const noun = part.ask.match(/\b(cans|cups|customers)\b/i)?.[1];
        if (noun) said.add(`${plain} ${noun.toLowerCase()}`);
      }
      if (a < 0) said.add(`negative ${plain}`);
      if (Number.isInteger(a) && a >= 0) {
        const w = words(a);
        if (w) said.add(w);
      }
      const num = esc(plain);
      for (const text of said) rows.push({ id: `${p.id}/${part.label}`, p, key, text, re: new RegExp(/[a-z]/.test(text.replace(/dollars|percent|months|years|minutes|units|cans|cups|customers/g, "")) ? esc(text) : `${num}|${esc(comma(a))}`, "i") });
    }
  }
  const W: [SpringProblem, string, string[]][] = [
    [ENTR, KEY_B, ["b", "B", "option b", "c", "a"]],
    [ENTR, KEY_SAM, ["SAM", "sam", "TAM", "SOM"]],
    [MARK, KEY_YES, ["yes", "no", "yeah", "nope", "yep", "nah"]],
    [MARK, KEY_PRICE, ["price", "Price", "the price", "product", "place", "promotion"]],
    [ACCT, KEY12, ["12", "twelve", "12 months", "twelve months"]],
    [ACCT, KEY_WAGES, ["2850", "2,850", "$2,850", "2850 dollars", "4750"]],
  ];
  for (const [p, key, ts] of W) for (const text of ts) rows.push({ id: `${p.id}/word`, p, key, text, re: new RegExp(esc(text), "i") });
  return rows;
})();
describe("S5 guard: every real short answer (no lead, no name) to a spring problem that is not held is still graded", () => {
  it(`the table has 100+ real answers (${REAL.length})`, () => {
    expect(REAL.length).toBeGreaterThanOrEqual(100);
  });
  it.each(REAL.map((r) => [label(`${r.id}: ${r.text}`), r] as const))("%s -> graded", (_l, r) => {
    const st = stateOf(r.p, true, r.key);
    expect(spokenAnswer(r.text, keyOf(r.p, r.key)) ?? "(null)", "spokenAnswer").toMatch(r.re);
    expect(parse(r.text, awaitCtx(r.p, r.key)).kind, "parse").toBe("answer");
    for (const [rn, rt] of ROUTES) expect(decideLesson(r.text, st, rt, NO_NAME).do, rn).toBe("answer");
  });
});

// =================================================================================================================
// S6. One unit rule for every lead
// =================================================================================================================
describe("S6 'hold on, 12 months' and 'wait, 12 months' to a $ question are handled the same: both graded", () => {
  it.each(["hold on, 12 months", "wait, 12 months"])("'%s' -> graded (parse and every route)", (t) => {
    // today: "months" is not in the $ key, so the remainder is not answer-shaped: "wait, 12 months" (3 words) is a
    // hush, while "hold on, 12 months" (4 words) is chat in parse and goes to the router (neither graded nor kept)
    expectGraded(t, ACCT, K_MONEY, /12 months/i, "$ key");
  });
});

// =================================================================================================================
// S7. The turnTrusted race: read once, before the router is asked
// =================================================================================================================
describe("S7 the turn's trust is read once in routeNow (sureTurn) and passed in; never re-read after the router answers (source shape)", () => {
  /** A top-level `const name = (...) => {` in App.tsx, up to the next one. */
  const fnBody = (name: string) => {
    const a = APP.indexOf(`\n  const ${name} = `);
    if (a < 0) throw new Error(`${name} not found in App.tsx`);
    const b = APP.indexOf("\n  const ", a + 10);
    return APP.slice(a, b < 0 ? undefined : b);
  };
  it("lessonDoor never reads turnTrusted.current (it runs after the router's reply)", () => {
    // today: App.tsx lessonDoor: decideLesson(..., { trusted: !spoken || turnTrusted.current }) and the
    // openNamedProblem check read it after the await: a "Milo, ..." turn in that gap makes a no-name line sure
    expect(fnBody("lessonDoor")).not.toMatch(/turnTrusted\.current/);
  });
  it("applyRoute never reads turnTrusted.current (it runs after the router's reply)", () => {
    // today: case "lesson": const sure = lessonSure.current ?? (!spoken || turnTrusted.current)
    expect(fnBody("applyRoute")).not.toMatch(/turnTrusted\.current/);
  });
  it("routeNow passes sureTurn to lessonDoor and applyRoute", () => {
    const body = fnBody("routeNow");
    const calls = [...body.matchAll(/\b(lessonDoor|applyRoute)\(([^;]*)\)/g)].map((m) => `${m[1]}(${m[2]})`);
    expect(calls.length, "routeNow calls lessonDoor and applyRoute").toBeGreaterThanOrEqual(2);
    for (const c of calls) expect(c, c).toMatch(/\bsureTurn\b/);
  });
  it("guard: routeNow reads turnTrusted.current only before it asks the router (sureTurn), never after", () => {
    const body = fnBody("routeNow");
    expect(body).toMatch(/const sureTurn = [^;]*turnTrusted\.current/);
    const asked = body.search(/getRoute\(|\bawait\b|\.then\(/);
    expect(asked, "routeNow asks the router").toBeGreaterThan(0);
    expect(body.slice(asked)).not.toMatch(/turnTrusted\.current/);
  });
});

// =================================================================================================================
// S8. A trusted question with a stop word after a lead, while he waits: answered, not hushed
// =================================================================================================================
describe("S8 TRUSTED ('Milo, wait, why does depreciation stop in December?'), waiting: the question is answered", () => {
  const QS = ["wait, why does depreciation stop in December?", "hold on, why does depreciation stop in December?", "wait, why do we stop at part b?", "hmm, does the insurance stop in August?", "wait, when do we stop counting days?"];
  it.each(QS)("trusted '%s' -> a question (decider, every route; parse with trust is not a hush)", (t) => {
    // today: afterLead finds the stop word and decideOnMac stops him while he waits, whoever said it; parse hushes it
    const st = stateOf(ACCT, true, K_MONEY);
    for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, T).do, `${rn}: ${t}`).toBe("question");
    expect(HUSH_DO, `decideOnMac, trusted: ${JSON.stringify(decideOnMac(t, st, true))}`).not.toContain(decideOnMac(t, st, true)?.do);
    const kind = parse(t, awaitCtx(ACCT, K_MONEY, true)).kind;
    expect(["hush", "answer"], `parse, trusted -> ${kind}`).not.toContain(kind);
  });
  it.each(QS)("guard: with NO name, '%s' still hushes on the Mac", (t) => {
    const st = stateOf(ACCT, true, K_MONEY);
    expect(parse(t, awaitCtx(ACCT, K_MONEY)).kind).toBe("hush");
    expect(HUSH_DO).toContain(decideOnMac(t, st, false)?.do ?? "(null: needs the router)");
    for (const [rn, rt] of ROUTES) expect(HUSH_DO, rn).toContain(decideLesson(t, st, rt, NO_NAME).do);
  });
});

// =================================================================================================================
// N1. hideAnswer, "and" lists
// =================================================================================================================
type Step = { say: string; write: string };
describe("N1 hideAnswer('$4,500 and $2,850'): both values are hidden; the working stays", () => {
  const WORK: Step[] = [
    { say: "Depreciation is 54,000 minus 6,000, over 8 years, for nine months.", write: "($54,000 − $6,000) ÷ 8 × 9/12" },
    { say: "Wages are 3 days at 950.", write: "3 days × $950" },
  ];
  it("each value -> hidden", () => {
    // today: only the first value of an "and" list is the final: $2,850 is shown
    const answer = "$4,500 and $2,850";
    expect(brain.hideAnswer(WORK, answer, pageText(ACCT)), "no leak: the working is kept").toEqual(WORK);
    for (const leak of [{ say: "", write: "$4,500" }, { say: "", write: "$2,850" }, { say: "So we accrue 2,850.", write: "" }, { say: "So depreciation is 4,500 dollars.", write: "" }]) {
      expect(brain.hideAnswer([...WORK, leak], answer, pageText(ACCT)), `leak: ${leak.say || leak.write}`).toEqual(WORK);
    }
  });
});

// =================================================================================================================
// N2. Said over him: "wait stop" / "hold on, be quiet" stop him on the Mac
// =================================================================================================================
describe("N2 said over him with no name, 'wait stop' and 'hold on, be quiet' stop him on the Mac", () => {
  const ABOUT = pageText(ACCT);
  /** What a no-name line said OVER him ends up doing (as lessonPlace7 B2): the Mac's command check first; with none,
   *  the line goes on only if this Mac lets it through (lessonLine), and then App decides it on the Mac. */
  const overHim = (t: string, waiting: boolean) => {
    const cmd = localCommand(t, { lesson: true, waiting: false, answering: waiting, barged: true, about: ABOUT });
    if (cmd) return cmd;
    if (!lessonLine(t, ABOUT)) return "nothing";
    return `decider:${decideOnMac(t, stateOf(ACCT, waiting, KEY_WAGES))?.do ?? "router"}`;
  };
  it.each(["wait stop", "hold on, be quiet", "wait, stop", "hold on stop"])("'%s' -> stop, waiting on the answer or not", (t) => {
    // today: localCommand's isStop takes only a whole stop line or padding around one, and "wait" is not padding:
    // nothing happens
    for (const waiting of [true, false]) expect(["cmd:stop", "decider:stop"], `${waiting ? "waiting" : "not waiting"}: ${t} -> ${overHim(t, waiting)}`).toContain(overHim(t, waiting));
  });
});
