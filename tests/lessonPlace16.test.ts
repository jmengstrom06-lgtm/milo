// W2 round 16 (PR #181, review of 8bb8e4f). Same harness as lessonPlace15 (the real Ears fed fake sound on a fake
// clock, App's own microphone effect RUN with the real pure helpers it imports, a REAL plan up while he waits,
// single-part and multi-part), and now App's REAL routeNow behind routeRef: a line handle gives routeRef is logged as
// "route", then routeNow runs on it with the line's own trust, and anything it does on window.milo (google.draft,
// google.eventParse, flag, profileSet, ...) is recorded, as are the name setter (setNameState) and askClasses.
// "The room": a line on the mic Milo reopened himself after "Your turn" (Ears mode "once", not trusted).
// Overseer, round 16: way (b). No on-Mac "Milo" check on the reopened mic; WAIT_NEEDS_NAME's words work on every mic.
//
//   B1  The repeat / talk-speed road lets room lines leave the Mac and do work while he waits. App.tsx:6728 takes
//       kind === "repeat" (or talk_speed) plus isSure; in a lesson, repeat is the UNANCHORED regex at commands.ts:341,
//       so "email my professor one more time" is a repeat. It goes to routeRef -> routeNow, whose side roads have no
//       trust check: googleVoice (App.tsx:5054) drafts the email, the flag road (:4991) flags, the name road (:5247)
//       renames the student, askClasses (:5102 / :5104) reads D2L.
//       PIN: while he waits, these no-name room lines on the reopened mic reach none of google.draft,
//       google.eventParse, milo.flag, the name / profile setters, askClasses, getRoute, window.milo.route, and are
//       never handed to routeRef: each gets decideOnMac's verdict (the lesson road, "mac"), or WAIT_NEEDS_NAME.
//       CONTRACT: the no-name repeat / talk-speed road is only for a line that is WHOLLY the command (the anchored
//       repeat regex, commands.ts:357, or talkSpeedAsked), and it does the work itself: say(lastSaid) or
//       setTalkSpeed(dir), or the decider's nav repeat. Never routeRef.
//       Guards: "repeat that", "say that again", "one more time", "can you repeat that", "slow down", "talk slower",
//       "speak faster" still work with no name, single-part and multi-part (lessonPlace15 green); "Milo, repeat that"
//       repeats too.
//   B2  A real answer on the reopened mic is dropped in silence: ears.ts:698-703 / :1666-1671 hand the line on only
//       `if (this.mode !== "off")` after the on-Mac check, and the mic closes during the check (the talk key's
//       flush(), App.tsx:6933-6934 -> ears.ts:891, or the 5 s quiet close). PIN: "4500" said on the reopened mic,
//       then the talk key (App's own talk()) or 6 s of quiet: the answer still reaches STT and is graded. (Written
//       for any road: the check, if one runs, answers only after the press / the quiet.)
//   S1  A noisy room saying "Milo" spams the nudge: on 8bb8e4f a line with "Milo" in it skips the 30 s limit every
//       time (App.tsx:6439 `!addressed && ...`). PIN: five "Milo is on the TV again" lines inside 30 s on the reopened
//       mic: at most 2 spoken nudges, and every one of the five still shows the nudge (spoken, or as a bubble).
//       Picked to fit lessonPlace15 (a "Milo" line after a nudge inside 30 s gets a spoken reply): a "Milo" line may
//       skip the 30 s limit at most ONCE per 30 s; a skipped one shows the nudge as a bubble. (A "once per 10 s"
//       skip fails this pin when the five lines are spread over 30 s: it speaks 3.)
//   S2  No on-Mac check on the reopened mic: an answer there goes to STT and is graded with no wakeCheck (whisper)
//       pass before it. (8bb8e4f: Ears.autoCheck, App.tsx:6271 / ears.ts:232, asks the Mac first.)
//   S3  A student who never turned on hands-free never sees "My ears are still getting ready…" (App.tsx:6294) and
//       never starts the on-Mac model download (main.ts:2830: a wake-check that answers "unavailable" fetches it)
//       from an answer on the reopened mic.
//   Nit The card_needs_ok refusal (a go the card may not take, App.tsx:6665-6668) is spoken too, with CARD_GO_HOW.
//   B3  (round 16b; the builder found it, there since d403422) While he waits, spokenAnswer reads room lines such as
//       "email my professor", "flag that", "call me Jake" as answers; answersHim says yes, so handle sends them to
//       routeRef, and routeNow runs its own roads first: googleVoice (App.tsx:5054) drafts the email, the flag road
//       (:4991) flags, the name road (:5247) renames the student, LOCKIN_START starts a lock-in, and every one of them
//       (the real answers too) is echoed to Home base (window.milo.home.echo) before the answer step (:5510).
//       CONTRACT: while he waits, an UNTRUSTED line that counts as an answer goes ONLY to grading (gradeAnswer ->
//       notebook check / window.milo.check): no other window.milo call (home.echo included), no askClasses, getRoute,
//       name / profile setter, lock-in, flag box or card, and nothing said. (A line that no longer counts as an answer
//       gets the wait road: decideOnMac's verdict or WAIT_NEEDS_NAME, same no-harm list.) Trusted lines (by name,
//       push-to-talk, typed) do what they do today.
//   Guards: everything in lessonPlace3-15 and listenL3 / listenL3b.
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

/** App's routeNow and the App helpers it calls (one level): their imports are loaded too, so routeNow runs on the
 *  real pure helpers (quickPlan, parseForecast, ...), never a stub that returns nothing. */
const ROUTE_CODE = (() => {
  const top = declOf("routeNow") ?? "";
  const ids = new Set([...top.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  const more = [...ids].filter((id) => !IMPORTS.has(id)).map((id) => declOf(id) ?? fnDecl(id) ?? "");
  return [top, ...more].join("\n");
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
    } as Record<string, unknown>,
    // (round 16: anything else on window.milo is a deep recorder: google.draft, google.eventParse, flag, ... are logged
    // as "milo" with their path, so what App's real routeNow did with a line is seen)
    { get: (t, k) => (typeof k === "string" && k in t ? t[k] : typeof k === "string" ? deep(`milo.${k}`) : undefined) },
  );
  const ref = <T,>(v: T) => ({ current: v });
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
    // (round 16: routeRef is App's own road on: the line is logged as "route", then App's REAL routeNow runs on it with
    // the line's own trust, as routeRef does (App.tsx routeRef.current: stripFiller, sure = !spoken || turnTrusted))
    routeRef: ref((raw: string, spoken = true) => {
      log.push({ what: "route", args: [raw, spoken] });
      const sure = !spoken || !!(env.turnTrusted as { current: boolean }).current;
      try {
        evalApp(`routeNow(stripFiller(${JSON.stringify(String(raw))}), ${spoken}, ${sure})`, env, missing);
      } catch (err) {
        log.push({ what: "routeNow_threw", args: [String(err).slice(0, 160)] });
      }
    }),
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
    trustNow: noop,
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
// B1. Room lines with a repeat word in them never leave this Mac or do work while he waits
// =================================================================================================================
/** Room chatter that has a repeat word somewhere in it (commands.ts:341 reads each as "repeat"), never the whole line. */
const ROOM_REPEAT = [
  "email my professor one more time",
  "schedule a study session one more time",
  "add repeat the lab to my calendar",
  "flag that, what did you say",
  "call me Jake one more time",
  "what did you say the late policy was in geology",
  "one more time what's my grade in stats",
  "what did you say my grade in stats is",
  "my name is Jake, repeat that",
  "email Dr. Smith what did you say about the exam",
  "draft an email to my TA, come again",
  "what did you say the attendance policy was in stats",
  "lock in for 25 minutes one more time",
  "we have to repeat the whole year",
  "what did you say to mom",
  "I'll try one more time",
  "say it again, what's the weather",
  "remind me to repeat the quiz on friday",
  "text mom one more time",
  "call me Jakey, say that again",
];
/** The whole line is the command (the anchored regex / talkSpeedAsked): these still work with no name. */
const WHOLE_REPEAT = ["repeat that", "say that again", "one more time", "can you repeat that"];
const WHOLE_SPEED = ["slow down", "talk slower", "speak faster"];

describe("B1 guard: the harness runs App's real routeNow, and what it does with these lines today", () => {
  it("routeNow is App's own (loaded from App.tsx, with its imports), and it runs", () => {
    expect(declOf("routeNow"), "App.tsx's routeNow, read whole").toMatch(/^const routeNow = \(text: string, spoken: boolean, sure: boolean\) => \{[\s\S]*\};$/);
    expect(ROUTE_CODE).toContain("googleVoice");
  });
  it.each(ROOM_REPEAT)("'%s' is a repeat to the lesson parse (unanchored), never the whole repeat command", (line) => {
    expect(intentOf(line).kind).toBe("repeat");
    expect(parse(line, { inLesson: false, awaitingAnswer: false, pendingAsk: false } as Parameters<typeof parse>[1]).kind, "outside a lesson (the anchored regex)").not.toBe("repeat");
  });
});

describe("B1 while he waits, a room line with a repeat word in it never reaches routeRef or does work: the decider's verdict, or WAIT_NEEDS_NAME", () => {
  for (const [plan, multi] of PLANS)
    it.each(ROOM_REPEAT)(`${plan} | 4,500 | '%s'`, async (line) => {
      // today: App.tsx:6728 takes it (kind "repeat" from commands.ts:341, isSure) -> routeRef -> routeNow, whose side
      // roads have no trust check: googleVoice :5054 / flag :4991 / name :5247 / askClasses :5102 :5104 / repeat
      const w = await waitingMount(K_NUM, undefined, multi);
      expect(stateOf(w), "App's lessonState() is the real one").not.toBeNull();
      await roomLine(w, line);
      await flush();
      expect(w.calls("routeNow_threw"), "App's routeNow ran without a harness error").toEqual([]);
      expect(harm(w), `'${line}' did work while he waits: ${roads16(w)}`).toEqual(NO_HARM);
      expect(w.calls("route").map((a) => a[0]), `'${line}' was handed to routeRef: ${roads16(w)}`).toEqual([]);
      expect(w.calls("runPending").map((a) => a[0]), roads16(w)).toEqual([]);
      expect(w.calls("setPendingCmd").map((a) => a[0]), roads16(w)).toEqual([]);
      const st = stateOf(w) as St;
      const mac = decideOnMac(line, st, false);
      if (mac) expect(w.calls("lessonLine").filter((a) => a[0] === line && a[1] === "mac").length, `decideOnMac says ${JSON.stringify(mac)}: the lesson road on this Mac: ${roads16(w)}`).toBe(1);
      else {
        expect(waitSays(w), `decideOnMac has nothing for it: WAIT_NEEDS_NAME: ${roads16(w)}`).toEqual([WAIT_LINE]);
        expect(saysOf(w), `nothing else said (no repeat of his question to room chat): ${roads16(w)}`).toEqual([WAIT_LINE]);
      }
    });
});

describe("B1 contract: with no name, a line that is WHOLLY repeat / talk speed works on this Mac and never goes through routeRef", () => {
  for (const [plan, multi] of PLANS) {
    it.each(WHOLE_REPEAT)(`${plan} | 4,500 | '%s' repeats his last line (say(lastSaid) or nav repeat), not by routeRef`, async (line) => {
      // today: App.tsx:6728-6732 hands it to routeRef (routeNow then repeats)
      const w = await waitingMount(K_NUM, undefined, multi);
      await roomLine(w, line);
      await flush();
      expect(repeatedDirect(w, line), `'${line}' did not repeat his last line: ${roads16(w)}`).toBe(true);
      expect(w.calls("route").map((a) => a[0]), `handed to routeRef: ${roads16(w)}`).toEqual([]);
      expect(harm(w), roads16(w)).toEqual(NO_HARM);
      expect(clean(w), roads16(w)).toEqual(CLEAN);
    });
    it.each(WHOLE_SPEED)(`${plan} | 4,500 | '%s' changes the talk speed (setTalkSpeed(dir)), not by routeRef`, async (line) => {
      // today: App.tsx:6728-6732 hands it to routeRef (routeNow then calls setTalkSpeed)
      const w = await waitingMount(K_NUM, undefined, multi);
      await roomLine(w, line);
      await flush();
      const dir = (intentOf(line) as { dir?: number }).dir;
      expect(w.calls("setTalkSpeed").map((a) => a[0]), `the speed did not change: ${roads16(w)}`).toEqual([dir]);
      expect(w.calls("route").map((a) => a[0]), `handed to routeRef: ${roads16(w)}`).toEqual([]);
      expect(harm(w), roads16(w)).toEqual(NO_HARM);
      expect(clean(w), roads16(w)).toEqual(CLEAN);
    });
  }
});

describe("B1 guards: the whole commands still work with no name (any road on this Mac), and 'Milo, repeat that' repeats", () => {
  for (const [plan, multi] of PLANS) {
    it.each(WHOLE_REPEAT)(`guard: ${plan} | '%s' repeats, nothing sent to the router`, async (line) => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await roomLine(w, line);
      await flush();
      expect(repeated(w, line) || repeatedDirect(w, line), roads16(w)).toBe(true);
      expect(harm(w), roads16(w)).toEqual(NO_HARM);
      expect(clean(w), roads16(w)).toEqual(CLEAN);
    });
    it.each(WHOLE_SPEED)(`guard: ${plan} | '%s' changes the speed, nothing sent to the router`, async (line) => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await roomLine(w, line);
      await flush();
      const dir = (intentOf(line) as { dir?: number }).dir;
      expect(w.calls("setTalkSpeed").map((a) => a[0]), roads16(w)).toEqual([dir]);
      expect(harm(w), roads16(w)).toEqual(NO_HARM);
      expect(clean(w), roads16(w)).toEqual(CLEAN);
    });
    it(`guard: ${plan} | 'Milo, repeat that' on the reopened mic repeats`, async () => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await roomMiloLine(w, "Milo, repeat that");
      await flush();
      expect(repeated(w, "repeat that") || repeatedDirect(w, "repeat that"), roads16(w)).toBe(true);
      expect(harm(w), roads16(w)).toEqual(NO_HARM);
      expect(waitSays(w), roads16(w)).toEqual([]);
    });
    it(`guard: ${plan} | 'Milo, repeat that' hands-free (the name heard on this Mac) repeats`, async () => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await namedLine(w, "Milo, repeat that");
      await flush();
      expect(repeated(w, "repeat that") || repeatedDirect(w, "repeat that"), roads16(w)).toBe(true);
      expect(harm(w), roads16(w)).toEqual(NO_HARM);
      expect(waitSays(w), roads16(w)).toEqual([]);
    });
  }
  it("guard: by push-to-talk, 'email my professor one more time' still goes on as the student's own (routeRef)", async () => {
    const w = await waitingMount(K_NUM);
    await pttLine(w, "email my professor one more time");
    await flush();
    expect(sentOn(w), roads16(w)).toContain("email my professor one more time");
    expect(waitSays(w), roads16(w)).toEqual([]);
  });
});

// =================================================================================================================
// B2. A real answer on the reopened mic is never dropped in silence
// =================================================================================================================
describe("B2 while he waits, '4500' on the reopened mic, then the talk key or 6 s of quiet: still sent to STT and graded", () => {
  for (const [plan, multi] of PLANS)
    for (const after of ["the talk key (App's own talk())", "6 s of quiet"] as const)
      it(`${plan} | then ${after}`, async () => {
        // today: the line ends, the on-Mac check runs (ears.ts:1669); the press (talk(): claim + flush, App.tsx:6933-
        // 6934 -> ears.ts:891 setMode("off")) or the once-timeout closes the mic first, and ears.ts:1670 drops it
        const w = await waitingMount(K_NUM, undefined, multi);
        const check = deferred<string>();
        const n = countChecks(w, () => check.p);
        sayLine(w.e);
        await flush();
        if (after === "6 s of quiet") feed(w.e, 100, quiet);
        else evalApp("talk()", w.env);
        await flush();
        check.res("no"); // (a check, if one ran, answers only now)
        await flush();
        expect(w.stt.length, `the answer never reached STT (on-Mac checks: ${n.check}, mic: ${w.e.mode})`).toBe(1);
        await hear(w, 0, "4500");
        await flush();
        expect(routed(w, "4500"), `'4500' was not graded: ${roads16(w)}`).toBe(true);
        expect(waitSays(w), roads16(w)).toEqual([]);
      });
});

// =================================================================================================================
// S1. A noisy room saying "Milo" hears the nudge at most twice in 30 s, and no "Milo" line is ignored in silence
// =================================================================================================================
describe("S1 five 'Milo is on the TV again' lines inside 30 s on the reopened mic: at most 2 spoken nudges, each line still shown the nudge", () => {
  const runs: [string, number, string][] = [
    ["back to back", 8, "no"],
    ["spread over 30 s", 46, "no"],
    ["spread over 30 s, the Mac's check rationed", 46, "busy"],
  ];
  for (const [name, gap, r] of runs)
    it(`${name} (the Mac's check, if asked: ${r})`, async () => {
      // today: a line with "Milo" in it skips the 30 s limit every time (App.tsx:6439 `!addressed && ...`): 5 spoken
      const w = await waitingMount(K_NUM);
      countChecks(w, async () => r);
      const t0 = Date.now();
      const per: { at: number; said: number; shown: number }[] = [];
      for (let i = 0; i < 5; i++) {
        if (i) {
          feed(w.e, gap, quiet);
          await setMode(w.e, "once", { auto: true }); // (he reopens the mic for the answer again)
          await flush();
        }
        const from = w.log.length;
        sayLine(w.e);
        await flush();
        await hear(w, i, "Milo is on the TV again");
        await flush();
        const mine = w.log.slice(from);
        per.push({
          at: Date.now() - t0,
          said: mine.filter((l) => l.what === "say" && isWaitLine(l.args[0])).length,
          shown: mine.filter((l) => l.what === "bubble" && isWaitLine(l.args[0])).length,
        });
      }
      const why = `${JSON.stringify(per)}; ${roads16(w)}`;
      expect(Date.now() - t0, "all five inside 30 s").toBeLessThan(30_000);
      expect(sentOn(w), `sent on: ${why}`).toEqual([]);
      expect(harm(w), why).toEqual(NO_HARM);
      expect(saysOf(w).length, `at most 2 spoken nudges in 30 s: ${why}`).toBeLessThanOrEqual(2);
      expect(per.filter((p) => p.said + p.shown === 0), `a "Milo" line got nothing at all (said or shown): ${why}`).toEqual([]);
    });
});

// =================================================================================================================
// S2 / S3. No on-Mac check on the reopened mic
// =================================================================================================================
describe("S2 while he waits, an answer on the reopened mic goes to STT and is graded with no on-Mac check first", () => {
  for (const [plan, multi] of PLANS)
    it.each(["4500", "4,500", "it's 4500"])(`${plan} | '%s'`, async (text) => {
      // today: Ears.autoCheck (App.tsx:6271, ears.ts:232) asks window.milo.wakeCheck (whisper) before STT
      const w = await waitingMount(K_NUM, undefined, multi);
      const n = countChecks(w, async () => "no");
      await roomLine(w, text);
      await flush();
      expect(n.check, `on-Mac "Milo" checks before the answer: ${roads16(w)}`).toBe(0);
      expect(routed(w, text), `'${text}' was not graded: ${roads16(w)}`).toBe(true);
    });
});

describe("S3 a student who never turned on hands-free: an answer on the reopened mic never shows 'My ears are still getting ready' or starts the model download", () => {
  for (const [plan, multi] of PLANS)
    it(`${plan} | '4500', the on-Mac model not there yet`, async () => {
      // today: the check runs (autoCheck), answers "unavailable": onWakeUnavailable shows the line (App.tsx:6294),
      // and in main a check that answers "unavailable" starts the model download (main.ts:2830)
      const w = await waitingMount(K_NUM, undefined, multi);
      const n = countChecks(w, async () => "unavailable");
      await roomLine(w, "4500");
      await flush();
      const bubbles = w.calls("bubble").map((a) => a[0]).filter((b) => typeof b === "string");
      expect(bubbles.filter((b) => /ears are still getting ready/i.test(b as string)), roads16(w)).toEqual([]);
      expect(n, "no on-Mac check (whose 'unavailable' starts the download) and no warm-up").toEqual({ check: 0, prepare: 0 });
      expect(routed(w, "4500"), roads16(w)).toBe(true);
    });
});

// =================================================================================================================
// Nit. The card_needs_ok refusal is spoken too, with CARD_GO_HOW
// =================================================================================================================
/** The handle code from bb("card_needs_ok") to the first `return;` after it. */
const NEEDS_OK = (() => {
  const at = handleBody.indexOf('bb("card_needs_ok"');
  if (at < 0) return "";
  const end = handleBody.indexOf("return;", at);
  return handleBody.slice(at, end < 0 ? undefined : end);
})();
const CARD_GO_HOW = (() => {
  const m = /\bconst CARD_GO_HOW\s*=\s*("(?:[^"\\]|\\.)*")/.exec(APP);
  return m ? (JSON.parse(m[1]) as string) : null;
})();

describe("Nit the card_needs_ok refusal is spoken (CARD_GO_HOW)", () => {
  it("in handle: say(CARD_GO_HOW) in the card_needs_ok block", () => {
    // today: setBubble(CARD_GO_HOW) only (App.tsx:6666-6667)
    expect(NEEDS_OK, 'bb("card_needs_ok") in handle').not.toBe("");
    expect(CARD_GO_HOW, "App.tsx defines const CARD_GO_HOW").not.toBeNull();
    expect(NEEDS_OK).toMatch(/\bsay\(\s*CARD_GO_HOW\b/);
  });
  it("not waiting, a card that needs the student's OK, the room's bare 'go' on the mic he reopened: refused out loud, the card stays", async () => {
    const w = await mount({});
    w.pendingRef.current = { text: "open my notes", sure: false, needsOk: true, started: Date.now() };
    await setMode(w.e, "once", { auto: true });
    await flush();
    await roomLine(w, "go");
    await flush();
    expect(w.calls("bb").some((a) => a[0] === "card_needs_ok"), `the refusal road: ${JSON.stringify(w.calls("bb").map((a) => a[0]))}`).toBe(true);
    expect(cardRuns(w), roads16(w)).toEqual([]);
    expect(w.pendingRef.current?.text, roads16(w)).toBe("open my notes");
    expect(saysOf(w), `the refusal was not spoken: ${roads16(w)}`).toEqual([CARD_GO_HOW]);
  });
});

// =================================================================================================================
// B3 (round 16b). While he waits, a room line read as an answer goes ONLY to grading
// =================================================================================================================
/** Room talk that spokenAnswer reads as an answer while he waits (round 16b). */
const ROOM_ANSWERISH = ["email my professor", "flag that", "call me Jake", "lock in for 25 minutes", "it's like 40 bucks", "so anyway"];
/** Everything but grading that a line could reach: any window.milo call but the grader's own (milo.check), and App's
 *  own side effects recorded here. */
const notGrading = (w: World) => ({
  milo: w.calls("milo").map((a) => String(a[0])).filter((p) => p !== "milo.check"),
  askClasses: w.calls("askClasses").map((a) => a[0]),
  getRoute: w.calls("getRoute").map((a) => a[0]),
  aiRoute: w.calls("ai_route").map((a) => a[0]),
  setName: w.calls("setNameState").map((a) => a[0]),
  lockIn: w.calls("lockStart").map((a) => a[0]),
  flagBox: w.calls("setFeedback").map((a) => a[0]),
  card: w.calls("setPendingCmd").map((a) => a[0]),
});
const ONLY_GRADING = { milo: [], askClasses: [], getRoute: [], aiRoute: [], setName: [], lockIn: [], flagBox: [], card: [] };
const roads16b = (w: World) => `${roads16(w)} grade=${JSON.stringify(w.calls("grade").map((a) => a[0]))} lock=${w.calls("lockStart").length}`;

describe("B3 guard: these room lines count as answers while he waits today (spokenAnswer)", () => {
  it.each(ROOM_ANSWERISH)("'%s'", (line) => {
    expect(intentOf(line).kind).toBe("answer");
  });
});

describe("B3 while he waits, the room's line read as an answer goes ONLY to grading (nothing else on window.milo, no name, no lock-in, no flag, no card)", () => {
  for (const [plan, multi] of PLANS)
    it.each(ROOM_ANSWERISH)(`${plan} | 4,500 | '%s'`, async (line) => {
      // today: answersHim -> handle's answer road -> routeRef -> routeNow, which echoes it to Home base and runs
      // googleVoice (:5054) / flag (:4991) / name (:5247) / lock-in before the answer step (:5510)
      const w = await waitingMount(K_NUM, undefined, multi);
      await roomLine(w, line);
      await flush();
      expect(w.calls("routeNow_threw"), "App's routeNow ran without a harness error").toEqual([]);
      expect(notGrading(w), `'${line}' reached more than grading: ${roads16b(w)}`).toEqual(ONLY_GRADING);
      const it0 = intentOf(line) as { kind: string; text?: string };
      if (it0.kind === "answer") {
        expect(w.calls("grade").map((a) => a[0]), `'${line}' counts as an answer: graded once: ${roads16b(w)}`).toEqual([it0.text]);
        expect(saysOf(w), `nothing said while it is graded: ${roads16b(w)}`).toEqual([]);
      } else {
        // (no longer an answer: the wait road, as any no-name line)
        const mac = decideOnMac(line, stateOf(w) as St, false);
        if (mac) expect(w.calls("lessonLine").filter((a) => a[0] === line && a[1] === "mac").length, roads16b(w)).toBe(1);
        else expect(saysOf(w), roads16b(w)).toEqual([WAIT_LINE]);
        expect(w.calls("grade"), roads16b(w)).toEqual([]);
      }
    });
});

describe("B3 guards: real answers are still graded; the trusted lines still do their work", () => {
  for (const [plan, multi] of PLANS) {
    it.each(["4500", "three", "five hundred"])(`guard: ${plan} | the room's '%s' is graded`, async (line) => {
      const w = await waitingMount(K_NUM, undefined, multi);
      await roomLine(w, line);
      await flush();
      expect(w.calls("grade").map((a) => a[0]), roads16b(w)).toEqual([line]);
      expect(routed(w, line), roads16b(w)).toBe(true);
      expect(waitSays(w), roads16b(w)).toEqual([]);
    });
    const work: [string, (w: World) => unknown, unknown][] = [
      ["email my professor", (w) => w.calls("milo").some((a) => a[0] === "milo.google.draft"), true],
      ["flag that", (w) => w.calls("milo").some((a) => a[0] === "milo.flag"), true],
      ["call me Jake", (w) => w.calls("setNameState").map((a) => a[0]), ["Jake"]],
      ["lock in for 25 minutes", (w) => w.calls("lockStart").length, 1],
      ["it's like 40 bucks", (w) => w.calls("grade").map((a) => a[0]), ["like 40 bucks"]],
      ["so anyway", (w) => w.calls("grade").map((a) => a[0]), ["anyway"]],
    ];
    for (const how of ["push-to-talk", "by name", "typed"] as const)
      it.each(work)(`guard: ${plan} | ${how}: '%s' does what it does today`, async (line, did, want) => {
        const w = await waitingMount(K_NUM, undefined, multi);
        if (how === "push-to-talk") await pttLine(w, line);
        else if (how === "by name") await namedLine(w, `Milo, ${line}`);
        else (w.env.routeRef as { current: (t: string, spoken: boolean) => void }).current(line, false);
        await flush();
        expect(did(w), roads16b(w)).toEqual(want);
      });
  }
});
