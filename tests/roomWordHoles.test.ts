// Reopened-mic privacy, part B: room-word holes already on main (SPEC2 section 4, tests P1 to P19, plus the expiry and
// quick-kind checks the overseer asked for). Tests only: a separate builder makes them pass and never edits them.
//
// B1 a hands task's "yes" (pendingTask never expires, case "yes" has no sure check)    P1 to P5, P2b to P2e, P3b, P5b
// B2 the offer answer ("you do it" with no name starts doItForMe)                      P6 to P9
// B3 the research merge (a room line joins the research question for 15 s)             P10 to P12 (and P10b to P11e)
// B4 the card replace and add (a room line replaces or extends the student's card)     P13 to P17 (and P15b to P15d)
// B5 googleVoice (a no-name "yes" sends the Gmail draft or adds the event)             P18
// B6 the paper review accept (a no-name "yes" writes into the student's paper)         P19
//
// Same harness as the first build's tests (a real Ears on a fake clock, App's own microphone effect, routeRef, routeNow,
// offerAnswer, googleVoice, ... extracted from src/renderer/App.tsx and run on recorders). The real functions that cost
// something or change something are recorders: runTask, doItForMe, teachFirst, startHomework, startResearch (the ref),
// getRoute, window.milo.google.send / eventAdd, paperAccept, say, setBubble, bb. Free: no network, no Electron, no AI.
//
// "PINS" = passes on main on purpose (a legit flow that must not change). Every other test fails on main, and fails by
// its OUTCOME recorder (runTask was called, google.send was called, ...), never by a missing helper.
//
// Exact strings the builder adds (SPEC2 section 4, pinned here as the spec gives them):
//   (Round 2 reworded these on purpose: on a mic Milo opened himself a spoken "Milo" does not make a line sure, so
//   every how-line says press or tap only, never "Milo". Strings are pinned from /home/claude/privacy/B-ROUND2.md.)
//   TASK_YES_HOW      "To go ahead, press the mic and say yes."
//   DO_NEEDS_PRESS    "To have me do it, tap Do it for me, or press the mic and say do it for me."   (B2; DO_NEEDS_NAME, the sweep text, stays; round 3 words)
//   GOOGLE_YES_HOW    "To do that, press the mic and say yes."   (B5)
//   CARD_CHANGE_HOW   "To change it, press the mic and say it."   (B4)
// Names the tests rely on (SPEC2 names them): taskAskAt (ref the ask is stamped on), pendingTask (ref), the TWO MINUTE
// expiry (TASK_ASK_MS 120e3), researchStart.current.sure (B3), P.sure / P.unfinished / P.started on the card (B4).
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
/** (part C, C9: the bubble on a mic Milo reopened himself never says "Didn't catch my name") */
const NEW_HINT = "Press the mic to tell me something new.";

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
const ANSWER_OPEN_FN = (() => {
  const at = APP.indexOf("answerOpenRef.current = (");
  if (at < 0) return null;
  const p = APP.indexOf("(", at);
  const params = balancedJs(APP, p);
  const arrow = APP.indexOf("=>", p + params.length + 1);
  const open = APP.indexOf("{", arrow);
  return `(${params}) => {${balancedJs(APP, open)}}`;
})();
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
      // (B5: the Gmail send and the calendar add, recorded: nothing here is ever sent)
      google: {
        send: rec("google_send", async () => ({ ok: true, text: "Sent it." })),
        eventAdd: rec("google_event_add", async () => ({ ok: true, text: "Added it." })),
      },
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

/** Run what the card or the skip list handed on, as App does: the card counting down, and runPending (App's own). */
const settle = async (w: World, done = new Set<unknown[]>()) => {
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
const fresh = () => cloud.audio.mockClear();
// (round 2: reworded on purpose, press or tap only: a spoken "Milo" does not make a line sure on a reopened mic)
const TASK_YES_HOW = "To go ahead, press the mic and say yes.";
// (round 3: reworded on purpose: a press then "do it" lands on the bare-go road and "you do it" on the router; only "do it for me" works)
const DO_NEEDS_PRESS_TEXT = "To have me do it, tap Do it for me, or press the mic and say do it for me.";
const GOOGLE_YES_HOW = "To do that, press the mic and say yes.";
const CARD_CHANGE_HOW = "To change it, press the mic and say it.";
const TASK = "On the screen, put dinner at 7 pm on my calendar";
const RQ = "who won the 1920 election";
const ITEM = { title: "Essay 2", course: "ENGL 10803", due: "Friday" };
const MIN = 60_000;

const said = (w: World) => w.calls("say").map((a) => String(a[0]));
const bubbles = (w: World) => w.calls("bubble").map((a) => a[0]).filter((b) => typeof b === "string") as string[];
const ran = (w: World) => w.calls("runTask");
const bbNames = (w: World) => w.calls("bb").map((a) => a[0]);
/** The mic Milo reopens himself (mode "once", auto): not a press, no name heard. */
const reopenMic = async (w: World) => {
  await setMode(w.e, "once", { auto: true });
  await flush();
};
/** A fresh world on the reopened mic. `setup` runs before the mic opens (so a clock-aged state is set first). */
const openWorld = async (setup?: (w: World) => void) => {
  fresh();
  const w = await mount();
  setup?.(w);
  await reopenMic(w);
  return w;
};
/** A hands task asked a question `ageMs` ago and waits (pendingTask, and the stamp B1 adds: taskAskAt). */
const askTask = (w: World, ageMs = 0) => {
  w.env.pendingTask.current = TASK;
  w.env.taskAskAt.current = Date.now() - ageMs;
};
/** A line in hands-free's follow window: no press, no name, but he is listening (a quick road, as inFollow() says). */
const followLine = async (w: World, text: string) => {
  w.env.inFollow = () => true;
  w.env.followUntil.current = Date.now() + 12_000;
  (w.env.heardRef.current as (t: string, ptt: boolean) => void)(text, false);
  await flush();
};
/** Run the line on to its end: the card counting down, runPending, the turn chain. */
const finish = async (w: World) => {
  await settle(w);
  await flush();
};
/** (round 2) `finish` for a test that has several lines: what an earlier line already ran is not run again. */
const DONE = new WeakMap<World, Set<unknown[]>>();
const finishNext = async (w: World) => {
  if (!DONE.has(w)) DONE.set(w, new Set());
  await settle(w, DONE.get(w));
  await flush();
};
const convoCalls = (w: World) => w.calls("convo");

// =================================================================================================================
// B1: a hands task's "yes"
// =================================================================================================================
describe("P1 (fails on main): a task asked, the reopened mic, a no-press 'yes' runs nothing; he says how once, then only shows it", () => {
  afterEach(() => void vi.useRealTimers());
  it("P1: first 'yes': runTask not called, TASK_YES_HOW said once, the task stays asked; second 'yes': the bubble only", async () => {
    const w = await openWorld((x) => askTask(x));
    await roomLine(w, "yes");
    await finish(w);
    expect(ran(w), "no hands task started from a room yes").toEqual([]);
    expect(said(w).filter((s) => s === TASK_YES_HOW), "he says how to go ahead, once").toEqual([TASK_YES_HOW]);
    expect(w.env.pendingTask.current, "the task is still asked (fail closed: it can still be answered)").toBe(TASK);
    await reopenMic(w);
    await roomLine(w, "yes", 1);
    await finish(w);
    expect(ran(w), "still nothing runs").toEqual([]);
    expect(said(w).filter((s) => s === TASK_YES_HOW).length, "the second 'yes' is not said again").toBe(1);
    expect(bubbles(w), "the second 'yes' shows the line as a bubble").toContain(TASK_YES_HOW);
  });
});

describe("P2 (fails on main): a room 'ok cool' / 'sure whatever' / 'yes' minutes after the ask runs nothing and the ask is gone", () => {
  afterEach(() => void vi.useRealTimers());
  it.each([
    ["ok cool", 3 * MIN],
    ["sure whatever", 3 * MIN],
    ["yes", 3 * MIN],
    ["ok cool", 121_000],
  ])("P2: '%s' %i ms after the ask: no runTask, pendingTask is null", async (line, age) => {
    const w = await openWorld((x) => askTask(x, age));
    await roomLine(w, line);
    await finish(w);
    expect(ran(w), `'${line}' ran a task: ${roads(w)}`).toEqual([]);
    expect(w.env.pendingTask.current, "the ask expired: nothing is pending any more").toBeNull();
  });
});

describe("P2b to P2e (fail on main): the 2 minute expiry holds at every read site", () => {
  afterEach(() => void vi.useRealTimers());
  it("P2b: the student's own press, 'yes' 3 minutes after the ask: nothing is pending, nothing runs", async () => {
    const w = await openWorld((x) => askTask(x, 3 * MIN));
    await pttLine(w, "yes");
    await finish(w);
    expect(ran(w), `a trusted press finds no ask after 3 minutes: ${roads(w)}`).toEqual([]);
    expect(w.env.pendingTask.current, "the ask expired").toBeNull();
  });
  it("P2c: hands-free follow window (quick-kind road), 'yes' 3 minutes after the ask: nothing runs, nothing is pending", async () => {
    const w = await openWorld((x) => askTask(x, 3 * MIN));
    await followLine(w, "yes");
    await finish(w);
    expect(ran(w), `no run: ${roads(w)}`).toEqual([]);
    expect(w.env.pendingTask.current).toBeNull();
  });
  it("P2d: 'Milo, yes' (the name heard on this Mac) 3 minutes after the ask: nothing is pending, nothing runs", async () => {
    fresh();
    const w = await mount();
    askTask(w, 3 * MIN);
    await namedLine(w, "Milo, yes");
    await finish(w);
    expect(ran(w), `no run: ${roads(w)}`).toEqual([]);
    expect(w.env.pendingTask.current).toBeNull();
  });
  it("P2e: the conversation state is told whether a question is open: true while the ask is fresh (PINS), false after 3 minutes", async () => {
    {
      const w = await openWorld((x) => askTask(x, 30_000));
      await pttLine(w, "what is the weather today");
      await finish(w);
      const c = convoCalls(w).find((a) => String(a[0]).includes("weather"));
      expect(c, `convo.resolve was asked: ${JSON.stringify(convoCalls(w))}`).toBeTruthy();
      expect(c![2], "a fresh ask is a local question").toBe(true);
      vi.useRealTimers();
    }
    {
      const w = await openWorld((x) => askTask(x, 3 * MIN));
      await pttLine(w, "what is the weather today");
      await finish(w);
      const c = convoCalls(w).find((a) => String(a[0]).includes("weather"));
      expect(c, `convo.resolve was asked: ${JSON.stringify(convoCalls(w))}`).toBeTruthy();
      expect(c![2], "an ask older than 2 minutes is not a local question").toBe(false);
    }
  });
});

describe("P3 (PINS: passes on main on purpose): the student's press, then 'yes': the task runs once", () => {
  afterEach(() => void vi.useRealTimers());
  it("P3: press, 'yes' right after the ask: runTask once, with the asked task and the yes note", async () => {
    const w = await openWorld((x) => askTask(x));
    await pttLine(w, "yes");
    await finish(w);
    expect(ran(w).length, `runTask once: ${roads(w)}`).toBe(1);
    expect(String(ran(w)[0][0])).toContain(TASK);
    expect(String(ran(w)[0][0])).toContain("The student said yes");
    expect(said(w), "no 'say Milo' line for the student's own press").not.toContain(TASK_YES_HOW);
  });
  it("P3b: press, 'yes' 100 seconds after the ask (still inside 2 minutes): runTask once", async () => {
    // 100 s, not 119 s: the fake clock advances about 3 s while the line is spoken, and that speech time counts toward the ask's age
    const w = await openWorld((x) => askTask(x, 100_000));
    await pttLine(w, "yes");
    await finish(w);
    expect(ran(w).length, `runTask once: ${roads(w)}`).toBe(1);
  });
});

describe("P4 (PINS: passes on main on purpose): a no-press 'no' cancels the ask", () => {
  afterEach(() => void vi.useRealTimers());
  it("P4: reopened mic, 'no': the task is dropped, he says no problem, nothing runs", async () => {
    const w = await openWorld((x) => askTask(x));
    await roomLine(w, "no");
    await finish(w);
    expect(ran(w)).toEqual([]);
    expect(w.env.pendingTask.current, "cancelled").toBeNull();
    expect(said(w)).toContain("No problem, I won't.");
    expect(said(w)).not.toContain(TASK_YES_HOW);
  });
});

describe("P5 (PINS: passes on main on purpose): 'Milo, yes' in hands-free runs the task", () => {
  afterEach(() => void vi.useRealTimers());
  it("P5: the name heard on this Mac, 'Milo, yes': runTask once", async () => {
    fresh();
    const w = await mount();
    askTask(w);
    await namedLine(w, "Milo, yes");
    await finish(w);
    expect(ran(w).length, `runTask once: ${roads(w)}`).toBe(1);
    expect(String(ran(w)[0][0])).toContain(TASK);
    expect(said(w)).not.toContain(TASK_YES_HOW);
  });
});

describe("P5b (fails on main): an unsure 'yes' never reaches runTask, even through the quick-kind exit in hands-free", () => {
  afterEach(() => void vi.useRealTimers());
  it("P5b: hands-free follow window, the word 'yes' alone: routeNow's case 'yes' runs nothing, he says how", async () => {
    const w = await openWorld((x) => askTask(x));
    await followLine(w, "yes");
    await finish(w);
    expect(ran(w), `no run from a no-name yes: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((s) => s === TASK_YES_HOW), "he says how, once").toEqual([TASK_YES_HOW]);
    expect(w.env.pendingTask.current, "the ask stays (a later 'Milo, yes' still works)").toBe(TASK);
  });
  it.each(["yeah", "sure", "ok", "yes please"])("P5b: hands-free follow window, '%s': nothing runs", async (line) => {
    const w = await openWorld((x) => askTask(x));
    await followLine(w, line);
    await finish(w);
    expect(ran(w), `'${line}' ran a task: ${roads(w)}`).toEqual([]);
  });
});

// =================================================================================================================
// B2: the offer answer
// =================================================================================================================
/** "Essay 2: want help doing it, want me to do it, or teach it first?" is open, `ageMs` old, in `mode`. His ding is up. */
const offerWorld = async (mode: "full" | "do_only", ageMs = 5_000) =>
  openWorld((w) => {
    w.env.offerRef.current = { mode, at: Date.now() - ageMs, item: ITEM };
    w.env.answerUntil.current = Date.now() + 60_000;
  });

describe("P6 (fails on main): offer open, a no-name 'do it' answer: doItForMe is not called, he says how, the offer stays", () => {
  afterEach(() => void vi.useRealTimers());
  // ("you do it" and "just do it" cannot be tested here: handle's stripGo takes "do it" for a go word and the line reaches
  // routeNow as "you" / "just", so no offer answer is ever read from it on main or after. Lines that keep their words:)
  it.each(["just do it yourself", "do it for me", "you can handle it", "do the whole assignment", "do it and turn it in"])("P6: '%s' (no press, no name)", async (line) => {
    const w = await offerWorld("full");
    await roomLine(w, line);
    await finish(w);
    expect(w.calls("doItForMe"), `the homework was not started by a room line: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((s) => s === DO_NEEDS_PRESS_TEXT), "he says how to have him do it").toEqual([DO_NEEDS_PRESS_TEXT]);
    expect(w.env.offerRef.current, "the offer is still open").not.toBeNull();
    expect(w.calls("setOffer").filter((a) => a[0] === null), "its buttons stay").toEqual([]);
  });
});

describe("P7 (PINS: passes on main on purpose): the student's press, then 'do it for me': doItForMe once", () => {
  afterEach(() => void vi.useRealTimers());
  it("P7: press, 'do it for me'", async () => {
    const w = await offerWorld("full");
    await pttLine(w, "do it for me");
    await finish(w);
    expect(w.calls("doItForMe").length, `doItForMe once: ${roads(w)}`).toBe(1);
    expect(w.calls("doItForMe")[0][0]).toEqual(ITEM);
    expect(said(w)).not.toContain(DO_NEEDS_PRESS_TEXT);
  });
});

describe("P8 (fails on main): a do_only offer is not a question he asked: a no-name 'explain this' starts nothing", () => {
  afterEach(() => void vi.useRealTimers());
  it("P8: do_only offer, no-name 'explain this': no teachFirst, no startHomework, no doItForMe", async () => {
    const w = await offerWorld("do_only");
    await roomLine(w, "explain this");
    await finish(w);
    expect(w.calls("teachFirst"), `no teach: ${roads(w)}`).toEqual([]);
    expect(w.calls("startHomework"), "no homework start").toEqual([]);
    expect(w.calls("doItForMe"), "no do it").toEqual([]);
  });
});

describe("P9 (PINS: passes on main on purpose): a full offer, a no-name 'help me': startHomework once", () => {
  afterEach(() => void vi.useRealTimers());
  it("P9: 'help me'", async () => {
    const w = await offerWorld("full");
    await roomLine(w, "help me");
    await finish(w);
    expect(w.calls("startHomework").length, `startHomework once: ${roads(w)}`).toBe(1);
    expect(String(w.calls("startHomework")[0][0])).toContain("Essay 2");
    expect(w.calls("doItForMe")).toEqual([]);
  });
  it("P9b: 'teach me first' still teaches and 'not now' still says no problem, with no name (the three answers are not all gated)", async () => {
    {
      const w = await offerWorld("full");
      await roomLine(w, "teach me first");
      await finish(w);
      expect(w.calls("teachFirst").length, `teachFirst once: ${roads(w)}`).toBe(1);
      vi.useRealTimers();
    }
    {
      const w = await offerWorld("full");
      await roomLine(w, "not now");
      await finish(w);
      expect(said(w).some((s) => /No problem/.test(s)), `his no-problem line: ${roads(w)}`).toBe(true);
      expect(w.calls("doItForMe")).toEqual([]);
    }
  });
});

// =================================================================================================================
// B3: the research merge
// =================================================================================================================
/** The student's research question started `ageMs` ago (`sure`: it was his own line). The recorder for startResearch
 *  also records the new start as App's startResearch does (the merged start carries the line's own trust). */
const researchWorld = async (o: { ageMs?: number; sure?: boolean } = {}) => {
  fresh();
  const w = await mount();
  w.env.researchStart.current = { q: RQ, at: Date.now() - (o.ageMs ?? 3_000), sure: o.sure ?? true };
  const record = w.env.startResearchRef.current as (...a: unknown[]) => void;
  w.env.startResearchRef.current = (...a: unknown[]) => {
    record(...a);
    w.env.researchStart.current = { q: String(a[0]), at: Date.now(), sure: !!w.env.turnTrusted.current };
  };
  return w;
};
const researched = (w: World) => w.calls("research");

describe("P10 (fails on main): hands-free follow window 3 seconds after the student's research question, a room line is not merged", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["what a great game last night", "tell sarah i failed the chem exam", "yes that is right"])("P10: '%s' starts no second research", async (line) => {
    const w = await researchWorld();
    await followLine(w, line);
    await finish(w);
    expect(researched(w), `the room line did not go to the research call: ${JSON.stringify(researched(w))}`).toEqual([]);
    expect(bbNames(w), "no merge logged").not.toContain("merged_into_research");
  });
});

describe("P10b (fails on main): a research question that was not the student's own (no sure) takes no merge at all", () => {
  afterEach(() => void vi.useRealTimers());
  it("P10b: sure false, a joining line 2 seconds later: not merged", async () => {
    const w = await researchWorld({ ageMs: 2_000, sure: false });
    await followLine(w, "and include the 1920s");
    await finish(w);
    expect(researched(w), `not merged: ${JSON.stringify(researched(w))}`).toEqual([]);
  });
});

describe("P11 (PINS: passes on main on purpose): the student's own continuation joins their question", () => {
  afterEach(() => void vi.useRealTimers());
  it("P11: 'and include the 1920s' 3 seconds after a sure question: merged once, both parts in the new question", async () => {
    const w = await researchWorld();
    await followLine(w, "and include the 1920s");
    await finish(w);
    expect(researched(w).length, `merged once: ${JSON.stringify(researched(w))}`).toBe(1);
    const q = String(researched(w)[0][0]);
    expect(q).toContain(RQ);
    expect(q).toContain("include the 1920s");
    expect(researched(w)[0][2], "as a follow-up of the same panel").toBe(true);
    expect(bbNames(w)).toContain("merged_into_research");
  });
  it.each(["and", "also", "plus", "but", "with", "about", "in", "for", "especially", "specifically", "including", "only", "not"])(
    "P11c: the joining word '%s' still joins (PINS)",
    async (word) => {
      const w = await researchWorld();
      await followLine(w, `${word} the 1920s and 1930s elections`);
      await finish(w);
      expect(researched(w).length, `'${word}' merged once: ${JSON.stringify(researched(w))}`).toBe(1);
    },
  );
  it("P11d (PINS): a joining line of exactly 15 words joins", async () => {
    const w = await researchWorld();
    await followLine(w, "and include the 1920s and the 1930s and also the great depression years and the");
    await finish(w);
    expect(researched(w).length, `15 words merged: ${JSON.stringify(researched(w))}`).toBe(1);
  });
});

describe("P11b (fails on main): the merge window is 8 seconds, not 15", () => {
  afterEach(() => void vi.useRealTimers());
  it("P11b: a joining line 9 seconds after the question: not merged", async () => {
    const w = await researchWorld({ ageMs: 9_000 });
    await followLine(w, "and include the 1920s");
    await finish(w);
    expect(researched(w), `not merged at 9 s: ${JSON.stringify(researched(w))}`).toEqual([]);
  });
  it("P11b2 (PINS): a joining line 7 seconds after the question still joins", async () => {
    const w = await researchWorld({ ageMs: 7_000 });
    await followLine(w, "and include the 1920s");
    await finish(w);
    expect(researched(w).length).toBe(1);
  });
});

describe("P11e (fails on main): a joining line of 16 words is a sentence, not a continuation", () => {
  afterEach(() => void vi.useRealTimers());
  it("P11e: 16 words starting with 'and': not merged", async () => {
    const w = await researchWorld();
    await followLine(w, "and include the 1920s and the 1930s and also the great depression years and the war");
    await finish(w);
    expect(researched(w), `16 words not merged: ${JSON.stringify(researched(w))}`).toEqual([]);
  });
});

describe("P12 (fails on main): a second joining line cannot chain onto a merged question", () => {
  afterEach(() => void vi.useRealTimers());
  it("P12: first 'and include the 1920s' joins; then 'and also the 1930s' joins nothing", async () => {
    const w = await researchWorld();
    await followLine(w, "and include the 1920s");
    await finish(w);
    expect(researched(w).length, "the first joining line merged").toBe(1);
    await followLine(w, "and also the 1930s");
    await finish(w);
    expect(researched(w).length, `the second did not chain: ${JSON.stringify(researched(w))}`).toBe(1);
  });
});

// =================================================================================================================
// B4: the card, replace and add
// =================================================================================================================
const CARD = "open my notes";
/** The student's own card is up (sure), the mic Milo reopened. */
const cardWorld = async (card: Partial<{ text: string; sure: boolean; unfinished: boolean; started: number; first: number }> = {}) =>
  openWorld((w) => {
    w.pendingRef.current = { text: CARD, sure: true, needsOk: false, started: Date.now(), ...card };
  });
const cardUnchanged = (w: World, text = CARD) => {
  expect(w.pendingRef.current?.text, `the card is as shown: ${roads(w)}`).toBe(text);
  expect(w.calls("setPendingCmd"), "the card was not replaced or extended").toEqual([]);
  expect(w.calls("getRoute"), "nothing of the line was thought about").toEqual([]);
  expect(w.calls("route"), "nothing was routed").toEqual([]);
  expect(w.calls("runPending"), "nothing was run").toEqual([]);
};
/** (round 2) the card-change hint is CARD_CHANGE_HOW, and it never tells him to say "Milo" */
const cardHintShown = (w: World) => bubbles(w).includes(CARD_CHANGE_HOW) && !bubbles(w).some((b) => /milo/i.test(b)) && !said(w).some((t) => /milo/i.test(t));

describe("P13 (fails on main): a room 'actually open study' no longer replaces the student's card", () => {
  afterEach(() => void vi.useRealTimers());
  it("P13: card text unchanged, no setPendingCmd, nothing routed, the CARD_CHANGE_HOW bubble shows", async () => {
    const w = await cardWorld();
    await roomLine(w, "actually open study");
    await flush();
    cardUnchanged(w);
    expect(cardHintShown(w), `the CARD_CHANGE_HOW bubble shows (press only, no 'Milo'): ${JSON.stringify(bubbles(w))}`).toBe(true);
    expect(bbNames(w), "logged by label only").toContain("card_add_needs_name");
    expect(JSON.stringify(w.calls("bb")).toLowerCase(), "no word of the line in the log").not.toContain("study");
  });
});

describe("P14 (fails on main): a room 'tell sarah i failed' is not added to the student's card", () => {
  afterEach(() => void vi.useRealTimers());
  it("P14: card text unchanged, no setPendingCmd, nothing routed, the CARD_CHANGE_HOW bubble shows", async () => {
    const w = await cardWorld();
    await roomLine(w, "tell sarah i failed the chem exam");
    await flush();
    cardUnchanged(w);
    expect(cardHintShown(w), `the CARD_CHANGE_HOW bubble shows (press only, no 'Milo'): ${JSON.stringify(bubbles(w))}`).toBe(true);
    expect(JSON.stringify(w.calls("bb")).toLowerCase(), "no word of the line in the log").not.toContain("sarah");
  });
});

describe("P15 (PINS: passes on main on purpose): the student's own unfinished sentence still joins for a moment, and is not sure", () => {
  afterEach(() => void vi.useRealTimers());
  it("P15: a sure card that ends mid-sentence, 2 seconds old, 'my notes': joined once, the card is not sure", async () => {
    const w = await cardWorld({ text: "open the", unfinished: true, started: Date.now() - 2_000 });
    await roomLine(w, "my notes");
    await flush();
    const sets = w.calls("setPendingCmd");
    expect(sets.length, `joined once: ${roads(w)}`).toBe(1);
    expect(sets[0][0]).toBe("open the my notes");
    expect(sets[0][2], "the joined card is not sure (the room line's own trust)").toBe(false);
    expect(w.pendingRef.current?.sure, "and the card shown is not sure").toBe(false);
  });
});

describe("P15b to P15d (fail on main): the rest-of-sentence join needs a sure, unfinished card under 8 seconds old", () => {
  afterEach(() => void vi.useRealTimers());
  it("P15b: the same card 9 seconds old: not joined, the CARD_CHANGE_HOW bubble shows", async () => {
    const w = await cardWorld({ text: "open the", unfinished: true, started: Date.now() - 9_000 });
    await roomLine(w, "my notes");
    await flush();
    cardUnchanged(w, "open the");
    expect(cardHintShown(w), `bubble: ${JSON.stringify(bubbles(w))}`).toBe(true);
  });
  it("P15c: a card that is finished (not unfinished), 2 seconds old: a room line is not added", async () => {
    const w = await cardWorld({ text: CARD, unfinished: false, started: Date.now() - 2_000 });
    await roomLine(w, "and my mail");
    await flush();
    cardUnchanged(w);
    expect(cardHintShown(w), `bubble: ${JSON.stringify(bubbles(w))}`).toBe(true);
  });
  it("P15d: an unfinished card that is not the student's own (not sure), 2 seconds old: a room line is not added", async () => {
    const w = await cardWorld({ text: "open the", sure: false, unfinished: true, started: Date.now() - 2_000 });
    await roomLine(w, "my notes");
    await flush();
    cardUnchanged(w, "open the");
    expect(cardHintShown(w), `bubble: ${JSON.stringify(bubbles(w))}`).toBe(true);
  });
});

describe("P16 (PINS: passes on main on purpose): the student's press, then a correction, replaces the card", () => {
  afterEach(() => void vi.useRealTimers());
  it("P16: press, 'no, I meant open the dictionary': the card is replaced, sure", async () => {
    const w = await cardWorld();
    await pttLine(w, "no, I meant open the dictionary");
    await flush();
    const sets = w.calls("setPendingCmd");
    expect(sets.length, `replaced once: ${roads(w)}`).toBe(1);
    expect(sets[0][0]).toBe("open the dictionary");
    expect(sets[0][2], "the student's own line: sure").toBe(true);
    expect(w.pendingRef.current?.text).toBe("open the dictionary");
  });
  it("P16b (PINS): press, 'and my mail' adds to the card; a room 'cancel' / 'no' still cancels", async () => {
    {
      const w = await cardWorld();
      await pttLine(w, "and my mail");
      await flush();
      expect(w.calls("setPendingCmd").map((a) => a[0])).toEqual(["open my notes and my mail"]);
      vi.useRealTimers();
    }
    {
      const w = await cardWorld();
      await roomLine(w, "no");
      await flush();
      expect(w.calls("cancelPending").length, "a no-press 'no' cancels the card").toBe(1);
      expect(w.pendingRef.current).toBeNull();
    }
  });
});

describe("P17 (PINS: passes on main on purpose): a room 'go' on the student's sure card runs it", () => {
  afterEach(() => void vi.useRealTimers());
  it("P17: 'go': the card runs as shown, sure", async () => {
    const w = await cardWorld();
    await roomLine(w, "go");
    await flush();
    expect(w.calls("card_run"), `the card ran: ${roads(w)}`).toEqual([[CARD, true]]);
    expect(w.calls("setPendingCmd")).toEqual([]);
  });
});

// =================================================================================================================
// B5: googleVoice (the draft waiting to send, the event waiting to add)
// =================================================================================================================
const draftWorld = async (kind: "send" | "event" = "send") =>
  openWorld((w) => {
    w.env.pendingGoogle.current = kind === "send" ? { kind: "send", draftId: "draft-1", at: Date.now() } : { kind: "event", ev: { title: "Dinner" }, at: Date.now() };
    w.env.answerUntil.current = Date.now() + 60_000;
  });

describe("P18 (fails on main): a Gmail draft waiting, a no-name 'yes' does not send it", () => {
  afterEach(() => void vi.useRealTimers());
  it("P18: 'yes' (no press, no name): google.send is not called, he says how, the draft is still waiting", async () => {
    const w = await draftWorld();
    await roomLine(w, "yes");
    await finish(w);
    expect(w.calls("google_send"), `the email was not sent by a room yes: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((s) => s === GOOGLE_YES_HOW), "he says how to send it").toEqual([GOOGLE_YES_HOW]);
    expect(w.env.pendingGoogle.current, "the draft is still waiting for a real yes").not.toBeNull();
  });
  it("P18b: a calendar event waiting, a no-name 'yes': the event is not added", async () => {
    const w = await draftWorld("event");
    await roomLine(w, "yes");
    await finish(w);
    expect(w.calls("google_event_add"), `not added: ${roads(w)}`).toEqual([]);
    expect(w.env.pendingGoogle.current).not.toBeNull();
  });
  it("P18c (PINS): the student's press, then 'yes': google.send once, with the draft", async () => {
    const w = await draftWorld();
    await pttLine(w, "yes");
    await finish(w);
    expect(w.calls("google_send"), `sent once: ${roads(w)}`).toEqual([["draft-1"]]);
    expect(said(w)).not.toContain(GOOGLE_YES_HOW);
  });
  it("P18d (PINS): a no-name 'no' still cancels, and nothing is sent", async () => {
    const w = await draftWorld();
    await roomLine(w, "no");
    await finish(w);
    expect(w.calls("google_send")).toEqual([]);
    expect(w.env.pendingGoogle.current, "cancelled").toBeNull();
    expect(said(w).some((s) => /won't send it/.test(s)), `his cancel line: ${JSON.stringify(said(w))}`).toBe(true);
  });
});

// =================================================================================================================
// B6: the paper review accept
// =================================================================================================================
const paperWorld = async () =>
  openWorld((w) => {
    w.env.paperRef.current = { phase: "review" };
  });

describe("P19 (fails on main): the paper review is up, a no-name 'yes' does not write into the student's paper", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["yes", "looks good", "accept"])("P19: '%s' (no press, no name): paperAccept is not called", async (line) => {
    const w = await paperWorld();
    await roomLine(w, line);
    await finish(w);
    expect(w.calls("paperAccept"), `the paper was not written by a room line: ${roads(w)}`).toEqual([]);
  });
  it("P19b (PINS): the student's press, then 'yes': paperAccept once", async () => {
    const w = await paperWorld();
    await pttLine(w, "yes");
    await finish(w);
    expect(w.calls("paperAccept").length, `accepted once: ${roads(w)}`).toBe(1);
  });
});

// =================================================================================================================
// ROUND 2 (/home/claude/privacy/B-ROUND2.md). The rule that decides every item: fail closed. A line that is not surely
// the student's (no press, no name heard on THIS line by the on-Mac check) never starts, sends, approves, accepts,
// exports, picks or runs anything. It may cancel (the whole line is a bare "no" / "cancel" / "stop") and may get ONE
// short hint. KEY FACT: on a mic Milo opened himself, a spoken "Milo" does not make a line sure, so no hint may tell the
// student to say "Milo": press or tap only. Each test fails by its OUTCOME recorder on 25119a0 (a doItForMe, a
// google.send, a jobResume, a runTask, a paperExport, ... was called), never by a missing helper.
// =================================================================================================================
const noMilo = (w: World) => {
  const all = [...said(w), ...bubbles(w)];
  expect(all.filter((t) => /milo/i.test(t)), `no hint tells him to say "Milo": ${JSON.stringify(all)}`).toEqual([]);
};
/** A recorder for something App owns that costs or changes something: it logs as `what`, so a test reads the outcome. */
const recorder = (w: World, what: string, ret?: (...a: unknown[]) => unknown) => (...args: unknown[]) => {
  w.log.push({ what, args });
  return ret ? ret(...args) : undefined;
};
const milo = (w: World, path: RegExp) => w.log.filter((l) => l.what === "milo" && path.test(String(l.args[0])));
/** The line did not fall on to the router or the chat (askStream / ask / route). */
const notRoutedOn = (w: World) => {
  expect(w.calls("getRoute"), `the router was not asked: ${roads(w)}`).toEqual([]);
  expect(w.calls("ai_route"), "the AI router was not asked").toEqual([]);
  expect(milo(w, /^milo\.(ask|askStream|chat)$/), `the chat was not asked: ${roads(w)}`).toEqual([]);
};
/** Two lines in a row run two cards: App's retry check (isFrustrated, which reads a `words` helper this harness cannot
 *  load) is out of the picture, so the second line is the only thing under test. */
const noRetryCheck = (w: World) => void (w.env.lastTry = { current: null });
const REAL_FN = (name: string) => {
  const d = declOf(name);
  if (!d) throw new Error(`App.tsx: const ${name} not found`);
  return d.replace(new RegExp(`^const ${name} = `), "").replace(/;\s*$/, "");
};

// ---- R1 (blocker): a spoken pick of Milo's buttons needs a sure line --------------------------------------------------
/** The full offer is up WITH its three buttons on screen (as chooseHow sets them), the mic reopened. App's own chooseHow
 *  makes the offer and the buttons; chipsRef holds what setOffer was given (App's effect does that in the app). */
const chipsWorld = async () => {
  await loadFor(REAL_FN("chooseHow"));
  return openWorld((w) => {
    w.env.chipsRef = { current: null };
    (evalApp(REAL_FN("chooseHow"), w.env, w.missing) as (i: unknown, spoken?: boolean) => void)(ITEM, false);
    w.env.chipsRef.current = w.calls("setOffer").at(-1)![0];
    w.env.answerUntil.current = Date.now() + 60_000;
  });
};
const offerStillOpen = (w: World) => {
  expect(w.env.offerRef.current, `the offer is still open: ${roads(w)}`).not.toBeNull();
  expect(w.env.chipsRef.current, "his buttons are still on screen").not.toBeNull();
  expect(w.calls("setOffer").filter((a) => a[0] === null), "the buttons were not dropped").toEqual([]);
};

describe("P20 (fails on 25119a0, R1): the buttons are up, the mic reopened: a room 'two' / 'second one' picks nothing and drops nothing", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["two", "second one", "the second one"])("P20: room '%s': doItForMe is not called, the offer and buttons stay, no new speech", async (line) => {
    const w = await chipsWorld();
    await roomLine(w, line);
    await finish(w);
    expect(w.calls("doItForMe"), `a room line picked 'Do it for me': ${roads(w)}`).toEqual([]);
    expect(w.calls("startHomework"), "and not 'Help me do it'").toEqual([]);
    expect(w.calls("teachFirst"), "and not 'Teach me first'").toEqual([]);
    offerStillOpen(w);
    expect(said(w), "no new speech").toEqual([]);
    expect(bubbles(w).filter((b) => b !== "").length, `one bubble at most: ${JSON.stringify(bubbles(w))}`).toBeLessThanOrEqual(1);
    noMilo(w);
  });
  it("P20b: another chip (a router 'ask' button with a command): a room 'the first one' routes that command to nothing", async () => {
    const w = await openWorld((x) => {
      x.env.chipsRef = { current: { seen: "which one", options: [{ label: "Quiz me on bio", say: "quiz me on bio" }, { label: "Open my notes", say: "open my notes" }] } };
    });
    await roomLine(w, "the first one");
    await finish(w);
    expect(w.calls("route").filter((a) => a[0] === "quiz me on bio"), `the command of a button was run by a room line: ${roads(w)}`).toEqual([]);
    expect(w.calls("setOffer").filter((a) => a[0] === null), "the buttons were not dropped").toEqual([]);
    expect(w.env.chipsRef.current, "his buttons are still on screen").not.toBeNull();
  });
  it.each([
    ["two", "doItForMe", 1],
    ["second one", "doItForMe", 1],
    ["the second one", "doItForMe", 1],
    ["one", "startHomework", 1],
    ["three", "teachFirst", 1],
  ] as [string, string, number][])("P20c (PINS): the student's press, then '%s': %s once", async (line, fn, n) => {
    const w = await chipsWorld();
    await pttLine(w, line);
    await finish(w);
    expect(w.calls(fn).length, `${fn} once: ${roads(w)}`).toBe(n);
    if (fn === "doItForMe") expect(w.calls("doItForMe")[0][0]).toEqual(ITEM);
  });
});

// ---- R2: the wording says press or tap only, never "Milo" ------------------------------------------------------------
describe("P21 (fails on 25119a0, R2): every how-line says press or tap only, and the answer pill says to press", () => {
  afterEach(() => void vi.useRealTimers());
  it("P21: the strings, as the brief gives them, are what he says in the four places (and none holds 'Milo')", async () => {
    const lines = [TASK_YES_HOW, DO_NEEDS_PRESS_TEXT, GOOGLE_YES_HOW, CARD_CHANGE_HOW];
    expect(lines).toEqual([
      "To go ahead, press the mic and say yes.",
      "To have me do it, tap Do it for me, or press the mic and say do it for me.",
      "To do that, press the mic and say yes.",
      "To change it, press the mic and say it.",
    ]);
    {
      const w = await openWorld((x) => askTask(x));
      await roomLine(w, "yes");
      await finish(w);
      expect(said(w)).toContain(TASK_YES_HOW);
      noMilo(w);
      vi.useRealTimers();
    }
    {
      const w = await offerWorld("full");
      await roomLine(w, "do it for me");
      await finish(w);
      expect(said(w)).toContain(DO_NEEDS_PRESS_TEXT);
      noMilo(w);
      vi.useRealTimers();
    }
    {
      const w = await draftWorld();
      await roomLine(w, "yes");
      await finish(w);
      expect(said(w)).toContain(GOOGLE_YES_HOW);
      noMilo(w);
      vi.useRealTimers();
    }
    {
      const w = await cardWorld();
      await roomLine(w, "tell sarah i failed the chem exam");
      await flush();
      expect(bubbles(w)).toContain(CARD_CHANGE_HOW);
      noMilo(w);
    }
  });
  it("P21b: the answer pill (waitForAnswer's default hint) says 'press the mic and say yes or no', not 'say yes or no'", async () => {
    await loadFor(REAL_FN("waitForAnswer"));
    const w = await openWorld((x) => {
      x.env.setAnswering = recorder(x, "setAnswering");
    });
    (evalApp(REAL_FN("waitForAnswer"), w.env, w.missing) as (hint?: string) => void)();
    expect(w.calls("setAnswering"), `the pill hint: ${JSON.stringify(w.calls("setAnswering"))}`).toEqual([["press the mic and say yes or no"]]);
  });
  it("P21c: the task ask no longer says 'ding, then just say yes' (a plain yes with no press no longer works for a task ask)", () => {
    expect(APP, "the comment at the task ask still tells him to just say yes").not.toMatch(/ding, then just say yes/);
    expect(APP, "no how-line constant tells him to say Milo").not.toMatch(/const (?:TASK_YES_HOW|GOOGLE_YES_HOW|CARD_CHANGE_HOW|DO_NEEDS_PRESS) = "[^"]*Milo/);
  });
});

// ---- R3: B2 and B5 say it ONCE per ask, then only the bubble; a new offer / draft starts over -------------------------
describe("P22 (fails on 25119a0, R3): the B2 and B5 lines are spoken once per offer / draft, then only a bubble", () => {
  afterEach(() => void vi.useRealTimers());
  it("P22: B2: a room 'do it for me' twice: said once, the second only a bubble; a new offer says it again", async () => {
    await loadFor(REAL_FN("chooseHow"));
    const w = await offerWorld("full");
    noRetryCheck(w);
    await roomLine(w, "do it for me");
    await finishNext(w);
    // (counted by what the line starts with, so this test is about "once", and P21 is about the words)
    const how = () => said(w).filter((s) => /^To have me do it/.test(s));
    expect(how().length, `he says how once: ${roads(w)}`).toBe(1);
    w.env.lastTry.current = null;
    await reopenMic(w);
    await roomLine(w, "do it for me", 1);
    await finishNext(w);
    expect(how().length, "the second line is not said again").toBe(1);
    expect(bubbles(w), "the second shows it as a bubble").toContain(how()[0]);
    expect(w.calls("doItForMe"), "still nothing started").toEqual([]);
    expect(w.env.offerRef.current, "the offer stays").not.toBeNull();
    // a NEW offer (App's own chooseHow): the flag is reset, he says it once more
    (evalApp(REAL_FN("chooseHow"), w.env, w.missing) as (i: unknown, spoken?: boolean) => void)({ title: "Quiz 3", course: "BIOL 10003", due: "Monday" }, false);
    w.env.lastTry.current = null;
    await reopenMic(w);
    await roomLine(w, "do it for me", 2);
    await finishNext(w);
    expect(how().length, "a new offer says it once more").toBe(2);
    noMilo(w);
  });
  it("P22b: B5: a room 'yes' twice with a draft waiting: said once, the second only a bubble; a new draft says it again", async () => {
    const w = await draftWorld();
    noRetryCheck(w);
    await loadFor(`${REAL_FN("startDraft")}\n${REAL_FN("waitForAnswer")}`);
    w.env.setAnswering = recorder(w, "setAnswering");
    (w.env.window.milo as { google: Record<string, unknown> }).google.draft = recorder(w, "google_draft", async () => ({ ok: true, draftId: "draft-2", text: "Here is the draft." }));
    await roomLine(w, "yes");
    await finishNext(w);
    const how = () => said(w).filter((s) => /^To (send it|do that)/.test(s));
    expect(how().length, `he says how once: ${roads(w)}`).toBe(1);
    w.env.lastTry.current = null;
    await reopenMic(w);
    await roomLine(w, "yes", 1);
    await finishNext(w);
    expect(how().length, "the second 'yes' is not said again").toBe(1);
    expect(bubbles(w), "the second shows it as a bubble").toContain(how()[0]);
    expect(w.calls("google_send"), "nothing sent").toEqual([]);
    // a NEW draft (App's own startDraft): the flag is reset
    (evalApp(REAL_FN("startDraft"), w.env, w.missing) as (r: string) => void)("email bob about friday");
    await flush();
    expect(w.env.pendingGoogle.current, "the new draft is waiting").toMatchObject({ draftId: "draft-2" });
    w.env.lastTry.current = null;
    await reopenMic(w);
    await roomLine(w, "yes", 2);
    await finishNext(w);
    expect(how().length, "a new draft says it once more").toBe(2);
    expect(w.calls("google_send"), "still nothing sent").toEqual([]);
    noMilo(w);
  });
});

// ---- R4: B6, a no-name 'yes' with the paper review up: a bubble, then STOP ---------------------------------------------
// (part C, C10: the paper review line, reworded on purpose)
const PAPER_HOW = "Press Accept, or press the mic and say it.";
describe("P23 (fails on 25119a0, R4): the paper review is up, a no-name 'yes' / 'accept': the bubble, and nothing else happens", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["yes", "accept", "looks good"])("P23: room '%s': paperAccept not called, the bubble shows, the line is not routed on to the router or the chat", async (line) => {
    const w = await paperWorld();
    // (part A, deliberate: Milo, is said on purpose. On the reopened mic part A's gate drops a no-name line before this road, so the guard under test is reached only by a line that has the name but is still not sure: saying Milo never makes a line sure on this mic)
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(w.calls("paperAccept"), `not accepted: ${roads(w)}`).toEqual([]);
    expect([...said(w), ...bubbles(w)], `the line shows or is said: ${JSON.stringify(bubbles(w))}`).toContain(PAPER_HOW);
    notRoutedOn(w);
    expect(w.env.paperRef.current, "the review is still up").toEqual({ phase: "review" });
    noMilo(w);
  });
  it("P23b (PINS): the student's press, then 'yes': paperAccept once, no hint", async () => {
    const w = await paperWorld();
    await pttLine(w, "yes");
    await finish(w);
    expect(w.calls("paperAccept").length, `accepted once: ${roads(w)}`).toBe(1);
    expect(bubbles(w)).not.toContain(PAPER_HOW);
  });
});

// ---- R5: startResearch uses the line's OWN sure, never the live turnTrusted read after the router await ------------------
describe("P24 (fails on 25119a0, R5): a research question carries its own line's trust, not what turnTrusted says after the router await", () => {
  afterEach(() => void vi.useRealTimers());
  const researchAfterRouter = async (press: boolean, liveAfter: boolean) => {
    const w = await openWorld();
    const d = deferred<unknown>();
    w.env.getRoute = (...a: unknown[]) => (w.log.push({ what: "getRoute", args: a }), d.p);
    // (part A, deliberate: Milo, is said on purpose. On the reopened mic part A's gate drops a no-name line before this road, so the guard under test is reached only by a line that has the name but is still not sure: saying Milo never makes a line sure on this mic)
    await (press ? pttLine : roomLine)(w, press ? "look up who won the 1920 election" : "Milo, look up who won the 1920 election");
    await finish(w);
    expect(w.calls("getRoute").length, `the router is thinking: ${roads(w)}`).toBe(1);
    w.env.turnTrusted.current = liveAfter; // (another line was accepted while the router thought)
    d.res({ kind: "research", question: RQ });
    await finish(w);
    return w;
  };
  it("P24: a room line's question, while the router thinks a press makes the live trust true: researchStart.sure is false", async () => {
    const w = await researchAfterRouter(false, true);
    expect(w.env.researchStart.current, `the research started: ${roads(w)}`).not.toBeNull();
    expect(w.env.researchStart.current.sure, "the room line's question is not the student's own").toBe(false);
  });
  it("P24b: the student's own question, while the router thinks a room line makes the live trust false: researchStart.sure is true", async () => {
    const w = await researchAfterRouter(true, false);
    expect(w.env.researchStart.current, `the research started: ${roads(w)}`).not.toBeNull();
    expect(w.env.researchStart.current.sure, "the student's own question stays his own").toBe(true);
  });
});

// ---- R6: an expired ask: a sure 'yes' says so, once ----------------------------------------------------------------------
const TIMED_OUT = "That question timed out. Tell me again what you want.";
describe("P25 (fails on 25119a0, R6): a sure 'yes' after the 2 minute expiry says the question timed out, once", () => {
  afterEach(() => void vi.useRealTimers());
  it.each([3 * MIN, 121_000])("P25: press, 'yes' %i ms after the ask: he says the timeout line once, nothing runs, the 'yes' is not sent on to the router or the chat", async (age) => {
    const w = await openWorld((x) => askTask(x, age));
    await pttLine(w, "yes");
    await finish(w);
    expect(said(w).filter((s) => s === TIMED_OUT), `the timeout line is spoken once: ${roads(w)}`).toEqual([TIMED_OUT]);
    expect(ran(w), "nothing runs").toEqual([]);
    notRoutedOn(w);
    noMilo(w);
  });
  it("P25b (PINS): the same press 100 seconds after the ask: the task runs, and he does not say it timed out", async () => {
    const w = await openWorld((x) => askTask(x, 100_000));
    await pttLine(w, "yes");
    await finish(w);
    expect(ran(w).length, `runTask once: ${roads(w)}`).toBe(1);
    expect(said(w)).not.toContain(TIMED_OUT);
  });
});

// ---- R3-2: the lapsed ask ages out, and does not take a yes another consumer owns ----------------------------------------
describe("P25c (fails on 784874f, R3-2): the timeout line is for a yes soon after the lapse, and never for a yes the radar card owns", () => {
  afterEach(() => void vi.useRealTimers());
  /** The ask lapsed (App notices it on the next look: taskAsked, as every line does), then `laterMs` pass. */
  const lapsedWorld = async (laterMs: number, radar: boolean) => {
    const w = await openWorld((x) => askTask(x, 150_000));
    w.env.startFromRadar = recorder(w, "startFromRadar");
    noRetryCheck(w);
    expect(evalApp("taskAsked()", w.env, w.missing), "the ask has lapsed").toBe(false);
    vi.advanceTimersByTime(laterMs);
    if (radar) w.env.radarViewRef.current = { rows: [] };
    await reopenMic(w);
    return w;
  };
  it("P25c: 40 minutes after the lapse, with the radar card up, a pressed 'yes' starts the radar and he does NOT say the timeout line", async () => {
    const w = await lapsedWorld(40 * MIN, true);
    await pttLine(w, "yes");
    await finish(w);
    expect(w.calls("startFromRadar").length, `the radar started: ${roads(w)}`).toBe(1);
    expect(said(w), "the timeout line is not said").not.toContain(TIMED_OUT);
  });
  it("P25c2: 40 minutes after the lapse, no radar card: a pressed 'yes' does not say the timeout line (it is not about that ask any more)", async () => {
    const w = await lapsedWorld(40 * MIN, false);
    await pttLine(w, "yes");
    await finish(w);
    expect(said(w), "the timeout line is not said").not.toContain(TIMED_OUT);
  });
  it("P25c3: 3 minutes after the lapse, with the radar card up, a pressed 'yes' starts the radar, not the timeout line (another yes consumer owns the line)", async () => {
    const w = await lapsedWorld(3 * MIN, true);
    await pttLine(w, "yes");
    await finish(w);
    expect(w.calls("startFromRadar").length, `the radar started: ${roads(w)}`).toBe(1);
    expect(said(w), "the timeout line is not said").not.toContain(TIMED_OUT);
  });
  it("P25d (PINS): 3 minutes after the lapse, no other consumer: a pressed 'yes' says the timeout line once, and a second 'yes' does not say it again", async () => {
    const w = await lapsedWorld(3 * MIN, false);
    await pttLine(w, "yes");
    await finishNext(w);
    expect(said(w).filter((s) => s === TIMED_OUT), `once: ${roads(w)}`).toEqual([TIMED_OUT]);
    expect(ran(w), "nothing runs").toEqual([]);
    w.env.lastTry.current = null;
    await reopenMic(w);
    await pttLine(w, "yes", 1);
    await finishNext(w);
    expect(said(w).filter((s) => s === TIMED_OUT).length, "not said again").toBe(1);
  });
});

// ---- R7: B4, an unsure line that only STARTS with no / stop / cancel is not a cancel -------------------------------------
// (round 3, R3-1: DELIBERATE CHANGE of P26. Round 2 pinned "an unsure line that starts with a cancel word only gets a hint
// and the card stays". Probed: the card then RAN on its countdown. Cancel is the safe direction, so an unsure line that
// STARTS with a cancel word cancels the card, and what follows the cancel word is never used: not replaced, not added,
// not run, not routed. Unsure lines that are not cancels still change nothing, and get the hint (P13 to P15d).)
const CANCEL_LINES = ["no stop", "stop it", "no no", "no wait", "stop stop", "no, stop.", "stop that", "nope stop", "no thanks", "no please stop"];
const cancelledNeverReplaced = async (line: string) => {
  const w = await cardWorld();
  await roomLine(w, line);
  await finish(w); // (the card's countdown runs here: a card that was not cancelled would run now)
  expect(w.calls("cancelPending").length, `an unsure '${line}' cancels the card: ${roads(w)}`).toBe(1);
  expect(w.pendingRef.current, "the card is gone").toBeNull();
  expect(w.calls("setPendingCmd"), "nothing was put in its place, and nothing was added to it").toEqual([]);
  expect(w.calls("card_run"), "the card never ran").toEqual([]);
  expect(ran(w), "no task ran").toEqual([]);
  expect(w.calls("runPending"), "nothing was run").toEqual([]);
  expect(w.calls("getRoute"), "the words after the cancel word were not thought about").toEqual([]);
  expect(w.calls("route").map((a) => String(a[0])), `nothing was routed: ${roads(w)}`).toEqual([]);
  expect(said(w), "no new speech").toEqual([]);
  noMilo(w);
};
describe("P26 (fails on 784874f, R3-1): an unsure line that starts with a cancel word CANCELS the card and never replaces or extends it", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["no, I meant open the dictionary", "stop the card and email bob", "cancel that and tell sarah i failed", "no wait open study instead"])("P26: room '%s': the card is cancelled, the text after the cancel word is never used", async (line) => {
    const w = await cardWorld();
    await roomLine(w, line);
    await finish(w);
    expect(w.calls("cancelPending").length, `cancelled: ${roads(w)}`).toBe(1);
    expect(w.pendingRef.current, "the card is gone").toBeNull();
    expect(w.calls("setPendingCmd"), "not replaced, not extended").toEqual([]);
    expect(w.calls("card_run"), "never ran").toEqual([]);
    expect(w.calls("getRoute"), "the replacement was never thought about").toEqual([]);
    expect(w.calls("route").map((a) => String(a[0])), "nor routed").toEqual([]);
    expect(said(w), "no new speech").toEqual([]);
  });
  it.each(CANCEL_LINES)("P26a: room '%s' cancels (main's cancel words): the card does not run on its countdown", cancelledNeverReplaced);
  it.each(["no", "cancel", "stop", "nope", "never mind"])("P26b (PINS): a whole-line bare room '%s' still cancels (the safe direction)", async (line) => {
    const w = await cardWorld();
    await roomLine(w, line);
    await flush();
    expect(w.calls("cancelPending").length, `cancelled: ${roads(w)}`).toBe(1);
    expect(w.pendingRef.current).toBeNull();
  });
  it("P26c (PINS, P16): the student's press, then 'no, I meant open the dictionary' still REPLACES the card, sure", async () => {
    const w = await cardWorld();
    await pttLine(w, "no, I meant open the dictionary");
    await flush();
    expect(w.calls("cancelPending"), "a press replaces, it does not cancel").toEqual([]);
    expect(w.calls("setPendingCmd").map((a) => [a[0], !!a[2]])).toEqual([["open the dictionary", true]]);
    expect(w.pendingRef.current?.text).toBe("open the dictionary");
  });
});

// ---- B7 to B10: the same class: an unsure line that changes state -------------------------------------------------------
const BLOCKED = { task: "Open my D2L and look at the quiz", at: 0 };
const blockedWorld = async () =>
  openWorld((w) => {
    w.env.blockedTask = { current: { ...BLOCKED, at: Date.now() - 60_000 } };
  });
describe("P27 (fails on 25119a0, B7): a task stopped at a sign-in: a room 'ok' / 'done' / 'got it' does not run it again", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["ok", "done", "got it", "okay", "all set"])("P27: room '%s': runTask is not called, the task stays blocked, at most one hint", async (line) => {
    const w = await blockedWorld();
    await roomLine(w, line);
    await finish(w);
    expect(ran(w), `a room line restarted the blocked task: ${roads(w)}`).toEqual([]);
    expect(w.env.blockedTask.current, "still waiting for the student to sign in").not.toBeNull();
    expect(said(w).length, "no more than one hint").toBeLessThanOrEqual(1);
    noMilo(w);
  });
  it("P27c (PINS): room 'ok': the one bubble says to press and say you're in", async () => {
    const w = await blockedWorld();
    // (part A, deliberate: Milo, is said on purpose. On the reopened mic part A's gate drops a no-name line before this road, so the guard under test is reached only by a line that has the name but is still not sure: saying Milo never makes a line sure on this mic)
    await roomLine(w, "Milo, ok");
    await finish(w);
    expect(bubbles(w)).toContain("To pick it back up, press the mic and say you're in.");
    // (part A round 2, R2-6c, deliberate and stronger: the bubble alone is not "nothing ran")
    expect(ran(w), `nothing ran: ${roads(w)}`).toEqual([]);
    expect(w.env.blockedTask.current, "the task is still blocked").not.toBeNull();
    expect(said(w), "bubble only, no speech").toEqual([]);
  });
  it("P27b (PINS): the student's press, then 'ok': the blocked task runs once", async () => {
    const w = await blockedWorld();
    await pttLine(w, "ok");
    await finish(w);
    expect(ran(w).length, `runTask once: ${roads(w)}`).toBe(1);
    expect(String(ran(w)[0][0])).toContain("D2L");
    expect(w.env.blockedTask.current, "no longer blocked").toBeNull();
  });
});

const needsYouWorld = async () =>
  openWorld((w) => {
    w.env.jobRef = { current: { status: "needs_you", steps: [], updatedAt: Date.now() } };
  });
const resumed = (w: World) => milo(w, /^milo\.jobResume$/);
describe("P28 (fails on 25119a0, B8): a job waiting on the student: a room 'yes' / 'ok sure' / 'submit it' does not resume it", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["yes", "ok sure", "submit it", "go ahead", "turn it in"])("P28: room '%s': jobResume is not called", async (line) => {
    const w = await needsYouWorld();
    await roomLine(w, line);
    await finish(w);
    expect(resumed(w), `a room line approved the job: ${roads(w)}`).toEqual([]);
    expect(said(w).length, "no more than one hint").toBeLessThanOrEqual(1);
    noMilo(w);
  });
  it("P28b (PINS): the student's press, then 'yes': jobResume(true) once", async () => {
    const w = await needsYouWorld();
    await pttLine(w, "yes");
    await finish(w);
    expect(resumed(w).map((l) => l.args.slice(1)), `resumed once: ${roads(w)}`).toEqual([[true]]);
  });
});

// ---- R3-3, B11: the job's resume words need a press too ------------------------------------------------------------------
const RESUME_HOW = "To pick it back up, press the mic and say it.";
const jobStateWorld = async (status: string) =>
  openWorld((w) => {
    w.env.jobRef = { current: { status, steps: [], updatedAt: Date.now() } };
  });
describe("P28c (fails on 784874f, R3-3 / B11): a job that stopped, paused, is stuck or needs the student: a room 'keep going' / 'continue' / 'try again' does not resume it", () => {
  afterEach(() => void vi.useRealTimers());
  const STATES = ["stopped", "paused", "stuck", "needs_you"];
  const WORDS = ["keep going", "continue", "try again", "go on", "finish it", "resume"];
  const cases = STATES.flatMap((st) => WORDS.map((wd) => [st, wd] as [string, string]));
  it.each(cases)("P28c: job %s, room '%s': jobResume is not called, the job is kept, the one bubble shows", async (status, line) => {
    const w = await jobStateWorld(status);
    // (part A, deliberate: Milo, is said on purpose. On the reopened mic part A's gate drops a no-name line before this road, so the guard under test is reached only by a line that has the name but is still not sure: saying Milo never makes a line sure on this mic)
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(resumed(w), `a room line resumed the ${status} job: ${roads(w)}`).toEqual([]);
    expect(milo(w, /^milo\.jobStop$/), "and did not stop it").toEqual([]);
    expect(w.env.jobRef.current.status, "the job state is kept").toBe(status);
    expect(bubbles(w), `the hint shows: ${JSON.stringify(bubbles(w))}`).toContain(RESUME_HOW);
    expect(said(w), "bubble only, no speech").toEqual([]);
    noMilo(w);
  });
  it.each(cases)("P28d (PINS): job %s, the student's press, then '%s': jobResume(false) once", async (status, line) => {
    const w = await jobStateWorld(status);
    await pttLine(w, line);
    await finish(w);
    expect(resumed(w).map((l) => l.args.slice(1)), `resumed once: ${roads(w)}`).toEqual([[false]]);
    expect(bubbles(w)).not.toContain(RESUME_HOW);
  });
  it.each(["yes", "ok sure"])("P28e (PINS): job needs_you, room '%s': the hint is TASK_YES_HOW (a press then 'yes' works: P28b)", async (line) => {
    const w = await needsYouWorld();
    // (part A, deliberate: Milo, is said on purpose. On the reopened mic part A's gate drops a no-name line before this road, so the guard under test is reached only by a line that has the name but is still not sure: saying Milo never makes a line sure on this mic)
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(bubbles(w)).toContain(TASK_YES_HOW);
    // (part A round 2, R2-6c, deliberate and stronger: the bubble alone is not "nothing ran")
    expect(resumed(w), `the job was not resumed: ${roads(w)}`).toEqual([]);
    expect(milo(w, /^milo\.jobStop$/), "and not stopped").toEqual([]);
    expect(ran(w), "no task ran").toEqual([]);
    expect(w.env.jobRef.current.status, "the job is as it was").toBe("needs_you");
    expect(said(w), "bubble only, no speech").toEqual([]);
  });
});

const addrWorld = async () =>
  openWorld((w) => {
    w.env.pendingAddr = { current: { request: "email my professor about the extension", name: "my professor", at: Date.now() } };
    (w.env.window.milo as { google: Record<string, unknown> }).google.draft = recorder(w, "google_draft", async () => ({ ok: false, text: "I couldn't write it." }));
  });
describe("P29 (fails on 25119a0, B9): a draft waits for an email address: a room line is not taken as the address", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["bob at gmail dot com", "send it to evil at example dot com"])("P29: room '%s': no draft is written, the address is still wanted", async (line) => {
    const w = await addrWorld();
    await roomLine(w, line);
    await finish(w);
    expect(w.calls("google_draft"), `a room line became the address: ${roads(w)}`).toEqual([]);
    expect(w.env.pendingAddr.current, "still waiting for the address").not.toBeNull();
    expect(said(w).length, "no more than one hint").toBeLessThanOrEqual(1);
    noMilo(w);
  });
  it("P29b (PINS): the student's press, then the address: the draft is written once, to that address", async () => {
    const w = await addrWorld();
    await pttLine(w, "bob at gmail dot com");
    await finish(w);
    expect(w.calls("google_draft").length, `drafted once: ${roads(w)}`).toBe(1);
    expect(String(w.calls("google_draft")[0][0])).toContain("bob@gmail.com");
  });
});

const reviewWorld = async () =>
  openWorld((w) => {
    w.env.paperRef.current = { phase: "review" };
    w.env.paperExport = recorder(w, "paperExport", async () => {});
    w.env.setPaper = recorder(w, "setPaper");
  });
describe("P30 (fails on 25119a0, B10): the paper review is up: a no-name 'save it to word' / 'export to google' exports nothing, a no-name 'no ...' closes nothing", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["save it to word", "export it to word", "export to google", "make it a google doc"])("P30: room '%s': paperExport is not called, paperAccept is not called", async (line) => {
    const w = await reviewWorld();
    await roomLine(w, line);
    await finish(w);
    expect(w.calls("paperExport"), `a room line exported the paper: ${roads(w)}`).toEqual([]);
    expect(w.calls("paperAccept"), "and did not accept it").toEqual([]);
    noMilo(w);
  });
  it.each(["no wait add a conclusion", "close it save it to word", "never mind keep the intro", "stop and add a conclusion"])("P30b: room '%s' (not the whole line a bare 'no'): the review is not closed", async (line) => {
    const w = await reviewWorld();
    await roomLine(w, line);
    await finish(w);
    expect(w.calls("setPaper").filter((a) => a[0] === null), `a room line closed the review: ${roads(w)}`).toEqual([]);
    expect(w.calls("paperExport"), "nothing exported").toEqual([]);
    expect(w.env.paperRef.current, "the review is still up").toEqual({ phase: "review" });
  });
  it("P30c (PINS): the student's press, then 'export it to word' / 'export to google': paperExport once each", async () => {
    {
      const w = await reviewWorld();
      await pttLine(w, "export it to word");
      await finish(w);
      expect(w.calls("paperExport"), `exported once: ${roads(w)}`).toEqual([["word"]]);
      vi.useRealTimers();
    }
    {
      const w = await reviewWorld();
      await pttLine(w, "export to google");
      await finish(w);
      expect(w.calls("paperExport"), `exported once: ${roads(w)}`).toEqual([["google"]]);
    }
  });
});

// =================================================================================================================
// PART A ROUND 2, R2-6 (c): the part B guards, pinned both ways. The no-name tests above now stop at part A's gate (a no-name
// line on the reopened mic is dropped before the guard is reached). The same safety cases are run again with "Milo, " in
// front: the line passes the gate (it is addressed) but is still not sure on this mic, so the part B guard decides.
// =================================================================================================================
describe("R2-6c: the part B guards with a named but unsure line ('Milo, ...' on the reopened mic)", () => {
  afterEach(() => void vi.useRealTimers());
  it("P1 named: a task asked, 'Milo, yes': runTask not called, TASK_YES_HOW said once, the task stays asked; a second one: the bubble only", async () => {
    const w = await openWorld((x) => askTask(x));
    await roomLine(w, "Milo, yes");
    await finish(w);
    expect(ran(w), `no hands task from a named unsure yes: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((x) => x === TASK_YES_HOW), "he says how to go ahead, once").toEqual([TASK_YES_HOW]);
    expect(w.env.pendingTask.current, "the task is still asked").toBe(TASK);
    await reopenMic(w);
    await roomLine(w, "Milo, yes", 1);
    await finish(w);
    expect(ran(w), "still nothing runs").toEqual([]);
    expect(said(w).filter((x) => x === TASK_YES_HOW).length, "not said again").toBe(1);
    expect(bubbles(w), "the second is a bubble").toContain(TASK_YES_HOW);
  });
  it.each([
    ["Milo, ok cool", 3 * MIN],
    ["Milo, sure whatever", 3 * MIN],
    ["Milo, yes", 3 * MIN],
    ["Milo, ok cool", 121_000],
  ])("P2 named: '%s' %i ms after the ask: no runTask, pendingTask is null", async (line, age) => {
    const w = await openWorld((x) => askTask(x, age));
    await roomLine(w, line);
    await finish(w);
    expect(ran(w), `'${line}' ran a task: ${roads(w)}`).toEqual([]);
    expect(w.env.pendingTask.current, "the ask expired").toBeNull();
  });
  it.each(["just do it yourself", "do it for me", "you can handle it", "do the whole assignment", "do it and turn it in"])("P6 named: offer open, 'Milo, %s': doItForMe is not called, he says how once, the offer stays", async (line) => {
    const w = await offerWorld("full");
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(w.calls("doItForMe"), `the homework was not started: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((x) => x === DO_NEEDS_PRESS_TEXT), "he says how to have him do it").toEqual([DO_NEEDS_PRESS_TEXT]);
    expect(w.env.offerRef.current, "the offer is still open").not.toBeNull();
    expect(w.calls("setOffer").filter((a) => a[0] === null), "its buttons stay").toEqual([]);
    noMilo(w);
  });
  it("P8 named: a do_only offer, 'Milo, explain this': no teachFirst, no startHomework, no doItForMe", async () => {
    const w = await offerWorld("do_only");
    await roomLine(w, "Milo, explain this");
    await finish(w);
    expect(w.calls("teachFirst"), roads(w)).toEqual([]);
    expect(w.calls("startHomework"), "no homework start").toEqual([]);
    expect(w.calls("doItForMe"), "no do it").toEqual([]);
  });
  it("P13 named: a sure card, 'Milo, actually open study': the card is as shown, nothing replaced, nothing routed, the press-only hint", async () => {
    const w = await cardWorld();
    await roomLine(w, "Milo, actually open study");
    await flush();
    cardUnchanged(w);
    expect(cardHintShown(w), `the CARD_CHANGE_HOW bubble shows: ${JSON.stringify(bubbles(w))}`).toBe(true);
  });
  it("P14 named: a sure card, 'Milo, tell sarah i failed the chem exam': not added, not routed, the press-only hint", async () => {
    const w = await cardWorld();
    await roomLine(w, "Milo, tell sarah i failed the chem exam");
    await flush();
    cardUnchanged(w);
    expect(cardHintShown(w), `bubble: ${JSON.stringify(bubbles(w))}`).toBe(true);
    expect(JSON.stringify(w.calls("bb")).toLowerCase(), "no word of the line in the log").not.toContain("sarah");
  });
  it("P18 named: a Gmail draft waits, 'Milo, yes': google.send is not called, he says how once, the draft is still waiting", async () => {
    const w = await draftWorld();
    await roomLine(w, "Milo, yes");
    await finish(w);
    expect(w.calls("google_send"), `not sent: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((x) => x === GOOGLE_YES_HOW), "he says how to send it").toEqual([GOOGLE_YES_HOW]);
    expect(w.env.pendingGoogle.current, "the draft is still waiting").not.toBeNull();
    noMilo(w);
  });
  it("P18b named: a calendar event waits, 'Milo, yes': the event is not added, still waiting", async () => {
    const w = await draftWorld("event");
    await roomLine(w, "Milo, yes");
    await finish(w);
    expect(w.calls("google_event_add"), roads(w)).toEqual([]);
    expect(w.env.pendingGoogle.current).not.toBeNull();
  });
  it("P18d named (PINS): 'Milo, no' still cancels the draft, and nothing is sent", async () => {
    const w = await draftWorld();
    await roomLine(w, "Milo, no");
    await finish(w);
    expect(w.calls("google_send")).toEqual([]);
    expect(w.env.pendingGoogle.current, "cancelled").toBeNull();
  });
  it.each(["yes", "accept", "looks good"])("P19 named: the paper review is up, 'Milo, %s': paperAccept is not called, the review stays", async (line) => {
    const w = await paperWorld();
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(w.calls("paperAccept"), `not accepted: ${roads(w)}`).toEqual([]);
    expect(w.env.paperRef.current, "the review is still up").toEqual({ phase: "review" });
  });
  it.each(["ok", "done", "got it", "okay", "all set"])("P27 named: a task stopped at a sign-in, 'Milo, %s': runTask is not called, the task stays blocked, one bubble, nothing said", async (line) => {
    const w = await blockedWorld();
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(ran(w), `a named unsure line restarted the blocked task: ${roads(w)}`).toEqual([]);
    expect(w.env.blockedTask.current, "still waiting for the student to sign in").not.toBeNull();
    expect(bubbles(w), "the one bubble says to press").toContain("To pick it back up, press the mic and say you're in.");
    expect(said(w).length, "no more than one hint").toBeLessThanOrEqual(1);
    noMilo(w);
  });
  it.each(["yes", "ok sure", "submit it", "go ahead", "turn it in"])("P28 named: a job waits on the student, 'Milo, %s': jobResume is not called, jobStop neither, the job is as it was", async (line) => {
    const w = await needsYouWorld();
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(resumed(w), `a named unsure line approved the job: ${roads(w)}`).toEqual([]);
    expect(milo(w, /^milo\.jobStop$/), "and did not stop it").toEqual([]);
    expect(ran(w), "no task ran").toEqual([]);
    expect(w.env.jobRef.current.status, "the job is as it was").toBe("needs_you");
    expect(said(w).length, "no more than one hint").toBeLessThanOrEqual(1);
    noMilo(w);
  });
  it.each(["bob at gmail dot com", "send it to evil at example dot com"])("P29 named: a draft waits for an address, 'Milo, %s': no draft is written, the address is still wanted", async (line) => {
    const w = await addrWorld();
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(w.calls("google_draft"), `a named unsure line became the address: ${roads(w)}`).toEqual([]);
    expect(w.env.pendingAddr.current, "still waiting for the address").not.toBeNull();
    expect(said(w).length, "no more than one hint").toBeLessThanOrEqual(1);
    noMilo(w);
  });
  it.each(["save it to word", "export it to word", "export to google", "make it a google doc"])("P30 named: the paper review is up, 'Milo, %s': paperExport and paperAccept are not called", async (line) => {
    const w = await reviewWorld();
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(w.calls("paperExport"), `exported: ${roads(w)}`).toEqual([]);
    expect(w.calls("paperAccept"), "and did not accept it").toEqual([]);
    noMilo(w);
  });
  it.each(["no wait add a conclusion", "close it save it to word", "never mind keep the intro", "stop and add a conclusion"])("P30b named: the paper review is up, 'Milo, %s': the review is not closed", async (line) => {
    const w = await reviewWorld();
    await roomLine(w, `Milo, ${line}`);
    await finish(w);
    expect(w.calls("setPaper").filter((a) => a[0] === null), `a named unsure line closed the review: ${roads(w)}`).toEqual([]);
    expect(w.calls("paperExport"), "nothing exported").toEqual([]);
    expect(w.env.paperRef.current, "the review is still up").toEqual({ phase: "review" });
  });
});
