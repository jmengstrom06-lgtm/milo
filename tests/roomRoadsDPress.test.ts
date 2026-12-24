// Part C round 2, E4: pressing the mic while Milo had it open by himself means "I am talking now". App.tsx's REAL talk()
// (the button, the shortcut) on a real Ears that is hearing the TV at the press. Every frame carries who made it, so the
// audio that goes on to speech to text shows whether any of the TV is in it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cloud, evalApp, feed, FRAME, flush, hear, hisLine, MS, quiet, setMode, tone } from "./roomRoadsC.harness";
import type { Setup } from "./roomRoadsC.shared";
import { cardWorld, frozen, heardBy, routes, standing, traceOf, wait, type CardWorld } from "./roomRoadsD.harness";
import { STATES } from "./roomRoadsD.states";

afterEach(() => void vi.useRealTimers());

const by = (mark: number) => () => {
  const f = tone(0.2)();
  f[0] = mark;
  return f;
};
const tv = by(0.95);
const student = by(-0.95);
/** Whose voice is in this audio (the marks), and how long it is. */
const whose = (wav: ArrayBuffer) => {
  const s = new Int16Array(wav.slice(44));
  let t = 0;
  let u = 0;
  for (const x of s) {
    if (x > 30_000) t++;
    if (x < -30_000) u++;
  }
  return { tv: t, student: u };
};
type Pressed = CardWorld & { sent: { tv: number; student: number; ptt: boolean; forced: boolean }[]; press: () => Promise<void> };
const world = async (o: Parameters<typeof cardWorld>[0] = {}): Promise<Pressed> => {
  const w = (await cardWorld({ realListen: true, ...o })) as Pressed;
  w.sent = [];
  const own = w.e.onUtterance;
  w.e.onUtterance = (wav, ptt, forced, woke, n) => (w.sent.push({ ...whose(wav), ptt, forced }), own(wav, ptt, forced, woke, n));
  w.press = async () => {
    evalApp("talk()", w.env, w.missing);
    await flush();
  };
  return w;
};
const frames = (s: number) => Math.round((s * 1000) / MS);
const listening = (w: CardWorld) => w.e.mode;
/** The student talks, then is quiet until his line ends. */
const says = async (w: Pressed, text: string, o: { s?: number } = {}) => {
  const i = w.stt.length;
  feed(w.e, frames(o.s ?? 0.9), student);
  feed(w.e, 36, quiet);
  await flush();
  await hear(w, i, text);
};

const NOISE: [string, number, number][] = [
  // [what the TV is doing at the press, seconds of voice, seconds of quiet after it]
  ["a TV line in progress for 0.5 s", 0.5, 0],
  ["a TV line in progress for 3 s", 3, 0],
  ["a TV line in progress for 12 s", 12, 0],
  ["a TV line in its last pause", 1.5, 0.8],
];

describe("E4: a press on the mic he reopened himself, the TV talking", () => {
  it.each(NOISE)("%s: the TV is thrown away, the mic stays on, and what the student says next is his", async (_n, voiceS, quietS) => {
    const w = await world();
    feed(w.e, frames(voiceS), tv);
    feed(w.e, frames(quietS), quiet);
    await w.press();
    expect(w.sent, "nothing goes on at the press").toEqual([]);
    expect(w.stt.length, "nothing goes to speech to text at the press").toBe(0);
    expect(listening(w), "the press does not turn the mic off").toBe("once");
    await says(w, "what's due this week");
    expect(w.sent.length, "one line: the student's").toBe(1);
    expect(w.sent[0].tv, "no frame of the TV is in it").toBe(0);
    expect(w.sent[0].student, "all of what he said is").toBeGreaterThanOrEqual(frames(0.9) - 1);
    expect(w.sent[0].ptt, "and it is his (a press)").toBe(true);
    await wait(6000);
    expect(routes(w)).toEqual(["what's due this week"]);
    expect(w.env.turnTrusted.current).toBe(true);
  });
  it.each([0, 0.3, 1, 3, 5])("the student starts %s s after the press: his line is still his", async (gap) => {
    const w = await world();
    feed(w.e, frames(2), tv);
    await w.press();
    feed(w.e, frames(gap), quiet);
    await flush();
    expect(listening(w)).toBe("once");
    await says(w, "what's due this week");
    const mine = w.sent.filter((s) => s.student > 0);
    expect(mine.map((s) => [s.tv, s.ptt])).toEqual([[0, true]]);
    expect(w.sent.filter((s) => s.tv > 0)).toEqual([]);
  });
  it("the sound just before the press (no line yet) is not in his line either", async () => {
    const w = await world();
    feed(w.e, 3, tv); // (too short to start a line: it sits in the mic's memory)
    await w.press();
    expect(listening(w), "nobody was talking: the press still does not turn the mic off").toBe("once");
    await says(w, "what's due this week");
    expect(w.sent.map((s) => [s.tv, s.ptt])).toEqual([[0, true]]);
  });
  it("a quiet room: the press keeps the mic on and the next line is his", async () => {
    const w = await world();
    feed(w.e, frames(2), quiet);
    await w.press();
    expect(listening(w)).toBe("once");
    await says(w, "what's due this week");
    expect(w.sent.map((s) => [s.tv, s.ptt])).toEqual([[0, true]]);
    await wait(6000);
    expect(routes(w)).toEqual(["what's due this week"]);
  });
  it("only the pressed line is his: the next one, on the mic he reopens again, is not", async () => {
    const w = await world();
    feed(w.e, frames(2), tv);
    await w.press();
    await says(w, "what's due this week");
    await wait(6000);
    await setMode(w.e, "once", { auto: true });
    feed(w.e, frames(1.5), tv);
    feed(w.e, 36, quiet);
    await flush();
    expect(w.sent.at(-1)).toMatchObject({ ptt: false, student: 0 });
  });
});

describe("E4: what was heard before the press goes nowhere", () => {
  const question: Setup = (w) => hisLine(w, "Want me to draft it?", 2000);
  it.each<[string, Setup | undefined]>([["yes", question], ["open my notes", undefined], ["biology lab notes", undefined], ["stop", undefined]])(
    "'%s' was said before the press and its words come back after it: not his, not used",
    async (text, setup) => {
      const w = await world({ setup });
      feed(w.e, frames(0.9), tv);
      feed(w.e, 36, quiet);
      await flush();
      expect(w.stt.length, "the line is at speech to text").toBe(1);
      await w.press();
      const from = w.log.length;
      await hear(w, 0, text);
      await wait(8000);
      expect(routes(w, from)).toEqual([]);
      expect(w.ui()).toBeNull();
      expect(w.log.slice(from).filter((l) => ["hush", "answerOpen", "say", "stopTask", "convo", "ai_route", "research"].includes(l.what)).map((l) => l.what)).toEqual([]);
      expect(w.env.lastCommand.current || "").toBe("");
    },
  );
});

describe("E4: the second press ends it, as today", () => {
  it("press, talk, press: what he said goes at once, as his, with none of the TV in it", async () => {
    const w = await world();
    feed(w.e, frames(2), tv);
    await w.press();
    feed(w.e, frames(1.2), student);
    await w.press();
    expect(w.sent.map((s) => [s.tv, s.ptt, s.forced])).toEqual([[0, true, true]]);
    await hear(w, 0, "what's due this week");
    await wait(6000);
    expect(routes(w)).toEqual(["what's due this week"]);
  });
  it("press, press with nothing said: the mic goes off, nothing is sent", async () => {
    const w = await world();
    feed(w.e, frames(2), tv);
    await w.press();
    expect(listening(w)).toBe("once");
    feed(w.e, 4, quiet);
    await w.press();
    expect(listening(w)).toBe("off");
    expect(w.sent).toEqual([]);
  });
});

describe("E4: the smart ears (the words come from the cloud stream)", () => {
  const smart = async () => {
    const w = await world();
    w.e.setSmart(true);
    await flush();
    return w;
  };
  const flux = (w: CardWorld, ev: Record<string, unknown>) => w.e.handleFlux(ev as Parameters<typeof w.e.handleFlux>[0]);
  const TV = "seventeen inches of snowfall tonight";
  it("the TV line's stream is closed at the press, never asked for its words; late words from it are nobody's", async () => {
    const w = await smart();
    cloud.close.mockClear();
    cloud.force.mockClear();
    feed(w.e, frames(2), tv);
    flux(w, { type: "open" });
    flux(w, { type: "start", turn: 0 });
    flux(w, { type: "update", turn: 0, text: TV });
    await w.press();
    expect(cloud.force, "the press does not send the TV line").not.toHaveBeenCalled();
    expect(cloud.close, "its stream is closed").toHaveBeenCalled();
    expect(listening(w)).toBe("once");
    flux(w, { type: "end", turn: 0, text: TV, confidence: 0.9 });
    await wait(8000);
    expect(heardBy(w, TV, "", 0)).toEqual([]);
    expect(routes(w)).toEqual([]);
    expect(w.ui()).toBeNull();
  });
  it("late words of the TV line come while the student is already talking: not his; his own words are", async () => {
    const w = await smart();
    feed(w.e, frames(2), tv);
    flux(w, { type: "open" });
    flux(w, { type: "start", turn: 0 });
    await w.press();
    cloud.audio.mockClear();
    feed(w.e, 6, student);
    flux(w, { type: "end", turn: 0, text: TV, confidence: 0.9 }); // (the old stream's last words, before the new one opens)
    await flush();
    flux(w, { type: "open" });
    flux(w, { type: "start", turn: 0 });
    feed(w.e, 14, student);
    const audio = cloud.audio.mock.calls.flatMap((c) => [...new Int16Array(c[0] as ArrayBuffer)]);
    expect(audio.filter((x) => x > 30_000).length, "no TV frame goes to the new stream").toBe(0);
    expect(audio.filter((x) => x < -30_000).length, "the student's do").toBeGreaterThanOrEqual(19);
    flux(w, { type: "end", turn: 0, text: "what's due this week", confidence: 0.9 });
    await wait(8000);
    expect(heardBy(w, TV, "", 0)).toEqual([]);
    expect(routes(w)).toEqual(["what's due this week"]);
    expect(w.env.lastCommandSure.current).toBe(true);
  });
  it("press, talk, press: the stream is asked to end his line, as today", async () => {
    const w = await smart();
    feed(w.e, frames(2), tv);
    flux(w, { type: "open" });
    flux(w, { type: "start", turn: 0 });
    await w.press();
    feed(w.e, 14, student);
    flux(w, { type: "open" });
    flux(w, { type: "start", turn: 0 });
    cloud.force.mockClear();
    await w.press();
    expect(cloud.force).toHaveBeenCalledTimes(1);
    flux(w, { type: "end", turn: 0, text: "what's due this week", confidence: 0.9 });
    await wait(6000);
    expect(routes(w)).toEqual(["what's due this week"]);
  });
});

// ---- the snapshot (written on 22373ac): a line said after such a press does what a pressed line did there, word for word.
// (On 22373ac the press is the claim talk() made, with the TV not talking: the only way to say a clean pressed line.)
const SNAP = frozen("roomRoadsD.press");
const FREE: Setup = (w) => void (w.env.isFrustrated = () => false);
describe("E4: after the press, the student's line does exactly what a pressed line did on 22373ac", () => {
  it.each(STATES.map((s) => [s[0], s] as const))("%s", async (name, [, setup, lines]) => {
    const out: string[][] = [];
    for (const text of lines) {
      const w = await world({ setup: FREE });
      feed(w.e, frames(2), SNAP.writing ? quiet : tv);
      vi.setSystemTime(new Date("2026-12-23T19:00:00Z"));
      setup?.(w);
      if (SNAP.writing) w.e.claim();
      else await w.press();
      const from = w.log.length;
      await says(w, text);
      await wait(9000);
      out.push([...traceOf(w, from, text), standing(w, text)]);
      vi.useRealTimers();
    }
    SNAP.check(name, lines, out);
  }, 120_000);
  it("at least 150 lines", () => {
    SNAP.save();
    expect(SNAP.count()).toBeGreaterThanOrEqual(150);
  });
});

/** Presses E4 does not touch: a closed mic, a mic the student opened himself, hands-free, Milo talking. */
type P = [name: string, mode: "off" | "own" | "always", act: (w: Pressed) => Promise<void>];
const TODAY: P[] = [
  ["closed: press, talk", "off", async (w) => (await w.press(), await says(w, "what's due this week"))],
  ["closed: press, talk, press", "off", async (w) => (await w.press(), feed(w.e, 14, student), await w.press(), await hear(w, 0, "what's due this week"))],
  ["closed: press, press", "off", async (w) => (await w.press(), feed(w.e, 4, quiet), await w.press())],
  ["his own mic: talk, press", "own", async (w) => (feed(w.e, 14, student), await w.press(), await hear(w, 0, "what's due this week"))],
  ["his own mic, nothing said: press", "own", async (w) => (feed(w.e, 20, quiet), await w.press())],
  ["his own mic: talk, press, talk", "own", async (w) => (feed(w.e, 14, student), await w.press(), await hear(w, 0, "what's due this week"), await wait(6000), await says(w, "open my notes"))],
  ["hands-free: press, talk", "always", async (w) => (await w.press(), await says(w, "what's due this week"))],
  ["hands-free, someone talking: press, talk", "always", async (w) => (feed(w.e, 20, tv), await w.press(), await says(w, "what's due this week"))],
  ["closed, Milo talking: press, talk", "off", async (w) => ((w.env.speaking = true), await w.press(), (w.env.speaking = false), await says(w, "what's due this week"))],
];
const AS_TODAY = frozen("roomRoadsD.pressToday");
describe("a press E4 does not touch is as on 22373ac", () => {
  it.each(TODAY)("%s", async (name, mode, act) => {
    const w = await world({ mode });
    const states: string[] = [];
    const own = w.e.onState;
    w.e.onState = (s, n) => (states.push(s), own(s, n));
    await act(w);
    await wait(9000);
    AS_TODAY.check(name, [name], [[...traceOf(w, 0, "what's due this week"), `sent ${JSON.stringify(w.sent)}`, `mic ${states.join(" ")}`, standing(w, "what's due this week")]]);
    AS_TODAY.save();
  });
});
void FRAME;
