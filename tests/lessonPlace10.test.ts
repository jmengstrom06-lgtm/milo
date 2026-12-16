// W2 round 10 (PR #181, review of 247d180). The real Ears fed fake sound, and source-shape checks where the rule lives
// in App.tsx (React, not testable here). Small round: only the items below.
// THE RULE (privacy): while Milo waits on the answer, nothing without "Milo", typing or a student click may reveal the
// answer or do the part. AND (trust): a line never borrows trust from another line.
//
//   B1  A merged line takes the trust of its newest half. handle merges a line into the last command
//       (merged_into_last_command, App.tsx:6514) and joins "the rest" onto it (joined_rest, :6354) with
//       setPendingCmd(<earlier> + <this>, ..., trusted): only the new line's trust. card_added (:6548) already passes
//       `!!P.sure && trusted`. Repro: while he waits, the room says "do the dishes for me" (no name): it runs as a
//       lesson line (kind "mode"), gets the nudge, and runPending sets lastRun (:6660, no sure kept). Within 15 s the
//       student presses the mic and says "so 2400": "do the dishes for me so 2400" is trusted, and the card runs
//       do_it, which reveals the part. Same with "do part b for me" + "2400".
//       CONTRACT: lastRun and lastCommand keep each line's own sure. A merge passes `trusted && <earlier line's sure>`
//       (all three merge sites).
//   S1  A student's own mic press is lost to an auto reopen. talk() calls listen(true) while "Your turn" plays; hush()
//       ends that line, the interrupted say() resolves, and its caller reopens with listen() (auto). The last
//       setMode wins (ears.ts:648-650; App.tsx:1622-1625, :1917, :7674), so the student's line is not push-to-talk.
//       The busy retry (App.tsx:6339) reopens as auto even when the line was push-to-talk.
//       CONTRACT: an auto reopen never downgrades a mic the student claimed for the current turn. Ears keeps the claim
//       (claim()) through setMode("once", { auto: true }) until that utterance ends (and drops it when the mic goes
//       off). The student's press while Milo talks claims the mic; the busy retry keeps the student's push-to-talk.
//   S2  The card's OK approves whatever pendingRef holds at click time: confirmPending(okSure) (App.tsx:6712). A
//       card_added line arriving just before the click changes what was approved. The card also cuts its text at
//       170 characters (short, :7271), so the OK can approve words the student never saw.
//       CONTRACT: the OK carries what was shown (the text, or a version or id of it). If the card changed since it
//       was shown, the OK lends no okSure to the new content. Words the card hid are never approved by a click.
//   S3  The do-mode nudge and the look disagree: the nudge reads `rt.mode ?? lessonModeRef.current` (App.tsx:5307),
//       applyRoute's look runs `rt.mode ?? "teach"` (:5828).
//       CONTRACT: the same mode resolution: a no-name "go to 5" is nudged exactly when the look would run in do mode.
//   S4  A bare "Milo, go" replays the last command with the go line's trust (App.tsx:6557-6558: setPendingCmd(...,
//       trusted) and routeRef, which reads the live turnTrusted the go line set). The last command can be a no-name
//       reveal ask from the room.
//       CONTRACT: the replay keeps the replayed command's own sure. "Milo, go" only approves what the student can see
//       on the card.
//
// (Earlier tests that bound the fixes, and stay: listenFlow.test.ts:402 pins `return runPending(text);` in
// setPendingCmd; lessonPlace9 B2 says runPending never reads turnTrusted.current; lessonPlace9 B3 says a student's
// plain setMode("once") followed by an auto reopen is not push-to-talk (so the claim is claim(), not the open), and that
// listen(...) with an argument is only "listen(true)" (so the busy retry keeps push-to-talk with claim(), not with
// listen(pushToTalk)); lessonPlace9 S4 says the nudge falls back to the lesson's mode.)
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

// ---- the room the Ears live in (as lessonPlace9) ------------------------------------------------------------------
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

import { Ears } from "../src/renderer/ears";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP = readFileSync(resolve(ROOT, "src/renderer/App.tsx"), "utf8");

// ---- source helpers ------------------------------------------------------------------------------------------------
/** A string as a literal regex (every special character escaped). */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The text between the bracket at `open` and its match. Skips strings, template text and line comments. */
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
  throw new Error(`no matching bracket at ${open}: ${s.slice(open, open + 80)}`);
}
/** Split `s` at top-level `sep` (",", "&&" or "||"): not inside brackets or strings. */
function splitAt(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      for (; j < s.length && s[j] !== c; j++) if (s[j] === "\\") j++;
      cur += s.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    if (depth === 0 && s.startsWith(sep, i)) {
      out.push(cur);
      cur = "";
      i += sep.length - 1;
    } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
/** Every call `name(...)` in `body` (not its definition): where it is and its arguments. */
const callsOf = (body: string, name: string) => {
  const re = new RegExp(`(?<![\\w.])${escapeRe(name)}\\(`, "g");
  const out: { at: number; args: string[]; text: string }[] = [];
  for (const m of body.matchAll(re)) {
    const at = m.index ?? 0;
    const before = body.slice(Math.max(0, at - 12), at);
    if (/const\s+$|function\s+$/.test(before)) continue;
    const inner = balanced(body, at + m[0].length - 1);
    out.push({ at, args: splitAt(inner, ","), text: `${name}(${inner})` });
  }
  return out;
};
const sliceFrom = (start: string, end: string, from = 0) => {
  const a = APP.indexOf(start, from);
  if (a < 0) throw new Error(`${start} not found in App.tsx`);
  const b = APP.indexOf(end, a + start.length);
  return APP.slice(a, b < 0 ? undefined : b);
};
const handleBody = sliceFrom("\n    const handle = async (", "\n    heardRef.current =");
const listenBody = sliceFrom("const listen = useCallback(", "\n  }, [");
const talkBody = sliceFrom("const talk = useCallback(", "\n  }, [");
const applyRouteBody = sliceFrom("\n  const applyRoute = (", "\n  };");
const confirmBody = sliceFrom("function confirmPending(", "\n  }\n");
/** The `{ ... }` block that starts at the first `{` at or after `at` in `body` (braces included). */
const blockAt = (body: string, at: number) => {
  const open = body.indexOf("{", at);
  return body.slice(open, open + balanced(body, open).length + 2);
};
/** The block of an `if (<cond>) {` in `body`, found by the condition's start. */
const ifBlock = (body: string, cond: string) => {
  const at = body.indexOf(`if (${cond}`);
  if (at < 0) throw new Error(`if (${cond} not found`);
  return blockAt(body, at + 3 + balanced(body, body.indexOf("(", at)).length);
};
/** From a bb("<event>" mark to the `return;` that ends that road. */
const roadAfter = (body: string, event: string) => {
  const a = body.indexOf(`bb("${event}"`);
  if (a < 0) throw new Error(`bb("${event}") not found`);
  return body.slice(a, body.indexOf("return;", a) + "return;".length);
};

/** `const x = <rhs>;` definitions in `scope`, used to see through a local alias ("const firstSure = LR.sure"). */
const OWN = /^(?:trusted|pushToTalk|heardWake)$/;
const resolveAliases = (expr: string, scope: string, depth = 2): string => {
  if (depth <= 0) return expr;
  return expr.replace(/(?<![\w.$])([A-Za-z_$][\w$]*)(?![\w$])/g, (id) => {
    if (OWN.test(id)) return id;
    const m = new RegExp(`\\bconst ${escapeRe(id)}(?:: [^=]+)? = ([^;\\n]+);`).exec(scope);
    return m ? `(${resolveAliases(m[1], scope, depth - 1)})` : id;
  });
};
const stripOuter = (s: string): string => {
  let t = s.trim().replace(/^!!\s*/, "").replace(/^Boolean\(([\s\S]*)\)$/, "$1").trim();
  while (t.startsWith("(") && balanced(t, 0).length === t.length - 2) t = t.slice(1, -1).trim().replace(/^!!\s*/, "");
  return t;
};
/** A trust expression as a conjunction: its top-level `&&` operands (null if it has a top-level `||`, so one side
 *  alone could make it true). */
const conjuncts = (expr: string): string[] | null => {
  const t = stripOuter(expr);
  if (splitAt(t, "||").length > 1) return null;
  return splitAt(t, "&&").map(stripOuter);
};
/** Does the trust expression require the earlier line's sure (an operand that names it), with no `||` way around it?
 *  `own`: it must also require this line's own trust (a merge: `trusted && <earlier sure>`). */
const requiresEarlier = (expr: string, scope: string, earlier: RegExp, own: boolean) => {
  const ops = conjuncts(expr);
  if (!ops) return { ok: false, why: `${expr}: a top-level "||" lets one side alone make it sure` };
  const hasOwn = ops.some((o) => OWN.test(o));
  const hasEarlier = ops.some((o) => {
    const r = resolveAliases(o, scope);
    return earlier.test(r) && /sure/i.test(r) && !/\|\|/.test(stripOuter(r));
  });
  if (!hasEarlier) return { ok: false, why: `${expr}: no operand is the earlier line's own sure` };
  if (own && !hasOwn) return { ok: false, why: `${expr}: this line's own trust (trusted) is not required` };
  return { ok: true, why: expr };
};
const LAST_CMD = /lastCommand|command|cmd/i;
const LAST_RUN = /\bLR\b|lastRun/;

// =================================================================================================================
// B1. A merged line never takes the trust of its newest half
// =================================================================================================================
describe("B1 a merged line is sure only if both of its lines were (trusted && the earlier line's own sure)", () => {
  it("merged_into_last_command: 'do the dishes for me' (room) + 'so 2400' (student's mic) is not sure", () => {
    // today: setPendingCmd(`${LR.text} ${stripGo(text)}`, ..., trusted): the student's press lends its trust to the
    // room's "do the dishes for me", and the card runs do_it
    const road = roadAfter(handleBody, "merged_into_last_command");
    const calls = callsOf(road, "setPendingCmd");
    expect(calls.length, "the merge goes to the card").toBe(1);
    for (const c of calls) {
      expect(c.args[0], "it merges the last run's text").toMatch(LAST_RUN);
      const r = requiresEarlier(c.args[2] ?? "", handleBody, LAST_RUN, true);
      expect(r.ok, r.why).toBe(true);
    }
  });
  it("joined_rest: the rest of a line joined onto the last command is sure only if the last command was", () => {
    // today: setPendingCmd(joined, true, trusted): the first half's trust is never asked
    const road = roadAfter(handleBody, "joined_rest");
    const calls = callsOf(road, "setPendingCmd");
    expect(calls.length, "the joined line goes to the card").toBe(1);
    for (const c of calls) {
      const r = requiresEarlier(c.args[2] ?? "", handleBody, LAST_CMD, true);
      expect(r.ok, r.why).toBe(true);
    }
  });
  it("guard: card_added keeps `!!P.sure && trusted` (a line added to the card is sure only if both were)", () => {
    const road = roadAfter(handleBody, "card_added");
    const calls = callsOf(road, "setPendingCmd");
    expect(calls.length).toBe(1);
    const r = requiresEarlier(calls[0].args[2] ?? "", handleBody, /\bP\b|pendingRef/, true);
    expect(r.ok, r.why).toBe(true);
  });
  it("lastRun keeps the line's own sure (every lastRun.current = { ... } carries a sure)", () => {
    // today: runPending sets lastRun.current = { text, at: Date.now() }: the merge cannot know the first line's trust
    const sets = [...APP.matchAll(/lastRun\.current = (\{)/g)].map((m) => APP.slice(m.index!, m.index! + m[0].length + balanced(APP, m.index! + m[0].length - 1).length + 1));
    expect(sets.length, "lastRun is set").toBeGreaterThan(0);
    for (const s of sets) expect(s, "lastRun keeps a sure").toMatch(/\bsure\b/);
  });
  it("lastCommand keeps the line's own sure (every place that sets it also keeps that line's sure)", () => {
    // today: lastCommand.current = text (runPending) and = t (handle's instant lines): no trust kept with it
    const sets = [...APP.matchAll(/lastCommand\.current = (?!null\b)([^;\n]+);/g)];
    expect(sets.length, "lastCommand is set").toBeGreaterThan(0);
    const keep = /\b\w*(?:command|cmd)\w*sure\w*(?:\.current)?\s*=(?!=)|\b\w*sure\w*(?:command|cmd)\w*(?:\.current)?\s*=(?!=)/i;
    for (const m of sets) {
      const at = m.index ?? 0;
      const near = APP.slice(Math.max(0, at - 250), at + m[0].length + 250);
      expect(/\bsure\b/.test(m[1]) || keep.test(near), `${m[0]}: the line's sure is kept with it`).toBe(true);
    }
  });
});

// =================================================================================================================
// S1. A student's own mic press is never lost to an auto reopen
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
type Step = "student" | "auto" | "claim" | "off";
/** The ears (the mic itself stubbed), a list of opens / claims, then `lines` lines said; what the ears report as
 *  push-to-talk for each line. */
const linesAfter = async (smart: boolean, steps: Step[], lines = 1) => {
  const e = new Ears();
  e.setSmart(smart);
  (e as unknown as { open: () => Promise<void> }).open = async () => {};
  (e as unknown as { close: () => Promise<void> }).close = async () => {};
  const ptt: boolean[] = [];
  e.onUtterance = (_w, p) => void ptt.push(p);
  e.onTranscript = (_t, p) => void ptt.push(p);
  const setMode = e.setMode.bind(e) as unknown as (m: string, o?: { auto?: boolean }) => Promise<void>;
  for (const s of steps) {
    if (s === "claim") e.claim();
    else if (s === "off") await setMode("off");
    else await setMode("once", s === "auto" ? { auto: true } : undefined);
  }
  for (let k = 0; k < lines; k++) {
    feed(e, 18, voice);
    feed(e, 40, quiet);
    await flush();
    if (smart) (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ turn: k, confidence: 1, type: "end", text: "so 2400" });
    await flush();
  }
  return ptt;
};
const EARS = [
  ["the mic on this Mac (onUtterance)", false],
  ["smart ears (onTranscript)", true],
] as const;

describe("S1 the ears: an auto reopen never downgrades a mic the student claimed for this turn", () => {
  it.each(EARS)("%s: the student's press (claim), then Milo's reopen after his line ends -> the line is push-to-talk", async (_n, smart) => {
    // today: claim() only clears autoOnce, and the next setMode("once", { auto: true }) sets it again: the last
    // setMode wins, so the student's own line is reported as not push-to-talk
    expect(await linesAfter(smart, ["student", "claim", "auto"]), "open, claim, auto reopen").toEqual([true]);
    expect(await linesAfter(smart, ["auto", "claim", "auto"]), "auto, claim (a press on Milo's mic), auto reopen").toEqual([true]);
  });
  it("the claim is for that turn only: the next line on Milo's reopened mic is not push-to-talk", async () => {
    // (both lines on the same "once" mic, the second in its follow time)
    expect(await linesAfter(false, ["student", "claim", "auto"], 2)).toEqual([true, false]);
  });
  it.each(EARS)("guard, %s: a claim does not outlive the mic going off", async (_n, smart) => {
    expect(await linesAfter(smart, ["student", "claim", "off", "auto"])).toEqual([false]);
  });
  it.each(EARS)("guard, %s: with no claim, Milo's reopen is not push-to-talk (as in round 9)", async (_n, smart) => {
    expect(await linesAfter(smart, ["auto"])).toEqual([false]);
    expect(await linesAfter(smart, ["student", "auto"])).toEqual([false]);
  });
});

describe("S1 the app: the student's press while Milo talks claims the mic, and the busy retry keeps push-to-talk", () => {
  it("a press of the mic (talk) claims it on every road, not only when it is already open", () => {
    // today: talk() calls e.claim() only when the mic is already open ("once"); a press while "Your turn" plays goes
    // through listen(true) with no claim, and the reopen after the interrupted line takes the mic back as auto
    const onceAt = talkBody.indexOf('if (e.mode === "once")');
    const onceBlock = onceAt < 0 ? "" : blockAt(talkBody, onceAt);
    const outside = talkBody.replace(onceBlock, "");
    const listenClaims = /\.claim\(\)/.test(listenBody);
    expect(/\.claim\(\)/.test(outside) || listenClaims, "talk() (outside the already-open branch) or listen(true) calls claim()").toBe(true);
  });
  it("the busy retry ('Sorry, I missed that') keeps the student's push-to-talk, and a line that was not push-to-talk stays auto", () => {
    // today: if (r.text === "busy") listen(); : always an auto reopen, so the student's retry is not push-to-talk
    const fail = ifBlock(handleBody, "!r.ok)");
    expect(fail, "the busy retry reopens the mic").toMatch(/r\.text === "busy"/);
    const keeps = /listen\([^)]*\bpushToTalk\b/.test(fail) || /\bpushToTalk\b[^;\n]*\.claim\(\)/.test(fail) || /\.claim\([^)]*\bpushToTalk\b/.test(fail);
    expect(keeps, `the retry passes on pushToTalk (claim() when the line was push-to-talk): ${fail.replace(/\s+/g, " ").slice(0, 300)}`).toBe(true);
    expect(fail, "never an unconditional push-to-talk reopen").not.toMatch(/listen\(true\)/);
  });
});

// =================================================================================================================
// S2. The card's OK binds to what the card showed
// =================================================================================================================
describe("S2 the card's OK approves what was shown, never what replaced it", () => {
  const params = splitAt(balanced(confirmBody, confirmBody.indexOf("(")), ",").map((p) => p.split(/[\s:=?]/)[0]);
  const shownP = params[1];
  it("confirmPending takes what was shown (a second parameter: the text, or a version or id of it)", () => {
    // today: confirmPending(okSure = false): it approves whatever pendingRef holds at click time
    expect(shownP, "confirmPending(okSure, shown)").toBeTruthy();
  });
  it("okSure is lent only when the card still holds what was shown", () => {
    // today: runPending(P.text, !!P.sure || okSure): a card_added line just before the click gets the click's OK
    expect(shownP, "confirmPending(okSure, shown)").toBeTruthy();
    const okP = params[0];
    const guardedBefore = (at: number) => {
      const before = confirmBody.slice(0, at).split("\n");
      return before.some((l, i) => /\bif\s*\(/.test(l) && new RegExp(`\\b${escapeRe(shownP)}\\b`).test(l) && /\breturn\b/.test(before.slice(i, i + 4).join("\n")));
    };
    const runs = callsOf(confirmBody, "runPending");
    expect(runs.length, "confirmPending runs the card").toBeGreaterThan(0);
    for (const c of runs) {
      const arg = resolveAliases(c.args[1] ?? "", confirmBody, 3);
      if (!new RegExp(`\\b${escapeRe(okP)}\\b`).test(arg)) continue;
      const tied = new RegExp(`\\b${escapeRe(shownP)}\\b`).test(arg) || guardedBefore(c.at);
      expect(tied, `${c.text}: okSure is lent with no check that the card is what was shown`).toBe(true);
    }
    expect(confirmBody, "it compares what was shown with the card now").toMatch(new RegExp(`[!=]==\\s*${escapeRe(shownP)}\\b|\\b${escapeRe(shownP)}\\s*[!=]==|\\w\\([^)]*\\b${escapeRe(shownP)}\\b`));
  });
  it("every OK passes what was shown; the click passes the card it rendered (the pending state, not pendingRef)", () => {
    // today: onClick={() => confirmPending(true)}
    const calls = callsOf(APP, "confirmPending");
    expect(calls.length, "the click and the spoken go").toBeGreaterThanOrEqual(2);
    for (const c of calls) expect(c.args.length, `${c.text}: what was shown`).toBeGreaterThanOrEqual(2);
    const clicks = calls.filter((c) => /onClick=\{\(\) =>\s*$/.test(APP.slice(Math.max(0, c.at - 40), c.at)));
    expect(clicks.length, "the Go button").toBeGreaterThan(0);
    for (const c of clicks) {
      expect(c.args[1] ?? "", c.text).toMatch(/\bpending\b/);
      expect(c.args[1] ?? "", c.text).not.toMatch(/pendingRef/);
    }
  });
  it("a click never approves words the card hid: the card shows the whole line, or the click carries exactly the cut text it showed", () => {
    // today: the card shows short(pending.text) (cut at 170 characters) and the click approves all of pendingRef
    const at = APP.indexOf('className="got-it__text"');
    expect(at, "the card's text").toBeGreaterThan(0);
    const div = APP.slice(at, APP.indexOf("</div>", at));
    const shown = div.match(/\{([^{}]*pending\.text[^{}]*)\}/)?.[1]?.trim() ?? "";
    expect(shown, "the card renders pending.text").not.toBe("");
    const cut = /\bshort\(|\.slice\(|\.substring\(|\.substr\(/.test(shown);
    if (!cut) return;
    const clicks = callsOf(APP, "confirmPending").filter((c) => /onClick=\{\(\) =>\s*$/.test(APP.slice(Math.max(0, c.at - 40), c.at)));
    expect(clicks.length).toBeGreaterThan(0);
    for (const c of clicks) expect((c.args[1] ?? "").replace(/\s+/g, ""), `${c.text}: the card shows ${shown}`).toBe(shown.replace(/\s+/g, ""));
  });
});

// =================================================================================================================
// S3. The do-mode nudge and the look agree on the mode
// =================================================================================================================
/** Evaluate an App expression with `env`, seeing through App's own `const helper = ...` declarations it calls. */
const evalIn = (expr: string, env: Record<string, unknown>): unknown => {
  const cache = new Map<string, unknown>();
  const declOf = (name: string): string | null => {
    const m = new RegExp(`\\n\\s*const ${escapeRe(name)}(?:: [^=]+)? = `).exec(APP);
    if (!m) return null;
    const start = m.index + m[0].length;
    // up to the `;` that ends it at depth 0
    let depth = 0;
    for (let i = start; i < APP.length; i++) {
      const c = APP[i];
      if (c === '"' || c === "'" || c === "`") {
        for (i++; i < APP.length && APP[i] !== c; i++) if (APP[i] === "\\") i++;
        continue;
      }
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth--;
      else if (c === ";" && depth === 0) return `const ${name} = ${APP.slice(start, i)};`;
    }
    return null;
  };
  const scope: Record<string, unknown> = new Proxy(env, {
    has: (t, k) => typeof k === "string" && (k in t || (!(k in globalThis) && declOf(k) !== null)),
    get: (t, k) => {
      if (typeof k !== "string") return undefined;
      if (k in t) return t[k];
      if (!cache.has(k)) {
        const d = declOf(k);
        if (!d) return undefined;
        const js = transformSync(d, { loader: "ts" }).code;
        cache.set(k, new Function("scope", `with (scope) { ${js}\nreturn ${k}; }`)(scope));
      }
      return cache.get(k);
    },
  });
  const js = transformSync(`(${expr})`, { loader: "ts" }).code.trim().replace(/;$/, "");
  return new Function("scope", `with (scope) { return ${js}; }`)(scope);
};
/** The argument App passes to doLookNoName for the router's look (as lessonPlace9 S4). */
const routerLookArg = () => {
  const at = APP.search(/rt\.kind === "look" && doLookNoName\(/);
  if (at < 0) throw new Error("routeNow's check of the router's look not found");
  return balanced(APP, APP.indexOf("doLookNoName(", at) + "doLookNoName".length);
};
/** The mode applyRoute's look runs in (`const m = ...` in its case "look"). */
const lookModeExpr = () => {
  const at = applyRouteBody.indexOf('case "look":');
  if (at < 0) throw new Error('applyRoute case "look" not found');
  const m = /const m(?:: [^=]+)? = ([^;]+);/.exec(applyRouteBody.slice(at));
  if (!m) throw new Error("applyRoute's look mode (const m = ...) not found");
  return m[1];
};
const envOf = (o: { lesson: boolean; lessonMode: string }, mode: string | undefined) => ({
  rt: { kind: "look", ...(mode ? { mode } : {}) },
  lessonModeRef: { current: o.lessonMode },
  lessonMode: o.lessonMode,
  lessonRef: { current: o.lesson ? {} : null },
});

describe("S3 the do-mode nudge and the router's look use the same mode", () => {
  const MODES = ["do", "teach", "help", undefined];
  it("with a lesson up: the mode the nudge checks is the mode the look runs in, for every router mode and lesson mode", () => {
    // today: nudge `rt.mode ?? lessonModeRef.current`, look `rt.mode ?? "teach"`: a no-name "go to 5" in a do-mode
    // lesson is nudged as "do" while the same look (a sure line) runs as "teach"
    const nudgeE = routerLookArg();
    const lookE = lookModeExpr();
    const bad: string[] = [];
    for (const lessonMode of ["do", "teach"])
      for (const mode of MODES) {
        const env = envOf({ lesson: true, lessonMode }, mode);
        const n = evalIn(nudgeE, env);
        const l = evalIn(lookE, env);
        if ((n === "do") !== (l === "do") || n !== l) bad.push(`lesson ${lessonMode}, router ${mode ?? "(none)"}: nudge checks ${String(n)}, look runs ${String(l)}`);
      }
    expect(bad, `nudge: ${nudgeE} / look: ${lookE}`).toEqual([]);
  });
  it("guard: with no lesson up, an unnamed router look never borrows a closed lesson's 'do' (the nudge cannot fire there)", () => {
    const l = evalIn(lookModeExpr(), envOf({ lesson: false, lessonMode: "do" }, undefined));
    expect(l).not.toBe("do");
  });
});

// =================================================================================================================
// S4. A bare "Milo, go" replays the last command with that command's own sure
// =================================================================================================================
describe("S4 a bare 'go' replays the last command with its own sure, never the go line's", () => {
  const goAt = handleBody.indexOf("if (isBareGo(text)) {");
  const block = goAt < 0 ? "" : blockAt(handleBody, goAt);
  it("every road that replays the last command carries that command's own sure", () => {
    // today: setPendingCmd(lastCommand.current, false, trusted) and routeRef.current(lastCommand.current), which reads
    // the turnTrusted the "Milo, go" line set: a no-name "show me the answer" from the room replays as sure
    expect(block, "the bare go").toMatch(/lastCommand/);
    const bad: string[] = [];
    let roads = 0;
    for (const c of callsOf(block, "setPendingCmd")) {
      roads++;
      const r = requiresEarlier(c.args[2] ?? "", handleBody, LAST_CMD, false);
      if (!r.ok) bad.push(`${c.text}: ${r.why}`);
    }
    for (const c of callsOf(block, "runPending")) {
      roads++;
      const r = requiresEarlier(c.args[1] ?? "", handleBody, LAST_CMD, false);
      if (!r.ok) bad.push(`${c.text}: ${r.why}`);
    }
    for (const c of callsOf(block, "routeRef.current")) {
      roads++;
      const sets = [...block.slice(0, c.at).matchAll(/turnTrusted\.current = ([^;\n]+);/g)];
      const last = sets[sets.length - 1];
      const r = last ? requiresEarlier(last[1], handleBody, LAST_CMD, false) : { ok: false, why: "no turnTrusted.current = <the command's sure> before it" };
      if (!r.ok) bad.push(`${c.text}: ${r.why}`);
    }
    expect(roads, "the bare go replays the last command").toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });
});
