// W2 round 15 (PR #181, review of d403422). Same harness as lessonPlace14 (the real Ears fed fake sound on a fake
// clock, App's own microphone effect RUN with the real pure helpers it imports, stubbed effects as recorders), with a
// REAL plan up while he waits (planRef / partNow), single-part and multi-part, so App's own lessonState() is the
// real one. "The room": a line on the mic Milo reopened himself after "Your turn" (Ears mode "once", not trusted).
//
//   B1  Repeat and talk speed with no name are dead while he waits. The round-14 guard
//       `if (waitHold && !answersHim(text)) return waitRoad();` (App.tsx:6720) runs before the instant road
//       (App.tsx:6721-6729), so "can you repeat that" / "slow down" on the reopened mic go to waitRoad: decideOnMac has
//       nothing for them (single-part: all of them; multi-part: the speed lines), so he says WAIT_NEEDS_NAME
//       (rate-limited) and nothing happens. On 40ab55a the instant road sent them to routeRef, and routeNow handled
//       them on this Mac (App.tsx:5531 talk_speed, :5534 repeat; isSure: no getRoute).
//       CONTRACT: while he waits, repeat and talk speed with no name work on this Mac, single-part or multi-part, and
//       do what 40ab55a / main does: repeat his last line, or change the talk speed. Never the router: no runPending,
//       no getRoute, no window.milo.route. (Passing roads: routeRef(line) for a line parse reads as repeat /
//       talk_speed and isSure takes, as 40ab55a; or say(lastSaid) / partCtl.nav(repeat) / setTalkSpeed(dir) straight
//       from handle; or, multi-part repeat only, the lesson road on this Mac with decideOnMac's nav repeat, as today.)
//   B1  A line with "Milo" in it is never silently rate-limited. On the reopened mic the on-Mac "Milo" check runs
//       only with a card up (ears.ts:1656 `if (confirm && gate !== "open")`; confirmLine is set only in mode
//       "always", ears.ts:605 / :1330, from e.needCheck, App.tsx:6265), so "Milo, what time is dinner" there is not
//       trusted, gets waitRoad, and (after any nudge in the last 30 s, App.tsx:6432) silence. And his nudge there,
//       "say Milo first", is advice that does not work on that mic.
//       CONTRACT (either way passes, both stated here):
//         (a) while he waits, "Milo" is checked on this Mac on that mic too (as on the card path), so "Milo, ..."
//             said there is trusted and goes on as by name (runPending(line, true)); or
//         (b) the wording on that mic tells him to press the mic (every nudge said there), and a "Milo" line there
//             always gets a reply (never the rate limit's silence).
//       (In this harness the Mac's own check says "woke" for a line with "Milo" in it, and "no" for any other line.)
//       NOTE for (b): lessonPlace14 B1 pins the reopened mic's nudge as exactly WAIT_NEEDS_NAME (read from App.tsx), so
//       (b) is reached by changing WAIT_NEEDS_NAME's own words (a separate press-the-mic line only on that mic would
//       trip lessonPlace14). Both (a) and (b) were tried against lessonPlace3-15 here: all green.
//       Cases (single-part, reopened mic): "can you repeat that" repeats the question; "Milo, repeat that" repeats it
//       too; "what time is dinner", then "Milo, what time is dinner": the second is never silent.
//   S1  The BARE_OK refusal (App.tsx:6648-6655: a bare yes / ok / sure to a card that is not sure, while he waits) is
//       only setBubble("Click Go, or say “Milo, go”."), never spoken, and the same string is built again for the
//       mayConfirm refusal (App.tsx:6660). CONTRACT: the BARE_OK refusal is spoken (say), and the line is one const
//       in App.tsx used at both places (no "Click Go" string literal left at either).
//   Not here: B2 (room chat reaching the grader through the lesson road's short-reply catch-all) is deferred.
//   Guards: everything in lessonPlace3-14; "stop" stops; answers are graded; no room line newly reaches
//   route / runPending; #183's answer window (listenL3 / listenL3b) unchanged.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

// ---- the room the Ears live in (as lessonPlace11) -----------------------------------------------------------------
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

// ---- source helpers (as lessonPlace11) -----------------------------------------------------------------------------
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The text between the bracket at `open` and its match. Skips strings, template text, comments and regex literals. */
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
    if (c === "/" && s[i + 1] === "*") {
      i = s.indexOf("*/", i + 2) + 1;
      if (i <= 0) break;
      continue;
    }
    if (c === "/") {
      const prev = /(\S)\s*$/.exec(s.slice(Math.max(0, i - 40), i))?.[1] ?? "";
      const word = /(\w+)\s*$/.exec(s.slice(Math.max(0, i - 40), i))?.[1] ?? "";
      if (/[(,=!&|?:[;{}+\-*%<>~^]/.test(prev) || word === "return" || word === "typeof") {
        let cls = false;
        for (i++; i < s.length; i++) {
          if (s[i] === "\\") i++;
          else if (s[i] === "[") cls = true;
          else if (s[i] === "]") cls = false;
          else if (s[i] === "/" && !cls) break;
          else if (s[i] === "\n") break;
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
/** Split `s` at top-level `sep`: not inside brackets or strings. */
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
  const re = new RegExp(`(?<![\\w.$])${escapeRe(name)}\\(`, "g");
  const out: { at: number; args: string[]; text: string }[] = [];
  for (const m of body.matchAll(re)) {
    const at = m.index ?? 0;
    const before = body.slice(Math.max(0, at - 12), at);
    if (/const\s+$|function\s+$/.test(before)) continue;
    const inner = balancedJs(body, at + m[0].length - 1);
    out.push({ at, args: splitAt(inner, ","), text: `${name}(${inner})` });
  }
  return out;
};
/** A `const name = ...;` declaration in App (to its `;` at depth 0): the first one, as lessonPlace11's declOf. */
const declOf = (name: string): string | null => {
  const m = new RegExp(`\\n\\s*const ${escapeRe(name)}(?:: [^=\\n]+)? = `).exec(APP);
  if (!m) return null;
  const start = m.index + m[0].length;
  let depth = 0;
  for (let i = start; i < APP.length; i++) {
    const c = APP[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < APP.length && APP[i] !== c; i++) if (APP[i] === "\\") i++;
      continue;
    }
    if (c === "/" && APP[i + 1] === "/") {
      i = APP.indexOf("\n", i);
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if ((c === ";" || c === "\n") && depth === 0 && (c === ";" || !/[=+\-*/&|?:,.(]\s*$/.test(APP.slice(start, i)))) {
      if (c === "\n" && !APP.slice(start, i).trim()) continue;
      return `const ${name} = ${APP.slice(start, i)};`;
    }
  }
  return null;
};
/** `function name(...) {...}` in App (a component-level function declaration). */
const fnDecl = (name: string): string | null => {
  const f = APP.indexOf(`function ${name}(`);
  if (f < 0) return null;
  const p = f + `function ${name}`.length;
  const params = balancedJs(APP, p);
  const open = APP.indexOf("{", p + params.length + 2);
  return APP.slice(f, open) + "{" + balancedJs(APP, open) + "}";
};

// ---- App's imports: the real pure helpers its code calls ------------------------------------------------------------
const IMPORTS = new Map<string, { from: string; orig: string; dflt: boolean }>();
for (const m of APP.matchAll(/^import\s+(?!type\s)([\s\S]*?)\s+from\s+"([^"]+)";/gm)) {
  const spec = m[1];
  const br = /\{([\s\S]*)\}/.exec(spec);
  if (br)
    for (const n of br[1].split(",")) {
      const t = n.trim();
      if (!t || /^type\s/.test(t)) continue;
      const [orig, as] = t.split(/\s+as\s+/);
      IMPORTS.set((as ?? orig).trim(), { from: m[2], orig: orig.trim(), dflt: false });
    }
  const def = /^([A-Za-z_$][\w$]*)/.exec(spec.replace(/\{[\s\S]*\}/, "").trim());
  if (def) IMPORTS.set(def[1], { from: m[2], orig: "default", dflt: true });
}
/** Modules never loaded here (sound, voice, React components with side effects): their names stay stubs. */
const SKIP_MODULE = /(?:^|\/)(?:sfx|tts|voice|Milo|audio)(?:\.tsx?)?$/;
const MODS = new Map<string, Record<string, unknown>>();
const loadFor = async (code: string) => {
  const ids = new Set([...code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  for (const id of ids) {
    const imp = IMPORTS.get(id);
    if (!imp || SKIP_MODULE.test(imp.from) || MODS.has(imp.from)) continue;
    try {
      MODS.set(imp.from, (await import(/* @vite-ignore */ resolve(ROOT, "src/renderer", imp.from))) as Record<string, unknown>);
    } catch {
      MODS.set(imp.from, {});
    }
  }
};
const imported = (name: string): unknown => {
  const imp = IMPORTS.get(name);
  if (!imp) return undefined;
  const mod = MODS.get(imp.from);
  return mod ? mod[imp.orig] : undefined;
};

const JS = new Map<string, string>();
const tsToJs = (code: string) => {
  let js = JS.get(code);
  if (js === undefined) JS.set(code, (js = transformSync(code, { loader: "ts" }).code));
  return js;
};
// ---- run App code: env first, then App's imports, then App's own `const` helpers, then a recording stub -------------
const useRef = (v: unknown) => ({ current: v });
const fallback = (name: string, missing: Set<string>) => {
  missing.add(name);
  const f = function () {
    return undefined;
  } as unknown as Record<string, unknown>;
  f.current = undefined;
  return f;
};
const appScope = (env: Record<string, unknown>, missing = new Set<string>()) => {
  const cache = new Map<string, unknown>();
  const scope: Record<string, unknown> = new Proxy(env, {
    has: (t, k) => typeof k === "string" && (k in t || !(k in globalThis)),
    get: (t, k) => {
      if (typeof k !== "string") return undefined;
      if (k in t) return t[k];
      if (cache.has(k)) return cache.get(k);
      if (IMPORTS.has(k)) {
        const v = imported(k);
        if (v !== undefined) return cache.set(k, v), v;
        return cache.set(k, fallback(k, missing)), cache.get(k);
      }
      const d = declOf(k) ?? fnDecl(k);
      if (d) {
        cache.set(k, undefined);
        const js = tsToJs(d);
        cache.set(k, new Function("scope", `with (scope) { ${js}\nreturn ${k}; }`)(scope));
        return cache.get(k);
      }
      return cache.set(k, fallback(k, missing)), cache.get(k);
    },
    set: (t, k, v) => {
      if (typeof k === "string") t[k] = v;
      return true;
    },
  });
  return scope;
};
const evalApp = (expr: string, env: Record<string, unknown>, missing?: Set<string>): unknown => {
  const js = tsToJs(`(${expr})`).trim().replace(/;$/, "");
  return new Function("scope", `with (scope) { return ${js}; }`)(appScope(env, missing));
};

// ---- App's microphone effect -----------------------------------------------------------------------------------------
const EFFECT_AT = APP.indexOf("// Wire up the microphone once.");
const EFFECT_FN = (() => {
  const u = APP.indexOf("useEffect(", EFFECT_AT);
  const arrow = APP.indexOf("=>", u);
  const open = APP.indexOf("{", arrow);
  return `() => {${balancedJs(APP, open)}}`;
})();
const handleBody = (() => {
  const a = EFFECT_FN.indexOf("const handle = async (");
  const b = EFFECT_FN.indexOf("heardRef.current =", a);
  return EFFECT_FN.slice(a, b);
})();

const FRAME = 1024;
const MS = (FRAME * 1000) / 16000; // 64 ms a frame
const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const voice = tone(0.2);
const quiet = () => new Float32Array(FRAME);
/** Frames into the Ears, the clock moving 64 ms with each (so a line's start and its end are different times). */
const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
    vi.advanceTimersByTime(MS);
  }
};
const flush = async () => {
  for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(0);
};
type Deferred<T> = { p: Promise<T>; res: (v: T) => void };
const deferred = <T,>(): Deferred<T> => {
  let res!: (v: T) => void;
  const p = new Promise<T>((r) => (res = r));
  return { p, res };
};
/** His plan while he waits (round 15): one part, or parts a and b (he is on part a). */
const SINGLE_PLAN = { problem: "12", parts: [{ label: "", steps: [] }] };
const MULTI_PLAN = { problem: "12", parts: [{ label: "a", steps: [] }, { label: "b", steps: [] }] };
/** His last line (lastSaid): what a repeat says again. */
const LAST_SAID = "Your turn. What is the depreciation expense for one year?";
type Card = { text: string; sure?: boolean; needsOk?: boolean; started: number; unfinished?: boolean };
type World = {
  e: Ears;
  pendingRef: { current: Card | null };
  awaiting: { current: { on: boolean; wrong: number } };
  stt: Deferred<{ ok: true; text: string }>[];
  log: { what: string; args: unknown[] }[];
  missing: Set<string>;
  calls: (what: string) => unknown[][];
  env: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
/** Mount App's microphone effect on a real Ears. `waiting`: a lesson is up and he waits on the answer to `key`. */
const mount = async (o: { waiting?: boolean; key?: string; problem?: string; noPlan?: boolean } = {}): Promise<World> => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  await loadFor(EFFECT_FN);
  const e = new Ears();
  (e as unknown as { open: () => Promise<void> }).open = async () => {};
  (e as unknown as { close: () => Promise<void> }).close = async () => {};
  const log: World["log"] = [];
  const rec = (what: string, ret?: (...a: unknown[]) => unknown) => (...args: unknown[]) => {
    log.push({ what, args });
    return ret ? ret(...args) : undefined;
  };
  const stt: World["stt"] = [];
  const pendingRef: World["pendingRef"] = { current: null };
  const awaiting = { current: { on: !!o.waiting, wrong: 0 } };
  const key = o.key ?? "";
  const lesson = o.waiting ? { topic: "the problem", check_question: key, answer: "", steps: [] } : null;
  const noop = () => {};
  const milo = new Proxy(
    {
      stt: () => {
        const d = deferred<{ ok: true; text: string }>();
        stt.push(d);
        return d.p;
      },
      fluxAvailable: async () => false,
      onFlux: () => noop,
      wakeCheck: async () => "no",
      wakePrepare: async () => {},
      wakeFeed: async () => ({}),
      quietLog: noop,
      saveClip: noop,
      stopTask: noop,
      log: noop,
      fluxOpen: async () => true,
      fluxAudio: noop,
      fluxClose: noop,
      fluxForce: noop,
      // (round 15: the AI router, recorded: nothing while he waits may reach it from these lines)
      route: rec("ai_route", async () => ({ failed: true })),
    } as Record<string, unknown>,
    { get: (t, k) => (typeof k === "string" && k in t ? t[k] : () => Promise.resolve(undefined)) },
  );
  const ref = <T,>(v: T) => ({ current: v });
  const env: Record<string, unknown> = {
    window: { milo, setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: number) => clearTimeout(t), innerWidth: 1280, innerHeight: 800 },
    ears: ref(e),
    useRef,
    // the card and the roads out of handle (recorders; setPendingCmd shows the card it was given)
    pendingRef,
    setPendingCmd: rec("setPendingCmd", (text, _goNow, sure) => {
      if (!text) return;
      pendingRef.current = { text: String(text), sure: !!sure, needsOk: false, started: Date.now() };
    }),
    confirmPending: rec("confirmPending", (okSure, shown) => {
      const P = pendingRef.current;
      if (!P) return;
      if (P.text !== shown) return void log.push({ what: "refused", args: [P.text, shown] });
      log.push({ what: "card_run", args: [P.text, !!P.sure || !!okSure] });
      pendingRef.current = null;
    }),
    cancelPending: rec("cancelPending", () => void (pendingRef.current = null)),
    runPending: rec("runPending"),
    routeRef: ref(rec("route")),
    controlRef: ref(rec("control")),
    startResearchRef: ref(rec("research")),
    pauseLessonRef: ref(rec("pauseLesson")),
    lessonLineRef: ref(rec("lessonLine")),
    resumeRef: ref(null),
    say: rec("say", async () => {}),
    listen: rec("listen", async () => {}),
    setBubble: rec("bubble"),
    bb: rec("bb"),
    hush: rec("hush"),
    setMood: noop,
    setEarState: noop,
    setHeard: noop,
    setLive: noop,
    setLiveFinal: noop,
    setHearingDots: noop,
    setPause: noop,
    setLevel: noop,
    setSpeaking: noop,
    sfx: { chime: noop, lock: noop },
    tts: { stop: noop },
    // state the effect reads
    testDeaf: ref(false),
    speakingRef: ref(false),
    interrupted: ref(false),
    cutRef: ref(null),
    lastSaid: ref(o.waiting ? LAST_SAID : ""),
    maybeAt: ref(0),
    lastWakeAt: ref(0),
    earStateRef: ref("waiting"),
    levelRef: ref(0),
    liveShown: ref(false),
    finalShown: ref(false),
    wakeWarned: ref(false),
    voiceRef: ref(true),
    quietPrefs: ref({}),
    soundsOn: () => false,
    restoreHandsFree: ref(false),
    lastTrustedAt: ref(0),
    lastAddressedAt: ref(0),
    turnTrusted: ref(false),
    goAheadTurn: ref(false),
    smartTurn: ref(false),
    trustNow: noop,
    armFollow: noop,
    inFollow: () => false,
    followUntil: ref(0),
    answerUntil: ref(0),
    offerRef: ref(null),
    opening: ref({ answers: () => false }),
    wokeAt: ref(0),
    lastCommand: ref(""),
    lastCommandAt: ref(0),
    lastCommandSure: ref(false),
    lastRun: ref(null),
    radarViewRef: ref(null),
    researchStart: ref(null),
    gpRef: ref(null),
    routeCtxRef: ref(() => ({})),
    progress: ref({ stop: noop, start: noop, answered: noop }),
    sw: { begin: noop, mark: noop },
    missHint: ref({ heard: noop, dropped: () => false }),
    awaitingRef: awaiting,
    awaitingNow: ref(() => awaiting.current.on),
    lessonRef: ref(lesson),
    // (round 14: his plan is up while he waits, so App's own lessonState() is the real one, not null. o.noPlan: the
    // lesson is up but its plan is not in yet, as between "Your turn" being set and look() bringing the plan)
    planRef: ref(o.waiting && !o.noPlan ? (o.multi ? MULTI_PLAN : SINGLE_PLAN) : null),
    partNow: ref(0),
    partCtl: ref(o.waiting ? { multi: !!o.multi, waiting: () => false, talking: () => false, nav: rec("nav") } : null),
    // (round 15: the talk speed and the router, recorded; his last line, so a repeat has something to say)
    setTalkSpeed: rec("setTalkSpeed", async () => "Okay, I'll talk at that speed."),
    afterSpeedChange: rec("afterSpeedChange", async () => {}),
    getRoute: rec("getRoute", async () => ({ failed: true })),
    lessonText: ref(o.problem ?? ""),
    answerKey: () => key,
    answerCtx: (aw: boolean) => (aw ? { answerKey: key, problemText: o.problem ?? "" } : {}),
    WakeFlow: class {
      takeLine() {
        return false;
      }
      inLine() {
        return false;
      }
      open() {
        return false;
      }
      close() {}
      cancel() {}
      proven() {}
      refuse() {}
      lineDropped() {}
      lineStarted() {}
      wake() {}
    },
    wakeFlow: ref(null),
  };
  const missing = new Set<string>();
  const effect = new Function("scope", `with (scope) { return ${transformSync(`(${EFFECT_FN})`, { loader: "ts" }).code.trim().replace(/;$/, "")}; }`)(appScope(env, missing)) as () => unknown;
  effect();
  await flush();
  return { e, pendingRef, awaiting, stt, log, missing, env, calls: (what) => log.filter((l) => l.what === what).map((l) => l.args) };
};
const setMode = (e: Ears, m: string, opts?: { auto?: boolean }) => (e.setMode as unknown as (m: string, o?: { auto?: boolean }) => Promise<void>).call(e, m, opts);
/** One line into the mic: voice, then quiet until it ends. */
const sayLine = (e: Ears, frames = 14) => {
  feed(e, frames, voice);
  feed(e, 32, quiet);
};

afterEach(() => void vi.useRealTimers());

// =================================================================================================================
// The lesson, the lines, the roads
// =================================================================================================================
import { decideOnMac } from "../src/main/lessonDecider";
import { parse } from "../src/renderer/commands";
import { isSure } from "../src/renderer/exact";

const PROBLEM = "Equipment costs 50,000 with a 5,000 salvage value and a 10 year life. Straight-line depreciation.";
const K_NUM = "Your turn. What is the depreciation expense for one year? 4,500";
const K_YN = "Your turn. Does the company report a profit this year? No";
/** The lesson state the decider reads while he waits (App.tsx lessonState: answerKey = his question + the answer). */
const stOf = (key: string) => ({ awaitingAnswer: true, answerKey: key, problemText: PROBLEM, plan: { problem: "12", parts: [{ label: "", steps: [] }] }, cur: 0, waiting: false, canResume: false }) as unknown as Parameters<typeof decideOnMac>[1];
/** His "say Milo" line (App.tsx WAIT_NEEDS_NAME), as App defines it. */
const WAIT_LINE = (() => {
  const m = /\bconst WAIT_NEEDS_NAME\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)/.exec(APP);
  return m ? (new Function(`return ${m[1]}`)() as string) : "I'm waiting on your answer. To have me do something else, say “Milo” first.";
})();
const isWaitLine = (s: unknown) => typeof s === "string" && (s === WAIT_LINE || /waiting on your answer/i.test(s));
const waitSays = (w: World) => w.calls("say").map((a) => a[0]).filter(isWaitLine);
const cardRuns = (w: World) => w.log.filter((l) => l.what === "card_run").map((l) => ({ text: String(l.args[0]), sure: !!l.args[1] }));
const roads = (w: World) => JSON.stringify(w.log.filter((l) => ["route", "runPending", "setPendingCmd", "confirmPending", "cancelPending", "card_run", "refused", "say", "bubble", "lessonLine", "pauseLesson", "nav", "setTalkSpeed", "getRoute", "ai_route"].includes(l.what)).map((l) => [l.what, ...l.args.filter((a) => typeof a !== "function")]));

const hear = async (w: World, i: number, text: string) => {
  expect(w.stt.length, `line ${i + 1} reached STT (missing names: ${[...w.missing].join(", ")})`).toBeGreaterThan(i);
  w.stt[i].res({ ok: true, text });
  await flush();
};
/** He waits on the answer to `key`; `card` is up (the student's own when sure). The mic is the one he reopened. */
const waitingMount = async (key: string, card?: { text: string; sure: boolean }, multi = false) => {
  const w = await mount({ waiting: true, key, problem: PROBLEM, multi });
  if (card) w.pendingRef.current = { ...card, needsOk: false, started: Date.now() };
  await setMode(w.e, "once", { auto: true });
  await flush();
  return w;
};
/** The room, on the mic Milo reopened himself after "Your turn": not push-to-talk, no name heard. Not trusted. */
const roomLine = async (w: World, text: string, i = 0) => {
  sayLine(w.e);
  await flush();
  await hear(w, i, text);
};
/** The student's own press (push-to-talk). Trusted. */
const pttLine = async (w: World, text: string, i = 0) => {
  w.e.claim();
  sayLine(w.e);
  await flush();
  await hear(w, i, text);
};
/** "Milo" heard on this Mac: hands-free, and the on-Mac name check of this line says "woke". Trusted. */
const namedLine = async (w: World, text: string, i = 0) => {
  const E = w.e as unknown as { wakeCheck: unknown; onUtterance: (...a: unknown[]) => void };
  E.wakeCheck = async () => "woke";
  const seen: unknown[][] = [];
  const own = E.onUtterance;
  E.onUtterance = (...a: unknown[]) => (seen.push(a), own(...a));
  await setMode(w.e, "always");
  await flush();
  sayLine(w.e);
  await flush();
  expect(seen.map((a) => [a[3], typeof a[4]]), "the Ears hand the line on with the name heard and its own line number").toEqual([[true, "number"]]);
  await hear(w, i, text);
};
const ROOM_CARD = { text: "do all the problems", sure: false };
/** What the lesson decider gives a no-name line while he waits, on this Mac (null: it has nothing for it). */
const macOf = (key: string, text: string) => decideOnMac(text, stOf(key), false) as { do: string; say?: string } | null;
/** The line went on to be graded or routed as it was said (route, or runPending, which routes): the road to the AI. */
const routed = (w: World, text: string) => w.calls("route").some((a) => a[0] === text) || w.calls("runPending").some((a) => a[0] === text);
/** Anything at all sent on (route / runPending), whatever the words. */
const sentOn = (w: World) => [...w.calls("route"), ...w.calls("runPending")].map((a) => a[0]);


// =================================================================================================================
// Round 15 helpers
// =================================================================================================================
const REPEAT_LINES = ["can you repeat that", "repeat that", "say that again", "one more time"];
const SPEED_LINES = ["slow down", "talk slower", "speak faster"];
const PLANS = [
  ["single-part", false],
  ["multi-part", true],
] as const;
type St = Parameters<typeof decideOnMac>[1];
/** How parse reads a line on the instant road while he waits (as App's handle and routeNow do; no name, not sure). */
const intentOf = (text: string, key = K_NUM) => parse(text, { inLesson: true, awaitingAnswer: true, pendingAsk: false, answerKey: key, problemText: PROBLEM, trusted: false } as Parameters<typeof parse>[1]);
/** A line routeNow takes at once on this Mac (isSure: no getRoute), as 40ab55a's instant road gave it. */
const onMacKind = (text: string, kind: string) => {
  const it0 = intentOf(text);
  return it0.kind === kind && isSure(it0, text, true);
};
/** App's own lessonState() in this world (the real plan). */
const stateOf = (w: World) => evalApp("lessonState()", w.env) as St | null;
/** Nothing of the line went to the router or onto a card, and no "say Milo" nudge. */
const clean = (w: World) => ({
  runPending: w.calls("runPending").map((a) => a[0]),
  getRoute: w.calls("getRoute").map((a) => a[0]),
  aiRoute: w.calls("ai_route").map((a) => a[0]),
  card: w.calls("setPendingCmd").map((a) => a[0]),
  nudge: waitSays(w),
});
const CLEAN = { runPending: [], getRoute: [], aiRoute: [], card: [], nudge: [] };
/** His last line was said again, on this Mac: by routeRef as 40ab55a (routeNow's repeat), straight from handle
 *  (say(lastSaid) or partCtl.nav(repeat)), or (multi-part) the lesson road with decideOnMac's nav repeat. */
const repeated = (w: World, line: string) => {
  const viaRoute = w.calls("route").filter((a) => a[0] === line).length === 1 && onMacKind(line, "repeat");
  const viaSay = w.calls("say").some((a) => a[0] === LAST_SAID);
  const viaNav = w.calls("nav").some((a) => (a[0] as { kind?: string } | undefined)?.kind === "repeat");
  const st = stateOf(w);
  const mac = st ? (decideOnMac(line, st, false) as { do: string; nav?: { kind: string } } | null) : null;
  const viaLesson = w.calls("lessonLine").some((a) => a[0] === line && a[1] === "mac") && mac?.do === "nav" && mac.nav?.kind === "repeat";
  return viaRoute || viaSay || viaNav || viaLesson;
};
/** The talk speed changed the way the line asks, on this Mac: routeRef as 40ab55a (routeNow's talk_speed), or
 *  setTalkSpeed(dir) straight from handle. */
const speedChanged = (w: World, line: string) => {
  const dir = (intentOf(line) as { dir?: number }).dir;
  const viaRoute = w.calls("route").filter((a) => a[0] === line).length === 1 && onMacKind(line, "talk_speed");
  const viaSpeed = w.calls("setTalkSpeed").some((a) => a[0] === dir);
  return viaRoute || viaSpeed;
};
/** A line on the reopened mic with "Milo" in it: the Mac's own check, if it is asked, says "woke" (it is in the sound). */
const roomMiloLine = async (w: World, text: string, i = 0, frames = 14) => {
  const E = w.e as unknown as { wakeCheck: unknown };
  const own = E.wakeCheck;
  E.wakeCheck = async () => "woke";
  sayLine(w.e, frames);
  await flush();
  await hear(w, i, text);
  E.wakeCheck = own;
};
/** Advice that works on the reopened mic: press the mic. */
const PRESS_MIC = /\b(?:press|click|tap|hold)\b[^.]*\b(?:mic|microphone)\b/i;
const saysOf = (w: World) => w.calls("say").map((a) => String(a[0]));

// =================================================================================================================
// B1. Repeat and talk speed with no name work while he waits, on this Mac, single-part or multi-part
// =================================================================================================================
describe("B1 guard: how these lines read today (pure)", () => {
  it.each(REPEAT_LINES)("'%s' is a repeat that routeNow takes at once (isSure)", (line) => {
    expect(onMacKind(line, "repeat")).toBe(true);
  });
  it.each(SPEED_LINES)("'%s' is a talk speed change that routeNow takes at once (isSure)", (line) => {
    expect(onMacKind(line, "talk_speed")).toBe(true);
  });
  it.each([...REPEAT_LINES, ...SPEED_LINES])("single-part: decideOnMac has nothing for '%s'", (line) => {
    expect(macOf(K_NUM, line)).toBeNull();
  });
  it("App.tsx routeNow handles talk_speed and repeat on this Mac (setTalkSpeed / say(lastSaid))", () => {
    expect(APP).toMatch(/case "talk_speed":\s*\n\s*void setTalkSpeed\(intent\.dir\)/);
    expect(APP).toMatch(/case "repeat":\s*\n\s*if \(lastSaid\.current\) say\(lastSaid\.current\)/);
  });
});

describe("B1 while he waits, the room's repeat with no name repeats his last line on this Mac (never WAIT_NEEDS_NAME, never the router)", () => {
  for (const [plan, multi] of PLANS)
    it.each(REPEAT_LINES)(`${multi ? "guard (works today on the lesson road): " : ""}${plan} | 4,500 | '%s'`, async (line) => {
      // today (single-part): the round-14 guard (App.tsx:6720) runs before the instant road; waitRoad: decideOnMac
      // null -> WAIT_NEEDS_NAME, nothing repeated. (multi-part: decideOnMac says nav repeat -> the lesson road)
      const w = await waitingMount(K_NUM, undefined, multi);
      expect(stateOf(w), "App's lessonState() is the real one").not.toBeNull();
      await roomLine(w, line);
      expect(repeated(w, line), `'${line}' did not repeat his last line: ${roads(w)}`).toBe(true);
      expect(clean(w), roads(w)).toEqual(CLEAN);
    });
});

describe("B1 while he waits, the room's talk speed with no name changes his speed on this Mac (never WAIT_NEEDS_NAME, never the router)", () => {
  for (const [plan, multi] of PLANS)
    it.each(SPEED_LINES)(`${plan} | 4,500 | '%s'`, async (line) => {
      // today: the round-14 guard (App.tsx:6720) runs before the instant road; waitRoad: decideOnMac null (single or
      // multi) -> WAIT_NEEDS_NAME, the speed never changes
      const w = await waitingMount(K_NUM, undefined, multi);
      expect(stateOf(w), "App's lessonState() is the real one").not.toBeNull();
      await roomLine(w, line);
      expect(speedChanged(w, line), `'${line}' did not change the talk speed: ${roads(w)}`).toBe(true);
      expect(clean(w), roads(w)).toEqual(CLEAN);
    });
});

describe("B1 guards: by push-to-talk, repeat and talk speed already work while he waits", () => {
  for (const [plan, multi] of PLANS) {
    it(`${plan}: push-to-talk 'repeat that' repeats`, async () => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await pttLine(w, "repeat that");
      expect(repeated(w, "repeat that"), roads(w)).toBe(true);
      expect(clean(w), roads(w)).toEqual(CLEAN);
    });
    it(`${plan}: push-to-talk 'slow down' changes the speed`, async () => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await pttLine(w, "slow down");
      expect(speedChanged(w, "slow down"), roads(w)).toBe(true);
      expect(clean(w), roads(w)).toEqual(CLEAN);
    });
  }
});

// =================================================================================================================
// B1. A line with "Milo" in it on the reopened mic is never silently rate-limited, and his advice there works
// =================================================================================================================
describe("B1 single-part lesson, the reopened mic: the concrete cases", () => {
  it("'can you repeat that' repeats the question", async () => {
    const w = await waitingMount(K_NUM);
    await roomLine(w, "can you repeat that");
    expect(repeated(w, "can you repeat that"), roads(w)).toBe(true);
    expect(clean(w), roads(w)).toEqual(CLEAN);
  });
  it("'Milo, repeat that' repeats it too (never silence, never 'say Milo')", async () => {
    // today: no card, so the Mac never checks for "Milo" on this mic (ears.ts:1656); untrusted -> waitRoad ->
    // decideOnMac null -> WAIT_NEEDS_NAME ("say Milo first", to a line that said Milo)
    const w = await waitingMount(K_NUM);
    await roomMiloLine(w, "Milo, repeat that");
    expect(repeated(w, "repeat that"), roads(w)).toBe(true);
    expect(clean(w), roads(w)).toEqual(CLEAN);
  });
  it("'what time is dinner' and then 'Milo, repeat that' (inside 30 s): it still repeats, never the rate limit's silence", async () => {
    const w = await waitingMount(K_NUM);
    sayLine(w.e, 20);
    await flush();
    await hear(w, 0, "what time is dinner");
    feed(w.e, 15, quiet);
    await flush();
    const t0 = Date.now();
    await roomMiloLine(w, "Milo, repeat that", 1, 20);
    expect(Date.now() - t0, "inside 30 s").toBeLessThan(30_000);
    expect(repeated(w, "repeat that"), roads(w)).toBe(true);
    expect(sentOn(w).filter((t) => t !== "repeat that"), roads(w)).toEqual([]);
  });

  it("'Milo, what time is dinner' alone: handled as by name (a), or his reply tells him to press the mic (b)", async () => {
    // today: untrusted (no card: no on-Mac check), waitRoad -> WAIT_NEEDS_NAME: "say Milo first", which he just did
    const w = await waitingMount(K_NUM);
    await roomMiloLine(w, "Milo, what time is dinner");
    const says = saysOf(w);
    const wayA = w.calls("runPending").filter((a) => a[0] === "what time is dinner" && a[1] === true).length === 1 && waitSays(w).length === 0;
    const wayB = says.length >= 1 && says.every((s) => PRESS_MIC.test(s)) && sentOn(w).length === 0;
    expect(wayA || wayB, `(a) trusted by the Mac's own "Milo" check and sent on as by name, or (b) told to press the mic: ${roads(w)}`).toBe(true);
  });

  it.each([
    ["what time is dinner", "Milo, what time is dinner"],
    ["I failed my bio exam", "Milo, hey are you coming"],
  ])("'%s', then '%s' inside 30 s: the second is never silent", async (first, second) => {
    // today: the first gets WAIT_NEEDS_NAME and sets the 30 s limit (App.tsx:6431-6433); the second is untrusted
    // (no on-Mac check on this mic without a card, ears.ts:1656), gets waitRoad, and the limit makes it silent
    const w = await waitingMount(K_NUM);
    const t0 = Date.now();
    sayLine(w.e, 20);
    await flush();
    await hear(w, 0, first);
    feed(w.e, 15, quiet);
    await flush();
    const before = saysOf(w).length;
    const firstSays = saysOf(w);
    await roomMiloLine(w, second, 1, 20);
    expect(Date.now() - t0, "both inside 30 s").toBeLessThan(30_000);
    const rest = second.replace(/^Milo,\s*/, "");
    const after = saysOf(w).slice(before);
    expect(sentOn(w).filter((t) => t !== rest), `the room's first line was sent on: ${roads(w)}`).toEqual([]);
    const wayA = w.calls("runPending").filter((a) => a[0] === rest && a[1] === true).length === 1;
    const wayB = after.length >= 1 && [...firstSays, ...after].every((s) => PRESS_MIC.test(s));
    expect(wayA || wayB, `'${second}' (a) handled as by name, or (b) answered, with every nudge on this mic telling him to press it: first said ${JSON.stringify(firstSays)}, then ${JSON.stringify(after)}; ${roads(w)}`).toBe(true);
  });

  describe("guards", () => {
    it("the room's no-name chat on the reopened mic is still never sent on, and its nudge is still rate-limited (one per 30 s)", async () => {
      const w = await waitingMount(K_NUM);
      const lines = ["what time is dinner", "hey are you coming", "did you see the game last night"];
      let i = 0;
      for (const text of lines) {
        sayLine(w.e, 20);
        await flush();
        await hear(w, i++, text);
        feed(w.e, 15, quiet);
        await flush();
      }
      expect(sentOn(w), roads(w)).toEqual([]);
      expect(saysOf(w).length, `one nudge at most: ${roads(w)}`).toBe(1);
    });
    for (const [plan, multi] of PLANS) {
      it(`${plan}: the room's '4500' is still graded (sent on as said), never a nudge`, async () => {
        const w = await waitingMount(K_NUM, undefined, multi);
        await roomLine(w, "4500");
        expect(routed(w, "4500"), roads(w)).toBe(true);
        expect(waitSays(w), roads(w)).toEqual([]);
      });
      it(`${plan}: the room's 'stop' stops him`, async () => {
        const w = await waitingMount(K_NUM, undefined, multi);
        await roomLine(w, "stop");
        expect(waitSays(w), roads(w)).toEqual([]);
        const stopped = routed(w, "stop") || w.calls("pauseLesson").length > 0 || w.calls("lessonLine").some((a) => a[0] === "stop");
        expect(stopped, roads(w)).toBe(true);
      });
      it(`${plan}: the room's 'what time is dinner' is never sent on (route / runPending)`, async () => {
        const w = await waitingMount(K_NUM, undefined, multi);
        await roomLine(w, "what time is dinner");
        expect(sentOn(w), roads(w)).toEqual([]);
        expect(w.calls("setPendingCmd"), roads(w)).toEqual([]);
      });
    }
    it("yes / no check: the room's 'no' is still an answer, never a nudge", async () => {
      const w = await waitingMount(K_YN);
      await roomLine(w, "no");
      expect(waitSays(w), roads(w)).toEqual([]);
      expect(routed(w, "no") || w.calls("lessonLine").some((a) => a[0] === "no"), roads(w)).toBe(true);
    });
  });
});

// =================================================================================================================
// S1. The BARE_OK refusal is spoken, and its line is one const used at both places
// =================================================================================================================
/** The handle code from a bb("<marker>") to the first `return;` after it. */
const blockAfter = (marker: string) => {
  const at = handleBody.indexOf(`bb("${marker}"`);
  if (at < 0) return "";
  const end = handleBody.indexOf("return;", at);
  return handleBody.slice(at, end < 0 ? undefined : end);
};
const GO_WORD_BLOCK = blockAfter("card_needs_go_word");
const NEEDS_OK_BLOCK = blockAfter("card_needs_ok");
/** A `const NAME = "..."` string in App.tsx (null if there is none). */
const constString = (name: string): string | null => {
  const m = new RegExp(`\\bconst ${escapeRe(name)}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`[^\`]*\`)`).exec(APP);
  return m ? (new Function(`return ${m[1]}`)() as string) : null;
};
/** The const the BARE_OK refusal says (an UPPER_CASE name used in its block whose value is a string). */
const REFUSAL_NAME = (() => {
  for (const m of GO_WORD_BLOCK.matchAll(/\b([A-Z][A-Z0-9_]{2,})\b/g)) if (constString(m[1]) != null) return m[1];
  return null;
})();
const TODAY_REFUSAL = "Click Go, or say “Milo, go”.";
const REFUSAL = (REFUSAL_NAME && constString(REFUSAL_NAME)) || TODAY_REFUSAL;

describe("S1 the BARE_OK refusal: one const, used at both places", () => {
  it("guard: both refusals are found in handle", () => {
    expect(GO_WORD_BLOCK, "bb(\"card_needs_go_word\") in handle").not.toBe("");
    expect(NEEDS_OK_BLOCK, "bb(\"card_needs_ok\") in handle").not.toBe("");
  });
  it("the BARE_OK refusal and the mayConfirm refusal use the same const string; no 'Click Go' literal at either", () => {
    // today: `const msg = "Click Go, or say “Milo, go”.";` built twice (App.tsx:6651 and :6660)
    expect(GO_WORD_BLOCK, "a string literal in the BARE_OK refusal").not.toMatch(/["'`][^"'`]*Click Go/);
    expect(NEEDS_OK_BLOCK, "a string literal in the mayConfirm refusal").not.toMatch(/["'`][^"'`]*Click Go/);
    expect(REFUSAL_NAME, "the BARE_OK refusal names a const string of App.tsx").not.toBeNull();
    expect(NEEDS_OK_BLOCK, `the mayConfirm refusal uses ${REFUSAL_NAME}`).toMatch(new RegExp(`\\b${escapeRe(REFUSAL_NAME ?? "\u0000")}\\b`));
    expect(APP.split(JSON.stringify(REFUSAL)).length - 1, "the line is written once in App.tsx").toBe(1);
  });
  it("the line: short, says how to approve the card (Go / 'Milo, go'), no em dash", () => {
    expect(REFUSAL).toMatch(/\bGo\b/);
    expect(REFUSAL).toMatch(/Milo, go/);
    expect(REFUSAL).not.toMatch(/—/);
    expect(REFUSAL.split(/\s+/).length).toBeLessThanOrEqual(14);
  });
});

describe("S1 while he waits, a bare yes / ok to the room's card (not sure) is refused OUT LOUD, and nothing is approved", () => {
  const cases: ["ptt" | "name", string][] = [
    ["ptt", "yes"],
    ["ptt", "ok"],
    ["ptt", "sure"],
    ["name", "Milo, yeah"],
  ];
  it.each(cases)("%s: '%s' -> he says the refusal, the card stays", async (how, text) => {
    // today: setBubble(msg) only (App.tsx:6648-6655): shown, never said
    const w = await waitingMount(K_NUM, { ...ROOM_CARD });
    await (how === "name" ? namedLine(w, text) : pttLine(w, text));
    expect(cardRuns(w), roads(w)).toEqual([]);
    expect(w.calls("confirmPending"), roads(w)).toEqual([]);
    expect(w.pendingRef.current?.text, roads(w)).toBe("do all the problems");
    expect(saysOf(w), `the refusal was not spoken: ${roads(w)}`).toEqual([REFUSAL]);
  });
  it("guard: the room's card: push-to-talk 'Milo, go' still approves it, with no refusal", async () => {
    const w = await waitingMount(K_NUM, { ...ROOM_CARD });
    await pttLine(w, "Milo, go");
    expect(cardRuns(w).map((c) => c.text), roads(w)).toEqual(["do all the problems"]);
    expect(saysOf(w), roads(w)).toEqual([]);
  });
});
