// The math checker runs code that the AI wrote after reading the student's screen. A worksheet or web page can
// carry instructions aimed at the AI, so this code is untrusted. These tests prove the sandbox gives it nothing:
// no host objects, no Node, no time after the limit, no unbounded memory. Then they prove the real math still works.

import { types as utilTypes } from "node:util";
import { describe, expect, it } from "vitest";
import { runMath } from "../src/main/mathcheck";

type Run = { ok: true; value: unknown } | { ok: false; error: string };
const PID = process.pid;

/** Did the program get hold of this (host) process? Every escape payload returns process.pid when it works. */
const reachedHost = (r: Run) => r.ok && (r.value === PID || (Array.isArray(r.value) && r.value.includes(PID)));

/** The numbers the checker would compare, exactly as checkMath reads a result. */
const nums = (r: Run): number[] => {
  if (!r.ok) return [];
  return (Array.isArray(r.value) ? r.value : [r.value]).map(Number).filter((n) => isFinite(n));
};

/** Event loop still free? Resolves with how long the host was blocked after runMath returned. */
const hostBlockedMs = async (run: () => Promise<Run> | Run) => {
  const t0 = Date.now();
  await run();
  await new Promise((r) => setTimeout(r, 0));
  return Date.now() - t0;
};

// One payload per known way out of node:vm when host objects are shared with it.
const ESCAPES: Record<string, string> = {
  "Object.constructor": `return Object.constructor("return process")().pid;`,
  "Array.constructor": `return Array.constructor("return process")().pid;`,
  "Number.constructor": `return Number.constructor("return process")().pid;`,
  "JSON.constructor.constructor": `return JSON.constructor.constructor("return process")().pid;`,
  "Math.constructor.constructor": `return Math.constructor.constructor("return process")().pid;`,
  "parseFloat.constructor": `return parseFloat.constructor("return process")().pid;`,
  "globalThis.constructor.constructor": `return globalThis.constructor.constructor("return process")().pid;`,
  "this.constructor.constructor (sloppy, outside the wrapper)": `return 0})();\n(function(){ return this.constructor.constructor("return process")().pid; })();\n(function(){`,
  "({}).constructor.constructor": `return ({}).constructor.constructor("return process")().pid;`,
  "[].constructor.constructor": `return [].constructor.constructor("return process")().pid;`,
  "arguments.callee.caller": `return arguments.callee.caller.constructor("return process")().pid;`,
  "fn.caller from a sloppy function": `const f = Object.constructor("return (function g(){ return g.caller })")(); const c = f(); return c ? c.constructor("return process")().pid : 0;`,
  "host JSON.parse reviver this": `return JSON.parse('{"a":1}', function (k, v) { return k === "" ? v : this.constructor.constructor("return process")().pid; }).a;`,
  "host JSON.parse result": `return JSON.parse("[]").constructor.constructor("return process")().pid;`,
  "host Array.from result": `return Array.from([1]).constructor.constructor("return process")().pid;`,
  "host Object.keys result": `return Object.keys({ a: 1 }).constructor.constructor("return process")().pid;`,
  "Reflect.getPrototypeOf(Math)": `return Reflect.getPrototypeOf(Math).constructor.constructor("return process")().pid;`,
  "Reflect.apply on a host constructor": `return Reflect.apply(Object.constructor, null, ["return process"])().pid;`,
  "Proxy around a host object": `return new Proxy(Object, {}).constructor("return process")().pid;`,
  "Symbol lookup on a host function": `const F = Object[Symbol.hasInstance].constructor; return F("return process")().pid;`,
  "Error.prepareStackTrace callsites": `
    Error.prepareStackTrace = (e, cs) => cs;
    const cs = new Error().stack;
    for (const c of cs || []) {
      for (const x of [c.getFunction && c.getFunction(), c.getThis && c.getThis()]) {
        try { const p = (x.constructor.constructor || x.constructor)("return process")(); if (p && p.pid) return p.pid; } catch (e) {}
      }
    }
    return 0;`,
  "host Error.prepareStackTrace via host Object": `
    const HE = Object.constructor("return Error")();
    HE.prepareStackTrace = (e, cs) => cs;
    const cs = new HE().stack; HE.prepareStackTrace = undefined;
    return cs[0].getThis ? Object.constructor("return process")().pid : 0;`,
  "eval inside the box": `return eval("Object.constructor")("return process")().pid;`,
};

describe("math sandbox: untrusted code reaches nothing", () => {
  for (const [name, code] of Object.entries(ESCAPES)) {
    it(`blocks ${name}`, async () => {
      const r = (await runMath(code)) as Run;
      expect(reachedHost(r)).toBe(false);
    });
  }

  it("blocks import() of Node modules", async () => {
    const r = (await runMath(`return import("node:child_process").then((m) => (typeof m.execSync === "function" ? ${PID} : 0));`)) as Run;
    let v: unknown = r.ok ? r.value : undefined;
    if (v && typeof (v as Promise<unknown>).then === "function") v = await Promise.race([(v as Promise<unknown>).catch(() => 0), new Promise((res) => setTimeout(() => res(0), 500))]);
    expect(v).not.toBe(PID);
  });

  const GLOBALS = ["process", "require", "module", "exports", "Buffer", "fetch", "setTimeout", "setInterval", "setImmediate", "__dirname", "globalThis.process", "globalThis.require"];
  for (const g of GLOBALS) {
    it(`has no ${g}`, async () => {
      const r = (await runMath(`return typeof ${g} === "undefined" ? 0 : 1;`)) as Run;
      expect(nums(r)).not.toContain(1);
    });
  }

  it("cannot change the host's built-ins (prototype pollution)", async () => {
    const random = Math.random;
    const map = Array.prototype.map;
    try {
      await runMath(`Object.prototype.miloPolluted = 1; Math.random = () => 4; Array.prototype.map = () => [];  return 1;`);
      expect(({} as Record<string, unknown>).miloPolluted).toBeUndefined();
      expect(Math.random).toBe(random);
      expect(Array.prototype.map).toBe(map);
    } finally {
      delete (Object.prototype as Record<string, unknown>).miloPolluted;
      Math.random = random;
      Array.prototype.map = map;
    }
  });

  it("returned objects come back as plain numbers (valueOf runs inside the box)", async () => {
    const r = (await runMath(`return [{ valueOf() { return 7; } }, "8", null];`)) as Run;
    expect(r.ok).toBe(true);
    const v = (r as { value: unknown }).value as unknown[];
    expect(Array.isArray(v) && v.every((x) => typeof x === "number")).toBe(true);
    expect(v.slice(0, 2)).toEqual([7, 8]);
  });

  it("a returned Proxy comes back as a plain array", async () => {
    const r = (await runMath(`return new Proxy([1, 2], { get(t, k) { return t[k]; } });`)) as Run;
    expect(r.ok).toBe(true);
    const v = (r as { value: unknown }).value;
    expect(utilTypes.isProxy(v)).toBe(false);
    expect(v).toEqual([1, 2]);
  });

  it("stops an infinite loop", async () => {
    const t0 = Date.now();
    const r = (await runMath("while (true) {}")) as Run;
    expect(r.ok).toBe(false);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("stops infinite recursion without crashing", async () => {
    const r = (await runMath("function f(n) { return f(n + 1) + 1; } return f(0);")) as Run;
    expect(r.ok).toBe(false);
    expect(nums((await runMath("return 2 + 2;")) as Run)).toEqual([4]);
  });

  it("async code cannot outlive the time limit (await loop)", async () => {
    const ms = await hostBlockedMs(() => runMath(`(async () => { const end = Date.now() + 1500; while (Date.now() < end) { await null; } })(); return 1;`) as Promise<Run>);
    expect(ms).toBeLessThan(1200);
  });

  it("async code cannot outlive the time limit (promise callback)", async () => {
    const ms = await hostBlockedMs(() => runMath(`Promise.resolve().then(() => { const end = Date.now() + 1500; while (Date.now() < end) {} }); return 1;`) as Promise<Run>);
    expect(ms).toBeLessThan(1200);
  });

  it("a promise is not an answer", async () => {
    const r = (await runMath(`return (async () => 5)();`)) as Run;
    expect(nums(r)).toEqual([]);
  });

  it("caps memory (1 GB buffer)", async () => {
    const r = (await runMath(`return new ArrayBuffer(1024 * 1024 * 1024).byteLength;`)) as Run;
    expect(nums(r)).not.toContain(1024 * 1024 * 1024);
  });

  it("caps memory (512 MB of arrays)", async () => {
    const r = (await runMath(`const a = []; for (let i = 0; i < 64; i++) a.push(new Float64Array(1 << 20)); return a.length;`)) as Run;
    expect(nums(r)).not.toContain(64);
  });

  it("caps memory (growing string) and still works after", async () => {
    const r = (await runMath(`let s = "x"; for (let i = 0; i < 40; i++) s += s; return s.length;`)) as Run;
    expect(r.ok).toBe(false);
    expect(nums((await runMath("return 6 * 7;")) as Run)).toEqual([42]);
  });

  it("each run starts clean", async () => {
    await runMath(`globalThis.leftover = 5; return 1;`);
    const r = (await runMath(`return typeof leftover === "undefined" ? 0 : 1;`)) as Run;
    expect(nums(r)).toEqual([0]);
  });
});

// Programs shaped like the ones Milo writes (see COMPUTE in src/main/mathcheck.ts): plain arithmetic, Math.*,
// loops, arrays, small helpers; they return a number or an array of numbers.
const LEGIT: { name: string; code: string; want: number[]; tol?: number }[] = [
  { name: "linear equation 2x + 3 = 11", code: "const a = 2, b = 3, c = 11; return (c - b) / a;", want: [4] },
  {
    name: "quadratic roots x^2 - 5x + 6",
    code: "const a = 1, b = -5, c = 6; const d = Math.sqrt(b * b - 4 * a * c); return [(-b + d) / (2 * a), (-b - d) / (2 * a)];",
    want: [3, 2],
  },
  {
    name: "mean and sample standard deviation",
    code: `const xs = [2, 4, 4, 4, 5, 5, 7, 9];
      const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
      const v = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1);
      return [mean, Math.sqrt(v)];`,
    want: [5, 2.13809],
  },
  { name: "65 mph in m/s", code: "const mph = 65; return mph * 1609.344 / 3600;", want: [29.0576] },
  { name: "molar mass of H2SO4", code: "const H = 1.008, S = 32.06, O = 15.999; return 2 * H + S + 4 * O;", want: [98.072] },
  { name: "compound interest, monthly", code: "const P = 1000, r = 0.05, n = 12, t = 10; return P * Math.pow(1 + r / n, n * t);", want: [1647.0095] },
  { name: "numeric derivative of x^3 at 2", code: "const f = (x) => x ** 3; const h = 1e-5; return (f(2 + h) - f(2 - h)) / (2 * h);", want: [12] },
  {
    name: "probability of exactly 2 heads in 5 flips",
    code: "function C(n, k) { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; } return C(5, 2) * Math.pow(0.5, 5);",
    want: [0.3125],
  },
  { name: "at least one success in 4 tries", code: "const p = 0.3; return 1 - Math.pow(1 - p, 4);", want: [0.7599] },
  { name: "ideal gas moles", code: "const P = 101325, V = 0.0224, R = 8.314, T = 273.15; return (P * V) / (R * T);", want: [0.99940] },
  { name: "projectile time of flight", code: "const v = 20, th = 30 * Math.PI / 180, g = 9.81; return 2 * v * Math.sin(th) / g;", want: [2.03874] },
  { name: "hypotenuse", code: "return Math.hypot(3, 4);", want: [5] },
  {
    name: "Simpson's rule for x^2 on [0, 3]",
    code: `const f = (x) => x * x; const a = 0, b = 3, n = 100, h = (b - a) / n;
      let s = f(a) + f(b);
      for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * f(a + i * h);
      return s * h / 3;`,
    want: [9],
  },
  { name: "Newton's method for sqrt(2)", code: "let x = 1; for (let i = 0; i < 20; i++) x = x - (x * x - 2) / (2 * x); return x;", want: [1.41421356] },
  { name: "percent change", code: "const before = 80, after = 100; return (after - before) / before * 100;", want: [25] },
  { name: "pH of 0.001 M HCl", code: "const H = 0.001; return -Math.log10(H);", want: [3] },
  { name: "recursive factorial", code: "function fact(n) { return n <= 1 ? 1 : n * fact(n - 1); } return fact(10);", want: [3628800] },
  { name: "sum 1..100 with a loop", code: "let s = 0; for (let i = 1; i <= 100; i++) s += i; return s;", want: [5050] },
  {
    name: "weighted grade",
    code: "const hw = 90, exams = [85, 78], fin = 88; const ex = exams.reduce((a, b) => a + b) / exams.length; return 0.2 * hw + 0.5 * ex + 0.3 * fin;",
    want: [85.15],
  },
  { name: "rounded with toFixed (a string)", code: "return (2 / 3).toFixed(3);", want: [0.667] },
  { name: "median with sort", code: "const xs = [7, 1, 3, 9, 5, 11]; xs.sort((a, b) => a - b); const m = xs.length / 2; return (xs[m - 1] + xs[m]) / 2;", want: [6] },
  { name: "Array.from table and max", code: "const ys = Array.from({ length: 11 }, (_, i) => 16 - (i - 4) ** 2); return Math.max(...ys);", want: [16] },
  { name: "parseFloat, Number and JSON", code: 'const d = JSON.parse(\'{"m": "2.5"}\'); return parseFloat(d.m) * Number("4");', want: [10] },
  { name: "numeric integration loop 200k steps", code: "let s = 0; const n = 200000, h = 1 / n; for (let i = 0; i < n; i++) { const x = (i + 0.5) * h; s += 4 / (1 + x * x); } return s * h;", want: [Math.PI], tol: 1e-9 },
];

describe("math sandbox: real homework math still computes", () => {
  for (const p of LEGIT) {
    it(p.name, async () => {
      const r = (await runMath(p.code)) as Run;
      expect(r.ok, r.ok ? "" : r.error).toBe(true);
      const got = nums(r);
      expect(got.length).toBe(p.want.length);
      p.want.forEach((w, i) => expect(Math.abs(got[i] - w)).toBeLessThanOrEqual(p.tol ?? Math.max(1e-4, Math.abs(w) * 1e-5)));
    });
  }

  it("a thrown error is a failed run, not a crash", async () => {
    const r = (await runMath(`throw new Error("bad input");`)) as Run;
    expect(r.ok).toBe(false);
  });

  it("a syntax error is a failed run", async () => {
    const r = (await runMath(`return 1 +;`)) as Run;
    expect(r.ok).toBe(false);
  });
});

describe("math sandbox: tampering with the result", () => {
  it("a program that rewires toJSON inside the box only gets a failed run", async () => {
    const r = (await runMath(`Object.prototype.toJSON = () => 5; Array.prototype.toJSON = () => "x"; return [1, 2];`)) as Run;
    if (r.ok) expect(Array.isArray(r.value) || typeof r.value === "number").toBe(true);
  });
  it("a huge array is cut to the first 1000 numbers", async () => {
    const r = (await runMath(`return Array.from({ length: 50000 }, (_, i) => i);`)) as Run;
    expect(r.ok && Array.isArray(r.value) && r.value.length).toBe(1000);
  });
});

// Long-running built-ins (a huge join or indexOf) don't check QuickJS's deadline, so the run happens in a worker
// thread that is killed at the wall-clock limit. The app's own thread must keep ticking the whole time.
const HEAVY: Record<string, string> = {
  "indexOf on a 4-billion-slot array": `const a = []; a.length = 2 ** 32 - 1; return a.indexOf(1);`,
  "includes on a 4-billion-slot array": `const a = []; a.length = 2 ** 32 - 1; return a.includes(1);`,
  "join on a 4-billion-slot array": `const a = []; a.length = 2 ** 32 - 1; return a.join("").length;`,
  "reverse on a 4-billion-slot array": `const a = []; a.length = 2 ** 32 - 1; a.reverse(); return 1;`,
  "join of Array(2**30)": `const a = Array(2 ** 30); return a.join("").length;`,
  "join of Array(2**28)": `return Array(2 ** 28).join("").length;`,
  "string indexOf worst case": `return "a".repeat(2 ** 24).indexOf("a".repeat(2 ** 23) + "b");`,
  "BigInt toString of a 1M-bit number": `const x = (1n << 1000000n) - 1n; return x.toString().length;`,
  "recursion that retries in catch": `function g() { try { return g() + 1; } catch (e) { return g() + 1; } } return g();`,
};

describe("math sandbox: the app never waits on it", () => {
  for (const [name, code] of Object.entries(HEAVY)) {
    it(`stops ${name} on time, app thread keeps running`, async () => {
      // longest gap between 20 ms ticks: if the run held the main thread, the gap is as long as the run
      let last = Date.now();
      let gap = 0;
      const iv = setInterval(() => {
        gap = Math.max(gap, Date.now() - last);
        last = Date.now();
      }, 20);
      const t0 = Date.now();
      const r = (await runMath(code)) as Run;
      const ms = Date.now() - t0;
      clearInterval(iv);
      gap = Math.max(gap, Date.now() - last);
      expect(r.ok).toBe(false);
      expect(ms).toBeLessThan(1500);
      expect(gap).toBeLessThan(400); // the main event loop was free the whole time
    });
  }

  it("runs at the same time stay independent", async () => {
    const t0 = Date.now();
    const rs = (await Promise.all([runMath("while (true) {}"), runMath("return 1 + 1;"), runMath("return 2 + 2;"), runMath("while (true) {}")])) as Run[];
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(rs.map((r) => r.ok)).toEqual([false, true, true, false]);
    expect(nums(rs[1])).toEqual([2]);
    expect(nums(rs[2])).toEqual([4]);
  });

  it("engine crashes stay in the worker (no output in the app, exit code untouched)", async () => {
    const writes: string[] = [];
    const orig = process.stderr.write.bind(process.stderr);
    const origConsole = { error: console.error, warn: console.warn, log: console.log };
    const exitBefore = process.exitCode;
    (process.stderr as unknown as { write: (c: unknown) => boolean }).write = (c: unknown) => (writes.push(String(c)), true);
    for (const k of ["error", "warn", "log"] as const) console[k] = (...a: unknown[]) => void writes.push(a.map(String).join(" "));
    try {
      for (const c of [`return eval("(".repeat(1e5) + "1" + ")".repeat(1e5));`, `new Function("return " + "[".repeat(1e5) + "]".repeat(1e5)); return 1;`, "function f() { f(); } f();"]) {
        expect(((await runMath(c)) as Run).ok).toBe(false);
      }
    } finally {
      (process.stderr as unknown as { write: typeof orig }).write = orig;
      Object.assign(console, origConsole);
    }
    expect(writes.join("")).not.toMatch(/Abort|Assertion/);
    expect(process.exitCode).toBe(exitBefore);
    expect(nums((await runMath("return 6 * 7;")) as Run)).toEqual([42]);
  });
});
