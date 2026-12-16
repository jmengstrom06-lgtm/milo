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
//   - its sign: "-$6,550", "−6,550", "$-6,550", "a decrease of $6,550", "decreases by", "down", "loss of", "lower
//     net income by", and accounting parentheses for money or a comma-grouped amount standing alone ("($6,550)",
//     "e) (6,550)"; "students (1,674)" and a "(2)" label stay positive); a minus right after a number is never a
//     sign, so "0.489-0.652" is two numbers (a range), not a subtraction;
//   - its precision: half a unit of the last digit written ("$2,400" 0.5, "0.69" 0.005), times any scale word
//     ("$130.2 million", "11.7 thousand", "130.2M dollars", "1.302 × 10^8");
//   - LaTeX (brain.ts asks for step math in LaTeX): $...$ delimiters, \$, {,}, \, \times, \cdot, \approx, \frac;
//   - number words in an answer ("four thousand seven hundred fifty" 4750, "point six nine" 0.69).

/** A number as written: value, the allowance its written precision gives, where it sits in the read text, and
 *  what it is: money, a percent, a date or ordinal ("Dec. 31", "year 2", "2026": never a result). */
type Num = { v: number; half: number; at: number; end: number; whole: boolean; pct: boolean; money: boolean; dec: number; ord: boolean; zeros: number };

const NEG = "\u0001"; // a minus the words or the parentheses gave (always a sign)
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

/** LaTeX to plain text: "$\$2{,}850$" -> "$2,850", "$1.302 \times 10^{8}$" -> "1.302 × 10^8", "\frac{1}{0.06}" ->
 *  "1/0.06", "\approx" -> "≈". A "$...$" pair is a math span only when what is inside looks like LaTeX, so plain
 *  money ("costs $7,200 and $600") keeps its dollar signs. */
function latex(text: string): string {
  let t = text.replace(/\\\$/g, "¤");
  if (t.includes("$")) {
    const ds: number[] = [];
    for (let i = 0; i < t.length; i++) if (t[i] === "$") ds.push(i);
    const drop = new Set<number>();
    // W1 round 3: a span that holds only a number ("$182$", "$\$24.18$", "$-6{,}550$") is math too, so "a) $182$
    // b) $47$" keeps its labels. TeX's own rule tells it from two prices: no space just inside either "$" ("$5 and
    // $6" stays money) and no digit right after the closing one.
    const numberSpan = (inner: string, after: string) => /^-?¤?-?\d[\d,.]*$/.test(inner) && !/^\d/.test(after);
    for (let i = 0; i + 1 < ds.length; ) {
      const inner = t.slice(ds[i] + 1, ds[i + 1]);
      if ((/[\\{}^_]/.test(inner) && inner.length < 400) || numberSpan(inner, t.slice(ds[i + 1] + 1, ds[i + 1] + 2))) {
        drop.add(ds[i]);
        drop.add(ds[i + 1]);
        i += 2;
      } else i += 1;
    }
    if (drop.size) t = t.split("").map((ch, i) => (drop.has(i) ? " " : ch)).join("");
  }
  const plain = (s: string) => /^\s*-?\d+(?:\.\d+)?\s*$/.test(s);
  return t
    .replace(/¤/g, "$")
    .replace(/\{,\}/g, ",")
    .replace(/\\[,;:!]/g, "")
    .replace(/\\ /g, " ")
    .replace(/\\(?:times|cdot)(?![A-Za-z])/g, " × ")
    .replace(/\\approx(?![A-Za-z])/g, " ≈ ")
    .replace(/\\(?:to|rightarrow|Rightarrow|implies)(?![A-Za-z])/g, " → ")
    .replace(/\\%/g, "%")
    .replace(/\\(?:left|right)(?![A-Za-z])/g, "")
    .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_m, a: string, b: string) => (plain(a) && plain(b) ? `${a.trim()}/${b.trim()}` : `(${a})/(${b})`))
    .replace(/\\(?:text|mathrm|mathbf|textbf|operatorname|mbox)\s*\{([^{}]*)\}/g, " $1 ")
    .replace(/\^\s*\{\s*([^{}]*?)\s*\}/g, "^$1")
    .replace(/\\[A-Za-z]+/g, " ")
    .replace(/[{}]/g, "");
}

/** Make one text the reader works on: LaTeX, minus signs, money in parentheses, sign words, fractions, (words). */
function normalize(text: string, words: boolean): string {
  let t = latex(String(text ?? ""));
  if (words) t = wordsToDigits(t);
  // a spreadsheet formula's cell references are not numbers ("E2" is a cell, not the number 2)
  if (/=\s*[A-Z]{2,}\s*\(/.test(t)) t = t.replace(/\b\$?[A-Z]{1,3}\$?\d{1,7}\b/g, " ");
  t = t
    .replace(/[−‒–—]/g, "-") // typographic minus and dashes: a sign before a number, a range between two
    // a ratio to one is its first number ("3.22:1" is 3.22; "Part 2: 1 cup" is not a ratio)
    .replace(/(\d+(?:\.\d+)?):1(?![\d.,])/g, "$1")
    // "(about $4,750)" states $4,750: the parentheses are not an aside when they hold the value itself
    .replace(/\(\s*(?:about|approximately|approx\.?|roughly|around|nearly|~|≈)\s*([-$]*\s*\d[\d,]*(?:\.\d+)?\s*[A-Za-z%]*)\s*\)/gi, " about $1 ")
    // accounting parentheses: money, or a comma-grouped amount standing alone (a "(2)" label or "students (1,674)" stays positive)
    .replace(/\(\s*\$\s*(\d[\d,]*(?:\.\d+)?)\s*\)/g, ` ${NEG}$$$1 `)
    .replace(/\$\s*\(\s*(\d[\d,]*(?:\.\d+)?)\s*\)/g, ` ${NEG}$$$1 `) // "$(4,750)"
    .replace(/(^|[=:;\n]\s*|\b[a-h]\)\s*)\(\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?)\s*\)/g, `$1 ${NEG}$2 `)
    // thousands commas go, except in a lone "1,900" to "2,100": written with a comma it is an amount, never a year
    .replace(/(\d),(?=\d{3}\b)/g, (m, d: string, off: number, str: string) => (/[\d,]/.test(str[off - 1] ?? "") || !/^[12],\d{3}(?![\d,]|\.\d)/.test(str.slice(off)) || +(d + str.slice(off + 2, off + 5)) < 1900 || +(d + str.slice(off + 2, off + 5)) > 2100 ? d : m))
    .replace(/(^|[^\w.])\.(\d)/g, "$10.$2") // ".03" is 0.03, never 3, in the problem AND in the answer (not "No.5", "p.12", "a.0.57")
    .replace(/\\d?frac\s*\{\s*(-?\d+(?:\.\d+)?)\s*\}\s*\{\s*(\d+(?:\.\d+)?)\s*\}/g, "$1/$2") // \frac{4}{3}
    .replace(/(\d+(?:\.\d+)?)\s+over\s+(\d+(?:\.\d+)?)/gi, "$1/$2") // "4 over 3"
    .replace(/(\d+(?:\.\d+)?)\s*[×*x]\s*10\s*\^\s*\(?\s*([+-]?\d+)\s*\)?/g, "$1e$2") // 1.302 × 10^8
    .replace(/(\d)\s*x\s*(?=[\d$(])/g, "$1 × ")
    // a fall stated in words is a negative number ("a decrease of $6,550", "decreases by", "down", "loss of")
    .replace(/\b(?:decrease[sd]?|decreasing|declines?|declined|drops?|dropped|falls?|fell|(?<!round(?:ed|ing)?\s)down|loss(?:es)?|reduction)(?:\s+(?:of|by))?\s+(?=\$?\s*-?\s*\d)/gi, (m) => `${m}${NEG}`)
    // "lower net income by $6,550", "reduces income by"
    .replace(/\b(?:lowers?|lowered|lowering|reduces?|reduced|reducing|cuts?)\b(?:\s+(?!by\b)[A-Za-z'’]+){1,4}\s+by\s+(?=\$?\s*-?\s*\d)/gi, (m) => `${m}${NEG}`)
    .replace(/\b(?:minus|negative)\s+(?=\$?\s*\d)/gi, "-");
  return t;
}

const NUM_RE = /(\d,\d{3}(?![\d,]|\.\d)|\d+(?:\.\d+)?)(?:e([+-]?\d+))?(?:\/(\d+(?:\.\d+)?)(?![\d.]))?/gi; // "9/12" is a fraction; "48,000 / 8" is a division
const SCALE_AFTER = /^\s*(thousand|million|billion|trillion)\b/i;
const SHORT_SCALE: Record<string, number> = { k: 1e3, m: 1e6, mm: 1e6, mn: 1e6, b: 1e9, bn: 1e9 };
const DOLLARS_AFTER = /^\s*(?:dollars?|usd)\b/i;
const ORD_BEFORE = /(?:\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?|\b(?:year|week|day|month|quarter|part|step|chapter|page|problem|question|number|no\.)|#)\s*$/i;

/** Every number in an already normalized text, with its sign, written precision and kind. */
function scan(t: string): Num[] {
  const out: Num[] = [];
  // a markdown bullet list: 2 or more lines (or the text) start with "- " ("- $7,200\n- $2,400")
  const bulleted = (t.match(/(?:^|\n)[ \t]*-[ \t]/g)?.length ?? 0) >= 2;
  for (const m0 of t.matchAll(NUM_RE)) {
    const commaYear = m0[1].includes(","); // "2,000": an amount, never a year
    const m = [m0[0], m0[1].replace(",", ""), m0[2], m0[3]] as const;
    const at = m0.index ?? 0;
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
      let br = false; // a line break before the "-": it starts its own line, so it is a sign ("$2,850\n-$6,550")
      while (k >= 0 && /\s/.test(t[k])) {
        if (/[\n\r\u2028\u2029\v\f\u0085]/.test(t[k])) br = true;
        k--;
      }
      // a "- " that starts a line (or the text) of a bullet list is a bullet, never a sign ("- $2,400\n- $791"); a
      // "-" with no space after it is a sign ("- -$6,550", "\n-$6,550"), and so is one lone "- " line
      const bullet = bulleted && (k < 0 || br) && /[ \t]/.test(t[j + 1] ?? "");
      // a minus right after a number (or a percent) on the same line is a range or a subtraction, never a sign
      if (!bullet && (k < 0 || br || !/[\d%]/.test(t[k]))) {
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
    } else if (m[2] !== undefined) {
      v = +`${m[1]}e${m[2]}`;
      half = 0.5 * 10 ** (+m[2] - dec);
    } else {
      v = +m[1];
      half = 0.5 * 10 ** -dec;
      whole = dec === 0;
    }
    if (!isFinite(v)) continue;
    let end = at + m[0].length;
    let rest = t.slice(end);
    const sc = SCALE_AFTER.exec(rest);
    const short = sc ? null : /^(mm|mn|bn|k|m|b)\b/i.exec(rest);
    const shortOk = short && (money || DOLLARS_AFTER.test(rest.slice(short[0].length)));
    const scale = sc ? SCALES[sc[1].toLowerCase()] : shortOk && short ? SHORT_SCALE[short[1].toLowerCase()] : 1;
    if (scale !== 1) {
      v *= scale;
      half *= scale;
      whole = false;
      end += (sc ?? short)![0].length;
      rest = t.slice(end);
    }
    if (DOLLARS_AFTER.test(rest)) money = true;
    const pc = /^\s*(?:%|percent\b)/i.exec(rest);
    if (pc) end += pc[0].length;
    const before = t.slice(Math.max(0, at - 14), at);
    // a value right after a part label ("a) 2,000 cups", "b) 2026") is that part's value, never a date
    const afterLabel = /\u0002[\s$-]*$/.test(before);
    const year = whole && !money && !pc && !commaYear && !afterLabel && v >= 1900 && v <= 2100 && !neg && !/[=≈→:$]\s*$/.test(before);
    const ord = (whole && !afterLabel && ORD_BEFORE.test(before)) || year;
    // "$2,000" may be rounded to the thousand: its trailing zeros are an unsure precision (never a match, never a false alarm)
    const zeros = whole && scale === 1 ? (/0+$/.exec(m[1])?.[0].length ?? 0) : 0;
    out.push({ v: neg ? -v : v, half, at, end, whole: whole && !pc, pct: !!pc, money, dec, ord, zeros: zeros && zeros < m[1].length ? zeros : 0 });
  }
  return out;
}

/** Numbers in a text answer: "x = 3.5", "about 12,400", "1/4" -> [3.5, 12400, 0.25]. "-$6,550" and "a decrease of
 *  $6,550" are -6550; "0.489-0.652" is [0.489, 0.652]. Digits only: number words are read by the checker. */
export function numbersIn(text: string): number[] {
  return scan(normalize(text, false)).map((n) => n.v);
}

// ---------------------------------------------------------------- parts (pure)
// W1 round 2: structure first. A part is known from (1) the lesson's own step `part` field, (2) a label at the start
// of a line or sentence, or right after a part's value ("a)", "(a)", "Part a:", "1)", "i)"), (3) the problem's
// printed parts (a-e or 1-5) for order. A label in the middle of a sentence ("Add (c) and subtract (a)", "= part c
// − part a") never opens a part. The calculator's labels are a hint: they never override the printed parts.
// Parts are kept by their place (ordinal): "b", "2" and "ii" are all the second part.

type Kind = "letter" | "number" | "roman";
type Label = { ord: number; at: number; end: number; kind: Kind; strong: boolean };
const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8 };
function ordOf(s: string): { ord: number; kind: Kind } | null {
  const x = s.trim().toLowerCase();
  if (/^[a-h]$/.test(x)) return { ord: x.charCodeAt(0) - 96, kind: "letter" };
  if (/^\d{1,2}$/.test(x) && +x >= 1 && +x <= 20) return { ord: +x, kind: "number" };
  if (x in ROMAN) return { ord: ROMAN[x], kind: "roman" };
  return null;
}
const LBL = "([a-h]|\\d{1,2}|i{1,3}|iv|vi{0,3})";
/** Every place a part label could be (not yet judged: see `opens`). loose: the printed problem ("a. ask"). */
function candidates(t: string, loose: boolean): Label[] {
  const found: Label[] = [];
  const res: [RegExp, boolean][] = [
    [new RegExp(`\\bpart\\s*\\(?${LBL}\\)?(?![\\w'’])`, "gi"), true],
    [new RegExp(`(?<![A-Za-z0-9(])\\(${LBL}\\)`, "gi"), false],
    [new RegExp(`(?<![A-Za-z0-9(.,$])${LBL}\\)`, "gi"), false],
    [loose ? /(?<![A-Za-z0-9.,$])([a-h]|\d{1,2})\.(?=\s)/gi : /(?<![A-Za-z0-9.])([a-h])\.(?=\s*[$\d-])/gi, false],
  ];
  for (const [re, word] of res)
    for (const m of t.matchAll(re)) {
      const at = m.index ?? 0;
      const end = at + m[0].length;
      const o = ordOf(m[1]);
      if (!o || found.some((f) => at < f.end && end > f.at)) continue;
      // "Part c." / "Part B:" written as a heading is a strong label
      found.push({ ...o, at, end, strong: word && /^Part/.test(m[0]) && /^\s*[.:]/.test(t.slice(end)) });
    }
  return found.sort((a, b) => a.at - b.at);
}
const CONNECT = new Set(["and", "or", "from", "of", "in", "to", "than", "with", "by", "as", "like", "minus", "plus", "subtract", "add", "times", "over", "using", "use", "see", "per", "for", "on", "into", "at", "is", "are", "was", "the", "then"]);
/** Does this label open a part? Only at the start of the text, a line or a sentence, or right after a value (a
 *  number, a number and its unit, a formula's closing parenthesis): never in the middle of a sentence or a sum. */
function opens(t: string, l: Label, all: Label[]): boolean {
  const before = t.slice(0, l.at).replace(/[ \t]+$/, "");
  if (!before.length || before.endsWith("\n")) return true;
  const last = before[before.length - 1];
  const word = /([A-Za-z]+)$/.exec(before)?.[1]?.toLowerCase();
  if (l.strong && (!word || !CONNECT.has(word)) && !/[=+\-×*/÷^(]$/.test(before)) return true;
  if (/[.!?;:]/.test(last)) return true;
  if (/[\d%]/.test(last)) return true;
  if (/[)\]"']/.test(last)) return !all.some((o) => o !== l && o.end === before.length); // not right after another label
  // a number and its unit ("332,143 cans d)", "130.2M dollars b)")
  const unitEnd = (s: string) => /\d%?\s*(?:[A-Za-z]+\.?\s+)?[A-Za-z]+$/.test(s);
  if (last === ",") {
    const b = before.slice(0, -1).replace(/\s+$/, "");
    return (/[\d%]$/.test(b) || unitEnd(b)) && !all.some((o) => o !== l && o.end === b.length);
  }
  if (word) return unitEnd(before) && !CONNECT.has(word);
  return false;
}

type Seg = { ord: number; start: number; stop: number };
type Reading = { t: string; nums: Num[]; segs: Seg[]; kind: Kind | null; labeled: boolean };
/** One text read into parts: the labels that open parts are blanked out, then every number is scanned. */
function read(text: string, words: boolean): Reading {
  const t0 = normalize(text, words);
  const cands = candidates(t0, false);
  const acc = cands.filter((c) => opens(t0, c, cands));
  let t = t0;
  for (const l of acc) t = t.slice(0, l.at) + "\u0002" + " ".repeat(l.end - l.at - 1) + t.slice(l.end); // a mark, so "e) -$6,550" is never read as 2,850 minus 6,550
  const nums = scan(t);
  const segs: Seg[] = [];
  acc.forEach((l, i) => {
    const stop = i + 1 < acc.length ? acc[i + 1].at : t.length;
    const prev = segs[segs.length - 1];
    if (prev && prev.ord === l.ord) prev.stop = stop; // "Part a. ... a) ..." is one part
    else segs.push({ ord: l.ord, start: l.end, stop });
  });
  if (!acc.length) segs.push({ ord: 0, start: 0, stop: t.length }); // ord 0: no label
  return { t, nums, segs, kind: acc.length ? acc[0].kind : null, labeled: acc.length > 0 };
}

/** The numbers of one stretch of text, and for each: is it an operand (it feeds a "=" later in the same sum), does
 *  it follow "=", "≈", "→" or ":", does it end a range ("0.489-0.652", "0.489 to 0.652"), is it in parentheses. */
function analyze(t: string, all: Num[], start: number, stop: number) {
  const ns = all.filter((n) => n.at >= start && n.at < stop);
  const after = (i: number) => t.slice(ns[i].end, i + 1 < ns.length ? ns[i + 1].at : stop);
  const before = (i: number) => t.slice(i > 0 ? ns[i - 1].end : start, ns[i].at);
  const op: boolean[] = new Array(ns.length).fill(false);
  for (let i = ns.length - 1; i >= 0; i--) {
    const g = after(i);
    const eq = /^[ \t)%]*[=≈→]/.test(g);
    const ar = i + 1 < ns.length && /^[ \t)%]*[-+×*/÷^][ \t($-]*$/.test(g);
    op[i] = eq || (ar && op[i + 1]);
  }
  const marker = ns.map((_, i) => /[=≈→:][ \t$(-]*$/.test(before(i)));
  const rangeEnd = ns.map((_, i) => i > 0 && !op[i] && !op[i - 1] && /^[ \t]*(?:-|to)[ \t]*\$?[ \t]*$/i.test(before(i)));
  const inParen = ns.map((n) => {
    const s = t.slice(start, n.at);
    return (s.match(/\(/g)?.length ?? 0) > (s.match(/\)/g)?.length ?? 0);
  });
  return { ns, op, marker, rangeEnd, inParen, gap: ns.map((_, i) => before(i)) };
}
type An = ReturnType<typeof analyze>;
/** Words before a value that state it as a result in prose ("The mean is 16", "She averaged 90 mph", "comes to
 *  about $1,020"), with an adverb or two between. */
const RESULT_WORD = /\b(?:is|are|was|were|be|been|equals?|equall?ed|gives?|gave|gets?|got|(?:comes?|came)\s+(?:out\s+)?to|averag(?:e|es|ed)|totals?|totall?ed|reach(?:es|ed)?|yields?|becomes?|became)(?:\s+(?:about|approximately|roughly|around|nearly|almost|just|only|exactly|now|then|still|also))*[\s$\u0001-]*$/i;
/** y is x rounded ("= 1,164.2, so 1,165 cups", "= 44.8, so 45"): y is the stated result, x a middle value. */
const roundingOf = (x: Num, y: Num) => y.half > x.half && Math.abs(x.v - y.v) <= 2 * y.half + 1e-12 * Math.max(1, Math.abs(x.v));
/** What a stretch states as results: what follows "=", "≈", "→" or ":" (not an operand of a later "="), with the
 *  end of its range, and (answers) the stretch's final number. A middle value followed by its own rounding gives
 *  way to the rounded one. Dates, years and numbers in parentheses (explanations) are never results. */
function resultsOf(a: An, final: boolean, printed: number[] = []): number[] {
  const { ns, op, marker, rangeEnd, inParen, gap } = a;
  const R = new Set<number>();
  ns.forEach((n, i) => {
    if (!marker[i] || op[i] || (n.ord && !n.money)) return;
    // a middle value used again in the same line ("= $48,000, so $48,000 / 8 × 9/12 = $4,500") is working
    if (ns.some((m, j) => j > i && op[j] && Math.abs(m.v - n.v) <= Math.max(m.half, n.half) + 1e-12 * Math.max(1, Math.abs(n.v)))) return;
    R.add(i);
  });
  if (final) {
    // the answer's final number; a trailing qualifier ("$2,400 for 4 months", "421,218 cans to earn a $50,000
    // profit": a printed number after words) gives way to the value before it
    const can = ns.map((n, i) => i).filter((i) => !op[i] && !ns[i].ord && !inParen[i]);
    const qualifier = (i: number) => /\b(?:for|of|per|over|during|within|across|than|from|each)[ \t]*[-$]*[ \t]*$/i.test(gap[i]) || (printed.includes(ns[i].v) && /[A-Za-z]/.test(gap[i].replace(/\b(?:or|and)\b/gi, "")));
    // "$4,800 or $2,400", "2,850 dollars or 4,750 dollars": every alternative is a stated result. The "or" is read
    // before the qualifier skip, so a printed alternative after a unit word is never taken for a qualifier.
    const hedge = (j: number) => /^[ \t]*(?:[A-Za-z]+\.?[ \t]*)?[ \t,]*\bor[ \t]*[-$]*[ \t]*$/i.test(gap[can[j]]) || /^[ \t,]*or[ \t]*[-$]*[ \t]*$/i.test(gap[can[j]]);
    let k = can.length - 1;
    if (!(k > 0 && hedge(k))) while (k > 0 && qualifier(can[k])) k--;
    if (k >= 0) {
      R.add(can[k]);
      for (let j = k; j > 0 && hedge(j); j--) R.add(can[j - 1]);
    }
  }
  for (const i of [...R]) if (i + 1 < ns.length && rangeEnd[i + 1]) R.add(i + 1);
  for (const i of [...R]) if (rangeEnd[i] && i > 0 && !op[i - 1]) R.add(i - 1);
  for (const i of [...R].sort((x, y) => x - y)) {
    const j = i + 1;
    if (j < ns.length && !op[j] && !marker[j] && !ns[j].ord && !inParen[j] && !/[()]/.test(gap[j]) && (gap[j].match(/[A-Za-z]+/g)?.length ?? 0) <= 3 && roundingOf(ns[i], ns[j])) {
      R.delete(i);
      R.add(j);
    }
  }
  return [...R].sort((x, y) => x - y);
}
/** Only a part label's punctuation (the label itself is marked \u0002) before a value: "Part c: 4.5", "(b): $600". */
const LABEL_LEAD = /^[\s\u0002]*[.:)](?:[\s\u0002]*[.:)])*[\s$(\u0001-]*$/;
/** Is the first number of a line an operand of that line's working: reused later as an operand, or combined with the line's
 *  other numbers into a later stated result (600 x 4 = 2,400)? */
function usedAsOperand(an: An, idx: number[]): boolean {
  const v = an.ns[0].v;
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)) + 1e-12;
  if (an.ns.some((m, j) => j > 0 && an.op[j] && near(m.v, v))) return true;
  const targets = idx.slice(1).map((i) => an.ns[i]);
  const others = an.ns.map((m, j) => (j > 0 && !idx.includes(j) ? m.v : null)).filter((x): x is number => x !== null);
  const hit = (x: number) => targets.some((t) => Math.abs(t.v - x) <= Math.max(t.half, 1e-4 * Math.abs(t.v)) + 1e-9);
  for (const a of others) {
    if (hit(v * a) || hit(v + a) || hit(Math.abs(v - a)) || (a !== 0 && hit(v / a)) || hit(a / v)) return true;
    for (const b of others) if (b !== a && (hit(v * a * b) || (b !== 0 && hit((v * a) / b)))) return true;
  }
  return false;
}
/** A lesson part's stated results: those of its last step (line) that states any. Earlier steps are its working. */
function lessonResults(r: Reading, segs: Seg[]): { R: Num[]; all: Num[] } {
  const lines: [number, number][] = [];
  for (const s of segs) {
    let a = s.start;
    for (let i = s.start; i < s.stop; i++)
      if (r.t[i] === "\n") {
        lines.push([a, i]);
        a = i + 1;
      }
    lines.push([a, s.stop]);
  }
  for (let k = lines.length - 1; k >= 0; k--) {
    const an = analyze(r.t, r.nums, lines[k][0], lines[k][1]);
    let idx = resultsOf(an, false);
    // the first value right after the part's own label ("Part c: 4.5 GB is 4,500 MB ... = 10 minutes", "Part a: $600 a
    // month ... = $2,400") opens the working: the label's colon is not an "=". It stays a result only when the line
    // states no other one ("Part b: $4,500").
    // #179 round 9: it is dropped only when it is working: the same number reused as an operand later in the line, or an
    // operand that builds a later stated result ("$600 a month for 4 months = $2,400"). Otherwise it is checked.
    if (idx.length > 1 && idx[0] === 0 && LABEL_LEAD.test(an.gap[0]) && usedAsOperand(an, idx)) idx = idx.slice(1);
    const R = idx.map((i) => an.ns[i]);
    if (R.length) return { R, all: an.ns };
  }
  return { R: [], all: [] };
}
/** An answer part's stated results (every line) and every number it writes. A formula ("=IF(E2...") states none. */
function answerResults(r: Reading, segs: Seg[], printed: number[] = []): { R: Num[]; all: Num[] } {
  const R: Num[] = [];
  const all: Num[] = [];
  for (const s of segs) {
    if (/^\s*[:.]?\s*=\s*[A-Za-z]+\s*\(/.test(r.t.slice(s.start, s.stop))) continue;
    const an = analyze(r.t, r.nums, s.start, s.stop);
    R.push(...resultsOf(an, true, printed).map((i) => an.ns[i]));
    all.push(...an.ns);
  }
  return { R, all };
}

type Dir = "up" | "down";
type Rounding = { dir?: Dir; places?: number };
const PLACE_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
type Printed = { ords: number[]; kind: Kind; at: number[]; asks: Map<number, string> };
/** The problem's printed parts, in order: a, b, c... (or 1, 2, 3...), each found after the one before. */
function printedParts(t: string): Printed | null {
  const c = candidates(t, true);
  const chain = (kind: Kind, from: number) => {
    const out: Label[] = [];
    let pos = from;
    for (let o = 1; ; o++) {
      const next = c.find((x) => x.kind === kind && x.ord === o && x.at >= pos);
      if (!next) break;
      out.push(next);
      pos = next.end;
    }
    return out;
  };
  let best = chain("letter", 0);
  if (best.length < 2) {
    best = [];
    for (const one of c.filter((x) => x.kind === "number" && x.ord === 1)) {
      const ch = chain("number", one.at);
      if (ch.length >= best.length) best = ch;
    }
  }
  if (best.length < 2) return null;
  const asks = new Map<number, string>();
  best.forEach((l, i) => asks.set(l.ord, t.slice(l.end, i + 1 < best.length ? best[i + 1].at : t.length)));
  return { ords: best.map((l) => l.ord), kind: best[0].kind, at: best.map((l) => l.at), asks };
}
/** The problem's own rounding ("round up", "round down", "to the nearest cent", "2 decimal places", "nearest
 *  whole"), by part when the part's ask says it; otherwise for every part. */
function roundingIn(t: string, printed: Printed | null): { all: Rounding; byPart: Map<number, Rounding> } {
  const byPart = new Map<number, Rounding>();
  const all: Rounding = {};
  const put = (at: number, r: Rounding) => {
    let owner = -1;
    printed?.at.forEach((p, i) => {
      if (p < at) owner = printed.ords[i];
    });
    if (owner < 0) Object.assign(all, r);
    else byPart.set(owner, { ...(byPart.get(owner) ?? {}), ...r });
  };
  for (const m of t.matchAll(/\bround(?:ed|ing)?\s+(up|down)\b/gi)) put(m.index ?? 0, { dir: m[1].toLowerCase() as Dir });
  for (const m of t.matchAll(/\b(\d|one|two|three|four|five|six)\s+decimal(?:\s+place)?s?\b/gi)) put(m.index ?? 0, { places: /\d/.test(m[1]) ? +m[1] : PLACE_WORDS[m[1].toLowerCase()] });
  for (const m of t.matchAll(/\bnearest\s+(cent|penny|tenth|hundredth|thousandth|whole|dollar|integer|ten|hundred|thousand|million)\b|\bto\s+a\s+whole\b/gi)) {
    const w = (m[1] ?? "whole").toLowerCase();
    const big: Record<string, number> = { ten: -1, hundred: -2, thousand: -3, million: -6 };
    put(m.index ?? 0, { places: w in big ? big[w] : w === "cent" || w === "penny" || w === "hundredth" ? 2 : w === "tenth" ? 1 : w === "thousandth" ? 3 : 0 });
  }
  return { all, byPart };
}

/** One part's result as the checker saw it. ok: null = not checked (no calculator value for it, or it is rounded
 *  more than a check can confirm: he says so). unit: the computed value's unit, for writing it like the problem. */
export type PartCheck = { label: string; stated: number | null; computed: number | null; ok: boolean | null; unit?: string; dec?: number; why?: string };
type Judged = { ok: boolean; mismatch: boolean; readable: boolean; parts: PartCheck[]; unchecked: string[]; rounded: boolean; labels?: string[] };

/** The AI's part label for each number it returned ("a", "Part B", "(c)", "2", "ii") -> its place; null if unusable. */
function cleanOrds(labels: unknown, n: number): number[] | null {
  if (!Array.isArray(labels) || labels.length !== n || !n) return null;
  const out = labels.map((x) => {
    const m = /^\s*(?:part\s*)?\(?([a-h]|\d{1,2}|i{1,3}|iv|vi{0,3})\)?[.):]?\s*$/i.exec(String(x ?? ""));
    return m ? ordOf(m[1])?.ord ?? 0 : 0;
  });
  return out.every(Boolean) ? out : null;
}
const LETTERS = "abcdefgh";
const labelOf = (ord: number, kind: Kind | null) => (kind === "number" ? String(ord) : kind === "roman" ? Object.keys(ROMAN).find((k) => ROMAN[k] === ord) ?? String(ord) : LETTERS[ord - 1] ?? String(ord));

type Status = "match" | "coarse" | "carried" | "mismatch";
const RANK: Record<Status, number> = { match: 3, coarse: 2, carried: 1, mismatch: 0 };
const cents = (c: number) => Math.round(Math.abs(c) * 100) % 100 !== 0;
/** Does a stated number equal the computed one? match: to the precision it is written in, and that precision is
 *  fine enough (the part's rounding rule; money with cents to the cent; otherwise half a unit of the last digit
 *  <= 0.5% of the value). coarse: right only at a coarser precision ("$12 million" for $11,718,000): not checked.
 *  carried: off by no more than the rounding of an earlier rounded part can carry. A number printed in the
 *  problem gets no excuse. */
function compare(r: Num, c: number, how: Rounding, unit: string | undefined, carry: number): Status {
  const tiny = 1e-12 * Math.max(1, Math.abs(c));
  const cands: [number, number][] = [];
  if (r.pct) {
    if (unit === "%") cands.push([r.v, r.half]);
    else {
      cands.push([r.v / 100, r.half / 100]);
      if (unit === undefined && Math.abs(c) >= 1) cands.push([r.v, r.half]);
    }
  } else {
    cands.push([r.v, r.half]);
    if (unit === "%") cands.push([r.v * 100, r.half * 100]);
    // #179 round 9: no unit known, a decimal fraction ("0.56") for a computed percent-sized value (56.03): at best unchecked
    else if (unit === undefined && r.dec >= 1 && Math.abs(r.v) < 1 && Math.abs(c) >= 1) cands.push([r.v * 100, r.half * 100]);
  }
  let best: Status = "mismatch";
  for (const [v, half] of cands) {
    let s: Status;
    if (Math.abs(v - c) <= tiny) s = "match";
    else if (how.places !== undefined && how.places < 0 && r.whole && !r.pct) {
      // the problem asks for the nearest ten, hundred, thousand...: the stated number is that rounding, or wrong
      const step = 10 ** -how.places;
      s = Math.abs(v - Math.round(c / step) * step) <= tiny ? "match" : "mismatch";
    } else if (how.dir && r.whole && !r.pct) s = Math.abs(v - (how.dir === "up" ? Math.ceil(c - 1e-7 * Math.max(1, Math.abs(c))) : Math.floor(c + 1e-7 * Math.max(1, Math.abs(c))))) <= tiny ? "match" : "mismatch";
    else {
      const money = r.money || unit === "$";
      const need = how.places !== undefined ? 0.5 * 10 ** -how.places : money && cents(c) ? 0.005 : 0.005 * Math.abs(c);
      const within = Math.abs(v - c) <= half + tiny;
      s = within ? (half <= need + tiny ? "match" : "coarse") : "mismatch";
    }
    // "$2,000" may be rounded to the thousand, but only a close round number gets that doubt (about 5%): "-$10,000"
    // for -$6,550 or "$5,000" for $4,500 is wrong, not rounded
    if (s === "mismatch" && r.zeros && !(how.dir && r.whole) && !(how.places !== undefined && how.places < 0) && Math.abs(v - c) <= Math.min(0.5 * 10 ** r.zeros * (half / r.half || 1), 0.05 * Math.abs(c)) + tiny) s = "coarse";
    if (s === "mismatch" && carry > 0 && Math.abs(v - c) <= carry * Math.abs(c) + half) s = "carried";
    if (RANK[s] > RANK[best]) best = s;
  }
  return best;
}

/** #179 round 9: is the stated value a TRUE rounding (half up, away from zero, float error removed) of the computed one at its
 *  own decimals? Checked on the scales compare() uses (calculator unit, percent as x100 and /100). A whole number must
 *  also be within 0.5% of the computed value ("$1,046" for 1,046.40 yes, "4" for 4.08 or "-6,500" for -6,550 no). */
function trueRounding(r: Num, c: number, unit: string | undefined): boolean {
  const scales: number[] = [];
  if (r.pct) {
    if (unit === "%") scales.push(c);
    else {
      scales.push(c * 100);
      if (unit === undefined && Math.abs(c) >= 1) scales.push(c);
    }
  } else {
    scales.push(c);
    if (unit === "%") scales.push(c / 100);
    else if (unit === undefined && Math.abs(c) >= 1 && Math.abs(r.v) < 1) scales.push(c / 100);
  }
  return scales.some((x) => {
    if (!Number.isFinite(x) || x === 0) return false;
    const f = 10 ** r.dec;
    const rounded = (Math.sign(x) * Math.round(Number((Math.abs(x) * f).toPrecision(12)))) / f;
    if (Math.abs(r.v - rounded) > 1e-9 * Math.max(1, Math.abs(r.v))) return false;
    return r.dec >= 1 || Math.abs(r.v - x) <= 0.005 * Math.abs(x);
  });
}
/** The whole comparison: every part the lesson or the answer states, compared only with that part's computed
 *  values; then an unlabeled answer (a list in printed order, the one part it is for, or a free answer). (pure) */
function judge(computed: number[], answer: string, o: { given?: string; lesson?: string; labels?: unknown; units?: unknown; answerPart?: unknown; steps?: { part?: unknown; say?: unknown; write?: unknown }[] } = {}): Judged {
  const given = String(o.given ?? "");
  const gt = given.trim() ? normalize(given, false) : "";
  const printed = gt ? printedParts(gt) : null;
  const rounding = gt ? roundingIn(gt, printed) : { all: {} as Rounding, byPart: new Map<number, Rounding>() };
  const printedScan = gt ? scan(gt) : [];
  const printedNums = printedScan.map((n) => n.v);
  // the word printed right after each given ("12-month policy" -> "mont"): the same value with the same word in a
  // prose answer is the given restated ("the policy is 12 months long"), not a result
  const stem = (rest: string) => /^[\s-]*([A-Za-z]{2,})/.exec(rest)?.[1].slice(0, 4).toLowerCase() ?? "";
  const printedWord = new Set(printedScan.map((n) => `${n.v}|${stem(gt.slice(n.end))}`).filter((k) => !k.endsWith("|")));
  const units: (string | undefined)[] = Array.isArray(o.units) && o.units.length === computed.length ? o.units.map((u) => (typeof u === "string" ? u.trim() : undefined)) : [];

  // the lesson: its steps (each step one line, its own `part` field first), or its text without the printed problem
  let lessonText = "";
  const steps = Array.isArray(o.steps) ? o.steps.filter((s) => s && (typeof s.say === "string" || typeof s.write === "string")) : [];
  if (steps.length)
    lessonText = steps
      .map((s) => {
        const part = String(s.part ?? "").replace(/^\s*part\s*/i, "").replace(/[().:\s]/g, "");
        return `${ordOf(part) ? `Part ${part}: ` : ""}${String(s.say ?? "")} ${String(s.write ?? "")}`.replace(/\s*\n+\s*/g, " ; ");
      })
      .join("\n");
  else {
    lessonText = String(o.lesson ?? "");
    if (given.trim() && lessonText.includes(given)) lessonText = lessonText.split(given).join(" "); // the printed problem is not a step
  }
  const L = lessonText.trim() ? read(lessonText, false) : null;
  const A = read(answer, true);
  const kind: Kind | null = printed?.kind ?? (A.labeled ? A.kind : null) ?? (L?.labeled ? L.kind : null);

  // what each source states, by part
  const lessonBy = new Map<number, { R: Num[]; all: Num[] }>();
  if (L?.labeled) for (const ord of new Set(L.segs.map((s) => s.ord))) lessonBy.set(ord, lessonResults(L, L.segs.filter((s) => s.ord === ord)));
  const answerBy = new Map<number, { R: Num[]; all: Num[] }>();
  if (A.labeled) for (const ord of new Set(A.segs.map((s) => s.ord))) answerBy.set(ord, answerResults(A, A.segs.filter((s) => s.ord === ord), printedNums));

  // which calculator number belongs to which part: its labels when they agree with the printed parts, else the
  // printed order, else the order of the parts that state a result
  const n = computed.length;
  let idxOrd: number[] | null = cleanOrds(o.labels, n);
  if (idxOrd && printed) {
    const ok = idxOrd.every((x, i) => printed.ords.includes(x) && (i === 0 || x >= idxOrd![i - 1]));
    if (!ok) idxOrd = null;
  }
  if (!idxOrd && printed && printed.ords.length === n) idxOrd = [...printed.ords];
  if (!idxOrd) {
    const stating = [...new Set([...[...answerBy].filter(([, v]) => v.R.length).map(([k]) => k), ...[...lessonBy].filter(([, v]) => v.R.length).map(([k]) => k)])].sort((x, y) => x - y);
    if (stating.length && stating.length === n) idxOrd = stating;
  }
  const map = new Map<number, number[]>();
  if (idxOrd) idxOrd.forEach((ord, i) => map.set(ord, [...(map.get(ord) ?? []), i]));
  const mapped = [...map.keys()].sort((x, y) => x - y);

  // carried rounding: a part after a part the problem says to round may be worked from the rounded value
  const carryOf = (ord: number) => {
    if (!idxOrd || /\bunrounded\b/i.test(printed?.asks.get(ord) ?? "")) return 0;
    let carry = 0;
    for (const [j, r] of rounding.byPart) {
      if (j >= ord || r.places === undefined) continue;
      for (const k of mapped) if (k >= j && k < ord) for (const i of map.get(k) ?? []) if (computed[i]) carry = Math.max(carry, (0.5 * 10 ** -r.places) / Math.abs(computed[i]));
    }
    return Math.min(carry, 0.02);
  };
  const ruleOf = (ord: number): Rounding => ({ ...rounding.all, ...(rounding.byPart.get(ord) ?? {}) });

  type Eval = { ok: boolean | null; shown: Num | null; why?: string };
  /** One source's statement of one part against that part's computed values. */
  const evalPart = (ord: number, R: Num[], all: Num[], cover: boolean): Eval => {
    const idx = map.get(ord);
    if (!idx) return { ok: null, shown: R[R.length - 1] ?? null, why: "no value" };
    const how = ruleOf(ord);
    const carry = carryOf(ord);
    let worst: Status = "match";
    let shown: Num | null = null;
    for (const r of R) {
      let best: Status = "mismatch";
      for (const i of idx) {
        const s = compare(r, computed[i], how, units[i], carry);
        if (RANK[s] > RANK[best]) best = s;
      }
      if (RANK[best] < RANK[worst] || !shown) {
        if (RANK[best] < RANK[worst]) worst = best;
        shown = r;
      }
    }
    if (worst === "mismatch") return { ok: false, shown };
    if (worst !== "match") return { ok: null, shown, why: "rounded" };
    if (cover && !idx.every((i) => all.some((x) => RANK[compare(x, computed[i], how, units[i], carry)] >= RANK.coarse))) return { ok: null, shown, why: "not all stated" };
    return { ok: true, shown };
  };

  const results = new Map<number, Eval[]>();
  const put = (ord: number, e: Eval) => results.set(ord, [...(results.get(ord) ?? []), e]);
  for (const [ord, s] of answerBy) {
    if (s.R.length) put(ord, evalPart(ord, s.R, s.all, true));
    // a part that writes a value but states no result (only an aside in parentheses) is said as not checked, never
    // skipped in silence while the rest passes
    else if (map.has(ord) && s.all.some((x) => !x.ord)) put(ord, { ok: null, shown: s.all.find((x) => !x.ord) ?? null, why: "not stated" });
  }
  for (const [ord, s] of lessonBy) if (s.R.length) put(ord, evalPart(ord, s.R, s.all, false));

  // an unlabeled answer
  let free: boolean | null | undefined; // undefined: no free answer
  let freeShown: Num | null = null;
  if (!A.labeled && A.nums.length) {
    const t = A.t;
    /** The worst a set of stated results does against ANY computed number. */
    const worstAny = (R: Num[]) => {
      let worst: Status = "match";
      let shown: Num | null = null;
      for (const r of R) {
        let best: Status = "mismatch";
        computed.forEach((c, i) => {
          const st = compare(r, c, rounding.all, units[i], 0);
          if (RANK[st] > RANK[best]) best = st;
        });
        if (RANK[best] < RANK[worst] || !shown) {
          if (RANK[best] < RANK[worst]) worst = best;
          shown = r;
        }
      }
      return { worst, shown };
    };
    let looseBad = false; // a value stated as a result in prose equals no computed value
    /** No part structure: every stated result was computed and the calculator's final result is stated. With the
     *  problem's text, a restated given (a printed number, not after "=" and not the answer's last number) is not a
     *  result, and a final result that is not stated leaves the answer not checked.
     *  W1 round 3: every value stated as a result in prose ("The mean is 17 and the sd is 12.32": after "is",
     *  "averaged", "comes to"...) is compared, printed or not, unless it is a given restated with its printed word
     *  ("is 12 months"). Any other value that equals no computed number may be a middle step: not checked. */
    const looseOk = (items: [number, number][]): boolean | null => {
      const R: Num[] = []; // stated results: each must be a computed value
      const U: Num[] = []; // other values in the prose: one equal to no computed value may be a middle step (not checked)
      const lastAt = A.nums[A.nums.length - 1]?.at;
      const near = (x: Num, y: Num) => Math.abs(x.v - y.v) <= Math.max(x.half, y.half) + 1e-12 * Math.max(1, Math.abs(x.v));
      for (const [s, e] of items) {
        const an = analyze(t, A.nums, s, e);
        const res = new Set(resultsOf(an, true, printedNums));
        an.ns.forEach((x, i) => {
          if (an.op[i] || (x.ord && !x.money) || an.inParen[i]) return;
          // W1 round 3: a value stated as a result in prose ("The mean is 16", "averaged 90 mph") is compared even
          // when it is printed in the problem; a printed number in any other place ("a margin of .03", "95%
          // interval") is a restated given
          const worded = an.marker[i] || RESULT_WORD.test(an.gap[i]);
          const printedV = !!gt && printedNums.some((g) => g === x.v);
          const restated = printedV && (!worded || printedWord.has(`${x.v}|${stem(t.slice(x.end))}`));
          if (res.has(i)) {
            if (!(restated && x.at !== lastAt)) R.push(x);
            return;
          }
          // working: a middle value rounded right after ("= 1,164.2, so 1,165"), or used again in a later sum
          const j = i + 1;
          if (j < an.ns.length && !an.op[j] && !an.inParen[j] && roundingOf(x, an.ns[j]) && (an.gap[j].match(/[A-Za-z]+/g)?.length ?? 0) <= 3) return;
          if (an.ns.some((m, k) => k > i && an.op[k] && near(m, x))) return;
          if (worded && !restated) R.push(x);
          else if (!printedV) U.push(x);
        });
      }
      const w = worstAny(R);
      if (!freeShown) freeShown = w.shown;
      if (R.length && w.worst === "mismatch") looseBad = true;
      if (!R.length || w.worst === "mismatch") return false;
      if (worstAny(U).worst === "mismatch") return null;
      const finalSaid = R.some((x) => RANK[compare(x, computed[n - 1], rounding.all, units[n - 1], 0)] >= RANK.coarse);
      const strict = computed.every((c, i) => A.nums.some((x) => RANK[compare(x, c, rounding.all, units[i], 0)] >= RANK.coarse));
      if (gt ? !finalSaid : !strict) return gt ? null : false;
      // an answer that states as many results as were computed answers every part: each computed value must be
      // one of them ("$4,500 ... $4,500" for parts a and b, with part a's $2,400 missing, is not checked)
      if (R.length >= n && !computed.every((c, i) => R.some((x) => RANK[compare(x, c, rounding.all, units[i], 0)] >= RANK.coarse))) return null;
      // S5: one lone value equal to the last computed one could be any part's answer. With a lesson, it is the
      // whole problem's final only when the lesson (or the answer) works through every computed value; otherwise
      // nothing says which part it is for, so it is not checked.
      if (n >= 2 && R.length === 1 && L) {
        const said = [...A.nums, ...L.nums];
        if (!computed.every((c, i) => said.some((x) => RANK[compare(x, c, rounding.all, units[i], 0)] >= RANK.coarse))) return null;
      }
      return w.worst === "match" ? true : null;
    };
    const whole = analyze(t, A.nums, 0, t.length);
    // items of a list: "$2,400, $4,500, $3,200" (thousands commas are gone by now)
    const items: [number, number][] = [];
    let a = 0;
    for (let i = 0; i <= t.length; i++)
      if (i === t.length || /[,;\n]/.test(t[i])) {
        if (A.nums.some((x) => x.at >= a && x.at < i)) items.push([a, i]);
        a = i + 1;
      }
    const order = printed && idxOrd && printed.ords.length === items.length ? printed.ords : idxOrd && mapped.length === items.length ? mapped : null;
    const lessonOne = L?.labeled && lessonBy.size === 1 ? [...lessonBy.keys()][0] : null;
    const told = cleanOrds([o.answerPart], 1)?.[0] ?? null;
    const R1 = () => resultsOf(whole, true, printedNums).map((i) => whole.ns[i]);
    // a list with one item per computed part, in the printed order (each a printed part with one computed value; a
    // written part has no number, so no item): it answers every part, even when the lesson's steps cover only one
    // ("explain it again" on part a, then "2.04 s; 20.4 m; 4.08 s"), so each item is checked as its own part's
    const lined = !!printed && !!idxOrd && n >= 2 && items.length === n && idxOrd.every((x, i) => printed.ords.includes(x) && (i === 0 || x > idxOrd![i - 1]));
    const checkList = (ords: number[]) =>
      items.forEach(([s, e], k) => {
        const an = analyze(t, A.nums, s, e);
        put(ords[k], evalPart(ords[k], resultsOf(an, true, printedNums).map((i) => an.ns[i]), an.ns, true));
      });
    // with a lesson on exactly one part, a list may speak for the OTHER parts only when every item is a bare value: an
    // optional approximate prefix ("about", "≈", "~"...), an optional sign and "$", a number, then nothing, "%" or a
    // REAL unit word ("2.04 s; 20.4 m; 4.08 s", "$407, $800", "about $2,400; about $4,500"). A word that describes the
    // value ("$800 commission", "2.04 up", "$791 net") is not a unit, and with the lesson on one part a "%" item is
    // not bare ("8%; $800" is that part's rate and amount). A comma or semicolon inside a one-part answer ("$800,
    // which is 8% of $10,000", "rise 2.04 s; fall 2.04 s; total 4.08 s") is not a list: the lesson's own part decides.
    // The prefix is only read here: the value compared is the number ("≈ 4.08" is 4.08).
    const pctBare = lessonOne === null;
    // a markdown bullet ("- ") is not part of the item: "- -$6,550" is the bare -$6,550 (as scan() reads it)
    const bulleted = (t.match(/(?:^|\n)[ \t]*-[ \t]/g)?.length ?? 0) >= 2;
    const allBare = items.every(([s, e]) => {
      const m = BARE.exec(bulleted ? t.slice(s, e).replace(/^\s*-[ \t]/, "") : t.slice(s, e));
      if (!m) return false;
      const u = m[1];
      return !u || (u === "%" ? pctBare : isUnit(u.replace(/\.$/, "")));
    });
    // #180 follow-ups round 4: with the lesson on one part, bare values are still not a list when an item restates a
    // printed number ("$10,000; $800": the sale, then part e's commission) or two items share a value while their
    // parts' computed values differ ("2.04 s; 2.04 s; 4.08 s": up, down, total). Then the lesson's part decides.
    const itemVals = items.map(([s, e]) => A.nums.filter((x) => x.at >= s && x.at < e).map((x) => x.v));
    const same = (x: number, y: number) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
    const restates = itemVals.some((vs) => vs.some((v) => printedNums.some((g) => same(g, v))));
    const repeats = lined && itemVals.some((vs, k) => itemVals.some((ws, j) => j > k && !same(computed[k], computed[j]) && vs.some((v) => ws.some((w) => same(v, w)))));
    // #180 follow-ups round 5: with answer_part set, the same gate: a full bare list (nothing restated, nothing
    // repeated) is still judged item by item, so a wrong item on another part is caught on its own part
    // #180 follow-ups round 6: and with the lesson on one part or answer_part set, the list reading may judge the
    // other parts only when every item but at most one equals its own part's computed value (the same compare the
    // list uses). Working that holds n bare values ("2.04 s; 10 m/s; 20.4 m", "$3,200\n- $2,400\n...\n-$6,550") has
    // two or more items that are not their own part's value: it is not a list, and the named part decides. One slip
    // is still a list, caught on its own part.
    // #180 follow-ups round 7: a wrong item on a part other than the named one whose value is among the lesson's own
    // numbers (its steps' working: "$2.40; $32.40", "36,000 Mb; 600 s", "19.6; 20.4 m") is working, not a list item:
    // it is not a list, and the named part decides. A wrong item whose value is not in the lesson is a slip, caught on
    // its own part ("$33; $32.40").
    const oneKey = lessonOne ?? told;
    const inLesson = (k: number) => !!L && (itemVals[k] ?? []).some((v) => L.nums.some((x) => same(x.v, v)));
    const wrongs = () =>
      items
        .map(([s, e], k) => {
          const an = analyze(t, A.nums, s, e);
          return evalPart(idxOrd![k], resultsOf(an, true, printedNums).map((i) => an.ns[i]), an.ns, true).ok === false ? k : -1;
        })
        .filter((k) => k >= 0);
    const slipsOnly = () => {
      const w = wrongs();
      return w.length <= 1 && !w.some((k) => idxOrd![k] !== oneKey && inLesson(k));
    };
    const listOk = (lessonOne === null && told === null) || (allBare && !restates && !repeats && lined && slipsOnly());
    if (lined && listOk) {
      // #180 follow-ups round 7: under the one-part gate, a "rounded" verdict on a part nobody named is skipped (that
      // part is not what the answer is for); every other unchecked reason stays, and the named part's own stays
      if (oneKey === null) checkList(idxOrd!);
      else
        items.forEach(([s, e], k) => {
          const an = analyze(t, A.nums, s, e);
          const ev = evalPart(idxOrd![k], resultsOf(an, true, printedNums).map((i) => an.ns[i]), an.ns, true);
          if (idxOrd![k] !== oneKey && ev.ok === null && ev.why === "rounded") {
            // #179 round 8: skipped only when every stated result is a true decimal rounding of that part's computed
            // value (0.56 for 0.5603); a round number or whole number near it ("-6,500" for -6,550, "4" for 4.08) is a doubt
            const rs = resultsOf(an, true, printedNums).map((i) => an.ns[i]);
            const isRound = (r: Num) => (map.get(idxOrd![k]) ?? []).some((i) => trueRounding(r, computed[i], units[i]));
            if (rs.length && rs.every(isRound)) return;
          }
          put(idxOrd![k], ev);
        });
    } else if (n === 1 && !idxOrd) {
      // one computed value and no part structure: the answer states it
      map.set(0, [0]);
      const e = evalPart(0, R1(), whole.ns, true);
      free = e.ok;
      freeShown = e.shown;
      map.delete(0);
    } else if (idxOrd && (lessonOne ?? told) !== null && map.has((lessonOne ?? told)!)) {
      // the one part this answer is for: the lesson's only part ("Part B:" then its steps), or the calculator's word
      const key = (lessonOne ?? told)!;
      put(key, evalPart(key, R1(), whole.ns, true));
    } else if (order && items.length >= 2) {
      // a list: checked in the printed order (a swap or a wrong item is caught, a printed number gets no pass)
      checkList(order);
    } else if (idxOrd && mapped.length) {
      // a final answer: it is the last part's, or it must at least be one of the computed values
      const R = R1();
      const last = (printed?.ords ?? mapped).filter((x) => map.has(x)).pop() ?? mapped[mapped.length - 1];
      const e = evalPart(last, R, whole.ns, true);
      if (e.ok === true) put(last, e);
      else {
        const w = worstAny(R);
        freeShown = w.shown;
        free = R.length && w.worst === "mismatch" ? false : null;
        // it equals no part's value: wrong, and the part it answers is the last one (named, with its value)
        if (free === false && e.ok === false) put(last, e);
      }
    } else if (printed && items.length === n && n >= 2) {
      // a list with one item per computed number and no labels to place them: checked in the calculator's order
      let worst = "match" as Status;
      items.forEach(([s, e], k) => {
        const an = analyze(t, A.nums, s, e);
        for (const i of resultsOf(an, true, printedNums)) {
          const st = compare(an.ns[i], computed[k], rounding.all, units[k], 0);
          if (RANK[st] < RANK[worst] || !freeShown) {
            if (RANK[st] < RANK[worst]) worst = st;
            freeShown = an.ns[i];
          }
        }
      });
      free = worst === "mismatch" ? false : worst === "match" ? true : null;
    } else if (printed || lessonOne !== null || told !== null) {
      // a problem with parts, but nothing says which computed number is whose: a stated result that equals none of
      // them is wrong; one that equals some computed number is still not checked (it could be another part's)
      const R = R1();
      const w = worstAny(R);
      freeShown = w.shown;
      const lo = R.length && w.worst === "mismatch" ? false : looseOk(items);
      free = R.length && w.worst === "mismatch" ? false : lo === false && looseBad ? false : lessonOne === null && told === null && w.worst === "match" && gt && lo ? true : null;
    } else {
      free = looseOk(items);
      if (free === false && !freeShown) freeShown = R1().pop() ?? null;
    }
    // an unlabeled lesson is the told part's working
    if (L && !L.labeled && told !== null && map.has(told)) {
      const s = lessonResults(L, L.segs);
      if (s.R.length) put(told, evalPart(told, s.R, s.all, false));
    }
  }

  const parts: PartCheck[] = [];
  for (const ord of [...results.keys()].sort((x, y) => x - y)) {
    const es = results.get(ord)!;
    const bad = es.find((e) => e.ok === false);
    const open = es.find((e) => e.ok === null);
    const e = bad ?? open ?? es[es.length - 1];
    const idx = map.get(ord);
    const unit = idx && units[idx[0]] ? units[idx[0]] : e.shown?.money ? "$" : e.shown?.pct ? "%" : undefined;
    parts.push({ label: labelOf(ord, kind), stated: e.shown ? e.shown.v : null, computed: idx ? computed[idx[0]] : null, ok: bad ? false : open ? null : true, ...(unit ? { unit } : {}), ...(e.shown ? { dec: e.shown.dec } : {}), ...(!bad && open?.why ? { why: open.why } : {}) });
  }
  const readable = A.nums.length > 0;
  const mismatch = parts.some((p) => p.ok === false) || free === false;
  const unchecked = parts.filter((p) => p.ok === null).map((p) => p.label);
  const ok = n > 0 && readable && !mismatch && !unchecked.length && free !== null && (parts.some((p) => p.ok === true) || free === true);
  return { ok, mismatch: n > 0 && mismatch, readable, parts, unchecked, rounded: parts.some((p) => p.why === "rounded"), ...(idxOrd ? { labels: idxOrd.map((x) => labelOf(x, kind)) } : {}) };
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
      units: { type: "array", items: { type: "string" }, description: "The unit of each number the code returns, in the same order: \"$\", \"%\" (the number IS a percent: 95 means 95%), \"units\", \"months\", or \"\" for a plain number. A share like 0.95 is \"\"." },
      answer_part: { type: "string", description: "When the proposed answer is for one part only, that part's label (a, b, c...). Otherwise empty." },
      checkable: { type: "boolean", description: "False if the answer isn't a number that code can compute (a proof, an explanation, a graph)." },
    },
    required: ["code", "parts", "checkable"],
  },
};

/** What the calculator check concluded. "unchecked" = it couldn't run (the AI call failed or timed out, the code
 *  failed in the sandbox, no number came out, or the answer's number can't be read), or a part is rounded more
 *  than a check can confirm: Milo then SAYS the answer isn't double-checked (RC4: never a silent pass).
 *  "not_math" = there is no number to check.
 *  parts: each part the lesson or the answer states, with the calculator's value for it (W1: the wrong part is
 *  named). labels: the part of each computed number. units: the calculator's unit for each computed number. */
export type MathVerdict = { status: "match" | "mismatch" | "unchecked" | "not_math"; computed?: number[]; why?: string; given?: string; parts?: PartCheck[]; labels?: string[]; units?: string[]; answerPart?: string };

/** Does an answer agree with what the code computed? (pure)
 *  W1 round 2, structure first. A part is known from its label at the start of a line or sentence (or right after
 *  the part before it), from the lesson's step `part` field, and from the problem's printed parts (a-e or 1-5) for
 *  order; a label mid-sentence ("Add (c) and subtract (a)") opens nothing. Each part is compared ONLY with that
 *  part's computed values: every result it states (after "=", "≈", "→", ":" or its final number) must be one of
 *  them, and each of them must be stated. Middle numbers before "=" are never compared. To the precision written
 *  (half a unit of the last digit, never a percentage); a number printed in the problem gets no excuse (W1: "d)
 *  $4,750", the printed full week, passed for $2,850). Coarse rounding ("$12 million" for $11,718,000) is neither a
 *  match nor a mismatch: it is said as not checked.
 *  An unlabeled answer is a list in the printed order, the one part the lesson or the calculator says it is for,
 *  the final (last) part's answer, or (no part structure) every result it states was computed and the final one
 *  is stated (with the problem's text, a restated given like the "95%" of a 95% interval is not a result).
 *  Dec 7, Jake's Mac: a right answer (0.0814, 0.489 to 0.652) got "doesn't match" because the code also returned
 *  0.5704 and a middle step: extra calculator numbers can't make a right unlabeled answer wrong.
 *  A false alarm is a spoken "check this one"; a false pass is a wrong answer handed over as checked. */
export const agrees = (computed: number[], answer: string, given = "") => judge(computed, answer, { given }).ok;

type Step = { part?: string; say: string; write: string };

/** Work every part out in code and compare it to the lesson's part results and its answer. Never throws.
 *  `problem` is the lesson text (its steps carry each part's result); `given` is the problem as printed.
 *  opts.steps: the lesson's steps with their own `part` field, so a step labeled only by its field is checked. */
export async function checkMath(problem: string, answer: string, jpeg?: string, run: (code: string) => Promise<MathRun> = runMath, given = "", opts: { steps?: Step[] } = {}): Promise<MathVerdict> {
  if (!isQuantitative(problem, answer)) return { status: "not_math" };
  const r = await within(
    callTool<{ code: string; checkable: boolean; parts?: unknown; units?: unknown; answer_part?: unknown }>(
      {
        max_tokens: 900,
        system: `${persona()}\nYou check homework math by writing code. Read the problem and write a short JavaScript function body that computes the result of EVERY part of the problem from the problem's own numbers, in part order (a, b, c...), and returns them as an array. Work it out from scratch; don't copy the proposed answer or the lesson. Return only each part's result (a part with two results, like an interval, gives both): no middle steps. Follow the problem's own rounding (for example "round up"). In parts, give the label of each number you return; in units, its unit; in answer_part, the part the proposed answer is for when it covers only one part.`,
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
  const keep = raw.map((n) => isFinite(n));
  const computed = raw.filter((_, i) => keep[i]);
  if (!computed.length) return { status: "unchecked", why: "no number" };
  const pick = (x: unknown) => (Array.isArray(x) && x.length === raw.length ? x.filter((_, i) => keep[i]) : undefined);
  const labelsIn = pick(r.data.parts);
  const units = pick(r.data.units)?.map((u) => (typeof u === "string" ? u.slice(0, 12) : ""));
  const answerPart = typeof r.data.answer_part === "string" && r.data.answer_part.trim() ? r.data.answer_part.trim().slice(0, 8) : undefined;
  const steps = Array.isArray(opts?.steps) ? opts.steps : undefined;
  const j = judge(computed, answer, { given, lesson: problem, labels: labelsIn, units, answerPart, steps });
  const status: MathVerdict["status"] = j.mismatch ? "mismatch" : j.ok ? "match" : "unchecked";
  const why = status !== "unchecked" ? undefined : !j.readable ? "answer has no number I can read" : j.rounded ? "rounded more than I can check" : j.unchecked.length ? `no calculator value for part ${j.unchecked.join(", ")}` : "nothing to compare";
  bb("mathcheck", "result", { status, parts: j.parts.map((p) => `${p.label}:${p.ok === null ? "?" : p.ok ? "ok" : "x"}`).join(" "), computed: computed.slice(0, 6), said: numbersIn(answer).slice(0, 6), labels: !!labelsIn });
  return { status, computed, given, parts: j.parts, ...(j.labels ? { labels: j.labels } : {}), ...(units ? { units } : {}), ...(answerPart ? { answerPart } : {}), ...(why ? { why } : {}) };
}

/** The calculator's values for the general "doesn't match" line, written like the problem, each with its part when
 *  the parts are known (the last three). */
const showAll = (v: MathVerdict) => {
  const xs = v.computed ?? [];
  const from = Math.max(0, xs.length - 3);
  return xs
    .slice(from)
    .map((x, k) => {
      const i = from + k;
      const label = v.labels?.[i];
      return `${writeValue(x, v.units?.[i])}${label ? ` for part ${label}` : ""}`;
    })
    .join(", ");
};
const showOne = (x: number) => String(Math.round(x * 10000) / 10000);
const partList = (ls: string[]) => (ls.length === 1 ? `part ${ls[0]}` : `parts ${ls.slice(0, -1).join(", ")} and ${ls[ls.length - 1]}`);
/** The places a value really has, up to `cap` (4.08 -> 2, 12 -> 0, 20/9.8 -> cap). */
const ownPlaces = (x: number, cap: number) => {
  for (let d = 0; d < cap; d++) if (Math.abs(x - Math.round(x * 10 ** d) / 10 ** d) < 1e-9 * Math.max(1, Math.abs(x))) return d;
  return cap;
};
/** A unit that counts whole things: a count the student wrote whole stays whole ("421,218 units"). */
const COUNT_UNIT = /^(units?|items?|pieces?|people|persons?|students?|customers?|employees?|workers?|shares?)$/i;
/** A list item that is a bare value (judge): an optional approximate prefix, sign and "$", a number, then nothing, "%"
 *  or one word (or "word/word"), which must be a real unit (isUnit). */
const BARE = /^\s*(?:(?:about|approximately|roughly|around|nearly)\s+|approx\.?\s*|[~≈]\s*)?[-+\u0001]?\s*\$?\s*[-+\u0001]?\s*\d[\d.,]*(?:e[+-]?\d+)?\s*(%|[A-Za-z]+(?:\/[A-Za-z]+)?\.?)?\s*$/i;
/** The unit words mathcheck knows (the calculator's units, COUNT_UNIT, the scale words, DOLLARS_AFTER) and the time,
 *  length and data units. Never a word that describes the value ("total", "up", "net", "commission", "increase"). */
const CALC_UNIT = /^(?:units?|months?|minutes?|ratios?)$/i;
const MEASURE_UNIT = /^(?:s|secs?|seconds?|ms|min|mins|h|hrs?|hours?|days?|weeks?|wks?|months?|mos?|years?|yrs?|m|meters?|metres?|cm|mm|km|ft|feet|foot|inch(?:es)?|mi|miles?|yds?|yards?|mph|kph|cups?|cans?|bits?|bytes?|kb|mb|gb|tb|kbps|mbps|gbps)$/i;
const isUnit = (u: string) =>
  u.split("/").every((w) => CALC_UNIT.test(w) || COUNT_UNIT.test(w) || w.toLowerCase() in SCALES || w.toLowerCase() in SHORT_SCALE || DOLLARS_AFTER.test(w) || MEASURE_UNIT.test(w));
/** A computed value written like the problem writes it: money to the cent ("$1.71", "$324.70", "$2,400"), a
 *  percent with its sign, other numbers with commas and their own places, up to 4 (4.08, never 4.1 because the
 *  student wrote 4.5), or the places the student wrote when there are more (never a raw float). A count the student
 *  wrote whole stays whole. */
export function writeValue(x: number, unit?: string, dec?: number): string {
  const u = (unit ?? "").trim();
  if (u === "$") {
    const c = cents(x);
    return `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: c ? 2 : 0, maximumFractionDigits: c ? 2 : 0 })}`;
  }
  // never a nonzero value written as "0": enough places to show its first digit, and one more
  const shown = (want: number) => (x === 0 ? want : Math.max(want, Math.min(20, Math.ceil(-Math.log10(Math.abs(x))) + 1)));
  if (u === "%") return `${x.toLocaleString("en-US", { useGrouping: false, minimumFractionDigits: 0, maximumFractionDigits: Math.abs(x) >= 1 ? 2 : shown(2) })}%`;
  if (Math.abs(x - Math.round(x)) < 1e-9 * Math.max(1, Math.abs(x))) return Math.round(x).toLocaleString("en-US");
  // its own places (up to 4), or the student's when more (up to 6); a count the student wrote whole stays whole
  const said = dec !== undefined && dec >= 0 ? Math.min(6, Math.floor(dec)) : 0;
  const want = said === 0 && dec !== undefined && COUNT_UNIT.test(u) ? 0 : Math.max(ownPlaces(x, 4), said);
  return x.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: Math.abs(x) >= 1 ? want : shown(want) });
}
const partValue = (p: PartCheck) => writeValue(p.computed!, p.unit, p.dec);

/** Which parts are still wrong (or not checked) once Milo's final answer, and the lesson as it now stands, are
 *  taken into account. With `lesson` (the lesson's text after a redo) the whole check is done again on it; with
 *  `steps` (the redo's steps, each with its own `part` field) it is done on those, like checkMath's opts.steps. */
function stillWrong(v: MathVerdict, finalAnswer: string, lesson?: string, steps?: Step[]): { bad: boolean; wrong: PartCheck[]; unchecked: string[] } {
  const computed = v.computed ?? [];
  const re = judge(computed, finalAnswer, { given: v.given, lesson, labels: v.labels, units: v.units, answerPart: v.answerPart, steps: Array.isArray(steps) && steps.length ? steps : undefined });
  if (lesson !== undefined || (Array.isArray(steps) && steps.length)) return { bad: !re.ok, wrong: re.parts.filter((p) => p.ok === false), unchecked: re.unchecked };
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
 *  `lesson` (optional): the lesson's text as it now stands (after a redo), so a redo that fixed a part clears it.
 *  `steps` (optional): the lesson's steps as they now stand, with their own `part` field, so a step labeled only by
 *  its field is re-checked too (a redo that repeats a wrong part d is still named). */
export function mathNote(v: MathVerdict, finalAnswer: string, lesson?: string, steps?: Step[]): { say: string; write: string } | null {
  if (v.status === "match" || v.status === "not_math") return null;
  if (v.status === "mismatch" && v.computed?.length) {
    const s = stillWrong(v, finalAnswer, lesson, steps);
    if (!s.bad) return null; // the redo fixed it
    if (s.wrong.length) {
      const ls = s.wrong.map((p) => p.label);
      const got = s.wrong.filter((p) => p.computed !== null).map((p) => `${partValue(p)} for part ${p.label}`);
      return {
        say: got.length ? `Heads up: my calculator check got ${got.join(" and ")}, which doesn't match. Check ${partList(ls)} before you use it.` : `Heads up: my calculator check doesn't match ${partList(ls)}. Check ${ls.length === 1 ? "it" : "them"} before you use it.`,
        write: got.length ? `Calculator check got ${got.join(", ")}. Check ${partList(ls)}.` : `Calculator check doesn't match ${partList(ls)}. Check it.`,
      };
    }
    const got = showAll(v);
    return { say: `Heads up: my calculator check got ${got}, which doesn't match this answer. Check this one before you use it.`, write: `Calculator check got ${got}. Check this answer.` };
  }
  const open = (v.parts ?? []).filter((p) => p.ok === null);
  const ls = open.map((p) => p.label);
  if (ls.length) {
    const rounded = open.every((p) => p.why === "rounded");
    const L = `${partList(ls)[0].toUpperCase()}${partList(ls).slice(1)}`;
    if (rounded) return { say: `${L} ${ls.length === 1 ? "is" : "are"} rounded more than my calculator can confirm, so check ${ls.length === 1 ? "it" : "them"} before you use it.`, write: `${L} rounded, not double-checked. Check it.` };
    return { say: `I couldn't double-check ${partList(ls)} with my calculator, so check ${ls.length === 1 ? "it" : "them"} before you use it.`, write: `${L} not double-checked. Check it.` };
  }
  return { say: "I couldn't double-check this answer with my calculator, so check it before you use it.", write: "Not double-checked. Check this answer." };
}

/** The "Quick fix" step Milo adds when a redo fixed a slip the calculator caught: the part named, its checked value
 *  written like the problem ("$1.71", never 1.7103), and the corrected answer. (pure) */
export function fixNote(v: MathVerdict, correctedAnswer: string): { say: string; write: string } {
  const slips = (v.parts ?? []).filter((p) => p.ok === false);
  const named = slips.map((p) => `part ${p.label}`).join(" and ");
  return {
    say: named ? `Quick fix: my calculator check caught a slip in ${named}. The corrected work is in your notebook.` : "Quick fix: my calculator check caught a slip, so the final answer changed. The corrected one is in your notebook.",
    write: [...slips.filter((p) => p.computed !== null).map((p) => `Part ${p.label} corrected: ${partValue(p)}`), `Corrected answer: ${correctedAnswer}`].join(" "),
  };
}
