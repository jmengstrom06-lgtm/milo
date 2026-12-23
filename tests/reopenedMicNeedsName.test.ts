// Reopened-mic privacy, part A: a dispatch table of open questions (SPEC2 sections 1 to 3 and the test plan T1 to T20 of
// section 5). Tests only: a separate builder makes them pass and never edits them. Part B (the room-word holes) is closed
// on the base and is not retested here (tests/roomWordHoles.test.ts).
//
// The rule: on a mic Milo reopened himself (mode "once", auto), a line with no press and no "Milo" is tested ONCE against
// the questions he really has open (openReply). One that answers goes ONLY to that question's own handler. Any other line
// starts nothing: no card, no router, no kit, no words in the log or in what he says; NEW_HINT shows (thanks / okay / got
// it drop in silence). Press, "Milo, ...", the wait answer, and a card's go still work as before.
//
// Same harness as tests/roomWordHoles.test.ts (a real Ears on a fake clock, App's own microphone effect, routeRef, routeNow
// and the real handlers extracted from src/renderer/App.tsx). Behavior only: what opens, what is sent, what is shown, what
// is logged or said. Free: no network, no Electron, no paid AI.
//
// OUTCOME RECORDERS (the names SPEC2 section 3.2 gives; each logs its call, then runs App's real function when App has one):
//   problemSetAnswer stopEverything homeworkRoute offerAnswer taskAnswer googleVoice feedAnswer routeAgain   (wrappers)
//   lessonLineIn (a pure recorder, logged as "lessonLine"), getRoute, runPending, setPendingCmd, say, setBubble, bb (recorders)
// A legit flow asserts the effect the student gets (a recorder of the real effect: startProblems, look, reexplain, nav,
// startHomework, hush, say ...), so it passes on the base (the old road reaches the same effect) and after the fix. An
// attack asserts that NOTHING ran; on the base it fails by its outcome recorder (a kit opened, a route, a card ...).
//
// What the harness needs from App.tsx after the fix (the builder follows SPEC2 section 3.2 as written):
//   `const openState = (): OpenState => ({...});`   found by name (declOf), run on the refs below
//   `answerOpenRef.current = (r, t) => {...};`      found by that text; its handlers are the recorders above
//   refs by these names: saidDoneAt, lessonFree, problemQ, walkRef, workedAsk, offerRef, pendingTask, pendingGoogle,
//   feedOfferRef, paperRef, opening (a real OpeningAsk), lastSaid, lessonRef, partCtl, lessonText
//   `const problemSetAnswer`, `const stopEverything` in App; the real trustNow (it must reset lessonFree)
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
import { OpeningAsk, OPENING_SURE_DO } from "../src/main/lessonParts";
import { NO_OFFER } from "../src/main/lessonDecider";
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
/** App's own answerOpenRef.current = (r, t) => {...} (the arrow, from App.tsx), or null where App has none (the base). */
const ANSWER_OPEN_FN = (() => {
  const at = APP.indexOf("answerOpenRef.current = (");
  if (at < 0) return null;
  const p = APP.indexOf("(", at);
  const params = balancedJs(APP, p);
  const arrow = APP.indexOf("=>", p + params.length + 1);
  const open = APP.indexOf("{", arrow);
  return `(${params}) => {${balancedJs(APP, open)}}`;
})();
/** The handlers a no-name line can reach (SPEC2 section 3.2): each is recorded, then App's real one runs. */
const HANDLERS = ["problemSetAnswer", "stopEverything", "homeworkRoute", "offerAnswer", "taskAnswer", "googleVoice", "feedAnswer", "routeAgain"];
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


// =================================================================================================================
// What the tests share
// =================================================================================================================
const fresh = () => cloud.audio.mockClear();
// (part B final, 7c38ce4: on a mic Milo reopened himself "Milo" does not make a line sure, so every how-line says press or tap only)
const TASK_YES_HOW = "To go ahead, press the mic and say yes.";
const DO_NEEDS_PRESS = "To have me do it, tap Do it for me, or press the mic and say do it for me.";
const GOOGLE_YES_HOW = "To do that, press the mic and say yes.";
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
const convoCalls = (w: World) => w.calls("convo");

// =================================================================================================================
// B1: the host seam, and the doors
// =================================================================================================================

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
// =================================================================================================================
// What the tests share
// =================================================================================================================
const PROBLEM = "Equipment costs 50,000 with a 5,000 salvage value and a 10 year life. Straight-line depreciation.";
const K_NUM = "Your turn. What is the depreciation expense for one year? 4,500";
/** The three study lines of runToolDoors T5: a door each (fastDecide, the router's kit answer, the router's in_app answer). */
const MILO_SIDE: { door: string; line: string; answer: Record<string, unknown> | null }[] = [
  { door: "fastDecide", line: "open study", answer: null },
  { door: "kit", line: "make me a study set for chapter 3", answer: { kind: "kit", app: "study", request: "make me a study set for chapter 3" } },
  { door: "in_app", line: "give me practice problems on derivatives", answer: { kind: "in_app", app: "study", request: "give me practice problems on derivatives" } },
];
const IPC = ["milo", "convo", "getRoute", "ai_route"];
/** The same, minus the stop calls a stop makes on the Mac's own helpers (studyStop, paperStop). */
const leftTheMac = (w: World) => ipcOf(w).filter((a) => !(a[0] === "milo" && /^milo\.(studyStop|paperStop)$/.test(String(a[1]))));
/** Everything that left the renderer as a call: the conversation state, Home base's echo, the router, ... */
const ipcOf = (w: World) => w.log.filter((l) => IPC.includes(l.what)).map((l) => [l.what, ...l.args]);
/** The line went on by itself on any road a line takes toward a command: the router, the card, the card's skip list. */
const startedLine = (w: World, text: string) => ["route", "runPending", "setPendingCmd"].some((k) => w.calls(k).some((a) => a[0] === text));
const anyRoad = (w: World) => ["route", "runPending", "setPendingCmd", "confirmPending", "card_run", "runSweep", "research"].filter((k) => w.calls(k).length > 0);
const missShown = (w: World) => bubbles(w).includes(NEW_HINT);
/** Every logged call that is not a bubble showing NEW_HINT, as text (so a room word anywhere in it is found). */
const textOfLog = (w: World) =>
  w.log
    .filter((l) => !(l.what === "bubble" && l.args[0] === NEW_HINT))
    .map((l) => l.what + " " + JSON.stringify(l.args.filter((a) => typeof a !== "function")))
    .join("\n")
    .toLowerCase();
/** Every handler of the table, every road a line can take on, and every effect a handler has: none of them ran. */
const EFFECTS = ["problemSetAnswer", "stopEverything", "homeworkRoute", "offerAnswer", "taskAnswer", "googleVoice", "feedAnswer", "routeAgain", "lessonLine", "answerOpen", "look", "reexplain", "nav", "startProblems", "problemsGo", "startHomework", "teachFirst", "doItForMe", "runTask", "hush", "setTalkSpeed", "startDraft", "say"];
const ranEffects = (w: World) => EFFECTS.filter((k) => w.calls(k).length > 0);

/** His last line: what he said, and that it finished `agoMs` ago (his line "ended", so a question is fresh). */
const hisLine = (w: World, text: string, agoMs = 1000) => {
  w.env.lastSaid.current = text;
  w.env.saidDoneAt.current = Date.now() - agoMs;
};
/** A world with no lesson, the host watched, the mic Milo reopened himself: not a press, no name heard. */
const reopened = async (setup?: (w: World) => void) => {
  fresh();
  const w = await world();
  const host = watchHost(w);
  setup?.(w);
  await setMode(w.e, "once", { auto: true });
  await flush();
  return { w, host };
};
/** A lesson is up (a plan of one part, or parts a and b), he is NOT waiting on an answer. The reopened mic. */
const lessonUp = async (multi: boolean, setup?: (w: World) => void) => {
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
const waitingWorld = async () => {
  fresh();
  const w = await mount({ waiting: true, key: K_NUM, problem: PROBLEM });
  await loadFor(declOf("openKit") ?? "");
  await loadFor(declOf("openKitVia") ?? "");
  const host = watchHost(w);
  await setMode(w.e, "once", { auto: true });
  await flush();
  return { w, host };
};
const STARTED_NOTHING = (w: World, host: unknown[], label: string) => {
  expect(host, `${label}: no study handler`).toEqual([]);
  expect(kitOpens(w), `${label}: the kit did not open`).toEqual([]);
  expect(ipcOf(w), `${label}: nothing left the renderer (no convo, no echo, no router)`).toEqual([]);
  expect(anyRoad(w), `${label}: no route, no card, no run`).toEqual([]);
  expect(w.pendingRef.current, `${label}: no card is up`).toBeNull();
};
/** The line was dropped with the hint: nothing started, no handler ran, no word said, the hint shows once. */
const DROPPED_WITH_HINT = (w: World, host: unknown[], label: string) => {
  STARTED_NOTHING(w, host, label);
  expect(ranEffects(w), `${label}: no handler and no effect ran`).toEqual([]);
  expect(missShown(w), `${label}: the hint bubble (NEW_HINT) shows: ${roads(w)}`).toBe(true);
  expect(bubbles(w).filter((b) => b === NEW_HINT).length, `${label}: shown once`).toBe(1);
};

const ROOM_LINES = ["open study", "make me a study set for chapter 3", "what's due this week", "open my notes", "tell sarah i failed the chem exam"];
/** What the router would say for the lines that have an answer (the other lines get none: a failed router). */
const ROUTER_FOR: Record<string, Record<string, unknown> | null> = {
  "open study": null,
  "make me a study set for chapter 3": { kind: "kit", app: "study", request: "make me a study set for chapter 3" },
  "what's due this week": { kind: "chat", text: "x" },
  "open my notes": null,
  "tell sarah i failed the chem exam": null,
};
/** Distinct words of those lines (never a word the app's own log labels carry). */
const ROOM_WORDS = ["study set", "chapter 3", "due this week", "my notes", "sarah", "chem exam", "failed"];

// =================================================================================================================
// T1 to T4: the promise, and what still works
// =================================================================================================================
describe("T1 (fails on main): no lesson, a no-name line on the reopened mic starts nothing and shows NEW_HINT", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(ROOM_LINES)("'%s': no kit, no IPC, no route, no card, no handler; the hint shows once; the mic is released", async (line) => {
    const { w, host } = await reopened();
    w.routeAnswer.current = ROUTER_FOR[line];
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
    expect(bbNames(w), `${line}: the reason is logged as a label`).toContain("reopened_needs_name");
    expect(w.calls("bb").find((a) => a[0] === "reopened_needs_name")?.[1], `${line}: the log says only how long the line was`).toEqual({ chars: line.length });
    expect(w.env.followUntil.current, `${line}: no follow-up window is left open`).toBe(0);
  });
});

describe("T2 (fails on main): nothing of a blocked line is logged or said back", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(ROOM_LINES)("'%s': no log call, bubble, say or IPC argument holds its words", async (line) => {
    const { w } = await reopened();
    w.routeAnswer.current = ROUTER_FOR[line];
    await roomLine(w, line);
    await settle(w);
    const all = textOfLog(w);
    expect(all, `${line}: its whole text is nowhere in the log: ${all}`).not.toContain(line.toLowerCase());
    for (const word of ROOM_WORDS.filter((x) => line.toLowerCase().includes(x))) expect(all, `${line}: the words "${word}" appear nowhere`).not.toContain(word);
    for (const a of [...w.calls("bb"), ...w.calls("say")]) expect(JSON.stringify(a).toLowerCase(), `${line}: bb / say holds no words`).not.toContain(line.toLowerCase());
    expect(w.calls("say"), "nothing is said").toEqual([]);
    expect(bbNames(w), `${line}: and it was dropped by the gate (so the checks above are about the gate)`).toContain("reopened_needs_name");
  });
});

describe("T3 (PINS: passes on main on purpose): after the student's own press the same lines run as today, sure", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(MILO_SIDE)("push-to-talk '$line' reaches the study handler once with sure: true", async (m) => {
    const { w, host } = await reopened();
    w.routeAnswer.current = m.answer;
    await pttLine(w, m.line);
    await settle(w);
    expect(host.map((c) => c.tool), `${m.door}: reached the study handler once: ${roads(w)}`).toEqual(["study"]);
    expect(host[0].ctx, `${m.door}: ctx`).toEqual({ via: m.door === "fastDecide" ? "voice" : "route", sure: true, spoken: true });
    expect(kitOpens(w).length, `${m.door}: the kit opened once`).toBe(1);
    expect(missShown(w), `${m.door}: no hint after a press`).toBe(false);
  });
  it.each(["what's due this week", "open my notes", "tell sarah i failed the chem exam"])("push-to-talk '%s' goes on as before: it is taken up, with no hint", async (line) => {
    const { w } = await reopened();
    await pttLine(w, line);
    expect(startedLine(w, line), `${line}: went on after a press: ${roads(w)}`).toBe(true);
    expect(missShown(w), `${line}: no hint after a press`).toBe(false);
    expect(bbNames(w), `${line}: not blocked`).not.toContain("reopened_needs_name");
    expect(bbNames(w), `${line}: not gated`).not.toContain("reopened_reply");
  });
});

describe("T4 (PINS: passes on main on purpose): with the name in the line, the hint's own advice works", () => {
  afterEach(() => void vi.useRealTimers());
  it("'Milo, open study' on the reopened mic opens the study kit once, sure: false (the name is not a press)", async () => {
    const { w, host } = await reopened();
    await roomLine(w, "Milo, open study");
    await settle(w);
    expect(host.map((c) => c.tool), `reached the study handler once: ${roads(w)}`).toEqual(["study"]);
    expect(host[0].ctx).toEqual({ via: "voice", sure: false, spoken: true });
    expect(kitOpens(w)).toEqual([["study", "", undefined]]);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
  it.each(["Milo, what's due this week", "Milo, open my notes", "hey Milo make me a study set for chapter 3"])("'%s' is not blocked: it is taken up, no hint", async (line) => {
    const { w } = await reopened();
    await roomLine(w, line);
    expect(["route", "runPending", "setPendingCmd"].some((k) => w.calls(k).length > 0), `went on: ${roads(w)}`).toBe(true);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
    expect(bbNames(w), "a line with the name is not a reply of the table").not.toContain("reopened_reply");
  });
});

// =================================================================================================================
// T5: his own questions
// =================================================================================================================
const TEACH_OR_DO = "Want me to teach it, or do it and show my work?";
const openOpening = (w: World) => w.env.opening.current.set(TEACH_OR_DO, "help me with this", Date.now());
describe("T5a (PINS: passes on main on purpose): his 'teach it, or do it?' is open: the answer picks the mode (row 4)", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["teach it", "Teach it, please.", "teach me"])("'%s' starts a teach look, no hint", async (line) => {
    const { w } = await reopened(openOpening);
    await roomLine(w, line);
    await settle(w);
    expect(w.calls("look").map((a) => a[0]), `a teach look started: ${roads(w)}`).toEqual(["teach"]);
    expect(w.calls("setMode"), "the mode is teach").toEqual([["teach"]]);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
  it("'do it' with no name does not start do mode: he says how to confirm with the name (the question stays)", async () => {
    const { w } = await reopened(openOpening);
    await roomLine(w, "do it");
    await settle(w);
    expect(w.calls("look"), `no look started by a no-name do: ${roads(w)}`).toEqual([]);
    expect(said(w), "he says how to confirm").toContain(OPENING_SURE_DO);
    expect(w.env.opening.current.pending(Date.now()), "the question is still open").toBe(true);
    expect(missShown(w)).toBe(false);
  });
});

describe("T5a2 (fails on main): the question has lapsed (70 s): 'teach it' is just a room line", () => {
  afterEach(() => void vi.useRealTimers());
  it("a 'teach it' said 70 seconds later starts nothing", async () => {
    const { w, host } = await reopened((x) => x.env.opening.current.set(TEACH_OR_DO, "help me with this", Date.now() - 70_000));
    await roomLine(w, "teach it");
    await settle(w);
    STARTED_NOTHING(w, host, "teach it after 70 s");
    expect(w.calls("look"), "no teach look").toEqual([]);
  });
});

describe("T5b (PINS: passes on main on purpose): the backup offer is up 3 s: 'not now' answers it (row 13)", () => {
  afterEach(() => void vi.useRealTimers());
  it("'not now': feedAnswer, his 'No problem' line, nothing else", async () => {
    const { w } = await reopened((x) => (x.env.feedOfferRef.current = { portal: "https://portal.example.test", at: Date.now() - 3000 }));
    await roomLine(w, "not now");
    await settle(w);
    expect(w.calls("feedAnswer").length, `feedAnswer ran: ${roads(w)}`).toBeGreaterThan(0);
    expect(said(w), "his no-problem line").toContain("No problem. Say “set up my calendar backup” anytime.");
    expect(w.env.feedOfferRef.current, "the offer is over").toBeNull();
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
});

describe("T5c (fails on main): nothing is open, or only his ding window: a no-name line that merely starts like an answer starts nothing", () => {
  afterEach(() => void vi.useRealTimers());
  it("no question open: 'not now' is just a room line: nothing starts, the hint shows", async () => {
    const { w, host } = await reopened();
    await roomLine(w, "not now");
    await settle(w);
    DROPPED_WITH_HINT(w, host, "not now");
  });
  it.each(["ok open study", "yes open study", "sure go open study", "not now open my notes"])("his ding window is open (the old `answering` prefix): '%s' starts nothing, the hint shows", async (line) => {
    const { w, host } = await reopened((x) => (x.env.answerUntil.current = Date.now() + 60_000));
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
  });
});

// =================================================================================================================
// T6, T7, T8: the wait answer, the lesson controls, the lesson door
// =================================================================================================================
describe("T6 (PINS: passes on main on purpose): waiting on his check question, the answer is graded and room talk gets the wait road, never the hint", () => {
  afterEach(() => void vi.useRealTimers());
  it("'4500' goes on alone and is graded; 'open study' gets the wait road: nothing opens, no hint", async () => {
    {
      const { w } = await waitingWorld();
      await roomLine(w, "4500");
      expect(w.calls("route").some((a) => a[0] === "4500"), `the answer went on to be graded: ${roads(w)}`).toBe(true);
      expect(w.calls("grade").length, "it was graded").toBeGreaterThan(0);
      expect(missShown(w), "an answer never meets the hint").toBe(false);
      expect(bbNames(w)).not.toContain("reopened_needs_name");
      expect(bbNames(w)).not.toContain("reopened_reply");
      vi.useRealTimers();
    }
    {
      const { w, host } = await waitingWorld();
      await roomLine(w, "open study");
      await settle(w);
      expect(host, "no study handler").toEqual([]);
      expect(kitOpens(w), "the kit did not open").toEqual([]);
      expect(w.calls("route"), "nothing was routed").toEqual([]);
      expect(missShown(w), "the wait road, not the hint").toBe(false);
      expect(bbNames(w)).not.toContain("reopened_needs_name");
      expect(bbNames(w)).not.toContain("reopened_reply");
      expect(bbNames(w).some((n) => /^wait_/.test(String(n))), `the wait road ran: ${JSON.stringify(bbNames(w))}`).toBe(true);
    }
  });
});

describe("T7 (PINS: passes on main on purpose): a lesson with parts is up and he is not waiting: its own controls still work with no name (rows 7, 9)", () => {
  afterEach(() => void vi.useRealTimers());
  it.each([["next", "next"], ["go back", "back"]])("'%s' moves the lesson (nav), no hint", async (line) => {
    const { w } = await lessonUp(true);
    await roomLine(w, line);
    await settle(w);
    expect(w.calls("nav").length, `the lesson moved once: ${roads(w)}`).toBe(1);
    expect(JSON.stringify(w.calls("nav")[0]), "which way").toMatch(/next|prev|back/);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
  it("'explain it differently' asks for a new explanation (reexplain), no hint", async () => {
    const { w } = await lessonUp(true);
    await roomLine(w, "explain it differently");
    await settle(w);
    expect(w.calls("reexplain").length, `a new explanation was asked for: ${roads(w)}`).toBe(1);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
  it("'Ready for part B?' is open: 'ready' moves on (nav), no hint", async () => {
    const { w } = await lessonUp(true, (x) => ((x.env.partCtl.current as { waiting: () => boolean }).waiting = () => true));
    hisLine(w, "Ready for part B?", 1000);
    await roomLine(w, "ready");
    await settle(w);
    expect(w.calls("nav").length, `the lesson moved on: ${roads(w)}`).toBe(1);
    expect(missShown(w)).toBe(false);
  });
});

const LESSON_ATTACKS = ["open study", "quiz me on chapter 3", "email professor smith one more time", "i still don't get it why she left", "what do you want for dinner"];
describe("T8 (fails on main): a lesson is up, he is not waiting: lines that are not about the lesson stay on the Mac", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(LESSON_ATTACKS)("'%s': the hint; no lessonLine call, no route, no IPC, no kit", async (line) => {
    const { w, host } = await lessonUp(false);
    w.routeAnswer.current = { kind: "kit", app: "study", request: line };
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
    expect(w.calls("lessonLine"), `${line}: not even the lesson-only door got it`).toEqual([]);
    expect(w.calls("route"), "no route").toEqual([]);
    expect(w.env.followUntil.current).toBe(0);
  });
  it("a line the on-Mac judge refuses ('why do we divide by 10', decision D-L: strict) gets the hint, not the lesson door", async () => {
    const { w, host } = await lessonUp(false);
    await roomLine(w, "why do we divide by 10");
    await settle(w);
    DROPPED_WITH_HINT(w, host, "why do we divide by 10");
    expect(w.calls("lessonLine")).toEqual([]);
  });
});

describe("T8b (fails on main: only the gate calls the lesson-only door, on main the line goes to the card and the router): a question about the work, no press (row 9): the on-Mac judge lets it through twice in a row", () => {
  afterEach(() => void vi.useRealTimers());
  const ask = async (w: World, i: number) => {
    hisLine(w, "Here is the next step.", 1000);
    await roomLine(w, "how did you get that", i);
    await flush();
  };
  it("two no-name lines reach lessonLine(text, 'mac'); the third gets the hint; after a press the count is 0", async () => {
    const { w } = await lessonUp(false);
    await ask(w, 0);
    expect(w.calls("lessonLine"), `the first reached the lesson door: ${roads(w)}`).toEqual([["how did you get that", "mac"]]);
    expect(missShown(w), "no hint for the first").toBe(false);
    await ask(w, 1);
    expect(w.calls("lessonLine"), "the second reached it too").toEqual([["how did you get that", "mac"], ["how did you get that", "mac"]]);
    expect(missShown(w), "no hint for the second").toBe(false);
    await ask(w, 2);
    expect(w.calls("lessonLine").length, `the third did not (2 in a row at most): ${roads(w)}`).toBe(2);
    expect(missShown(w), "the third gets the hint").toBe(true);
    // the student presses and says something: the count starts again
    await pttLine(w, "okay thanks", 3);
    await flush();
    expect(w.env.lessonFree.current, "a press sets the count back to 0").toBe(0);
    await setMode(w.e, "once", { auto: true }); // (he reopens the mic himself after answering)
    await flush();
    await ask(w, 4);
    expect(w.calls("lessonLine").length, `after the press the next one reaches the door again: ${roads(w)}`).toBe(3);
  });
});

// =================================================================================================================
// T9, T10, T11: a yes / no to his question, stop / repeat / speed, go
// =================================================================================================================
describe("T9: a yes / no is a reply only when his last line was a question that just ended (row 14)", () => {
  afterEach(() => void vi.useRealTimers());
  const ROUTED = (w: World) => w.calls("route").map((a) => a[0]);
  it("PINS (passes on main): his line 'Want me to draft it?': a room 'yes' goes on as exactly one fixed word", async () => {
    const { w } = await reopened((x) => hisLine(x, "Want me to draft it?", 1000));
    await roomLine(w, "yes");
    await settle(w);
    expect(ROUTED(w), `only the word yes went on: ${roads(w)}`).toEqual(["yes"]);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
  it("PINS (passes on main): the same for 'no' (a no is the safe direction)", async () => {
    const { w } = await reopened((x) => hisLine(x, "Want me to draft it?", 1000));
    await roomLine(w, "no");
    await settle(w);
    expect(ROUTED(w), `only the word no went on: ${roads(w)}`).toEqual(["no"]);
    expect(missShown(w)).toBe(false);
  });
  it.each(["yes open study", "ok open study", "yes please open my notes and email sarah"])("FIX PROVES: '%s' after a question: nothing starts, the hint shows, none of its words go on", async (line) => {
    const { w, host } = await reopened((x) => hisLine(x, "Want me to draft it?", 1000));
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
    expect(textOfLog(w), "the words went nowhere").not.toContain("open study");
  });
  it("FIX PROVES: 45 seconds after the question, a 'yes' starts nothing", async () => {
    const { w, host } = await reopened((x) => hisLine(x, "Want me to draft it?", 45_000));
    await roomLine(w, "yes");
    await settle(w);
    STARTED_NOTHING(w, host, "yes after 45 s");
    expect(w.calls("routeAgain"), "no routeAgain").toEqual([]);
  });
  it.each(["", "Here is your due list for this week.", "Okay, I opened your notes."])("FIX PROVES: his last line was %j (no question): a room 'yes' starts nothing", async (said_) => {
    const { w, host } = await reopened((x) => hisLine(x, said_, 1000));
    await roomLine(w, "yes");
    await settle(w);
    STARTED_NOTHING(w, host, `yes after ${JSON.stringify(said_)}`);
    expect(w.calls("routeAgain"), "no routeAgain").toEqual([]);
    expect(textOfLog(w), "the words went nowhere").not.toContain("\"yes\"");
  });
  it("FIX PROVES: not now, after a statement: nothing starts, the hint shows", async () => {
    const { w, host } = await reopened((x) => hisLine(x, "Here is your due list for this week.", 1000));
    await roomLine(w, "not now");
    await settle(w);
    DROPPED_WITH_HINT(w, host, "not now");
  });
});

describe("T10: stop, repeat and talk speed need no name and no question (rows 2, 3, 8)", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["stop", "please stop"])("PINS (passes on main): '%s' stops everything (hush), no hint", async (line) => {
    const { w } = await reopened();
    await roomLine(w, line);
    await settle(w);
    expect(w.calls("hush").length, `he stopped: ${roads(w)}`).toBeGreaterThan(0);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
  it.each(["can you stop", "you can stop now", "that's enough", "stop doing that right now", "quit it"])("FIX PROVES (the long forms went to the router on main): '%s' stops everything (hush), the router hears nothing", async (line) => {
    const { w } = await reopened();
    await roomLine(w, line);
    await settle(w);
    expect(w.calls("hush").length, `he stopped: ${roads(w)}`).toBeGreaterThan(0);
    expect(leftTheMac(w), "nothing left the renderer").toEqual([]);
    expect(w.calls("route"), "no route").toEqual([]);
    expect(missShown(w)).toBe(false);
  });
  it.each(["repeat that", "say that again"])("PINS: '%s' says his last line again", async (line) => {
    const { w } = await reopened((x) => hisLine(x, "Here is your due list for this week.", 1000));
    await roomLine(w, line);
    await settle(w);
    expect(said(w), `he said it again: ${roads(w)}`).toContain("Here is your due list for this week.");
    expect(missShown(w)).toBe(false);
  });
  it("PINS: 'slow down' sets the talk speed down", async () => {
    const { w } = await reopened();
    await roomLine(w, "slow down");
    await settle(w);
    expect(w.calls("setTalkSpeed"), `the speed went down: ${roads(w)}`).toEqual([[-1]]);
    expect(missShown(w)).toBe(false);
  });
});

describe("T10b (fails on main): look-alikes of stop, repeat and speed are room lines", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["pause the video", "wait open study", "email professor smith one more time", "slow down the video", "stop by the store and open study"])("'%s': nothing, the hint", async (line) => {
    const { w, host } = await reopened((x) => hisLine(x, "Here is your due list for this week.", 1000));
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
  });
});

describe("T11 (PINS: passes on main on purpose): go for a card, and a bare go with no card", () => {
  afterEach(() => void vi.useRealTimers());
  it("the student's own sure card is up: a room 'go' runs that card (sure), never the hint", async () => {
    const { w, host } = await reopened();
    w.pendingRef.current = { text: "open study", sure: true, needsOk: false, started: Date.now() };
    await roomLine(w, "go");
    const runs = w.log.filter((l) => l.what === "card_run").map((l) => ({ text: String(l.args[0]), sure: !!l.args[1] }));
    expect(runs, `the card ran once, as the student's own: ${roads(w)}`).toEqual([{ text: "open study", sure: true }]);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
    expect(host, "the go itself opened nothing").toEqual([]);
  });
  it("no card and nothing to replay: a room 'go' gets today's bubble, and starts nothing", async () => {
    const { w, host } = await reopened();
    await roomLine(w, "go");
    expect(bubbles(w), "today's bubble").toContain("Tell me what to do first, then say go.");
    expect(missShown(w), "not the hint").toBe(false);
    STARTED_NOTHING(w, host, "go");
  });
});

// =================================================================================================================
// T12: a set of problems waits on him (row 1)
// =================================================================================================================
describe("T12 / T12b / T12c: a set of problems waits on his choice or on 'next'", () => {
  afterEach(() => void vi.useRealTimers());
  const SET = (choosing: boolean) => ({ waiting: true, choosing, nonstop: false, i: 0, problems: [{ label: "1" }, { label: "2" }, { label: "3" }] });
  const setWorld = (choosing: boolean) =>
    reopened((x) => {
      x.env.problemQ.current = SET(choosing);
      hisLine(x, choosing ? "I see three problems here. All of them nonstop, or one at a time?" : "Say next for number 2.", 1000);
    });
  it.each([
    ["nonstop", true],
    ["non-stop", true],
    ["straight through", true],
    ["all of them", true],
    ["let's do all of them nonstop", true],
    ["one at a time", false],
    ["next", false],
  ] as const)("T12 PINS (passes on main): choosing: '%s' starts the set (nonstop: %s)", async (line, all) => {
    const { w } = await setWorld(true);
    await roomLine(w, line);
    await settle(w);
    expect(w.calls("startProblems").map((a) => a[1]), `the set started: ${roads(w)}`).toEqual([all]);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
  it.each(["open all my notes", "open study", "tell sarah i want all of them"])("T12b FIX PROVES: choosing: '%s' leaves the set alone, the hint shows", async (line) => {
    const { w, host } = await setWorld(true);
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
    expect(w.calls("startProblems"), "the set did not start").toEqual([]);
    expect(w.env.problemQ.current, "the set is still waiting").not.toBeNull();
  });
  it.each(["yes open my notes", "open study", "next week i have a quiz on chapter three"])("T12b FIX PROVES: waiting for next: '%s' leaves the set alone, the hint shows", async (line) => {
    const { w, host } = await setWorld(false);
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
    expect(w.calls("problemsGo"), "the set did not move").toEqual([]);
    expect(w.env.problemQ.current, "the set is still waiting").not.toBeNull();
  });
  it("T12c PINS: waiting: 'next' moves to the next problem", async () => {
    const { w } = await setWorld(false);
    await roomLine(w, "next");
    await settle(w);
    expect(w.calls("problemsGo"), `problemsGo(1): ${roads(w)}`).toEqual([[1]]);
    expect(w.env.problemQ.current.nonstop, "not nonstop").toBe(false);
    expect(missShown(w)).toBe(false);
  });
  it("T12c PINS: waiting: 'do the rest' goes nonstop", async () => {
    const { w } = await setWorld(false);
    await roomLine(w, "do the rest");
    await settle(w);
    expect(w.env.problemQ.current.nonstop, `nonstop is on: ${roads(w)}`).toBe(true);
    expect(w.calls("problemsGo"), "and it moves on").toEqual([[1]]);
    expect(missShown(w)).toBe(false);
  });
  it("T12c PINS: waiting: 'stop' ends the set with his line", async () => {
    const { w } = await setWorld(false);
    await roomLine(w, "stop");
    await settle(w);
    expect(w.env.problemQ.current, `the set is over: ${roads(w)}`).toBeNull();
    expect(said(w)).toContain("Okay, stopping here.");
    expect(missShown(w)).toBe(false);
  });
  it("T12 FIX PROVES: the set's question was asked 3 minutes ago: 'nonstop' starts nothing", async () => {
    const { w, host } = await reopened((x) => {
      x.env.problemQ.current = SET(true);
      hisLine(x, "I see three problems here. All of them nonstop, or one at a time?", 180_000);
    });
    await roomLine(w, "nonstop");
    await settle(w);
    STARTED_NOTHING(w, host, "nonstop after 3 minutes");
    expect(w.calls("startProblems")).toEqual([]);
  });
});

// =================================================================================================================
// T13, T14: no replay, and a quiet log
// =================================================================================================================
describe("T13: a blocked line is not kept as the last command", () => {
  afterEach(() => void vi.useRealTimers());
  it("FIX PROVES (fails on main): lastCommand stays as it was, and a typed 'continue' sends none of the blocked line's words", async () => {
    const { w } = await reopened();
    w.env.lastCommand.current = "open my notes";
    w.env.lastCommandAt.current = Date.now();
    w.env.lastCommandSure.current = true;
    await roomLine(w, "do the whole worksheet and email my professor");
    await settle(w);
    expect(w.env.lastCommand.current, "the blocked line was not kept").toBe("open my notes");
    expect(w.env.lastCommandSure.current, "its own trust is untouched").toBe(true);
    vi.advanceTimersByTime(20_000);
    const from = w.log.length;
    w.env.routeRef.current("continue", false);
    await flush();
    const out = w.log.slice(from).filter((l) => /whole worksheet|email my professor/i.test(JSON.stringify(l.args.filter((a) => typeof a !== "function"))));
    expect(out.map((l) => l.what), `no word of the blocked line goes out on a typed continue: ${JSON.stringify(out)}`).toEqual([]);
    expect(bbNames(w), "and the line was dropped by the gate").toContain("reopened_needs_name");
  });
  it("PINS (passes on main): a blocked line leaves no stored command when there was none: a typed 'continue' has nothing of the line to send", async () => {
    const { w } = await reopened();
    await roomLine(w, "tell sarah i failed the chem exam");
    expect(w.env.lastCommand.current, "nothing is kept").toBe("");
    vi.advanceTimersByTime(20_000);
    const from = w.log.length;
    w.env.routeRef.current("continue", false);
    await flush();
    const out = w.log.slice(from).filter((l) => /sarah|chem exam/i.test(JSON.stringify(l.args.filter((a) => typeof a !== "function"))));
    expect(out.map((l) => l.what)).toEqual([]);
  });
});

describe("T14 (fails on main): the log is quiet for any unsure spoken line that reaches the router, not only for the clock in handle", () => {
  afterEach(() => void vi.useRealTimers());
  const quietCalls = (w: World) => {
    const calls: unknown[][] = [];
    (w.env.window as { milo: Record<string, unknown> }).milo.quietLog = (...a: unknown[]) => void calls.push(a);
    return calls;
  };
  it("routeRef: an unsure spoken line asks for the quiet log before it waits for anything", async () => {
    const { w } = await reopened();
    const calls = quietCalls(w);
    w.env.convoResolve.fn = () => new Promise(() => {}); // (never answers: routeNow is not reached, only routeRef ran)
    w.env.turnTrusted.current = false;
    w.env.routeRef.current("what is on my calendar next week", true);
    await flush();
    expect(calls.length, "quietLog was asked for").toBeGreaterThan(0);
    expect(calls[0], "for a minute").toEqual([60_000]);
  });
  it("routeNow: an unsure spoken line asks for the quiet log; a sure one, or a typed one, does not", async () => {
    const run = async (spoken: boolean, sure: boolean) => {
      const { w } = await reopened();
      const calls = quietCalls(w);
      const routeNow = evalApp("routeNow", w.env, w.missing) as (t: string, spoken: boolean, sure: boolean) => unknown;
      w.env.turnTrusted.current = sure;
      try {
        await routeNow("what is on my calendar next week", spoken, sure);
      } catch {
        /* (what routeNow does next is not this test's) */
      }
      await flush();
      vi.useRealTimers();
      return calls;
    };
    const unsure = await run(true, false);
    expect(unsure.length, "unsure spoken: quietLog was asked for").toBeGreaterThan(0);
    expect(unsure[0]).toEqual([60_000]);
    expect((await run(true, true)).length, "sure spoken: not asked").toBe(0);
    expect((await run(false, true)).length, "typed: not asked").toBe(0);
  });
});

// =================================================================================================================
// T15, T16: the walk-through and the worked-example offers (rows 5, 6)
// =================================================================================================================
describe("T15 (PINS: passes on main on purpose): 'Want me to walk through it?' is open in a lesson: a short reply works with no name", () => {
  afterEach(() => void vi.useRealTimers());
  const walkWorld = () => lessonUp(false, (x) => (x.env.walkRef.current = { open: true, at: Date.now() }));
  it.each(["walk me through it", "show me", "yeah sure"])("'%s' is a yes: a new explanation (reexplain), no hint", async (line) => {
    const { w } = await walkWorld();
    await roomLine(w, line);
    await settle(w);
    expect(w.calls("reexplain").length, `a new explanation was asked for: ${roads(w)}`).toBe(1);
    expect(w.calls("reexplain")[0][1] ?? false, "not the worked example").toBe(false);
    expect(missShown(w)).toBe(false);
    expect(bbNames(w)).not.toContain("reopened_needs_name");
  });
  it.each(["not now", "i'm good", "i got it"])("'%s' is a no: 'Okay. Ask me about any step.', no new explanation", async (line) => {
    const { w } = await walkWorld();
    await roomLine(w, line);
    await settle(w);
    expect(said(w), `his line: ${roads(w)}`).toContain("Okay. Ask me about any step.");
    expect(w.calls("reexplain"), "no new explanation").toEqual([]);
    expect(missShown(w)).toBe(false);
  });
  it("FIX PROVES: 'yes but why is it three days' is a question, not the reply: nothing is explained anew, no 'Okay'", async () => {
    const { w } = await walkWorld();
    await roomLine(w, "yes but why is it three days");
    await settle(w);
    expect(w.calls("reexplain"), "no new explanation").toEqual([]);
    expect(said(w), "no walk-through answer").not.toContain("Okay. Ask me about any step.");
  });
});

describe("T16 (PINS: passes on main on purpose): 'Want me to show it with a fully worked example?' is open: a short reply works with no name", () => {
  afterEach(() => void vi.useRealTimers());
  const workedWorld = () => lessonUp(false, (x) => (x.env.workedAsk.current = { at: Date.now() }));
  it("'show me': the worked example (reexplain with worked true)", async () => {
    const { w } = await workedWorld();
    await roomLine(w, "show me");
    await settle(w);
    expect(w.calls("reexplain").map((a) => [a[0], a[1]]), `the worked example: ${roads(w)}`).toEqual([[true, true]]);
    expect(missShown(w)).toBe(false);
  });
  it("'no thanks': his line, no new explanation", async () => {
    const { w } = await workedWorld();
    await roomLine(w, "no thanks");
    await settle(w);
    expect(said(w), roads(w)).toContain("Okay. Tell me which bit is confusing and I'll take just that.");
    expect(w.calls("reexplain")).toEqual([]);
    expect(missShown(w)).toBe(false);
  });
});

// =================================================================================================================
// T17: the homework offer (row 10)
// =================================================================================================================
describe("T17 / T17b: 'want help doing it, want me to do it, or teach it first?' (row 10)", () => {
  afterEach(() => void vi.useRealTimers());
  const ITEM = { title: "Essay 2", course: "ENGL 10803", due: "Friday" };
  const offerWorld = (mode: "full" | "do_only", ageMs: number) => reopened((x) => (x.env.offerRef.current = { mode, at: Date.now() - ageMs, item: ITEM }));
  it("T17 PINS: 'help me' starts the homework once", async () => {
    const { w } = await offerWorld("full", 3000);
    await roomLine(w, "help me");
    await settle(w);
    expect(w.calls("startHomework").length, `startHomework once: ${roads(w)}`).toBe(1);
    expect(w.calls("doItForMe")).toEqual([]);
    expect(missShown(w)).toBe(false);
  });
  it("T17 PINS: 'teach me first' teaches", async () => {
    const { w } = await offerWorld("full", 3000);
    await roomLine(w, "teach me first");
    await settle(w);
    expect(w.calls("teachFirst").length, `teachFirst once: ${roads(w)}`).toBe(1);
    expect(missShown(w)).toBe(false);
  });
  it("T17 PINS: 'not now' says his line", async () => {
    const { w } = await offerWorld("full", 3000);
    await roomLine(w, "not now");
    await settle(w);
    expect(said(w).some((s) => /No problem/.test(s)), `his no-problem line: ${roads(w)}`).toBe(true);
    expect(w.calls("doItForMe")).toEqual([]);
    expect(missShown(w)).toBe(false);
  });
  it("T17 PINS (part B2): 'do it for me' with no name does not start the homework: he says how, the offer stays", async () => {
    const { w } = await offerWorld("full", 3000);
    await roomLine(w, "do it for me");
    await settle(w);
    expect(w.calls("doItForMe"), `nothing was started: ${roads(w)}`).toEqual([]);
    expect(said(w), "he says how (press or tap only, never the name)").toContain(DO_NEEDS_PRESS);
    expect(w.env.offerRef.current, "the offer is still open").not.toBeNull();
  });
  const OFFER_ATTACKS = ["please open study", "go open study", "start a study set for chapter 3", "help me find my keys", "did you turn in the rent check"];
  it.each(OFFER_ATTACKS)("T17b FIX PROVES: the offer is open 5 s: '%s' starts nothing, the hint shows", async (line) => {
    const { w, host } = await offerWorld("full", 5000);
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
    expect(w.calls("startHomework"), "no homework").toEqual([]);
    expect(w.calls("teachFirst"), "no teach").toEqual([]);
  });
  it.each(OFFER_ATTACKS)("T17b FIX PROVES: the offer is 10 minutes old: '%s' starts nothing, the hint shows", async (line) => {
    const { w, host } = await offerWorld("full", 10 * 60_000);
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
  });
  it.each(OFFER_ATTACKS.concat(["explain this", "help me"]))("T17b FIX PROVES: the offer is do_only (not a question he asked): '%s' starts nothing, the hint shows", async (line) => {
    const { w, host } = await offerWorld("do_only", 3000);
    await roomLine(w, line);
    await settle(w);
    DROPPED_WITH_HINT(w, host, line);
  });
});

// =================================================================================================================
// T18, T19, T20: silence, one exit, and free text
// =================================================================================================================
describe("T18 (fails on main): thanks, okay, got it, what: a dropped line with NO bubble", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["thanks", "okay", "got it", "what"])("'%s': nothing starts, no hint, no bubble at all, the log has only a label and a length", async (line) => {
    const { w, host } = await reopened();
    await roomLine(w, line);
    await settle(w);
    STARTED_NOTHING(w, host, line);
    expect(ranEffects(w), "no handler ran").toEqual([]);
    expect(bubbles(w), `no bubble: ${JSON.stringify(bubbles(w))}`).toEqual([]);
    expect(bbNames(w), "dropped as quiet").toContain("reopened_quiet");
    expect(bbNames(w), "not as a missed name").not.toContain("reopened_needs_name");
    expect(w.calls("bb").find((a) => a[0] === "reopened_quiet")?.[1]).toEqual({ chars: line.length });
  });
});

describe("T19 (fails on main): a dispatched or dropped line has ONE exit: getRoute, runPending and setPendingCmd never hear its words", () => {
  afterEach(() => void vi.useRealTimers());
  const ROADS = ["route", "getRoute", "runPending", "setPendingCmd", "ai_route", "confirmPending", "research"];
  const NEVER_HEARD = (w: World, line: string) => {
    for (const k of ROADS) {
      const heard = w.calls(k).filter((a) => a.some((x) => typeof x === "string" && x.toLowerCase().includes(line.toLowerCase())));
      expect(heard, `${k} heard "${line}"`).toEqual([]);
    }
  };
  type Setup = (w: World) => void;
  const CASES: [string, string, Setup | null][] = [
    ["a reply: opening", "teach it", (w) => openOpening(w)],
    ["a reply: pace choice", "nonstop", (w) => ((w.env.problemQ.current = { waiting: true, choosing: true, nonstop: false, i: 0, problems: [] }), hisLine(w, "All of them nonstop, or one at a time?"))],
    ["a reply: offer", "help me", (w) => (w.env.offerRef.current = { mode: "full", at: Date.now() - 2000, item: { title: "Essay 2", course: "ENGL", due: "Friday" } })],
    ["a reply: backup offer", "not now", (w) => (w.env.feedOfferRef.current = { portal: "https://portal.example.test", at: Date.now() - 2000 })],
    ["a reply: stop", "that's enough", null],
    ["a reply: repeat", "repeat that", (w) => hisLine(w, "Here is your due list.")],
    ["dropped", "open study", null],
    ["dropped", "tell sarah i failed the chem exam", null],
    ["dropped: a yes after a statement", "yes open study", (w) => hisLine(w, "Here is your due list.")],
    ["dropped quietly", "thanks", null],
  ];
  it.each(CASES)("%s: '%s'", async (_what, line, setup) => {
    const { w } = await reopened((x) => setup?.(x));
    await roomLine(w, line);
    await settle(w);
    NEVER_HEARD(w, line);
    expect(w.calls("route"), "no route at all").toEqual([]);
    expect(w.calls("getRoute"), "no getRoute at all").toEqual([]);
    expect(w.calls("runPending"), "no runPending at all").toEqual([]);
    expect(w.calls("setPendingCmd"), "no card at all").toEqual([]);
    expect(leftTheMac(w), "nothing left the renderer").toEqual([]);
  });
  it("the one allowed exit: a yes to his question goes on as the single word 'yes' and nothing else", async () => {
    const { w } = await reopened((x) => hisLine(x, "Want me to draft it?"));
    await roomLine(w, "yes");
    await settle(w);
    expect(w.calls("route").map((a) => a[0])).toEqual(["yes"]);
    expect(w.calls("getRoute").map((a) => a[0]).filter((x) => x !== "yes"), "the router, if asked, hears only the word").toEqual([]);
    expect(w.calls("setPendingCmd")).toEqual([]);
    expect(w.calls("runPending").map((a) => a[0]).filter((x) => x !== "yes")).toEqual([]);
  });
  it("each reply is handed to its own handler exactly once", async () => {
    const { w } = await reopened(openOpening);
    await roomLine(w, "teach it");
    await settle(w);
    expect(w.calls("answerOpen").map((a) => (a[0] as { q: string }).q), `one dispatch: ${roads(w)}`).toEqual(["opening"]);
    expect(w.calls("homeworkRoute").length, "one homeworkRoute").toBe(1);
  });
});

describe("T20: free text with no name is strict: 'Which problem?' and 'say their email'", () => {
  afterEach(() => void vi.useRealTimers());
  it("FIX PROVES: his 'Which problem? ...' then 'number five' with no name: nothing is picked, the hint shows", async () => {
    const { w, host } = await reopened((x) => hisLine(x, "Which problem? Point me to it or say its number.", 1000));
    await roomLine(w, "number five");
    await settle(w);
    // (part C, C9, deliberate: he asked and the line looks like the answer, so it is never met with silence: one spoken
    // hint. Still nothing is picked)
    STARTED_NOTHING(w, host, "number five");
    expect(said(w)).toEqual(["Press the mic to answer that."]);
  });
  it("FIX PROVES: his 'say their email' then an address with no name: no draft is made, nothing is sent, the hint shows", async () => {
    const { w, host } = await reopened((x) => {
      x.env.pendingAddr.current = { request: "email sarah about the project", name: "Sarah", at: Date.now() };
      hisLine(x, "I couldn't find Sarah's email. What's their address?", 1000);
    });
    await roomLine(w, "sarah at example dot com");
    await settle(w);
    DROPPED_WITH_HINT(w, host, "sarah at example dot com");
    expect(w.calls("startDraft"), "no draft").toEqual([]);
    expect(w.env.pendingAddr.current, "still asking").not.toBeNull();
  });
  it("PINS (passes on main): a no to 'say their email' still works through row 14 (his line ended in a question)", async () => {
    const { w } = await reopened((x) => hisLine(x, "I couldn't find Sarah's email. What's their address?", 1000));
    await roomLine(w, "no");
    await settle(w);
    expect(w.calls("route").map((a) => a[0]), roads(w)).toEqual(["no"]);
    expect(missShown(w)).toBe(false);
  });
});

// =================================================================================================================
// The log lines: labels and lengths, never words
// =================================================================================================================
describe("the log lines of the gate carry a label and lengths, never the words (fails on main)", () => {
  afterEach(() => void vi.useRealTimers());
  const GATE_LABELS = ["reopened_reply", "reopened_needs_name", "reopened_quiet"];
  const gateLogs = (w: World) => w.calls("bb").filter((a) => GATE_LABELS.includes(String(a[0])));
  it("reopened_needs_name: exactly { chars }", async () => {
    const { w } = await reopened();
    await roomLine(w, "tell sarah i failed the chem exam");
    expect(gateLogs(w)).toEqual([["reopened_needs_name", { chars: "tell sarah i failed the chem exam".length }]]);
  });
  it("reopened_quiet: exactly { chars }", async () => {
    const { w } = await reopened();
    await roomLine(w, "thank you so much");
    expect(gateLogs(w)).toEqual([["reopened_quiet", { chars: "thank you so much".length }]]);
  });
  it.each([
    ["opening", "teach it", (w: World) => openOpening(w)],
    ["queue", "nonstop", (w: World) => ((w.env.problemQ.current = { waiting: true, choosing: true, nonstop: false, i: 0, problems: [] }), hisLine(w, "All of them nonstop, or one at a time?"))],
    ["stop", "that's enough", () => {}],
    ["repeat", "repeat that", (w: World) => hisLine(w, "Here is your due list.")],
    ["offer", "help me", (w: World) => (w.env.offerRef.current = { mode: "full", at: Date.now() - 2000, item: { title: "Essay 2", course: "ENGL", due: "Friday" } })],
    ["said", "yes", (w: World) => hisLine(w, "Want me to draft it?")],
  ])("reopened_reply (%s): exactly { kind, chars }, and no word of the line anywhere in it", async (q, line, setup) => {
    const { w } = await reopened((x) => setup(x));
    await roomLine(w, line);
    const logs = gateLogs(w);
    expect(logs.map((a) => a[0]), `one reply logged: ${roads(w)}`).toEqual(["reopened_reply"]);
    // (round 2, R2-5, deliberate: the label key is "kind", not "q". The quiet log keeps a label only under a label key
    // (src/main/blackbox.ts LABEL_KEYS has "kind", not "q"), so "q" was logged as "(11 chars)")
    expect(logs[0][1], "kind and chars only").toEqual({ kind: q, chars: line.length });
    expect(JSON.stringify(logs[0]).toLowerCase(), "no word of the line").not.toMatch(new RegExp(`"${line.replace(/'/g, "'")}"`, "i"));
  });
  it("a line with the name, or after a press, logs none of the gate labels", async () => {
    {
      const { w } = await reopened();
      await roomLine(w, "Milo, open study");
      expect(gateLogs(w)).toEqual([]);
      vi.useRealTimers();
    }
    {
      const { w } = await reopened();
      await pttLine(w, "open study");
      expect(gateLogs(w)).toEqual([]);
    }
  });
});

// =================================================================================================================
// Rows 11 and 12 (a hands task asked, a draft waits) and part B's final hints, as part A's handlers meet them
// (SPEC2 section 2 rows 10, 11, 12 and part B1, B2, B5 at the final part B head 7c38ce4)
// =================================================================================================================
describe("T21: a hands task asked something (row 11): a no-name no cancels, a no-name yes never runs it, and the ask ages out after 2 minutes", () => {
  afterEach(() => void vi.useRealTimers());
  it("T21 'yes' 5 s after the ask: taskAnswer(true, false), runTask never, TASK_YES_HOW said once, the ask stays", async () => {
    const { w } = await reopened((x) => askTask(x, 5000));
    await roomLine(w, "yes");
    await settle(w);
    expect(w.calls("taskAnswer"), `taskAnswer(yes, not sure) ran once: ${roads(w)}`).toEqual([[true, false]]);
    expect(ran(w), `a room yes runs nothing: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((s) => s === TASK_YES_HOW), "he says how (press only)").toEqual([TASK_YES_HOW]);
    expect(w.env.pendingTask.current, "the question is still open for the student's own yes").toBe(TASK);
    expect(missShown(w), "an answer is not a missed name").toBe(false);
  });
  it("T21 a second 'yes' in the same ask (he already said how): only the bubble, he does not say it again", async () => {
    const { w } = await reopened((x) => {
      askTask(x, 5000);
      x.env.taskYesTold = { current: true };
    });
    await roomLine(w, "yeah sure");
    await settle(w);
    expect(ran(w), `runs nothing: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((s) => s === TASK_YES_HOW), "not said a second time").toEqual([]);
    expect(bubbles(w), "shown as a hint").toContain(TASK_YES_HOW);
  });
  it("T21 'no' with no name cancels the ask (the safe direction), runs nothing", async () => {
    const { w } = await reopened((x) => askTask(x, 5000));
    await roomLine(w, "no");
    await settle(w);
    expect(w.calls("taskAnswer"), roads(w)).toEqual([[false, false]]);
    expect(ran(w)).toEqual([]);
    expect(w.env.pendingTask.current, "cancelled").toBeNull();
    expect(said(w)).toContain("No problem, I won't.");
  });
  it.each(["ok cool", "sure whatever", "yes open study", "open study"])("T21 '%s' is not an answer to the task's question: nothing runs, taskAnswer is not called", async (line) => {
    const { w } = await reopened((x) => askTask(x, 5000));
    await roomLine(w, line);
    await settle(w);
    expect(w.calls("taskAnswer"), `not dispatched: ${roads(w)}`).toEqual([]);
    expect(ran(w)).toEqual([]);
    expect(w.calls("route"), "no router").toEqual([]);
  });
  it("T21b (openState reads taskAsked(), not !!pendingTask.current): asked 3 minutes ago, a room 'yes' is not an answer: taskAnswer is not called and nothing runs", async () => {
    const { w } = await reopened((x) => askTask(x, 180_000));
    await roomLine(w, "yes");
    await settle(w);
    expect(w.calls("taskAnswer"), `a stale ask is no open question: ${roads(w)}`).toEqual([]);
    expect(w.calls("answerOpen").filter((a) => (a[0] as { q: string }).q === "task"), "no task reply was dispatched").toEqual([]);
    expect(ran(w), roads(w)).toEqual([]);
    expect(w.env.pendingTask.current, "taskAsked() let go of the old ask").toBeNull();
    expect(said(w), "a room yes never gets the timed-out line (that is for the student's own yes)").not.toContain("That question timed out. Tell me again what you want.");
  });
  it("T21b the same for 'no' after 3 minutes: not dispatched", async () => {
    const { w } = await reopened((x) => askTask(x, 180_000));
    await roomLine(w, "no");
    await settle(w);
    expect(w.calls("taskAnswer"), roads(w)).toEqual([]);
    expect(ran(w)).toEqual([]);
  });
  it("T21c (PINS: passes on main) the student's press, then 'yes': the task runs once", async () => {
    const { w } = await reopened((x) => askTask(x, 5000));
    await pttLine(w, "yes");
    await settle(w);
    expect(ran(w).length, `runTask once: ${roads(w)}`).toBe(1);
    expect(said(w)).not.toContain(TASK_YES_HOW);
  });
});

describe("T22: a Gmail draft or calendar event waits (row 12): a no-name no cancels, a no-name yes never sends, and the ask ages out after 60 s", () => {
  afterEach(() => void vi.useRealTimers());
  const draft = (x: World, ageMs: number, kind: "send" | "event" = "send") => {
    x.env.pendingGoogle.current = kind === "send" ? { kind: "send", draftId: "draft-1", at: Date.now() - ageMs } : { kind: "event", ev: { title: "Dinner" }, at: Date.now() - ageMs };
  };
  it("T22 'yes' 5 s after the draft: googleVoice, nothing sent, GOOGLE_YES_HOW said once, the draft stays", async () => {
    const { w } = await reopened((x) => draft(x, 5000));
    await roomLine(w, "yes");
    await settle(w);
    expect(w.calls("googleVoice").length, `googleVoice ran: ${roads(w)}`).toBe(1);
    expect(w.calls("googleVoice")[0][1], "with sure false").toBe(false);
    expect(w.calls("google_send"), `not sent: ${roads(w)}`).toEqual([]);
    expect(said(w).filter((s) => s === GOOGLE_YES_HOW), "he says how (press only)").toEqual([GOOGLE_YES_HOW]);
    expect(w.env.pendingGoogle.current, "still waiting for a real yes").not.toBeNull();
    expect(w.calls("route"), "the one exit: the word never reaches the router").toEqual([]);
  });
  it("T22 a calendar event waits: a room 'yes' adds nothing", async () => {
    const { w } = await reopened((x) => draft(x, 5000, "event"));
    await roomLine(w, "yes");
    await settle(w);
    expect(w.calls("google_event_add"), roads(w)).toEqual([]);
    expect(w.env.pendingGoogle.current).not.toBeNull();
  });
  it("T22 'no' with no name cancels, nothing is sent", async () => {
    const { w } = await reopened((x) => draft(x, 5000));
    await roomLine(w, "no");
    await settle(w);
    expect(w.calls("googleVoice").length, roads(w)).toBe(1);
    expect(w.calls("google_send")).toEqual([]);
    expect(w.env.pendingGoogle.current, "cancelled").toBeNull();
  });
  it.each(["yes send it to everyone", "send it", "ok cool"])("T22 '%s': whatever the gate does with it, nothing is sent and the router never hears it", async (line) => {
    const { w } = await reopened((x) => draft(x, 5000));
    await roomLine(w, line);
    await settle(w);
    expect(w.calls("google_send"), `never sent: ${roads(w)}`).toEqual([]);
    expect(w.calls("route"), "no router").toEqual([]);
  });
  it("T22 the draft is 90 s old: a room 'yes' is not an answer, googleVoice is not called", async () => {
    const { w } = await reopened((x) => draft(x, 90_000));
    await roomLine(w, "yes");
    await settle(w);
    expect(w.calls("googleVoice"), roads(w)).toEqual([]);
    expect(w.calls("google_send")).toEqual([]);
  });
  it("T22 (PINS: passes on main) the student's press, then 'yes': sent once", async () => {
    const { w } = await reopened((x) => draft(x, 5000));
    await pttLine(w, "yes");
    await settle(w);
    expect(w.calls("google_send"), `sent once: ${roads(w)}`).toEqual([["draft-1"]]);
  });
});

describe("T17c: the offer's 'do it' hint is said once per offer, then only shown (part B2 final: DO_NEEDS_PRESS, never the name)", () => {
  afterEach(() => void vi.useRealTimers());
  const item = { title: "Essay 2", course: "ENGL 10803", due: "Friday" };
  it("a first 'do it for me' is said once; the offer and its buttons stay, nothing starts", async () => {
    const { w } = await reopened((x) => (x.env.offerRef.current = { mode: "full", at: Date.now() - 3000, item }));
    await roomLine(w, "do it for me");
    await settle(w);
    expect(said(w).filter((s) => s === DO_NEEDS_PRESS), "said once").toEqual([DO_NEEDS_PRESS]);
    expect(w.calls("doItForMe"), "nothing was started").toEqual([]);
    expect(w.calls("startHomework")).toEqual([]);
    expect(w.env.offerRef.current, "the offer is still open").not.toBeNull();
  });
  it("a second one for the same offer is only a bubble", async () => {
    const { w } = await reopened((x) => {
      x.env.offerRef.current = { mode: "full", at: Date.now() - 3000, item };
      x.env.offerHowTold = { current: true };
    });
    await roomLine(w, "just do it yourself");
    await settle(w);
    expect(said(w).filter((s) => s === DO_NEEDS_PRESS), "not said again").toEqual([]);
    expect(bubbles(w), "shown as a hint").toContain(DO_NEEDS_PRESS);
    expect(w.calls("doItForMe")).toEqual([]);
    expect(w.env.offerRef.current, "the offer is still open").not.toBeNull();
  });
  it("the hint never says the name: every hint a reopened-mic reply can show says press or tap only", () => {
    for (const h of [TASK_YES_HOW, DO_NEEDS_PRESS, GOOGLE_YES_HOW]) expect(h, `no "Milo" in: ${h}`).not.toMatch(/milo/i);
  });
});

// =================================================================================================================
// The shapes the builder must use (the harness finds these by their text, so a wrong spelling fails here, loudly)
// =================================================================================================================
describe("source shape (SPEC2 section 3.2): the harness reads App by these spellings", () => {
  it("App declares `const openState = (): OpenState =>`, and its task field is taskAsked(), never !!pendingTask.current", () => {
    expect(APP, "const openState = ...").toMatch(/\n\s*const openState = \(\): OpenState => \(\{/);
    const d = declOf("openState") ?? "";
    expect(d, "declOf finds it").not.toBe("");
    expect(d, "task reads the 2 minute expiry").toMatch(/\btask: taskAsked\(\)/);
    expect(d, "not the bare ref").not.toMatch(/pendingTask\.current/);
    expect(d, "it reads refs only (no say, no bb, no state setter)").not.toMatch(/\b(?:say|bb|setBubble|setMood)\(/);
  });
  it("App sets `answerOpenRef.current = (` once, with a case for every reply kind", () => {
    expect(APP.split("answerOpenRef.current = (").length - 1, "exactly one assignment").toBe(1);
    expect(ANSWER_OPEN_FN, "the harness can read it").not.toBeNull();
    for (const q of ["queue", "stop", "speed", "repeat", "opening", "walk", "worked", "nav", "reexplain", "lesson_line", "offer", "task", "google", "feed", "said"]) expect(ANSWER_OPEN_FN, `case ${q}`).toContain(`"${q}"`);
  });
  it("App declares `const stopEverything` and `const problemSetAnswer`, and the gate calls openReply(text, openState())", () => {
    expect(declOf("stopEverything"), "stopEverything").not.toBeNull();
    expect(declOf("problemSetAnswer"), "problemSetAnswer").not.toBeNull();
    expect(APP).toMatch(/openReply\(text, openState\(\)\)/);
    expect(APP).toMatch(/saidDoneAt\.current = Date\.now\(\)/);
  });
});

// =================================================================================================================
// ROUND 2 (PR #207, brief /home/claude/privacy/A-ROUND2.md): R2-2 free-text asks, R2-3 press-only hints, R2-4 a question
// counts only when his line finished, R2-5 the log label survives the quiet log.
//
// Names the builder must use (App.tsx, exactly):
//   const FREE_TEXT_HOW = "To answer that, press the mic and say it.";   (App.tsx, next to TASK_YES_HOW)
//   const saidStartAt = useRef(0);   set in say(), beside lastSaid.current = text (not for progress lines):
//                                    saidStartAt.current = Date.now();   openState reads it (R2-4)
//   OPENING_SURE_DO (src/main/lessonParts.ts), keeps its name:  "To do it, tap Do it, or press the mic and say do it."
//   DO_NEEDS_NAME   (src/main/lessonDecider.ts), keeps its name: "To have me do it, tap Do it for me, or press the mic and say do it for me."
//   bb("reopened_reply", { kind: <reply kind>, chars: <length> })       (key "kind", not "q": R2-5)
// =================================================================================================================
const FREE_TEXT_HOW = "To answer that, press the mic and say it.";
const ADDR_HOW = "To give the address, press the mic and say it.";

/** The real say() of App does three things the recorder does not: lastSaid, when it started and when it finished. The
 *  hint he says is his last line, and it is no question. (So a second room "yes" sees a last line with no "?".) */
const realSay = (w: World) => {
  const rec = w.env.say as (...a: unknown[]) => unknown;
  w.env.say = (...a: unknown[]) => {
    const r = rec(...a);
    w.env.lastSaid.current = String(a[0]);
    w.env.saidStartAt.current = Date.now();
    w.env.saidDoneAt.current = Date.now();
    return r;
  };
};
type FreeAsk = {
  name: string;
  /** what he last said (it ends in a question mark) */
  ask: string;
  /** the ask is open, made `ageMs` ago */
  set: (w: World, ageMs?: number) => void;
  open: (w: World) => boolean;
  /** how long the ask stays open for App's own consumer, in ms */
  window: number;
  /** a line that answers it, as a press says it, and what the effect must be */
  answer: string;
  named: string;
  pressedEffect: (w: World) => boolean;
};
const miloCalls = (w: World, path: RegExp) => w.log.filter((l) => l.what === "milo" && path.test(String(l.args[0])));
const FREE_ASKS: FreeAsk[] = [
  {
    name: "paperTopic",
    ask: "Sure. What's it about?",
    set: (w, age = 2000) => void (w.env.paperTopic.current = { base: "write a paper", at: Date.now() - age }),
    open: (w) => w.env.paperTopic.current !== null,
    window: 90_000,
    answer: "the french revolution",
    named: "Milo, the french revolution",
    pressedEffect: (w) => w.calls("startPaper").length === 1 && String(w.calls("startPaper")[0][0]) === "write a paper on the french revolution",
  },
  {
    name: "lectureClassAsk",
    ask: "Which class was that?",
    set: (w, age = 2000) => void (w.env.lectureClassAsk.current = { id: "lec-1", at: Date.now() - age }),
    open: (w) => w.env.lectureClassAsk.current !== null,
    window: 120_000,
    answer: "stats",
    named: "Milo, stats",
    pressedEffect: (w) => miloCalls(w, /^milo\.lecture\.file$/).length === 1 && miloCalls(w, /^milo\.lecture\.file$/)[0].args[1] === "lec-1" && miloCalls(w, /^milo\.lecture\.file$/)[0].args[2] === "stats",
  },
  {
    name: "pendingAddr",
    ask: "I couldn't find Sarah's email. What's their address?",
    set: (w, age = 2000) => void (w.env.pendingAddr.current = { request: "email sarah about the project", name: "Sarah", at: Date.now() - age }),
    open: (w) => w.env.pendingAddr.current !== null,
    window: 60_000,
    answer: "sarah at example dot com",
    named: "Milo, sarah at example dot com",
    pressedEffect: (w) => w.calls("startDraft").length === 1 && String(w.calls("startDraft")[0][0]).includes("sarah@example.com"),
  },
];
/** Anything a free-text ask's consumer does with a line: a paper started, a lecture filed, a draft started with an address. */
const consumedByAsk = (w: World) => [...w.calls("startPaper"), ...miloCalls(w, /^milo\.lecture\.file$/).map((l) => l.args), ...w.calls("startDraft")];
const startFreeWorld = async (a: FreeAsk, ageMs = 2000, askedAgo = 1000) => {
  const { w, host } = await reopened((x) => {
    x.env.startPaper = (...args: unknown[]) => void x.log.push({ what: "startPaper", args });
    a.set(x, ageMs);
    hisLine(x, a.ask, askedAgo);
  });
  realSay(w);
  return { w, host };
};
/** The log carries no word of the line: every call but his fixed hints, as text; and no bb payload loses anything to the quiet log. */
const NO_WORDS = async (w: World, line: string, label: string) => {
  const { redactWords } = (await vi.importActual("../src/main/blackbox")) as { redactWords: (v: unknown, k?: string) => unknown };
  const body = w.log
    .filter((l) => !((l.what === "say" || l.what === "bubble") && [FREE_TEXT_HOW, NEW_HINT, ADDR_HOW].includes(String(l.args[0]))))
    .map((l) => l.what + " " + JSON.stringify(l.args.filter((a) => typeof a !== "function")))
    .join("\n")
    .toLowerCase();
  expect(body, `${label}: the line "${line}" is in no log, say or bubble argument`).not.toContain(`"${line.toLowerCase()}"`);
  for (const a of w.calls("bb")) {
    expect(redactWords(a[1] ?? {}), `${label}: bb ${String(a[0])} holds labels and numbers only (the quiet log would change nothing)`).toEqual(a[1] ?? {});
  }
};
const hintsShown = (w: World, hint: string) => ({ said: said(w).filter((s) => s === hint).length, bubble: bubbles(w).filter((b) => b === hint).length });

describe("R2-2 (fails on b1c5536): a free-text ask is open: a room yes / ok / sure is NOT its answer; one fixed press-only hint, once per ask, then a bubble only", () => {
  afterEach(() => void vi.useRealTimers());
  const LINES = ["yes", "ok", "sure", "yeah"];
  for (const a of FREE_ASKS) {
    it.each(LINES)(`${a.name}: his '${a.ask}' then a room '%s': nothing is consumed, row 14 does not fire, FREE_TEXT_HOW said once, the ask stays open`, async (line) => {
      const { w, host } = await startFreeWorld(a);
      await roomLine(w, line);
      await settle(w);
      expect(consumedByAsk(w), `the ask did not take '${line}': ${roads(w)}`).toEqual([]);
      STARTED_NOTHING(w, host, `${a.name} '${line}'`);
      expect(w.calls("routeAgain"), "row 14 did not fire (no routeAgain)").toEqual([]);
      expect(w.calls("route"), "nothing was handed to the router road").toEqual([]);
      expect(hintsShown(w, FREE_TEXT_HOW), `the fixed hint, said once: ${roads(w)}`).toEqual({ said: 1, bubble: 0 });
      expect(missShown(w), "one fixed hint, not NEW_HINT as well").toBe(false);
      expect(a.open(w), "the ask is still open").toBe(true);
      expect(ranEffects(w).filter((k) => k !== "say"), "no handler or effect ran").toEqual([]);
      await NO_WORDS(w, line, `${a.name} '${line}'`);
    });
    it(`${a.name}: a second room line for the same ask: the bubble only (not said again), still nothing consumed, still open`, async () => {
      const { w } = await startFreeWorld(a);
      await roomLine(w, "yes");
      await settle(w);
      await reopenMic(w);
      await roomLine(w, "ok", 1);
      await settle(w);
      expect(consumedByAsk(w), roads(w)).toEqual([]);
      const h = hintsShown(w, FREE_TEXT_HOW);
      expect(h.said, `said once only: ${roads(w)}`).toBe(1);
      expect(h.bubble, `the second one is a bubble: ${roads(w)}`).toBeGreaterThanOrEqual(1);
      expect(a.open(w), "still open").toBe(true);
      expect(w.calls("routeAgain"), "row 14 never fired").toEqual([]);
    });
    it(`${a.name}: 'do it' (a fixed go word) is not its answer either`, async () => {
      const { w } = await startFreeWorld(a);
      await roomLine(w, "do it");
      await settle(w);
      expect(consumedByAsk(w), `'do it' was not taken as an answer: ${roads(w)}`).toEqual([]);
      expect(w.calls("routeAgain"), "row 14 did not fire").toEqual([]);
      expect(a.open(w), "still open").toBe(true);
      expect(ranEffects(w).filter((k) => k !== "say"), "no handler ran").toEqual([]);
    });
    it(`${a.name}: a room line that is the answer itself ('${a.answer}', no name): consumed by nothing, the ask stays open`, async () => {
      const { w, host } = await startFreeWorld(a);
      await roomLine(w, a.answer);
      await settle(w);
      expect(consumedByAsk(w), roads(w)).toEqual([]);
      STARTED_NOTHING(w, host, `${a.name} room answer`);
      expect(a.open(w), "still open").toBe(true);
    });
    it.each(["Milo, yes", "Milo, sure"])(`${a.name}: '%s' (named but unsure: the name never makes a line sure on this mic): not its answer, press-only hint, still open`, async (line) => {
      const { w } = await startFreeWorld(a);
      await roomLine(w, line);
      await settle(w);
      expect(consumedByAsk(w), `the ask did not take '${line}': ${roads(w)}`).toEqual([]);
      const h = hintsShown(w, FREE_TEXT_HOW);
      expect(h.said + h.bubble, `the fixed hint shows: ${roads(w)}`).toBeGreaterThanOrEqual(1);
      expect(a.open(w), "still open").toBe(true);
      for (const t of [...said(w), ...bubbles(w)]) expect(t, `no "Milo" in a hint: ${t}`).not.toMatch(/milo/i);
    });
    it(`${a.name}: '${a.named}' (named but unsure): not consumed, a press-only hint shows, still open`, async () => {
      const { w } = await startFreeWorld(a);
      await roomLine(w, a.named);
      await settle(w);
      expect(consumedByAsk(w), `the ask did not take the named line: ${roads(w)}`).toEqual([]);
      const shown = [...said(w), ...bubbles(w)];
      expect(shown.some((t) => t === FREE_TEXT_HOW || (a.name === "pendingAddr" && t === ADDR_HOW)), `a fixed press-only hint shows: ${JSON.stringify(shown)}`).toBe(true);
      expect(a.open(w), "still open").toBe(true);
      for (const t of shown) expect(t, `no "Milo" in a hint: ${t}`).not.toMatch(/milo/i);
    });
    it(`${a.name} (PINS: passes on b1c5536): the student's press, then '${a.answer}': it works as before`, async () => {
      const { w } = await startFreeWorld(a);
      await pttLine(w, a.answer);
      await settle(w);
      expect(a.pressedEffect(w), `a pressed answer is taken: ${roads(w)} ${JSON.stringify(consumedByAsk(w))}`).toBe(true);
      expect(hintsShown(w, FREE_TEXT_HOW), "no hint after a press").toEqual({ said: 0, bubble: 0 });
    });
    // (part C, ruling D7, deliberate: after an ask that ran out, a bare room "yes" answers nothing and routes nothing)
    it(`${a.name} (D7): the ask ran out (${a.window / 1000 + 10} s old): a room 'yes' routes nothing, answers nothing, and his words go nowhere`, async () => {
      const { w, host } = await startFreeWorld(a, a.window + 10_000);
      await roomLine(w, "yes");
      await settle(w);
      expect(consumedByAsk(w), `nothing took it: ${roads(w)}`).toEqual([]);
      STARTED_NOTHING(w, host, `${a.name} 'yes' after the ask ran out`);
      expect(w.calls("route"), "nothing was routed").toEqual([]);
      expect(w.calls("routeAgain"), "row 14 did not fire").toEqual([]);
      expect(hintsShown(w, FREE_TEXT_HOW), "no free-text hint for an ask that ran out").toEqual({ said: 0, bubble: 0 });
      await NO_WORDS(w, "yes", `${a.name} after the ask ran out`);
    });
    it(`${a.name} (D7, PINS: as on 22373ac): the ask ran out: a pressed 'yes', and a 'Milo, yes' with the name heard, still go on as 'yes'`, async () => {
      for (const how of [pttLine, namedLine]) {
        const { w } = await startFreeWorld(a, a.window + 10_000);
        await how(w, how === namedLine ? "Milo, yes" : "yes");
        await settle(w);
        expect(w.calls("route").map((x) => x[0]), `${how === namedLine ? "named" : "pressed"}: ${roads(w)}`).toEqual(["yes"]);
        expect(consumedByAsk(w), "the old ask took nothing").toEqual([]);
        expect(hintsShown(w, FREE_TEXT_HOW)).toEqual({ said: 0, bubble: 0 });
        vi.useRealTimers();
      }
    });
  }
});

describe("R2-2 (PINS: passes on b1c5536): a 'no' to a free-text ask is the safe direction and still works through row 14", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(FREE_ASKS)("$name: room 'no' goes on as exactly the one word no", async (a) => {
    const { w } = await startFreeWorld(a);
    await roomLine(w, "no");
    await settle(w);
    expect(w.calls("route").map((x) => x[0]), roads(w)).toEqual(["no"]);
    expect(consumedByAsk(w), "nothing was filed, started or drafted").toEqual([]);
  });
});

// =================================================================================================================
// R2-3: the hints the gate reaches say press or tap only, and none holds "Milo"
// =================================================================================================================
const OPENING_SURE_DO_NEW = "To do it, tap Do it, or press the mic and say do it.";
const DO_NEEDS_NAME_NEW = "To have me do it, tap Do it for me, or press the mic and say do it for me.";
describe("R2-3 (fails on b1c5536): OPENING_SURE_DO and DO_NEEDS_NAME are press-only", () => {
  afterEach(() => void vi.useRealTimers());
  it("the two constants keep their names and say press or tap only, word for word", async () => {
    const { DO_NEEDS_NAME } = await import("../src/main/lessonDecider");
    expect(OPENING_SURE_DO).toBe(OPENING_SURE_DO_NEW);
    expect(DO_NEEDS_NAME).toBe(DO_NEEDS_NAME_NEW);
    expect(OPENING_SURE_DO).not.toMatch(/milo/i);
    expect(DO_NEEDS_NAME).not.toMatch(/milo/i);
  });
  it("opening pending, room 'do it': he says OPENING_SURE_DO (the new press-only words), once, nothing starts, the question stays open", async () => {
    const { w } = await reopened(openOpening);
    await roomLine(w, "do it");
    await settle(w);
    expect(w.calls("look"), roads(w)).toEqual([]);
    expect(said(w).filter((s) => s === OPENING_SURE_DO_NEW), `he says the press-only line: ${JSON.stringify(said(w))}`).toEqual([OPENING_SURE_DO_NEW]);
    expect(w.env.opening.current.pending(Date.now()), "still open").toBe(true);
    for (const t of [...said(w), ...bubbles(w)]) expect(t, `no "Milo" in what he says or shows: ${t}`).not.toMatch(/milo/i);
  });
  it("opening pending, 'Milo, do it' (named but unsure): the same press-only line, no \"Milo\" in it", async () => {
    const { w } = await reopened(openOpening);
    await roomLine(w, "Milo, do it");
    await settle(w);
    expect(w.calls("look"), roads(w)).toEqual([]);
    for (const t of [...said(w), ...bubbles(w)]) expect(t, `no "Milo" in what he says or shows: ${t}`).not.toMatch(/milo/i);
    expect(said(w), `the press-only line is said: ${JSON.stringify(said(w))}`).toContain(OPENING_SURE_DO_NEW);
  });
});

// =================================================================================================================
// R2-4: a question is open only after his line FINISHED
// =================================================================================================================
/** His last line, as say() sets it: it STARTED `startAgoMs` ago; the last line that finished, finished `doneAgoMs` ago. When
 *  start is later than done, he is still in the middle of saying this line. */
const hisLineMid = (w: World, text: string, startAgoMs: number, doneAgoMs: number) => {
  w.env.lastSaid.current = text;
  w.env.saidStartAt.current = Date.now() - startAgoMs;
  w.env.saidDoneAt.current = Date.now() - doneAgoMs;
};
describe("R2-4 (fails on b1c5536): a line that arrives while he is still asking is not an answer", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["yes", "ok", "sure", "no"])("row 14: he started 'Want me to draft it?' 0.5 s ago, the line before finished 5 s ago: a room '%s' answers nothing", async (line) => {
    const { w, host } = await reopened((x) => hisLineMid(x, "Want me to draft it?", 500, 5000));
    await roomLine(w, line);
    await settle(w);
    STARTED_NOTHING(w, host, `${line} mid-question`);
    expect(w.calls("routeAgain"), "no routeAgain").toEqual([]);
    expect(w.calls("route"), "nothing goes on").toEqual([]);
    expect(ranEffects(w), "no handler ran").toEqual([]);
  });
  it("row 14 (PINS: passes on b1c5536): the same question, finished 1 s ago (it started 3 s ago): a room 'yes' goes on as one fixed word", async () => {
    const { w } = await reopened((x) => hisLineMid(x, "Want me to draft it?", 3000, 1000));
    await roomLine(w, "yes");
    await settle(w);
    expect(w.calls("route").map((a) => a[0]), roads(w)).toEqual(["yes"]);
  });
  it("row 14 (PINS): a line that started and finished in the same instant counts as finished (done is not before start)", async () => {
    const { w } = await reopened((x) => hisLineMid(x, "Want me to draft it?", 1000, 1000));
    await roomLine(w, "yes");
    await settle(w);
    expect(w.calls("route").map((a) => a[0]), roads(w)).toEqual(["yes"]);
  });
  it("a free-text ask's hint does not depend on it: the ask is open, he is mid-line, a room 'yes' still consumes nothing", async () => {
    const a = FREE_ASKS[0];
    const { w } = await reopened((x) => {
      x.env.startPaper = (...args: unknown[]) => void x.log.push({ what: "startPaper", args });
      a.set(x);
      hisLineMid(x, a.ask, 500, 5000);
    });
    await roomLine(w, "yes");
    await settle(w);
    expect(consumedByAsk(w), roads(w)).toEqual([]);
    expect(w.calls("routeAgain"), "no routeAgain").toEqual([]);
  });
  it("row 1 (a set of problems, 'nonstop, or one at a time?'): he is mid-question, a room 'nonstop' picks nothing", async () => {
    const { w, host } = await reopened((x) => {
      x.env.problemQ.current = { waiting: true, choosing: true, nonstop: false, i: 0, problems: [] };
      hisLineMid(x, "All of them nonstop, or one at a time?", 500, 5000);
    });
    await roomLine(w, "nonstop");
    await settle(w);
    DROPPED_WITH_HINT(w, host, "nonstop mid-question");
    expect(w.calls("startProblems"), "no set started").toEqual([]);
  });
  it("row 1 (PINS: passes on b1c5536): the same question, finished 2 s ago: 'nonstop' starts the set", async () => {
    const { w } = await reopened((x) => {
      x.env.problemQ.current = { waiting: true, choosing: true, nonstop: false, i: 0, problems: [] };
      hisLineMid(x, "All of them nonstop, or one at a time?", 4000, 2000);
    });
    await roomLine(w, "nonstop");
    await settle(w);
    expect(w.calls("startProblems").length, roads(w)).toBe(1);
  });
  it("row 9 (a lesson is up): he is mid-line, a room 'how did you get that' reaches the lesson door never", async () => {
    const { w, host } = await lessonUp(false, (x) => hisLineMid(x, "Here is the second step.", 500, 5000));
    await roomLine(w, "how did you get that");
    await settle(w);
    DROPPED_WITH_HINT(w, host, "lesson line mid-line");
    expect(w.calls("lessonLine"), "the lesson door was not reached").toEqual([]);
  });
  it("row 9 (PINS: passes on b1c5536): his line finished 1 s ago: 'how did you get that' reaches the lesson door once", async () => {
    const { w } = await lessonUp(false, (x) => hisLineMid(x, "Here is the second step.", 3000, 1000));
    await roomLine(w, "how did you get that");
    await settle(w);
    expect(w.calls("lessonLine").length, roads(w)).toBe(1);
  });
});

// =================================================================================================================
// R2-5: the reply label survives the quiet log (through the real redactWords of src/main/blackbox.ts)
// =================================================================================================================
describe("R2-5 (fails on b1c5536): the reopened_reply label survives the quiet log; nothing else of it does", () => {
  afterEach(() => void vi.useRealTimers());
  const REPLIES: [string, string, (w: World) => void][] = [
    ["opening", "teach it", (w) => openOpening(w)],
    ["queue", "nonstop", (w) => ((w.env.problemQ.current = { waiting: true, choosing: true, nonstop: false, i: 0, problems: [] }), hisLine(w, "All of them nonstop, or one at a time?"))],
    ["stop", "that's enough", () => {}],
    ["repeat", "repeat that", (w) => hisLine(w, "Here is your due list.")],
    ["offer", "help me", (w) => (w.env.offerRef.current = { mode: "full", at: Date.now() - 2000, item: { title: "Essay 2", course: "ENGL", due: "Friday" } })],
    ["said", "yes", (w) => hisLine(w, "Want me to draft it?")],
    ["said", "no", (w) => hisLine(w, "Want me to draft it?")],
  ];
  it.each(REPLIES)("%s ('%s'): after redactWords the kind label is still there, with the length, and nothing else", async (q, line, setup) => {
    const { redactWords } = (await vi.importActual("../src/main/blackbox")) as { redactWords: (v: unknown, k?: string) => unknown };
    const { w } = await reopened((x) => setup(x));
    await roomLine(w, line);
    await settle(w);
    const logged = w.calls("bb").filter((a) => a[0] === "reopened_reply");
    expect(logged.length, `one reply logged: ${roads(w)}`).toBe(1);
    const red = redactWords(logged[0][1]) as Record<string, unknown>;
    expect(Object.values(red), `the label '${q}' is still in the logged line after the quiet log: ${JSON.stringify(red)}`).toContain(q);
    expect(Object.keys(red).sort(), "two keys: the label and the length").toHaveLength(2);
    expect(red, "redaction changed nothing: labels and a number only").toEqual(logged[0][1]);
    expect(Object.values(red).filter((v) => typeof v === "string" && /chars\)/.test(v)), "no value was turned into '(n chars)'").toEqual([]);
    expect(JSON.stringify(red).toLowerCase(), "no word of the line").not.toContain(`"${line.toLowerCase()}"`);
  });
  it("the other gate labels carry a length only and the quiet log changes nothing in them", async () => {
    const { redactWords } = (await vi.importActual("../src/main/blackbox")) as { redactWords: (v: unknown, k?: string) => unknown };
    const { w } = await reopened();
    await roomLine(w, "tell sarah i failed the chem exam");
    const d = w.calls("bb").find((a) => a[0] === "reopened_needs_name");
    expect(redactWords(d?.[1])).toEqual({ chars: "tell sarah i failed the chem exam".length });
  });
});

// =================================================================================================================
// The shapes the builder must use, round 2
// =================================================================================================================
describe("source shape, round 2: the names App must use", () => {
  it("App.tsx declares FREE_TEXT_HOW with the exact words, and no hint it can show tells him to say Milo", () => {
    expect(APP).toContain(`const FREE_TEXT_HOW = "${FREE_TEXT_HOW}";`);
    expect(FREE_TEXT_HOW).not.toMatch(/milo/i);
  });
  it("App.tsx keeps when his line started: const saidStartAt = useRef(0), set in say() beside lastSaid, and openState reads it", () => {
    expect(APP).toMatch(/const saidStartAt = useRef\(0\);/);
    expect(APP, "set when a (non progress) line starts").toMatch(/saidStartAt\.current = Date\.now\(\)/);
    expect(declOf("openState") ?? "", "openState reads it").toMatch(/saidStartAt\.current/);
  });
  it("the reopened_reply log line uses the key kind (a label key of the quiet log), never q", () => {
    const m = /bb\("reopened_reply", (\{[^}]*\})/.exec(APP);
    expect(m, "the bb line exists").not.toBeNull();
    expect(m![1]).toMatch(/\bkind:/);
    expect(m![1]).not.toMatch(/\bq:/);
  });
});
