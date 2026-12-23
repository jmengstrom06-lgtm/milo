// Round 3 (Z1 to Z5): the limit, a cancelled request, a dead AI, a second try after the end, a new command during a run.
import fs from "node:fs";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const g = vi.hoisted(() => ({ anthropic: null as null | ((body: unknown, signal?: AbortSignal) => Promise<Response>) }));
vi.mock("../src/main/gateway", async (orig) => ({ ...(await orig<typeof import("../src/main/gateway")>()), anthropic: (b: unknown, s?: AbortSignal) => g.anthropic!(b, s) }));
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: () => {} }));

import { sweepPlan } from "../src/main/brain";
import { LIMIT, rig, run, stairs, STEP, type Rig } from "./fixtures/fastRun";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

const DEAD = "I'm not getting answers right now. Here's what I have so far.";
const open = (w: Rig) => w.calls.filter((c) => c.t1 === undefined).length;
const A = (...ns: number[]) => ns.map((n) => `A${n}`);

describe("Z2: today's limit: the way down stops at once, older looks with the AI or not", () => {
  it.each([1, 2])("limit on screen %i below: no scroll begins after it but the one way back", async (at) => {
    // every older screen takes 30 s; the limit answer is back after 300 ms
    const w = rig(stairs(20), { ms: 30_000, fault: (top) => (top === at * STEP ? { limit: true, ms: 300 } : undefined) });
    const { out } = await run(w);
    const known = w.calls.find((c) => c.limit)!.t1!;
    const after = w.steps.filter((s) => s.t > known + 150);
    expect(after.filter((s) => s.to !== "back").map((s) => `${s.to}@${s.t}`), "scrolls after the limit was known").toEqual([]);
    expect(after.length).toBeLessThanOrEqual(1);
    expect(w.calls.filter((c) => c.t0 > known + 5), "AI calls after it").toEqual([]);
    expect(out.error).toBe(LIMIT);
    expect(w.pos).toBe(0);
  });
});

describe("Z3: a call that takes 45 s is cancelled", () => {
  it("every screen hangs once: never more than 4 requests open, and each hung one is aborted at 45 s", async () => {
    const w = rig(stairs(10), { ms: 1000, fault: (_top, attempt) => (attempt === 1 ? { hang: true } : undefined) });
    let most = 0;
    await run(w, { at: () => void (most = Math.max(most, open(w))) });
    expect(most, "requests open at once, hung ones included").toBeLessThanOrEqual(4);
    const hung = w.calls.filter((c, i) => w.calls.findIndex((x) => x.top === c.top) === i);
    for (const c of hung) {
      expect(c.signal, `screen ${c.top}: ask gets a signal`).toBeInstanceOf(AbortSignal);
      expect(c.aborted, `screen ${c.top}`).toBe(true);
      expect(c.t1! - c.t0).toBeGreaterThanOrEqual(45_000);
      expect(c.t1! - c.t0).toBeLessThanOrEqual(45_100);
    }
  });
  it("sweepPlan hands the signal to the request itself", async () => {
    let got: AbortSignal | undefined;
    g.anthropic = (_b, s) => ((got = s), new Promise<Response>(() => {}));
    const c = new AbortController();
    void sweepPlan("aaaa", { width: 10, height: 10 }, [], "", "", { show: true, signal: c.signal } as never);
    await vi.advanceTimersByTimeAsync(10);
    expect(got, "anthropic(body, signal)").toBeDefined();
    c.abort();
    expect(got!.aborted).toBe(true);
  });
});

describe("Z5: no second try inside callTool once the run is over", () => {
  const noTool = () => new Response(JSON.stringify({ content: [{ type: "text", text: "hm" }] }), { status: 200 });
  it.each([
    [false, 2],
    [true, 1],
  ])("an answer without the tool, cancelled: %s -> %i request(s)", async (cancel, requests) => {
    let n = 0;
    const c = new AbortController();
    g.anthropic = async () => (n++, cancel && c.abort(), noTool());
    const r = await sweepPlan("aaaa", { width: 10, height: 10 }, [], "", "", { show: true, signal: c.signal } as never);
    expect(r.ok).toBe(false);
    expect(n).toBe(requests);
  });
});

describe("Z4: a dead AI ends the run", () => {
  it("two looks in a row never answered: the run ends, he goes back, one sentence, what was read stays", async () => {
    const w = rig(stairs(30), { ms: 1000, fault: (top) => (top >= 2 * STEP ? { hang: true } : undefined) });
    const { out, took } = await run(w);
    expect(out.error).toBe(DEAD);
    expect(out.results.map((r) => r.answer)).toEqual(A(1, 2));
    expect(out.unread, "one sentence, not two").toBeUndefined();
    expect(took).toBeLessThan(120_000);
    expect(w.pos).toBe(0);
    const n = w.calls.length, scrolls = w.wheel.length;
    await vi.advanceTimersByTimeAsync(100_000);
    expect([w.calls.length, w.wheel.length, open(w)], "nothing goes on: calls, scrolls, open requests").toEqual([n, scrolls, 0]);
  });
  it("two given up looks with good answers between them: the run goes on", async () => {
    // (screen 2 is given up after 90 s, screen 14 a minute later: by the order of the looks and by the clock, not in a row)
    const w = rig(stairs(28), { ms: 15_000, fault: (top) => (top === 2 * STEP || top === 14 * STEP ? { hang: true } : undefined) });
    const { out } = await run(w);
    expect(out.error).toBeUndefined();
    expect(out.results.map((r) => r.answer)).toEqual(A(...Array.from({ length: 29 }, (_, i) => i + 1).filter((n) => n !== 3 && n !== 15)));
  });
});

// Z1. The shape: in App.tsx, between runSweep and the end of closeSweep (the P7b guard), a run's own ending
//   const endSweepRun = () => { if (!sweepLive.current) return; ...drop the pictures, end the run... };
// `sweepLive` is a ref, true while a homework run goes on. closeOthers calls endSweepRun() and names no sweep channel.
describe("Z1: a new command during a homework run", () => {
  const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
  const fn = (name: string) => {
    const from = app.indexOf(`const ${name} = `);
    return from < 0 ? "" : app.slice(from, app.indexOf("\n  };", from) + 5);
  };
  it("closeOthers ends it through endSweepRun, inside the guarded part", () => {
    expect(fn("closeOthers")).toMatch(/endSweepRun\(\)/);
    expect(fn("closeOthers")).not.toMatch(/milo[?]?\.sweep(Step|Read|Drop)/);
    const at = app.indexOf("const endSweepRun = ");
    expect(at).toBeGreaterThan(app.indexOf("const runSweep = async"));
    expect(at).toBeLessThanOrEqual(app.indexOf("const closeSweep = "));
  });
  /** endSweepRun on its own: what it calls, with a run going or not */
  function end(going: boolean) {
    const code = ts.transpileModule(fn("endSweepRun") || "const endSweepRun = () => { missing() };", { compilerOptions: { target: ts.ScriptTarget.ES2022, alwaysStrict: false } }).outputText;
    const called: string[] = [];
    const note = (name: string) => (...a: unknown[]) => void called.push(a.length && name.startsWith("milo.") ? `${name}(${a.join()})` : name);
    const milo = new Proxy({}, { get: (_t, k) => note(`milo.${String(k)}`) });
    const scope: Record<string, unknown> = { window: { milo }, sweepLive: { current: going }, sweepRun: { current: 7 }, sweepStop: { current: false }, sweep: going ? { status: "scanning" } : null };
    const proxy = new Proxy(scope, { has: (_t, k) => typeof k === "string" && (k in scope || !(k in globalThis)), get: (t, k) => (typeof k !== "string" ? undefined : k in t ? t[k] : note(k)) });
    new Function("scope", `with (scope) { ${code.replace("const endSweepRun", "var f")}; f(); }`)(proxy);
    return { called, scope: scope as { sweepRun: { current: number }; sweepStop: { current: boolean } } };
  }
  it("a run is going: the pictures are dropped, the run is over, no Mac task or job is stopped", () => {
    const x = end(true);
    expect(x.called).toContain("milo.sweepDrop");
    expect(x.called.filter((c) => /stopTask|jobStop|paperStop|stopSweep|closeSweep|missing/.test(c))).toEqual([]);
    expect(x.scope.sweepRun.current > 7 || x.scope.sweepStop.current).toBe(true);
  });
  it("no run is going: nothing is called", () => {
    const x = end(false);
    expect(x.called).toEqual([]);
    expect([x.scope.sweepRun.current, x.scope.sweepStop.current]).toEqual([7, false]);
  });
});
