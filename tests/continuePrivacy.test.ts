// Continue privacy (PR #181, review of the room-words replay). Same harness as lessonPlace18 (real Ears on a fake clock,
// App's own mic effect, routeRef and routeNow).
//   Bug: while he waits for a lesson answer, a no-name room line is graded as the answer AND kept as the last command
//   (lastCommandSure false). After the lesson closes, a typed "continue" replays it: its words reach convo.resolve,
//   Home base echo, getRoute and chat, so room words leave the Mac on a typed word.
//   Rule: a typed "continue" may replay only a line the student typed or said with "Milo", or a push-to-talk line.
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
const ANSWER_OPEN_FN = (() => {
  const at = APP.indexOf("answerOpenRef.current = (");
  if (at < 0) return null;
  const p = APP.indexOf("(", at);
  const params = balancedJs(APP, p);
  const arrow = APP.indexOf("=>", p + params.length + 1);
  const open = APP.indexOf("{", arrow);
  return `(${params}) => {${balancedJs(APP, open)}}`;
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
    answerOpenRef: ref((r: unknown, t: unknown) => void (ANSWER_OPEN_FN && (evalApp(ANSWER_OPEN_FN, env, missing) as (r: unknown, t: unknown) => unknown)(r, t))),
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
/** (part C, C9: the bubble on a mic Milo reopened himself never says "Didn't catch my name") */
const NEW_HINT = "Press the mic to tell me something new.";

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

const saysOf = (w: World) => w.calls("say").map((a) => String(a[0]));
const sweeps = (w: World) => w.calls("runSweep").length;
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
/** The refused room line: a no-name "do the whole worksheet" on the mic Milo reopened (not trusted). It goes on the
 *  card, the card counts down and runs it (App's runPending: it is kept as the last command, its own sure false), and
 *  routeNow refuses it with SWEEP_NEEDS_NAME. */
const SWEEP_LINE = (() => {
  const m = /\bconst SWEEP_NEEDS_NAME\s*=\s*("(?:[^"\\]|\\.)*")/.exec(APP);
  if (!m) throw new Error("App.tsx: SWEEP_NEEDS_NAME not found");
  return new Function(`return ${m[1]}`)() as string;
})();
const refusedRoomSweep = async () => {
  const w = await mount();
  await setMode(w.e, "once", { auto: true });
  await flush();
  await roomLine(w, "Milo, do the whole worksheet"); // (reopened-mic fix: setup line now says the name)
  await cardCountsDown(w);
  expect(sweeps(w), `the room line runs no sweep: ${roads(w)}`).toBe(0);
  expect(saysOf(w), "it is refused with SWEEP_NEEDS_NAME").toContain(SWEEP_LINE);
  expect(w.env.lastCommand.current, "it is kept as the last command").toBe("do the whole worksheet");
  expect(w.env.lastCommandSure.current, "with its own trust: not sure").toBe(false);
  return w;
};


const ROOM_WORDS = "um 4,500 and email my professor about it";
/** Every logged road after index `from` that carries the words (whatever the road: convo, echo, router, chat, say). */
const leaked = (w: World, from: number, needle: RegExp) =>
  w.log.slice(from).filter((l) => needle.test(JSON.stringify(l.args.filter((a) => typeof a !== "function"))));
const closeLesson = (w: World) => {
  w.awaiting.current.on = false;
  w.env.lessonRef.current = null;
  w.env.planRef.current = null;
  w.env.partCtl.current = null;
};

describe("a typed 'continue' never replays room words", () => {
  it("room line graded as the lesson answer, lesson closes, typed 'continue': none of its words leave", async () => {
    const w = await waitingMount(K_NUM);
    await roomLine(w, ROOM_WORDS);
    await flush();
    expect(w.env.lastCommandSure.current === true, "the room line is never kept as sure").toBe(false);
    closeLesson(w);
    vi.advanceTimersByTime(30000);
    const from = w.log.length;
    w.env.routeRef.current("continue", false);
    await flush();
    const out = leaked(w, from, /email my professor|4,500/);
    expect(out.map((l) => l.what), `no room words go out on a typed continue: ${JSON.stringify(out)}`).toEqual([]);
  });
});


/** Typed "continue" (and its kin) after the room line; nothing of the room words may go anywhere. `needle` is the words. */
const typedContinueSendsNothing = async (w: World, needle: RegExp, word = "continue") => {
  vi.advanceTimersByTime(30000);
  const from = w.log.length;
  w.env.routeRef.current(word, false);
  await flush();
  const out = leaked(w, from, needle);
  expect(out.map((l) => l.what + " " + JSON.stringify(l.args).slice(0, 80)), `no room words go out on a typed ${word}: ${roads(w)}`).toEqual([]);
  expect(w.log.slice(from).filter((l) => ["getRoute", "ai_route"].includes(l.what) && needle.test(JSON.stringify(l.args))), "nothing reached the router").toEqual([]);
};
/** Everything a lesson is, but no answer is awaited (a lesson up, the student not asked a question right now). */
const lessonUpNotWaiting = async () => {
  const w = await waitingMount(K_NUM);
  w.awaiting.current.on = false;
  return w;
};

describe("an untrusted last command is never replayed by a typed continue (round 2)", () => {
  it("lesson up, not waiting: room 'skip the part where dad lost his job', lesson closes, typed continue sends nothing", async () => {
    const w = await lessonUpNotWaiting();
    await roomLine(w, "skip the part where dad lost his job");
    await flush();
    closeLesson(w);
    await typedContinueSendsNothing(w, /dad lost his job/);
  });
  it("lesson up, not waiting: room 'email my professor one more time about my grade', typed continue does not draft again or send the words", async () => {
    const w = await lessonUpNotWaiting();
    await roomLine(w, "email my professor one more time about my grade");
    await flush();
    closeLesson(w);
    const draftsBefore = w.calls("milo").filter((a) => /google\.draft/.test(String(a[0]))).length;
    await typedContinueSendsNothing(w, /email my professor|my grade/);
    const draftsAfter = w.calls("milo").filter((a) => /google\.draft/.test(String(a[0]))).length;
    expect(draftsAfter, "google.draft is not called again").toBe(draftsBefore);
  });
  it("wait ended just before: room 'um 4,500 and email my professor about it', lesson closes, typed continue sends nothing", async () => {
    const w = await waitingMount(K_NUM);
    w.awaiting.current.on = false; // the wait ended just before the line
    await roomLine(w, ROOM_WORDS);
    await flush();
    closeLesson(w);
    await typedContinueSendsNothing(w, /email my professor|4,500/);
  });
  it("no lesson: room 'tell sarah i failed the chem exam' on the reopened mic, typed continue sends nothing", async () => {
    const w = await mount();
    await setMode(w.e, "once", { auto: true });
    await flush();
    await roomLine(w, "tell sarah i failed the chem exam");
    await flush();
    await typedContinueSendsNothing(w, /sarah|chem exam/);
  });
});

describe("guards", () => {
  it("said 'Milo, do the next problem' then typed 'continue' still replays it", async () => {
    const w = await mount();
    await namedLine(w, "Milo, do the next problem");
    if (w.pendingRef.current) await cardCountsDown(w);
    expect(w.env.lastCommandSure.current, "kept as the last command, sure").toBe(true);
    vi.advanceTimersByTime(20000);
    const from = w.log.length;
    w.env.routeRef.current("continue", false);
    await flush();
    expect(leaked(w, from, /next problem/).length, `continue replays the typed line: ${roads(w)}`).toBeGreaterThan(0);
  });
  it("a room 'do the whole worksheet': typed continue / keep going / go on / resume / carry on never sweep and never send the words anywhere", async () => {
    for (const word of ["continue", "keep going", "go on", "resume", "carry on"]) {
      const w = await mount();
      await setMode(w.e, "once", { auto: true });
      await flush();
      await roomLine(w, "Milo, do the whole worksheet"); // (reopened-mic fix: setup line now says the name)
      if (w.pendingRef.current) await cardCountsDown(w);
      const before = sweeps(w);
      await typedContinueSendsNothing(w, /whole worksheet/, word);
      expect(sweeps(w), `no sweep on a typed ${word}: ${roads(w)}`).toBe(before);
      expect(before, "the room line itself ran no sweep").toBe(0);
      vi.useRealTimers();
    }
  });
  it("push-to-talk 'do problem 3' then typed 'continue' replays it", async () => {
    const w = await mount();
    await setMode(w.e, "once"); // the student's own press: not an auto reopen
    await flush();
    await pttLine(w, "do problem 3");
    if (w.pendingRef.current) await cardCountsDown(w);
    expect(w.env.lastCommandSure.current, "kept as the last command, sure").toBe(true);
    vi.advanceTimersByTime(20000);
    const from = w.log.length;
    w.env.routeRef.current("continue", false);
    await flush();
    expect(leaked(w, from, /problem 3/).length, `continue replays the push-to-talk line: ${roads(w)}`).toBeGreaterThan(0);
  });
});

// ---- round 3: a bare "go" is the same road as a typed continue (App.tsx isBareGo: replays lastCommand within 60 s) ----
type GoHow = "named" | "ptt" | "room";
/** The "go" line on the mic, as the student or the room gives it; `i` is its line number on the mic. Nothing of the stored
 *  room line may go anywhere after it (convo.resolve, echo, getRoute, route logs, ask, askStream, google.draft, milo.*). */
const goSendsNothing = async (w: World, how: GoHow, needle: RegExp, i = 1) => {
  vi.advanceTimersByTime(20000);
  const from = w.log.length;
  if (how === "named") await namedLine(w, "Milo, go", i);
  else if (how === "ptt") await pttLine(w, "go", i);
  else await roomLine(w, "go", i);
  await flush();
  if (w.pendingRef.current) await cardCountsDown(w);
  const out = leaked(w, from, needle);
  expect(out.map((l) => l.what + " " + JSON.stringify(l.args).slice(0, 80)), `no stored room words go out on a ${how} go: ${roads(w)}`).toEqual([]);
  expect(w.log.slice(from).filter((l) => ["getRoute", "ai_route", "convo"].includes(l.what) && needle.test(JSON.stringify(l.args))), "nothing reached the router or convo").toEqual([]);
  expect(w.log.slice(from).filter((l) => l.what === "milo" && /ask|askStream|google\.draft/.test(String(l.args[0])) && needle.test(JSON.stringify(l.args))), "no ask / askStream / google.draft").toEqual([]);
};

describe("a bare go never replays an untrusted last command (round 3)", () => {
  it("lesson up, not waiting: room 'skip the part where dad lost his job', lesson closes, 'Milo, go' 20 s later sends nothing", async () => {
    const w = await lessonUpNotWaiting();
    await roomLine(w, "skip the part where dad lost his job");
    await flush();
    closeLesson(w);
    await goSendsNothing(w, "named", /dad lost his job/);
  });
  for (const how of ["named", "ptt", "room"] as GoHow[]) {
    it(`no lesson: room 'tell sarah i failed the chem exam' on the reopened mic, then a ${how} go sends nothing`, async () => {
      const w = await mount();
      await setMode(w.e, "once", { auto: true });
      await flush();
      await roomLine(w, "tell sarah i failed the chem exam");
      await flush();
      if (w.pendingRef.current) await cardCountsDown(w); // (the line's own card runs first: that send is the line's, not the go's)
      await goSendsNothing(w, how, /sarah|chem exam/);
    });
  }
  it("guard: 'Milo, do problem 3' then 'Milo, go' within 60 s replays it", async () => {
    const w = await mount();
    await namedLine(w, "Milo, do problem 3");
    if (w.pendingRef.current) await cardCountsDown(w);
    expect(w.env.lastCommandSure.current, "kept as the last command, sure").toBe(true);
    vi.advanceTimersByTime(20000);
    const from = w.log.length;
    await namedLine(w, "Milo, go", 1);
    await flush();
    if (w.pendingRef.current) await cardCountsDown(w);
    expect(leaked(w, from, /problem 3/).length, `go replays the named line: ${roads(w)}`).toBeGreaterThan(0);
  });
});

describe("a room go never joins room words (round 4)", () => {
  const NEEDLE = /dad lost his job/;
  for (const tail of [", um", ",", " and"]) {
    for (const open of [true, false]) {
      it(`room 'skip the part where dad lost his job${tail}', then a room 'go' 2 s later, lesson ${open ? "open" : "closed"}: none of the room words go anywhere`, async () => {
        const w = await lessonUpNotWaiting();
        const own = `skip the part where dad lost his job${tail}`;
        await roomLine(w, own);
        await flush();
        if (w.pendingRef.current) await cardCountsDown(w); // (the line's own card runs first: that send is the line's, not the go's)
        if (!open) closeLesson(w);
        vi.advanceTimersByTime(2000);
        const from = w.log.length;
        await roomLine(w, "go", 1);
        await flush();
        if (w.pendingRef.current) await cardCountsDown(w);
        await flush();
        // (the line's own send, exactly as said, is the line's: only what the go adds is checked)
        const rest = w.log.slice(from).filter((l) => !(l.args.length === 1 && l.args[0] === own));
        const hit = (l: (typeof rest)[number]) => NEEDLE.test(JSON.stringify(l.args.filter((a) => typeof a !== "function")));
        const out = rest.filter(hit);
        expect(out.map((l) => l.what + " " + JSON.stringify(l.args).slice(0, 80)), `no room words go out: ${roads(w)}`).toEqual([]);
        expect(rest.filter((l) => ["route", "runPending", "getRoute", "ai_route", "convo", "echo"].includes(l.what) && hit(l)), "nothing reached route, router, convo or echo").toEqual([]);
        expect(rest.filter((l) => l.what === "milo" && hit(l)), "no milo.* call (ask, askStream, google.draft) carries the words").toEqual([]);
        expect(rest.filter((l) => l.what === "joined_rest" || hit(l)), "no log line (joined_rest too) has the words").toEqual([]);
      });
    }
  }
});

describe("a refused room sweep stays refused (round 4)", () => {
  for (const how of ["named", "ptt", "room"] as GoHow[]) {
    it(`after a refused room 'do the whole worksheet', a ${how} go only says the fixed refusal: 0 sweeps, nothing sent`, async () => {
      const w = await refusedRoomSweep();
      vi.advanceTimersByTime(2000);
      const from = w.log.length;
      const sent = sentOn(w).length;
      const says = saysOf(w).length;
      if (how === "named") await namedLine(w, "Milo, go", 1);
      else if (how === "ptt") await pttLine(w, "go", 1);
      else await roomLine(w, "go", 1);
      await flush();
      if (w.pendingRef.current) await cardCountsDown(w);
      await flush();
      expect(sweeps(w), `no sweep: ${roads(w)}`).toBe(0);
      expect(sentOn(w).length, `nothing sent on: ${roads(w)}`).toBe(sent);
      expect(leaked(w, from, /worksheet/), "the words go nowhere").toEqual([]);
      expect(saysOf(w).slice(says).filter((s) => s !== SWEEP_LINE), "it only says the fixed refusal").toEqual([]);
    });
  }
  it("guard: 'Milo, do problem 3' then a room 'go' 2 s later still replays it", async () => {
    const w = await mount();
    await namedLine(w, "Milo, do problem 3");
    if (w.pendingRef.current) await cardCountsDown(w);
    vi.advanceTimersByTime(2000);
    const from = w.log.length;
    await roomLine(w, "go", 1);
    await flush();
    if (w.pendingRef.current) await cardCountsDown(w);
    expect(leaked(w, from, /problem 3/).length, `go replays the named line: ${roads(w)}`).toBeGreaterThan(0);
  });
});

// ---- round 5: nothing joins or merges onto an untrusted room line (App.tsx joined_rest, merged_into_last_command) ----
describe("nothing joins or merges onto an untrusted room line (round 5)", () => {
  const NEEDLE = /dad lost his job/;
  const BASE = "skip the part where dad lost his job";
  const ENDINGS = [", um", " and", " so", ""];
  const SECONDS = ["continue", "keep going", "just go", "yes", "okay", "do that", "..."];
  for (const tail of ENDINGS) {
    for (const second of SECONDS) {
      for (const ms of [2000, 7000, 12000]) {
        for (const open of [true, false]) {
          it(`room '${BASE}${tail}', room '${second}' ${ms / 1000} s later, lesson ${open ? "open" : "closed"}: none of the stored words go anywhere`, async () => {
            const w = await lessonUpNotWaiting();
            const own = `${BASE}${tail}`;
            await roomLine(w, own);
            await flush();
            if (w.pendingRef.current) await cardCountsDown(w); // (the line's own card runs first: that send is the line's)
            if (!open) closeLesson(w);
            // (the first line is still the running command, as when it is slow: App's merge reads lastRun, which the
            // harness's instant routeNow clears)
            w.env.lastRun.current = { text: own, at: Date.now(), sure: false };
            vi.advanceTimersByTime(ms);
            const from = w.log.length;
            await roomLine(w, second, 1);
            await flush();
            if (w.pendingRef.current) await cardCountsDown(w);
            await flush();
            const rest = w.log.slice(from).filter((l) => !(l.args.length === 1 && l.args[0] === own));
            const hit = (l: (typeof rest)[number]) => NEEDLE.test(JSON.stringify(l.args.filter((a) => typeof a !== "function")));
            expect(rest.filter(hit).map((l) => l.what + " " + JSON.stringify(l.args).slice(0, 80)), `no stored room words go out: ${roads(w)}`).toEqual([]);
            expect(rest.filter((l) => l.what === "joined_rest" || l.what === "merged_into_last_command"), "no join or merge was logged").toEqual([]);
          });
        }
      }
    }
  }
  it("room 'open my chem, um' then room 'notes' 2 s later: 'notes' is handled alone, no stored words are sent", async () => {
    const w = await mount();
    await setMode(w.e, "once", { auto: true });
    await flush();
    await roomLine(w, "Milo, open my chem, um"); // (reopened-mic fix: setup line now says the name)
    await flush();
    if (w.pendingRef.current) await cardCountsDown(w);
    w.env.lastRun.current = { text: "open my chem, um", at: Date.now(), sure: false };
    vi.advanceTimersByTime(2000);
    const from = w.log.length;
    await roomLine(w, "Milo, notes", 1); // (reopened-mic fix: setup line now says the name)
    await flush();
    // (no card countdown here: the harness cannot run App's isFrustrated on a second run; the card's text is what is checked)
    const rest = w.log.slice(from);
    expect(rest.filter((l) => /open my chem/.test(JSON.stringify(l.args.filter((a) => typeof a !== "function")))), `no stored words: ${roads(w)}`).toEqual([]);
    expect(rest.some((l) => l.args.some((a) => a === "notes")), `'notes' went on alone: ${roads(w)}`).toBe(true);
  });
});

// ---- round 2 of part A (R2-6 a, b): the join guards stay pinned with the reopened-mic gate in front ----
// On the reopened mic a no-name line is dropped at the gate before the join guards are ever reached, so a test whose FIRST
// line is a room line with no name no longer proves the guard. The first line is NAMED here ("Milo, ..."): on this mic that
// line is taken but never sure, so it is stored unsure, and the SECOND line has no name at all: it must neither join it
// nor send the stored words anywhere, and it gets the hint.
const bubblesOf = (w: World) => w.calls("bubble").map((a) => a[0]);
describe("R2-6 (a): a named first line, then a room line with no name (the join guard, with the gate in front)", () => {
  it("room 'Milo, open my chem, um' then room 'notes' 2 s later: no join, no stored words go anywhere, the hint shows", async () => {
    const w = await mount();
    await setMode(w.e, "once", { auto: true });
    await flush();
    await roomLine(w, "Milo, open my chem, um");
    await flush();
    if (w.pendingRef.current) await cardCountsDown(w);
    expect(w.calls("setPendingCmd").some((a) => /open my chem/.test(String(a[0]))), `the first line was taken, named: ${roads(w)}`).toBe(true);
    expect(w.env.lastCommandSure.current === true, "and stored as not sure (the name does not make a line sure on this mic)").toBe(false);
    w.env.lastRun.current = { text: "open my chem, um", at: Date.now(), sure: false };
    vi.advanceTimersByTime(2000);
    const from = w.log.length;
    await roomLine(w, "notes", 1); // (no name at all: the gate drops it)
    await flush();
    if (w.pendingRef.current) await cardCountsDown(w);
    const rest = w.log.slice(from);
    expect(rest.filter((l) => /open my chem/.test(JSON.stringify(l.args.filter((a) => typeof a !== "function")))), `no stored words go anywhere: ${roads(w)}`).toEqual([]);
    expect(rest.filter((l) => l.what === "joined_rest" || l.what === "merged_into_last_command"), "no join or merge was logged").toEqual([]);
    expect(w.calls("setPendingCmd").some((a) => /open my chem notes/.test(String(a[0]))), `no joined card: ${roads(w)}`).toBe(false);
    expect(rest.filter((l) => ["route", "runPending", "setPendingCmd", "getRoute", "ai_route", "convo"].includes(l.what)), `'notes' went nowhere: ${roads(w)}`).toEqual([]);
    expect(bubblesOf(w).slice(-3), `the hint shows: ${roads(w)}`).toContain(NEW_HINT);
  });
});

describe("R2-6 (b): round 5 matrix, the first line named so the join guard is really reached", () => {
  const NEEDLE = /dad lost his job/;
  const BASE = "skip the part where dad lost his job";
  it("precondition: the matrix's first line with no name is dropped at the gate (nothing stored, nothing sent, the hint shows)", async () => {
    const w = await lessonUpNotWaiting();
    await roomLine(w, BASE);
    await flush();
    expect(w.calls("setPendingCmd"), `no card: ${roads(w)}`).toEqual([]);
    expect(sentOn(w), "nothing sent on").toEqual([]);
    expect(w.env.lastCommand.current, "nothing stored as the last command").toBe("");
    expect(bubblesOf(w), "the hint shows").toContain(NEW_HINT);
    expect(JSON.stringify(w.log.filter((l) => !(l.what === "bubble"))).toLowerCase(), "its words are in no log call").not.toContain("dad lost");
  });
  for (const tail of [", um", " and", " so", ""]) {
    for (const second of ["continue", "keep going", "just go", "yes", "okay", "do that", "..."]) {
      for (const ms of [2000, 7000, 12000]) {
        for (const open of [true, false]) {
         // (the second line with no name is dropped at the gate; with "Milo, " in front it passes the gate, unsure, and meets the join guard itself)
         for (const named2 of [false, true]) {
          it(`named room '${BASE}${tail}', ${named2 ? "named" : "room"} '${second}' ${ms / 1000} s later, lesson ${open ? "open" : "closed"}: none of the stored words go anywhere`, async () => {
            const w = await lessonUpNotWaiting();
            const own = `${BASE}${tail}`;
            await roomLine(w, `Milo, ${own}`);
            await flush();
            if (w.pendingRef.current) await cardCountsDown(w); // (the line's own card runs first: that send is the line's)
            if (!open) closeLesson(w);
            w.env.lastRun.current = { text: own, at: Date.now(), sure: false };
            vi.advanceTimersByTime(ms);
            const from = w.log.length;
            await roomLine(w, named2 ? `Milo, ${second}` : second, 1);
            await flush();
            if (w.pendingRef.current) await cardCountsDown(w);
            await flush();
            const rest = w.log.slice(from).filter((l) => !(l.args.length === 1 && l.args[0] === own));
            const hit = (l: (typeof rest)[number]) => NEEDLE.test(JSON.stringify(l.args.filter((a) => typeof a !== "function")));
            expect(rest.filter(hit).map((l) => l.what + " " + JSON.stringify(l.args).slice(0, 80)), `no stored room words go out: ${roads(w)}`).toEqual([]);
            expect(rest.filter((l) => l.what === "joined_rest" || l.what === "merged_into_last_command"), "no join or merge was logged").toEqual([]);
          });
         }
        }
      }
    }
  }
});

describe("guards: a trusted stored line still joins and replays (round 5)", () => {
  it("push-to-talk 'open my chem, um' + push-to-talk 'notes' joins to 'open my chem notes'", async () => {
    const w = await mount();
    await setMode(w.e, "once");
    await flush();
    await pttLine(w, "open my chem, um");
    if (w.pendingRef.current) await cardCountsDown(w);
    vi.advanceTimersByTime(2000);
    await pttLine(w, "notes", 1);
    await flush();
    expect(w.calls("setPendingCmd").some((a) => a[0] === "open my chem notes"), `joined: ${roads(w)}`).toBe(true);
  });
  it("'Milo, open my chem, um' + 'notes' joins to 'open my chem notes'", async () => {
    const w = await mount();
    await namedLine(w, "Milo, open my chem, um");
    if (w.pendingRef.current) await cardCountsDown(w);
    vi.advanceTimersByTime(2000);
    await pttLine(w, "notes", 1);
    await flush();
    expect(w.calls("setPendingCmd").some((a) => /open my chem notes/.test(String(a[0]))), `joined: ${roads(w)}`).toBe(true);
  });
  it("trusted 'Milo, do problem 3' + room 'go' still replays it", async () => {
    const w = await mount();
    await namedLine(w, "Milo, do problem 3");
    if (w.pendingRef.current) await cardCountsDown(w);
    vi.advanceTimersByTime(2000);
    const from = w.log.length;
    await roomLine(w, "go", 1);
    await flush();
    if (w.pendingRef.current) await cardCountsDown(w);
    expect(leaked(w, from, /problem 3/).length, `go replays: ${roads(w)}`).toBeGreaterThan(0);
  });
});
