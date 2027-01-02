// Review of the homework box (Dec 4): the chunk-start event was dropped whenever the FALLBACK voice spoke (it
// bumps the speak token itself), so the box froze on part A while Milo talked through B and C. The event must
// fire for the first chunk of every line on every way a line can be said. $0: fake audio, fake speech, no API.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoxDirector, planLesson, runParts, sayLine, type PBox, type RunDeps } from "../src/main/lessonParts";

type Src = { onended: null | (() => void); start: () => void; stop: () => void; connect: () => void; buffer: unknown };
let sources: Src[] = [];
let spoken: string[] = [];
let decodeOk = true;
let holdSpeech = false; // the system voice has been asked to speak, but has not made a sound yet
let ttsReply: () => unknown = () => ({ ok: true, audio: "AAAA", engine: "kokoro" });
const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
};
/** Chromium's speech, faked: each utterance starts on the next tick and ends the tick after. */
function fakeSynth() {
  type U = { text: string; onstart?: () => void; onend?: () => void; onerror?: () => void; dead?: boolean };
  let live: U[] = [];
  const synth = {
    speaking: false,
    pending: false,
    // like the real one: cancelling ends what was queued, and a cancelled utterance never starts
    cancel: () => {
      synth.speaking = false;
      for (const u of live) {
        u.dead = true;
        u.onerror?.();
      }
      live = [];
    },
    getVoices: () => [],
    speak: (u: U) => {
      spoken.push(u.text);
      live.push(u);
      if (holdSpeech) return;
      setImmediate(() => {
        if (u.dead) return;
        synth.speaking = true;
        u.onstart?.();
        setImmediate(() => {
          if (u.dead) return;
          synth.speaking = false;
          u.onend?.();
        });
      });
    },
  };
  return synth;
}
function world(o: { synth?: boolean } = {}) {
  class FakeAudioContext {
    state = "running";
    destination = {};
    decodeAudioData = async () => {
      if (!decodeOk) throw new Error("EncodingError: unable to decode audio data");
      return { duration: 0.01 };
    };
    createBufferSource = () => {
      const s: Src = { onended: null, buffer: null, connect: () => {}, stop: () => s.onended?.(), start: () => void setImmediate(() => s.onended?.()) };
      sources.push(s);
      return s;
    };
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("SpeechSynthesisUtterance", class { text: string; constructor(t: string) { this.text = t; } });
  vi.stubGlobal("window", { milo: { log: () => {}, tts: async () => ttsReply(), macSay: async () => ({ ok: true, audio: "AAAA" }) }, ...(o.synth === false ? {} : { speechSynthesis: fakeSynth() }) });
}
beforeEach(() => {
  vi.resetModules();
  sources = [];
  spoken = [];
  decodeOk = true;
  holdSpeech = false;
  ttsReply = () => ({ ok: true, audio: "AAAA", engine: "kokoro" });
});
afterEach(() => vi.unstubAllGlobals());

const SHORT = "Part a is the point estimate."; // one piece
const LONG = "Part b is the margin of error. First get the standard error from your p-hat. Same formula for every part, just swap in the right p-hat."; // several pieces
async function chunksFor(text: string) {
  const { play } = await import("../src/renderer/voice");
  const events: number[] = [];
  await play(text, () => {}, (i) => events.push(i));
  return events;
}

describe("chunk 0 fires on every way a line can be spoken", () => {
  it("the natural voice (ElevenLabs)", async () => {
    world();
    ttsReply = () => ({ ok: true, audio: "AAAA", engine: "elevenlabs" });
    expect(await chunksFor(SHORT)).toEqual([0]);
    expect((await chunksFor(LONG))[0]).toBe(0);
  });
  it("the on-device voice (kokoro)", async () => {
    world();
    expect(await chunksFor(SHORT)).toEqual([0]);
    const long = await chunksFor(LONG);
    expect(long.length).toBeGreaterThan(1);
    expect(long).toEqual(long.map((_, i) => i)); // 0, 1, 2… in order, once each
  });
  it("the Mac's voice, when the natural voice has no key", async () => {
    world();
    ttsReply = () => ({ ok: false, text: "no-key" });
    expect(await chunksFor(SHORT)).toEqual([0]);
    expect(await chunksFor(LONG)).toEqual([0]); // (the free voice says a line in one piece)
  });
  it("the FALLBACK voice, when a clip will not decode: a single-piece line", async () => {
    world();
    decodeOk = false;
    expect(await chunksFor(SHORT)).toEqual([0]);
    expect(spoken.join(" ")).toContain("Part a is the point estimate.");
  });
  it("the FALLBACK voice, when a clip will not decode: a line cut into pieces", async () => {
    world();
    decodeOk = false;
    expect(await chunksFor(LONG)).toEqual([0]);
    expect(spoken.join(" ")).toContain("margin of error");
  });
  it("the FALLBACK voice, when making the clip failed outright", async () => {
    world();
    ttsReply = () => ({ ok: false, text: "voice-error-500" });
    (window as unknown as { milo: { macSay: () => Promise<unknown> } }).milo.macSay = async () => ({ ok: false });
    expect(await chunksFor(SHORT)).toEqual([0]);
    expect(await chunksFor(LONG)).toEqual([0]);
  });
  it("no voice on the machine at all: the line was only shown, and it still counts as said", async () => {
    world({ synth: false });
    decodeOk = false;
    expect(await chunksFor(SHORT)).toEqual([0]);
  });
  it("voice off (or quiet in class): the line counts as started the moment it shows", async () => {
    const calls: unknown[] = [];
    const events: number[] = [];
    const say = async (t: string, opts?: { onChunk?: (c: number) => void }) => void calls.push([t, !!opts?.onChunk, [...events]]);
    await sayLine(say, false, SHORT, (c) => events.push(c));
    expect(calls).toEqual([[SHORT, false, [0]]]); // fired before the line, and the silent say gets no audio callback
    // voice on: nothing fires until the engine says so
    const heard: number[] = [];
    await sayLine(async (_t, opts) => void opts?.onChunk?.(0), true, SHORT, (c) => heard.push(c));
    expect(heard).toEqual([0]);
    const never: number[] = [];
    await sayLine(async () => {}, true, SHORT, (c) => never.push(c));
    expect(never).toEqual([]);
  });
});

describe("the box still follows A, B, C when every line falls back to the system voice", () => {
  const WHOLE: PBox = { x: 153, y: 347, width: 483, height: 437 };
  const A: PBox = { x: 170, y: 470, width: 440, height: 40 };
  const B: PBox = { x: 170, y: 520, width: 440, height: 60 };
  const C: PBox = { x: 170, y: 633, width: 440, height: 36 };
  const steps = [
    { part: "a", say: "Part a is the point estimate. Count the Yes responses, then divide by the sample size, one thousand seven.", write: "" },
    { part: "b", say: "Part b is the margin of error. First get the standard error from your p-hat.", write: "" },
    { part: "b", say: "Multiply by one point nine six.", write: "" },
    { part: "c", say: "Part c is the interval itself. Take p-hat, then go down and up by the margin of error.", write: "" },
  ];
  const plan = planLesson({ steps, problem_text: "37. A poll.\na. Find the estimate.\nb. Find the margin.\nc. Build the interval." }, WHOLE, [{ label: "a", box: A }, { label: "b", box: B }, { label: "c", box: C }]);
  for (const how of ["clips will not decode", "clips fail to be made"] as const) {
    it(how, async () => {
      world();
      if (how === "clips will not decode") decodeOk = false;
      else {
        ttsReply = () => ({ ok: false, text: "voice-error-500" });
        (window as unknown as { milo: { macSay: () => Promise<unknown> } }).milo.macSay = async () => ({ ok: false });
      }
      const { play } = await import("../src/renderer/voice");
      const director = new BoxDirector(plan, WHOLE);
      const moves: string[] = [];
      const fired: number[] = [];
      const deps: RunDeps = {
        say: (t, onChunk) => play(t, () => {}, (i) => (fired.push(i), onChunk(i))),
        sleep: async () => {},
        alive: () => true,
        interrupted: () => false,
        onStep: () => {},
        onPart: (pi, bx) => moves.push(`${plan.parts[pi].label}:${bx === A ? "A" : bx === B ? "B" : bx === C ? "C" : "?"}`),
      };
      expect(await runParts(plan, steps, director, { mode: "do", fromPart: 0 }, deps)).toEqual({ end: "done" });
      expect(fired).toEqual([0, 0, 0, 0]); // chunk 0 for every one of the four lines
      expect(moves).toEqual(["A:A", "B:B", "C:C"]);
      expect(director.box).toEqual(C);
    });
  }
});

describe("a line that is stopped before its first word never moves the box", () => {
  const WHOLE: PBox = { x: 153, y: 347, width: 483, height: 437 };
  const B: PBox = { x: 170, y: 520, width: 440, height: 60 };
  it("barge-in on the fallback voice: no chunk event, no start, for a one-piece and a cut-up line", async () => {
    world();
    decodeOk = false;
    holdSpeech = true;
    const { play, stop } = await import("../src/renderer/voice");
    for (const line of [SHORT, LONG]) {
      const events: string[] = [];
      const before = spoken.length;
      const done = play(line, () => events.push("start"), (i) => events.push(`chunk ${i}`));
      await flush();
      expect(spoken.length).toBeGreaterThan(before); // the system voice was asked to speak…
      stop(); // …and the student talks over it before the first word
      await done;
      expect(events, line).toEqual([]);
    }
  });
  it("stopped while the clip was still being made: nothing fires either", async () => {
    world();
    let release: (v: unknown) => void = () => {};
    ttsReply = () => new Promise((r) => (release = r));
    const { play, stop } = await import("../src/renderer/voice");
    const events: string[] = [];
    const done = play(SHORT, () => events.push("start"), (i) => events.push(`chunk ${i}`));
    await flush();
    stop();
    release({ ok: true, audio: "AAAA", engine: "kokoro" });
    await done;
    expect(events).toEqual([]);
  });
  it("through the lesson: barge-in before part B's first word leaves the box where it was", async () => {
    world();
    decodeOk = false;
    holdSpeech = true;
    const { play, stop } = await import("../src/renderer/voice");
    const steps = [{ part: "a", say: "Part a is the point estimate.", write: "" }, { part: "b", say: "Part b is the margin of error.", write: "" }];
    const plan = planLesson({ steps, problem_text: "37. A poll.\na. Find the estimate.\nb. Find the margin." }, WHOLE, [{ label: "a", box: { x: 170, y: 470, width: 440, height: 40 } }, { label: "b", box: B }]);
    const director = new BoxDirector(plan, WHOLE);
    let interrupted = false;
    const moves: number[] = [];
    const run = runParts(plan, steps, director, { mode: "do", fromPart: 1 }, { say: (t, onChunk) => play(t, () => {}, onChunk), sleep: async () => {}, alive: () => true, interrupted: () => interrupted, onStep: () => {}, onPart: (pi) => moves.push(pi) });
    await flush();
    interrupted = true;
    stop();
    expect(await run).toEqual({ end: "interrupted", step: -1 });
    expect(director.box).toEqual(WHOLE);
    expect(moves).toEqual([]);
  });
  it("a line starts once: onStart is never run a second time on any path", async () => {
    for (const setup of [() => {}, () => void (decodeOk = false), () => void (ttsReply = () => ({ ok: false, text: "no-key" }))]) {
      vi.resetModules();
      decodeOk = true;
      ttsReply = () => ({ ok: true, audio: "AAAA", engine: "kokoro" });
      world();
      setup();
      const { play } = await import("../src/renderer/voice");
      for (const line of [SHORT, LONG]) {
        let starts = 0;
        await play(line, () => starts++, () => {});
        expect(starts, line).toBe(1);
      }
    }
  });
});

// (Jan 2 2027, Electron 45: asking Chromium for its voices makes it load the Mac's whole voice list on a thread that quitting
// waits for, with no limit. On a Mac that had just started that took seconds, and Milo's quit ended in the watchdog's kill.)
describe("the Mac's voice list is loaded only when the last-resort voice speaks", () => {
  /** The page's speech, with every touch of it on record. */
  const watched = () => {
    world();
    const touched: string[] = [];
    const real = fakeSynth() as unknown as Record<string, unknown>;
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = new Proxy(real, {
      get: (t, k) => (touched.push(String(k)), t[String(k)]),
      set: (t, k, v) => (touched.push(String(k)), (t[String(k)] = v), true),
    });
    return { touched, real };
  };
  it("not when his window opens, not for a line in his own voice, not for a stop", async () => {
    const { touched } = watched();
    const { play, stop } = await import("../src/renderer/voice");
    await play(SHORT, () => {}, () => {});
    stop();
    expect(sources.length).toBe(1);
    expect(touched).toEqual([]);
  });
  it("the last-resort voice still speaks, in the best voice once the list is there, and a stop still cuts it", async () => {
    const { real } = watched();
    decodeOk = false;
    const voices: unknown[] = [];
    const used: unknown[] = [];
    const speak = real.speak as (u: unknown) => void;
    real.getVoices = () => voices;
    real.speak = (u: { voice?: { name: string } }) => (used.push(u.voice?.name), speak(u));
    const cancel = vi.fn(real.cancel as () => void);
    real.cancel = cancel;
    const { play, stop } = await import("../src/renderer/voice");
    await play(SHORT, () => {}, () => {});
    expect(spoken).toEqual([SHORT]);
    voices.push({ name: "Zarvox", lang: "en-US" }, { name: "Samantha", lang: "en-US" });
    (real.onvoiceschanged as () => void)();
    await play("Part b is the margin of error.", () => {}, () => {});
    expect(used).toEqual([undefined, "Samantha"]);
    const before = cancel.mock.calls.length;
    stop();
    expect(cancel.mock.calls.length).toBe(before + 1);
  });
});
