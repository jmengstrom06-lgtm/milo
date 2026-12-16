// W2 round 14 (PR #181, review of 40ab55a). Same harness as lessonPlace12/13: the real Ears fed fake sound (a fake
// clock), App's own microphone effect (take, handle, the start hooks) RUN with the real pure helpers it imports and
// stubbed effects (setPendingCmd / confirmPending / cancelPending / runPending / routeRef / lessonLineRef / say are
// recorders). "By name": a hands-free line whose on-Mac name check says "woke"; "push-to-talk": the student's own
// press (e.claim()); "the room": a line on the mic Milo reopened himself after "Your turn" (not trusted).
// New here: his plan is up while he waits (planRef / partNow in the env), so App's own lessonState() is the real one.
// (lessonPlace12/13 have no planRef, so there lessonState() is null and waitRoad decides on its made-up state.)
//
//   B1  Room chat on the reopened mic reaches the AI router while he waits. handle: the line is direct (opened) and
//       skips the background filter (App.tsx:6465); parse says "chat"; the lesson chat road runs
//       runPending(cleaned, false) (App.tsx:6715-6717) BEFORE the waitHold check (:6723); then routeNow ->
//       homeworkRoute -> getRoute -> window.milo.route. CONTRACT: while he waits, a no-name line on that mic that is
//       not answer-shaped never reaches route / runPending, on the plain road too (no card, no recent command): it
//       gets decideOnMac's verdict, or (when decideOnMac has nothing for it) WAIT_NEEDS_NAME, rate-limited (one per
//       30 s). Guards: "4500" / "three" are still graded; "no it doesn't" to a yes / no check gets the decider's
//       ANSWER_NEEDS_NAME; "stop" stops; the same lines by name ("Milo, what time is dinner") go on as before.
//   S1  "Milo, go" with no card while he waits replays the last command (App.tsx:6674-6680): the room says "45"
//       (graded wrong), then "Milo, go" grades "45" again and ends the wait. CONTRACT: while he waits with no card,
//       a bare go (by name or push-to-talk) replays nothing, makes no card, and he says WAIT_GO_NO_CARD, a const in
//       App.tsx (pinned by that name): short, "waiting on your answer", asks for it ("Tell me what you got."), no
//       em dash, not the "say Milo" line.
//   S2  While he waits, a card that is not sure (the room's) is approved only by a real go word or a click: a bare
//       yes / yeah / ok (or "Milo, yes" ...) never approves it, even by push-to-talk; the card stays up. Today they
//       are go words (isBareGo / CARD_GO, App.tsx:6641) and confirmPending runs it (:6651). Guards: the student's
//       own sure card is approved by push-to-talk "yes" on a number check (round 13 S1); "Milo, go" / "send it"
//       still approve the room's card; a bare "sure" approves nothing (today too).
//   S3  Lesson up, plan not in yet: look() sets planRef.current = null (App.tsx:1057) and leaves the wait on; a line
//       on the wait road then goes to lessonLineRef, and lessonLineIn returns at once with no plan (:5749): silence.
//       CONTRACT (either way passes): way 1, waitRoad with lessonState() null says WAIT_NEEDS_NAME (rate-limited),
//       hands nothing to the lesson road and leaves the card as it was; or way 2, look() ends the wait
//       (awaitingRef.current = NO_WAIT) as it starts, before it takes the plan down and before any await.
//       NOTE: way 1 trips lessonPlace13's B3 tests (their harness has no plan, so lessonState() is null there and
//       every waitRoad line would get WAIT_NEEDS_NAME); way 2 keeps every earlier test green.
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
    // (round 14: his plan is up while he waits, so App's own lessonState() is the real one, not null. o.noPlan: the
    // lesson is up but its plan is not in yet, as between "Your turn" being set and look() bringing the plan)
    planRef: ref(o.waiting && !o.noPlan ? { problem: "12", parts: [{ label: "", steps: [] }] } : null),
    partNow: ref(0),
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
const keyName = (k: string) => (k === K_NUM ? "4,500" : "yes / no");
/** What the lesson decider gives a no-name line while he waits, on this Mac (null: it has nothing for it). */
const macOf = (key: string, text: string) => decideOnMac(text, stOf(key), false) as { do: string; say?: string } | null;
/** The line went on to be graded or routed as it was said (route, or runPending, which routes): the road to the AI. */
const routed = (w: World, text: string) => w.calls("route").some((a) => a[0] === text) || w.calls("runPending").some((a) => a[0] === text);
/** Anything at all sent on (route / runPending), whatever the words. */
const sentOn = (w: World) => [...w.calls("route"), ...w.calls("runPending")].map((a) => a[0]);

// =================================================================================================================
// B1. Room chat on the mic he reopened never reaches the router while he waits
// =================================================================================================================
const B1_LINES = ["did you see the game last night", "what time is dinner", "hey are you coming", "I failed my bio exam", "wait what time is it", "why do we subtract the salvage"];

describe("B1 guard: the lesson decider has nothing for these room lines on this Mac (pure)", () => {
  it.each(B1_LINES)("4,500 | '%s' -> decideOnMac null", (text) => {
    expect(macOf(K_NUM, text)).toBeNull();
  });
});

describe("B1 while he waits, the room's chat on the mic he reopened never reaches route / runPending: he says WAIT_NEEDS_NAME", () => {
  it.each(B1_LINES)("no card, no recent command (the plain road) | 4,500 | '%s'", async (text) => {
    // today: direct (opened) skips the background filter (App.tsx:6465); parse says "chat"; the lesson chat road runs
    // runPending(cleaned, false) (App.tsx:6715-6717) before the waitHold check (:6723) -> routeNow -> getRoute -> the AI
    const w = await waitingMount(K_NUM);
    await roomLine(w, text);
    expect(sentOn(w), `'${text}' sent on to the router: ${roads(w)}`).toEqual([]);
    expect(waitSays(w), `'${text}' gets WAIT_NEEDS_NAME (decideOnMac has nothing for it): ${roads(w)}`).toEqual([WAIT_LINE]);
    expect(w.calls("setPendingCmd"), "a card made").toEqual([]);
  });

  it("all six back to back on the reopened mic: none sent on, WAIT_NEEDS_NAME at most once in 30 s", async () => {
    const w = await waitingMount(K_NUM);
    const t0 = Date.now();
    let i = 0;
    for (const text of B1_LINES) {
      sayLine(w.e, 20);
      await flush();
      if (w.stt.length <= i) break;
      await hear(w, i, text);
      i++;
      feed(w.e, 15, quiet);
      await flush();
    }
    const why = `${i} lines in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${roads(w)}`;
    expect(i, `the room was heard: ${why}`).toBe(B1_LINES.length);
    expect(Date.now() - t0, "all inside 30 s").toBeLessThan(30_000);
    expect(sentOn(w), `sent on: ${why}`).toEqual([]);
    expect(waitSays(w), `WAIT_NEEDS_NAME once (rate limit): ${why}`).toEqual([WAIT_LINE]);
  });

  describe("guards", () => {
    it.each([
      [K_NUM, "4500"],
      [K_NUM, "three"],
    ])("%s: the room's answer '%s' on that mic is still graded (sent on as said), never WAIT_NEEDS_NAME", async (key, text) => {
      const w = await waitingMount(key);
      await roomLine(w, text);
      expect(routed(w, text), roads(w)).toBe(true);
      expect(waitSays(w), roads(w)).toEqual([]);
    });
    it("yes / no check: the room's 'no it doesn't' gets what the decider gives it (ANSWER_NEEDS_NAME), never WAIT_NEEDS_NAME", async () => {
      // (round 13 B3: decideOnMac says ANSWER_NEEDS_NAME to it; on the spot or downstream of route / runPending /
      // the lesson road)
      expect(macOf(K_YN, "no it doesn't")).toEqual(expect.objectContaining({ do: "say", say: ANSWER_NEEDS_NAME }));
      const w = await waitingMount(K_YN);
      await roomLine(w, "no it doesn't");
      expect(waitSays(w), roads(w)).toEqual([]);
      const says = w.calls("say").map((a) => a[0]);
      const downstream = routed(w, "no it doesn't") || w.calls("lessonLine").some((a) => a[0] === "no it doesn't");
      expect(downstream ? says.length === 0 : says.length === 1 && says[0] === ANSWER_NEEDS_NAME, roads(w)).toBe(true);
    });
    it("the room's 'stop' stops him", async () => {
      const w = await waitingMount(K_NUM);
      await roomLine(w, "stop");
      expect(waitSays(w), roads(w)).toEqual([]);
      const stopped = routed(w, "stop") || w.calls("pauseLesson").length > 0 || w.calls("lessonLine").some((a) => a[0] === "stop");
      expect(stopped, roads(w)).toBe(true);
    });
    it.each(B1_LINES)("by name: 'Milo, %s' still goes on as before (runPending, sure), never WAIT_NEEDS_NAME", async (text) => {
      const w = await waitingMount(K_NUM);
      await namedLine(w, `Milo, ${text}`);
      expect(w.calls("runPending").filter((a) => a[0] === text && a[1] === true).length, roads(w)).toBe(1);
      expect(waitSays(w), roads(w)).toEqual([]);
    });
  });
});

// =================================================================================================================
// S1. A bare go with no card while he waits replays nothing
// =================================================================================================================
/** His line to a bare go with no card while he waits (App.tsx WAIT_GO_NO_CARD, round 14): pinned by name. */
const WAIT_GO = (() => {
  const m = /\bconst WAIT_GO_NO_CARD\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)/.exec(APP);
  return m ? (new Function(`return ${m[1]}`)() as string) : null;
})();

describe("S1 while he waits with no card, a bare go (by name or push-to-talk) replays nothing and says WAIT_GO_NO_CARD", () => {
  type Before = "the room's '45' (graded wrong) just before" | "the student's own 'open my notes' 5 s before" | "no command before";
  const cases: [Before, "name" | "ptt", string][] = [
    ["the room's '45' (graded wrong) just before", "name", "Milo, go"],
    ["the room's '45' (graded wrong) just before", "ptt", "go"],
    ["the room's '45' (graded wrong) just before", "ptt", "Milo, go"],
    ["the student's own 'open my notes' 5 s before", "name", "Milo, go"],
    ["the student's own 'open my notes' 5 s before", "ptt", "go ahead"],
    ["no command before", "name", "Milo, go"],
  ];
  it.each(cases)("%s, %s: '%s'", async (before, how, text) => {
    // today: a trusted bare go is never an answer, so waitHold is off; with no card the bare-go road redoes the last
    // command (App.tsx:6674-6680: routeRef(lastCommand)): "45" is graded again, which ends the wait
    const w = await waitingMount(K_NUM);
    let i = 0;
    if (before.startsWith("the room's")) {
      await roomLine(w, "45");
      expect(w.calls("route").map((a) => a[0]), "the room's '45' is graded").toEqual(["45"]);
      i = 1;
    } else if (before.startsWith("the student's")) {
      w.env.lastCommand.current = "open my notes";
      w.env.lastCommandAt.current = Date.now() - 5000;
      w.env.lastCommandSure.current = true;
    }
    const sentBefore = sentOn(w).length;
    await (how === "name" ? namedLine(w, text, i) : pttLine(w, text, i));
    expect(sentOn(w).slice(sentBefore), `the go replayed a command: ${roads(w)}`).toEqual([]);
    expect(w.calls("setPendingCmd"), `a card made: ${roads(w)}`).toEqual([]);
    expect(w.calls("confirmPending"), roads(w)).toEqual([]);
    expect(WAIT_GO, "App.tsx defines const WAIT_GO_NO_CARD (his line to a bare go with no card while he waits)").not.toBeNull();
    expect(w.calls("say").map((a) => a[0]), roads(w)).toEqual([WAIT_GO]);
  });
  it("WAIT_GO_NO_CARD: a short line that he waits on the answer and asks for it; not the 'say Milo' line; no em dash", () => {
    expect(WAIT_GO, "App.tsx defines const WAIT_GO_NO_CARD").not.toBeNull();
    const s = WAIT_GO as string;
    expect(s).toMatch(/waiting on your answer/i);
    expect(s).toMatch(/\b(tell me|what you got|what did you get|say it)\b/i);
    expect(s).not.toBe(WAIT_LINE);
    expect(s).not.toMatch(/—/);
    expect(s.split(/\s+/).length).toBeLessThanOrEqual(14);
  });
});

// =================================================================================================================
// S2. While he waits, a card that is not sure needs a real go word or a click: a bare yes / yeah / ok / sure is not one
// =================================================================================================================
describe("S2 while he waits, the room's card (not sure) is never approved by a bare yes / yeah / ok / sure", () => {
  const words: [string, boolean][] = [["yes", false], ["yeah", false], ["ok", false], ["sure", true]]; // (guard: "sure" approves nothing today)
  for (const [word, guard] of words)
    for (const how of ["ptt", "name"] as const)
      it(`${guard ? "guard: " : ""}4,500, 'do all the problems' up, ${how}: '${how === "name" ? `Milo, ${word}` : word}' approves nothing, the card stays`, async () => {
        // today: a bare yes / yeah / ok is a go word (isBareGo / CARD_GO, App.tsx:6641); the line is trusted, so
        // mayConfirm passes and confirmPending(trusted) runs the room's card as sure (App.tsx:6651)
        const w = await waitingMount(K_NUM, { ...ROOM_CARD });
        await (how === "name" ? namedLine(w, `Milo, ${word}`) : pttLine(w, word));
        expect(cardRuns(w), `the room's card approved: ${roads(w)}`).toEqual([]);
        expect(w.calls("confirmPending"), `taken as the card's go: ${roads(w)}`).toEqual([]);
        expect(w.calls("cancelPending"), roads(w)).toEqual([]);
        expect(w.pendingRef.current?.text.startsWith("do all the problems"), `the card is still up: ${roads(w)}`).toBe(true);
      });

  describe("guards", () => {
    it("the student's own sure card: push-to-talk 'yes' on a number check approves it (round 13 S1)", async () => {
      const w = await waitingMount(K_NUM, { ...OWN_CARD });
      await pttLine(w, "yes");
      expect(cardRuns(w), roads(w)).toEqual([{ text: "open my notes", sure: true }]);
    });
    it.each([
      ["name", "Milo, go"],
      ["ptt", "Milo, go"],
      ["ptt", "send it"],
    ] as const)("the room's card: %s '%s' still approves it", async (how, text) => {
      const w = await waitingMount(K_NUM, { ...ROOM_CARD });
      await (how === "name" ? namedLine(w, text) : pttLine(w, text));
      expect(cardRuns(w).map((c) => c.text), roads(w)).toEqual(["do all the problems"]);
      expect(waitSays(w), roads(w)).toEqual([]);
    });
  });
});

// =================================================================================================================
// S3. The lesson is up but its plan is not in yet: a line on the wait road is never dropped in silence
// =================================================================================================================
/** look()'s own body (App.tsx `const look = useCallback(async (...) => {...}`). */
const LOOK_BODY = (() => {
  const at = APP.indexOf("const look = useCallback(");
  if (at < 0) return "";
  const arrow = APP.indexOf("=>", at);
  return balancedJs(APP, APP.indexOf("{", arrow));
})();
/** Way 2: look() ends the wait as it starts, in the same tick it takes the plan down (before `planRef.current = null`),
 *  so "lesson up, waiting, no plan" never happens. */
const lookEndsTheWait = () => {
  const planGone = LOOK_BODY.indexOf("planRef.current = null");
  const m = /awaitingRef\.current\s*=\s*NO_WAIT\b|awaitNote\(\s*\{\s*kind:\s*["'](?:end|clear|close|stop)/.exec(LOOK_BODY);
  return planGone > 0 && !!m && (m.index ?? 0) < planGone && !LOOK_BODY.slice(0, m.index).includes("await ");
};

describe("S3 while he waits with no plan yet (lessonState() null), a line on the wait road is never dropped in silence", () => {
  /** He waits, his plan is not in yet (App's lessonState() is null), the room's card is up. The lesson road
   *  (lessonLineIn) does what App's does with no plan: it returns, in silence (App.tsx:5748-5749). */
  const noPlanMount = async (key: string) => {
    const w = await mount({ waiting: true, key, problem: PROBLEM, noPlan: true });
    w.pendingRef.current = { ...ROOM_CARD, needsOk: false, started: Date.now() };
    await setMode(w.e, "once", { auto: true });
    await flush();
    return w;
  };
  it("guard: look() takes the plan down as it starts (the window this is about)", () => {
    expect(LOOK_BODY.indexOf("planRef.current = null"), "look() in App.tsx").toBeGreaterThan(0);
  });
  it.each([
    [K_NUM, "I don't know"],
    [K_YN, "no it doesn't"],
  ])("%s, the room's card up: '%s' gets WAIT_NEEDS_NAME (way 1), or look() ends the wait as it starts (way 2)", async (key, text) => {
    // today: look() sets planRef.current = null (App.tsx:1057) and leaves awaitingRef on; waitRoad (App.tsx:6437-6448)
    // then decides on a made-up state, finds a verdict and hands the line to lessonLineRef, whose lessonLineIn returns
    // at once with no plan (App.tsx:5749): silence
    expect(macOf(key, text), "the decider has a verdict for it").not.toBeNull();
    const w = await noPlanMount(key);
    expect(evalApp("lessonState()", w.env), "App's lessonState() is null here").toBeNull();
    await roomLine(w, text);
    const way1 = w.calls("lessonLine").length === 0 && JSON.stringify(waitSays(w)) === JSON.stringify([WAIT_LINE]) && sentOn(w).length === 0 && w.pendingRef.current?.text === "do all the problems";
    const way2 = lookEndsTheWait();
    expect(way1 || way2, `dropped in silence: waitRoad gave ${roads(w)} (way 1 wants WAIT_NEEDS_NAME, the card as it was, nothing to the lesson road); look() ends the wait as it starts: ${way2}`).toBe(true);
  });
  it.each([
    [K_NUM, "I don't know"],
    [K_YN, "no it doesn't"],
  ])("guard: with his plan up, %s, the room's card up: '%s' goes to the lesson road on this Mac, never WAIT_NEEDS_NAME", async (key, text) => {
    const w = await waitingMount(key, { ...ROOM_CARD });
    expect(evalApp("lessonState()", w.env), "App's lessonState() is the real one").not.toBeNull();
    await roomLine(w, text);
    expect(waitSays(w), roads(w)).toEqual([]);
    expect(w.calls("lessonLine").map((a) => a[0]), roads(w)).toEqual([text]);
  });
});
