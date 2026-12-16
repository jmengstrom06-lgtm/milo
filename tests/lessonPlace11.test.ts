// W2 round 11 (PR #181, review of c8f9e90). Deliberately tiny. The real Ears fed fake sound (with a fake clock), the
// real lesson decider, and source-shape checks where the rule lives in App.tsx (React, not testable here).
// THE RULE (trust): a line never borrows trust from another line, AND a line never loses its own trust to another.
//
//   B1  Don't merge across a drop in trust. merged_into_last_command (App.tsx:6508-6519) passes `trusted && LR.sure`
//       and joined_rest (:6355-6359) passes `trusted && lastCommandSure.current` (round 10). So when the earlier half
//       is a room line and the new half is the student's push-to-talk answer, the whole merged line goes untrusted
//       and the answer is never graded. Repro (acct-adjusting, answer -6550, waiting): the auto mic hears the room
//       say "who's at the door" (runs as chat, sure=false); within 15 s the student presses and says "so it's -6550";
//       the card runs "who's at the door so it's -6550" with sure=false: not graded.
//       CONTRACT: a trusted line never merges into, or joins, an untrusted earlier line. It goes on alone with its own
//       trust. The merge condition adds `&& (LR.sure || !trusted)`; joined_rest adds
//       `&& (lastCommandSure.current || !trusted)`. Two untrusted lines, two trusted lines, and a trusted earlier line
//       + an untrusted later line (sure false, as round 10 pins) still merge as before.
//   S1  Voice "Milo, go" binds to what was shown. App.tsx:6536 calls confirmPending(trusted, P.text) with P.text read
//       after STT returns, so it always matches. CONTRACT: the card text is captured when the go line begins (before
//       the STT await) and that captured text is passed; a card_added line in between makes the OK not count.
//   S2  The card's place uses the full text. bubblePos (App.tsx:7255-7289) sizes from short() of the bubble text, while
//       the card shows the full text up to 40vh (styles.css:756). CONTRACT: its place and size come from the text it
//       shows, or its height is capped to the room above its anchor (and it scrolls inside that), so its top is never
//       off-screen.
//   S3  The claim is time-bounded (ears.ts:641-658). CONTRACT: a claim expires a set time after the press: the
//       once-timeout, 7 s (ONCE_TIMEOUT, ears.ts:58). Press, stay silent, Milo talks and reopens the mic himself 8 s
//       or more later: the next line is NOT push-to-talk. Press, then speak within the window: push-to-talk.
//   Nit runNowSure is reset on the card path of setPendingCmd too (App.tsx:6680: it is set, and only the run-now road
//       reads it back).
//
// (Earlier tests that stay: lessonPlace10 B1 pins `trusted && <earlier sure>` on the merge sites; lessonPlace10 S1 pins
// the claim through an auto reopen with no time passing; lessonPlace10 S2 pins confirmPending(okSure, shown) and the
// click passing pending.text; listenFlow pins `return runPending(text);` in setPendingCmd.)
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

// ---- the room the Ears live in (as lessonPlace10) -----------------------------------------------------------------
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
import { decideLesson, decideOnMac, type How, type LessonState, type RouteSeen } from "../src/main/lessonDecider";
import { planLesson, type PBox, type PStep } from "../src/main/lessonParts";
import { Ears } from "../src/renderer/ears";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP = readFileSync(resolve(ROOT, "src/renderer/App.tsx"), "utf8");
const CSS = readFileSync(resolve(ROOT, "src/renderer/styles.css"), "utf8");

// ---- source helpers (as lessonPlace10) -----------------------------------------------------------------------------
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
const setPendingBody = sliceFrom("function setPendingCmd(", "\n  }\n");
/** The `{ ... }` block that starts at the first `{` at or after `at` in `body` (braces included). */
const blockAt = (body: string, at: number) => {
  const open = body.indexOf("{", at);
  return body.slice(open, open + balanced(body, open).length + 2);
};
/** From a bb("<event>" mark to the `return;` that ends that road. */
const roadAfter = (body: string, event: string) => {
  const a = body.indexOf(`bb("${event}"`);
  if (a < 0) throw new Error(`bb("${event}") not found`);
  return body.slice(a, body.indexOf("return;", a) + "return;".length);
};
const stripOuter = (s: string): string => {
  let t = s.trim().replace(/^!!\s*/, "").replace(/^Boolean\(([\s\S]*)\)$/, "$1").trim();
  while (t.startsWith("(") && balanced(t, 0).length === t.length - 2) t = t.slice(1, -1).trim().replace(/^!!\s*/, "");
  return t;
};
/** As balanced, but it also skips regex literals (`/(a|b)[.!]*$/i`), whose brackets need not match. */
function balancedJs(s: string, open: number): string {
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
    if (c === "/" && s[i + 1] !== "*") {
      const prev = /(\S)\s*$/.exec(s.slice(Math.max(0, i - 40), i))?.[1] ?? "";
      const word = /(\w+)\s*$/.exec(s.slice(Math.max(0, i - 40), i))?.[1] ?? "";
      if (/[(,=!&|?:[;{}+\-*%<>~^]/.test(prev) || word === "return" || word === "typeof") {
        let cls = false;
        for (i++; i < s.length; i++) {
          if (s[i] === "\\") i++;
          else if (s[i] === "[") cls = true;
          else if (s[i] === "]") cls = false;
          else if (s[i] === "/" && !cls) break;
        }
        continue;
      }
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) return s.slice(open + 1, i);
    }
  }
  throw new Error(`no matching bracket at ${open}: ${s.slice(open, open + 80)}`);
}
/** The conditions of every `if (<cond>) { ... }` in `body` whose block holds `at` (outermost first). */
const enclosingIfs = (body: string, at: number): string[] => {
  const out: string[] = [];
  for (const m of body.slice(0, at).matchAll(/(?<![\w$.])if \(/g)) {
    const p = (m.index ?? 0) + m[0].length - 1;
    const cond = balancedJs(body, p);
    let q = p + cond.length + 2;
    while (/\s/.test(body[q] ?? "")) q++;
    if (body[q] !== "{") continue;
    const end = q + balancedJs(body, q).length + 1;
    if (q < at && at < end) out.push(cond);
  }
  return out;
};
/** Evaluate an App expression with `env`, seeing through App's own `const helper = ...` declarations it calls. */
const declOf = (name: string): string | null => {
  const m = new RegExp(`\\n\\s*const ${escapeRe(name)}(?:: [^=]+)? = `).exec(APP);
  if (!m) return null;
  const start = m.index + m[0].length;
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
const evalIn = (expr: string, env: Record<string, unknown>): unknown => {
  const cache = new Map<string, unknown>();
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

// =================================================================================================================
// B1. A trusted line never merges into, or joins, an untrusted earlier line
// =================================================================================================================
/** The trust parts of the conditions that guard a merge site (every enclosing if, split at its top-level `&&`): the
 *  operands that name this line's trust or an earlier line's sure. */
const trustGuards = (event: string) => {
  const at = handleBody.indexOf(`bb("${event}"`);
  if (at < 0) throw new Error(`bb("${event}") not found`);
  const conds = enclosingIfs(handleBody, at);
  if (!conds.length) throw new Error(`no if guards bb("${event}")`);
  return conds.flatMap((c) => splitAt(stripOuter(c), "&&")).filter((o) => /\btrusted\b|\bsure\b|Sure\b/.test(o));
};
/** The env of a merge: this line's trust and the earlier line's own sure (lastRun and lastCommand alike). */
const mergeEnv = (trusted: boolean, earlierSure: boolean, earlier = "who's at the door") => ({
  trusted,
  LR: { text: earlier, at: Date.now() - 2000, sure: earlierSure },
  lastRun: { current: { text: earlier, at: Date.now() - 2000, sure: earlierSure } },
  lastCommand: { current: earlier },
  lastCommandAt: { current: Date.now() - 2000 },
  lastCommandSure: { current: earlierSure },
  pendingRef: { current: null },
});
/** Does the merge site let this line merge (every trust guard true)? The other parts of the condition (the words, the
 *  time) are taken as met: the repro meets them ("so ..." connects, within 5 s). */
const mayMerge = (event: string, trusted: boolean, earlierSure: boolean) =>
  trustGuards(event).every((o) => {
    try {
      return !!evalIn(o, mergeEnv(trusted, earlierSure));
    } catch (err) {
      throw new Error(`cannot evaluate the guard ${o}: ${String(err)}`);
    }
  });
/** The sure the merged line goes to the card with (setPendingCmd's third argument, evaluated). */
const mergedSure = (event: string, trusted: boolean, earlierSure: boolean) => {
  const calls = callsOf(roadAfter(handleBody, event), "setPendingCmd");
  expect(calls.length, `${event} goes to the card`).toBe(1);
  return !!evalIn(calls[0].args[2] ?? "", mergeEnv(trusted, earlierSure));
};
const SITES = [
  ["merged_into_last_command (LR.sure)", "merged_into_last_command"],
  ["joined_rest (lastCommandSure)", "joined_rest"],
] as const;

describe("B1 a trusted line never merges into, or joins, an untrusted earlier line", () => {
  it.each(SITES)("%s: the student's trusted line after a room line does not merge (it goes on alone)", (_n, ev) => {
    // today: no trust in the merge condition: "who's at the door" (sure false) + the student's "so it's -6550"
    // (trusted) merge, and the merged line goes to the card with trusted && false = false: never graded
    expect(mayMerge(ev, true, false), `guards: ${JSON.stringify(trustGuards(ev))}`).toBe(false);
  });
  it.each(SITES)("guard, %s: two untrusted lines still merge (sure false)", (_n, ev) => {
    expect(mayMerge(ev, false, false)).toBe(true);
    expect(mergedSure(ev, false, false)).toBe(false);
  });
  it.each(SITES)("guard, %s: two trusted lines still merge (sure true)", (_n, ev) => {
    expect(mayMerge(ev, true, true)).toBe(true);
    expect(mergedSure(ev, true, true)).toBe(true);
  });
  it.each(SITES)("guard, %s: a trusted earlier line + an untrusted later line still merges, with sure false (round 10)", (_n, ev) => {
    expect(mayMerge(ev, false, true)).toBe(true);
    expect(mergedSure(ev, false, true)).toBe(false);
  });
  it("the merge condition reads `LR.sure || !trusted` and joined_rest `lastCommandSure.current || !trusted` (source shape)", () => {
    // today: neither condition names the earlier line's sure, so a trust drop never stops the merge
    const want = (ops: string[], earlier: RegExp) =>
      ops.some((o) => {
        const parts = splitAt(stripOuter(o), "||").map(stripOuter);
        return parts.length === 2 && parts.some((p) => earlier.test(p)) && parts.some((p) => /^!\s*trusted$/.test(p));
      });
    expect(want(trustGuards("merged_into_last_command"), /^LR\.sure$|^lastRun\.current\??\.sure$/), JSON.stringify(trustGuards("merged_into_last_command"))).toBe(true);
    expect(want(trustGuards("joined_rest"), /^lastCommandSure\.current$/), JSON.stringify(trustGuards("joined_rest"))).toBe(true);
  });
});

// ---- the end-to-end decision: the repro, through App's own merge rule and the real decider -------------------------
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
const ACCT = prob("acct-adjusting");
const K_NEG = "Your turn. What is the total change in net income? Give a negative number for a decrease. -6,550";
const ACCT_PLAN = planLesson(
  {
    steps: ACCT.parts.flatMap((x) => [0, 1].map((k) => ({ part: x.label, say: `Part ${x.label}, ${k ? "then the method" : "first the setup"}.`, write: `${x.label}${k ? "ii" : "i"}` }))) as PStep[],
    problem_text: pageText(ACCT),
    target_label: String(ACCT.number),
  },
  WHOLE,
  ACCT.parts.map((x, i) => ({ label: x.label, starts: x.ask.split(" ").slice(0, 4).join(" "), answer: ansOf(x), box: PART_BOX(i) })),
);
const WAITING = { plan: ACCT_PLAN, cur: ACCT.parts.length - 1, waiting: false, canResume: false, problemText: pageText(ACCT), awaitingAnswer: true, answerKey: K_NEG } as LessonState;
const ROUTES: [string, RouteSeen][] = [["router: lesson/question", { kind: "lesson", lesson_action: "question" }], ["router: chat", { kind: "chat" }], ["router down", null]];
/** Graded: a sure answer in parse (runs at once to the grader), nothing on the Mac that keeps it, and the decider's
 *  answer on every route (as lessonPlace9's expectTrustedGraded). */
const gradedWhy = (text: string, sure: boolean): string[] => {
  const why: string[] = [];
  const it0 = parse(text, { inLesson: true, awaitingAnswer: true, pendingAsk: false, answerKey: K_NEG, problemText: pageText(ACCT), trusted: sure });
  if (it0.kind !== "answer" || !isSure(it0, text, true)) why.push(`parse: ${it0.kind}${isSure(it0, text, true) ? "" : " (not sure)"}`);
  const mac = decideOnMac(text, WAITING, sure);
  if (mac && ["none", "say", "stop"].includes(mac.do)) why.push(`on the Mac: ${mac.do}`);
  const how: How = { trusted: sure };
  for (const [rn, rt] of ROUTES) {
    const d = decideLesson(text, WAITING, rt, how).do;
    if (d !== "answer") why.push(`${rn}: ${d}`);
  }
  return why;
};
/** What App does with the student's line after the room's line: merged (text + sure as the merge site passes it), or
 *  alone with its own trust. */
const afterRoomLine = (event: string, room: string, student: string, trusted: boolean, roomSure: boolean) =>
  mayMerge(event, trusted, roomSure)
    ? { merged: true, text: `${room.replace(/[.!?]+$/, "")} ${student}`, sure: mergedSure(event, trusted, roomSure) }
    : { merged: false, text: student, sure: trusted };

describe("B1 end to end: the room's line, then the student's push-to-talk answer, is graded", () => {
  it("guard: the student's line alone ('so it's -6550', trusted) is graded by the real decider", () => {
    expect(gradedWhy("so it's -6550", true)).toEqual([]);
  });
  it("guard: merged with the room's line and its sure false (round 10's merged sure), it is not graded (so it must not merge)", () => {
    for (const room of ["who's at the door", "it's 7 o'clock"]) expect(gradedWhy(`${room} so it's -6550`, false).length, room).toBeGreaterThan(0);
  });
  it.each(SITES)("%s: 'who's at the door' / 'it's 7 o'clock' (room, sure false), then the student presses and says 'so it's -6550' -> graded", (_n, ev) => {
    // today: the two merge into "who's at the door so it's -6550" with sure false: the card runs it as chat, ungraded
    for (const room of ["who's at the door", "it's 7 o'clock"]) {
      const r = afterRoomLine(ev, room, "so it's -6550", true, false);
      expect(r.merged, `${room}: merged into "${r.text}" (sure ${r.sure})`).toBe(false);
      expect(gradedWhy(r.text, r.sure), `${room}: "${r.text}" (sure ${r.sure})`).toEqual([]);
    }
  });
});

// =================================================================================================================
// S1. Voice "Milo, go" binds to the card text captured when the go line began
// =================================================================================================================
describe("S1 a spoken 'Milo, go' approves the card text captured when the line began, before the STT await", () => {
  const sttAt = handleBody.indexOf("await window.milo.stt(");
  const pAt = handleBody.indexOf("const P = pendingRef.current;");
  const goAt = pAt < 0 ? -1 : handleBody.indexOf("if (isBareGo(text) ||", pAt);
  const goBlock = goAt < 0 ? "" : blockAt(handleBody, goAt);
  const goCalls = callsOf(goBlock, "confirmPending");
  it("the spoken go passes a captured text, never the live card read after the STT await (P.text, pendingRef)", () => {
    // today: confirmPending(trusted, P.text): P is read after STT returns, so `shown` always matches the card now
    expect(sttAt, "handle awaits the STT").toBeGreaterThan(0);
    expect(goCalls.length, "the spoken go confirms the card").toBeGreaterThan(0);
    for (const c of goCalls) {
      const shown = c.args[1] ?? "";
      expect(shown, `${c.text}: what was shown`).not.toBe("");
      expect(shown, `${c.text}: the live card (read after the STT await) always matches`).not.toMatch(/(?<![\w$.])P\b|pendingRef/);
    }
  });
  it("that text is taken before the await: in handle before `await window.milo.stt(`, or when the line was heard (passed in), and never re-read after", () => {
    expect(goCalls.length).toBeGreaterThan(0);
    const params = splitAt(balanced(handleBody, handleBody.indexOf("(", handleBody.indexOf("const handle = async"))), ",").map((p) => p.split(/[\s:=?]/)[0]);
    for (const c of goCalls) {
      const shown = c.args[1] ?? "";
      const id = /^[A-Za-z_$][\w$]*/.exec(shown)?.[0] ?? "";
      expect(id, `${c.text}: a captured name`).not.toBe("");
      const re = escapeRe(id);
      const decl = new RegExp(`\\b(?:const|let)\\s+(?:\\{[^}]*\\b${re}\\b[^}]*\\}|${re})(?:\\s*:[^=]+)?\\s*=\\s*([^;\\n]+)`).exec(handleBody);
      const refSet = [...APP.matchAll(new RegExp(`\\b${re}\\.current\\s*=(?!=)\\s*([^;\\n]+)`, "g"))];
      const hStart = APP.indexOf(handleBody);
      const hEnd = hStart + handleBody.length;
      let ok = false;
      let where = "";
      if (decl) {
        where = `const ${id} = ${decl[1]} at ${decl.index} (STT at ${sttAt})`;
        ok = decl.index < sttAt && /pending/i.test(decl[1]);
      } else if (params.includes(id)) {
        // passed in by the caller (take / onUtterance / onTranscript), captured from the card when the line was heard
        const callers = sliceFrom("const take = async", "const handle = async (");
        where = `handle's parameter ${id}`;
        ok = /pending/i.test(callers);
      } else if (refSet.length) {
        // a ref: set from the card outside handle (when the line began), or in handle before the await
        where = refSet.map((m) => m[0]).join(" | ");
        ok = refSet.some((m) => /pending/i.test(m[1]) && (m.index! < hStart || m.index! > hEnd || m.index! - hStart < sttAt));
      }
      expect(ok, `${c.text}: ${where || "no capture of the card's text found"}`).toBe(true);
      // never re-read from the card after the await
      const after = handleBody.slice(sttAt);
      const reassigned = new RegExp(`(?<![\\w$.])${re}(?:\\.current)?\\s*=(?!=)\\s*[^;\\n]*pending`).exec(after);
      expect(reassigned?.[0] ?? null, `${id} is re-read from the card after the STT await`).toBeNull();
    }
  });
});

// =================================================================================================================
// S2. The card's place uses the text it shows
// =================================================================================================================
/** A `const name = ...;` declaration in App (to its `;` at depth 0), or a function `function name(...) {...}`. */
const declText = (name: string): string => {
  const d = declOf(name);
  if (d) return d;
  const f = APP.indexOf(`function ${name}(`);
  return f < 0 ? "" : APP.slice(f, f + `function ${name}`.length + 2 + balanced(APP, f + `function ${name}`.length).length) + blockAt(APP, f + `function ${name}`.length);
};
/** Drop every short(...) call (the cut text) from `s`. */
const withoutShort = (s: string) => {
  let out = s;
  for (let at = out.search(/(?<![\w$.])short\(/); at >= 0; at = out.search(/(?<![\w$.])short\(/)) {
    const open = out.indexOf("(", at);
    out = out.slice(0, at) + out.slice(open + balanced(out, open).length + 2);
  }
  return out;
};
const cssRules = (sel: string) =>
  [...CSS.matchAll(new RegExp(`(?:^|[}\\n,])\\s*${escapeRe(sel)}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]);

describe("S2 the card's place and size come from the text it shows, or it is capped to the room above its anchor", () => {
  it("the 'Got it' card is placed from pending.text in full (not short()), or its height is capped and it scrolls inside", () => {
    // today: <div className="got-it" style={bStyle}>, bStyle = bubblePos(), which measures short(bubble ?? heard ??
    // live): never the card's text. Its upward spot (`bottom: H - pos.y + 4`) has no height cap, and .got-it does not
    // scroll, so a long card (text up to 40vh, plus its label, buttons and hint) runs off the top of the screen
    const at = APP.indexOf('className="got-it" style={');
    expect(at, "the card").toBeGreaterThan(0);
    const styleExpr = balanced(APP, APP.indexOf("{", at + 'className="got-it" style='.length - 1));
    // the code that makes that style: its expression, the const it names, and the functions those call (one level)
    let code = styleExpr;
    for (const id of new Set([...styleExpr.matchAll(/[A-Za-z_$][\w$]*/g)].map((m) => m[0]))) code += "\n" + declText(id);
    for (const id of new Set([...code.matchAll(/([A-Za-z_$][\w$]*)\(/g)].map((m) => m[1]))) if (/pos|style|place|card|fit/i.test(id)) code += "\n" + declText(id);
    const measured = /\bpending(?:Ref\.current)?\??\.text\b/.test(withoutShort(code));
    const capped = /\bmaxHeight\b/.test(code);
    const card = cssRules(".got-it").join(";");
    const text = cssRules(".got-it__text").join(";");
    const scrolls = /overflow(?:-y)?\s*:\s*(?:auto|hidden|scroll)/.test(card) || (/max-height\s*:[^;]*var\(--/.test(text) && /["']--[\w-]+["']\s*:/.test(code));
    expect(measured || (capped && scrolls), `measured from pending.text: ${measured}; capped: ${capped}; .got-it scrolls in its cap: ${scrolls}\nstyle: ${styleExpr}`).toBe(true);
  });
});

// =================================================================================================================
// S3. The claim is time-bounded: the once-timeout, 7 s after the press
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
  for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0);
};
/** The student presses (opens the mic, or claims Milo's open mic), stays silent while Milo talks for `waitMs` (no
 *  sound reaches the ears: the clock moves), then Milo reopens the mic himself and the student says one line. What
 *  the ears report as push-to-talk for it. */
const claimThenWait = async (smart: boolean, first: "student" | "auto", waitMs: number) => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const e = new Ears();
  e.setSmart(smart);
  (e as unknown as { open: () => Promise<void> }).open = async () => {};
  (e as unknown as { close: () => Promise<void> }).close = async () => {};
  const ptt: boolean[] = [];
  e.onUtterance = (_w, p) => void ptt.push(p);
  e.onTranscript = (_t, p) => void ptt.push(p);
  const setMode = e.setMode.bind(e) as unknown as (m: string, o?: { auto?: boolean }) => Promise<void>;
  await setMode("once", first === "auto" ? { auto: true } : undefined);
  e.claim();
  await vi.advanceTimersByTimeAsync(waitMs);
  await setMode("once", { auto: true });
  feed(e, 18, voice);
  feed(e, 40, quiet);
  await flush();
  if (smart) (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ turn: 0, confidence: 1, type: "end", text: "so it's -6550" });
  await flush();
  return ptt;
};
const EARS = [
  ["the mic on this Mac (onUtterance)", false],
  ["smart ears (onTranscript)", true],
] as const;

describe("S3 the ears: a claim expires 7 s after the press (the once-timeout)", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(EARS)("%s: press, silent, Milo reopens the mic himself 8 s later -> the next line is NOT push-to-talk", async (_n, smart) => {
    // today: the claim has no clock: it lasts until a line ends or the mic goes off, so any later auto reopen (and the
    // room's next line on it) is reported as the student's push-to-talk
    expect(await claimThenWait(smart, "student", 8000), "student's open + claim, 8 s, auto reopen").toEqual([false]);
    expect(await claimThenWait(smart, "auto", 8000), "a press on Milo's open mic, 8 s, auto reopen").toEqual([false]);
  });
  it.each(EARS)("%s: long after the press (30 s) the claim is long gone", async (_n, smart) => {
    expect(await claimThenWait(smart, "student", 30000)).toEqual([false]);
  });
  it.each(EARS)("guard, %s: press, then speak within the window (3 s, 6 s) -> push-to-talk", async (_n, smart) => {
    for (const ms of [0, 3000, 6000]) {
      expect(await claimThenWait(smart, "student", ms), `${ms} ms`).toEqual([true]);
      expect(await claimThenWait(smart, "auto", ms), `${ms} ms (a press on Milo's open mic)`).toEqual([true]);
    }
  });
});

// =================================================================================================================
// Nit. runNowSure is reset on the card path too
// =================================================================================================================
describe("Nit runNowSure never outlives setPendingCmd's card path", () => {
  it("setPendingCmd sets runNowSure only for the run-now road, or puts it back to false when it shows the card", () => {
    // today: `turnTrusted.current = runNowSure.current = sure;` before the run-now check: when the card shows instead,
    // runNowSure stays as this line's sure, for some later runPending(text) with no sure to read
    const runNow = setPendingBody.indexOf("return runPending(text)");
    expect(runNow, "the run-now road").toBeGreaterThan(0);
    const lineStart = setPendingBody.lastIndexOf("\n", runNow);
    const lineEnd = setPendingBody.indexOf("\n", runNow);
    const before = setPendingBody.slice(0, lineStart);
    const card = setPendingBody.slice(lineEnd);
    const setsSure = /runNowSure\.current\s*=(?!=)\s*(?!false\b)/.test(before);
    const resets = /runNowSure\.current\s*=(?!=)\s*false\b/.test(card);
    expect(!setsSure || resets, `runNowSure is set before the run-now check (${setsSure}) and not reset on the card path (${resets})`).toBe(true);
  });
});
