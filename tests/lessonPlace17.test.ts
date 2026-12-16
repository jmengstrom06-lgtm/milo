// W2 round 17 (PR #181, review of 33e0cb8). Same harness as lessonPlace16 (the real Ears fed fake sound on a fake
// clock, App's own microphone effect RUN with the real pure helpers it imports, a REAL plan up while he waits,
// single-part and multi-part, App's REAL routeNow), and now App's REAL routeRef too: routeRef.current as App.tsx has
// it (controlWords, stripFiller, the line's trust read when it is accepted, the turn chain, convo.resolve, then
// routeNow) runs with whatever handle hands it, so a flag carried with the line goes through as App passes it. The
// turn chain and window.milo.convo.resolve are the test's own (to hold a line behind an earlier turn, or answer as
// main's convoState does).
// "The room": a line on the mic Milo reopened himself after "Your turn" (Ears mode "once", not trusted).
//
//   B1  Room talk that starts with a filler word gets past routeNow's top check while he waits. handle decides "this
//       is his answer" on the raw line (answersHim, App.tsx:6434-6439, parse(stripGo(t))); routeRef then runs
//       stripFiller (App.tsx:4700: drops a leading so / um / uh / yeah / well / and / ok / hey / alright / cool, and
//       makes opened / closed open / close); the top check (App.tsx:4881-4887) parses that changed text, gets another
//       kind, and the line falls through to the side roads (home.echo, getRoute, the router, setTalkSpeed, setFeedback,
//       home.open, rules.check, activity.list, ...).
//       PIN: while he waits, these no-name room lines on the reopened mic reach nothing but the on-Mac decider,
//       WAIT_NEEDS_NAME, or grading; all 12 setups (number or yes / no check x no card / room card / own card x single
//       or multi-part).
//       CONTRACT: "this is his wait answer" is decided once, on one string, when the line is accepted, and carried
//       with the line through routeRef (as `sure` is); routeNow's top check uses that flag, never a re-parse or a
//       live read of awaitingRef. Pinned by behavior (B1, S1, S2). The source check (routeRef or routeNow takes the
//       flag) is left as it.todo: it conflicts with quit.test.ts:266 and lessonPlace16.test.ts:773 (see B1 contract).
//   S1  The race: routeNow reads awaitingRef when it runs, after the turn chain and convo.resolve (App.tsx:4703-4724,
//       up to 1.5 s). PIN: a room line accepted as an answer during the wait is still only graded when the wait ends
//       before routeNow runs ("email my professor", "call me Jake", "lock in for 25 minutes", "flag that"), whether it
//       waits behind an earlier turn or on convo.resolve.
//   S2  convo.resolve must not rewrite a wait answer. PIN (main's real convoState, makeConvo + resolveTurn, with a
//       question of Milo's open): a room "yes" to a yes / no check is graded as "yes" and never becomes the pending
//       request (the draft); "2" to a number check is graded as "2" and never becomes "start Homework 2"; a real
//       "no" is graded as "no" and never becomes "Okay, I won't.". (Skipping convo.resolve, or grading the original
//       text, both pass.)
//   S3  A line in the "Milo ... pause ... go-ahead" window is not trusted (App.tsx handle: trusted = pushToTalk ||
//       heardWake; the go-ahead line "can't start a changing action on its own"), so while he waits it is graded.
//       When the grader says "not an answer", a spoken line gets silence (lessonDecider.ts:928, App onFeedback).
//       CONTRACT: while he waits, a not-an-answer verdict on a spoken line always says something: WAIT_NEEDS_NAME, or
//       a short named line such as "That didn't sound like an answer. What did you get?" (a constant). A typed one
//       still gets NOT_HEARD_ANSWER. (afterCheck's own spoken say stays "" for lessonPlace4 / lessonPlace5: the line
//       may come from App's onFeedback, or from a new afterCheck option.)
//   Nit wholeRepeat("can you please repeat that") is true.
//   Nit With a multi-part plan, a no-name "repeat that" replays the part (partCtl.nav repeat), the same as
//       "Milo, repeat that" (33e0cb8: it says his last line again instead).
//   Guards: everything in lessonPlace3-16; real answers still graded; trusted lines still do their work.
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
    opening: ref({ answers: () => false, route: () => null }),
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
// Round 16 helpers
// =================================================================================================================
/** What App's real routeNow did that a room line must never cause while he waits (all recorded here). */
const HARM_MILO = /^milo\.(?:google\.|flag|profile|setName|route\b)/;
const harm = (w: World) => ({
  milo: w.calls("milo").map((a) => String(a[0])).filter((p) => HARM_MILO.test(p)),
  askClasses: w.calls("askClasses").map((a) => a[0]),
  setName: w.calls("setNameState").map((a) => a[0]),
  getRoute: w.calls("getRoute").map((a) => a[0]),
  aiRoute: w.calls("ai_route").map((a) => a[0]),
});
const NO_HARM = { milo: [], askClasses: [], setName: [], getRoute: [], aiRoute: [] };
/** Every road out, for the failure messages (with what routeNow did on window.milo). */
const roads16 = (w: World) =>
  JSON.stringify(
    w.log
      .filter((l) => ["route", "runPending", "setPendingCmd", "say", "lessonLine", "nav", "setTalkSpeed", "getRoute", "ai_route", "milo", "askClasses", "setNameState", "routeNow_threw"].includes(l.what))
      .map((l) => [l.what, ...l.args.filter((a) => typeof a !== "function").map((a) => (typeof a === "string" ? a.slice(0, 70) : a))]),
  );
/** His last line was said again with no routeRef: say(lastSaid), partCtl.nav(repeat), or the lesson road on this Mac
 *  with decideOnMac's nav repeat. */
const repeatedDirect = (w: World, line: string) => {
  const viaSay = w.calls("say").some((a) => a[0] === LAST_SAID);
  const viaNav = w.calls("nav").some((a) => (a[0] as { kind?: string } | undefined)?.kind === "repeat");
  const st = stateOf(w);
  const mac = st ? (decideOnMac(line, st, false) as { do: string; nav?: { kind: string } } | null) : null;
  const viaLesson = w.calls("lessonLine").some((a) => a[0] === line && a[1] === "mac") && mac?.do === "nav" && mac.nav?.kind === "repeat";
  return viaSay || viaNav || viaLesson;
};
/** The window.milo the Ears' check goes to (App.tsx: e.wakeCheck = (wav, cmds) => window.milo.wakeCheck(wav, cmds)). */
const miloOf = (w: World) => (w.env.window as { milo: Record<string, unknown> }).milo;
/** Count the on-Mac "Milo" checks (whisper) and the model's warm-up; the check answers `r`. */
const countChecks = (w: World, r: () => Promise<string>) => {
  const n = { check: 0, prepare: 0 };
  const M = miloOf(w);
  M.wakeCheck = (..._a: unknown[]) => (n.check++, r());
  M.wakePrepare = async () => void n.prepare++;
  return n;
};
// =================================================================================================================
// Round 17 helpers
// =================================================================================================================
import { makeConvo, resolveTurn } from "../src/main/convoState";
import * as LD from "../src/main/lessonDecider";
import { talkSpeedAsked, wholeRepeat } from "../src/renderer/commands";
import { stripFiller } from "../src/renderer/decide";

/** Everything but grading, the decider and WAIT_NEEDS_NAME that a line could reach: any window.milo call but the
 *  grader's own (milo.check), and App's own side effects recorded here. (convo.resolve is recorded apart: S2.) */
const notGrading = (w: World) => ({
  milo: w.calls("milo").map((a) => String(a[0])).filter((p) => p !== "milo.check"),
  askClasses: w.calls("askClasses").map((a) => a[0]),
  getRoute: w.calls("getRoute").map((a) => a[0]),
  aiRoute: w.calls("ai_route").map((a) => a[0]),
  setName: w.calls("setNameState").map((a) => a[0]),
  lockIn: w.calls("lockStart").map((a) => a[0]),
  flagBox: w.calls("setFeedback").map((a) => a[0]),
  card: [...w.calls("setPendingCmd"), ...w.calls("runPending"), ...w.calls("confirmPending"), ...w.calls("cancelPending")].map((a) => a[0]),
  research: w.calls("research").map((a) => a[0]),
  control: w.calls("control").map((a) => a[0]),
  chooseHow: w.calls("chooseHow").map((a) => a[0]),
});
const ONLY_GRADING = { milo: [], askClasses: [], getRoute: [], aiRoute: [], setName: [], lockIn: [], flagBox: [], card: [], research: [], control: [], chooseHow: [] };
/** Every road the line took, for the failure messages. */
const fate = (w: World) =>
  w.log
    .filter((l) => !["bb", "bubble", "hush", "listen"].includes(l.what))
    .map((l) => `${l.what}(${l.args.filter((x) => typeof x !== "function").map((x) => (typeof x === "string" ? x.slice(0, 50) : JSON.stringify(x)?.slice(0, 40))).join(",")})`)
    .join(" ");
const grades = (w: World) => w.calls("grade").map((a) => String(a[0]));

/** Room talk that starts with a filler word (or "opened"): read as his answer on the raw line, something else after
 *  routeRef's stripFiller. */
const FILLER_LINES = [
  "um opened my email",
  "opened the doc",
  "so research depreciation",
  "hey show the answer",
  "cool make a flashcard",
  "and start homework 3",
  "and skip",
  "so slow down",
  "so feedback this is broken",
  "so plan my week",
  "and write my paper",
  "hey check my work",
  "um undo that",
];
const CHECKS = [
  ["number check", K_NUM],
  ["yes/no check", K_YN],
] as const;
const CARDS = [
  ["no card", undefined],
  ["room card", { text: "do all the problems", sure: false }],
  ["own card", { text: "do all the problems", sure: true }],
] as const;
/** How App's handle reads the line while he waits (answersHim: parse of the raw line, stripGo only). */
const rawKind = (text: string, key: string) => intentOf(text, key).kind;
/** How routeRef's stripFiller changes it, and how routeNow's top check then reads it (33e0cb8). */
const filteredKind = (text: string, key: string) => intentOf(stripFiller(text), key).kind;

// =================================================================================================================
// B1. Room talk that starts with a filler word never gets past the top check while he waits
// =================================================================================================================
describe("B1 guard: handle reads each line as his answer, routeRef's stripFiller makes it something else (the cause)", () => {
  for (const [check, key] of CHECKS)
    it.each(FILLER_LINES)(`${check} | '%s'`, (line) => {
      expect(rawKind(line, key), "answersHim's read of the raw line").toBe("answer");
      expect(filteredKind(line, key), `routeNow's read of stripFiller('${line}') = '${stripFiller(line)}'`).not.toBe("answer");
    });
  it("guard: the harness runs App's own routeRef (from App.tsx) and its resolveAndRoute", () => {
    expect(ROUTE_REF_FN).toContain("stripFiller");
    expect(ROUTE_REF_FN).toContain("turnChain");
    expect(declOf("resolveAndRoute") ?? "").toContain("convo");
  });
});

describe("B1 while he waits, room talk with a filler word in front reaches nothing but the decider, WAIT_NEEDS_NAME or grading (all 12 setups)", () => {
  for (const [check, key] of CHECKS)
    for (const [cardName, card] of CARDS)
      for (const [plan, multi] of PLANS)
        it.each(FILLER_LINES)(`${check} | ${cardName} | ${plan} | '%s'`, async (line) => {
          // 33e0cb8: answersHim reads the raw line as an answer -> routeRef -> stripFiller -> the top check reads
          // another kind -> home.echo and the side roads (getRoute, setTalkSpeed, setFeedback, home.open, ...)
          const w = await waitingMount(key, card ? { ...card } : undefined, multi);
          await roomLine(w, line);
          await flush();
          const msg = `'${line}': ${fate(w)}`;
          expect(w.calls("routeNow_threw"), msg).toEqual([]);
          // (a whole talk-speed command may set the speed, and only to what it asks)
          const dir = talkSpeedAsked(stripFiller(line));
          const speed = w.calls("setTalkSpeed").map((a) => a[0]);
          if (speed.length) expect({ dir, speed }, `only a whole talk-speed command sets the speed: ${msg}`).toEqual({ dir: speed[0], speed: [dir] });
          expect(notGrading(w), `reached more than grading / the decider / WAIT_NEEDS_NAME: ${msg}`).toEqual(ONLY_GRADING);
          expect(w.pendingRef.current?.text ?? null, `the card is as it was: ${msg}`).toBe(card?.text ?? null);
          expect(w.pendingRef.current?.sure ?? null, `the card is as it was: ${msg}`).toBe(card ? card.sure : null);
          const g = grades(w);
          const mac = w.calls("lessonLine").filter((a) => a[1] === "mac");
          const says = saysOf(w);
          const graded = g.length === 1 && mac.length === 0 && says.length === 0;
          const decider = g.length === 0 && mac.length === 1 && mac[0][0] === line && !!decideOnMac(line, stateOf(w) as St, false) && says.every(isWaitLine);
          const nudged = g.length === 0 && mac.length === 0 && says.length === 1 && isWaitLine(says[0]);
          const sped = g.length === 0 && mac.length === 0 && speed.length === 1;
          expect({ graded, decider, nudged, sped, grades: g }, `one of: graded once (nothing said), the decider, WAIT_NEEDS_NAME, a whole talk-speed command: ${msg}`).toEqual(
            expect.objectContaining({ [graded ? "graded" : decider ? "decider" : nudged ? "nudged" : sped ? "sped" : "graded"]: true }),
          );
        });
});

// B1 contract, source check: NOT pinned here (round 17 conflict, reported). "routeRef or routeNow takes the flag" and
// "routeNow's top check uses no re-parse / no live awaitingRef" cannot hold with the earlier tests as they are:
//   - tests/quit.test.ts:266 pins routeRef's exact head `routeRef.current = (raw: string, spoken = true) => {`
//   - tests/lessonPlace16.test.ts:773 pins routeNow's exact head `(text: string, spoken: boolean, sure: boolean)`
//   - lessonPlace16's harness stands in for routeRef with `routeNow(stripFiller(raw), spoken, sure)` (any flag handed to
//     routeRef is dropped) and makes App's consts again on every routeRef call, so its B3 tests stay green only while
//     routeNow keeps its own re-parse + awaitingRef check.
// The behavior pins in this file (B1, S1, S2) hold the contract whatever way the flag is carried.
describe("B1 contract (source check): blocked by quit.test.ts:266 and lessonPlace16.test.ts:773 (see above)", () => {
  it.todo("routeRef.current or routeNow takes the wait-answer flag as a parameter");
  it.todo("routeNow's top check grades on the carried flag: no parse( and no awaitingRef in it");
});

// =================================================================================================================
// S1. The race: the wait ends after the line is accepted, before routeNow runs
// =================================================================================================================
const RACE_LINES = ["email my professor", "call me Jake", "lock in for 25 minutes", "flag that"];
describe("S1 a room line accepted as his answer during the wait is still only graded when the wait ends before routeNow runs", () => {
  for (const [plan, multi] of PLANS)
    for (const hold of ["behind an earlier turn", "on convo.resolve"] as const)
      it.each(RACE_LINES)(`${plan} | held ${hold} | '%s'`, async (line) => {
        // 33e0cb8: routeNow reads awaitingRef when it runs: the wait is over, so the top check is skipped and the
        // email is drafted / the name set / the lock-in started / the flag box opened
        const w = await waitingMount(K_NUM, undefined, multi);
        const d = deferred<unknown>();
        if (hold === "behind an earlier turn") w.env.turnChain.current = d.p;
        else w.env.convoResolve.fn = () => d.p.then(() => ({ kind: "none" }));
        await roomLine(w, line);
        await flush();
        expect(w.calls("route").length, `the line was accepted and handed to routeRef: ${fate(w)}`).toBe(1);
        // (an earlier answer's grade came back right: the wait is over before this line's routeNow runs)
        w.awaiting.current = { on: false, wrong: 0 };
        d.res(null);
        await flush();
        const msg = `'${line}': ${fate(w)}`;
        expect(w.calls("routeNow_threw"), msg).toEqual([]);
        expect(notGrading(w), `only graded: ${msg}`).toEqual(ONLY_GRADING);
        expect(grades(w), `graded once, on its own words: ${msg}`).toEqual([(intentOf(line) as { text?: string }).text]);
        expect(saysOf(w), `nothing said: ${msg}`).toEqual([]);
      });
});

// =================================================================================================================
// S2. convo.resolve never rewrites his wait answer
// =================================================================================================================
const DRAFT_ASK = "draft an email to my professor about the exam";
/** Milo's own open question (main's convoState): "Want me to draft ...?" (a confirm), or "Which one?" (a choice). */
const convoWith = (w: World, q: "confirm" | "choose") => {
  const c = makeConvo();
  if (q === "confirm") c.ask({ question: "Want me to draft an email to your professor?", kind: "confirm", options: [], ask: "", yes: DRAFT_ASK, writeOk: true });
  else c.ask({ question: "Which one: Homework 1 or Homework 2?", kind: "choose", options: [{ title: "Homework 1", kind: "assignment" }, { title: "Homework 2", kind: "assignment" }], ask: "start {ref}" });
  w.env.convoResolve.fn = (said: string) => resolveTurn(c, said, async () => []);
  return c;
};
describe("S2 guard: main's convoState rewrites these lines with Milo's question open (the cause)", () => {
  it("'yes' -> the pending draft, '2' -> 'start Homework 2', 'no' -> 'Okay, I won't.'", async () => {
    const yes = makeConvo();
    yes.ask({ question: "q", kind: "confirm", options: [], ask: "", yes: DRAFT_ASK, writeOk: true });
    expect(await resolveTurn(yes, "yes", async () => [])).toMatchObject({ kind: "rewrite", text: DRAFT_ASK });
    const no = makeConvo();
    no.ask({ question: "q", kind: "confirm", options: [], ask: "", yes: DRAFT_ASK, writeOk: true });
    expect(await resolveTurn(no, "no", async () => [])).toEqual({ kind: "reply", text: "Okay, I won't." });
    const two = makeConvo();
    two.ask({ question: "q", kind: "choose", options: [{ title: "Homework 1", kind: "assignment" }, { title: "Homework 2", kind: "assignment" }], ask: "start {ref}" });
    expect(await resolveTurn(two, "2", async () => [])).toMatchObject({ kind: "rewrite", text: "start Homework 2" });
  });
});
describe("S2 while he waits, convo.resolve never rewrites his answer: graded on its own words", () => {
  const cases = [
    ["a room 'yes' to a yes/no check, Milo's draft question open", K_YN, "confirm", "yes"],
    ["'2' to a number check, Milo's 'which one' open", K_NUM, "choose", "2"],
    ["a real 'no' to a yes/no check, Milo's draft question open", K_YN, "confirm", "no"],
  ] as const;
  for (const [plan, multi] of PLANS)
    it.each(cases)(`${plan} | %s`, async (_name, key, q, line) => {
      // 33e0cb8: resolveAndRoute hands routeNow the rewrite: "yes" drafts the email, "2" starts Homework 2 (getRoute),
      // "no" says "Okay, I won't." and is never graded
      const w = await waitingMount(key, undefined, multi);
      convoWith(w, q);
      await roomLine(w, line);
      await flush();
      const msg = `'${line}': ${fate(w)}`;
      expect(w.calls("routeNow_threw"), msg).toEqual([]);
      expect(grades(w), `graded once, as said: ${msg}`).toEqual([line]);
      expect(notGrading(w), `nothing but grading: ${msg}`).toEqual(ONLY_GRADING);
      expect(saysOf(w), `nothing said (no "Okay, I won't."): ${msg}`).toEqual([]);
      expect(JSON.stringify(w.log), `never the pending request: ${msg}`).not.toMatch(/draft an email to my professor about the exam|start Homework 2|Okay, I won't/);
    });
  it("guard: push-to-talk 'yes' while he waits on a number (not his answer) still takes Milo's question: the draft", async () => {
    const w = await waitingMount(K_NUM);
    convoWith(w, "confirm");
    await pttLine(w, "yes");
    await flush();
    expect(w.calls("milo").some((a) => a[0] === "milo.google.draft" && a[1] === DRAFT_ASK), fate(w)).toBe(true);
  });
});

// =================================================================================================================
// S3. A spoken not-an-answer while he waits is never silent
// =================================================================================================================
/** App's top-level string constants (const NAME = "..."). */
const APP_CONSTS = new Set([...APP.matchAll(/^const [A-Z_][A-Z0-9_]* = ("(?:[^"\\]|\\.)*");/gm)].map((m) => new Function(`return ${m[1]}`)() as string));
const LD_CONSTS = new Set(Object.values(LD).filter((v): v is string => typeof v === "string"));
/** His line for a spoken not-an-answer: WAIT_NEEDS_NAME, or a short named line (a constant) about the answer. */
const notAnswerLine = (s: string) => s === WAIT_LINE || ((APP_CONSTS.has(s) || LD_CONSTS.has(s)) && /\banswer\b/i.test(s) && s.length <= 90);
const feedback = async (w: World, how: { not_an_answer?: boolean; typed?: boolean }) => {
  await (evalApp(`onFeedback("", false, ${JSON.stringify(how)})`, w.env, w.missing) as Promise<unknown>);
  await flush();
};
describe("S3 while he waits, a not-an-answer verdict on a spoken line always says something (a constant)", () => {
  for (const [plan, multi] of PLANS) {
    it(`${plan} | App's onFeedback: spoken, not an answer -> one line, WAIT_NEEDS_NAME or a named constant; the wait stays`, async () => {
      // 33e0cb8: afterCheck's say is "" for a spoken line, and onFeedback says nothing
      const w = await waitingMount(K_NUM, undefined, multi);
      await feedback(w, { not_an_answer: true, typed: false });
      const says = saysOf(w);
      expect(says.length, `one line said: ${fate(w)}`).toBe(1);
      expect(notAnswerLine(says[0]), `'${says[0]}' is WAIT_NEEDS_NAME or a named constant about the answer`).toBe(true);
      expect(w.awaiting.current.on, "the wait stays").toBe(true);
    });
    it.each(RACE_LINES)(`${plan} | the go-ahead window ("Milo ... pause ... '%s'"): graded, then "not an answer" -> said`, async (line) => {
      const w = await waitingMount(K_NUM, undefined, multi);
      // the go-ahead window: the line has no "Milo" in it and is not trusted (App.tsx handle: trusted = pushToTalk ||
      // heardWake), so while he waits it reads as his answer and is graded
      w.env.wakeFlow.current = { takeLine: () => true, inLine: () => false, close() {}, cancel() {}, lineDropped() {}, open: () => false, proven() {}, refuse() {}, lineStarted() {}, wake() {} };
      (w.env.heardRef as { current: (t: string, ptt: boolean) => void }).current(line, false);
      await flush();
      expect(notGrading(w), `only graded: ${fate(w)}`).toEqual(ONLY_GRADING);
      expect(grades(w), fate(w)).toEqual([line]);
      // the grader: "that wasn't an answer"
      await feedback(w, { not_an_answer: true, typed: false });
      const says = saysOf(w);
      expect(says.length, `never silence: ${fate(w)}`).toBe(1);
      expect(notAnswerLine(says[0]), `'${says[0]}' is WAIT_NEEDS_NAME or a named constant about the answer`).toBe(true);
    });
  }
  it("guard: typed, not an answer -> NOT_HEARD_ANSWER, as before", async () => {
    const w = await waitingMount(K_NUM);
    await feedback(w, { not_an_answer: true, typed: true });
    expect(saysOf(w)).toEqual([LD.NOT_HEARD_ANSWER]);
  });
});

// =================================================================================================================
// Nits
// =================================================================================================================
describe("Nit wholeRepeat", () => {
  it("'can you please repeat that' is a whole repeat", () => {
    expect(wholeRepeat("can you please repeat that")).toBe(true);
  });
  it.each(["repeat that", "can you repeat that", "say that again", "one more time"])("guard: '%s' still is", (t) => {
    expect(wholeRepeat(t)).toBe(true);
  });
});
describe("Nit multi-part: a no-name 'repeat that' replays the part (nav repeat), the same as 'Milo, repeat that'", () => {
  const navRepeats = (w: World) => w.calls("nav").filter((a) => (a[0] as { kind?: string } | undefined)?.kind === "repeat").length;
  it("guard: 'Milo, repeat that' replays the part", async () => {
    const w = await waitingMount(K_NUM, undefined, true);
    await namedLine(w, "Milo, repeat that");
    await flush();
    expect(navRepeats(w), fate(w)).toBe(1);
  });
  it.each(["repeat that", "say that again"])("the room's '%s' on the reopened mic replays the part", async (line) => {
    // 33e0cb8: handle says his last line again (say(lastSaid)), not the part
    const w = await waitingMount(K_NUM, undefined, true);
    await roomLine(w, line);
    await flush();
    expect(navRepeats(w), fate(w)).toBe(1);
    expect(notGrading(w), fate(w)).toEqual(ONLY_GRADING);
  });
});

// =================================================================================================================
// Guards: real answers, trusted lines
// =================================================================================================================
describe("guards (App's real routeRef): real answers are graded; trusted lines still do their work", () => {
  for (const [plan, multi] of PLANS) {
    it.each(["4500", "three", "five hundred", "um 4500"])(`guard: ${plan} | the room's '%s' is graded once, nothing else`, async (line) => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await roomLine(w, line);
      await flush();
      expect(grades(w).length, fate(w)).toBe(1);
      expect(notGrading(w), fate(w)).toEqual(ONLY_GRADING);
      expect(waitSays(w), fate(w)).toEqual([]);
    });
    const work: [string, (w: World) => unknown, unknown][] = [
      ["email my professor", (w) => w.calls("milo").some((a) => a[0] === "milo.google.draft"), true],
      ["call me Jake", (w) => w.calls("setNameState").map((a) => a[0]), ["Jake"]],
      ["lock in for 25 minutes", (w) => w.calls("lockStart").length, 1],
      ["so plan my week", (w) => w.calls("milo").some((a) => a[0] === "milo.home.open"), true],
    ];
    it.each(work)(`guard: ${plan} | push-to-talk: '%s' does what it does today`, async (line, did, want) => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await pttLine(w, line);
      await flush();
      expect(did(w), fate(w)).toEqual(want);
    });
  }
});
