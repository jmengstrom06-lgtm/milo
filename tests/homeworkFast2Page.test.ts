// Round 2: R5 (late content), R6 (the way back counts every point the wheel went), R7 (a clock on the way back).
// The real SweepLooks, step by step, on a drawn page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, rig, VIEW, type PageQ, type Rig } from "./fixtures/fastRun";
import type { StepReply } from "../src/main/sweepLooks";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

async function step(r: Rig, to: "up" | "down" | "back") {
  const t0 = Date.now();
  let got: Awaited<ReturnType<Rig["step"]>> | undefined, took = 0;
  void r.step(to).then((x) => ((got = x), (took = Date.now() - t0)));
  for (let i = 0; i < 1000 && !got; i++) await vi.advanceTimersByTimeAsync(50);
  expect(got?.ok, `step ${to} comes back`).toBe(true);
  return { ...(got as StepReply), took };
}
const q = (y: number, n: number): PageQ => ({ y, n });
const text = (from: number, to: number) => Array.from({ length: Math.floor((to - from) / 34) }, (_, i) => from + i * 34);
/** what a picture of this look shows the AI */
async function read(r: Rig, look: number) {
  let got: { ok: boolean; items?: { answer: string }[] } | undefined;
  void r.deps.read(look).then((x) => (got = x as never));
  await vi.advanceTimersByTimeAsync(10_000);
  return got!.items!.map((i) => i.answer);
}

describe("R5: the part that came into view has no ink at all: up to 1.5 s for it", () => {
  // under the first screen (0 to 400) question 2 comes late
  const late = (after: number) => rig(page(1600, [q(60, 1), q(470, 2), q(900, 3)], text(96, 390)), { ms: 100, lazy: { from: 420, after } });
  it.each([300, 700, 1100, 1350])("it comes after %i ms: it is in the picture", async (after) => {
    const r = late(after);
    r.first();
    const s = await step(r, "down");
    expect([s.ended, s.nothingNew]).toEqual([false, false]);
    expect(await read(r, s.look)).toContain("A2");
    expect(s.took, "no longer than it takes").toBeLessThanOrEqual(after + 1000);
  });
  it("it never comes: the picture counts after 1.5 s, and the same place is not waited for twice", async () => {
    const r = rig(page(620, [q(60, 1)], text(96, 390)), { ms: 100 });
    r.first();
    const one = await step(r, "down");
    expect(one.took).toBeGreaterThanOrEqual(1400);
    expect(one.took).toBeLessThanOrEqual(2600);
    const two = await step(r, "down"); // (the end of the page: it does not move)
    expect(two.ended).toBe(true);
    expect(two.took, "not again").toBeLessThanOrEqual(1300);
  });
  it("a strip with ink is not waited for", async () => {
    const r = rig(page(1600, [q(60, 1), q(470, 2)], text(96, 1500)), { ms: 100 });
    r.first();
    expect((await step(r, "down")).took).toBeLessThanOrEqual(1000);
  });
});

describe("R6: the way back counts every point the wheel went, also of scrolls that ended", () => {
  it("down into a long blank space, then back: the student's place", async () => {
    const r = rig(page(3400, [q(60, 1), q(3100, 2)], text(96, 300)), { ms: 100 });
    r.first();
    let ended = false;
    for (let i = 0; i < 4 && !ended; i++) ended = (await step(r, "down")).ended;
    expect(ended, "two looks with nothing on them").toBe(true);
    expect(r.pos).toBeGreaterThan(500);
    const back = await step(r, "back");
    expect([r.pos, back.home]).toEqual([0, true]);
  });
  it("up into a long blank space, then back: never below his place", async () => {
    const r = rig(page(3400, [q(60, 1), q(2900, 2)], text(2930, 3300)), { start: 2800, ms: 100 });
    r.first();
    let ended = false;
    for (let i = 0; i < 4 && !ended; i++) ended = (await step(r, "up")).ended;
    expect(ended).toBe(true);
    expect(r.pos).toBeLessThan(2000);
    const back = await step(r, "back");
    expect([r.pos, back.home]).toEqual([2800, true]);
  });
  it("the whole run: the walk up ends in blank space, and he still reads what is under him", async () => {
    const r = rig(page(4200, [q(60, 1), q(2900, 2), q(3300, 3), q(3700, 4)], text(2930, 3100)), { start: 2800, ms: 500 });
    const x = await (await import("./fixtures/fastRun")).run(r);
    expect(x.out.results.map((l) => l.answer).filter((a) => a !== "A1")).toEqual(["A2", "A3", "A4"]);
    expect(r.pos).toBe(2800);
  });
});

describe("R7: a clock changed while he was away, every step was measured: it is his place", () => {
  it.each([2, 3])("%i screens up and back: one scroll, no walking step by step", async (ups) => {
    let time = "41";
    const r = rig(page(2400, [q(1000, 1)], text(20, 2380).filter((y) => Math.abs(y - 1000) > 30)), { start: 900, ms: 100, clock: () => time });
    r.first();
    for (let i = 0; i < ups; i++) expect((await step(r, "up")).ended).toBe(false);
    time = "42";
    const n = r.wheel.length;
    const back = await step(r, "back");
    expect([r.pos, back.home], `from ${VIEW} points`).toEqual([900, true]);
    expect(r.wheel.length - n).toBe(1);
  });
});
