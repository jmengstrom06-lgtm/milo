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

/** Numbers in a text answer: "x = 3.5", "about 12,400", "1/4" -> [3.5, 12400, 0.25]. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  const t = String(text ?? "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/(^|[^\d])\.(\d)/g, "$10.$2") // ".03" is 0.03, never 3 (in the problem AND in the answer: review, Dec 8)
    .replace(/\\d?frac\s*\{\s*(-?\d+(?:\.\d+)?)\s*\}\s*\{\s*(\d+(?:\.\d+)?)\s*\}/g, "$1/$2") // \frac{4}{3}
    .replace(/(-?\d+(?:\.\d+)?)\s+over\s+(\d+(?:\.\d+)?)/gi, "$1/$2"); // "4 over 3"
  // "4/3" is ONE answer (1.333), not the numbers 4 and 3
  const fracs = [...t.matchAll(/(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g)];
  const loose = t.replace(/(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g, " ");
  for (const m of fracs) if (+m[2]) out.push(+m[1] / +m[2]);
  for (const m of loose.matchAll(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)) out.push(+m[0]);
  return out.filter((n) => isFinite(n));
}
const printedIn = (given: string) => numbersIn(String(given ?? ""));
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-6, 0.005 * Math.max(Math.abs(a), Math.abs(b))); // within 0.5%

/** Does this look like a problem with a number for an answer? */
export const isQuantitative = (problem: string, answer: string) => /\d/.test(answer) && /[\d=+\-*/^√%]|solve|calculate|compute|find|how many|how much|probability|mean|average|derivative|integral|velocity|mass|molar|ph\b/i.test(problem + " " + answer);

const COMPUTE = {
  name: "compute",
  description: "A tiny JavaScript program that computes the answer.",
  input_schema: {
    type: "object",
    properties: {
      code: { type: "string", description: "Plain JavaScript function body that RETURNS the final answer as a number (or an array of numbers for several answers). Only Math and arithmetic, no input, no console. E.g. 'const p = 0.3; return 1 - Math.pow(1 - p, 4);'" },
      checkable: { type: "boolean", description: "False if the answer isn't a number that code can compute (a proof, an explanation, a graph)." },
    },
    required: ["code", "checkable"],
  },
};

/** What the calculator check concluded. "unchecked" = it couldn't run (the AI call failed or timed out, the code
 *  failed in the sandbox, no number came out): Milo then SAYS the answer isn't double-checked (RC4: never a silent
 *  pass). "not_math" = there is no number to check. */
export type MathVerdict = { status: "match" | "mismatch" | "unchecked" | "not_math"; computed?: number[]; why?: string; given?: string };

/** Does an answer agree with what the code computed? (pure)
 *  Either every computed number is in the answer, or every RESULT the answer states was computed. A result is a
 *  number in the answer that is not printed in the problem itself (`given`: the problem's own text).
 *  Dec 7, Jake's Mac: the answer for part b was right (0.0814, 0.489 to 0.652), the code also returned part a's
 *  0.5704 and the standard error 0.0415 (a middle step nobody states), and he said "Heads up: my calculator check
 *  got... which doesn't match". Extra numbers from the calculator can't make a right answer wrong; a stated
 *  result the calculator did not get still does. With no problem text, only the strict rule counts.
 *  Dec 8 (independent review, BLOCKER): that rule let a WRONG answer pass. A wrong result was not counted as a
 *  result when it equalled a printed number, or one times or divided by 100 ("SE = 0.12" next to a printed 12;
 *  "0.489 to 0.95" next to "95%"; "the answer is 8" for the mean of 4, 8, 15 times 3). Two things close it:
 *   - "printed in the problem" means that very number, never x100 or /100;
 *   - the calculator's FINAL result (its last number: it is asked for them in order) must be in the answer.
 *  A false alarm is a spoken "check this one"; a false pass is a wrong answer handed over as checked. */
export const agrees = (computed: number[], answer: string, given = "") => {
  const said = numbersIn(answer);
  if (!computed.length) return false;
  if (computed.every((c) => said.some((s) => close(s, c)))) return true;
  const printed = given.trim() ? printedIn(given) : [];
  if (!printed.length) return false;
  const final = computed[computed.length - 1];
  if (!said.some((s) => close(s, final))) return false;
  const results = said.filter((s) => !printed.some((g) => close(g, s)));
  return results.length > 0 && results.every((s) => computed.some((c) => close(s, c)));
};

/** Work the problem out in code and compare it to Milo's answer. Never throws. */
/** The slice of a multi-part answer that belongs to one part: "(a) 0.5704 (b) 0.0814, 0.489 to 0.652" + "b" gives
 *  the text after "(b)" up to the next label. null = no part labels were recognised; "" = labels, but not this
 *  one. Labels: "a.", "a)", "(a)", "a:", "a =", "**a.**", "Part A:", "Part (a):", "part a is". (pure) */
export function partSlice(answer: string, part: string): string | null {
  const text = String(answer ?? "");
  const re = /(?:^|[\s;,.(*])(?:part\s+\(?\*{0,2}([a-h])\*{0,2}\)?\s*(?:[:.)=-]|is\b)?|\(?\*{0,2}([a-h])\*{0,2}(?:\)|[:.]|\s*=))\*{0,2}(?=\s|\d|-|\$|$)/gi;
  const marks = [...text.matchAll(re)].map((m) => ({ label: (m[1] ?? m[2]).toLowerCase(), at: m.index! + m[0].length, start: m.index! }));
  if (marks.length < 2) return null;
  const want = String(part ?? "").trim().toLowerCase().slice(0, 1);
  const i = marks.findIndex((m) => m.label === want);
  if (i < 0) return "";
  return text.slice(marks[i].at, i + 1 < marks.length ? marks[i + 1].start : undefined);
}

/** The same number, for the shortcut: whole numbers exactly (1045 is not 1046: a sample size rounded down is a
 *  classic slip), decimals to one part in a thousand. */
const same = (a: number, b: number) => (Number.isInteger(a) && Number.isInteger(b) ? a === b : Math.abs(a - b) <= Math.max(1e-9, 0.001 * Math.max(Math.abs(a), Math.abs(b))));

/** May one part's answer stand on the calculator check its lesson already passed? Only when it RESTATES what was
 *  checked: the results it gives (numbers not printed in the problem) are the lesson's results for that part,
 *  the same ones, in the same order, and every one of them is a number the calculator itself produced. (pure)
 *  Two independent reviews (Dec 8) broke looser versions of this: a wrong number hiding behind a printed one
 *  x100; ".03" read as 3; a printed number given as the result; another part's number; the interval's bound given
 *  as the margin; the right numbers in the wrong places; part labels this did not recognise. So:
 *    - the lesson's answer must be labelled by part in a way `partSlice` reads, and have this part; an answer
 *      with no labels counts only when the calculator produced ONE number and the part states exactly that;
 *    - "printed" means that very number; whole numbers match exactly.
 *  Anything short of that runs the calculator again. A false "no" costs a few seconds; a false "yes" is a wrong
 *  answer handed over as checked. */
export function coveredBy(answer: string, checked: { answer: string; computed: number[] }, given: string, part = ""): boolean {
  const printed = printedIn(given);
  const computed = (checked?.computed ?? []).filter((n) => Number.isFinite(n));
  if (!computed.length) return false;
  const results = (text: string) => numbersIn(text).filter((s) => !printed.some((g) => same(g, s)));
  const mine = results(answer);
  if (!mine.length) return false;
  // the LAST number stated is the result, not a printed number ("p-bar 0.5704, so n = 142")
  const all = numbersIn(answer);
  if (!same(all[all.length - 1], mine[mine.length - 1])) return false;
  const slice = partSlice(checked?.answer ?? "", part);
  if (slice === "") return false;
  if (slice === null) return computed.length === 1 && mine.length === 1 && same(mine[0], computed[0]);
  const theirs = results(slice);
  if (theirs.length !== mine.length) return false;
  return theirs.every((t, i) => same(t, mine[i]) && computed.some((c) => same(c, t)));
}

export async function checkMath(problem: string, answer: string, jpeg?: string, run: (code: string) => Promise<MathRun> = runMath, given = ""): Promise<MathVerdict> {
  if (!isQuantitative(problem, answer)) return { status: "not_math" };
  const r = await within(
    callTool<{ code: string; checkable: boolean }>(
      {
        max_tokens: 900,
        system: `${persona()}\nYou check homework math by writing code. Read the problem and write a short JavaScript function body that computes the final numeric answer from the problem's own numbers. Work it out from scratch; don't copy the proposed answer. Return ONLY the final results the proposed answer states (one number each, in its order): no middle steps, and no parts of the problem the proposed answer does not cover.`,
        tools: [COMPUTE],
        tool_choice: { type: "auto" },
        messages: [
          {
            role: "user",
            content: [
              ...(jpeg ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg } }] : []),
              { type: "text", text: `${jpeg ? "The problem is on the screen (the one this lesson is about). " : ""}Problem / lesson: ${problem.slice(0, 3000)}\n\nProposed answer: ${answer.slice(0, 600)}` },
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
  const computed = (Array.isArray(ran.value) ? ran.value : [ran.value]).map(Number).filter((n) => isFinite(n));
  if (!computed.length) return { status: "unchecked", why: "no number" };
  const agree = agrees(computed, answer, given);
  bb("mathcheck", "result", { agree, strict: agrees(computed, answer), computed: computed.slice(0, 4), said: numbersIn(answer).slice(0, 6) });
  return { status: agree ? "match" : "mismatch", computed, given };
}

const show = (xs: number[]) => xs.slice(0, 3).map((x) => String(Math.round(x * 10000) / 10000)).join(", ");
/** The step Milo adds to a lesson when its answer isn't confirmed: said out loud and written in the notebook, so an
 *  unchecked or disputed answer is never shown as plain fact. null = nothing to add. (pure) */
export function mathNote(v: MathVerdict, finalAnswer: string): { say: string; write: string } | null {
  if (v.status === "match" || v.status === "not_math") return null;
  if (v.status === "mismatch" && v.computed?.length) {
    if (agrees(v.computed, finalAnswer, v.given)) return null; // the redo fixed it
    return { say: `Heads up: my calculator check got ${show(v.computed)}, which doesn't match this answer. Check this one before you use it.`, write: `Calculator check got ${show(v.computed)}. Check this answer.` };
  }
  return { say: "I couldn't double-check this answer with my calculator, so check it before you use it.", write: "Not double-checked. Check this answer." };
}
