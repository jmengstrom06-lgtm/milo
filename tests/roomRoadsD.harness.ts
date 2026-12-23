// Part C round 2 (PRIVACY-C2.md, E1 to E8): the part C harness with App.tsx's REAL card on it. setPendingCmd, startEarly,
// confirmPending, cancelPending, runPending, getRoute, the countdown tick and the "Got it" card's own JSX (its words, its
// hint, its Go and Cancel buttons) are read out of App.tsx and run; the recorders around them only write down the call.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { transformSync } from "esbuild";
import { expect, vi } from "vitest";
import { APP, appScope, balancedJs, declOf, escapeRe, evalApp, flush, fnDecl, fresh, HANDLERS, hisLine, loadFor, mount, ROOT, setMode, store, tsToJs, type World } from "./roomRoadsC.harness";
import { K_NUM, PROBLEM, type Setup } from "./roomRoadsC.shared";

export const GO_IF_YOU = "Press Go if that was you.";
export const NOON = new Date("2026-12-23T18:00:00Z");

/** App.tsx as plain JS, its JSX as h("div", {...}, ...) calls. */
const APP_JS = transformSync(APP, { loader: "tsx", jsx: "transform", jsxFactory: "h", jsxFragment: "Frag" }).code;
type Node = { type: unknown; props: Record<string, unknown>; children: unknown[] };
/** The "Got it" card's JSX. */
const CARD_JSX = (() => {
  const at = APP_JS.indexOf('className: "got-it"');
  if (at < 0) throw new Error('App.tsx: the card (className="got-it") not found');
  const open = APP_JS.lastIndexOf("h(", at) + 1;
  return `h(${balancedJs(APP_JS, open)})`;
})();
/** The countdown: the effect that ticks cardStep. */
const TICK_FN = (() => {
  for (let u = APP.indexOf("useEffect("); u >= 0; u = APP.indexOf("useEffect(", u + 1)) {
    const arrow = APP.indexOf("=>", u);
    const open = APP.indexOf("{", arrow);
    if (open - u > 40) continue;
    const body = balancedJs(APP, open);
    if (/\bcardStep\(/.test(body)) return `() => {${body}}`;
  }
  throw new Error("App.tsx: the countdown effect (cardStep) not found");
})();
export const REAL = ["setPendingCmd", "startEarly", "confirmPending", "cancelPending", "runPending", "getRoute"];

export type CardWorld = World & { ui: () => { text: string; hint: string } | null; go: () => Promise<void>; cancel: () => Promise<void> };
const textOf = (n: unknown): string => (n == null || n === false || n === true ? "" : Array.isArray(n) ? n.map(textOf).join("") : typeof n === "object" ? textOf((n as Node).children) : String(n));
const findNode = (n: unknown, cls: string): Node | null => {
  if (!n || typeof n !== "object") return null;
  if (Array.isArray(n)) return n.map((x) => findNode(x, cls)).find(Boolean) ?? null;
  const N = n as Node;
  return String(N.props?.className ?? "").split(" ").includes(cls) ? N : findNode(N.children, cls);
};

/** Put App's real card on a mounted world. `realSay`: App's own say too (his lines take the time they take). */
export const withRealCard = async (w0: World, o: { realSay?: boolean; realListen?: boolean } = {}): Promise<CardWorld> => {
  const w = w0 as CardWorld;
  const env = w.env;
  const rec = (what: string, args: unknown[]) => void w.log.push({ what, args });
  const real = (name: string) => {
    const d = fnDecl(name) ?? declOf(name);
    if (!d) throw new Error(`App.tsx: ${name} not found`);
    return new Function("scope", `with (scope) { ${tsToJs(d)}\nreturn ${name}; }`)(appScope(env, w.missing)) as (...a: unknown[]) => unknown;
  };
  for (const n of [...REAL, "say", "talk", "listen"]) await loadFor(fnDecl(n) ?? declOf(n) ?? "");
  await loadFor(TICK_FN);
  const milo = env.window.milo;
  const over: Record<string, unknown> = {
    route: async (...a: unknown[]) => (rec("ai_route", a), w.routeAnswer.current ?? { kind: "chat" }),
    log: (...a: unknown[]) => rec("milo_log", a),
    micAccess: async () => true,
    studySection: async (...a: unknown[]) => (rec("milo", ["milo.studySection", ...a]), { ok: false, why: "error", headings: [] }),
  };
  env.window = {
    ...env.window,
    setInterval: (f: () => void, ms: number) => setInterval(f, ms),
    clearInterval: (t: number) => clearInterval(t),
    milo: new Proxy({}, { get: (_t, k) => (typeof k === "string" && k in over ? over[k] : milo[k as string]) }),
  };
  env.isFrustrated = () => false; // (App's helper reads a component-local `words` the harness cannot rebuild)
  env.speaking = false;
  env.pos = { x: 100, y: 100 };
  env.posRef = { current: { x: 100, y: 100 } };
  env.moveMilo = (...a: unknown[]) => rec("moveMilo", a); // (App measures the screen for these)
  env.moveTo = async (...a: unknown[]) => rec("moveTo", a);
  env.home = () => ({ x: 100, y: 100 });
  env.h = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({ type, props: props ?? {}, children });
  env.cardPos = () => ({});
  env.hover = () => {};
  env.pending = null;
  env.setPending = (v: unknown) => void (env.pending = typeof v === "function" ? (v as (p: unknown) => unknown)(env.pending) : v);
  for (const n of REAL) {
    const f = real(n);
    env[n] = (...a: unknown[]) => (rec(n, a), f(...a));
  }
  if (o.realSay) {
    env.tts = { stop: () => {}, play: async (t: string, onStart: () => void) => (onStart(), void (await new Promise((r) => setTimeout(r, 200 + t.length * 20)))) };
    const f = real("say");
    env.say = (...a: unknown[]) => (rec("say", a), f(...a));
  }
  if (o.realListen) {
    const f = real("listen");
    env.listen = (...a: unknown[]) => (rec("listen", a), f(...a));
  }
  (evalApp(TICK_FN, env, w.missing) as () => unknown)();
  const tree = () => (env.pending ? (new Function("scope", `with (scope) { return ${CARD_JSX}; }`)(appScope(env, w.missing)) as Node) : null);
  const press = (cls: string) => async () => {
    const b = findNode(tree(), cls);
    if (!b) throw new Error(`no ${cls} button: no card is up`);
    (b.props.onClick as (e?: unknown) => void)({ stopPropagation() {}, preventDefault() {} });
    await flush();
  };
  w.ui = () => {
    const t = tree();
    return t && { text: textOf(findNode(t, "got-it__text")), hint: textOf(t) };
  };
  w.go = press("got-it__go");
  w.cancel = press("got-it__cancel");
  return w;
};

/** A world with the real card. `mode` "auto": the mic he reopened himself; "own": the student's press opened it; "always": hands-free. */
export const cardWorld = async (o: { setup?: Setup; lesson?: "one" | "multi" | "waiting"; mode?: "auto" | "always" | "off" | "own"; realSay?: boolean; realListen?: boolean } = {}): Promise<CardWorld> => {
  fresh();
  store.clear(); // (how loud the student is, learned in another world)
  const w0 = await mount(o.lesson ? { waiting: true, key: K_NUM, problem: PROBLEM, multi: o.lesson === "multi" } : {});
  vi.setSystemTime(NOON);
  if (o.lesson && o.lesson !== "waiting") {
    w0.awaiting.current.on = false;
    hisLine(w0, "Here is the first step.", 5000);
  }
  w0.env.runId = { current: 0 };
  const w = await withRealCard(w0, o);
  o.setup?.(w);
  if (o.mode !== "off") await setMode(w.e, o.mode === "always" ? "always" : "once", o.mode === "always" || o.mode === "own" ? undefined : { auto: true });
  await flush();
  return w;
};

let lineNo = 10_000;
/** One whole line, as the smart ears hand it to App: it starts now, takes `takes` ms, then its words are there. */
export const line = async (w: World, text: string, o: { ptt?: boolean; woke?: boolean; takes?: number; during?: () => void } = {}) => {
  const n = ++lineNo;
  w.e.onLineStart(n);
  await vi.advanceTimersByTimeAsync(o.takes ?? 800);
  o.during?.();
  w.e.onTranscript(text, !!o.ptt, false, new ArrayBuffer(0), !!o.woke, n);
  await flush();
};
export const wait = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
};
export const args = (l: { args: unknown[] }) => JSON.stringify(l.args.filter((a) => typeof a !== "function")) ?? "";

/** What may see an unsure line's words: the card on the screen, and nothing else. */
const ON_SCREEN = ["setPendingCmd", "bubble"];
const small = (t: string) => t.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter((x) => x.length > 3);
/** Every word in a call's arguments: the values, not App's own labels (a log's name, an api's path, a field's name). */
const valuesOf = (v: unknown): string => (v == null || typeof v === "function" ? "" : typeof v === "object" ? Object.values(v).map(valuesOf).join(" ") : String(v));
/** Every call since `from` that holds a word of `line` the student did not say himself. */
export const heardBy = (w: World, line: string, student: string, from: number) => {
  const mine = new Set(small(student));
  const words = [...new Set(small(line))].filter((x) => !mine.has(x));
  if (!words.length) throw new Error(`"${line}" has no word of its own beside "${student}"`);
  return w.log
    .slice(from)
    .filter((l) => !ON_SCREEN.includes(l.what))
    .filter((l) => {
      const t = valuesOf(["bb", "milo", "milo_log"].includes(l.what) ? l.args.slice(1) : l.args).toLowerCase();
      return words.some((x) => t.includes(x));
    })
    .map((l) => `${l.what} ${args(l)}`);
};
/** Every call that starts, sends, looks at or stops something. (lookPrepareDrop throws an early look away: allowed.) */
const ACTS = ["route", "runPending", "confirmPending", "startEarly", "research", "convo", "getRoute", "ai_route", "milo", "stopTask", "hush", "runTask", "doItForMe", "teachFirst", "startHomework", "google_send", "google_event_add", "paperAccept", "kit_open", "look", "runSweep", "grade", "lessonLine", "nav", "startProblems", "problemsGo", "control", "pauseLesson", "partCancel", "startDraft"];
export const acts = (w: World, from: number) =>
  w.log
    .slice(from)
    .filter((l) => ACTS.includes(l.what) && !(l.what === "milo" && /lookPrepareDrop$/.test(String(l.args[0]))))
    .map((l) => `${l.what} ${args(l).slice(0, 120)}`);
export const routes = (w: World, from = 0) => w.log.slice(from).filter((l) => l.what === "route").map((l) => String(l.args[0]));

// ---- snapshots written on 22373ac ------------------------------------------------------------------------------------
const BASE_APP = "b7bc4e2eaae43428"; // (the start of the sha256 of src/renderer/App.tsx on 22373ac)
export const APP_SHA = createHash("sha256").update(APP).digest("hex");
type Frozen = { app: string; rows: Record<string, number[]>; traces: number[][]; lines: string[] };
/** tests/fixtures/<name>.json. ROOM_ROADS_D_FREEZE=1 writes it, and only on 22373ac's own App.tsx. (`rows`: for each state
 *  the trace of each line; `traces`: the numbers of its calls in `lines`.) */
export const frozen = (name: string) => {
  const file = resolve(ROOT, "tests/fixtures", `${name}.json`);
  const writing = process.env.ROOM_ROADS_D_FREEZE === "1";
  if (writing && !APP_SHA.startsWith(BASE_APP)) throw new Error("the snapshot is written on 22373ac's src only (never on newer code)");
  const data: Frozen = !writing && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { app: APP_SHA, rows: {}, traces: [], lines: [] };
  const lineIds = new Map<string, number>();
  const traceIds = new Map<string, number>();
  const idOf = <T,>(ids: Map<string, number>, key: string, list: T[], v: T) => ids.get(key) ?? (ids.set(key, list.length), list.push(v) - 1);
  return {
    writing,
    count: () => Object.values(data.rows).reduce((n, r) => n + r.length, 0),
    /** The row as it was on 22373ac, beside what it is now. */
    check: (key: string, names: string[], now: string[][]) => {
      if (writing) {
        data.rows[key] = now.map((t) => {
          const ids = t.map((x) => idOf(lineIds, x, data.lines, x));
          return idOf(traceIds, ids.join(), data.traces, ids);
        });
        return;
      }
      const was = data.rows[key]?.map((t) => data.traces[t].map((x) => data.lines[x]));
      expect(was?.length, `"${key}" is in the snapshot`).toBe(names.length);
      const diff = names.flatMap((n, i) => (was[i].join("\n") === now[i].join("\n") ? [] : [{ line: n, was: was[i], now: now[i] }]));
      expect(diff.slice(0, 5), `${diff.length} of ${names.length} lines differ from 22373ac`).toEqual([]);
    },
    save: () => {
      if (!writing) return;
      const each = (xs: string[]) => xs.join(",\n");
      writeFileSync(file, `{"app":"${data.app}","rows":{\n${each(Object.entries(data.rows).map(([k, r]) => `${JSON.stringify(k)}:${JSON.stringify(r)}`))}\n},"traces":${JSON.stringify(data.traces)},"lines":[\n${each(data.lines.map((t) => JSON.stringify(t)))}\n]}\n`);
    },
  };
};
/** The line's own words as "$" (whole words only), so the same call on another line is the same trace. */
const dollar = (t: string, said: string) => t.replace(new RegExp(`(?<![\\w'])${escapeRe(JSON.stringify(said).slice(1, -1))}(?![\\w'])`, "g"), "$$");
/** How many arguments of a call count (a later one is how App is built, not what it does). */
const ARGS: Record<string, number> = { setPendingCmd: 3, confirmPending: 2, runPending: 2 };
/** Not what a student or anyone outside sees: which of App's own functions ran, and the mic's own loudness notes. */
const INSIDE = [...HANDLERS, "startEarly", "getRoute", "cancelPending"];
/** Everything a line did, word for word. */
export const traceOf = (w: CardWorld, from: number, said: string): string[] =>
  w.log
    .slice(from)
    .filter((l) => l.what !== "bubble" || (typeof l.args[0] === "string" && !!l.args[0]))
    .filter((l) => !INSIDE.includes(l.what) && !(l.what === "milo_log" && l.args[0] === "ears"))
    .map((l) => dollar(`${l.what} ${args({ args: l.args.slice(0, ARGS[l.what] ?? 99) })}`, said));
/** The card and the questions as they stand. */
export const standing = (w: CardWorld, said: string): string => {
  const E = w.env;
  const c = w.ui();
  return dollar(JSON.stringify({
    card: c && [c.text, c.hint],
    last: [E.lastCommand?.current ?? null, !!E.lastCommandSure?.current],
    open: ["offerRef", "problemQ", "pendingTask", "pendingGoogle", "feedOfferRef", "workedAsk", "pendingAddr", "paperTopic", "lectureClassAsk"].filter((k) => E[k]?.current),
    walk: !!E.walkRef.current?.open,
    mode: w.e.mode,
  }), said);
};
