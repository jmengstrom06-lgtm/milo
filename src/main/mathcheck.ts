// Math and science checker: before Milo gives a numeric answer, he works it out in code and compares.
// The AI writes a tiny program from a screenshot of the student's screen, so the program is UNTRUSTED (a page can
// carry instructions aimed at the AI). It runs in QuickJS compiled to WebAssembly (a separate JS engine with its own
// memory, no Node, no host objects, no files, no network, no timers), and that engine runs in a throwaway worker
// thread, so the app never waits on it: after a wall-clock limit the whole thread is killed.
// Only a JSON string of numbers comes back out.
// If the program and the answer disagree, the lesson is redone with the computed value as a hint.

import fs from "node:fs";
import { Worker } from "node:worker_threads";
import { log as bb } from "./blackbox";
import { callTool, persona } from "./brain";
import { CHECK_MS, within } from "./verify";

/**
 * Limits for one run of AI-written math code.
 * - bootMs: how long the worker may take to start the engine (our own trusted code) before the program runs. On a
 *   busy Mac a cold start can pass 900 ms (nightly Dec 2 2026), which used to time out before the program ran.
 * - wallMs: the hard stop for the program, counted from when the engine is ready. The worker thread is terminated,
 *   even inside a long built-in (a huge join or indexOf).
 * - ms: QuickJS's own deadline, a second layer that stops ordinary loops cleanly.
 * - wasmPages: the hard memory cap (1024 pages of 64 KB = 64 MB, enforced by V8). QuickJS's own memoryBytes limit
 *   can't count most allocations in this build, so it is only a first check.
 */
export const MATH_LIMITS = { bootMs: 5000, wallMs: 900, ms: 500, memoryBytes: 32 * 1024 * 1024, wasmPages: 1024, stackBytes: 128 * 1024, maxItems: 1000, maxOutput: 100_000 } as const;

type MathRun = { ok: true; value: number | number[] } | { ok: false; error: string };

// The engine: four small CommonJS files and the compiled WebAssembly code. They are read here, on the main thread
// (where Electron can read inside app.asar), and handed to each worker, so the worker never touches the app's files.
const PKG = "@jitl/quickjs-wasmfile-release-sync";
const FILES: Record<string, string> = {
  "quickjs-emscripten-core": "quickjs-emscripten-core",
  "@jitl/quickjs-ffi-types": "@jitl/quickjs-ffi-types",
  ffi: `${PKG}/ffi`,
  loader: `${PKG}/emscripten-module`,
};
let engineFiles: { sources: Record<string, string>; wasm: WebAssembly.Module } | null = null;
function engine() {
  if (engineFiles) return engineFiles;
  const sources: Record<string, string> = {};
  for (const [name, spec] of Object.entries(FILES)) sources[name] = fs.readFileSync(require.resolve(spec), "utf8");
  const wasm = new WebAssembly.Module(fs.readFileSync(require.resolve(`${PKG}/wasm`))); // compiled once; holds no state
  engineFiles = { sources, wasm };
  return engineFiles;
}

// Runs inside QuickJS. Takes the program text, runs it as a strict function body, and turns the result into JSON
// with plain numbers only (null for anything that isn't a finite number), so nothing callable ever leaves the box.
const RUNNER = `(function (src) {
  "use strict";
  const N = Number, isArr = Array.isArray, stringify = JSON.stringify, S = String, fin = Number.isFinite, MAX = ${MATH_LIMITS.maxItems};
  const num = (x) => { const n = N(x); return fin(n) ? n : null; };
  let v;
  try { v = (new Function('"use strict";\\n' + src + "\\n"))(); }
  catch (e) { let m = "error"; try { m = S(e && e.message !== undefined ? e.message : e).slice(0, 300); } catch (_) {} return stringify({ e: m }); }
  if (isArr(v)) { const out = []; const n = v.length < MAX ? v.length : MAX; for (let i = 0; i < n; i++) out.push(num(v[i])); return stringify({ a: out }); }
  return stringify({ n: num(v) });
})`;

// Runs in the worker thread (our own trusted code). Loads the engine from the sources it was given, makes a fresh
// WebAssembly instance with its own capped memory, runs RUNNER on the program, and posts back the JSON string.
const WORKER = `"use strict";
const { parentPort, workerData: d } = require("node:worker_threads");
const mods = {};
function load(name) {
  if (mods[name]) return mods[name].exports;
  if (!Object.prototype.hasOwnProperty.call(d.sources, name)) {
    if (name === "node:fs" || name === "fs") return require("node:fs");
    throw new Error("blocked module " + name);
  }
  const module = { exports: {} };
  mods[name] = module;
  new Function("module", "exports", "require", "__filename", "__dirname", d.sources[name])(module, module.exports, load, "/quickjs/" + name + ".js", "/quickjs");
  return module.exports;
}
(async () => {
  let rt, ctx;
  try {
    const core = load("quickjs-emscripten-core");
    const { QuickJSFFI } = load("ffi");
    const loader = load("loader");
    const base = { type: "sync", importFFI: async () => QuickJSFFI, importModuleLoader: async () => loader };
    const memory = new WebAssembly.Memory({ initial: 256, maximum: d.limits.wasmPages });
    const QuickJS = await core.newQuickJSWASMModuleFromVariant(core.newVariant(base, { wasmModule: d.wasm, wasmMemory: memory }));
    rt = QuickJS.newRuntime();
    rt.setMemoryLimit(d.limits.memoryBytes);
    rt.setMaxStackSize(d.limits.stackBytes);
    ctx = rt.newContext();
    const fn = ctx.evalCode(d.runner, "runner.js");
    if (fn.error) { fn.error.dispose(); parentPort.postMessage({ fail: "sandbox runner failed" }); return; }
    const src = ctx.newString(d.code);
    // The engine is up: from here on the untrusted program runs, and the main thread's wall clock starts.
    rt.setInterruptHandler(core.shouldInterruptAfterDeadline(Date.now() + d.limits.ms));
    parentPort.postMessage({ ready: true });
    const res = ctx.callFunction(fn.value, ctx.undefined, src);
    src.dispose();
    fn.value.dispose();
    // Promise jobs the program queued are never run: async code ends when the function returns.
    if (res.error) {
      const m = ctx.typeof(res.error) === "object" ? ctx.getProp(res.error, "message") : null;
      const msg = m && ctx.typeof(m) === "string" ? ctx.getString(m) : "stopped";
      if (m) m.dispose();
      res.error.dispose();
      parentPort.postMessage({ fail: /interrupted/i.test(msg) ? "timed out" : msg.slice(0, 200) });
      return;
    }
    const out = ctx.typeof(res.value) === "string" ? ctx.getString(res.value) : "";
    res.value.dispose();
    parentPort.postMessage({ out });
  } catch (e) {
    parentPort.postMessage({ fail: "sandbox error: " + String((e && e.message) || e).slice(0, 200) });
  } finally {
    try { if (ctx) ctx.dispose(); if (rt) rt.dispose(); } catch (_) {}
  }
})();
`;

/**
 * Run untrusted math code in the sandbox. Returns a number, or an array of numbers (NaN where the program returned
 * something that isn't a finite number). Never blocks the main thread. Fails closed: any problem (time, memory,
 * syntax, the engine not loading) is { ok: false }, which the caller treats as "not checked".
 */
export function runMath(code: string): Promise<MathRun> {
  if (typeof code !== "string" || code.length > 20_000) return Promise.resolve({ ok: false, error: "code too long" });
  return new Promise<MathRun>((resolve) => {
    let worker: Worker | null = null;
    let timer: NodeJS.Timeout | undefined;
    let done = false;
    const finish = (r: MathRun) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker?.terminate().catch(() => {});
      worker = null;
      resolve(r);
    };
    try {
      const { sources, wasm } = engine();
      worker = new Worker(WORKER, {
        eval: true,
        workerData: { sources, wasm, code, runner: RUNNER, limits: MATH_LIMITS },
        env: {}, // no environment variables (no keys) in the worker
        stdout: true, // the engine's own messages stay out of the app's output
        stderr: true,
        resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
      });
      worker.stdout.resume();
      worker.stderr.resume();
      worker.unref(); // never keeps the app alive
      // Two clocks: the engine gets bootMs to start (trusted code); the program then gets wallMs, no more.
      timer = setTimeout(() => finish({ ok: false, error: "sandbox did not start in time" }), MATH_LIMITS.bootMs);
      let started = false;
      worker.on("message", (m: { ready?: unknown; out?: unknown; fail?: unknown }) => {
        if (m?.ready === true) {
          if (started || done) return;
          started = true;
          clearTimeout(timer);
          timer = setTimeout(() => finish({ ok: false, error: "timed out" }), MATH_LIMITS.wallMs);
          return;
        }
        if (typeof m?.fail === "string") finish({ ok: false, error: m.fail });
        else finish(typeof m?.out === "string" ? decode(m.out) : { ok: false, error: "bad result" });
      });
      worker.on("error", (e) => finish({ ok: false, error: `sandbox error: ${String(e?.message ?? e).slice(0, 200)}` }));
      worker.on("exit", () => finish({ ok: false, error: "sandbox stopped" }));
    } catch (e) {
      finish({ ok: false, error: `sandbox unavailable: ${String((e as Error)?.message ?? e).slice(0, 200)}` });
    }
  });
}

/** Check the JSON the sandbox sent back: only numbers (or null) get through. */
function decode(out: string): MathRun {
  if (!out || out.length > MATH_LIMITS.maxOutput) return { ok: false, error: "no result" };
  let j: unknown;
  try {
    j = JSON.parse(out);
  } catch {
    return { ok: false, error: "bad result" };
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, error: "bad result" };
  const o = j as { e?: unknown; a?: unknown; n?: unknown };
  const asNum = (x: unknown) => (typeof x === "number" && isFinite(x) ? x : NaN);
  if (typeof o.e === "string") return { ok: false, error: o.e.slice(0, 300) };
  if (Array.isArray(o.a)) return { ok: true, value: o.a.slice(0, MATH_LIMITS.maxItems).map(asNum) };
  if (Object.prototype.hasOwnProperty.call(o, "n")) return { ok: true, value: asNum(o.n) };
  return { ok: false, error: "bad result" };
}

// ---------------------------------------------------------------- reading numbers (pure)
// W1 (Dec 12): the reader keeps what a number means, not only its digits:
//   - its sign: "-$6,550", "−6,550", "$-6,550", "a decrease of $6,550", "decreases by", "down", "loss of", and
//     accounting parentheses for money or comma-grouped numbers ("($6,550)", "(6,550)"; a "(2)" label stays 2);
//     a minus right after a number is never a sign, so "0.489-0.652" is two numbers (a range), not a subtraction;
//   - its precision: half a unit of the last digit written ("$2,400" 0.5, "0.69" 0.005), times any scale word
//     ("$130.2 million", "11.7 thousand");
//   - number words in an answer ("four thousand seven hundred fifty" 4750, "point six nine" 0.69).

/** A number as written: value, the allowance its written precision gives, and where it sits in the read text. */
type Num = { v: number; half: number; at: number; whole: boolean; pct: boolean };

const NEG = ""; // a minus the words or the parentheses gave (always a sign)
const ONES: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };

/** "four thousand seven hundred fifty dollars" -> "4750 dollars", "point six nine" -> "0.69". A lone "one" or a
 *  lone scale word is left alone ("the one with", "11.7 million" is read by the scale rule). */
function wordsToDigits(text: string): string {
  const re = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|point|a)(?:(?:\s+|\s*-\s*)(?:and\s+)?(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|point)\b)*/gi;
  return text.replace(re, (run) => {
    const w = run.toLowerCase().split(/[\s-]+/).filter((x) => x && x !== "and");
    if (w[0] === "a" && !(w[1] === "hundred" || (w[1] && w[1] in SCALES))) return run; // "a ratio", "a) ..."
    const words = w[0] === "a" ? ["one", ...w.slice(1)] : w;
    const numeric = words.filter((x) => x !== "point");
    if (words.length === 1 && (words[0] === "one" || words[0] === "point" || words[0] === "hundred" || words[0] in SCALES)) return run;
    if (!numeric.length) return run;
    const p = words.indexOf("point");
    const intWords = p < 0 ? words : words.slice(0, p);
    const decWords = p < 0 ? [] : words.slice(p + 1);
    if (p >= 0 && (!decWords.length || decWords.some((x) => !(x in ONES) || ONES[x] > 9))) return run;
    let total = 0;
    let cur = 0;
    for (const x of intWords) {
      if (x in ONES) cur += ONES[x];
      else if (x in TENS) cur += TENS[x];
      else if (x === "hundred") cur = (cur || 1) * 100;
      else if (x in SCALES) {
        total += (cur || 1) * SCALES[x];
        cur = 0;
      } else return run;
    }
    const int = total + cur;
    return decWords.length ? `${int}.${decWords.map((x) => ONES[x]).join("")}` : String(int);
  });
}
const hasNumberWords = (text: string) => /\d/.test(wordsToDigits(String(text ?? "")));

/** Make one text the reader works on: minus signs, money in parentheses, sign words, fractions, (words). */
function normalize(text: string, words: boolean): string {
  let t = String(text ?? "");
  if (words) t = wordsToDigits(t);
  t = t
    .replace(/[−‒–—]/g, "-") // typographic minus and dashes: a sign before a number, a range between two
    // accounting parentheses: only for money or comma-grouped numbers ("(2)" stays a label or a 2)
    .replace(/\(\s*\$\s*(\d[\d,]*(?:\.\d+)?)\s*\)/g, ` ${NEG}$$$1 `)
    .replace(/\(\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?)\s*\)/g, ` ${NEG}$1 `)
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/(^|[^\w.])\.(\d)/g, "$10.$2") // ".03" is 0.03, never 3, in the problem AND in the answer (not "No.5", "p.12", "a.0.57")
    .replace(/\\d?frac\s*\{\s*(-?\d+(?:\.\d+)?)\s*\}\s*\{\s*(\d+(?:\.\d+)?)\s*\}/g, "$1/$2") // \frac{4}{3}
    .replace(/(\d+(?:\.\d+)?)\s+over\s+(\d+(?:\.\d+)?)/gi, "$1/$2") // "4 over 3"
    // a fall stated in words is a negative number ("a decrease of $6,550", "decreases by", "down", "loss of")
    .replace(/\b(?:decrease[sd]?|decreasing|declines?|declined|drops?|dropped|falls?|fell|(?<!round(?:ed|ing)?\s)down|loss(?:es)?|reduction)(?:\s+(?:of|by))?\s+(?=\$?\s*-?\s*\d)/gi, (m) => `${m}${NEG}`)
    .replace(/\b(?:minus|negative)\s+(?=\$?\s*\d)/gi, "-");
  return t;
}

const NUM_RE = /(\d+(?:\.\d+)?)(?:e([+-]?\d+))?(?:\s*\/\s*(\d+(?:\.\d+)?))?/gi;
const SCALE_AFTER = /^\s*(thousand|million|billion|trillion)\b/i;
const SHORT_SCALE: Record<string, number> = { k: 1e3, m: 1e6, mm: 1e6, mn: 1e6, b: 1e9, bn: 1e9 };

/** Every number in an already normalized text, with its sign and written precision. */
function scan(t: string): Num[] {
  const out: Num[] = [];
  for (const m of t.matchAll(NUM_RE)) {
    const at = m.index ?? 0;
    // a digit right before means this is the middle of something else ("v1.2.3"); keep the old reading
    let j = at - 1;
    const skipSpace = () => {
      while (j >= 0 && /\s/.test(t[j])) j--;
    };
    let money = false;
    skipSpace();
    if (t[j] === "$") {
      money = true;
      j--;
      skipSpace();
    }
    let neg = false;
    if (t[j] === "-") {
      let k = j - 1;
      while (k >= 0 && /\s/.test(t[k])) k--;
      // a minus right after a number (or a percent) is a range or a subtraction, never a sign
      if (k < 0 || !/[\d%]/.test(t[k])) {
        neg = true;
        j = k;
        if (!money && t[j] === "$") {
          money = true;
          j--;
        }
        while (j >= 0 && /\s/.test(t[j])) j--;
      }
    }
    if (t[j] === NEG) neg = true;
    const dec = (m[1].split(".")[1] ?? "").length;
    let v: number;
    let half: number;
    let whole = false;
    if (m[3] !== undefined) {
      if (!+m[3]) continue;
      v = +m[1] / +m[3];
      half = 1e-9 * Math.max(1, Math.abs(v));
    } else {
      v = m[2] !== undefined ? +`${m[1]}e${m[2]}` : +m[1];
      half = m[2] !== undefined ? 1e-9 * Math.max(1, Math.abs(v)) : 0.5 * 10 ** -dec;
      whole = dec === 0 && m[2] === undefined;
    }
    if (!isFinite(v)) continue;
    const rest = t.slice(at + m[0].length);
    const sc = SCALE_AFTER.exec(rest);
    const short = money ? /^(mm|mn|bn|k|m|b)\b/i.exec(rest) : null;
    const scale = sc ? SCALES[sc[1].toLowerCase()] : short ? SHORT_SCALE[short[1].toLowerCase()] : 1;
    if (scale !== 1) {
      v *= scale;
      half *= scale;
      whole = false;
    }
    const pct = /^\s*(?:%|percent\b)/i.test(rest);
    out.push({ v: neg ? -v : v, half, at, whole: whole && !pct, pct });
  }
  return out;
}

/** Numbers in a text answer: "x = 3.5", "about 12,400", "1/4" -> [3.5, 12400, 0.25]. "-$6,550" and "a decrease of
 *  $6,550" are -6550; "0.489-0.652" is [0.489, 0.652]. Digits only: number words are read by the checker. */
export function numbersIn(text: string): number[] {
  return scan(normalize(text, false)).map((n) => n.v);
}

// ---------------------------------------------------------------- parts (pure)
type Seg = { nums: Num[]; afterEq: Num[] | null };
type Reading = { nums: Num[]; letters: string[]; segs: Map<string, Seg[]> };
/** Part labels: "Part a", "Part (B):", "(c)", "d)", and "e." before a number (loose: "e." before anything, for the
 *  printed problem's own part asks). Never "f(a)", "part a's", "e.g.". */
function labelsIn(t: string, loose: boolean): { letter: string; at: number; end: number }[] {
  const found: { letter: string; at: number; end: number }[] = [];
  const res = [
    /\bpart\s*\(?([a-h])\)?(?![\w'’])/gi,
    /(?<![A-Za-z0-9(])\(([a-h])\)/gi,
    /(?<![A-Za-z0-9(])([a-h])\)/gi,
    loose ? /(?<![A-Za-z0-9.])([a-h])\.(?=\s|[$\d-])/gi : /(?<![A-Za-z0-9.])([a-h])\.(?=\s*[$\d-])/gi,
  ];
  for (const re of res)
    for (const m of t.matchAll(re)) {
      const at = m.index ?? 0;
      const end = at + m[0].length;
      if (found.some((f) => at < f.end && end > f.at)) continue;
      found.push({ letter: m[1].toLowerCase(), at, end });
    }
  return found.sort((a, b) => a.at - b.at);
}
function readParts(text: string, words: boolean): Reading {
  const t = normalize(text, words);
  const nums = scan(t);
  const labels = labelsIn(t, false);
  const segs = new Map<string, Seg[]>();
  labels.forEach((l, i) => {
    const stop = i + 1 < labels.length ? labels[i + 1].at : t.length;
    const inSeg = nums.filter((n) => n.at >= l.end && n.at < stop);
    const body = t.slice(l.end, stop);
    const eq = Math.max(body.lastIndexOf("="), body.lastIndexOf("≈"));
    const seg: Seg = { nums: inSeg, afterEq: eq < 0 ? null : inSeg.filter((n) => n.at > l.end + eq) };
    segs.set(l.letter, [...(segs.get(l.letter) ?? []), seg]);
  });
  return { nums, letters: [...segs.keys()].sort(), segs };
}
/** What a part states as its result. In a lesson's steps: the numbers after the last "=" of the part (a step
 *  without one states no result, so middle numbers are never compared). In an answer: the same when it has an
 *  "=", otherwise every number written for the part. */
function resultsOf(r: Reading, letter: string, lesson: boolean): Num[] {
  const segs = r.segs.get(letter) ?? [];
  const withEq = segs.filter((s) => s.afterEq && s.afterEq.length);
  if (withEq.length) return withEq[withEq.length - 1].afterEq ?? [];
  return lesson ? [] : segs.flatMap((s) => s.nums);
}

type Dir = "up" | "down";
type Rounding = { dir?: Dir; places?: number };
const PLACE_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** The problem's own rounding ("round up", "round down", "to the nearest cent", "2 decimal places", "nearest
 *  whole"), by part when the part's ask says it; otherwise for every part. */
function roundingIn(given: string): { all: Rounding; byPart: Map<string, Rounding> } {
  const t = normalize(given, false);
  const labels = labelsIn(t, true);
  const byPart = new Map<string, Rounding>();
  const all: Rounding = {};
  const put = (at: number, r: Rounding) => {
    const owner = labels.filter((l) => l.at < at).pop();
    if (!owner) Object.assign(all, r);
    else byPart.set(owner.letter, { ...(byPart.get(owner.letter) ?? {}), ...r });
  };
  for (const m of t.matchAll(/\bround(?:ed|ing)?\s+(up|down)\b/gi)) put(m.index ?? 0, { dir: m[1].toLowerCase() as Dir });
  for (const m of t.matchAll(/\b(\d|one|two|three|four|five|six)\s+decimal(?:\s+place)?s?\b/gi)) put(m.index ?? 0, { places: /\d/.test(m[1]) ? +m[1] : PLACE_WORDS[m[1].toLowerCase()] });
  for (const m of t.matchAll(/\bnearest\s+(cent|penny|tenth|hundredth|thousandth|whole|dollar|integer)\b|\bto\s+a\s+whole\b/gi)) {
    const w = (m[1] ?? "whole").toLowerCase();
    put(m.index ?? 0, { places: w === "cent" || w === "penny" || w === "hundredth" ? 2 : w === "tenth" ? 1 : w === "thousandth" ? 3 : 0 });
  }
  return { all, byPart };
}

/** One part's result as the checker saw it. ok: null = no calculator value for it (not checked: he says so). */
export type PartCheck = { label: string; stated: number | null; computed: number | null; ok: boolean | null };
type Judged = { ok: boolean; mismatch: boolean; readable: boolean; parts: PartCheck[]; unchecked: string[] };

const LETTERS = "abcdefgh";
/** The AI's part label for each number it returned ("a", "Part B", "(c)") -> "a", "b", "c"; null if unusable. */
function cleanLabels(labels: unknown, n: number): string[] | null {
  if (!Array.isArray(labels) || labels.length !== n || !n) return null;
  const out = labels.map((x) => {
    const m = /^\s*(?:part\s*)?\(?([a-h])\)?[.):]?\s*$/i.exec(String(x ?? ""));
    return m ? m[1].toLowerCase() : "";
  });
  return out.every(Boolean) ? out : null;
}

/** The whole comparison: every part a lesson or an answer states, then any unlabeled answer. (pure) */
function judge(computed: number[], answer: string, o: { given?: string; lesson?: string; labels?: unknown } = {}): Judged {
  const given = String(o.given ?? "");
  const A = readParts(answer, true);
  let lessonText = String(o.lesson ?? "");
  if (given.trim() && lessonText.includes(given)) lessonText = lessonText.split(given).join(" "); // the printed problem is not a step
  const L = lessonText.trim() ? readParts(lessonText, false) : null;
  const printed = given.trim() ? scan(normalize(given, false)).map((n) => n.v) : [];
  const rounding = given.trim() ? roundingIn(given) : { all: {} as Rounding, byPart: new Map<string, Rounding>() };
  const eps = (c: number) => 1e-9 * Math.max(1, Math.abs(c));
  const isPrinted = (r: Num) => printed.some((g) => Math.abs(g - r.v) <= eps(g));
  /** Does a stated number equal the computed one to the precision it is written in? */
  const match = (r: Num, c: number, how: Rounding = {}) => {
    // a number printed in the problem is right only when it IS the answer (no rounding allowance: the trap)
    if (isPrinted(r)) return Math.abs(r.v - c) <= 1e-6 * Math.max(1, Math.abs(c));
    // "round up" / "round down" to a whole number: 1,164 is wrong for a round-up 1,164.2
    if (how.dir && r.whole) return Math.abs(r.v - (how.dir === "up" ? Math.ceil(c - 1e-7 * Math.max(1, Math.abs(c))) : Math.floor(c + 1e-7 * Math.max(1, Math.abs(c))))) <= eps(c);
    // "to the nearest cent": $1.7 is not $1.71, even though 1.7 is 1.71 to one decimal
    const half = how.places !== undefined ? Math.min(r.half, 0.5 * 10 ** -how.places) : r.half;
    if (Math.abs(r.v - c) <= half + eps(c)) return true;
    return r.pct && Math.abs(r.v / 100 - c) <= half / 100 + eps(c); // "20%" for a computed 0.2
  };
  const stated = new Map<string, Num[][]>();
  const add = (letter: string, R: Num[]) => {
    if (R.length) stated.set(letter, [...(stated.get(letter) ?? []), R]);
  };
  for (const l of A.letters) add(l, resultsOf(A, l, false));
  if (L) for (const l of L.letters) add(l, resultsOf(L, l, true));
  let unlabeled: Num[] | null = A.letters.length ? null : A.nums;
  if (unlabeled && unlabeled.length && L && L.letters.length === 1) {
    add(L.letters[0], unlabeled); // "Part B:" then its steps: the answer is part B's
    unlabeled = null;
  }
  // which calculator number belongs to which part
  const tl = cleanLabels(o.labels, computed.length);
  const all = [...new Set([...A.letters, ...(L?.letters ?? [])])].sort();
  const withRes = [...stated.keys()].sort();
  let map: Map<string, number[]> | null = null;
  const byOrder = (ls: string[]) => new Map(ls.map((l, i) => [l, [computed[i]]]));
  if (tl) {
    map = new Map();
    tl.forEach((l, i) => map!.set(l, [...(map!.get(l) ?? []), computed[i]]));
  } else if (all.length && all.length === computed.length) map = byOrder(all);
  else if (withRes.length && withRes.length === computed.length) map = byOrder(withRes);
  const parts: PartCheck[] = [];
  for (const letter of [...stated.keys()].sort((a, b) => LETTERS.indexOf(a) - LETTERS.indexOf(b))) {
    const dir: Rounding = { ...rounding.all, ...(rounding.byPart.get(letter) ?? {}) };
    const C = map ? map.get(letter) ?? null : null;
    let ok: boolean | null = true;
    let shown: Num | null = null;
    for (const R of stated.get(letter) ?? []) {
      let good: boolean | null;
      if (map && !C) good = null;
      else if (C) good = C.every((c) => R.some((r) => match(r, c, dir)));
      else good = R.some((r) => computed.some((c) => match(r, c, dir)));
      if (good === false) {
        ok = false;
        shown = R[R.length - 1];
      } else if (good === null && ok !== false) ok = null;
      if (!shown) shown = R[R.length - 1];
    }
    parts.push({ label: letter, stated: shown ? shown.v : null, computed: C ? C[0] : null, ok });
  }
  let unlabeledOk: boolean | null = null;
  if (unlabeled && unlabeled.length) {
    const said = unlabeled;
    const strict = computed.every((c) => said.some((r) => match(r, c, rounding.all)));
    // with the problem's text: the calculator's last result is stated, and every other stated result was computed
    // (a number printed in the problem, like the "95%" of a 95% interval, is not a result)
    const final = computed[computed.length - 1];
    const results = said.filter((r) => !isPrinted(r));
    const loose = printed.length > 0 && said.some((r) => match(r, final, rounding.all)) && results.length > 0 && results.every((r) => computed.some((c) => match(r, c, rounding.all)));
    unlabeledOk = computed.length > 0 && (strict || loose);
  }
  const readable = A.nums.length > 0;
  const mismatch = parts.some((p) => p.ok === false) || unlabeledOk === false;
  const unchecked = parts.filter((p) => p.ok === null).map((p) => p.label);
  const ok = computed.length > 0 && readable && !mismatch && !unchecked.length && (parts.length > 0 || unlabeledOk === true);
  return { ok, mismatch: computed.length > 0 && mismatch, readable, parts, unchecked };
}

/** Does this look like a problem with a number for an answer? (An answer in words counts: it is read, then checked.) */
export const isQuantitative = (problem: string, answer: string) =>
  (/\d/.test(answer) || hasNumberWords(answer)) && /[\d=+\-*/^√%]|solve|calculate|compute|find|how many|how much|probability|mean|average|derivative|integral|velocity|mass|molar|ph\b/i.test(wordsToDigits(`${problem} ${answer}`));

const COMPUTE = {
  name: "compute",
  description: "A tiny JavaScript program that computes the result of every part of the problem.",
  input_schema: {
    type: "object",
    properties: {
      code: { type: "string", description: "Plain JavaScript function body that RETURNS the result of every part, in part order (a, b, c...), as an array of numbers (one number for a problem with one answer; a part with two results, like an interval, gives two). No middle steps. Only Math and arithmetic, no input, no console. E.g. 'const p = 0.3; return [p * 4, 1 - Math.pow(1 - p, 4)];'" },
      parts: { type: "array", items: { type: "string" }, description: "The part label (a, b, c...) of each number the code returns, in the same order. Empty when the problem has no lettered parts." },
      checkable: { type: "boolean", description: "False if the answer isn't a number that code can compute (a proof, an explanation, a graph)." },
    },
    required: ["code", "parts", "checkable"],
  },
};

/** What the calculator check concluded. "unchecked" = it couldn't run (the AI call failed or timed out, the code
 *  failed in the sandbox, no number came out, or the answer's number can't be read): Milo then SAYS the answer
 *  isn't double-checked (RC4: never a silent pass). "not_math" = there is no number to check.
 *  parts: each part the lesson or the answer states, with the calculator's value for it (W1: the wrong part is
 *  named). labels: the part of each computed number, when the calculator gave them. */
export type MathVerdict = { status: "match" | "mismatch" | "unchecked" | "not_math"; computed?: number[]; why?: string; given?: string; parts?: PartCheck[]; labels?: string[] };

/** Does an answer agree with what the code computed? (pure)
 *  Labeled answers ("a) $2,400 b) $4,500", "(a)", "Part A:") are checked part by part: each part's stated result
 *  must equal the calculator's value for that part, to the precision it is written in (half a unit of its last
 *  digit, never a percentage), with the problem's own "round up/down". A number printed in the problem gets no
 *  excuse and no rounding allowance: it is right only when it IS the answer (W1: "d) $4,750", the printed full
 *  week, passed for $2,850).
 *  An unlabeled answer: either every computed number is in it, or (with the problem's text, `given`) the
 *  calculator's final result is in it and every other result it states was computed. A result is a number in the
 *  answer that is not printed in the problem (the "95%" of a 95% interval is not a result).
 *  Dec 7, Jake's Mac: a right answer (0.0814, 0.489 to 0.652) got "doesn't match" because the code also returned
 *  0.5704 and a middle step: extra calculator numbers can't make a right unlabeled answer wrong.
 *  Dec 8 (independent review, BLOCKER): "printed" means that very number, never x100 or /100, and the final result
 *  must be stated. A false alarm is a spoken "check this one"; a false pass is a wrong answer handed over as checked. */
export const agrees = (computed: number[], answer: string, given = "") => judge(computed, answer, { given }).ok;

/** Work every part out in code and compare it to the lesson's part results and its answer. Never throws.
 *  `problem` is the lesson text (its steps carry each part's result); `given` is the problem as printed. */
export async function checkMath(problem: string, answer: string, jpeg?: string, run: (code: string) => Promise<MathRun> = runMath, given = ""): Promise<MathVerdict> {
  if (!isQuantitative(problem, answer)) return { status: "not_math" };
  const r = await within(
    callTool<{ code: string; checkable: boolean; parts?: unknown }>(
      {
        max_tokens: 900,
        system: `${persona()}\nYou check homework math by writing code. Read the problem and write a short JavaScript function body that computes the result of EVERY part of the problem from the problem's own numbers, in part order (a, b, c...), and returns them as an array. Work it out from scratch; don't copy the proposed answer or the lesson. Return only each part's result (a part with two results, like an interval, gives both): no middle steps. Follow the problem's own rounding (for example "round up"). In parts, give the label of each number you return.`,
        tools: [COMPUTE],
        tool_choice: { type: "auto" },
        messages: [
          {
            role: "user",
            content: [
              ...(jpeg ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg } }] : []),
              { type: "text", text: `${jpeg ? "The problem is on the screen (the one this lesson is about). " : ""}${given.trim() ? `Problem as printed: ${given.slice(0, 3000)}\n\n` : ""}Problem / lesson: ${problem.slice(0, 3000)}\n\nProposed answer: ${answer.slice(0, 600)}` },
            ],
          },
        ],
      },
      COMPUTE.name
    ),
    CHECK_MS,
    { ok: false as const, text: "timed out" }
  );
  if (!r.ok) {
    bb("mathcheck", "unchecked", { why: r.text.slice(0, 80) });
    return { status: "unchecked", why: r.text.slice(0, 80) };
  }
  if (r.data.checkable === false) return { status: "not_math" };
  if (!r.data.code) return { status: "unchecked", why: "no code" };
  const ran = await run(r.data.code).catch((e) => ({ ok: false as const, error: String((e as Error)?.message ?? e) }));
  if (!ran.ok) {
    bb("mathcheck", "code_failed", { error: ran.error });
    return { status: "unchecked", why: ran.error.slice(0, 80) };
  }
  const raw = (Array.isArray(ran.value) ? ran.value : [ran.value]).map(Number);
  const labels0 = cleanLabels(r.data.parts, raw.length);
  const keep = raw.map((n) => isFinite(n));
  const computed = raw.filter((_, i) => keep[i]);
  const labels = labels0 ? labels0.filter((_, i) => keep[i]) : undefined;
  if (!computed.length) return { status: "unchecked", why: "no number" };
  const j = judge(computed, answer, { given, lesson: problem, labels });
  const status: MathVerdict["status"] = j.mismatch ? "mismatch" : j.ok ? "match" : "unchecked";
  const why = status !== "unchecked" ? undefined : !j.readable ? "answer has no number I can read" : j.unchecked.length ? `no calculator value for part ${j.unchecked.join(", ")}` : "nothing to compare";
  bb("mathcheck", "result", { status, parts: j.parts.map((p) => `${p.label}:${p.ok === null ? "?" : p.ok ? "ok" : "x"}`).join(" "), computed: computed.slice(0, 6), said: numbersIn(answer).slice(0, 6), labels: !!labels });
  return { status, computed, given, parts: j.parts, ...(labels ? { labels } : {}), ...(why ? { why } : {}) };
}

const show = (xs: number[]) => xs.slice(0, 3).map((x) => String(Math.round(x * 10000) / 10000)).join(", ");
const showOne = (x: number) => String(Math.round(x * 10000) / 10000);
const partList = (ls: string[]) => (ls.length === 1 ? `part ${ls[0]}` : `parts ${ls.slice(0, -1).join(", ")} and ${ls[ls.length - 1]}`);

/** Which parts are still wrong (or not checked) once Milo's final answer, and the lesson as it now stands, are
 *  taken into account. With `lesson` (the lesson's text after a redo) the whole check is done again on it. */
function stillWrong(v: MathVerdict, finalAnswer: string, lesson?: string): { bad: boolean; wrong: PartCheck[]; unchecked: string[] } {
  const computed = v.computed ?? [];
  const re = judge(computed, finalAnswer, { given: v.given, lesson, labels: v.labels });
  if (lesson !== undefined) return { bad: !re.ok, wrong: re.parts.filter((p) => p.ok === false), unchecked: re.unchecked };
  // no new lesson: a part the lesson got wrong stays wrong unless the final answer states it again, right
  const kept = (v.parts ?? []).filter((p) => p.ok === false && !re.parts.some((q) => q.label === p.label && q.ok === true));
  const wrong = [...kept, ...re.parts.filter((p) => p.ok === false && !kept.some((k) => k.label === p.label))];
  return { bad: kept.length > 0 || !re.ok, wrong, unchecked: re.unchecked };
}

/** What to tell the lesson AI when it redoes the problem: the calculator's value for each wrong part. */
export function mathHint(v: MathVerdict): string {
  const wrong = (v.parts ?? []).filter((p) => p.ok === false);
  if (wrong.length) return wrong.map((p) => `part ${p.label}: ${p.computed !== null ? showOne(p.computed) : "a different value"}${p.stated !== null ? ` (the lesson has ${showOne(p.stated)})` : ""}`).join("; ");
  return (v.computed ?? []).join(", ");
}

/** The step Milo adds to a lesson when its answer isn't confirmed: said out loud and written in the notebook, so an
 *  unchecked or disputed answer is never shown as plain fact. null = nothing to add. (pure)
 *  `lesson` (optional): the lesson's text as it now stands (after a redo), so a redo that fixed a part clears it. */
export function mathNote(v: MathVerdict, finalAnswer: string, lesson?: string): { say: string; write: string } | null {
  if (v.status === "match" || v.status === "not_math") return null;
  if (v.status === "mismatch" && v.computed?.length) {
    const s = stillWrong(v, finalAnswer, lesson);
    if (!s.bad) return null; // the redo fixed it
    if (s.wrong.length) {
      const ls = s.wrong.map((p) => p.label);
      const got = s.wrong.filter((p) => p.computed !== null).map((p) => `${showOne(p.computed!)} for part ${p.label}`);
      return {
        say: got.length ? `Heads up: my calculator check got ${got.join(" and ")}, which doesn't match. Check ${partList(ls)} before you use it.` : `Heads up: my calculator check doesn't match ${partList(ls)}. Check ${ls.length === 1 ? "it" : "them"} before you use it.`,
        write: got.length ? `Calculator check got ${got.join(", ")}. Check ${partList(ls)}.` : `Calculator check doesn't match ${partList(ls)}. Check it.`,
      };
    }
    return { say: `Heads up: my calculator check got ${show(v.computed)}, which doesn't match this answer. Check this one before you use it.`, write: `Calculator check got ${show(v.computed)}. Check this answer.` };
  }
  const ls = (v.parts ?? []).filter((p) => p.ok === null).map((p) => p.label);
  if (ls.length) return { say: `I couldn't double-check ${partList(ls)} with my calculator, so check ${ls.length === 1 ? "it" : "them"} before you use it.`, write: `${partList(ls)[0].toUpperCase()}${partList(ls).slice(1)} not double-checked. Check it.` };
  return { say: "I couldn't double-check this answer with my calculator, so check it before you use it.", write: "Not double-checked. Check this answer." };
}
