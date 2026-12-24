// Slice B1 tests T3, T4, T5 (the doors and the room line). Same harness as tests/continuePrivacy.test.ts and
// tests/lessonPlace18.test.ts: a real Ears on a fake clock, App's own microphone effect, and App's own routeRef and
// routeNow, extracted from src/renderer/App.tsx and run on recorders. Free: no network, no Electron, no paid AI.
//
// What B1 must do (claude/milo-slice-b-plan.md, /home/claude/b1/SPEC.md): the four doors of the study kit (the KitRing
// button, fastDecide open_kit, the router's kit answer, the router's in_app answer) call the ONE shared function
// runTool(toolHost.current, "study", { app: "study", request }, ctx, mark), and the host's study handler opens the kit
// with openKit("study", request). The other kit apps keep calling openKit directly. A line that is not surely the
// student's never reaches the handler.
//
// How the handler is watched (the "host seam"): App builds `toolHost.current = { study: ... }`. This file reads that
// assignment out of App.tsx, runs it on App's real openKit, and puts a recorder around each handler. On main there is no
// toolHost and the doors call openKit directly, so the recorder is never called and these tests fail for that reason.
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
/** Where an expression that starts at `from` ends: the first ";" outside brackets, strings, comments and regex
 *  literals (round 17, for an arrow's expression body). */
function exprEnd(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      for (i++; i < s.length && s[i] !== q; i++) if (s[i] === "\\") i++;
      continue;
    }
    if (c === "/" && s[i + 1] === "/") {
      i = s.indexOf("\n", i);
      continue;
    }
    if (c === "/" && s[i + 1] === "*") {
      i = s.indexOf("*/", i + 2) + 1;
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
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === ";" && depth === 0) return i;
  }
  throw new Error(`no end of expression at ${from}`);
}
/** A `const name = ...;` declaration in App (to its `;` at depth 0): the first one, as lessonPlace11's declOf. */
const declOf = (name: string): string | null => {
  const m = new RegExp(`\\n\\s*const ${escapeRe(name)}(?:: [^=\\n]+)? = `).exec(APP);
  if (!m) return null;
  const start = m.index + m[0].length;
  // (round 16: an arrow function `(..) => {..}` / `async (..) => {..}` is read by its brackets with balancedJs, which
  // skips regex literals: the plain scan below stops inside routeNow's regexes, so App's real routeNow never loaded)
  {
    const at = APP.startsWith("async ", start) ? start + 6 : start;
    if (APP[at] === "(") {
      const params = balancedJs(APP, at);
      const close = at + params.length + 1;
      const head = /^\)(?:\s*:\s*[^=]{1,120}?)?\s*=>\s*\{/.exec(APP.slice(close, close + 160));
      if (head) {
        const brace = close + head[0].length - 1;
        return `const ${name} = ${APP.slice(start, brace)}{${balancedJs(APP, brace)}};`;
      }
      // (round 17: an arrow with an expression body, as resolveAndRoute: read to its ";" at depth 0 with balancedJs's
      // skipping of strings and regex literals, by wrapping the body in brackets)
      const arrowHead = /^\)(?:\s*:\s*[^=]{1,120}?)?\s*=>\s*/.exec(APP.slice(close, close + 160));
      if (arrowHead) {
        const from = close + arrowHead[0].length;
        const semi = exprEnd(APP, from);
        return `const ${name} = ${APP.slice(start, semi)};`;
      }
    }
  }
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
    // (round 17: an arrow's expression body goes on past a line that ends in "=>" or a next line that starts with
    // ".", as App's resolveAndRoute: `=>\n window.milo.convo\n .resolve(...)\n .then(...)`)
    else if ((c === ";" || c === "\n") && depth === 0 && (c === ";" || (!/(?:[=+\-*/&|?:,.(]|=>)\s*$/.test(APP.slice(start, i)) && !/^\s*\./.test(APP.slice(i + 1, i + 200))))) {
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
/** (round 17: one App per world: App's own consts (a useRef App adds, routeNow, ...) are made once for an env and
 *  shared by every piece of App code run on it (the microphone effect, routeRef, onFeedback), as in the app) */
const CACHES = new WeakMap<object, Map<string, unknown>>();
const appScope = (env: Record<string, unknown>, missing = new Set<string>()) => {
  const cache = CACHES.get(env) ?? new Map<string, unknown>();
  CACHES.set(env, cache);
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
        // (round 17: a name App only declares inside a function, read here at the top (`const rb = await ...`), is a
        // stub, never a syntax error)
        let make: ((scope: unknown) => unknown) | null = null;
        try {
          make = new Function("scope", `with (scope) { ${js}\nreturn ${k}; }`) as (scope: unknown) => unknown;
        } catch {
          return cache.set(k, fallback(k, missing)), cache.get(k);
        }
        try {
          cache.set(k, make(scope));
        } catch {
          // (a name App declares only inside a function, whose value needs that function's locals: a stub)
          return cache.set(k, fallback(k, missing)), cache.get(k);
        }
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

/** App's routeNow and the App helpers it calls (one level): their imports are loaded too, so routeNow runs on the
 *  real pure helpers (quickPlan, parseForecast, ...), never a stub that returns nothing. */
const ROUTE_CODE = (() => {
  const top = declOf("routeNow") ?? "";
  const ids = new Set([...top.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  const more = [...ids].filter((id) => !IMPORTS.has(id)).map((id) => declOf(id) ?? fnDecl(id) ?? "");
  return [top, ...more].join("\n");
})();

/** App's own routeRef.current = (raw, spoken, ...) => {...} (the arrow, from App.tsx), and resolveAndRoute. */
const ROUTE_REF_FN = (() => {
  const at = APP.indexOf("routeRef.current = (raw");
  if (at < 0) throw new Error("App.tsx: routeRef.current = (raw ... not found");
  const p = APP.indexOf("(", at);
  const params = balancedJs(APP, p);
  const arrow = APP.indexOf("=>", p + params.length + 1);
  const open = APP.indexOf("{", arrow);
  return `(${params}) => {${balancedJs(APP, open)}}`;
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
  routeAnswer: { current: Record<string, unknown> | null };
};
/** Mount App's microphone effect on a real Ears. `waiting`: a lesson is up and he waits on the answer to `key`. */
const mount = async (o: { waiting?: boolean; key?: string; problem?: string; noPlan?: boolean; multi?: boolean } = {}): Promise<World> => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  await loadFor(EFFECT_FN);
  await loadFor(ROUTE_CODE);
  await loadFor(ROUTE_REF_FN);
  await loadFor(declOf("resolveAndRoute") ?? "");
  const e = new Ears();
  (e as unknown as { open: () => Promise<void> }).open = async () => {};
  (e as unknown as { close: () => Promise<void> }).close = async () => {};
  const log: World["log"] = [];
  const rec = (what: string, ret?: (...a: unknown[]) => unknown) => (...args: unknown[]) => {
    log.push({ what, args });
    return ret ? ret(...args) : undefined;
  };
  const stt: World["stt"] = [];
  const missing = new Set<string>();
  const pendingRef: World["pendingRef"] = { current: null };
  const awaiting = { current: { on: !!o.waiting, wrong: 0 } };
  const key = o.key ?? "";
  const lesson = o.waiting ? { topic: "the problem", check_question: key, answer: "", steps: [] } : null;
  const noop = () => {};
  const deep = (path: string): unknown =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === "then" ? undefined : typeof k === "string" ? deep(`${path}.${k}`) : undefined),
      apply: (_t, _s, args) => {
        log.push({ what: "milo", args: [path, ...args] });
        // (round 17: a list App reads with .find, as runUndo's activity.list, is an empty list)
        if (/\.list$/.test(path)) return Promise.resolve([]);
        return Promise.resolve({ ok: false, failed: true, text: "", rows: [], kind: "none" });
      },
    });
  const milo = new Proxy(
    {
      stt: () => {
        const d = deferred<{ ok: true; text: string }>();
        stt.push(d);
        return d.p;
      },
      fluxAvailable: async () => false,
      onFlux: () => noop,
      onLookProgress: () => noop,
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
      // (round 17: the conversation state, recorded; what it answers is the test's)
      convo: {
        resolve: (said: string, ...rest: unknown[]) => {
          log.push({ what: "convo", args: [said, ...rest] });
          return (env.convoResolve as { fn: (s: string) => Promise<unknown> }).fn(said);
        },
      },
    } as Record<string, unknown>,
    // (round 16: anything else on window.milo is a deep recorder: google.draft, google.eventParse, flag, ... are logged
    // as "milo" with their path, so what App's real routeNow did with a line is seen)
    { get: (t, k) => (typeof k === "string" && k in t ? t[k] : typeof k === "string" ? deep(`milo.${k}`) : undefined) },
  );
  const ref = <T,>(v: T) => ({ current: v });
  let realRouteRef: ((...a: unknown[]) => unknown) | null = null;
  const routeAnswer: { current: Record<string, unknown> | null } = { current: null };
  const env: Record<string, unknown> = {
    window: { milo, setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: number) => clearTimeout(t), innerWidth: 1280, innerHeight: 800 },
    ears: ref(e),
    useRef,
    useCallback: <T,>(f: T) => f, // (round 16: App's own talk() runs here, the talk key's press)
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
    // (round 18: the worksheet sweep, recorded: it runs only from a line surely the student's)
    runSweep: rec("runSweep", async () => {}),
    // (round 17: routeRef is App's OWN routeRef.current (App.tsx: controlWords, stripFiller, the line's trust read when
    // it is accepted, the turn chain, convo.resolve, then routeNow), loaded from App.tsx and run here with whatever it
    // is handed (so a flag carried with the line goes through as App passes it). Each line handed to it is logged as
    // "route" first.)
    routeRef: ref((...args: unknown[]) => {
      log.push({ what: "route", args: [...args] });
      try {
        (realRouteRef ??= evalApp(ROUTE_REF_FN, env, missing) as (...a: unknown[]) => unknown)(...args);
      } catch (err) {
        log.push({ what: "routeNow_threw", args: [String(err).slice(0, 160)] });
      }
    }),
    // (round 17: the turn chain routeRef queues each line on (App.tsx turnChain), and the conversation state's
    // resolve (window.milo.convo.resolve, main's convoState), recorded as "convo"; a test may hold it or answer it)
    turnChain: ref(Promise.resolve() as Promise<unknown>),
    convoResolve: { fn: async (_said: string) => ({ kind: "none" }) as Record<string, unknown> },
    chooseHow: rec("chooseHow"),
    tools: [],
    // (round 17: App's reduced-motion read on a side road; nothing here prefers it)
    matchMedia: () => ({ matches: false }),
    heardRef: ref(null),
    localQuestion: () => null,
    trustNow: () => void ((env.turnTrusted as { current: boolean }).current = true),
    // what routeNow may do with a line that is not for it (recorded): the name / profile setter, the D2L reader, the
    // flag box, the portal routeNow reads (a made-up test address, never a real one)
    setNameState: rec("setNameState"),
    askClasses: rec("askClasses", async () => {}),
    setFeedback: rec("setFeedback"),
    // (round 16b: grading (App.tsx gradeAnswer -> notebookRef.current.check) and the lock-in timer, recorded; no lock-in on)
    notebookRef: ref({ check: rec("grade") }),
    lockRef: ref({ start: rec("lockStart") }),
    lockOn: false,
    portal: "https://portal.example.test",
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
    armFollow: noop,
    inFollow: () => false,
    followUntil: ref(0),
    answerUntil: ref(0),
    offerRef: ref(null),
    opening: ref({ answers: () => false, route: () => null, clear: noop, pending: () => false }),
    saidDoneAt: ref(0), lessonFree: ref(0), problemQ: ref(null), walkRef: ref({ open: false, at: 0 }), workedAsk: ref(null), feedOfferRef: ref(null),
    messages: [],
    messagesRef: ref([]),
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
    // (B1: the AI router's answer is the test's: the "kit" and "in_app" doors are reached by a router answer)
    getRoute: rec("getRoute", async () => (routeAnswer.current ?? { failed: true })),
    // (B1: Milo's own apps, recorded. kit.open is where a door ends. Nothing is open: kitApp null.)
    kitRef: ref({
      open: rec("kit_open"),
      direct: rec("kit_direct", () => false),
      gotoClass: () => false,
      voice: () => false,
      close: rec("kit_close"),
      hold: noop,
      drop: noop,
      saveToNotes: noop,
      setupClasses: noop,
      describe: () => "",
    }),
    kitApp: null,
    researchQ: null,
    tool: null,
    quiz: null,
    toolHost: ref(null),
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
  const effect = new Function("scope", `with (scope) { return ${transformSync(`(${EFFECT_FN})`, { loader: "ts" }).code.trim().replace(/;$/, "")}; }`)(appScope(env, missing)) as () => unknown;
  effect();
  await flush();
  return { e, pendingRef, awaiting, stt, log, missing, env, routeAnswer, calls: (what) => log.filter((l) => l.what === what).map((l) => l.args) };
};
const setMode = (e: Ears, m: string, opts?: { auto?: boolean }) => (e.setMode as unknown as (m: string, o?: { auto?: boolean }) => Promise<void>).call(e, m, opts);
/** One line into the mic: voice, then quiet until it ends. */
const sayLine = (e: Ears, frames = 14) => {
  feed(e, frames, voice);
  feed(e, 32, quiet);
};

afterEach(() => void vi.useRealTimers());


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

/** App's own runPending (App.tsx), as the card's countdown runs it: with the sure the card kept from its own line. */
const RUN_PENDING = (() => {
  const d = declOf("runPending");
  if (!d) throw new Error("App.tsx: const runPending not found");
  return d.replace(/^const runPending = /, "").replace(/;\s*$/, "");
})();
const cardCountsDown = async (w: World) => {
  const P = w.pendingRef.current;
  expect(P, `a card is up: ${roads(w)}`).not.toBeNull();
  (evalApp(RUN_PENDING, w.env, w.missing) as (t: string, s?: boolean) => void)(P!.text, !!P!.sure);
  await flush();
};

const roads = (w: World) => JSON.stringify(w.log.filter((l) => ["route", "runPending", "setPendingCmd", "confirmPending", "cancelPending", "card_run", "refused", "say", "bubble", "lessonLine", "pauseLesson", "nav", "setTalkSpeed", "getRoute", "ai_route"].includes(l.what)).map((l) => [l.what, ...l.args.filter((a) => typeof a !== "function")]));

// =================================================================================================================
// B1: the host seam, and the doors
// =================================================================================================================
import KitRing from "../src/renderer/kit/KitRing";
import { TOOLS } from "../src/main/toolRegistry";
import { KIT_APPS } from "../src/renderer/kit/types";
/** (part C, C9: the bubble on a mic Milo reopened himself never says "Didn't catch my name") */
const NEW_HINT = "Press the mic to tell me something new.";

(globalThis as unknown as { window: Record<string, unknown> }).window.innerWidth = 1280;
(globalThis as unknown as { window: Record<string, unknown> }).window.innerHeight = 800;

type HostCall = { tool: string; args: unknown; ctx: unknown };
/** App's own `toolHost.current = { study: ... }` object (read from App.tsx), or null on main where there is none. */
const HOST_AT = APP.indexOf("toolHost.current = ");
const HOST_EXPR = HOST_AT < 0 ? null : `{${balancedJs(APP, APP.indexOf("{", HOST_AT))}}`;
/** The study handler the spec gives App: used only where App has no host yet (main), so a door that skips it is seen
 *  as "the handler was never called" and not as a crash. */
const SPEC_HOST = `{ study: (a) => openKit("study", typeof a.request === "string" ? a.request : "") }`;
/** Put a recorder around each handler of App's host, on App's real openKit, and make it the host the doors use. */
const watchHost = (w: World) => {
  const calls: HostCall[] = [];
  const real = evalApp(HOST_EXPR ?? SPEC_HOST, w.env, w.missing) as Record<string, (a: unknown, c: unknown) => void>;
  const watched: Record<string, (a: unknown, c: unknown) => void> = {};
  for (const [tool, fn] of Object.entries(real)) {
    watched[tool] = (args, ctx) => {
      calls.push({ tool, args, ctx });
      return fn(args, ctx);
    };
  }
  w.env.toolHost.current = watched;
  return calls;
};
const kitOpens = (w: World) => w.calls("kit_open");
/** A typed line: surely the student's (routeRef trusts it at once). */
const typedLine = async (w: World, text: string) => {
  w.env.routeRef.current(text, false);
  await flush();
};
/** A fresh world. App's openKit and its door helper are loaded with their imports (runTool is one of them once B1 is
 *  built), so the real shared call runs: a stub would let a room line "pass" for the wrong reason. */
const world = async () => {
  const w = await mount();
  await loadFor(declOf("openKit") ?? "");
  await loadFor(declOf("openKitVia") ?? "");
  return w;
};
/** A fresh world with the host watched: nothing in the room, the mic idle. */
const doorWorld = async () => {
  const w = await world();
  const host = watchHost(w);
  return { w, host };
};
const REQ_KIT = "make me flashcards for chapter 3";
const REQ_APP = "quiz me on chapter 3";


/** Run what the card or the skip list handed on, as App does: the card counting down, and runPending (App's own). */
const settle = async (w: World) => {
  const done = new Set<unknown[]>();
  for (let round = 0; round < 4; round++) {
    if (w.pendingRef.current) await cardCountsDown(w);
    const todo = w.calls("runPending").filter((a) => !done.has(a));
    for (const a of todo) {
      done.add(a);
      (evalApp(RUN_PENDING, w.env, w.missing) as (t: string, s?: boolean) => void)(String(a[0]), a[1] as boolean | undefined);
      await flush();
    }
    if (!w.pendingRef.current && !todo.length) break;
  }
};

// ---- App's KitRing button (the "button" door) ------------------------------------------------------------------------
/** The expression App gives KitRing as `onPick` (`(a) => openKit(a)` on main). */
const ONPICK_EXPR = (() => {
  const ring = APP.indexOf("<KitRing");
  const at = APP.indexOf("onPick={", ring);
  if (ring < 0 || at < 0) throw new Error("App.tsx: <KitRing onPick={...} not found");
  return balancedJs(APP, at + "onPick=".length);
})();
type El = { type?: unknown; props?: { className?: string; title?: string; onClick?: () => void; children?: unknown } };
const elementsOf = (node: unknown, out: El[] = []): El[] => {
  if (Array.isArray(node)) for (const n of node) elementsOf(n, out);
  else if (node && typeof node === "object") {
    out.push(node as El);
    elementsOf((node as El).props?.children, out);
  }
  return out;
};
/** Click a real KitRing button for `app`, wired to App's own onPick. */
const clickRing = (w: World, app: string) => {
  const onPick = evalApp(ONPICK_EXPR, w.env, w.missing) as (a: string) => void;
  const el = (KitRing as unknown as (p: unknown) => unknown)({ center: { x: 640, y: 400 }, onPick, onClose: () => {}, hover: () => {} });
  const hint = KIT_APPS.find((a) => a.id === app)?.hint;
  const btn = elementsOf(el).find((e) => e.props?.className === "kit-ring__btn" && e.props.title === hint);
  expect(btn, `KitRing has a button for ${app}`).toBeTruthy();
  btn!.props!.onClick!();
};

const fresh = () => cloud.audio.mockClear();

describe("T3: the four study doors reach the same handler through the shared call (real App routing)", () => {
  afterEach(() => void vi.useRealTimers());

  it("door 1, KitRing button: onPick('study') fires once and reaches the study handler once, as a click", async () => {
    const { w, host } = await doorWorld();
    clickRing(w, "study");
    await flush();
    expect(host.map((c) => c.tool), `the button reached the study handler (missing names: ${[...w.missing].join(", ")})`).toEqual(["study"]);
    expect(host[0].args).toEqual({ app: "study", request: "" });
    expect(host[0].ctx).toEqual({ via: "button", sure: true, spoken: false });
    expect(kitOpens(w)).toEqual([["study", "", undefined]]);
  });

  it("door 2, fastDecide open_kit: a typed 'open study' reaches the study handler once", async () => {
    const { w, host } = await doorWorld();
    await typedLine(w, "open study");
    expect(host.map((c) => c.tool), `the typed line reached the study handler: ${roads(w)}`).toEqual(["study"]);
    expect(host[0].args).toEqual({ app: "study", request: "" });
    expect(host[0].ctx).toEqual({ via: "typed", sure: true, spoken: false });
    expect(kitOpens(w)).toEqual([["study", "", undefined]]);
  });

  it("door 2, fastDecide open_kit: push-to-talk 'open study' and a line with Milo's name reach it once each, as spoken and sure", async () => {
    for (const how of ["ptt", "named"] as const) {
      const w = await world();
      const host = watchHost(w);
      if (how === "ptt") {
        await setMode(w.e, "once", { auto: true });
        await flush();
        await pttLine(w, "open study");
      } else await namedLine(w, "open study");
      await settle(w);
      expect(host.map((c) => c.tool), `${how}: reached the study handler: ${roads(w)}`).toEqual(["study"]);
      expect(host[0].args, how).toEqual({ app: "study", request: "" });
      expect(host[0].ctx, how).toEqual({ via: "voice", sure: true, spoken: true });
      expect(kitOpens(w), how).toEqual([["study", "", undefined]]);
      vi.useRealTimers();
    }
  });

  it("door 3, router answer kit (study): reaches the study handler once with the router's request (trimmed), as a route", async () => {
    const { w, host } = await doorWorld();
    w.routeAnswer.current = { kind: "kit", app: "study", request: `  ${REQ_KIT}  ` };
    await typedLine(w, "make me a study set for chapter 3");
    expect(host.map((c) => c.tool), `reached the study handler: ${roads(w)}`).toEqual(["study"]);
    expect(host[0].args).toEqual({ app: "study", request: REQ_KIT });
    expect(host[0].ctx).toEqual({ via: "route", sure: true, spoken: false });
    expect(kitOpens(w)).toEqual([["study", REQ_KIT, undefined]]);
  });

  it("door 3, router answer kit with no request or no app: the study kit opens with the student's own line", async () => {
    for (const rt of [{ kind: "kit", app: "study" }, { kind: "kit" }, { kind: "kit", app: "not_an_app", request: "   " }]) {
      const { w, host } = await doorWorld();
      w.routeAnswer.current = rt;
      await typedLine(w, "make me a study set for chapter 3");
      expect(host.map((c) => c.tool), JSON.stringify(rt)).toEqual(["study"]);
      expect(host[0].args, JSON.stringify(rt)).toEqual({ app: "study", request: "make me a study set for chapter 3" });
      expect(kitOpens(w), JSON.stringify(rt)).toEqual([["study", "make me a study set for chapter 3", undefined]]);
      vi.useRealTimers();
    }
  });

  it("door 4, router answer in_app (study), kit closed: reaches the study handler once with the request, as a route", async () => {
    const { w, host } = await doorWorld();
    w.routeAnswer.current = { kind: "in_app", app: "study", request: REQ_APP };
    await typedLine(w, "give me practice problems on derivatives");
    expect(host.map((c) => c.tool), `reached the study handler: ${roads(w)}`).toEqual(["study"]);
    expect(host[0].args).toEqual({ app: "study", request: REQ_APP });
    expect(host[0].ctx).toEqual({ via: "route", sure: true, spoken: false });
    expect(kitOpens(w)).toEqual([["study", REQ_APP, undefined]]);
  });

  it("door 4, router answer in_app (study) with no request: the student's own line is the request", async () => {
    const { w, host } = await doorWorld();
    w.routeAnswer.current = { kind: "in_app", app: "study" };
    await typedLine(w, "give me practice problems on derivatives");
    expect(host.map((c) => c.args)).toEqual([{ app: "study", request: "give me practice problems on derivatives" }]);
    expect(kitOpens(w)).toEqual([["study", "give me practice problems on derivatives", undefined]]);
  });

  it("the in-place check stays first: with Study already open and it taking the request, neither the handler nor kit.open runs", async () => {
    for (const kind of ["kit", "in_app"]) {
      const { w, host } = await doorWorld();
      w.env.kitApp = "study";
      w.env.kitRef.current.direct = (req: string) => (w.log.push({ what: "kit_direct", args: [req] }), true);
      w.routeAnswer.current = { kind, app: "study", request: "next card" };
      await typedLine(w, "give me practice problems on derivatives");
      expect(w.calls("kit_direct"), `${kind}: asked the open app once`).toEqual([["next card"]]);
      expect(host, `${kind}: no handler call`).toEqual([]);
      expect(kitOpens(w), `${kind}: kit.open not called`).toEqual([]);
      vi.useRealTimers();
    }
  });

  it("with Study open but the app not taking the request, the door goes on through the handler exactly once", async () => {
    for (const rt of [{ kind: "kit", app: "study", request: "next card" }, { kind: "in_app", request: "next card" }]) {
      const { w, host } = await doorWorld();
      w.env.kitApp = "study";
      w.env.kitRef.current.direct = (req: string) => (w.log.push({ what: "kit_direct", args: [req] }), false);
      w.routeAnswer.current = rt;
      await typedLine(w, "give me practice problems on derivatives");
      expect(w.calls("kit_direct"), rt.kind).toEqual([["next card"]]);
      expect(host.map((c) => c.args), rt.kind).toEqual([{ app: "study", request: "next card" }]);
      expect(kitOpens(w), rt.kind).toEqual([["study", "next card", undefined]]);
      vi.useRealTimers();
    }
  });

  it("the other kit apps never touch the study handler: they still reach kit.open directly (button, fastDecide, kit, in_app)", async () => {
    for (const app of ["sketch", "notes", "sheet", "planner", "pocket"]) {
      // button
      {
        const { w, host } = await doorWorld();
        clickRing(w, app);
        await flush();
        expect(host, `button ${app}: no study handler`).toEqual([]);
        expect(kitOpens(w), `button ${app}`).toEqual([[app, "", undefined]]);
        vi.useRealTimers();
      }
      // router answers
      for (const kind of ["kit", "in_app"]) {
        const { w, host } = await doorWorld();
        w.routeAnswer.current = { kind, app, request: "do the thing" };
        await typedLine(w, "give me practice problems on derivatives");
        expect(host, `${kind} ${app}: no study handler`).toEqual([]);
        expect(kitOpens(w), `${kind} ${app}`).toEqual([[app, "do the thing", undefined]]);
        vi.useRealTimers();
      }
    }
    for (const line of ["open sketch", "open notes", "open sheet", "open planner", "open pocket"]) {
      const { w, host } = await doorWorld();
      await typedLine(w, line);
      expect(host, `${line}: no study handler`).toEqual([]);
      expect(kitOpens(w).map((a) => a[0]), line).toEqual([line.split(" ")[1]]);
      vi.useRealTimers();
    }
  });

  it("in_app with no app named and another app open stays in that app; with nothing open it opens nothing", async () => {
    {
      const { w, host } = await doorWorld();
      w.env.kitApp = "sketch";
      w.routeAnswer.current = { kind: "in_app", request: "draw a circle" };
      await typedLine(w, "give me practice problems on derivatives");
      expect(host).toEqual([]);
      expect(kitOpens(w)).toEqual([["sketch", "draw a circle", undefined]]);
      vi.useRealTimers();
    }
    {
      const { w, host } = await doorWorld();
      w.routeAnswer.current = { kind: "in_app" };
      await typedLine(w, "give me practice problems on derivatives");
      expect(host).toEqual([]);
      expect(kitOpens(w)).toEqual([]);
    }
  });
});

// ---- Drift guards (small, labeled): the wiring in App.tsx ------------------------------------------------------------
describe("T4 (drift guard, source text): every study door goes through the shared call, and teachFirst is the one direct call", () => {
  /** The code of a door: from its anchor to the next `case` at the same depth, or the next 400 characters. */
  const region = (at: string) => {
    const i = APP.indexOf(at);
    expect(i, `App.tsx contains the door anchor \`${at}\``).toBeGreaterThanOrEqual(0);
    const next = APP.indexOf("\n      case ", i + at.length);
    return APP.slice(i, next > 0 && next - i < 900 ? next : i + 400);
  };
  const study = TOOLS.find((t) => t.id === "study")!;

  it("each door in the registry's study.doors reaches the shared call in its own code, and none still calls openKit( directly", () => {
    expect(study.doors.length, "study keeps 4 doors").toBe(4);
    expect(study.doors.map((d) => d.via)).toEqual(["button", "fastDecide", "route", "route"]);
    for (const d of study.doors) {
      const code = region(d.at);
      expect(/runTool\("study"|openKitVia\(/.test(code), `door ${d.via} \`${d.at}\` calls runTool("study" or openKitVia(. Region:\n${code}`).toBe(true);
      expect(/(?<![\w.])openKit\(/.test(code), `door ${d.via} \`${d.at}\` still calls openKit( directly (one call per door, through the shared call). Region:\n${code}`).toBe(false);
    }
  });

  it("the only direct openKit(\"study\" call left in App.tsx, outside the host object, is teachFirst's declared handoff", () => {
    const hostBlock = HOST_EXPR ?? "";
    const outside = hostBlock ? APP.replace(hostBlock, "") : APP;
    const hits = [...outside.matchAll(/(?<![\w.])openKit\(\s*"study"/g)].map((m) => m.index!);
    expect(hits.length, `direct openKit("study" calls outside the host: ${hits.length}`).toBe(1);
    const tf = APP.indexOf("const teachFirst = async");
    expect(tf, "teachFirst exists").toBeGreaterThan(0);
    const end = APP.indexOf("\n  };", tf);
    const mine = outside.indexOf("const teachFirst = async");
    expect(hits[0] > mine && hits[0] < mine + (end - tf), "the one direct call is inside teachFirst").toBe(true);
  });

  it("App builds the host like routeRef: toolHost.current = { study: ... } and the handler only opens the kit", () => {
    expect(HOST_EXPR, "App.tsx has `toolHost.current = {`").not.toBeNull();
    expect(HOST_EXPR!.replace(/\s+/g, " ")).toMatch(/^\{ study: \(a\) => openKit\("study", typeof a\.request === "string" \? a\.request : ""\),? \}$/);
  });
});

// ---- T5: the room line (P6) ---------------------------------------------------------------------------------------
const MILO_SIDE: { door: string; line: string; answer: Record<string, unknown> | null }[] = [
  { door: "fastDecide", line: "open study", answer: null },
  { door: "kit", line: "make me a study set for chapter 3", answer: { kind: "kit", app: "study", request: "make me a study set for chapter 3" } },
  { door: "in_app", line: "give me practice problems on derivatives", answer: { kind: "in_app", app: "study", request: "give me practice problems on derivatives" } },
];

describe("T5 (P6, ruled Dec 21; reopened-mic fix): a no-name line on the reopened mic starts nothing; hands-free holds it; a line with the name, and a sure line, reach the handler once", () => {
  afterEach(() => void vi.useRealTimers());

  it("hands-free (always): a no-name room line is held on the Mac: nothing is heard, sent, routed or opened", async () => {
    for (const m of MILO_SIDE) {
      fresh();
      const w = await world();
      w.routeAnswer.current = m.answer;
      const host = watchHost(w);
      await setMode(w.e, "always");
      await flush();
      sayLine(w.e); // (the on-Mac name check says "no": wakeCheck answers no)
      await flush();
      await settle(w);
      expect(host, `${m.door}: no study handler`).toEqual([]);
      expect(w.stt.length, `${m.door}: no line sent to the speech service`).toBe(0);
      expect(cloud.audio.mock.calls.length, `${m.door}: no audio left the Mac`).toBe(0);
      expect(w.calls("ai_route").length + w.calls("getRoute").length, `${m.door}: nothing reached the router`).toBe(0);
      expect(kitOpens(w), `${m.door}: the kit did not open`).toEqual([]);
      vi.useRealTimers();
    }
  });

  // (reopened-mic fix, ruled Dec 21: D1 yes: this was a CHARACTERIZATION of main, "a no-name line on the reopened mic opens the
  // kit". That is the finding the fix closes, so it is flipped on purpose (a deliberate behavior change, not a test repair).)
  // The lines are the ones main ran on the mic Milo reopened himself (mode "once", auto): not trusted, no name. Now each one
  // starts nothing: no kit, no handler, no IPC (no convo.resolve, no Home base echo, no router), no card, no route; the
  // student sees NEW_HINT and the log gets only the label with the length.
  it("a no-name line on the reopened mic starts nothing: no kit, no IPC, no route, no card; it shows NEW_HINT and logs only its length", async () => {
    for (const m of MILO_SIDE) {
      fresh();
      const w = await world();
      w.routeAnswer.current = m.answer;
      const host = watchHost(w);
      await setMode(w.e, "once", { auto: true });
      await flush();
      await roomLine(w, m.line);
      await settle(w);
      expect(host, `${m.door}: no study handler: ${roads(w)}`).toEqual([]);
      expect(kitOpens(w), `${m.door}: the kit does not open: ${roads(w)}`).toEqual([]);
      const ipc = w.log.filter((l) => ["milo", "convo", "getRoute", "ai_route"].includes(l.what)).map((l) => [l.what, ...l.args]);
      expect(ipc, `${m.door}: nothing leaves the renderer (no convo.resolve, no home.echo, no getRoute)`).toEqual([]);
      expect(w.calls("route"), `${m.door}: no route`).toEqual([]);
      expect(w.calls("runPending"), `${m.door}: no runPending`).toEqual([]);
      expect(w.calls("setPendingCmd"), `${m.door}: no card`).toEqual([]);
      expect(w.calls("bubble").some((a) => a[0] === NEW_HINT), `${m.door}: the hint bubble shows`).toBe(true);
      expect(w.calls("bb").find((a) => a[0] === "reopened_needs_name")?.[1], `${m.door}: only the length is logged`).toEqual({ chars: m.line.length });
      expect(cloud.audio.mock.calls.length, `${m.door}: no live audio is sent`).toBe(0);
      vi.useRealTimers();
    }
  });

  // (reopened-mic fix: the line now says the name. A no-name line never reaches the handler any more, so this keeps the
  // test's point, that the shared call carries the line's own sure=false and the gates upstream decide, with the name said.)
  it("a line said with the name on the reopened mic carries its own sure=false into the shared call, and the kit still opens once (the gates upstream decide, not runTool)", async () => {
    for (const m of MILO_SIDE) {
      const w = await world();
      w.routeAnswer.current = m.answer;
      const host = watchHost(w);
      await setMode(w.e, "once", { auto: true });
      await flush();
      await roomLine(w, `Milo, ${m.line}`); // (reopened-mic fix: the line now says the name)
      await settle(w);
      expect(host.map((c) => c.tool), `${m.door}: reached the study handler once: ${roads(w)}`).toEqual(["study"]);
      expect(host[0].ctx, `${m.door}: ctx`).toEqual({ via: m.door === "fastDecide" ? "voice" : "route", sure: false, spoken: true });
      expect(kitOpens(w).length, `${m.door}: the kit opened once`).toBe(1);
      vi.useRealTimers();
    }
  });

  it("the same three lines typed, pushed-to-talk or said with the name reach the study handler exactly once each", async () => {
    for (const m of MILO_SIDE) {
      for (const how of ["typed", "ptt", "named"] as const) {
        const w = await world();
        w.routeAnswer.current = m.answer;
        const host = watchHost(w);
        if (how === "typed") await typedLine(w, m.line);
        else if (how === "ptt") {
          await setMode(w.e, "once", { auto: true });
          await flush();
          await pttLine(w, m.line);
        } else await namedLine(w, m.line);
        await settle(w);
        expect(host.map((c) => c.tool), `${m.door} / ${how}: reached the study handler once: ${roads(w)}`).toEqual(["study"]);
        const via = m.door === "fastDecide" ? (how === "typed" ? "typed" : "voice") : "route";
        expect(host[0].ctx, `${m.door} / ${how}: ctx`).toEqual({ via, sure: true, spoken: how !== "typed" });
        expect(kitOpens(w).length, `${m.door} / ${how}: the kit opened once`).toBe(1);
        vi.useRealTimers();
      }
    }
  });

});

// =================================================================================================================
// S5 (Today's 10), fixes after review round 1, point 1: App passes fastDecide's request on. The three lines reach the
// study handler and kit.open with "today's 10", which KitHost's today road knows (TODAY_ASK, tests/todayText.test.ts).
// =================================================================================================================
describe("S5: 'start my study', 'today's 10', 'what should I study today' through App's own routing", () => {
  afterEach(() => void vi.useRealTimers());
  // (after review round 2, point 1: no instant rule; the router carries it. KitHost's side is in studyTodayRound2.)
  const LINES = ["start my study", "today's 10", "what should I study today", "todays ten", "start my studying for today"];
  const ASKS = { kind: "kit", app: "study", request: "today's 10" };

  it("a room line does what it does on main: the Got it card, then the router, and nothing opens", async () => {
    for (const line of LINES) {
      const { w, host } = await doorWorld();
      w.routeAnswer.current = { kind: "chat", text: "ok" };
      await setMode(w.e, "once", { auto: true });
      await flush();
      await roomLine(w, line);
      await settle(w);
      // (the trace of main's App.tsx and decide.ts for these lines)
      expect(JSON.parse(roads(w)), line).toEqual([["setPendingCmd", line, false, false], ["bubble", null], ["route", line], ["getRoute", line], ["bubble", null]]);
      expect(host, line).toEqual([]);
      expect(kitOpens(w), line).toEqual([]);
      expect(w.calls("kit_direct"), line).toEqual([]);
      vi.useRealTimers();
    }
  });

  it("a room line the router calls today's plan ends at most in KitHost's open, never sure", async () => {
    const { w, host } = await doorWorld();
    w.routeAnswer.current = ASKS;
    await setMode(w.e, "once", { auto: true });
    await flush();
    await roomLine(w, "start my study");
    await settle(w);
    for (const c of host) expect(c.ctx).toMatchObject({ sure: false });
    for (const o of kitOpens(w)) expect(o.slice(0, 2)).toEqual(["study", "today's 10"]);
  });

  it("typed, push-to-talk and with Milo's name: the router is asked, and its answer reaches KitHost as today's 10", async () => {
    for (const how of ["typed", "ptt", "named"] as const) {
      for (const line of LINES) {
        const w = await world();
        const host = watchHost(w);
        w.routeAnswer.current = ASKS;
        if (how === "typed") await typedLine(w, line);
        else if (how === "ptt") {
          await setMode(w.e, "once", { auto: true });
          await flush();
          await pttLine(w, line);
        } else await namedLine(w, line);
        await settle(w);
        expect(w.calls("getRoute").length, `${how} ${line}: ${roads(w)}`).toBe(1);
        expect(kitOpens(w).map((o) => o.slice(0, 2)), `${how} ${line}: ${roads(w)}`).toEqual([["study", "today's 10"]]);
        expect(host[0].ctx, `${how} ${line}`).toMatchObject({ sure: true });
        vi.useRealTimers();
      }
    }
  });

  it("the other open_kit lines carry no request, as before", async () => {
    for (const [line, app] of [["open study", "study"], ["open notes", "notes"], ["open the planner", "planner"]]) {
      const { w } = await doorWorld();
      await typedLine(w, line);
      expect(kitOpens(w), `${line}: ${roads(w)}`).toEqual([[app, "", undefined]]);
      vi.useRealTimers();
    }
  });
});
