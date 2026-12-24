// Part C round 2, E4: the press replaces the cloud stream, and the OLD stream still talks. Its last words ("partial",
// "end") and its "closed" can come before or after the new stream's "open", in any order. The real ears.ts on the real
// flux.ts, with a socket that keeps sending after it was replaced: none of the TV is ever the student's, and all of what
// he says after the press reaches the new stream and comes back as his line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sock = { readyState: number; sent: unknown[]; fire: (ev: string, ...a: unknown[]) => void; turn: (event: string, text?: string) => void; up: () => void };
const socks = vi.hoisted(() => [] as unknown[]) as Sock[];
vi.mock("ws", () => {
  class FakeWS {
    static OPEN = 1;
    readyState = 0;
    handlers: Record<string, ((...a: unknown[]) => void)[]> = {};
    sent: unknown[] = [];
    constructor() {
      socks.push(this as never);
    }
    on(ev: string, fn: (...a: unknown[]) => void) {
      (this.handlers[ev] ??= []).push(fn);
      return this;
    }
    off(ev: string, fn: (...a: unknown[]) => void) {
      this.handlers[ev] = (this.handlers[ev] ?? []).filter((x) => x !== fn);
    }
    removeListener(ev: string, fn: (...a: unknown[]) => void) {
      this.off(ev, fn);
    }
    removeAllListeners(ev?: string) {
      if (ev) this.handlers[ev] = [];
      else this.handlers = {};
    }
    send(b: unknown) {
      this.sent.push(b);
    }
    close() {} // (the test says when the "closed" comes)
    terminate() {}
    fire(ev: string, ...a: unknown[]) {
      for (const fn of this.handlers[ev] ?? []) fn(...a);
    }
    up() {
      this.readyState = 1;
      this.fire("open");
    }
    turn(event: string, text = "") {
      this.fire("message", Buffer.from(JSON.stringify({ type: "TurnInfo", event, turn_index: 0, transcript: text, end_of_turn_confidence: 0.9 })));
    }
  }
  return { default: FakeWS };
});
vi.mock("../src/main/account", () => ({ account: () => ({ signedIn: false }), backend: async () => null }));

import { cloud, evalApp, feed, flush, tone } from "./roomRoadsC.harness";
import { cardWorld, heardBy, routes, wait } from "./roomRoadsD.harness";

beforeEach(() => {
  socks.length = 0;
  process.env.DEEPGRAM_API_KEY = "test";
  vi.resetModules();
});
afterEach(() => void vi.useRealTimers());

const TV = "seventeen inches of snowfall tonight";
const MINE = "what's due this week";
const by = (mark: number) => () => {
  const f = tone(0.2)();
  f[0] = mark;
  return f;
};
const tv = by(0.95);
const student = by(-0.95);

/** The old stream's last words, and what the new one says: one step each. */
type Step = "old partial" | "old end" | "old closed" | "new open" | "new start" | "new partial";
const OLD: Step[] = ["old partial", "old end", "old closed"];
const NEW: Step[] = ["new open", "new start", "new partial"];
const doStep = (s: Step, before: Sock, after: Sock) => {
  if (s === "old partial") before.turn("Update", TV);
  else if (s === "old end") before.turn("EndOfTurn", TV);
  else if (s === "old closed") before.fire("close", 1000, Buffer.from(""));
  else if (s === "new open") after.up();
  else if (s === "new start") after.turn("StartOfTurn");
  else after.turn("Update", "what's due");
};
const orders = <T,>(xs: T[]): T[][] => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])));
/** Every way to put `a` and `b` into one line, each in its own order. */
const mixes = <T,>(a: T[], b: T[]): T[][] => (!a.length ? [b] : !b.length ? [a] : [...mixes(a.slice(1), b).map((r) => [a[0], ...r]), ...mixes(a, b.slice(1)).map((r) => [b[0], ...r])]);

/** The reopened mic, the smart ears on, the real flux.ts behind them; the TV talks into the first stream. */
const world = async () => {
  const flux = await import("../src/main/flux");
  cloud.open.mockImplementation(() => flux.openFlux());
  cloud.audio.mockImplementation((b: ArrayBuffer) => flux.sendAudio(b));
  cloud.close.mockImplementation(() => flux.closeFlux());
  cloud.force.mockImplementation(() => flux.forceEndTurn());
  const w = await cardWorld();
  flux.onFlux((ev) => w.e.handleFlux(ev as Parameters<typeof w.e.handleFlux>[0]));
  const shown: string[] = [];
  const own = w.e.onPartial;
  w.e.onPartial = (t) => (shown.push(t), own(t));
  w.e.setSmart(true);
  feed(w.e, 6, tv);
  await flush();
  expect(socks.length, "the TV's stream").toBe(1);
  socks[0].up();
  await flush();
  socks[0].turn("StartOfTurn");
  feed(w.e, 20, tv);
  await flush();
  evalApp("talk()", w.env, w.missing);
  await flush();
  shown.length = 0;
  feed(w.e, 6, student);
  await flush();
  expect(socks.length, "the student's own stream").toBe(2);
  return { w, shown, before: socks[0], after: socks[1] };
};
const marks = (s: Sock) => {
  const x = s.sent.filter((b) => Buffer.isBuffer(b)).flatMap((b) => [...new Int16Array(new Uint8Array(b as Buffer).buffer)]);
  return { tv: x.filter((v) => v > 30_000).length, student: x.filter((v) => v < -30_000).length };
};
const run = async (steps: Step[]): Promise<string[]> => {
  socks.length = 0;
  vi.resetModules();
  const { w, shown, before, after } = await world();
  let fed = 6;
  for (const s of steps) {
    doStep(s, before, after);
    await flush();
    feed(w.e, 2, student);
    fed += 2;
    await flush();
  }
  const bad: string[] = [];
  const heard = marks(after);
  if (heard.tv) bad.push(`${heard.tv} frames of the TV went to the student's stream`);
  if (heard.student < fed) bad.push(`only ${heard.student} of his ${fed} frames reached his stream`);
  if (!w.e.speaking) bad.push("his line was ended before he finished");
  after.turn("EndOfTurn", MINE);
  await wait(8000);
  if (shown.some((t) => t.includes("snowfall"))) bad.push("the TV's words showed as his live words");
  if (heardBy(w, TV, "", 0).length) bad.push(`the TV's words went on: ${heardBy(w, TV, "", 0)[0]}`);
  if (routes(w).join("|") !== MINE) bad.push(`what ran: ${JSON.stringify(routes(w))}`);
  if (!w.env.lastCommandSure.current) bad.push("his line is not his");
  if (w.stt.length) bad.push("a line went to speech to text the other way");
  vi.useRealTimers();
  return bad.map((b) => `${steps.join(", ")}: ${b}`);
};

describe("E4: the old stream's last words, before and after the new stream opens (ears.ts on flux.ts)", () => {
  it("the new stream alone: his words arrive", async () => expect(await run(NEW)).toEqual([]));
  it.each(orders(OLD).map((o) => [o.join(", "), o] as const))("%s, at every place around the new stream's open, start and partial", async (_n, old) => {
    const all = mixes(old, NEW);
    expect(all.length).toBe(20);
    const bad: string[] = [];
    for (const steps of all) bad.push(...(await run(steps)));
    expect(bad.slice(0, 6), `${bad.length} things wrong`).toEqual([]);
  }, 60_000);
  it.each(OLD)("only the '%s', long after the new stream opened", async (s) => expect(await run([...NEW, s])).toEqual([]));
  it("no old word at all: his own stream ends his line", async () => {
    const { w, after } = await world();
    after.up();
    after.turn("StartOfTurn");
    feed(w.e, 12, student);
    after.turn("EndOfTurn", MINE);
    await wait(8000);
    expect(routes(w)).toEqual([MINE]);
  });
});

describe("E4: flux.ts itself: a stream that was closed says no more words", () => {
  type Ev = { type: string; text?: string; stream?: number };
  const plain = (e: Ev) => [e.type, e.text ?? ""];
  const two = async (openSecond: boolean) => {
    const flux = await import("../src/main/flux");
    const got: Ev[] = [];
    flux.onFlux((e) => void got.push(e));
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const a = flux.openFlux();
    await tick();
    socks[0].up();
    await a;
    socks[0].turn("StartOfTurn");
    socks[0].turn("Update", "seventeen inches");
    flux.closeFlux();
    void flux.openFlux();
    await tick();
    expect(socks.length).toBe(2);
    if (openSecond) socks[1].up();
    await tick();
    got.length = 0;
    return { flux, got, tick, old: socks[0], now: socks[1] };
  };
  for (const opened of [false, true])
    it.each(orders(OLD).map((o) => [o.join(", "), o] as const))(`%s ${opened ? "after" : "before"} the new stream's open: none of it is passed on as the new stream's, which works`, async (_n, old) => {
      const { flux, got, tick, old: before, now: after } = await two(opened);
      for (const s of old) doStep(s, before, after);
      await tick();
      // (its "closed" may be told only with the number of the stream it is about, so the ears never take it for the new one's)
      expect(got.filter((e) => e.type !== "closed" || e.stream === undefined)).toEqual([]);
      const oldOnes = got.map((e) => e.stream);
      got.length = 0;
      if (!opened) after.up();
      await tick();
      flux.sendAudio(new ArrayBuffer(8));
      expect(after.sent.length, "sound still goes to the new stream").toBe(1);
      after.turn("StartOfTurn");
      after.turn("Update", TV); // (the same words as the old one's last: still passed on)
      after.turn("EndOfTurn", MINE);
      after.fire("close", 1000, Buffer.from(""));
      expect(got.filter((e) => e.stream !== undefined && oldOnes.includes(e.stream)), "the new stream has its own number").toEqual([]);
      expect(got.map(plain)).toEqual([...(opened ? [] : [["open", ""]]), ["start", ""], ["update", TV], ["end", MINE], ["closed", ""]]);
    });
});
