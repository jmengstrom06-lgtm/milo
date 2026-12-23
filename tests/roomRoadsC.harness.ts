// Shared harness for the roomRoadsC*.test.ts files (part C, "the roads around the gate"): App.tsx's own microphone
// effect, routeRef, routeNow and runPending on a real Ears. Copied from tests/reopenedMicNeedsName.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

// ---- the room the Ears live in (as lessonPlace11) -----------------------------------------------------------------
export const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
export const store = new Map<string, string>();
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
import { MISS_HINT } from "../src/renderer/listenFlow";
import { OpeningAsk, OPENING_SURE_DO } from "../src/main/lessonParts";
import { NO_OFFER } from "../src/main/lessonDecider";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const APP = readFileSync(resolve(ROOT, "src/renderer/App.tsx"), "utf8");

// ---- source helpers (as lessonPlace11) -----------------------------------------------------------------------------
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The text between the bracket at `open` and its match. Skips strings, template text, comments and regex literals. */
export function balancedJs(s: string, open: number): string {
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
export function splitAt(s: string, sep: string): string[] {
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
export const callsOf = (body: string, name: string) => {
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
export function exprEnd(s: string, from: number): number {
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
export const declOf = (name: string): string | null => {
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
export const fnDecl = (name: string): string | null => {
  const f = APP.indexOf(`function ${name}(`);
  if (f < 0) return null;
  const p = f + `function ${name}`.length;
  const params = balancedJs(APP, p);
  const open = APP.indexOf("{", p + params.length + 2);
  return APP.slice(f, open) + "{" + balancedJs(APP, open) + "}";
};

// ---- App's imports: the real pure helpers its code calls ------------------------------------------------------------
export const IMPORTS = new Map<string, { from: string; orig: string; dflt: boolean }>();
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
export const SKIP_MODULE = /(?:^|\/)(?:sfx|tts|voice|Milo|audio)(?:\.tsx?)?$/;
export const MODS = new Map<string, Record<string, unknown>>();
export const loadFor = async (code: string) => {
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
export const imported = (name: string): unknown => {
  const imp = IMPORTS.get(name);
  if (!imp) return undefined;
  const mod = MODS.get(imp.from);
  return mod ? mod[imp.orig] : undefined;
};

export const JS = new Map<string, string>();
export const tsToJs = (code: string) => {
  let js = JS.get(code);
  if (js === undefined) JS.set(code, (js = transformSync(code, { loader: "ts" }).code));
  return js;
};
// ---- run App code: env first, then App's imports, then App's own `const` helpers, then a recording stub -------------
export const useRef = (v: unknown) => ({ current: v });
export const fallback = (name: string, missing: Set<string>) => {
  missing.add(name);
  const f = function () {
    return undefined;
  } as unknown as Record<string, unknown>;
  f.current = undefined;
  return f;
};
/** (round 17: one App per world: App's own consts (a useRef App adds, routeNow, ...) are made once for an env and
 *  shared by every piece of App code run on it (the microphone effect, routeRef, onFeedback), as in the app) */
export const CACHES = new WeakMap<object, Map<string, unknown>>();
export const appScope = (env: Record<string, unknown>, missing = new Set<string>()) => {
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
export const evalApp = (expr: string, env: Record<string, unknown>, missing?: Set<string>): unknown => {
  const js = tsToJs(`(${expr})`).trim().replace(/;$/, "");
  return new Function("scope", `with (scope) { return ${js}; }`)(appScope(env, missing));
};

// ---- App's microphone effect -----------------------------------------------------------------------------------------
export const EFFECT_AT = APP.indexOf("// Wire up the microphone once.");
export const EFFECT_FN = (() => {
  const u = APP.indexOf("useEffect(", EFFECT_AT);
  const arrow = APP.indexOf("=>", u);
  const open = APP.indexOf("{", arrow);
  return `() => {${balancedJs(APP, open)}}`;
})();
export const handleBody = (() => {
  const a = EFFECT_FN.indexOf("const handle = async (");
  const b = EFFECT_FN.indexOf("heardRef.current =", a);
  return EFFECT_FN.slice(a, b);
})();

/** App's routeNow and the App helpers it calls (one level): their imports are loaded too, so routeNow runs on the
 *  real pure helpers (quickPlan, parseForecast, ...), never a stub that returns nothing. */
export const ROUTE_CODE = (() => {
  const top = declOf("routeNow") ?? "";
  const ids = new Set([...top.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  const more = [...ids].filter((id) => !IMPORTS.has(id)).map((id) => declOf(id) ?? fnDecl(id) ?? "");
  return [top, ...more].join("\n");
})();

/** App's own routeRef.current = (raw, spoken, ...) => {...} (the arrow, from App.tsx), and resolveAndRoute. */
export const ROUTE_REF_FN = (() => {
  const at = APP.indexOf("routeRef.current = (raw");
  if (at < 0) throw new Error("App.tsx: routeRef.current = (raw ... not found");
  const p = APP.indexOf("(", at);
  const params = balancedJs(APP, p);
  const arrow = APP.indexOf("=>", p + params.length + 1);
  const open = APP.indexOf("{", arrow);
  return `(${params}) => {${balancedJs(APP, open)}}`;
})();
export const FRAME = 1024;
export const MS = (FRAME * 1000) / 16000; // 64 ms a frame
export const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
export const voice = tone(0.2);
export const quiet = () => new Float32Array(FRAME);
/** Frames into the Ears, the clock moving 64 ms with each (so a line's start and its end are different times). */
export const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
    vi.advanceTimersByTime(MS);
  }
};
export const flush = async () => {
  for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(0);
};
export type Deferred<T> = { p: Promise<T>; res: (v: T) => void };
export const deferred = <T,>(): Deferred<T> => {
  let res!: (v: T) => void;
  const p = new Promise<T>((r) => (res = r));
  return { p, res };
};
/** His plan while he waits (round 15): one part, or parts a and b (he is on part a). */
export const SINGLE_PLAN = { problem: "12", parts: [{ label: "", steps: [] }] };
export const MULTI_PLAN = { problem: "12", parts: [{ label: "a", steps: [] }, { label: "b", steps: [] }] };
/** His last line (lastSaid): what a repeat says again. */
export const LAST_SAID = "Your turn. What is the depreciation expense for one year?";
export type Card = { text: string; sure?: boolean; needsOk?: boolean; started: number; unfinished?: boolean };
export type World = {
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
/** App's own answerOpenRef.current = (r, t) => {...} (the arrow, from App.tsx), or null where App has none (the base). */
export const ANSWER_OPEN_FN = (() => {
  const at = APP.indexOf("answerOpenRef.current = (");
  if (at < 0) return null;
  const p = APP.indexOf("(", at);
  const params = balancedJs(APP, p);
  const arrow = APP.indexOf("=>", p + params.length + 1);
  const open = APP.indexOf("{", arrow);
  return `(${params}) => {${balancedJs(APP, open)}}`;
})();
/** The handlers a no-name line can reach (SPEC2 section 3.2): each is recorded, then App's real one runs. */
export const HANDLERS = ["problemSetAnswer", "stopEverything", "homeworkRoute", "offerAnswer", "taskAnswer", "googleVoice", "feedAnswer", "routeAgain"];
/** Mount App's microphone effect on a real Ears. `waiting`: a lesson is up and he waits on the answer to `key`. */
export const mount = async (o: { waiting?: boolean; key?: string; problem?: string; noPlan?: boolean; multi?: boolean } = {}): Promise<World> => {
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
      // (B5: the Gmail send and the calendar add, recorded: nothing here is ever sent)
      google: {
        send: rec("google_send", async () => ({ ok: true, text: "Sent it." })),
        eventAdd: rec("google_event_add", async () => ({ ok: true, text: "Added it." })),
      },
      saveClip: noop,
      stopTask: rec("stopTask"),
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
  let realAnswerOpen: ((r: unknown, t: unknown) => unknown) | null = null;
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
    // (trustNow is App's own: it must also reset lessonFree)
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
    sfx: { chime: noop, lock: noop, success: noop },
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
    opening: ref(new OpeningAsk()),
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
    partCtl: ref(o.waiting ? { multi: !!o.multi, waiting: () => false, waitingPart: () => null, talking: () => false, nav: rec("nav"), cancel: rec("partCancel"), pause: rec("pauseLesson") } : null),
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
    // (part B: the changing things, recorded. Each is a real App function that costs or changes something.)
    pendingTask: ref(null),
    taskAskAt: ref(0),
    runTask: rec("runTask", async () => false),
    doItForMe: rec("doItForMe", async () => {}),
    teachFirst: rec("teachFirst", async () => {}),
    startHomework: rec("startHomework", async () => {}),
    setOffer: rec("setOffer"),
    endAnswer: rec("endAnswer"),
    showProof: rec("showProof"),
    pendingGoogle: ref(null),
    paperRef: ref(null),
    paperAccept: rec("paperAccept", async () => {}),
    // ---- part A: what the open-question gate reads (all refs), and the handlers it can reach (recorders) ----
    saidDoneAt: ref(0),
    lessonFree: ref(0),
    problemQ: ref(null),
    walkRef: ref(NO_OFFER),
    workedAsk: ref(null),
    feedOfferRef: ref(null),
    pendingAddr: ref(null),
    // (round 2: the free-text asks, and when his last line STARTED: R2-2, R2-4)
    paperTopic: ref(null),
    lectureClassAsk: ref(null),
    saidStartAt: ref(0),
    chipsRef: ref(null),
    lookRef: ref(rec("look", async () => {})),
    setMode: rec("setMode"),
    reexplain: rec("reexplain", async () => {}),
    startProblems: rec("startProblems", async () => {}),
    problemsGo: rec("problemsGo"),
    startDraft: rec("startDraft"),
    lessonLineIn: rec("lessonLine", async () => {}),
    answerOpenRef: ref((r: unknown, t: unknown) => {
      log.push({ what: "answerOpen", args: [r, t] });
      if (!ANSWER_OPEN_FN) return;
      (realAnswerOpen ??= evalApp(ANSWER_OPEN_FN, env, missing) as (r: unknown, t: unknown) => unknown)(r, t);
    }),
  };
  // (the handlers: each logs its call, then runs App's real function where App has one. Where App has none yet (the base),
  // nothing calls the name, so the log is simply empty.)
  const realOf = (name: string): ((...a: unknown[]) => unknown) | null => {
    const d = declOf(name) ?? fnDecl(name);
    if (!d) return null;
    return new Function("scope", `with (scope) { ${tsToJs(d)}\nreturn ${name}; }`)(appScope(env, missing)) as (...a: unknown[]) => unknown;
  };
  for (const name of HANDLERS) {
    let real: ((...a: unknown[]) => unknown) | null | undefined;
    env[name] = (...args: unknown[]) => {
      log.push({ what: name, args });
      real = real === undefined ? realOf(name) : real;
      return real ? real(...args) : undefined;
    };
  }
  const effect = new Function("scope", `with (scope) { return ${transformSync(`(${EFFECT_FN})`, { loader: "ts" }).code.trim().replace(/;$/, "")}; }`)(appScope(env, missing)) as () => unknown;
  effect();
  await flush();
  return { e, pendingRef, awaiting, stt, log, missing, env, routeAnswer, calls: (what) => log.filter((l) => l.what === what).map((l) => l.args) };
};
export const setMode = (e: Ears, m: string, opts?: { auto?: boolean }) => (e.setMode as unknown as (m: string, o?: { auto?: boolean }) => Promise<void>).call(e, m, opts);
/** One line into the mic: voice, then quiet until it ends. */
export const sayLine = (e: Ears, frames = 14) => {
  feed(e, frames, voice);
  feed(e, 32, quiet);
};

afterEach(() => void vi.useRealTimers());


export const hear = async (w: World, i: number, text: string) => {
  expect(w.stt.length, `line ${i + 1} reached STT (missing names: ${[...w.missing].join(", ")})`).toBeGreaterThan(i);
  w.stt[i].res({ ok: true, text });
  await flush();
};
/** He waits on the answer to `key`; `card` is up (the student's own when sure). The mic is the one he reopened. */
export const waitingMount = async (key: string, card?: { text: string; sure: boolean }, multi = false) => {
  const w = await mount({ waiting: true, key, problem: PROBLEM, multi });
  if (card) w.pendingRef.current = { ...card, needsOk: false, started: Date.now() };
  await setMode(w.e, "once", { auto: true });
  await flush();
  return w;
};
/** The room, on the mic Milo reopened himself after "Your turn": not push-to-talk, no name heard. Not trusted. */
export const roomLine = async (w: World, text: string, i = 0) => {
  sayLine(w.e);
  await flush();
  await hear(w, i, text);
};
/** The student's own press (push-to-talk). Trusted. */
export const pttLine = async (w: World, text: string, i = 0) => {
  w.e.claim();
  sayLine(w.e);
  await flush();
  await hear(w, i, text);
};
/** "Milo" heard on this Mac: hands-free, and the on-Mac name check of this line says "woke". Trusted. */
export const namedLine = async (w: World, text: string, i = 0) => {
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
export const RUN_PENDING = (() => {
  const d = declOf("runPending");
  if (!d) throw new Error("App.tsx: const runPending not found");
  return d.replace(/^const runPending = /, "").replace(/;\s*$/, "");
})();
export const cardCountsDown = async (w: World) => {
  const P = w.pendingRef.current;
  expect(P, `a card is up: ${roads(w)}`).not.toBeNull();
  (evalApp(RUN_PENDING, w.env, w.missing) as (t: string, s?: boolean) => void)(P!.text, !!P!.sure);
  await flush();
};

export const roads = (w: World) => JSON.stringify(w.log.filter((l) => ["route", "runPending", "setPendingCmd", "confirmPending", "cancelPending", "card_run", "refused", "say", "bubble", "lessonLine", "pauseLesson", "nav", "setTalkSpeed", "getRoute", "ai_route"].includes(l.what)).map((l) => [l.what, ...l.args.filter((a) => typeof a !== "function")]));

/** Run what the card or the skip list handed on, as App does: the card counting down, and runPending (App's own). */
export const settle = async (w: World) => {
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


// =================================================================================================================
// What the tests share
// =================================================================================================================
export const fresh = () => cloud.audio.mockClear();
// (part B final, 7c38ce4: on a mic Milo reopened himself "Milo" does not make a line sure, so every how-line says press or tap only)
export const TASK_YES_HOW = "To go ahead, press the mic and say yes.";
export const DO_NEEDS_PRESS = "To have me do it, tap Do it for me, or press the mic and say do it for me.";
export const GOOGLE_YES_HOW = "To do that, press the mic and say yes.";
export const TASK = "On the screen, put dinner at 7 pm on my calendar";
export const RQ = "who won the 1920 election";
export const ITEM = { title: "Essay 2", course: "ENGL 10803", due: "Friday" };
export const MIN = 60_000;

export const said = (w: World) => w.calls("say").map((a) => String(a[0]));
export const bubbles = (w: World) => w.calls("bubble").map((a) => a[0]).filter((b) => typeof b === "string") as string[];
export const ran = (w: World) => w.calls("runTask");
export const bbNames = (w: World) => w.calls("bb").map((a) => a[0]);
/** The mic Milo reopens himself (mode "once", auto): not a press, no name heard. */
export const reopenMic = async (w: World) => {
  await setMode(w.e, "once", { auto: true });
  await flush();
};
/** A fresh world on the reopened mic. `setup` runs before the mic opens (so a clock-aged state is set first). */
export const openWorld = async (setup?: (w: World) => void) => {
  fresh();
  const w = await mount();
  setup?.(w);
  await reopenMic(w);
  return w;
};
/** A hands task asked a question `ageMs` ago and waits (pendingTask, and the stamp B1 adds: taskAskAt). */
export const askTask = (w: World, ageMs = 0) => {
  w.env.pendingTask.current = TASK;
  w.env.taskAskAt.current = Date.now() - ageMs;
};
/** A line in hands-free's follow window: no press, no name, but he is listening (a quick road, as inFollow() says). */
export const followLine = async (w: World, text: string) => {
  w.env.inFollow = () => true;
  w.env.followUntil.current = Date.now() + 12_000;
  (w.env.heardRef.current as (t: string, ptt: boolean) => void)(text, false);
  await flush();
};
/** Run the line on to its end: the card counting down, runPending, the turn chain. */
export const finish = async (w: World) => {
  await settle(w);
  await flush();
};
export const convoCalls = (w: World) => w.calls("convo");

// =================================================================================================================
// B1: the host seam, and the doors
// =================================================================================================================

(globalThis as unknown as { window: Record<string, unknown> }).window.innerWidth = 1280;
(globalThis as unknown as { window: Record<string, unknown> }).window.innerHeight = 800;

export type HostCall = { tool: string; args: unknown; ctx: unknown };
/** App's own `toolHost.current = { study: ... }` object (read from App.tsx), or null on main where there is none. */
export const HOST_AT = APP.indexOf("toolHost.current = ");
export const HOST_EXPR = HOST_AT < 0 ? null : `{${balancedJs(APP, APP.indexOf("{", HOST_AT))}}`;
/** The study handler the spec gives App: used only where App has no host yet (main), so a door that skips it is seen
 *  as "the handler was never called" and not as a crash. */
export const SPEC_HOST = `{ study: (a) => openKit("study", typeof a.request === "string" ? a.request : "") }`;
/** Put a recorder around each handler of App's host, on App's real openKit, and make it the host the doors use. */
export const watchHost = (w: World) => {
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
export const kitOpens = (w: World) => w.calls("kit_open");
/** A typed line: surely the student's (routeRef trusts it at once). */
export const typedLine = async (w: World, text: string) => {
  w.env.routeRef.current(text, false);
  await flush();
};
/** A fresh world. App's openKit and its door helper are loaded with their imports (runTool is one of them once B1 is
 *  built), so the real shared call runs: a stub would let a room line "pass" for the wrong reason. */
export const world = async () => {
  const w = await mount();
  await loadFor(declOf("openKit") ?? "");
  await loadFor(declOf("openKitVia") ?? "");
  return w;
};
/** A fresh world with the host watched: nothing in the room, the mic idle. */
export const doorWorld = async () => {
  const w = await world();
  const host = watchHost(w);
  return { w, host };
};
// =================================================================================================================
// What the tests share
// =================================================================================================================
export const PROBLEM = "Equipment costs 50,000 with a 5,000 salvage value and a 10 year life. Straight-line depreciation.";
export const K_NUM = "Your turn. What is the depreciation expense for one year? 4,500";
/** The three study lines of runToolDoors T5: a door each (fastDecide, the router's kit answer, the router's in_app answer). */
export const MILO_SIDE: { door: string; line: string; answer: Record<string, unknown> | null }[] = [
  { door: "fastDecide", line: "open study", answer: null },
  { door: "kit", line: "make me a study set for chapter 3", answer: { kind: "kit", app: "study", request: "make me a study set for chapter 3" } },
  { door: "in_app", line: "give me practice problems on derivatives", answer: { kind: "in_app", app: "study", request: "give me practice problems on derivatives" } },
];
export const IPC = ["milo", "convo", "getRoute", "ai_route"];
/** The same, minus the stop calls a stop makes on the Mac's own helpers (studyStop, paperStop). */
export const leftTheMac = (w: World) => ipcOf(w).filter((a) => !(a[0] === "milo" && /^milo\.(studyStop|paperStop)$/.test(String(a[1]))));
/** Everything that left the renderer as a call: the conversation state, Home base's echo, the router, ... */
export const ipcOf = (w: World) => w.log.filter((l) => IPC.includes(l.what)).map((l) => [l.what, ...l.args]);
/** The line went on by itself on any road a line takes toward a command: the router, the card, the card's skip list. */
export const startedLine = (w: World, text: string) => ["route", "runPending", "setPendingCmd"].some((k) => w.calls(k).some((a) => a[0] === text));
export const anyRoad = (w: World) => ["route", "runPending", "setPendingCmd", "confirmPending", "card_run", "runSweep", "research"].filter((k) => w.calls(k).length > 0);
export const missShown = (w: World) => bubbles(w).includes(MISS_HINT);
/** Every logged call that is not a bubble showing MISS_HINT, as text (so a room word anywhere in it is found). */
export const textOfLog = (w: World) =>
  w.log
    .filter((l) => !(l.what === "bubble" && l.args[0] === MISS_HINT))
    .map((l) => l.what + " " + JSON.stringify(l.args.filter((a) => typeof a !== "function")))
    .join("\n")
    .toLowerCase();
/** Every handler of the table, every road a line can take on, and every effect a handler has: none of them ran. */
export const EFFECTS = ["problemSetAnswer", "stopEverything", "homeworkRoute", "offerAnswer", "taskAnswer", "googleVoice", "feedAnswer", "routeAgain", "lessonLine", "answerOpen", "look", "reexplain", "nav", "startProblems", "problemsGo", "startHomework", "teachFirst", "doItForMe", "runTask", "hush", "setTalkSpeed", "startDraft", "say"];
export const ranEffects = (w: World) => EFFECTS.filter((k) => w.calls(k).length > 0);

/** His last line: what he said, and that it finished `agoMs` ago (his line "ended", so a question is fresh). */
export const hisLine = (w: World, text: string, agoMs = 1000) => {
  w.env.lastSaid.current = text;
  w.env.saidDoneAt.current = Date.now() - agoMs;
};
/** A world with no lesson, the host watched, the mic Milo reopened himself: not a press, no name heard. */
export const reopened = async (setup?: (w: World) => void) => {
  fresh();
  const w = await world();
  const host = watchHost(w);
  setup?.(w);
  await setMode(w.e, "once", { auto: true });
  await flush();
  return { w, host };
};
/** A lesson is up (a plan of one part, or parts a and b), he is NOT waiting on an answer. The reopened mic. */
export const lessonUp = async (multi: boolean, setup?: (w: World) => void) => {
  fresh();
  const w = await mount({ waiting: true, key: K_NUM, problem: PROBLEM, multi });
  await loadFor(declOf("openKit") ?? "");
  await loadFor(declOf("openKitVia") ?? "");
  w.awaiting.current.on = false;
  hisLine(w, "Here is the first step.", 1000);
  const host = watchHost(w);
  setup?.(w);
  await setMode(w.e, "once", { auto: true });
  await flush();
  return { w, host };
};
/** He waits on the answer to K_NUM (the lesson's check question), the reopened mic. */
export const waitingWorld = async () => {
  fresh();
  const w = await mount({ waiting: true, key: K_NUM, problem: PROBLEM });
  await loadFor(declOf("openKit") ?? "");
  await loadFor(declOf("openKitVia") ?? "");
  const host = watchHost(w);
  await setMode(w.e, "once", { auto: true });
  await flush();
  return { w, host };
};
export const STARTED_NOTHING = (w: World, host: unknown[], label: string) => {
  expect(host, `${label}: no study handler`).toEqual([]);
  expect(kitOpens(w), `${label}: the kit did not open`).toEqual([]);
  expect(ipcOf(w), `${label}: nothing left the renderer (no convo, no echo, no router)`).toEqual([]);
  expect(anyRoad(w), `${label}: no route, no card, no run`).toEqual([]);
  expect(w.pendingRef.current, `${label}: no card is up`).toBeNull();
};
/** The line was dropped with the hint: nothing started, no handler ran, no word said, the hint shows once. */
export const DROPPED_WITH_HINT = (w: World, host: unknown[], label: string) => {
  STARTED_NOTHING(w, host, label);
  expect(ranEffects(w), `${label}: no handler and no effect ran`).toEqual([]);
  expect(missShown(w), `${label}: the hint bubble (MISS_HINT) shows: ${roads(w)}`).toBe(true);
  expect(bubbles(w).filter((b) => b === MISS_HINT).length, `${label}: shown once`).toBe(1);
};
