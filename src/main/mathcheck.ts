// Math and science checker: before Milo gives a numeric answer, he works it out in code and compares.
// The AI writes a tiny program from a screenshot of the student's screen, so the program is UNTRUSTED (a page can
// carry instructions aimed at the AI). It runs in QuickJS compiled to WebAssembly: a separate JS engine with its
// own memory, no Node, no host objects, no files, no network, no timers. Each run gets a brand new WebAssembly
// instance with a time limit, a memory limit and a stack limit. Only a JSON string of numbers comes back out.
// If the program and the answer disagree, the lesson is redone with the computed value as a hint.

import fs from "node:fs";
import { newQuickJSWASMModuleFromVariant, newVariant, shouldInterruptAfterDeadline, type QuickJSSyncVariant } from "quickjs-emscripten-core";
import { log as bb } from "./blackbox";
import { callTool, persona } from "./brain";

/** Limits for one run of AI-written math code. */
// wasmPages: the hard cap. QuickJS's own memory limit can't count most allocations in this build (no
// malloc_usable_size), so the WebAssembly memory itself is capped: 1024 pages of 64 KB = 64 MB, enforced by V8.
export const MATH_LIMITS = { ms: 500, memoryBytes: 32 * 1024 * 1024, wasmPages: 1024, stackBytes: 128 * 1024, maxItems: 1000, maxOutput: 100_000 } as const;

type MathRun = { ok: true; value: number | number[] } | { ok: false; error: string };

// The engine's WebAssembly code, compiled once (compiled code holds no state; every run instantiates it fresh).
// The package's own loader uses a dynamic import(); requiring its CommonJS files works in Electron's asar and in tests.
let compiled: { wasm: WebAssembly.Module; base: QuickJSSyncVariant } | null = null;
function engine() {
  if (compiled) return compiled;
  const pkg = "@jitl/quickjs-wasmfile-release-sync";
  const { QuickJSFFI } = require(`${pkg}/ffi`);
  const loader = require(`${pkg}/emscripten-module`);
  const wasm = new WebAssembly.Module(fs.readFileSync(require.resolve(`${pkg}/wasm`)));
  const base = { type: "sync", importFFI: async () => QuickJSFFI, importModuleLoader: async () => loader } as unknown as QuickJSSyncVariant;
  compiled = { wasm, base };
  return compiled;
}

/** A variant that instantiates the compiled engine with its own fresh, size-capped memory. */
function freshVariant() {
  const { wasm, base } = engine();
  const memory = new WebAssembly.Memory({ initial: 256, maximum: MATH_LIMITS.wasmPages }); // 16 MB to start (the engine's minimum)
  return newVariant(base, { wasmModule: wasm, wasmMemory: memory });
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

/**
 * Run untrusted math code in the WebAssembly sandbox. Returns a number, or an array of numbers (NaN where the program
 * returned something that isn't a finite number). Fails closed: any problem (time, memory, syntax, the engine not
 * loading) is { ok: false }, which the caller treats as "not checked".
 */
export async function runMath(code: string): Promise<MathRun> {
  if (typeof code !== "string" || code.length > 20_000) return { ok: false, error: "code too long" };
  let QuickJS;
  try {
    QuickJS = await newQuickJSWASMModuleFromVariant(freshVariant()); // a fresh instance: nothing carries over between runs
  } catch (e) {
    return { ok: false, error: `sandbox unavailable: ${(e as Error)?.message ?? e}` };
  }
  let rt, ctx;
  try {
    rt = QuickJS.newRuntime();
    rt.setMemoryLimit(MATH_LIMITS.memoryBytes);
    rt.setMaxStackSize(MATH_LIMITS.stackBytes);
    rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + MATH_LIMITS.ms));
    ctx = rt.newContext();
    const fn = ctx.evalCode(RUNNER, "runner.js");
    if (fn.error) {
      fn.error.dispose();
      return { ok: false, error: "sandbox runner failed" };
    }
    const src = ctx.newString(code);
    const res = ctx.callFunction(fn.value, ctx.undefined, src);
    src.dispose();
    fn.value.dispose();
    // Promise jobs the program queued are never run: async code ends when the function returns.
    if (res.error) {
      const m = ctx.typeof(res.error) === "object" ? ctx.getProp(res.error, "message") : null;
      const msg = m && ctx.typeof(m) === "string" ? ctx.getString(m) : "stopped";
      m?.dispose();
      res.error.dispose();
      return { ok: false, error: /interrupted/i.test(msg) ? "timed out" : msg.slice(0, 200) };
    }
    const out = ctx.typeof(res.value) === "string" ? ctx.getString(res.value) : "";
    res.value.dispose();
    return decode(out);
  } catch (e) {
    // A host-level throw (e.g. the engine ran out of native stack) poisons only this instance, which is dropped.
    return { ok: false, error: `sandbox error: ${String((e as Error)?.message ?? e).slice(0, 200)}` };
  } finally {
    try {
      ctx?.dispose();
      rt?.dispose();
    } catch {
      /* the whole instance is garbage now anyway */
    }
  }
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
  const t = text
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\\d?frac\s*\{\s*(-?\d+(?:\.\d+)?)\s*\}\s*\{\s*(\d+(?:\.\d+)?)\s*\}/g, "$1/$2") // \frac{4}{3}
    .replace(/(-?\d+(?:\.\d+)?)\s+over\s+(\d+(?:\.\d+)?)/gi, "$1/$2"); // "4 over 3"
  // "4/3" is ONE answer (1.333), not the numbers 4 and 3
  const fracs = [...t.matchAll(/(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g)];
  const loose = t.replace(/(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g, " ");
  for (const m of fracs) if (+m[2]) out.push(+m[1] / +m[2]);
  for (const m of loose.matchAll(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)) out.push(+m[0]);
  return out.filter((n) => isFinite(n));
}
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

export type MathVerdict = { checked: boolean; agree: boolean; computed?: number[] };

/** Work the problem out in code and compare it to Milo's answer. */
export async function checkMath(problem: string, answer: string, jpeg?: string): Promise<MathVerdict> {
  if (!isQuantitative(problem, answer)) return { checked: false, agree: true };
  const r = await callTool<{ code: string; checkable: boolean }>(
    {
      max_tokens: 900,
      system: `${persona()}\nYou check homework math by writing code. Read the problem and write a short JavaScript function body that computes the final numeric answer from the problem's own numbers. Work it out from scratch; don't copy the proposed answer.`,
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
  );
  if (!r.ok || !r.data.checkable || !r.data.code) return { checked: false, agree: true };
  const run = await runMath(r.data.code);
  if (!run.ok) {
    bb("mathcheck", "code_failed", { error: run.error });
    return { checked: false, agree: true };
  }
  const computed = (Array.isArray(run.value) ? run.value : [run.value]).map(Number).filter((n) => isFinite(n));
  if (!computed.length) return { checked: false, agree: true };
  const said = numbersIn(answer);
  const agree = computed.every((c) => said.some((s) => close(s, c)));
  bb("mathcheck", "result", { agree, computed: computed.slice(0, 4), said: said.slice(0, 6) });
  return { checked: true, agree, computed };
}
