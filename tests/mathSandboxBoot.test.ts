// The math sandbox's time limit is for the AI-written program, not for starting the engine.
// Nightly Dec 2 2026 (and once before): on a busy Mac the worker took over 900 ms just to load QuickJS, so the first
// math check after launch came back "timed out" before the program ever ran, and the student's answer went unchecked.
// These tests fake a slow-starting worker to prove: a slow start is allowed (up to its own limit), the program still
// gets only MATH_LIMITS.wallMs once it starts, and a worker that never starts still fails closed.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Script = { readyAt?: number; answerAt?: number; out?: string };
let script: Script = {};
let terminated = 0;

vi.mock("node:worker_threads", async () => {
  const { EventEmitter } = await import("node:events");
  class FakeWorker extends EventEmitter {
    stdout = { resume() {} };
    stderr = { resume() {} };
    constructor() {
      super();
      const s = script;
      if (s.readyAt !== undefined) setTimeout(() => this.emit("message", { ready: true }), s.readyAt);
      if (s.answerAt !== undefined) setTimeout(() => this.emit("message", { out: s.out ?? '{"n":4}' }), s.answerAt);
    }
    unref() {}
    terminate() {
      terminated++;
      return Promise.resolve(0);
    }
  }
  return { Worker: FakeWorker, default: { Worker: FakeWorker } };
});

const { runMath, MATH_LIMITS } = await import("../src/main/mathcheck");

describe("math sandbox: engine start-up does not count against the program's time", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    terminated = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("a slow engine start (1.2 s) still computes", async () => {
    script = { readyAt: 1200, answerAt: 1250 };
    const p = runMath("return 2 + 2;");
    await vi.advanceTimersByTimeAsync(1300);
    expect(await p).toEqual({ ok: true, value: 4 });
  });

  it("once started, the program still gets only wallMs", async () => {
    script = { readyAt: 1200 }; // started, then hangs
    let r: unknown;
    void runMath("while (true) {}").then((x) => (r = x));
    await vi.advanceTimersByTimeAsync(1200 + MATH_LIMITS.wallMs - 10);
    expect(r).toBeUndefined();
    await vi.advanceTimersByTimeAsync(20);
    expect(r).toEqual({ ok: false, error: "timed out" });
    expect(terminated).toBe(1);
  });

  it("a worker that never starts fails closed at the start-up limit", async () => {
    script = {};
    let r: { ok: boolean } | undefined;
    void runMath("return 1;").then((x) => (r = x));
    await vi.advanceTimersByTimeAsync(MATH_LIMITS.bootMs - 10);
    expect(r).toBeUndefined();
    await vi.advanceTimersByTimeAsync(20);
    expect(r?.ok).toBe(false);
    expect(terminated).toBe(1);
  });

  it("an answer that arrives without the start signal is still accepted only inside the limits", async () => {
    script = { answerAt: 100 };
    const p = runMath("return 2 + 2;");
    await vi.advanceTimersByTimeAsync(150);
    expect(await p).toEqual({ ok: true, value: 4 });
  });
});
