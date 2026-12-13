// W2 round 13 (PR #181, review of 8758e2c). Same harness as lessonPlace12: the real Ears fed fake sound (a fake
// clock), App's own microphone effect (take, handle, the start hooks) RUN with the real pure helpers it imports and
// stubbed effects (setPendingCmd / confirmPending / cancelPending / runPending / routeRef / say are recorders). A line
// "by name" is a real Ears line in hands-free whose on-Mac name check says "woke" (onUtterance heardWake = true, with
// its own line number); "push-to-talk" is the student's own press (e.claim()); "the room" is a line on the mic Milo
// reopened himself after "Your turn" (not trusted).
//
//   B2  A trusted "go" is refused while he waits. handle checks for an answer on the RAW line (App.tsx:6395-6396,
//       answersHim(text) before stripWake): stripGo("Milo, go") is "Milo", and parse calls that an answer; "send it",
//       "run it" and "yeah go" parse as answers too. So waitHold is on, the card road is skipped as for an answer,
//       and the bare-go road says WAIT_NEEDS_NAME (App.tsx:6625; :6589 when the go is not read as an answer).
//       CONTRACT: the answer check runs on the line after the name is stripped, and a go word (isBareGo) is never an
//       answer. While he waits on 4,500 with the student's own card "open my notes" up, "Milo, go" (by name and by
//       push-to-talk), "Milo, do it", "Milo, copy that" and push-to-talk "send it" / "run it" / "yeah go" approve
//       and run the card, and never get WAIT_NEEDS_NAME. Guard: a no-name go never approves a card the room made.
//   B3  WAIT_NEEDS_NAME is said to real answers and to lines the lesson decider handles: with a card up (:6589), on
//       the join road (a command ending in "and" under 6 s ago, :6408) and on the merge road (a command run under
//       15 s ago, :6568), every no-name line that answersHim does not call an answer gets it. CONTRACT: in each of
//       those states, while he waits, a no-name line gets what it gets with no card and no recent command, which is
//       what decideOnMac(text, st, false) gives (or, for a line it has nothing for, the grader): "no, it loses money"
//       / "no it doesn't" to a yes / no check get ANSWER_NEEDS_NAME; "I don't know" a new explanation; "let me
//       think" / "um" / "hold on" / "wait" nothing; "stop" stops him (or cancels the card); "4500" / "three" are
//       graded. WAIT_NEEDS_NAME only for a line decideOnMac has nothing for. Noisy room (the reviewer's corpus, 60 s
//       on the auto mic, App's real runPending bookkeeping): THE RATE LIMIT PINNED is at most one WAIT_NEEDS_NAME per
//       30 s (any two at least 30 s apart, so at most 2 a minute), and never one to a line decideOnMac handles.
//   S1  "yes" to a NUMBER check question: while he waits on 4,500, the student's own trusted "yes" (push-to-talk) or
//       "Milo, yes" (by name) with the student's own card shown at the line's start approves the card; it is not
//       graded. The yes / no answer part applies only when his check question is a yes / no one (guard).
//
// Merge with main (#178 L1/L2, #183 L3 answer window): the L3 window lets a short no-name answer said within 5 s
// after "Your turn" through the Ears and the gate to the lesson road. These tests never open that window (the effect
// alone never calls answerAsked), and what they pin agrees with it: a no-name answer is graded, never nudged.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
const mount = async (o: { waiting?: boolean; key?: string; problem?: string } = {}): Promise<World> => {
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
    lastSaid: ref(""),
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
    partCtl: ref(o.waiting ? { multi: false, waiting: () => false, nav: noop } : null),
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
import { ANSWER_NEEDS_NAME, decideLesson, decideOnMac } from "../src/main/lessonDecider";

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
const roads = (w: World) => JSON.stringify(w.log.filter((l) => ["route", "runPending", "setPendingCmd", "confirmPending", "cancelPending", "card_run", "refused", "say", "lessonLine", "pauseLesson"].includes(l.what)).map((l) => [l.what, ...l.args.filter((a) => typeof a !== "function")]));

const hear = async (w: World, i: number, text: string) => {
  expect(w.stt.length, `line ${i + 1} reached STT (missing names: ${[...w.missing].join(", ")})`).toBeGreaterThan(i);
  w.stt[i].res({ ok: true, text });
  await flush();
};
/** He waits on the answer to `key`; `card` is up (the student's own when sure). The mic is the one he reopened. */
const waitingMount = async (key: string, card?: { text: string; sure: boolean }) => {
  const w = await mount({ waiting: true, key, problem: PROBLEM });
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
const OWN_CARD = { text: "open my notes", sure: true };
const ROOM_CARD = { text: "do all the problems", sure: false };

// =================================================================================================================
// B2. A trusted "go" while he waits approves the card it saw
// =================================================================================================================
describe("B2 while he waits, the student's trusted go approves and runs the card shown at the line's start", () => {
  const cases: [string, "name" | "ptt", string, string][] = [
    ["4,500", "name", "Milo, go", K_NUM],
    ["4,500", "ptt", "Milo, go", K_NUM],
    ["4,500", "name", "Milo, do it", K_NUM],
    ["4,500", "ptt", "Milo, do it", K_NUM],
    ["4,500", "name", "Milo, copy that", K_NUM],
    ["4,500", "ptt", "Milo, copy that", K_NUM],
    ["4,500", "ptt", "send it", K_NUM],
    ["4,500", "ptt", "run it", K_NUM],
    ["4,500", "ptt", "yeah go", K_NUM],
    // (a go word is never an answer, his yes / no question too)
    ["a yes / no check", "name", "Milo, go", K_YN],
    ["a yes / no check", "ptt", "send it", K_YN],
    ["a yes / no check", "ptt", "run it", K_YN],
    ["a yes / no check", "ptt", "yeah go", K_YN],
  ];
  it.each(cases)("waiting on %s, card 'open my notes' up, %s: '%s' runs it and never says WAIT_NEEDS_NAME", async (_k, how, text, key) => {
    // today: answersHim(text) reads the raw line: "Milo, go" -> stripGo -> "Milo" -> parse "answer"; "send it" /
    // "run it" / "yeah go" -> parse "answer". waitHold is on, the card road is skipped, and the bare go says
    // WAIT_NEEDS_NAME (App.tsx:6625)
    const w = await waitingMount(key, { ...OWN_CARD });
    await (how === "name" ? namedLine(w, text) : pttLine(w, text));
    expect(waitSays(w), `WAIT_NEEDS_NAME said: ${roads(w)}`).toEqual([]);
    expect(cardRuns(w), `the card runs (sure): ${roads(w)}`).toEqual([{ text: "open my notes", sure: true }]);
    expect(w.calls("route").map((a) => a[0]), "nothing graded or routed").toEqual([]);
    expect(w.calls("setPendingCmd"), "the card is not changed").toEqual([]);
  });

  describe("guard: a no-name go while he waits never approves a card the room made", () => {
    const words = ["go", "send it", "yeah go", "do it", "ok", "Milo, go"]; // ("Milo, go" in the words, no name heard on this Mac)
    for (const key of [K_NUM, K_YN])
      it.each(words)(`${key === K_NUM ? "4,500" : "yes / no"}: the room's '%s' with 'do all the problems' up -> nothing runs`, async (text) => {
        const w = await waitingMount(key, { ...ROOM_CARD });
        await roomLine(w, text);
        expect(cardRuns(w), roads(w)).toEqual([]);
        expect(w.calls("runPending").filter((a) => String(a[0]).includes("do all the problems")), roads(w)).toEqual([]);
      });
  });
});

// =================================================================================================================
// S1. "yes" to a number question is the card's go, not an answer
// =================================================================================================================
describe("S1 waiting on a NUMBER (4,500): the student's own 'yes' with their own card shown approves the card", () => {
  it("push-to-talk 'yes', card 'open my notes' up -> the card runs, 'yes' is not graded", async () => {
    // today: answersHim("yes") -> parse "answer" (any key): the card is skipped and "yes" goes to the grader
    const w = await waitingMount(K_NUM, { ...OWN_CARD });
    await pttLine(w, "yes");
    expect(cardRuns(w), roads(w)).toEqual([{ text: "open my notes", sure: true }]);
    expect(w.calls("route").filter((a) => /yes/i.test(String(a[0]))), "graded").toEqual([]);
    expect(w.calls("runPending").filter((a) => /^yes$/i.test(String(a[0]))), "graded").toEqual([]);
    expect(waitSays(w)).toEqual([]);
  });
  it("'Milo, yes' (the name heard on this Mac), card 'open my notes' up -> the card runs, 'yes' is not graded", async () => {
    const w = await waitingMount(K_NUM, { ...OWN_CARD });
    await namedLine(w, "Milo, yes");
    expect(cardRuns(w), roads(w)).toEqual([{ text: "open my notes", sure: true }]);
    expect(w.calls("route").filter((a) => /yes/i.test(String(a[0]))), "graded").toEqual([]);
    expect(w.calls("runPending").filter((a) => /^(milo, )?yes$/i.test(String(a[0]))), "graded").toEqual([]);
    expect(waitSays(w)).toEqual([]);
  });
  it.each(["ptt", "name"] as const)("guard: his YES / NO question, the student's own card up, %s 'yes' is graded, never the card's go", async (how) => {
    const w = await waitingMount(K_YN, { ...OWN_CARD });
    await (how === "ptt" ? pttLine(w, "yes") : namedLine(w, "Milo, yes"));
    expect(cardRuns(w), roads(w)).toEqual([]);
    expect(w.calls("confirmPending").length, "taken as the card's go").toBe(0);
    expect(w.calls("route").some((a) => a[0] === "yes") || w.calls("runPending").some((a) => a[0] === "yes" && a[1] !== false), `"yes" graded: ${roads(w)}`).toBe(true);
  });
});

// =================================================================================================================
// B3. While he waits, a no-name line gets what the lesson decider gives it, card or no card, recent command or none
// =================================================================================================================
type Verdict = "ask_name" | "explain" | "nothing" | "stop" | "graded";
/** What the lesson decider gives a no-name line while he waits (decideOnMac; for a line it has nothing for, the grader). */
const verdictOf = (key: string, text: string): Verdict | string => {
  const st = stOf(key);
  const d = decideOnMac(text, st, false) as { do: string; say?: string } | null;
  if (d?.do === "say" && d.say === ANSWER_NEEDS_NAME) return "ask_name";
  if (d?.do === "explain_again") return "explain";
  if (d?.do === "none") return "nothing";
  if (d?.do === "stop") return "stop";
  if (!d && (decideLesson(text, st, null, { trusted: false, fromText: false }) as { do: string }).do === "answer") return "graded";
  return JSON.stringify(d);
};
const B3_LINES: [string, string, Verdict][] = [
  [K_YN, "no, it loses money", "ask_name"],
  [K_YN, "no it doesn't", "ask_name"],
  [K_NUM, "I don't know", "explain"],
  [K_NUM, "let me think", "nothing"],
  [K_NUM, "um", "nothing"],
  [K_NUM, "hold on", "nothing"],
  [K_NUM, "wait", "nothing"],
  [K_NUM, "stop", "stop"],
  [K_NUM, "4500", "graded"],
  [K_NUM, "three", "graded"],
];
const keyName = (k: string) => (k === K_NUM ? "4,500" : "yes / no");
/** The line went to the lesson decider as it was said, with no name's trust: the road App takes with no card and no
 *  recent command (route at once, or runPending, which also routes; or the lesson road). */
const toDecider = (w: World, text: string) =>
  w.calls("route").some((a) => a[0] === text && a[a.length - 1] !== true) ||
  w.calls("runPending").some((a) => a[0] === text && a[1] !== true) ||
  w.calls("lessonLine").some((a) => a[0] === text);
/** What it got matches the verdict: it went to the decider, or App did on the spot exactly what the decider gives. */
const gotVerdict = (w: World, text: string, v: Verdict) => {
  const says = w.calls("say").map((a) => a[0]);
  if (toDecider(w, text)) return says.length === 0; // (the decider is downstream: nothing is said here)
  if (v === "ask_name") return says.length === 1 && says[0] === ANSWER_NEEDS_NAME;
  if (v === "nothing") return says.length === 0 && !w.log.some((l) => ["route", "runPending", "lessonLine", "setPendingCmd", "confirmPending", "cancelPending", "pauseLesson"].includes(l.what));
  if (v === "stop") return says.length === 0 && (w.calls("pauseLesson").length > 0 || w.calls("cancelPending").length > 0);
  return false; // ("I don't know" and an answer go to the decider / grader)
};
type Pre = "card (the student's own)" | "card (the room's)" | "join (a command ending in 'and', 1 s ago)" | "merge (a command run 1 s ago)";
const PRES: Pre[] = ["card (the student's own)", "card (the room's)", "join (a command ending in 'and', 1 s ago)", "merge (a command run 1 s ago)"];
const setUp = async (key: string, pre: Pre | null) => {
  const card = pre === "card (the student's own)" ? { ...OWN_CARD } : pre === "card (the room's)" ? { ...ROOM_CARD } : undefined;
  const w = await waitingMount(key, card);
  vi.advanceTimersByTime(1000);
  if (pre?.startsWith("join")) {
    w.env.lastCommand.current = "open my notes and";
    w.env.lastCommandAt.current = Date.now() - 1000;
    w.env.lastCommandSure.current = true;
  }
  if (pre?.startsWith("merge")) w.env.lastRun.current = { text: "open my notes", at: Date.now() - 1000, sure: true };
  return w;
};

describe("B3 guard: the lesson decider's verdicts these tests rely on (pure, decideOnMac / the grader)", () => {
  for (const [key, text, v] of B3_LINES)
    it(`${keyName(key)} | '${text}' -> ${v}`, () => {
      expect(verdictOf(key, text)).toBe(v);
    });
});

describe("B3 guard (the reference): with no card and no recent command, while he waits, the room's line goes to the lesson decider", () => {
  for (const [key, text, v] of B3_LINES)
    it(`${keyName(key)} | '${text}' -> ${v}`, async () => {
      const w = await setUp(key, null);
      await roomLine(w, text);
      expect(waitSays(w), roads(w)).toEqual([]);
      expect(gotVerdict(w, text, v), `'${text}' (${v}): ${roads(w)}`).toBe(true);
    });
});

describe("B3 with a card up, on the join road or on the merge road, while he waits, the room's line gets the same", () => {
  /** Lines that already get their verdict there today: kept as guards (an answer goes on alone, round 12; the merge
   *  road already lets a stop word through). */
  const guard = (pre: Pre, text: string) => ["4500", "three"].includes(text) || (pre.startsWith("merge") && ["stop", "wait", "hold on"].includes(text));
  for (const pre of PRES)
    for (const [key, text, v] of B3_LINES)
      it(`${guard(pre, text) ? "guard: " : ""}${pre} | ${keyName(key)} | '${text}' -> ${v}, never WAIT_NEEDS_NAME`, async () => {
      // today: waitHold && !answersHim(text) -> waitNudge(): App.tsx:6589 (card), :6408 (join), :6568 (merge)
      const w = await setUp(key, pre);
      const before = w.pendingRef.current ? { ...w.pendingRef.current } : null;
      await roomLine(w, text);
      expect(waitSays(w), `WAIT_NEEDS_NAME said to '${text}' (${keyName(key)}): ${roads(w)}`).toEqual([]);
      expect(gotVerdict(w, text, v), `'${text}' should get ${v}: ${roads(w)}`).toBe(true);
      // (a no-name line never makes, changes or approves a card; only "stop" may cancel one)
      expect(w.calls("setPendingCmd").map((a) => a[0]), "a card made or changed").toEqual([]);
      expect(cardRuns(w), "a card approved").toEqual([]);
      expect(w.calls("confirmPending").length, "taken as a go").toBe(0);
      if (v !== "stop" && before) {
        expect(w.calls("cancelPending").length, "the card cancelled").toBe(0);
        expect(w.pendingRef.current?.text, "the card is as it was").toBe(before.text);
      }
      // (and its words never ride on the earlier command)
      expect(w.calls("runPending").filter((a) => String(a[0]).startsWith("open my notes")), "glued onto the last command").toEqual([]);
      });
});

// =================================================================================================================
// B3. A noisy room for a minute while he waits: the "say Milo" line is rare, and never to a line the decider handles
// =================================================================================================================
/** The reviewer's room corpus (rv181l): everyday talk near the mic, a few answer-shaped lines, a few go words. */
const ROOM = ["did you see the game last night", "what time is dinner", "can you pass me the charger", "yeah", "no way", "okay", "I'm going to the store", "play some music", "turn it down", "where's my phone", "hey are you coming", "that's crazy", "so anyway", "wait what", "hold on", "I don't know", "maybe later", "it's like 40 bucks", "three", "just tell me", "open spotify", "no", "yes", "send it", "google pizza near me", "mom said to call her", "I'll do it later", "what's the wifi password", "five hundred", "go"];
/** THE RATE LIMIT PINNED: at most one WAIT_NEEDS_NAME per 30 s (any two at least 30 s apart; so at most 2 a minute). */
const WAIT_EVERY_MS = 30_000;

describe("B3 60 s of room chatter on the mic he reopened, while he waits", () => {
  const runs: [string, string, number, { text: string; sure: boolean } | undefined][] = [
    ["4,500", K_NUM, 15, undefined],
    ["4,500", K_NUM, 40, undefined],
    ["yes / no", K_YN, 15, undefined],
    ["yes / no", K_YN, 40, undefined],
    ["4,500, the student's card 'open my notes' up", K_NUM, 15, { ...OWN_CARD }],
  ];
  for (const [name, key, gap, card] of runs)
  it(`${name}, ${gap} frames of quiet between lines: WAIT_NEEDS_NAME at most once per 30 s, never to a line decideOnMac handles`, async () => {
    // today (rv181l room run): each room line that runPending took (card_skipped) sets lastRun, so the next one is on
    // the merge road and gets WAIT_NEEDS_NAME (App.tsx:6568): 5 in a minute at 15 frames, said to "wait what",
    // "that's crazy" and others the decider drops in silence; with a card up, every line not read as an answer gets it
    const w = await waitingMount(key, card);
    const env = w.env;
    // App's real runPending bookkeeping (App.tsx runPending): it clears the card and notes the command it ran
    env.runPending = (text: string, sure?: boolean) => {
      w.log.push({ what: "runPending", args: [text, sure] });
      env.pendingRef.current = null;
      env.lastCommand.current = text;
      env.lastCommandAt.current = Date.now();
      env.lastCommandSure.current = !!sure;
      env.lastRun.current = { text, at: Date.now(), sure: !!sure };
    };
    const st = stOf(key);
    const t0 = Date.now();
    const nudged: { text: string; at: number; mac: string }[] = [];
    let i = 0;
    while (Date.now() - t0 < 60_000 && (w.e as unknown as { mode: string }).mode !== "off") {
      const text = ROOM[i % ROOM.length];
      sayLine(w.e, 20);
      await flush();
      if (w.stt.length > i) {
        const from = w.log.length;
        await hear(w, i, text);
        const said = w.log.slice(from).filter((l) => l.what === "say" && isWaitLine(l.args[0])).length;
        for (let k = 0; k < said; k++) nudged.push({ text, at: Date.now() - t0, mac: JSON.stringify(decideOnMac(text, st, false)) });
        i++;
      }
      feed(w.e, gap, quiet);
      await flush();
    }
    const why = `${i} lines in ${((Date.now() - t0) / 1000).toFixed(0)} s; WAIT_NEEDS_NAME to ${JSON.stringify(nudged)}`;
    expect(i, `the room was heard: ${why}`).toBeGreaterThanOrEqual(8);
    expect(waitSays(w).length, `every WAIT_NEEDS_NAME belongs to a line: ${why}`).toBe(nudged.length);
    expect(nudged.filter((n) => n.mac !== "null"), `said to a line decideOnMac handles: ${why}`).toEqual([]);
    expect(nudged.length, `at most one per 30 s in a minute: ${why}`).toBeLessThanOrEqual(Math.ceil(60_000 / WAIT_EVERY_MS));
    for (let k = 1; k < nudged.length; k++) expect(nudged[k].at - nudged[k - 1].at, `two WAIT_NEEDS_NAME ${nudged[k].at - nudged[k - 1].at} ms apart: ${why}`).toBeGreaterThanOrEqual(WAIT_EVERY_MS);
  });
});
