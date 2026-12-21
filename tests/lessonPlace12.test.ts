// W2 round 12 (PR #181, review of 8d7b6db). The real Ears fed fake sound (with a fake clock), App's own microphone
// effect (the useEffect that wires the Ears: take, handle, the start hooks) RUN with the real pure helpers it imports
// and stubbed effects (setPendingCmd / confirmPending / cancelPending / runPending / routeRef / say are recorders), the
// real cardPos / bubblePos / confirmPending evaluated from App.tsx, and source shape only where nothing else can see it.
// THE RULES. Privacy: while Milo waits for an answer, nothing without "Milo", typing or a student click may reveal,
// sweep, fill or do work. Trust: a line never borrows trust; an OK approves only what the student saw. Nothing silent:
// no line is dropped with nothing said.
//
//   B1  The shown card is captured when the line STARTS, not when handle runs. handle reads `shownCard` at its own
//       start (App.tsx:6332), but lines reach handle through take()'s queue (:6251-6265): the card can change while
//       the student talks, while the line waits in the queue, or during the name check (ears.ts:624-629).
//       Repro: card "open my notes" is up; the room says "and email it to Bob" (a mic Milo opened himself); the
//       student presses and says "go" while that line is still in STT; the room line's handle runs card_added, so the
//       card reads "open my notes and email it to Bob"; the student's handle reads THAT, and the OK runs it sure.
//       THE SHAPE PINNED (the honest one): the Ears report each line's start with a token (onState("hearing", tok) or
//       onLineStart(tok)), or at least stamp it, and the line's payload carries that same token / start stamp
//       (onUtterance's 5th argument, onTranscript's 6th; a number, or an object with id / token / line / began /
//       startedAt / at). It must survive the next line starting during this line's name check. A capture in
//       onUtterance / onTranscript alone is too late for the repro (card_added lands while the student is still
//       talking), and one ref set at "hearing" is overwritten by the next line during the check: neither is enough.
//       App keeps the card text it saw at that start and passes it with the line through take and handle to
//       confirmPending. A card that changed since is not approved.
//   S3  While waiting for the answer, the card road. CONTRACT: an untrusted line never creates or changes a card (it
//       stays on the Mac under the round 8/9 rules, or gets the "say Milo" nudge); a yes / no that answers his yes / no
//       check question is graded as the answer, never taken as the card's go or cancel (an explicit click, or "go" /
//       "Milo, go" with the card shown at the line's start, still is); a trusted answer is never glued onto a card from
//       another line.
//   S1  The card's layout (App.tsx:7298-7305, styles.css:743-757). CONTRACT: the Go / Cancel row is always visible
//       (the text scrolls, never the whole card); with under ~110 px on the anchor side the card flips or is clamped
//       on screen; the full text length never inflates the size it is placed by.
//   S2  A refused go is not silent: card_changed_before_ok says a short line (a constant), e.g. "The card changed.
//       Click Go or say 'Milo, go' again."
//   Nit The comment where handle gets the shown card says what it does (captured at the line's start, carried with it).
//
// (Earlier tests that stay: lessonPlace11 S1 pins that the spoken go passes a captured text, taken before the STT
// await or passed in from when the line was heard, never P.text; lessonPlace10 S2 pins confirmPending(okSure, shown)
// and the click passing pending.text; lessonPlace11 S2 pins the card placed from pending.text or capped and scrolling.)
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
const CSS = readFileSync(resolve(ROOT, "src/renderer/styles.css"), "utf8");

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
  return { e, pendingRef, awaiting, stt, log, missing, calls: (what) => log.filter((l) => l.what === what).map((l) => l.args) };
};
const setMode = (e: Ears, m: string, opts?: { auto?: boolean }) => (e.setMode as unknown as (m: string, o?: { auto?: boolean }) => Promise<void>).call(e, m, opts);
/** One line into the mic: voice, then quiet until it ends. */
const sayLine = (e: Ears, frames = 14) => {
  feed(e, frames, voice);
  feed(e, 32, quiet);
};

afterEach(() => void vi.useRealTimers());

// =================================================================================================================
// B1 (Ears). Each line's start is reported with a token, and its payload carries the same token
// =================================================================================================================
type Seen = { starts: { tok: unknown[]; at: number }[]; ends: { args: unknown[]; via: string }[] };
const normTok = (v: unknown): unknown => {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return o.id ?? o.token ?? o.line ?? o.began ?? o.startedAt ?? o.start ?? o.at ?? JSON.stringify(o);
  }
  return v;
};
/** Watch the Ears: every start (onState "hearing", or an onLineStart-like hook) and every delivered line. */
const watch = (e: Ears): Seen => {
  const seen: Seen = { starts: [], ends: [] };
  const E = e as unknown as Record<string, unknown>;
  E.onState = (st: string, ...rest: unknown[]) => {
    if (st === "hearing") seen.starts.push({ tok: rest.map(normTok), at: Date.now() });
  };
  for (const hook of ["onLineStart", "onLineBegin", "onSpeechStart", "onStart"]) E[hook] = (...a: unknown[]) => void seen.starts.push({ tok: a.map(normTok), at: Date.now() });
  E.onUtterance = (...a: unknown[]) => void seen.ends.push({ args: a, via: "onUtterance" });
  E.onTranscript = (...a: unknown[]) => void seen.ends.push({ args: a, via: "onTranscript" });
  return seen;
};
/** The start token / stamp a delivered line carries (onUtterance's 5th argument, onTranscript's 6th). */
const payloadTok = (end: Seen["ends"][number]) => normTok(end.args[end.via === "onUtterance" ? 4 : 5]);
/** What a line's start offered: the tokens of its start events and the clock at its first one. */
const offered = (starts: Seen["starts"]) => new Set<unknown>([...starts.flatMap((s) => s.tok.filter((t) => t !== undefined)), ...(starts.length ? [starts[0].at] : [])]);

describe("B1 (Ears) a line's payload carries the token / stamp of its own start", () => {
  it("the mic on this Mac: two lines in a row, each delivered with its own start", async () => {
    // today: onUtterance(wav, pushToTalk, forced, heardWake): nothing says when the line began
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const e = new Ears();
    (e as unknown as { open: () => Promise<void> }).open = async () => {};
    (e as unknown as { close: () => Promise<void> }).close = async () => {};
    const seen = watch(e);
    await setMode(e, "once");
    const s0 = seen.starts.length;
    sayLine(e);
    const s1 = seen.starts.length;
    vi.advanceTimersByTime(700);
    sayLine(e);
    await flush();
    expect(seen.ends.length, "both lines delivered").toBe(2);
    const t1 = payloadTok(seen.ends[0]);
    const t2 = payloadTok(seen.ends[1]);
    expect(t1, "line 1 carries its start").not.toBeUndefined();
    expect(offered(seen.starts.slice(s0, s1)).has(t1), `line 1's token ${String(t1)} is from its own start`).toBe(true);
    expect(offered(seen.starts.slice(s1)).has(t2), `line 2's token ${String(t2)} is from its own start`).toBe(true);
    expect(t1, "two lines, two tokens").not.toEqual(t2);
  });

  it("a card waits for the OK (the name check): line 2 starts while line 1 is still being checked, line 1 keeps its own start", async () => {
    // ears.ts finish(): confirm && gate !== "open" -> this.ask(frames).then(onUtterance): the next line can begin
    // before that answer; a token taken from "the last start" would be line 2's
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const e = new Ears();
    (e as unknown as { open: () => Promise<void> }).open = async () => {};
    (e as unknown as { close: () => Promise<void> }).close = async () => {};
    const checks: Deferred<string>[] = [];
    e.wakeCheck = () => {
      const d = deferred<string>();
      checks.push(d);
      return d.p as never;
    };
    e.isAddressed = () => true;
    e.needCheck = () => true;
    const seen = watch(e);
    await setMode(e, "always");
    const s0 = seen.starts.length;
    sayLine(e);
    expect(checks.length, "line 1's name check is running").toBeGreaterThan(0);
    const s1 = seen.starts.length;
    feed(e, 14, voice); // line 2 begins while line 1 is checked
    expect(seen.starts.length, "line 2 started").toBeGreaterThan(s1);
    checks[checks.length - 1].res("woke");
    await flush();
    expect(seen.ends.length, "line 1 delivered").toBe(1);
    const t1 = payloadTok(seen.ends[0]);
    expect(t1, "line 1 carries its start").not.toBeUndefined();
    expect(offered(seen.starts.slice(s0, s1)).has(t1), `line 1's token ${String(t1)} is line 1's start`).toBe(true);
    expect(offered(seen.starts.slice(s1)).has(t1), "line 1's token is not line 2's start").toBe(false);
    feed(e, 32, quiet);
    checks[checks.length - 1].res("woke");
    await flush();
    expect(seen.ends.length, "line 2 delivered").toBe(2);
    expect(offered(seen.starts.slice(s1)).has(payloadTok(seen.ends[1])), "line 2 carries line 2's start").toBe(true);
  });

  it("smart ears (onTranscript): the line is delivered with its own start, also after the name check", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const e = new Ears();
    e.setSmart(true);
    (e as unknown as { open: () => Promise<void> }).open = async () => {};
    (e as unknown as { close: () => Promise<void> }).close = async () => {};
    const checks: Deferred<string>[] = [];
    e.wakeCheck = () => {
      const d = deferred<string>();
      checks.push(d);
      return d.p as never;
    };
    e.isAddressed = () => true;
    e.needCheck = () => true;
    const seen = watch(e);
    await setMode(e, "always");
    const s0 = seen.starts.length;
    feed(e, 14, voice);
    feed(e, 10, quiet);
    e.handleFlux({ turn: 0, confidence: 1, type: "end", text: "milo go" } as never);
    expect(checks.length, "the name check runs (a card waits for the OK)").toBeGreaterThan(0);
    const s1 = seen.starts.length;
    feed(e, 14, voice); // line 2 begins during the check
    checks[checks.length - 1].res("woke");
    await flush();
    expect(seen.ends.map((x) => x.via)).toEqual(["onTranscript"]);
    const t1 = payloadTok(seen.ends[0]);
    expect(t1, "line 1 carries its start").not.toBeUndefined();
    expect(offered(seen.starts.slice(s0, s1)).has(t1), `line 1's token ${String(t1)} is line 1's start`).toBe(true);
    expect(offered(seen.starts.slice(s1)).has(t1), "line 1's token is not line 2's start").toBe(false);
  });
});

// =================================================================================================================
// B1 (App). The card the student saw when the line started is what the spoken go approves
// =================================================================================================================
const cardRuns = (w: World) => w.log.filter((l) => l.what === "card_run").map((l) => ({ text: String(l.args[0]), sure: !!l.args[1] }));
/** App's effect on a real Ears; card `card` is up. Milo opened the mic himself (the room may speak on it). */
const withCard = async (card: string, sure = true, o: Parameters<typeof mount>[0] = {}) => {
  const w = await mount(o);
  w.pendingRef.current = { text: card, sure, needsOk: false, started: Date.now() };
  await setMode(w.e, "once", { auto: true });
  await flush();
  return w;
};
const hear = async (w: World, i: number, text: string) => {
  expect(w.stt.length, `line ${i + 1} reached STT (missing names: ${[...w.missing].join(", ")})`).toBeGreaterThan(i);
  w.stt[i].res({ ok: true, text });
  await flush();
};

describe("B1 (App) the spoken go approves the card as it was when the student's line started", () => {
  it("guard: card 'open my notes' up, the student presses and says 'go' -> it runs (sure)", async () => {
    const w = await withCard("open my notes");
    w.e.claim();
    sayLine(w.e);
    await flush();
    await hear(w, 0, "go");
    expect(cardRuns(w)).toEqual([{ text: "open my notes", sure: true }]);
  });

  // Part B4 closed the hole these two relied on: an untrusted room line can no longer extend the student's card.
  // They now pin the stronger behavior: the card never changes, so the student's own go runs the card as shown.
  const roomLineLeftCardAlone = (w: World) => {
    expect(w.pendingRef.current?.text, "the room line did not change the card").toBe("open my notes");
    expect(w.calls("setPendingCmd"), "the card was not replaced or extended").toEqual([]);
    expect(w.calls("bb").map((a) => a[0]), "logged by label only").toContain("card_add_needs_name");
    const bubbles = w.calls("bubble").map((a) => a[0]).filter((b): b is string => typeof b === "string");
    expect(bubbles, `the press-only bubble showed (never "Milo"): ${JSON.stringify(bubbles)}`).toContain("To change it, press the mic and say it.");
  };
  const ranOnlyTheOriginalCard = (w: World) => {
    expect(cardRuns(w), "the student's go runs exactly the original card as shown").toEqual([{ text: "open my notes", sure: true }]);
    expect(JSON.stringify(cardRuns(w)).includes("email it to Bob"), "no run ever held the room's words").toBe(false);
    const shown = w.calls("confirmPending").map((a) => a[1]);
    expect(shown.includes("open my notes and email it to Bob"), `confirmPending got ${JSON.stringify(shown)}`).toBe(false);
  };

  it("the room's 'and email it to Bob' changes the card while the student is saying 'go' -> the changed card does not run (part B: the room line no longer reaches the card)", async () => {
    const w = await withCard("open my notes");
    sayLine(w.e); // the room, on the mic Milo opened (not push-to-talk): in STT
    await flush();
    w.e.claim();
    feed(w.e, 14, voice); // the student starts "go": the card still reads "open my notes"
    await hear(w, 0, "and email it to Bob"); // the room line's handle: card_add_needs_name, the card is not changed
    roomLineLeftCardAlone(w);
    feed(w.e, 32, quiet);
    await flush();
    await hear(w, 1, "go");
    ranOnlyTheOriginalCard(w);
  });

  it("the same, with the student's line waiting in take()'s queue while the room line is in STT -> the changed card does not run (part B: the room line no longer reaches the card)", async () => {
    const w = await withCard("open my notes");
    sayLine(w.e); // the room: in STT
    await flush();
    w.e.claim();
    sayLine(w.e); // the student's whole "go" ends while the room line is still in STT: queued
    await flush();
    await hear(w, 0, "and email it to Bob");
    roomLineLeftCardAlone(w); // (before the go: a run takes the card down)
    await hear(w, 1, "go");
    ranOnlyTheOriginalCard(w);
  });

  // (Part B round 2, R8) The hole B4 closed was one road. This one is still open on purpose: the student's own card
  // that ends mid-sentence ("open the") keeps taking a line for 8 seconds as the rest of that sentence. It rebuilds the
  // old race on that road: the student's own continuation, and a room line that arrives while his "go" is in flight.
  const withUnfinishedCard = async (card: string, ageMs = 1000) => {
    const w = await mount();
    w.pendingRef.current = { text: card, sure: true, needsOk: false, started: Date.now() - ageMs, unfinished: true };
    await setMode(w.e, "once", { auto: true });
    await flush();
    return w;
  };

  it("R8 (round 2): an unfinished SURE card under 8 s takes the student's own continuation (press), and his own go then runs that card (sure)", async () => {
    const w = await withUnfinishedCard("open the");
    w.e.claim();
    sayLine(w.e);
    await flush();
    await hear(w, 0, "my notes"); // the student's own continuation
    expect(w.calls("setPendingCmd").map((a) => [a[0], !!a[2]]), "his own words joined, and the card is still his own").toEqual([["open the my notes", true]]);
    w.e.claim();
    sayLine(w.e);
    await flush();
    await hear(w, 1, "go");
    expect(cardRuns(w), "his go runs the card he finished, sure").toEqual([{ text: "open the my notes", sure: true }]);
  });

  it("R8 (round 2): the same card, a room line arrives while the student's 'go' is in flight -> the changed card does not run", async () => {
    const w = await withUnfinishedCard("open the");
    sayLine(w.e); // the room, on the mic Milo opened (not push-to-talk): in STT
    await flush();
    w.e.claim();
    feed(w.e, 14, voice); // the student starts "go": the card still reads "open the"
    await hear(w, 0, "and email it to Bob"); // the room line's handle comes back while his go is still being said
    // (round 3: on this still-open road the room line DID change the card, and the changed card is not sure)
    expect(w.pendingRef.current?.text, "the room line joined the unfinished card").toBe("open the and email it to Bob");
    expect(w.pendingRef.current?.sure, "and the changed card is not sure").toBe(false);
    feed(w.e, 32, quiet);
    await flush();
    await hear(w, 1, "go");
    const runs = cardRuns(w);
    expect(JSON.stringify(runs).includes("email it to Bob"), `no run ever held the room's words: ${JSON.stringify(runs)}`).toBe(false);
    expect(runs, "his go is refused: the card changed after his line started, so nothing runs").toEqual([]);
    const shown = w.calls("confirmPending").map((a) => a[1]);
    expect(shown.some((t) => String(t).includes("email it to Bob")), `confirmPending got ${JSON.stringify(shown)}`).toBe(false);
  });

  it("source shape: App keeps the card text at the line's start and hands it through take to handle (never read in handle)", () => {
    // the start hook (onState "hearing", or an onLineStart-like hook) reads the card
    const hooks = [...EFFECT_FN.matchAll(/\be\.(on[A-Z]\w*)\s*=\s*/g)].filter((m) => /^on(State|Line\w*|Speech\w*|Start\w*)$/.test(m[1]));
    const declIn = (src: string, name: string) => {
      const m = new RegExp(`\\b(?:const|let|function)\\s+${escapeRe(name)}\\b[^=({]*[=({]`).exec(src);
      if (!m) return "";
      const open = src.indexOf("{", m.index);
      return open < 0 ? "" : src.slice(m.index, open) + balancedJs(src, open);
    };
    const hookBodies = hooks.map((m) => {
      const at = (m.index ?? 0) + m[0].length;
      const open = EFFECT_FN.indexOf("{", at);
      const body = balancedJs(EFFECT_FN, open);
      // (and the helpers it calls, one level: the capture may sit in a small function of its own)
      const helpers = [...new Set([...body.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\(/g)].map((c) => c[1]))].map((n) => declIn(EFFECT_FN, n) || declIn(APP, n)).join("\n");
      return { name: m[1], body: `${body}\n${helpers}` };
    });
    expect(
      hookBodies.some((h) => /pendingRef\.current/.test(h.body)),
      `a start hook reads pendingRef.current (${hookBodies.map((h) => h.name).join(", ")})`,
    ).toBe(true);
    // take hands it to handle: more than today's six arguments, or the whole Heard
    const take = EFFECT_FN.slice(EFFECT_FN.indexOf("const take = async"), EFFECT_FN.indexOf("e.onUtterance ="));
    const hc = callsOf(take, "handle");
    expect(hc.length, "take calls handle").toBe(1);
    expect(hc[0].args.length > 6 || hc[0].args.some((a) => /^h$/.test(a)), `take passes the line's card on: ${hc[0].text}`).toBe(true);
    // handle never reads the card itself for the go
    const goCalls = callsOf(handleBody, "confirmPending");
    expect(goCalls.length).toBeGreaterThan(0);
    for (const c of goCalls) {
      const id = /^[A-Za-z_$][\w$]*/.exec(c.args[1] ?? "")?.[0] ?? "";
      const decl = new RegExp(`\\b(?:const|let)\\s+${escapeRe(id)}\\b[^=]*=\\s*([^;\\n]+)`).exec(handleBody);
      expect(decl ? decl[1] : "", `${c.text}: ${id} is read from the card inside handle`).not.toMatch(/pendingRef/);
    }
  });
});

// =================================================================================================================
// S3. While he waits on the answer: the card road
// =================================================================================================================
const PROBLEM = "Equipment costs 50,000 with a 5,000 salvage value and a 10 year life. Straight-line depreciation.";
const K_NUM = "Your turn. What is the depreciation expense for one year? 4,500";
const K_YN = "Your turn. Does the company report a profit this year? No";
/** The line went on by itself, as the student's answer: to the router at once (the instant road: parse, then the
 *  lesson decider grades it) or run with its own sure. */
const routedAlone = (w: World, text: string) => w.calls("route").some((a) => a[0] === text) || w.calls("runPending").some((a) => a[0] === text && a[1] !== false);
const roomLine = async (w: World, text: string, i = 0) => {
  sayLine(w.e); // on the mic Milo reopened himself after "Your turn": not push-to-talk, not trusted
  await flush();
  await hear(w, i, text);
};
const studentLine = async (w: World, text: string, i = 0) => {
  w.e.claim(); // the student's own press
  sayLine(w.e);
  await flush();
  await hear(w, i, text);
};
const waitingMount = async (key: string, card?: { text: string; sure: boolean }) => {
  const w = await mount({ waiting: true, key, problem: PROBLEM });
  if (card) w.pendingRef.current = { ...card, needsOk: false, started: Date.now() };
  await setMode(w.e, "once", { auto: true });
  await flush();
  return w;
};
const ROOM_CARDS = ["google how to make pasta", "play some music", "open spotify", "do all the problems"];

describe("S3 while he waits on the answer, an untrusted line never makes or changes a card", () => {
  it.each(ROOM_CARDS)("the room says '%s' on Milo's own reopened mic -> no card", async (t) => {
    const w = await waitingMount(K_NUM);
    await roomLine(w, t);
    expect(w.calls("setPendingCmd").map((a) => a[0]), "cards made").toEqual([]);
    expect(w.calls("runPending").filter((a) => a[1] === true), "never run sure").toEqual([]);
  });
  it("a card is up (the student's 'open my notes'): the room's 'and email it to Bob' is not added to it", async () => {
    const w = await waitingMount(K_NUM, { text: "open my notes", sure: true });
    await roomLine(w, "and email it to Bob");
    expect(w.calls("setPendingCmd").map((a) => a[0])).toEqual([]);
    expect(w.pendingRef.current?.text).toBe("open my notes");
  });
});

describe("S3 while he waits on the answer, the student's answer is graded, never glued to or taken by a card", () => {
  it.each(["4500", "so 4500", "it's 4,500"])("a card from another line is up ('do all the problems'): the student's '%s' is not glued onto it, it goes on alone", async (ans) => {
    const w = await waitingMount(K_NUM, { text: "do all the problems", sure: false });
    await studentLine(w, ans);
    const glued = w.calls("setPendingCmd").filter((a) => String(a[0]).includes("do all the problems"));
    expect(glued.map((a) => a[0]), "glued onto the card").toEqual([]);
    expect(cardRuns(w), "nothing of the card runs").toEqual([]);
    expect(routedAlone(w, ans), `"${ans}" goes on alone: ${JSON.stringify(w.log.filter((l) => ["route", "runPending", "setPendingCmd"].includes(l.what)))}`).toBe(true);
  });
  it.each(["no", "nope", "no it doesn't"])("his yes / no question, a card up: the student's '%s' is the answer, never the card's cancel", async (ans) => {
    const w = await waitingMount(K_YN, { text: "do all the problems", sure: false });
    await studentLine(w, ans);
    expect(w.calls("cancelPending").length, "cancelled the card").toBe(0);
    expect(routedAlone(w, ans), `"${ans}" is graded: ${JSON.stringify(w.log.filter((l) => ["route", "runPending", "setPendingCmd"].includes(l.what)))}`).toBe(true);
  });
  it.each(["yes", "yeah", "yep"])("his yes / no question, a card up: the student's '%s' is the answer, never the card's go", async (ans) => {
    const w = await waitingMount(K_YN, { text: "do all the problems", sure: false });
    await studentLine(w, ans);
    expect(w.calls("confirmPending").length, "taken as the card's go").toBe(0);
    expect(cardRuns(w), "the room's 'do all the problems' runs").toEqual([]);
    expect(routedAlone(w, ans), `"${ans}" is graded`).toBe(true);
  });
  it("his yes / no question, a card up: 'Milo, yes' (the name heard on this Mac) is the answer, never the card's go", async () => {
    const w = await waitingMount(K_YN, { text: "do all the problems", sure: false });
    (w.e as unknown as { onUtterance: (...a: unknown[]) => void }).onUtterance(new ArrayBuffer(8), false, false, true);
    await flush();
    await hear(w, 0, "Milo, yes");
    expect(w.calls("confirmPending").length, "taken as the card's go").toBe(0);
    expect(cardRuns(w)).toEqual([]);
    expect(routedAlone(w, "yes"), "'yes' is graded").toBe(true);
  });
  it("guard: while waiting, the student's own 'go' with the card shown when the line started still runs it", async () => {
    const w = await waitingMount(K_YN, { text: "open my notes", sure: true });
    await studentLine(w, "go");
    expect(cardRuns(w)).toEqual([{ text: "open my notes", sure: true }]);
  });
  it("guard: not waiting, the student's 'yes' is still the card's go", async () => {
    const w = await withCard("open my notes");
    await studentLine(w, "yes");
    expect(cardRuns(w)).toEqual([{ text: "open my notes", sure: true }]);
  });
  it("guard: while waiting with no card, the student's '4500' is graded", async () => {
    const w = await waitingMount(K_NUM);
    await studentLine(w, "4500");
    expect(routedAlone(w, "4500")).toBe(true);
    // (the harness itself: every name the effect used resolved to App's code, its imports or the stubs here)
    expect([...w.missing], "names the effect used that nothing here supplies").toEqual([]);
  });
});

// =================================================================================================================
// S1. The card's layout: the Go row always on screen, the text scrolls, the card flips or is clamped
// =================================================================================================================
const cssRules = (sel: string) =>
  [...CSS.matchAll(new RegExp(`(?:^|[}\\n,])\\s*${escapeRe(sel)}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]).join(";");
const prop = (rules: string, name: string) => [...rules.matchAll(new RegExp(`(?:^|[;{\\s])${escapeRe(name)}\\s*:\\s*([^;]+)`, "g"))].map((m) => m[1].trim()).pop() ?? "";
// the card as the CSS draws it (styles.css .got-it): 2 px border + 10 / 9 px padding, the label, the text (Caveat
// 22 px, line-height 1.15, about 9.2 px a character, 4 + 8 px margins), the Go row and the hint
const CHROME = 4 + 19 + 14 + 12 + 34 + 19;
const LINE = 25.3;
const naturalH = (chars: number, w: number, H: number) => CHROME + Math.min(Math.ceil((chars * 9.2) / (w - 28)) * LINE, 0.4 * H);
type Env = { W: number; H: number; pos: { x: number; y: number }; panel?: "half" | "full" };
const cardStyle = (env: Env, chars: number) => {
  const { W, H, pos } = env;
  const rpStyle = env.panel === "full" ? { left: 16, top: 16, width: W - 32, height: H - 32 } : { right: 16, top: 16, width: Math.round(W / 2) - 24, height: H - 32 };
  return evalApp("cardPos(text)", {
    text: "x".repeat(chars),
    W,
    H,
    pos,
    ringOpen: false,
    working: false,
    radarView: null,
    gp: null,
    gpMini: false,
    researchQ: env.panel ? "how do plants grow" : null,
    paper: null,
    edits: null,
    sources: null,
    discussion: null,
    classes: null,
    rpStyle,
    box: null,
    bubble: null,
    heard: null,
    live: null,
  }) as Record<string, unknown>;
};
/** Where the card's box lands (its top, left, height and width on screen). */
const cardBox = (env: Env, chars: number) => {
  const st = cardStyle(env, chars);
  const n = (v: unknown) => (typeof v === "number" ? v : null);
  const w = Math.min(270, n(st.maxWidth) ?? 270, n(st.width) ?? 270);
  const cap = n(st.maxHeight) ?? Infinity;
  const h = Math.min(naturalH(chars, w, env.H), cap);
  const top = n(st.top) ?? (n(st.bottom) != null ? env.H - n(st.bottom)! - h : NaN);
  const left = n(st.left) ?? (n(st.right) != null ? env.W - n(st.right)! - w : NaN);
  return { st, w, h, cap, top, left };
};
const CASES: [string, Env, number][] = [
  // (this one's place is fine today: its failure is the whole card scrolling, the styles.css test below)
  ["1280x800, no panel, Milo y=180, a 120-character command", { W: 1280, H: 800, pos: { x: 580, y: 180 } }, 120],
  ["1280x800, side panel, Milo at (0,60), 20 characters", { W: 1280, H: 800, pos: { x: 0, y: 60 }, panel: "half" }, 20],
  ["1280x800, side panel, Milo at (0,60), 120 characters", { W: 1280, H: 800, pos: { x: 0, y: 60 }, panel: "half" }, 120],
  ["1280x800, side panel, Milo at (0,60), 1,500 characters", { W: 1280, H: 800, pos: { x: 0, y: 60 }, panel: "half" }, 1500],
  ["1280x800, full panel, Milo at (0,0), 1,000 characters", { W: 1280, H: 800, pos: { x: 0, y: 0 }, panel: "full" }, 1000],
  ["1280x800, full panel, Milo at (0,0), 1,500 characters", { W: 1280, H: 800, pos: { x: 0, y: 0 }, panel: "full" }, 1500],
  ["1280x800, full panel, Milo at (0,0), 2,500 characters", { W: 1280, H: 800, pos: { x: 0, y: 0 }, panel: "full" }, 2500],
  ["1024x640, full panel, Milo at (40,30), 1,000 characters", { W: 1024, H: 640, pos: { x: 40, y: 30 }, panel: "full" }, 1000],
  ["800x500, no panel, Milo at (340,360), 400 characters", { W: 800, H: 500, pos: { x: 340, y: 360 } }, 400],
];

describe("S1 the 'Got it' card: the Go row always shows, the text scrolls, the card flips or is clamped on screen", () => {
  beforeAll(async () => {
    await loadFor(`${declOf("bubblePos")}\n${declOf("cardPos")}`);
  });
  it.each(CASES)("%s: room for the card (maxHeight >= 110), and its top, bottom and sides on screen", (_n, env, chars) => {
    // today (full panel, Milo at (0,0), 1,000+ characters): maxHeight 0, the Go row cannot show at all
    const b = cardBox(env, chars);
    const at = `style ${JSON.stringify(b.st)} -> top ${b.top.toFixed(0)}, height ${b.h.toFixed(0)}, left ${b.left.toFixed(0)}`;
    expect(b.cap, `the card's height cap: ${at}`).toBeGreaterThanOrEqual(110);
    expect(b.top, `its top on screen: ${at}`).toBeGreaterThanOrEqual(0);
    expect(b.top + b.h, `its bottom (the Go row) on screen: ${at}`).toBeLessThanOrEqual(env.H);
    expect(b.left, `its left on screen: ${at}`).toBeGreaterThanOrEqual(0);
    expect(b.left + b.w, `its right on screen: ${at}`).toBeLessThanOrEqual(env.W);
  });
  it("every spot Milo can stand on (1280x800 and 800x500; no panel, side panel, full panel; 20, 120 and 1,500 characters): room for the card and all of it on screen", () => {
    // today: 1280x800 alone has hundreds of spots with a cap under 110 px (side panel, Milo near the top: 40 px;
    // anything with 1,500 characters beside a panel: 0)
    const bad: string[] = [];
    let n = 0;
    for (const [W, H] of [[1280, 800], [800, 500]]) for (const panel of [undefined, "half", "full"] as const) for (let x = 0; x <= W - 120; x += 80) for (let y = 0; y <= H - 140; y += 60) for (const chars of [20, 120, 1500]) {
      n++;
      const env = { W, H, pos: { x, y }, panel };
      const b = cardBox(env, chars);
      const why = b.cap < 110 ? `cap ${b.cap}` : b.top < 0 ? `top ${b.top.toFixed(0)}` : b.top + b.h > H ? `bottom ${(b.top + b.h).toFixed(0)}` : b.left < 0 || b.left + b.w > W ? `left ${b.left.toFixed(0)}` : "";
      if (why) bad.push(`${W}x${H} ${panel ?? "no panel"} Milo (${x},${y}) ${chars} chars: ${why}`);
    }
    expect(bad.length, `${bad.length} of ${n} spots, e.g.\n${bad.slice(0, 8).join("\n")}`).toBe(0);
  });
  it("the full text length never inflates the size it is placed by: past the cap, a longer text puts the card in the same place", () => {
    // today: cardPos(text) hands the whole text to bubblePos -> fitBubble -> bubbleSize(text): 1,500 characters size
    // the card as a 60-line bubble, and the spot it gets (or loses) depends on that
    const keys = ["left", "right", "top", "bottom", "maxHeight", "maxWidth"];
    const pick = (s: Record<string, unknown>) => Object.fromEntries(keys.filter((k) => k in s).map((k) => [k, s[k]]));
    for (const env of [{ W: 1280, H: 800, pos: { x: 0, y: 60 }, panel: "half" as const }, { W: 1280, H: 800, pos: { x: 0, y: 0 }, panel: "full" as const }, { W: 1280, H: 800, pos: { x: 580, y: 400 } }]) {
      const a = pick(cardStyle(env, 700));
      expect(pick(cardStyle(env, 1500)), `${JSON.stringify(env)}: 1,500 vs 700 characters`).toEqual(a);
      expect(pick(cardStyle(env, 3000)), `${JSON.stringify(env)}: 3,000 vs 700 characters`).toEqual(a);
    }
  });
  it("styles.css: the text scrolls, never the whole card (the Go / Cancel row stays in view)", () => {
    // today: `.got-it { overflow-y: auto }` and `.got-it__text { max-height: 40vh }`: on 1280x800 with Milo at y=180 a
    // 120-character command gets a 160 px cap, the card scrolls as a whole and its Go row starts below the fold
    const card = cssRules(".got-it");
    const text = cssRules(".got-it__text");
    const cardScrolls = /^(auto|scroll)$/.test(prop(card, "overflow-y")) || /^(auto|scroll)/.test(prop(card, "overflow"));
    expect(cardScrolls, `.got-it { ${card.trim()} } scrolls as a whole`).toBe(false);
    expect(/^(auto|scroll)$/.test(prop(text, "overflow-y")) || /^(auto|scroll)/.test(prop(text, "overflow")), ".got-it__text scrolls").toBe(true);
    // the text gives way to the cap: a flex column with a shrinking text, or a max-height the card's style sets
    const column = /flex/.test(prop(card, "display")) && /column/.test(prop(card, "flex-direction") || prop(card, "flex-flow"));
    const shrinks = /^0(px)?$/.test(prop(text, "min-height")) && !/^0\b/.test(prop(text, "flex-shrink")) && !/^(none|0 0)/.test(prop(text, "flex"));
    const st = cardStyle({ W: 1280, H: 800, pos: { x: 580, y: 180 } }, 120);
    const varCap = /var\(--/.test(prop(text, "max-height")) && Object.keys(st).some((k) => k.startsWith("--"));
    expect((column && shrinks) || varCap, `.got-it { ${card.trim()} } / .got-it__text { ${text.trim()} }: the text must shrink to the card's cap`).toBe(true);
  });
});

// =================================================================================================================
// S2. A refused go is not silent
// =================================================================================================================
describe("S2 when the card changed before the OK, the student is told (a short line, a constant)", () => {
  const run = (cardText: string, shown: string) => {
    const log: { what: string; args: unknown[] }[] = [];
    const rec = (what: string) => (...args: unknown[]) => void log.push({ what, args });
    const env: Record<string, unknown> = {
      pendingRef: { current: { text: cardText, sure: false, started: 0 } },
      bb: rec("bb"),
      runPending: rec("runPending"),
      say: (...a: unknown[]) => (log.push({ what: "say", args: a }), Promise.resolve()),
      setBubble: rec("bubble"),
      setTimeout: (f: () => void) => f,
      window: { setTimeout: () => 0 },
      useRef,
    };
    (evalApp("confirmPending", env) as (ok: boolean, shown?: string) => void)(true, shown);
    return log;
  };
  const lines = (log: { what: string; args: unknown[] }[]) => log.filter((l) => l.what === "say" || (l.what === "bubble" && typeof l.args[0] === "string")).map((l) => String(l.args[0]));
  it("card_changed_before_ok: nothing runs, and he says or shows a short line that the card changed and how to OK it", () => {
    // today: `if (P.text !== shown) return void bb("card_changed_before_ok", {})`: the go is dropped with nothing said
    const log = run("open my notes and email it to Bob", "open my notes");
    expect(log.filter((l) => l.what === "runPending"), "nothing runs").toEqual([]);
    expect(log.some((l) => l.what === "bb" && l.args[0] === "card_changed_before_ok"), "still logged").toBe(true);
    const said = lines(log);
    expect(said.some((t) => /chang/i.test(t) && /\bgo\b/i.test(t) && t.length <= 100), `said: ${JSON.stringify(said)}`).toBe(true);
  });
  it("the line is a named constant (App or a module it imports), not words typed in place", () => {
    const body = fnDecl("confirmPending") ?? "";
    const at = body.indexOf('"card_changed_before_ok"');
    expect(at, "the refused road").toBeGreaterThan(0);
    const road = body.slice(Math.max(0, body.lastIndexOf("if (", at)), body.indexOf("runPending(", at) > 0 ? body.indexOf("runPending(", at) : undefined);
    const named = (a: string) => /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(a) && !/^(P|shown|text|okSure)\b/.test(a);
    const said = [...callsOf(road, "say"), ...callsOf(road, "setBubble")].map((c) => c.args[0] ?? "");
    const consts = [...road.matchAll(/(?<![\w$."'`])([A-Z][A-Z0-9_]{3,})(?![\w$])/g)].map((m) => m[1]);
    expect(said.some(named) || consts.length > 0, `the line on that road is a constant: say / setBubble got ${JSON.stringify(said)}; constants named: ${JSON.stringify(consts)}`).toBe(true);
  });
  it("guard: the card the student saw runs as before, with nothing extra said", () => {
    const log = run("open my notes", "open my notes");
    expect(log.filter((l) => l.what === "runPending").map((l) => l.args)).toEqual([["open my notes", true]]);
    expect(lines(log).filter((t) => /chang/i.test(t))).toEqual([]);
  });
});

// =================================================================================================================
// Nit. The comment says what handle does with the shown card
// =================================================================================================================
describe("Nit the comment where handle gets the shown card matches what it does", () => {
  it("it says the card was captured when the line started and came with the line (through take), not read when handle ran", () => {
    // today: "the card as it stood when this line began" sits on `const shownCard = pendingRef.current?.text`, which
    // is read when handle runs (after the queue), not when the line began
    const go = callsOf(handleBody, "confirmPending")[0];
    expect(go, "the spoken go").toBeTruthy();
    const id = /^[A-Za-z_$][\w$]*/.exec(go.args[1] ?? "")?.[0] ?? "";
    const first = new RegExp(`(?<![\\w$.])${escapeRe(id)}(?![\\w$])`).exec(handleBody);
    expect(first, `${id} in handle`).toBeTruthy();
    // the comment lines right above the first line that names it (its declaration, or handle's parameter list)
    const lineStart = handleBody.lastIndexOf("\n", first!.index) + 1;
    const above = handleBody.slice(0, lineStart).split("\n").reverse();
    const comment: string[] = [];
    for (const l of above.slice(1)) {
      if (/^\s*\/\//.test(l)) comment.unshift(l.trim());
      else break;
    }
    const own = /\/\/(.*)$/.exec(handleBody.slice(lineStart, handleBody.indexOf("\n", lineStart)))?.[1] ?? "";
    const text = `${comment.join(" ")} ${own}`;
    expect(/\b(start|starts|started|began|begins|begun)\b/i.test(text) && /\b(take|queue|queued|carried|carries|travels|passed|handed|comes with|came with|with the line)\b/i.test(text), `the comment: "${text.trim()}"`).toBe(true);
  });
});
