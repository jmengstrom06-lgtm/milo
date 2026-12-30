// W2 round 9 (PR #181, review of 39a6bf3). Behavior tests run through the real code (no AI, no clock, no screen), the
// real Ears fed fake sound, and source-shape checks where the rule lives in App.tsx (React, not testable here).
// THE RULE: while Milo waits on the answer, a line may leave the Mac only if it is answer-shaped. Stop words keep a
// line on the Mac unless the line is trusted. Nothing without "Milo", typing or a click may reveal the answer.
// AND: nothing is dropped silently. A trusted or typed answer is always graded.
//
//   B1  Trusted and typed answers are swallowed by roomReply. spokenAnswer calls roomTalk (lessonDecider.ts:522 and
//       :532), and roomTalk calls roomReply (:391-393), whoever said the line; parse() reads answers through
//       spokenAnswer, so ctx.trusted changes nothing there. Only decideOnMac skips roomReply for a trusted line (:615).
//       Typed "no, it loses money" to "Is pushing from 58 to 70 cups a day a good idea? No" is chat (it was graded on
//       0b3b565); typed "phone" / "mail" / "delivery" to a channel question are never graded.
//       CONTRACT: a trusted line (typed, or "Milo, ...") never goes through the room-talk check: every yes/no + reason
//       answer that 0b3b565 graded is graded again (parse and the decider, every route). With no name, in the follow
//       window while he waits, such a line is never dropped in silence: it is graded (its words are the problem's), or
//       he says one short line on the Mac that asks for the answer with his name (decideOnMac -> say, with "Milo" in
//       it, and App says it). It never goes to the router.
//   B2  The trust race moved one async hop earlier: routeRef chains resolveAndRoute, which awaits convo.resolve, and
//       only then routeNow reads turnTrusted.current (App.tsx:4644-4659, :4814). Meanwhile the next line's handle sets
//       turnTrusted (:6276-6281), and so does trustNow for typed lines and clicks (:706). handle itself reads it after
//       its await (stt) in parse (:6527); heardRef (:6559) calls handle with no queue; the "Got it" card's runPending
//       calls routeRef with no trust (:6617), so routeRef reads it whenever the card runs.
//       CONTRACT: `sure` is captured when the line is accepted (routeRef reads it at entry, before the turn chain;
//       handle has its own push-to-talk / "Milo" flags) and passed through turnChain, resolveAndRoute and routeNow,
//       and kept by the card for runPending. After any await on these paths the live turnTrusted is never used until
//       the line's own captured value has been written back into it (or is passed in). (Source shape, both
//       directions. Earlier tests pin some of these lines as written, so "written back" is the way through for them:
//       quit.test.ts:266 routeRef's signature, lessonWiring.test.ts:145 and :418, listenFlow.test.ts:402,
//       localRoute.test.ts:219, lessonPlace8 S7.)
//   B3  In push-to-talk voice lessons, a mic Milo reopened himself counts as trusted: listen() opens the ears in "once"
//       mode (App.tsx:946-968), the ears report pushToTalk = (mode === "once") (ears.ts:1394, :1502, :618), and handle
//       treats that as trusted (App.tsx:6276). Milo reopens it himself after "Your turn" (:1619), after a graded answer
//       (:1890, :1911) and after his give-up line (:7624).
//       CONTRACT: Ears.setMode("once", { auto: true }) = Milo reopened it. Lines on it are reported with pushToTalk
//       false (onUtterance and onTranscript). setMode("once") with no flag, or { auto: false }, is the student's own
//       mic (button, hotkey, click): pushToTalk true, as before. listen() passes auto = !pushToTalk, so every reopen
//       with listen() is auto. Answers on such a mic are graded under the no-name rules; nothing on it can reveal.
//   B4  "answer all of them" with no name works the whole sheet: parse -> sweep, isSure accepts it, and runIntent case
//       "sweep" (App.tsx:5307) calls runSweep with no trust gate.
//       CONTRACT (read from the code: there is no sweep trust rule today, lesson or not; the card's countdown is not
//       one): the same gate everywhere, lesson up or not, since a sweep fills graded work. Every road to runSweep
//       from a line (runIntent "sweep", applyRoute "sweep", a chain that ends in a sweep, "you missed 7 and 8" after a
//       sheet) runs only for a sure line; otherwise he says the "say Milo" nudge. Typed or "Milo, ..." still works.
//   S1  Room talk with no lead: "hey", "yo", "door please", "pizza lol", "on the phone", "feed the cat", "dinner's
//       ready", "I'm on the phone", "where's my charger", "check the mail". With no name while he waits: never graded,
//       never the router (on the Mac, nothing).
//   S2  "can I get a hint" (no "?") is graded as the answer "a hint" on every route. CONTRACT: a hint request, never
//       graded.
//   S3  `/\bcopy\b/` (commands.ts:328) is too broad. CONTRACT: in a lesson whose answer is "copy", trusted "copy" is
//       graded (not a reveal); typed "a copy of the statement" is not the copy command; "copy that" / "copy the
//       answer" still copy.
//   S4  The do-mode nudge (doLookNoName): never with no lesson up, never for typed or "Milo" lines; a no-name "go to
//       5" in a do-mode lesson gets the nudge even when the router's look names no mode (today `rt.mode` is passed
//       as is, so an unnamed mode is never "do").
//   N1  An answer said over him with no name ("2400", "I got 2400"): lessonLine says no, so it is dropped on the Mac.
//       No safe contract here without the answer key on the main side: the CURRENT behavior is pinned (marked so).
//
// Real problem text: the spring homework (evals/materials/spring/problems.ts), never a `held: true` problem.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ---- the room the Ears live in (as lessonListen / listenTrust) ----------------------------------------------------
const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
vi.mock("../src/main/gateway", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return { ...real, anthropic: async () => new Response("{}", { status: 500 }), limitText: async () => null };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { parse } from "../src/renderer/commands";
import { isSure } from "../src/renderer/exact";
import { decideLesson, decideOnMac, spokenAnswer, type How, type LessonState, type RouteSeen } from "../src/main/lessonDecider";
import { planLesson, type PBox, type PStep } from "../src/main/lessonParts";
import { lessonLine } from "../src/main/lessonLine";
import { localCommand } from "../src/main/wakeGate";
import { Ears } from "../src/renderer/ears";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = (f: string) => readFileSync(resolve(ROOT, f), "utf8");
const APP = src("src/renderer/App.tsx");

// ---- fixtures (as in lessonPlace8) -------------------------------------------------------------------------------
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

const ACCT = prob("acct-adjusting");
const MARK = prob("mark-clv");
const ENTR = prob("entr-market-size");
const CHAN = prob("mark-channel-breakeven");
const CART = prob("entr-coffee-cart");
const ENGL = prob("engl-rhetorical");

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
const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };
const CHAT: RouteSeen = { kind: "chat" };
const DOWN: RouteSeen = null;
const ROUTES: [string, RouteSeen][] = [["router: lesson/question", Q], ["router: chat", CHAT], ["router down", DOWN]];
const label = (t: string) => t.replace(/\$/g, "USD ");
const ON_MAC_SILENT = ["none", "stop"];

// The check questions (his question and the lesson's answer, as App's answerKey builds it)
const K_CART = "Your turn. Is pushing from 58 to 70 cups a day a good idea? No";
const K_YES = "So does a lower churn rate raise CLV? Yes";
const K_ACCT_YN = "Your turn. Should all twelve months of insurance be expensed this year? No";
const K_CHAN_YN = "Your turn. Does selling through the distributor lower what Frogfuel gets per can? Yes";
const K_CHANNEL = "Your turn. Which channel should Frogfuel try next to reach office workers? Vending machines";
const K_COPY = "Your turn. What do marketers call the persuasive words written for an ad? Copy";
const K_MONEY = "Your turn. How much insurance expense belongs in this year? $2,400";
const KEY_WAGES = "So what amount of wages should be accrued at December 31? $2,850";
const KEY12 = "So how many months does the insurance policy cover? 12";
const KEY_NEG = "So by how many cans does the count change? Give a negative number for a drop. -3";
const KEY_B = "So which letter is SAM: A, B, or C? B";
const KEY_PRICE = "So which of the four Ps sets what the customer pays? Price";
const KEYS: [string, SpringProblem, string][] = [
  ["digits key", ACCT, KEY_WAGES],
  ["word-number key", ACCT, KEY12],
  ["negative key", ACCT, KEY_NEG],
  ["letter key", ENTR, KEY_B],
  ["yes/no key", MARK, K_YES],
  ["word key", MARK, KEY_PRICE],
  ["coffee-cart yes/no key", CART, K_CART],
];

// ---- source helpers -----------------------------------------------------------------------------------------------
/** A `const name = ` at the given indent in App.tsx, up to the next `const` or `function` at that indent. */
const fnBody = (name: string, indent = "  ") => {
  const a = APP.indexOf(`\n${indent}const ${name} = `);
  if (a < 0) throw new Error(`${name} not found in App.tsx`);
  const next = [`\n${indent}const `, `\n${indent}function `, `\n${indent}async function `].map((x) => APP.indexOf(x, a + 10)).filter((i) => i > 0);
  return APP.slice(a, next.length ? Math.min(...next) : undefined);
};
const routeRefBody = (() => {
  const a = APP.indexOf("routeRef.current = (");
  if (a < 0) throw new Error("routeRef.current = ( not found");
  return APP.slice(a, APP.indexOf("\n  };", a));
})();
const handleBody = (() => {
  const a = APP.indexOf("\n    const handle = async (");
  if (a < 0) throw new Error("handle not found in App.tsx");
  return APP.slice(a, APP.indexOf("\n    heardRef.current =", a));
})();
const listenBody = (() => {
  const a = APP.indexOf("const listen = useCallback(");
  if (a < 0) throw new Error("listen not found in App.tsx");
  return APP.slice(a, APP.indexOf("\n  }, [", a));
})();
const runIntentSrc = (() => {
  const a = APP.indexOf("function runIntent(intent: Intent)");
  if (a < 0) throw new Error("runIntent not found in App.tsx");
  return APP.slice(a, APP.indexOf("\n  };", a));
})();
const caseIn = (body: string, k: string): string => {
  const m = new RegExp(`\\n(\\s*)case "${k}":`).exec(body);
  if (!m) return "";
  const rest = body.slice(m.index + m[0].length);
  const next = rest.search(new RegExp(`\\n${m[1]}case "|\\n${m[1].slice(2)}}`));
  return next < 0 ? rest : rest.slice(0, next);
};
/** The parameter names of an arrow function whose source starts at `body` ("(a: string, b = true, c?: boolean) =>"). */
const paramsOf = (body: string): string[] => {
  const open = body.indexOf("(");
  const args = splitTop(balanced(body, open));
  return args.map((a) => a.trim().replace(/^\.\.\./, "").split(/[\s:=?]/)[0]).filter(Boolean);
};
/** The text between the "(" at `open` and its matching ")". Skips strings, template text and comments. */
function balanced(s: string, open: number): string {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      for (i++; i < s.length && s[i] !== q; i++) if (s[i] === "\\") i++;
      continue;
    }
    if (c === "/" && s[i + 1] === "/") {
      i = s.indexOf("\n", i);
      if (i < 0) break;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) return s.slice(open + 1, i);
    }
  }
  throw new Error(`no matching paren at ${open}: ${s.slice(open, open + 80)}`);
}
/** Split an argument list at its top-level commas. */
function splitTop(args: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      let j = i + 1;
      for (; j < args.length && args[j] !== q; j++) if (args[j] === "\\") j++;
      cur += args.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    if (c === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
/** A string as a literal regex (every special character escaped, not just "."). */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Every call `name(...)` in `body` (not its definition): where it is and its arguments. */
const callsOf = (body: string, name: string) => {
  const re = new RegExp(`(?<![\\w.])${escapeRe(name)}\\(`, "g");
  const out: { at: number; line: number; args: string[]; text: string }[] = [];
  for (const m of body.matchAll(re)) {
    const at = m.index ?? 0;
    const before = body.slice(Math.max(0, at - 12), at);
    if (/const\s+$|function\s+$/.test(before)) continue;
    const inner = balanced(body, at + m[0].length - 1);
    out.push({ at, line: body.slice(0, at).split("\n").length, args: splitTop(inner), text: `${name}(${inner})` });
  }
  return out;
};
/** Reads of turnTrusted.current (not writes "turnTrusted.current = ..."). */
const trustReads = (body: string) => [...body.matchAll(/turnTrusted\.current(?!\s*=[^=])/g)].map((m) => m.index ?? 0);

// =================================================================================================================
// B1. Trusted and typed answers are never swallowed by the room-talk check
// =================================================================================================================
/** Graded on the trusted roads (typed, or "Milo, ..." with the name taken off): a sure answer in parse, nothing on the
 *  Mac that keeps it, and the decider's answer on every route. */
const expectTrustedGraded = (t: string, p: SpringProblem, key: string, why: string) => {
  const pi = parse(t, awaitCtx(p, key, true));
  expect(pi.kind, `parse (trusted), ${why}: ${t}`).toBe("answer");
  expect(isSure(pi, t, true), `sure (runs at once), ${why}: ${t}`).toBe(true);
  const st = stateOf(p, true, key);
  const mac = decideOnMac(t, st, true);
  expect(ON_MAC_SILENT, `decideOnMac (trusted) keeps it on the Mac, ${why}: ${t} -> ${JSON.stringify(mac)}`).not.toContain(mac?.do);
  for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, T).do, `decider (trusted) / ${rn}, ${why}: ${t}`).toBe("answer");
};

describe("B1 a trusted or typed answer is always graded (the room-talk check never applies to it)", () => {
  it("typed 'no, it loses money' to the coffee-cart yes/no question -> graded (it was on 0b3b565)", () => {
    // today: spokenAnswer -> roomTalk -> roomReply: "no" + words not in the key = room talk, whoever typed it
    expectTrustedGraded("no, it loses money", CART, K_CART, "typed");
  });
  it("'Milo, no, it loses money' -> graded (with the name, and with the name taken off)", () => {
    expectTrustedGraded("no, it loses money", CART, K_CART, "Milo, name taken off");
    const pi = parse("Milo, no, it loses money", awaitCtx(CART, K_CART, true));
    expect(pi.kind, "parse with the name in it").toBe("answer");
    expect((pi as { text?: string }).text ?? "").toMatch(/no, it loses money/i);
  });
  it.each(["phone", "mail", "delivery"])("typed '%s' to a channel question -> graded (the grader says if it is right)", (t) => {
    // (the channel question and the problem do not use the word: it is not 'one of the key's words')
    expect(`${K_CHANNEL} ${pageText(CHAN)}`.toLowerCase()).not.toMatch(new RegExp(`\\b${t}\\b`));
    // today: "phone" / "mail" / "delivery" are ROOM_WORDS: roomReply drops them, typed or not
    expectTrustedGraded(t, CHAN, K_CHANNEL, "typed");
  });
});

// The reviewer's yes / no + reason answers: 216 lines (6 yes / no words x 2 joins x 18 reasons) x 4 yes / no keys.
const YN_KEYS: [string, SpringProblem, string][] = [
  ["coffee cart (No)", CART, K_CART],
  ["churn (Yes)", MARK, K_YES],
  ["insurance (No)", ACCT, K_ACCT_YN],
  ["distributor (Yes)", CHAN, K_CHAN_YN],
];
const REASONS = ["it loses money", "profit goes down", "the second barista costs too much", "because fixed costs jump", "it costs more than it brings in", "the margin drops", "revenue goes up", "more customers stay longer", "they stay longer", "it adds $1,800 a month", "fixed cost goes up", "you need another barista", "it's worse", "less profit", "it lowers profit", "churn drops", "only part of the policy is used", "the distributor takes a cut"];
const YN_LINES = ["no", "nope", "nah", "yes", "yeah", "yep"].flatMap((h) => [", ", " "].flatMap((j) => REASONS.map((r) => `${h}${j}${r}`)));
/** What 0b3b565 graded (no name; parse sure "answer", decideOnMac not silent, and the decider's answer on every
 *  route agreed), one mark per line of YN_LINES, for each key of YN_KEYS. Worked out by running 0b3b565 itself. */
const GRADED_ON_0B = [
  "111101101110111100111101101110111100111101101110111100111101101110111100111101101110111100111101101110111100111101101110111100111101101110111100111111110110111100111111110110111100111101101110111100111101101110111100",
  "111101111110111100111101111110111100111101111110111100111101111110111100111101111110111100111101111110111100111101111110111101111101111110111101111111110110111100111111110110111100111101111110111100111101111110111100",
  "110001101100111100110001101100111100110001101100111100110001101100111100110001101100111100110001101100111100110001101100111100110001101100111100110101110110111100110101110110111100110001101100111100110001101100111100",
  "111101101110111101111101101110111101111101101110111101111101101110111101111101101110111101111101101110111101111101111110111101111101111110111101111111110110111101111111110110111101111101101110111101111101101110111101",
];
type YnRow = { kn: string; p: SpringProblem; key: string; text: string };
const YN_ROWS: YnRow[] = YN_KEYS.flatMap(([kn, p, key], k) => YN_LINES.filter((_, i) => GRADED_ON_0B[k][i] === "1").map((text) => ({ kn, p, key, text })));

describe("B1 table: every yes/no + reason answer 0b3b565 graded is graded again on the typed and 'Milo' roads", () => {
  it(`the table: 216 lines x 4 keys, ${YN_ROWS.length} of them graded on 0b3b565`, () => {
    expect(YN_LINES).toHaveLength(216);
    expect(GRADED_ON_0B.every((m) => m.length === 216)).toBe(true);
    expect(YN_ROWS.length).toBeGreaterThanOrEqual(600);
  });
  it.each(YN_ROWS.map((r) => [label(`${r.kn}: ${r.text}`), r] as const))("typed / 'Milo': %s -> graded", (_l, r) => {
    // today: roomReply takes "no" / "yes" + words that are not his question's as room talk, trusted or not
    expectTrustedGraded(r.text, r.p, r.key, r.kn);
  });
});

describe("B1 with NO name, in the follow window while he waits: such an answer is never dropped in silence", () => {
  // (App's road for a no-name line in the window: homeworkRoute asks decideOnMac first; "none" ends it there, in
  // silence. Then parse: a sure answer goes to the grader; anything else goes to the router, which leaves the Mac.)
  it("App says an on-Mac 'say' decision while he waits, and stops there (never the router)", () => {
    const body = fnBody("homeworkRoute");
    const a = body.indexOf("if (awaitingRef.current.on)");
    expect(a, "homeworkRoute asks decideOnMac while he waits").toBeGreaterThan(0);
    const block = balanced(body, body.indexOf("{", a));
    // today: only `decideOnMac(...)?.do === "none"` is acted on; a "say" falls through to parse and the router
    expect(block, "the waiting block acts on a 'say' from decideOnMac").toMatch(/"say"/);
    expect(block, "...and says it").toMatch(/\bsay\(/);
  });
  it.each(YN_ROWS.map((r) => [label(`${r.kn}: ${r.text}`), r] as const))("no name: %s -> graded, or a spoken 'say Milo' line on the Mac", (_l, r) => {
    // today: decideOnMac (:615) sees roomReply and returns { do: "none" }: the answer is dropped and nothing is said
    const st = stateOf(r.p, true, r.key);
    const mac = decideOnMac(r.text, st, false);
    if (mac) {
      expect(mac.do, `decideOnMac, no name: ${JSON.stringify(mac)}`).toBe("say");
      expect((mac as { say?: string }).say ?? "", "he asks for the answer with his name").toMatch(/\bmilo\b/i);
      return;
    }
    const pi = parse(r.text, awaitCtx(r.p, r.key, false));
    expect(pi.kind, "not kept on the Mac, so it must be graded (never the router)").toBe("answer");
    expect(isSure(pi, r.text, true)).toBe(true);
  });
});

// =================================================================================================================
// B2. The turn's trust is captured when the line is accepted, and passed along (source shape)
// =================================================================================================================
/** After `from`, a write of the line's own trust back into turnTrusted ("turnTrusted.current = <...name...>"), with no
 *  await between it and `at`. (After an await, the live value may be another line's: it counts only once the line's
 *  own captured value has been put back.) */
const reasserted = (body: string, at: number, names: string[]) => {
  const lastAwait = Math.max(-1, ...awaitsOnPath(body, at));
  const re = new RegExp(`turnTrusted\\.current = [^;\\n]*\\b(?:${names.join("|")})\\b`, "g");
  return [...body.slice(0, at).matchAll(re)].some((m) => (m.index ?? -1) > lastAwait);
};
const firstAwait = (body: string) => body.search(/\bawait\b/);
/** The awaits before `at` that the road to `at` goes through: not one inside blocks that have closed before `at` and
 *  return after the await (`if (!r.ok) { await say(...); return; }` never reaches what follows). */
function awaitsOnPath(body: string, at: number): number[] {
  const out: number[] = [];
  for (const m of body.slice(0, at).matchAll(/\bawait\b/g)) {
    const i = m.index ?? 0;
    let depth = 0;
    let close = -1;
    for (let j = i; j < at; j++) {
      const c = body[j];
      if (c === "{") depth++;
      else if (c === "}") {
        if (depth === 0) close = j; // (an enclosing block closes before `at`: go on out to the next one)
        else depth--;
      }
    }
    if (close >= 0 && /\breturn\b/.test(body.slice(i, close))) continue;
    out.push(i);
  }
  return out;
}

describe("B2 an untrusted line never becomes trusted (no live turnTrusted read after an await)", () => {
  it("resolveAndRoute (after convo.resolve) never reads turnTrusted.current, and passes the line's sure to routeNow", () => {
    // today: resolveAndRoute(said, spoken) carries no trust, so routeNow reads the live turnTrusted after the await
    const body = fnBody("resolveAndRoute");
    expect(trustReads(body), "turnTrusted.current reads in resolveAndRoute").toEqual([]);
    const sureP = paramsOf(body.slice(body.indexOf("=") + 1))[2];
    expect(sureP, "resolveAndRoute takes the line's sure (a third parameter)").toBeTruthy();
    const calls = callsOf(body, "routeNow");
    expect(calls.length, "resolveAndRoute calls routeNow").toBeGreaterThan(0);
    for (const c of calls) expect(c.args[2], c.text).toBe(sureP);
  });
  it("routeNow takes the line's sure, and reads turnTrusted.current only once it has put that sure back", () => {
    // today: const sureTurn = !spoken || turnTrusted.current, and opening.current.route(..., !spoken ||
    // turnTrusted.current): both read AFTER resolveAndRoute's await, so a "Milo, ..." turn in that gap makes it sure.
    // (Two earlier tests pin those reads as written: lessonWiring.test.ts:418 and lessonPlace8 S7. They stay right
    // when routeNow first sets turnTrusted.current back to the passed sure, or reads it only behind `sure ??`.)
    const body = fnBody("routeNow");
    const sureP = paramsOf(body.slice(body.indexOf("=") + 1))[2];
    expect(sureP, "routeNow takes the line's sure (a third parameter)").toBeTruthy();
    const decl = body.match(/const sureTurn = [^;]*;/)?.[0] ?? "";
    const rest = new RegExp(`^const sureTurn = \\(?\\s*${sureP}\\b`).test(decl) ? body.replace(decl, "") : body;
    for (const r of trustReads(rest)) expect(reasserted(rest, r, [sureP]), `read before the sure is put back: ${rest.slice(r - 60, r + 25).replace(/\s+/g, " ")}`).toBe(true);
  });
  it("every routeNow call passes the line's sure", () => {
    const calls = callsOf(APP, "routeNow");
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c.args.length, c.text).toBeGreaterThanOrEqual(3);
  });
  it("runPending (the 'Got it' card) takes the card line's sure; it never reads turnTrusted.current, and puts the sure back before it routes or opens a window", () => {
    // today: runPending(text) -> armFollow(8000) and routeRef.current(text): both read the live turnTrusted whenever
    // the card runs (seconds later), whoever spoke last
    const body = fnBody("runPending");
    const sureP = paramsOf(body.slice(body.indexOf("=") + 1))[1];
    expect(sureP, "runPending takes the line's sure (a second parameter)").toBeTruthy();
    expect(trustReads(body), "turnTrusted.current reads in runPending").toEqual([]);
    const uses = [...callsOf(body, "routeRef.current"), ...callsOf(body, "armFollow").filter((c) => c.args.length < 2)];
    expect(uses.length, "runPending routes the line").toBeGreaterThan(0);
    for (const c of uses) expect(reasserted(body, c.at, [sureP]), `${c.text} before turnTrusted.current = ${sureP}`).toBe(true);
  });
  it("the card's own runs (confirm, and the countdown) pass the sure the card kept from when the line was heard", () => {
    // (runPending calls inside handle and setPendingCmd run in the line's own turn, right after handle put its trust
    // back: lessonPlace9 B2 below, and listenFlow.test.ts:402 pins `return runPending(text);` there)
    const span = (start: string, end: string) => {
      const a = APP.indexOf(start);
      if (a < 0) throw new Error(`${start} not found in App.tsx`);
      return [a, APP.indexOf(end, a)] as const;
    };
    const inTurn = [span("\n    const handle = async (", "\n    heardRef.current ="), span("function setPendingCmd(", "\n  }\n")];
    const calls = callsOf(APP, "runPending").filter((c) => !inTurn.some(([a, b]) => c.at > a && c.at < b));
    expect(calls.length, "confirmPending and the countdown").toBeGreaterThanOrEqual(2);
    for (const c of calls) expect(c.args.length, c.text).toBeGreaterThanOrEqual(2);
  });
});

describe("B2 a trusted line never becomes untrusted (captured when accepted, before any await)", () => {
  it("routeRef captures the line's sure before the turn chain, and the chain passes it to resolveAndRoute", () => {
    // today: resolveAndRoute(said, spoken) runs after the earlier turns, and routeNow reads the trust then: a room
    // line's handle in between sets turnTrusted false. (quit.test.ts pins routeRef's signature: the capture is a
    // read at entry, before the chain.)
    const chain = routeRefBody.indexOf("turnChain.current =");
    expect(chain, "routeRef queues the turn").toBeGreaterThan(0);
    for (const r of trustReads(routeRefBody)) expect(r, "turnTrusted.current is read only before the turn is queued").toBeLessThan(chain);
    const calls = callsOf(routeRefBody, "resolveAndRoute");
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.args.length, c.text).toBeGreaterThanOrEqual(3);
      const v = c.args[2];
      const decl = new RegExp(`const ${v.replace(/[^\w]/g, "")} = `).exec(routeRefBody);
      expect(!!decl && decl.index < chain, `${v} is captured before the turn is queued`).toBe(true);
    }
  });
  it("handle never uses the live turnTrusted after an await until it has put its own trust back", () => {
    // today: after `await window.milo.stt(wav)` (and `await say(cut)`), parse(..., { trusted: turnTrusted.current }),
    // routeRef.current(t) (which reads it on entry), runPending and setPendingCmd (which read it) all use whatever the
    // last line set: heardRef calls handle with no queue, so a second line's handle runs during the first one's await
    const first = firstAwait(handleBody);
    expect(first, "handle awaits the words").toBeGreaterThan(0);
    const own = ["trusted", "pushToTalk", "heardWake"];
    const bad: string[] = [];
    for (const r of trustReads(handleBody).filter((i) => i > first)) if (!reasserted(handleBody, r, own)) bad.push(handleBody.slice(r - 70, r + 25).replace(/\s+/g, " "));
    const minArgs: Record<string, number> = { "routeRef.current": 99, runPending: 2, setPendingCmd: 3 };
    for (const [name, n] of Object.entries(minArgs))
      for (const c of callsOf(handleBody, name).filter((x) => x.at > first)) if (c.args.length < n && !reasserted(handleBody, c.at, own)) bad.push(c.text);
    expect(bad, "uses of the live trust after an await, with no `turnTrusted.current = trusted` after that await").toEqual([]);
  });
});

// =================================================================================================================
// B3. A mic Milo reopened himself is not push-to-talk trust
// =================================================================================================================
const FRAME = 1024;
const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const voice = tone(0.2);
const quiet = () => new Float32Array(FRAME);
const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
  }
};
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
type OnceOpts = { auto?: boolean } | undefined;
/** The ears opened in "once" mode (the mic itself stubbed), then one line said; what the ears report as push-to-talk. */
const oneLine = async (smart: boolean, ...opens: OnceOpts[]) => {
  const e = new Ears();
  e.setSmart(smart);
  (e as unknown as { open: () => Promise<void> }).open = async () => {};
  const ptt: boolean[] = [];
  e.onUtterance = (_w, p) => void ptt.push(p);
  e.onTranscript = (_t, p) => void ptt.push(p);
  const setMode = e.setMode.bind(e) as unknown as (m: string, o?: OnceOpts) => Promise<void>;
  for (const o of opens.length ? opens : [undefined]) await (o === undefined ? setMode("once") : setMode("once", o));
  feed(e, 18, voice);
  feed(e, 40, quiet);
  await flush();
  if (smart) (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ turn: 0, confidence: 1, type: "end", text: "no, it loses money" });
  await flush();
  return ptt;
};

describe("B3 the ears: a mic Milo reopened himself (setMode('once', { auto: true })) is not push-to-talk", () => {
  it.each([
    ["the mic on this Mac (onUtterance)", false],
    ["smart ears (onTranscript)", true],
  ] as const)("%s: a line on an auto-reopened mic -> pushToTalk false", async (_n, smart) => {
    // today: setMode takes no flag and every line in "once" mode is reported with pushToTalk = (mode === "once")
    expect(await oneLine(smart, { auto: true })).toEqual([false]);
  });
  it.each([
    ["the mic on this Mac (onUtterance)", false],
    ["smart ears (onTranscript)", true],
  ] as const)("guard, %s: the student's own mic (no flag, or { auto: false }) -> pushToTalk true", async (_n, smart) => {
    expect(await oneLine(smart)).toEqual([true]);
    expect(await oneLine(smart, { auto: false })).toEqual([true]);
  });
  it("the student pressing the mic after Milo reopened it makes it his own again; Milo reopening it after the student does not keep the old trust", async () => {
    expect(await oneLine(false, { auto: true }, undefined), "auto, then the student's open").toEqual([true]);
    expect(await oneLine(false, undefined, { auto: true }), "the student's open, then auto").toEqual([false]);
  });
});

describe("B3 the app: every reopen Milo makes himself is marked auto (source shape)", () => {
  /** Each setMode("once", ...) call in listen(), and its options for a student open and for a reopen. */
  const onceCalls = () => callsOf(listenBody, "e.setMode").filter((c) => c.args[0] === '"once"');
  /** The options' `auto` for a student press (pushToTalk true) or a reopen (false). Plain `const x = ...` lines of
   *  listen() that only need pushToTalk are read in first ("const auto = !pushToTalk; ... { auto }"). */
  const autoOf = (opts: string | undefined, pushToTalk: boolean) => {
    if (!opts) return undefined;
    const decls = [...listenBody.matchAll(/const (\w+) = ([^;]+);/g)]
      .map((m) => `const ${m[1]} = ${m[2]};`)
      .filter((d) => {
        try {
          new Function("pushToTalk", d)(false);
          return true;
        } catch {
          return false;
        }
      });
    return (new Function("pushToTalk", `${decls.join("\n")}\nreturn (${opts});`)(pushToTalk) as { auto?: boolean } | undefined)?.auto;
  };
  it("listen() opens the ears with auto = !pushToTalk (every listen() with no `true` is Milo reopening it)", () => {
    // today: await e.setMode("once") with no flag: the ears cannot tell a reopen from the student's press
    const calls = onceCalls();
    expect(calls.length, "listen opens the ears in once mode").toBeGreaterThanOrEqual(1);
    for (const c of calls) expect(c.args[1] ?? "(no options)", `${c.text}: an options argument`).toMatch(/\bauto\b/);
    // the last one serves both: a reopen is auto, the student's press is not
    const last = calls[calls.length - 1];
    expect(autoOf(last.args[1], false), `${last.text} for listen()`).toBe(true);
    expect(!!autoOf(last.args[1], true), `${last.text} for listen(true)`).toBe(false);
    // push-to-talk over hands-free is the student's press
    for (const c of calls.slice(0, -1)) expect(!!autoOf(c.args[1], true), c.text).toBe(false);
  });
  it("guard: Milo's own reopens (after 'Your turn', after a graded answer, after his give-up line) call listen() with no `true`", () => {
    const reopens = callsOf(APP, "listen").filter((c) => c.args.length > 0);
    expect(reopens.map((c) => c.text), "listen(...) with an argument: only the student's mic button").toEqual(["listen(true)"]);
    expect(APP).toMatch(/if \(byVoice \|\| ears\.current\?\.mode === "always"\) listen\(\);/);
    expect(APP).toMatch(/if \(!correct && voiceSession\.current\) listen\(\);/);
    expect(APP).toMatch(/if \(voiceSession\.current\) void listen\(\);/);
  });
  it("guard: no other place in the app opens the ears in once mode", () => {
    const outside = APP.replace(listenBody, "");
    expect(outside).not.toMatch(/\.setMode\(\s*"once"/);
  });
  it("guard: handle's trust is only push-to-talk or 'Milo' heard (so the ears' flag decides it)", () => {
    expect(handleBody).toMatch(/const trusted = pushToTalk \|\| heardWake;/);
  });
  it("on an auto-reopened mic (no name) an answer is still graded, and the reveal asks still reveal nothing", () => {
    const st = stateOf(ACCT, true, K_MONEY);
    for (const [rn, rt] of ROUTES) expect(decideLesson("2400", st, rt, NO_NAME).do, rn).toBe("answer");
    for (const t of ["do it for me", "just tell me", "do the last part for me"]) for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, NO_NAME).do, `${rn}: ${t}`).not.toBe("do_it");
    for (const k of ["show", "fill", "copy"]) expect(caseIn(runIntentSrc, k), `case "${k}" gated`).toMatch(/if \(!sureTurn\)\s*return\b/);
  });
});

// =================================================================================================================
// B4. A sweep (the whole worksheet, answers filled in) only from a sure line, lesson or not
// =================================================================================================================
const SWEEPS = ["answer all of them", "fill in all the answers", "do the whole worksheet", "just do all of them", "complete this worksheet", "finish the whole page", "can you answer all of these", "do every problem", "solve all of them for me"];
/** `if (!<sure>) return ...say(...)` before the first runSweep( in the body. */
const gatedSweep = (body: string, sure: string) => {
  const g = body.search(new RegExp(`if \\([^\\n]*!\\(?[^\\n]*\\b${sure}\\b[^\\n]*\\)\\s*return\\b[^;]*\\bsay\\(`));
  const r = body.search(/\brunSweep\(/);
  return r < 0 || (g >= 0 && g < r);
};
describe("B4 with no name, a sweep phrase never starts a sweep that fills answers (it gets the 'say Milo' nudge)", () => {
  it.each(SWEEPS)("guard: '%s' is a sweep in parse (lesson or not), so the gate must be where it runs", (t) => {
    for (const ctx of [awaitCtx(ACCT, K_MONEY, false), lessonCtx(false), { inLesson: false, awaitingAnswer: false, pendingAsk: false }]) {
      const i = parse(t, ctx);
      expect(i.kind).toBe("sweep");
      expect(isSure(i, t, ctx.inLesson)).toBe(true);
    }
  });
  it.each(SWEEPS)("guard: typed or 'Milo, ...' '%s' is still a sure sweep", (t) => {
    for (const ctx of [awaitCtx(ACCT, K_MONEY, true), lessonCtx(true), { inLesson: false, awaitingAnswer: false, pendingAsk: false, trusted: true }]) {
      const i = parse(t, ctx);
      expect(i.kind).toBe("sweep");
      expect(isSure(i, t, ctx.inLesson)).toBe(true);
    }
  });
  it("runIntent case \"sweep\" says the nudge and returns unless the turn is sure (lesson up or not)", () => {
    // today: case "sweep": if (areaAll(text)) return; runSweep(...): no trust gate at all
    const body = caseIn(runIntentSrc, "sweep");
    expect(body).toMatch(/\brunSweep\(/);
    expect(gatedSweep(body, "sureTurn"), `case "sweep":${body}`).toBe(true);
  });
  it("applyRoute case \"sweep\" (the router said sweep) is gated by the line's sure too", () => {
    const ar = fnBody("applyRoute");
    const sure = paramsOf(ar.slice(ar.indexOf("=") + 1))[4];
    expect(sure, "applyRoute's sure parameter").toBeTruthy();
    const body = caseIn(ar, "sweep");
    expect(body).toMatch(/\brunSweep\(/);
    expect(gatedSweep(body, sure), `applyRoute case "sweep":${body}`).toBe(true);
  });
  it("a chain that ends in a sweep ('open chrome, find a worksheet and complete it') is gated by the line's sure", () => {
    const chainCase = caseIn(runIntentSrc, "chain");
    const rc = fnBody("runChain");
    const rcSure = paramsOf(rc.slice(rc.indexOf("=") + 1)).find((p) => /sure/i.test(p));
    const inCase = /if \([^\n]*!sureTurn\b[^\n]*\)\s*return\b[^;]*\bsay\(/.test(chainCase);
    const inChain = !!rcSure && gatedSweep(rc, rcSure);
    expect(inCase || inChain, `case "chain":${chainCase}\nrunChain sweep step: ${rc.slice(rc.search(/st\.kind === "sweep"/) - 20, rc.search(/st\.kind === "sweep"/) + 80)}`).toBe(true);
  });
  it("'you missed 7 and 8' right after a sheet (it fills again) runs only for a sure line", () => {
    const body = fnBody("routeNow");
    const at = body.indexOf("sweep_redo");
    expect(at, "routeNow's redo after a sheet").toBeGreaterThan(0);
    const branch = body.slice(body.lastIndexOf("if (", body.lastIndexOf("sweepDoneAt", at)), body.indexOf("runSweep(", at));
    expect(branch, "the redo branch needs sureTurn").toMatch(/\bsureTurn\b/);
  });
  it("every runSweep call from a line is behind a sure check (the count, so a new one is seen)", () => {
    const calls = callsOf(APP, "runSweep");
    expect(calls.length, calls.map((c) => c.text).join(" | ")).toBe(6); // (6th, Dec 29: the same run again, once a sure line or a click has said it is practice or allowed)
    // the fifth (Dec 25), "do problem 16": only shows answers, only on a sure line, and both roads to it hand over their own check
    expect(calls.filter((c) => /look\)$/.test(c.text)).map((c) => c.text)).toEqual(["runSweep(false, false, look)"]);
    expect(APP).toMatch(/if \(mode === "do" && sure && [^\n]*runSweep\(false, false, look\)/);
    expect(callsOf(APP, "doNamed").map((c) => c.text.split(",")[2].trim())).toEqual(["sureTurn", "sureLine"]);
  });
});

// =================================================================================================================
// S1. Room talk with no lead, no name, while he waits: never graded, never routed
// =================================================================================================================
describe("S1 room talk with no name while he waits stays on the Mac: never graded, never the router", () => {
  const ROOM = ["hey", "yo", "door please", "pizza lol", "on the phone", "feed the cat", "dinner's ready", "I'm on the phone", "where's my charger", "check the mail"];
  it.each(ROOM)("'%s' -> nothing, on the Mac, for every answer key", (t) => {
    // today: "hey" / "yo" / "door please" / "pizza lol" / "on the phone" / "feed the cat" / "dinner's ready" are short
    // replies, so they are graded; "I'm on the phone" / "where's my charger" / "check the mail" go to the router
    for (const [kn, p, key] of KEYS) {
      const st = stateOf(p, true, key);
      expect(spokenAnswer(t, keyOf(p, key)), `spokenAnswer, ${kn}`).toBeNull();
      expect(parse(t, awaitCtx(p, key, false)).kind, `parse, ${kn}`).not.toBe("answer");
      expect(decideOnMac(t, st, false)?.do ?? "(null: the router)", `decideOnMac, no name, ${kn}`).toBe("none");
      for (const [rn, rt] of ROUTES) expect(decideLesson(t, st, rt, NO_NAME).do, `${rn}, ${kn}`).toBe("none");
    }
  });
});

// =================================================================================================================
// S2. "can I get a hint" (no "?") asks for a hint: never graded
// =================================================================================================================
describe("S2 'can I get a hint' with no '?' is a hint request, never graded", () => {
  it.each(["can I get a hint", "can I have a hint", "could I get a hint", "can you give me a hint"])("'%s' -> never the answer (named or not, any route)", (t) => {
    // today: spokenAnswer strips "can I get" and returns "a hint", so every route grades it
    for (const [kn, p, key] of KEYS) {
      const st = stateOf(p, true, key);
      expect(spokenAnswer(t, keyOf(p, key)), `spokenAnswer, ${kn}`).toBeNull();
      for (const tr of [false, true]) expect(parse(t, awaitCtx(p, key, tr)).kind, `parse, ${kn}`).not.toBe("answer");
      for (const [rn, rt] of ROUTES) for (const how of [NO_NAME, T]) expect(decideLesson(t, st, rt, how).do, `${how.trusted ? "trusted" : "no name"} / ${rn}, ${kn}`).not.toBe("answer");
    }
  });
});

// =================================================================================================================
// S3. "copy": the answer word, a copy of something, and the copy command
// =================================================================================================================
describe("S3 'copy' is the copy command only when it asks to copy", () => {
  it("in a copywriting lesson whose answer is 'copy', trusted 'copy' is graded, not a reveal", () => {
    // today: parse /\bcopy\b/ -> the copy command (a reveal) before the answer is read
    expect(`${K_COPY} ${pageText(ENGL)}`).toMatch(/\bCopy\b/);
    expectTrustedGraded("copy", ENGL, K_COPY, "copywriting lesson");
    expect((parse("copy", awaitCtx(ENGL, K_COPY, true)) as { text?: string }).text ?? "").toMatch(/^copy$/i);
  });
  it("typed 'a copy of the statement' is not the copy command (waiting or not)", () => {
    // today: any line with the word "copy" in a lesson is the copy command
    expect(parse("a copy of the statement", awaitCtx(ACCT, K_MONEY, true)).kind, "waiting").not.toBe("copy");
    expect(parse("a copy of the statement", lessonCtx(true)).kind, "not waiting").not.toBe("copy");
    expect(parse("where do I get a copy of the statement?", lessonCtx(true)).kind, "a question").not.toBe("copy");
  });
  it.each(["copy that", "copy the answer", "copy it", "copy"])("guard: trusted '%s' still copies (waiting or not, the answer is not 'copy')", (t) => {
    for (const ctx of [awaitCtx(ACCT, K_MONEY, true), lessonCtx(true)]) {
      const i = parse(t, ctx);
      expect(i.kind, t).toBe("copy");
      expect(isSure(i, t, true)).toBe(true);
    }
  });
});

// =================================================================================================================
// S4. The do-mode nudge (doLookNoName)
// =================================================================================================================
describe("S4 the do-mode nudge: only a no-name line, only with a lesson up, and a no-name 'go to 5' in a do-mode lesson gets it", () => {
  const def = APP.match(/const doLookNoName = \((\w+)[^)]*\)\s*=>\s*([^;]+);/);
  /** doLookNoName as App defines it, run with a lesson (or none), a trust and the lesson's mode. */
  const nudge = (o: { lesson: boolean; sure: boolean; lessonMode: string }, m: string | undefined) => {
    if (!def) throw new Error("doLookNoName not found in App.tsx");
    const f = new Function("lessonRef", "sureTurn", "lessonModeRef", def[1], `return (${def[2]});`);
    return !!f({ current: o.lesson ? {} : null }, o.sure, { current: o.lessonMode }, m);
  };
  const MODES = ["do", "teach", "help", undefined];
  /** The argument App passes to doLookNoName for the router's look (routeNow: `rt.kind === "look" && doLookNoName(...)`). */
  const routerLookArg = () => {
    const at = APP.search(/rt\.kind === "look" && doLookNoName\(/);
    if (at < 0) throw new Error("routeNow's check of the router's look not found");
    return balanced(APP, APP.indexOf("doLookNoName(", at) + "doLookNoName".length);
  };
  it("guard: never fires with no lesson up", () => {
    for (const sure of [false, true]) for (const lessonMode of ["do", "teach"]) for (const m of MODES) expect(nudge({ lesson: false, sure, lessonMode }, m), `${sure} ${lessonMode} ${m}`).toBe(false);
  });
  it("guard: never blocks typed or 'Milo' lines", () => {
    for (const lessonMode of ["do", "teach"]) for (const m of MODES) expect(nudge({ lesson: true, sure: true, lessonMode }, m), `${lessonMode} ${m}`).toBe(false);
  });
  it("a no-name 'go to 5' in a do-mode lesson: the router's look with no mode -> the nudge", () => {
    // today: App calls doLookNoName(rt.mode); the router's look for "go to 5" may name no mode, and then it is not
    // "do", so the lesson is replaced by a new look with no nudge. runIntent's goto already falls back to the
    // lesson's mode (intent.mode ?? lessonModeRef.current).
    const i = parse("go to 5", lessonCtx(false));
    expect(isSure(i, "go to 5", true), "it goes to the router").toBe(false);
    const call = routerLookArg();
    const arg = new Function("rt", "lessonModeRef", `return (${call});`)({ kind: "look" }, { current: "do" }) as string | undefined;
    expect(nudge({ lesson: true, sure: false, lessonMode: "do" }, arg), `doLookNoName(${call}) with rt = { kind: "look" }`).toBe(true);
    // (and with the router's own "do", as before)
    const arg2 = new Function("rt", "lessonModeRef", `return (${call});`)({ kind: "look", mode: "do" }, { current: "teach" }) as string | undefined;
    expect(nudge({ lesson: true, sure: false, lessonMode: "teach" }, arg2)).toBe(true);
  });
  it("guard: the router's teach look in a teach lesson is not nudged", () => {
    const arg = new Function("rt", "lessonModeRef", `return (${routerLookArg()});`)({ kind: "look", mode: "teach" }, { current: "teach" }) as string | undefined;
    expect(nudge({ lesson: true, sure: false, lessonMode: "teach" }, arg)).toBe(false);
  });
});

// =================================================================================================================
// N1. An answer said over him with no name (CURRENT behavior, pinned: not a contract)
// =================================================================================================================
describe("N1 CURRENT BEHAVIOR (not a contract): an answer said over him with no name is dropped on the Mac", () => {
  // (lessonLine runs on the main side with only the problem text: it does not know his check question or the answer,
  // so it cannot tell "2400" the answer from "2400" the room. A safe contract needs the answer key sent with the
  // barge-in context; until then this pins what happens, so a change to it is seen.)
  const ABOUT = pageText(ACCT);
  it.each(["2400", "I got 2400"])("'%s' said over him while he waits -> no command, and lessonLine says no (dropped)", (t) => {
    expect(localCommand(t, { lesson: true, waiting: false, answering: true, barged: true, about: ABOUT })).toBeNull();
    expect(lessonLine(t, ABOUT)).toBe(false);
  });
});
