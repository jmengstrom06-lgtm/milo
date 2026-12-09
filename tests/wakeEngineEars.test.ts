// The wake engine in the mic (src/renderer/ears.ts): a fake engine, a fake whisper check, a fake cloud. $0.
// Privacy first: the cloud only ever gets audio from the wake hit on; nothing for a line without a wake; an unsure hit
// is confirmed on this Mac before anything is sent; an engine that fails or is paused falls back to the whisper gate
// (fail closed). Then: the quick end of turn after a wake (700 ms, longer mid-thought), and live words only after a wake.
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force },
};
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

import { EARLY_OPEN_MAX_MIN, Ears, type EngineReply } from "../src/renderer/ears";
// Dec 7 2026, Jake's decision: the live-words connection may be OPENED the moment his name is probably heard, so the
// words can start as soon as the name is confirmed (his Mac: first word at 1.3 to 1.8 s). Until Dec 7 these tests
// required that no connection was opened before the confirm. What they hold now: NOTHING is sent on it (no audio,
// no forced end of turn) until whisper on this Mac hears the exact name, and when it does not, it is closed.
const silentConnectionOnly = (o: { closed: boolean; max?: number }) => {
  expect(cloud.audio).not.toHaveBeenCalled();
  expect(cloud.force).not.toHaveBeenCalled();
  expect(cloud.open.mock.calls.length).toBeLessThanOrEqual(o.max ?? 1);
  if (o.closed) expect(cloud.close.mock.calls.length).toBeGreaterThanOrEqual(cloud.open.mock.calls.length);
};
import { afterWakeQuietMs, BACKSTOP_MS, midThought, MID_THOUGHT_MS } from "../src/renderer/endOfTurn";
import { inQuietHours, showLiveWords, WakeFlow } from "../src/renderer/listenFlow";
import { mayInterject, ProgressWatch } from "../src/renderer/progressLine";

type Wake = "woke" | "woke_alone" | "woke_fuzzy" | "no" | "unavailable" | "busy";
const FRAME = 1024;
let n = 0; // frame counter: each voiced frame carries its number in its first and last sample, so we can see which frames left
const voice = () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  f[0] = (++n % 1000) / 1000;
  f[FRAME - 1] = f[0]; // (the frame that holds the hit has its samples before the hit blanked: the last one stays)
  return f;
};
const quiet = () => {
  n++;
  return new Float32Array(FRAME);
};
const tick = (e: Ears, mk: () => Float32Array) => {
  const f = mk();
  (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
};
const feed = (e: Ears, k: number, mk: () => Float32Array) => {
  for (let i = 0; i < k; i++) tick(e, mk);
};
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
/** The frame numbers the cloud received, in order. */
const sentFrames = () => cloud.audio.mock.calls.map((c) => Math.round((new Int16Array(c[0] as ArrayBuffer)[FRAME - 1] / 0x7fff) * 1000));

type Plan = { at?: number; kind?: "strict" | "unsure"; score?: number; reply?: EngineReply | "reject" | "hang" };
function makeEars(o: { check?: (w: ArrayBuffer) => Promise<Wake>; smart?: boolean; plan?: Plan } = {}) {
  const e = new Ears();
  e.setSmart(o.smart ?? true);
  e.mode = "always";
  const got = { wakes: [] as [boolean, boolean][], utterances: [] as { frames: number; woke: boolean }[], transcripts: [] as { text: string; woke: boolean }[], drops: [] as string[], debug: [] as { ev: string; d: Record<string, unknown> }[], resets: 0, unproven: 0, proven: 0, refused: 0 };
  let addressed = false;
  e.isAddressed = () => addressed;
  e.onDebug = (ev, d) => void got.debug.push({ ev, d });
  e.onUtterance = (w, _p, _f, heardWake) => void got.utterances.push({ frames: (w.byteLength - 44) / (FRAME * 2), woke: !!heardWake });
  e.onTranscript = ((t: string, _p: boolean, _f: boolean, _w: ArrayBuffer, heardWake?: boolean) => void got.transcripts.push({ text: t, woke: !!heardWake })) as Ears["onTranscript"];
  e.onWake = (alone, fuzzy, unproven) => {
    got.wakes.push([alone, !!fuzzy]);
    if (unproven) got.unproven++;
    if (!fuzzy) addressed = true; // the app opens its go-ahead window (WakeFlow)
  };
  e.onWakeProven = () => void got.proven++;
  e.onWakeRefused = () => {
    got.refused++;
    addressed = false; // the app closes the window that wake opened (WakeFlow.refuse)
  };
  e.onDropped = (d) => void got.drops.push(d.why);
  const check = vi.fn(o.check ?? (async () => "no" as Wake));
  e.wakeCheck = check as Ears["wakeCheck"];
  const plan = o.plan ?? {};
  const engine = vi.fn((pcm: ArrayBuffer, at: number): Promise<EngineReply> => {
    if (plan.reply === "reject") return Promise.reject(new Error("ipc"));
    if (plan.reply === "hang") return new Promise(() => {});
    if (plan.reply) return Promise.resolve(plan.reply);
    // the hit fires on the frame that holds sample plan.at (the name just ended there)
    const hit = plan.at != null && plan.at >= at && plan.at < at + pcm.byteLength / 4 ? { kind: plan.kind ?? "strict", score: plan.score ?? 0.97, at: plan.at } : null;
    return Promise.resolve({ ok: true, hit });
  });
  e.wakeEngine = engine;
  e.wakeEngineReset = () => void got.resets++;
  return { e, got, check, engine, plan, address: (on: boolean) => (addressed = on) };
}
const flux = (e: Ears, ev: Record<string, unknown>) => (e as unknown as { handleFlux: (x: unknown) => void }).handleFlux(ev);
/** absolute sample of the START of the k-th frame this Ears has heard (0-based) */
const sampleOf = (k: number) => k * FRAME;

beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  store.clear();
  n = 0;
});

describe("1. a strict hit: he wakes at once, and only audio from the hit on may leave the Mac", () => {
  it("'so I told my friend ... Hey Milo, what's due': chime now, the cloud's first frame is the hit frame", async () => {
    const { e, got, check } = makeEars({ check: async () => "woke_alone", plan: { at: sampleOf(30) + 500, kind: "strict" } }); // "Milo" ends in frame 31 (n=31)
    feed(e, 4, quiet); // frames 1-4: a warm-up answer, so the engine counts as ready
    await flush();
    feed(e, 26, voice); // frames 5-30: someone else talking, then "Hey Milo"
    await flush();
    expect(cloud.audio).not.toHaveBeenCalled(); // nothing yet
    tick(e, voice); // frame 31 holds the hit
    await flush();
    expect(got.wakes).toEqual([[true, false]]); // chime + listening now (the app's go-ahead window opens)
    expect(sentFrames()).toEqual([31]); // the line opened FROM the hit frame: frames 5-30 never left
    feed(e, 10, voice); // "what's due tomorrow" streams live
    expect(sentFrames()).toEqual([31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41]);
    flux(e, { type: "end", turn: 0, text: "what's due tomorrow", confidence: 1 });
    await flush();
    expect(got.transcripts).toEqual([{ text: "what's due tomorrow", woke: true }]); // trusted: whisper heard the name too
    // whisper ran once, in the background, on the ~2 s up to the name (never before the chime, never the line)
    expect(check).toHaveBeenCalledTimes(1);
    expect(((check.mock.calls[0][0] as ArrayBuffer).byteLength - 44) / (FRAME * 2)).toBeLessThanOrEqual(33);
    expect(got.debug.find((x) => x.ev === "wake_engine_second")?.d).toEqual({ whisper: "woke_alone" });
  });
  it("whisper doesn't hear the name (a sound-alike, 'my low score...'): nothing ever leaves, the held audio is deleted", async () => {
    const { e, got } = makeEars({ check: async () => "no", plan: { at: sampleOf(8) + 500 } });
    feed(e, 12, voice);
    await flush();
    expect(got.wakes).toEqual([[true, false]]); // (he still chimed at once)
    expect(got.refused).toBe(1); // ...and the app relaxes him quietly
    feed(e, 10, voice); // the room keeps talking
    silentConnectionOnly({ closed: true }); // (Dec 7: it may be got ready at the probable name; never used, and closed on the "no")
    expect(cloud.audio).not.toHaveBeenCalled();
    flux(e, { type: "end", turn: 0, text: "score was a forty", confidence: 1 }); // (a late copy from the cloud)
    feed(e, 30, quiet);
    await flush();
    expect(got.transcripts).toEqual([]);
    expect(got.utterances).toEqual([]);
    expect(got.drops).toContain("after_name");
  });
  it("whisper too slow (past the limit): not confirmed, nothing sent, the held line is deleted (never held forever)", async () => {
    const { e, got } = makeEars({ smart: false, check: () => new Promise(() => {}), plan: { at: sampleOf(8) + 500 } });
    e.secondOpinionMs = 30;
    feed(e, 20, voice); // "Milo, open my notes"
    feed(e, 15, quiet); // (ends at the 700 ms backstop, still waiting)
    await new Promise((r) => setTimeout(r, 60));
    await flush();
    expect(got.utterances).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(got.refused).toBe(1);
    expect(got.debug.find((x) => x.ev === "wake_engine_second")?.d).toEqual({ whisper: "late" });
  });
  it("the hit is answered within one frame of the name ending (well under 300 ms)", async () => {
    const { e, got } = makeEars({ plan: { at: sampleOf(12) + 100 } });
    feed(e, 12, voice);
    await flush();
    expect(got.wakes).toEqual([]);
    tick(e, voice); // the frame holding the end of the name (64 ms)
    await flush(); // + the engine's answer
    expect(got.wakes).toHaveLength(1);
    expect(got.debug.find((x) => x.ev === "wake_engine")?.d).toMatchObject({ kind: "strict" });
  });
  it("a soft 'Milo' the mic didn't count as talking still opens the line at the hit (nothing before it)", async () => {
    const { e, got } = makeEars({ check: async () => "woke", plan: { at: sampleOf(20) + 10 } });
    feed(e, 25, () => {
      const f = voice();
      for (let i = 1; i < FRAME - 1; i++) f[i] *= 0.05; // too quiet to start a hands-free line
      return f;
    });
    await flush();
    expect(got.wakes).toEqual([[true, false]]);
    expect(sentFrames()[0]).toBe(21);
  });
  it("'Hey Milo' alone: he wakes, nothing at all goes to the cloud, the window waits for the request", async () => {
    const { e, got } = makeEars({ smart: false, check: async () => "woke_alone", plan: { at: sampleOf(8) + 900 } });
    feed(e, 9, voice);
    await flush();
    feed(e, 40, quiet);
    await flush();
    expect(got.wakes).toEqual([[true, false]]);
    expect(got.utterances).toEqual([]); // only the name: no audio handed on
    expect(got.drops).toEqual(["no_words"]); // (not a missed name: the hint doesn't count it)
  });
});

describe("2. no wake: nothing leaves the Mac", () => {
  it("a name the engine did not hear (a voice it hasn't learned) is still caught by whisper: the engine never makes him deaf", async () => {
    const { e, got, check } = makeEars({ check: async () => "woke" }); // the engine answers every frame, never a hit
    feed(e, 4, quiet);
    await flush();
    feed(e, 50, voice);
    await flush();
    expect(check).toHaveBeenCalled();
    expect(got.wakes).toEqual([[false, false]]);
  });
  it("20 s of a lecture, engine silent, whisper says no: dropped on this Mac, no cloud", async () => {
    const { e, got, check } = makeEars();
    feed(e, 4, quiet);
    await flush();
    for (let i = 0; i < 30; i++) {
      feed(e, 10, voice);
      await flush();
    }
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalled();
    expect(cloud.open).not.toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(got.utterances).toEqual([]);
    expect(got.drops.length).toBeGreaterThan(0);
  });
  it("(engineSoleEar on, for later) 20 s of a lecture: dropped on this Mac, no cloud, no whisper", async () => {
    const { e, got, check } = makeEars();
    e.engineSoleEar = true;
    feed(e, 4, quiet);
    await flush();
    for (let i = 0; i < 30; i++) {
      feed(e, 10, voice);
      await flush();
    }
    feed(e, 40, quiet);
    await flush();
    expect(check).not.toHaveBeenCalled();
    expect(cloud.open).not.toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(got.utterances).toEqual([]);
    expect(got.drops.length).toBeGreaterThan(0);
    expect(got.drops.every((d) => d === "no_wake_word" || d === "too_quiet_not_you")).toBe(true);
  });
});

describe("3. an unsure hit is confirmed ON this Mac first", () => {
  it("whisper says 'woke': he wakes, and the cloud gets audio from the hit on, never before the check", async () => {
    let answer!: (r: Wake) => void;
    const { e, got, check } = makeEars({ check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(14) + 10, kind: "unsure" } });
    feed(e, 4, quiet);
    await flush();
    feed(e, 11, voice); // frames 5-15, the hit in frame 15
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    const clipFrames = ((check.mock.calls[0][0] as ArrayBuffer).byteLength - 44) / (FRAME * 2);
    expect(clipFrames).toBeLessThanOrEqual(33); // the 2 s up to the hit, not the whole line
    feed(e, 6, voice); // still talking while it's checked
    await flush();
    expect(cloud.audio).not.toHaveBeenCalled(); // held on this Mac
    expect(got.wakes).toEqual([]);
    answer("woke");
    await flush();
    expect(got.wakes).toEqual([[true, false]]);
    expect(sentFrames()[0]).toBe(15); // from the hit frame, nothing earlier
  });
  it("whisper says 'no': nothing is sent, ever", async () => {
    const { e, got, check } = makeEars({ check: async () => "no", plan: { at: sampleOf(14) + 10, kind: "unsure" } });
    feed(e, 4, quiet);
    await flush();
    feed(e, 20, voice);
    await flush();
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalled(); // (the hit's own check, then the ordinary check of the rest of the line)
    expect(got.wakes).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(got.utterances).toEqual([]);
  });
  it("whisper hears only a mishearing ('my low'): a chime, untrusted, and nothing of the line is sent", async () => {
    const { e, got } = makeEars({ check: async () => "woke_fuzzy", plan: { at: sampleOf(14) + 10, kind: "unsure" } });
    feed(e, 4, quiet);
    await flush();
    feed(e, 20, voice);
    await flush();
    feed(e, 40, quiet);
    await flush();
    expect(got.wakes).toEqual([[true, true]]);
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(got.utterances).toEqual([]);
  });
  it("the line ends before the check answers: still decided on this Mac, from the hit on only", async () => {
    let answer!: (r: Wake) => void;
    const { e, got } = makeEars({ smart: false, check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(14) + 10, kind: "unsure" } });
    feed(e, 4, quiet);
    await flush();
    feed(e, 20, voice); // frames 5-24
    await flush();
    feed(e, 40, quiet); // the line ends (whisper still thinking)
    await flush();
    expect(got.utterances).toEqual([]);
    answer("woke");
    await flush();
    expect(got.wakes).toEqual([[true, false]]);
    expect(got.utterances).toHaveLength(1);
    expect(got.utterances[0].woke).toBe(true);
    expect(got.utterances[0].frames).toBeLessThan(20 + 40 - 9); // the 10 frames before the hit stayed here
  });
});

describe("4. the engine fails or is paused: the whisper gate, exactly as before (fail closed)", () => {
  for (const [label, reply] of [
    ["fails to load", { ok: false, why: "failed" }],
    ["throws (IPC)", "reject"],
  ] as const) {
    it(`engine ${label}: logged once, whisper checks the line, nothing sent without the name`, async () => {
      const { e, got, check, engine } = makeEars({ plan: { reply: reply as Plan["reply"] } });
      feed(e, 60, voice);
      await flush();
      feed(e, 40, quiet);
      await flush();
      expect(check).toHaveBeenCalled(); // the whisper gate took over
      expect(got.debug.filter((x) => x.ev === "wake_engine_fallback")).toHaveLength(1);
      expect(cloud.audio).not.toHaveBeenCalled();
      expect(got.utterances).toEqual([]);
      const calls = engine.mock.calls.length;
      feed(e, 10, voice);
      expect(engine.mock.calls.length).toBe(calls); // off for the rest of this launch
    });
  }
  it("engine still loading: the whisper gate meanwhile (and it can still wake him)", async () => {
    const { e, got, check } = makeEars({ check: async () => "woke", plan: { reply: { ok: false, why: "loading" } } });
    feed(e, 50, voice);
    await flush();
    expect(check).toHaveBeenCalled();
    expect(got.wakes).toEqual([[false, false]]);
  });
  it("an engine that stops answering (stuck) is passed over after 2 s: whisper covers it, nothing sent", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { e, got, check } = makeEars({ plan: { reply: "hang" } });
      feed(e, 5, voice);
      vi.setSystemTime(Date.now() + 2500);
      feed(e, 50, voice);
      await flush();
      expect(got.debug.filter((x) => x.ev === "wake_engine_slow")).toHaveLength(1);
      expect(check).toHaveBeenCalled();
      expect(cloud.audio).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("paused (quiet hours), muted (Milo talking) or hands-free off: the engine hears nothing", async () => {
    const { e, engine, got } = makeEars();
    e.enginePaused = () => true;
    feed(e, 10, quiet);
    expect(engine).not.toHaveBeenCalled();
    e.enginePaused = () => false;
    e.mute(true);
    feed(e, 10, quiet);
    expect(engine).not.toHaveBeenCalled();
    e.mute(false);
    e.mode = "once";
    feed(e, 10, quiet);
    expect(engine).not.toHaveBeenCalled();
    e.mode = "always";
    feed(e, 3, quiet);
    expect(engine).toHaveBeenCalledTimes(3);
    e.mute(true); // Milo talks: it forgets what it heard
    feed(e, 1, quiet);
    expect(got.resets).toBe(1);
  });
});

describe("5. end of turn after a wake: 700 ms, or longer mid-thought", () => {
  it("the rule", () => {
    expect(afterWakeQuietMs("what's due tomorrow")).toBe(BACKSTOP_MS);
    for (const w of ["and", "so", "the", "of", "to", "um", "uh", "like"]) expect(afterWakeQuietMs(`I need help with ${w}`)).toBe(BACKSTOP_MS + MID_THOUGHT_MS);
    expect(midThought("open the doc, um...")).toBe(true);
    expect(midThought("so what's on my plate today")).toBe(false);
    expect(BACKSTOP_MS).toBe(700);
  });
  const fluxForcedAfter = async (words: string | null, wake: boolean) => {
    const { e } = makeEars(wake ? { check: async () => "woke", plan: { at: sampleOf(10) + 10 } } : {});
    if (!wake) {
      e.isAddressed = () => true; // a follow-up line (no wake): today's longer rule
    }
    feed(e, 12, voice);
    await flush();
    if (words) flux(e, { type: "update", turn: 0, text: words, confidence: 1 });
    cloud.force.mockClear();
    for (let i = 1; i <= 80; i++) {
      tick(e, quiet);
      if (cloud.force.mock.calls.length) return i * 64; // ms of quiet before the backstop asked Flux to finish
    }
    return Infinity;
  };
  it("after a wake: Flux is asked to finish after ~700 ms of quiet", async () => {
    const ms = await fluxForcedAfter("what's due tomorrow", true);
    expect(ms).toBeGreaterThanOrEqual(700);
    expect(ms).toBeLessThan(800);
  });
  it("after a wake, words ending mid-thought ('... and'): up to 1.5 s more", async () => {
    const ms = await fluxForcedAfter("can you check my essay and", true);
    expect(ms).toBeGreaterThanOrEqual(2200);
    expect(ms).toBeLessThan(2300);
  });
  it("without a wake: today's longer rule (~3.2 s)", async () => {
    const ms = await fluxForcedAfter("what's due tomorrow", false);
    expect(ms).toBeGreaterThan(3000);
  });
  it("built-in pause detection after a wake: ~700 ms of quiet ends the line (it was ~1.8 s)", async () => {
    const { e, got } = makeEars({ smart: false, check: async () => "woke", plan: { at: sampleOf(6) + 10 } });
    feed(e, 7, voice);
    await flush();
    feed(e, 20, voice);
    let i = 0;
    while (!got.debug.some((x) => x.ev === "end") && i < 60) {
      tick(e, quiet);
      i++;
    }
    await flush();
    expect(got.debug.find((x) => x.ev === "end")?.d.reason).toBe("silence_after_wake");
    expect(i * 64).toBeGreaterThanOrEqual(700);
    expect(i * 64).toBeLessThan(800);
    expect(got.utterances[0].woke).toBe(true);
  });
});

describe("6. live words only after a wake", () => {
  it("the rule (pure)", () => {
    expect(showLiveWords({ pushToTalk: false, wokeLine: true, goAheadLine: false })).toBe(true);
    expect(showLiveWords({ pushToTalk: false, wokeLine: false, goAheadLine: true })).toBe(true);
    expect(showLiveWords({ pushToTalk: true, wokeLine: false, goAheadLine: false })).toBe(true);
    expect(showLiveWords({ pushToTalk: false, wokeLine: false, goAheadLine: false })).toBe(false); // a follow-up, room talk
  });
  it("the mic marks a line opened by the name (and only that line)", async () => {
    const { e, address } = makeEars({ check: async () => "woke", plan: { at: sampleOf(8) + 10 } });
    feed(e, 6, voice);
    await flush();
    expect(e.wokeLine).toBe(false);
    feed(e, 3, voice);
    await flush();
    expect(e.wokeLine).toBe(true);
    flux(e, { type: "end", turn: 0, text: "hi", confidence: 1 });
    expect(e.wokeLine).toBe(false);
    address(true); // a follow-up window, no wake
    feed(e, 8, voice);
    expect(e.wokeLine).toBe(false);
  });
  it("the go-ahead window counts while its line is being said (WakeFlow.inLine)", () => {
    let now = 0;
    const wf = new WakeFlow({ now: () => now, chime() {}, listening() {}, relax() {}, trust: () => now, openWindow() {}, setTimer: () => 0, clearTimer() {} });
    expect(wf.inLine()).toBe(false);
    wf.wake(true);
    expect(wf.inLine()).toBe(true);
    now = 5000;
    wf.lineStarted();
    now = 12000; // window over, the request still being said
    expect(wf.inLine()).toBe(true);
    wf.takeLine();
    expect(wf.inLine()).toBe(false);
  });
  it("quiet hours (pure, crosses midnight)", () => {
    expect(inQuietHours({ quiet: true, quietFrom: 23, quietTo: 8, hour: 2 })).toBe(true);
    expect(inQuietHours({ quiet: true, quietFrom: 23, quietTo: 8, hour: 12 })).toBe(false);
    expect(inQuietHours({ quiet: false, quietFrom: 23, quietTo: 8, hour: 2 })).toBe(false);
  });
});

describe("7. the engine's word alone is never trust (review, Dec 4 2026)", () => {
  const flow = () => {
    let now = 1000;
    const calls = { trust: 0, windows: [] as number[], chimes: 0 };
    const wf = new WakeFlow({ now: () => now, chime: () => void calls.chimes++, listening() {}, relax() {}, trust: () => (calls.trust++, now), openWindow: (ms) => void calls.windows.push(ms), setTimer: () => 0, clearTimer() {} });
    return { wf, calls, tick: (ms: number) => (now += ms) };
  };
  it("a strict hit is an UNPROVEN wake: chime at once; proven only when whisper hears the exact name", async () => {
    let answer!: (r: Wake) => void;
    const { e, got } = makeEars({ check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(8) + 500 } });
    feed(e, 12, voice);
    await flush();
    expect(got.wakes).toEqual([[true, false]]); // the chime didn't wait for whisper
    expect(got.unproven).toBe(1);
    expect(got.proven).toBe(0);
    answer("woke_alone");
    await flush();
    expect(got.proven).toBe(1);
  });
  for (const r of ["no", "woke_fuzzy", "busy", "unavailable"] as Wake[]) {
    it(`whisper answers '${r}': never proven`, async () => {
      const { e, got } = makeEars({ check: async () => r, plan: { at: sampleOf(8) + 500 } });
      feed(e, 12, voice);
      await flush();
      expect(got.unproven).toBe(1);
      expect(got.proven).toBe(0);
      expect(got.refused).toBe(1); // every kind of non-confirmation relaxes him (and nothing was sent)
      expect(cloud.audio).not.toHaveBeenCalled();
    });
  }
  it("WakeFlow: whisper heard no name at all behind an unproven wake: the window closes at once (not 8 s of the room)", () => {
    const { wf, tick } = flow();
    wf.wake(true, false, true);
    tick(1200);
    wf.refuse();
    expect(wf.open()).toBe(false);
    expect(wf.takeLine()).toBe(false);
  });
  it("WakeFlow: ...even while a line is being said in it (the mic throws that line away itself); a proven wake is never refused", () => {
    const a = flow();
    a.wf.wake(true, false, true);
    a.wf.lineStarted();
    a.wf.refuse();
    expect(a.wf.open()).toBe(false);
    expect(a.wf.takeLine()).toBe(false); // nothing goes through on a refused wake
    const b = flow();
    b.wf.wake(true, false, true);
    b.wf.lineStarted(); // (the tail of the false wake itself)
    b.wf.refuse();
    b.wf.lineDropped();
    expect(b.wf.open()).toBe(false);
    const c = flow();
    c.wf.wake(true); // a proven wake is never refused
    c.wf.refuse();
    expect(c.wf.open()).toBe(true);
  });
  it("an unsure hit that whisper confirmed first is a proven wake from the start", async () => {
    const { e, got } = makeEars({ check: async () => "woke", plan: { at: sampleOf(14) + 10, kind: "unsure" } });
    feed(e, 4, quiet);
    await flush();
    feed(e, 14, voice);
    await flush();
    expect(got.wakes).toEqual([[true, false]]);
    expect(got.unproven).toBe(0);
  });
  it("WakeFlow: an unproven wake chimes and holds one go-ahead line, but gives no trust and no follow window", () => {
    const { wf, calls } = flow();
    wf.wake(true, false, true);
    expect(calls.chimes).toBe(1);
    expect(wf.open()).toBe(true); // the request can be said
    expect(calls.trust).toBe(0);
    expect(calls.windows).toEqual([]);
  });
  it("WakeFlow: proven() gives the trust and the follow window for what is left of the 8 s, once", () => {
    const { wf, calls, tick } = flow();
    wf.wake(true, false, true);
    tick(1500);
    wf.proven();
    expect(calls.trust).toBe(1);
    expect(calls.windows).toEqual([6500]);
    wf.proven();
    expect(calls.trust).toBe(1);
  });
  it("WakeFlow: proven() after the window was used, closed or ran out does nothing; and it never upgrades a guess", () => {
    const a = flow();
    a.wf.wake(true, false, true);
    a.wf.takeLine(); // the request already went through, untrusted
    a.wf.proven();
    expect(a.calls.trust).toBe(0);
    const b = flow();
    b.wf.wake(true, false, true);
    b.wf.cancel(); // muted / mic off
    b.wf.proven();
    expect(b.calls.trust).toBe(0);
    const c = flow();
    c.wf.wake(true, false, true);
    c.tick(9000);
    c.wf.proven();
    expect(c.calls.trust).toBe(0);
    const d = flow();
    d.wf.wake(true, true); // a misheard name
    d.wf.proven();
    expect(d.calls.trust).toBe(0);
    expect(d.calls.windows).toEqual([]);
  });
  it("a card waiting for the student's OK: the engine hearing 'Milo' in the line is NOT enough, whisper decides", async () => {
    const { e, got, address, check } = makeEars({ smart: false, check: async () => "no", plan: { at: sampleOf(10) + 10 } });
    address(true); // a follow-up window: the line is for Milo, no gate
    e.needCheck = () => true; // a card is up
    feed(e, 4, quiet);
    await flush();
    feed(e, 20, voice); // "... go" with a strict (false) hit in the middle
    await flush();
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    expect(got.utterances).toHaveLength(1);
    expect(got.utterances[0].woke).toBe(false); // can't confirm the card
  });
  it("the frame that holds the hit: its samples before the hit are blanked before anything is sent", async () => {
    const { e } = makeEars({ check: async () => "woke", plan: { at: sampleOf(8) + 500 } });
    feed(e, 12, voice);
    await flush();
    const first = new Int16Array(cloud.audio.mock.calls[0][0] as ArrayBuffer);
    expect(Array.from(first.subarray(0, 500)).every((x) => x === 0)).toBe(true);
    expect(first.subarray(500).some((x) => x !== 0)).toBe(true);
    expect(sentFrames()[0]).toBe(9);
  });
  it("an answer from before Milo spoke (mute, then unmute) never wakes him", async () => {
    let reply!: (r: EngineReply) => void;
    const { e, got, engine } = makeEars();
    feed(e, 6, quiet);
    await flush();
    engine.mockImplementationOnce(() => new Promise<EngineReply>((r) => (reply = r))); // the frame with the (soft) name: its answer is slow
    tick(e, quiet);
    e.mute(true); // Milo starts a line of his own
    e.mute(false);
    feed(e, 3, quiet);
    reply({ ok: true, hit: { kind: "strict", score: 0.99, at: sampleOf(6) + 10, firedAt: sampleOf(6) + 900 } });
    await flush();
    expect(got.wakes).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("an answer from before a mode change never wakes him", async () => {
    let reply!: (r: EngineReply) => void;
    const { e, got, engine } = makeEars();
    (e as unknown as { open: () => Promise<void> }).open = async () => {};
    feed(e, 6, voice);
    await flush();
    engine.mockImplementationOnce(() => new Promise<EngineReply>((r) => (reply = r)));
    tick(e, voice);
    await e.setMode("always");
    feed(e, 3, voice);
    reply({ ok: true, hit: { kind: "strict", score: 0.99, at: sampleOf(6) + 10, firedAt: sampleOf(6) + 900 } });
    await flush();
    expect(got.wakes).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("an answer more than 2 s late is about a moment that has passed: no wake, logged once (a label)", async () => {
    let reply!: (r: EngineReply) => void;
    const { e, got, engine } = makeEars();
    feed(e, 6, quiet);
    await flush();
    engine.mockImplementationOnce(() => new Promise<EngineReply>((r) => (reply = r)));
    tick(e, quiet);
    feed(e, 40, quiet); // 2.5 s go by
    reply({ ok: true, hit: { kind: "strict", score: 0.99, at: sampleOf(6) + 10, firedAt: sampleOf(6) + 900 } });
    await flush();
    expect(got.wakes).toEqual([]);
    expect(got.debug.filter((x) => x.ev === "wake_engine_late")).toHaveLength(1);
  });
  it("a line that began while the engine was still starting up (right after Milo spoke) is checked by whisper too", async () => {
    const { e, got, check } = makeEars({ check: async () => "woke" });
    e.engineSoleEar = true; // (even when the engine's silence may drop lines)
    feed(e, 4, quiet);
    await flush();
    e.mute(true);
    feed(e, 20, quiet);
    e.mute(false); // he stops talking; the engine starts over and needs its second of sound
    feed(e, 2, voice); // "Milo ..." said at once
    await flush(); // (the engine is answering again, but it has not heard a full second yet)
    feed(e, 48, voice);
    await flush();
    expect(check).toHaveBeenCalled(); // not dropped on the engine's silence alone
    expect(got.wakes).toEqual([[false, false]]);
  });
  it("whisper just disagreed with a strict hit: for 30 s the next strict hit is checked BEFORE he wakes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const answers: Wake[] = ["no"];
      const { e, got, plan, check, address } = makeEars({ check: async () => answers.shift() ?? "no", plan: { at: sampleOf(8) + 500 } });
      feed(e, 12, voice); // "my low ..." fools the engine once
      await flush();
      expect(got.wakes).toHaveLength(1);
      flux(e, { type: "end", turn: 0, text: "score was a forty", confidence: 1 });
      await flush();
      feed(e, 60, quiet);
      await flush();
      address(false); // (the go-ahead window that wake opened is over)
      cloud.audio.mockClear();
      plan.at = sampleOf(80) + 500; // ...and again 5 s later
      let answer!: (r: Wake) => void;
      check.mockImplementationOnce(() => new Promise<Wake>((r) => (answer = r)));
      feed(e, 12, voice);
      await flush();
      expect(got.wakes).toHaveLength(1); // no second chime on the engine's word
      expect(cloud.audio).not.toHaveBeenCalled(); // and nothing sent
      answer("no");
      await flush();
      expect(got.wakes).toHaveLength(1);
      expect(cloud.audio).not.toHaveBeenCalled();
      // 30 s after whisper's last "no" to a strict hit, the engine is taken at its word again
      vi.setSystemTime(Date.now() + 31_000);
      feed(e, 20, voice); // (the held line runs on and ends)
      feed(e, 60, quiet);
      await flush();
      plan.at = (e as unknown as { sampleAt: number }).sampleAt + 8 * FRAME + 500;
      feed(e, 12, voice);
      await flush();
      expect(got.wakes).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("Milo starts talking while a strict line waits for its second opinion: the words are not delivered late", async () => {
    let answer!: (r: Wake) => void;
    const { e, got } = makeEars({ check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(8) + 500 } });
    feed(e, 12, voice);
    await flush();
    flux(e, { type: "end", turn: 0, text: "open my notes", confidence: 1 });
    e.mute(true);
    e.mute(false);
    answer("woke");
    await flush();
    expect(got.transcripts).toEqual([]);
  });
  it("refused while the line is still going, built-in pause detection: nothing is handed on", async () => {
    const { e, got } = makeEars({ smart: false, check: async () => "no", plan: { at: sampleOf(8) + 500 } });
    feed(e, 12, voice);
    await flush();
    expect(got.wakes).toHaveLength(1);
    feed(e, 8, voice);
    feed(e, 30, quiet);
    await flush();
    expect(got.utterances).toEqual([]);
    expect(got.drops).toContain("after_name");
  });
  for (const r of ["no", "woke_fuzzy"] as Wake[]) {
    it(`the line ended before whisper answered '${r}': its words are dropped, never delivered`, async () => {
      let answer!: (r: Wake) => void;
      const { e, got } = makeEars({ check: () => new Promise<Wake>((res) => (answer = res)), plan: { at: sampleOf(8) + 500 } });
      feed(e, 12, voice);
      await flush();
      flux(e, { type: "end", turn: 0, text: "score was a forty", confidence: 1 });
      await flush();
      answer(r);
      await flush();
      expect(got.transcripts).toEqual([]);
      const b = makeEars({ smart: false, check: () => new Promise<Wake>((res) => (answer = res)), plan: { at: sampleOf(8) + 500 } });
      feed(b.e, 20, voice);
      feed(b.e, 30, quiet);
      await flush();
      answer(r);
      await flush();
      expect(b.got.utterances).toEqual([]);
    });
  }
  it("whisper hears only a mishearing behind a strict hit: the rest of that line goes nowhere (as for the whisper gate's own guess)", async () => {
    const { e, got } = makeEars({ check: async () => "woke_fuzzy", plan: { at: sampleOf(8) + 500 } });
    feed(e, 12, voice);
    await flush();
    const sent = cloud.audio.mock.calls.length;
    feed(e, 10, voice);
    expect(cloud.audio.mock.calls.length).toBe(sent);
    flux(e, { type: "end", turn: 0, text: "score was a forty", confidence: 1 });
    await flush();
    expect(got.transcripts).toEqual([]);
  });
  it("'Hey Milo' alone (strict, unproven), the next line starts in its window, then whisper says 'no': that line is thrown away too", async () => {
    let answer!: (r: Wake) => void;
    const { e, got } = makeEars({ check: () => new Promise<Wake>((res) => (answer = res)), plan: { at: sampleOf(8) + 500 } });
    let inWindow = false;
    e.onWake = (alone, fuzzy, unproven) => {
      got.wakes.push([alone, !!fuzzy]);
      if (unproven) got.unproven++;
      inWindow = true;
    };
    e.isAddressed = () => inWindow;
    e.afterWake = () => inWindow;
    feed(e, 9, voice); // "Hey Milo"
    feed(e, 15, quiet);
    flux(e, { type: "end", turn: 0, text: "", confidence: 1 }); // (the name's own line ends: name only)
    await flush();
    feed(e, 10, voice); // the TV goes on, inside the window
    await flush();
    const sent = cloud.audio.mock.calls.length;
    expect(sent).toBe(0); // held on this Mac while whisper decides
    answer("no");
    inWindow = false; // (the app closes the window: WakeFlow.refuse)
    await flush();
    feed(e, 10, voice);
    expect(cloud.audio.mock.calls.length).toBe(sent);
    flux(e, { type: "end", turn: 0, text: "and now the weather", confidence: 1 });
    feed(e, 30, quiet);
    await flush();
    expect(got.transcripts).toEqual([]);
    expect(got.utterances).toEqual([]);
  });
  it("the whisper gate's own wake marks the line too (live words show without the engine)", async () => {
    const { e } = makeEars({ check: async () => "woke", plan: { reply: { ok: false, why: "loading" } } });
    feed(e, 50, voice);
    await flush();
    expect(e.wokeLine).toBe(true);
  });
});

describe("8. hold the audio: nothing leaves the Mac on an unconfirmed wake (review, Dec 4 2026, evening)", () => {
  const speechLen = (e: Ears) => (e as unknown as { speech: Float32Array[] }).speech.length;
  it("strict hit: chime at once, but no stream, no words on screen, nothing sent until whisper hears the exact name; then the held audio goes, from the hit", async () => {
    let answer!: (r: Wake) => void;
    const { e, got } = makeEars({ check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(8) + 500 } });
    feed(e, 12, voice); // "Milo, what's ..." (the hit is in frame 9)
    await flush();
    expect(got.wakes).toEqual([[true, false]]); // the chime didn't wait
    feed(e, 6, voice);
    await flush();
    silentConnectionOnly({ closed: false }); // (got ready, silent, while whisper checks)
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(e.wokeLine).toBe(false); // (live words need a woke line: none can show)
    answer("woke");
    await flush();
    expect(sentFrames()).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18]); // the held buffer, in order, from the hit
    expect(e.wokeLine).toBe(true);
    tick(e, voice);
    expect(sentFrames().at(-1)).toBe(19); // then live
  });
  it("a short request that ends before whisper answers waits for it, then goes (the only added delay)", async () => {
    let answer!: (r: Wake) => void;
    const { e, got } = makeEars({ smart: false, check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(8) + 500 } });
    feed(e, 20, voice);
    await flush();
    feed(e, 15, quiet); // ends at the 700 ms backstop
    await flush();
    expect(got.utterances).toEqual([]);
    answer("woke");
    await flush();
    expect(got.utterances).toHaveLength(1);
    expect(got.utterances[0].woke).toBe(true);
    expect(got.utterances[0].frames).toBeLessThanOrEqual(35 - 8); // from the hit frame on, nothing before it
  });
  for (const [label, check] of [
    ["rationed (busy)", async () => "busy" as Wake],
    ["missing on this Mac (unavailable)", async () => "unavailable" as Wake],
    ["erroring", async () => Promise.reject(new Error("whisper crashed"))],
    ["a mishearing", async () => "woke_fuzzy" as Wake],
  ] as [string, () => Promise<Wake>][]) {
    it(`whisper ${label}: nothing sent, nothing handed on, he relaxes, and the 30 s hold starts`, async () => {
      const { e, got } = makeEars({ check, plan: { at: sampleOf(8) + 500 } });
      feed(e, 20, voice);
      await flush();
      flux(e, { type: "end", turn: 0, text: "score was a forty", confidence: 1 });
      feed(e, 30, quiet);
      await flush();
      silentConnectionOnly({ closed: true });
      expect(cloud.audio).not.toHaveBeenCalled();
      expect(got.transcripts).toEqual([]);
      expect(got.utterances).toEqual([]);
      expect(got.refused).toBe(1);
      expect((e as unknown as { rejectedAt: number }).rejectedAt).toBeGreaterThan(Date.now() - 5000);
    });
  }
  it("no whisper on this Mac at all: the engine's hit doesn't even chime (nothing could confirm it), nothing sent", async () => {
    const { e, got } = makeEars({ plan: { at: sampleOf(8) + 500 } });
    e.wakeCheck = null;
    feed(e, 12, voice);
    await flush();
    feed(e, 8, voice);
    feed(e, 30, quiet);
    await flush();
    expect(got.wakes).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("a minute of lecture with a sound-alike every 2 s: nothing sent; one chime at most; engine confirmations capped per minute", async () => {
    const { e, got, check } = makeEars({ check: async () => "no" });
    let k = 0;
    e.wakeEngine = async (pcm, at) => {
      k++;
      return { ok: true, hit: k % 31 === 0 ? { kind: "strict", score: 0.99, at: at + 10 } : null };
    };
    for (let i = 0; i < 940; i++) {
      tick(e, voice);
      if (i % 20 === 0) await flush();
    }
    feed(e, 40, quiet);
    await flush();
    silentConnectionOnly({ closed: true, max: EARLY_OPEN_MAX_MIN });
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(got.wakes.length).toBeLessThanOrEqual(1);
    const engineAsks = got.debug.filter((x) => x.ev === "wake_engine_second").length + got.debug.filter((x) => x.ev === "wake_engine" && x.d.held).length;
    expect(engineAsks).toBeGreaterThan(0);
    expect(got.debug.some((x) => x.ev === "wake_engine_rationed")).toBe(true);
    expect(check.mock.calls.length).toBeLessThanOrEqual(24 + 6); // the gate's ration + the engine's own, never more
  });
  it("the engine's own ration is apart from the gate's: a lecture that used up the gate's checks can't starve a real 'Milo'", async () => {
    const { e, got } = makeEars({ check: async () => "woke", plan: { at: sampleOf(8) + 500 } });
    (e as unknown as { checkTimes: number[] }).checkTimes = Array(24).fill(Date.now()); // the gate's minute is used up
    feed(e, 12, voice);
    await flush();
    expect(got.wakes).toEqual([[true, false]]);
    expect(got.proven).toBe(1);
    expect(cloud.audio).toHaveBeenCalled();
  });
  it("the engine crashes mid-line: nothing sent, the whisper gate takes the line (never deaf)", async () => {
    const { e, got, plan } = makeEars({ smart: false, check: async () => "woke" });
    feed(e, 4, quiet);
    await flush();
    feed(e, 10, voice);
    await flush();
    plan.reply = { ok: false, why: "failed" };
    feed(e, 40, voice);
    await flush();
    expect(got.debug.some((x) => x.ev === "wake_engine_fallback")).toBe(true);
    expect(cloud.audio).not.toHaveBeenCalled();
    feed(e, 30, quiet);
    await flush();
    expect(got.utterances).toHaveLength(1); // whisper heard "Milo" in it
    expect(got.utterances[0].woke).toBe(true);
  });
  for (const [label, act] of [
    ["mic off / auto-pause / quit", async (e: Ears) => e.setMode("off")],
  ] as [string, (e: Ears) => Promise<void>][]) {
    it(`the held buffer is freed on ${label}: whisper's late 'woke' sends nothing`, async () => {
      let answer!: (r: Wake) => void;
      const { e, got } = makeEars({ check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(8) + 500 } });
      feed(e, 14, voice);
      await flush();
      expect(speechLen(e)).toBeGreaterThan(0);
      await act(e);
      expect(speechLen(e)).toBe(0);
      answer("woke");
      await flush();
      expect(cloud.audio).not.toHaveBeenCalled();
      expect(got.utterances).toEqual([]);
      expect(got.transcripts).toEqual([]);
    });
  }
  it("the held buffer is freed when the line ended while waiting and Milo then spoke (a mode-change-like pause)", async () => {
    let answer!: (r: Wake) => void;
    const { e, got } = makeEars({ smart: false, check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(8) + 500 } });
    feed(e, 20, voice);
    await flush();
    feed(e, 15, quiet);
    await flush();
    e.mute(true); // (Milo starts talking: the student has stopped, so mute applies)
    answer("woke");
    await flush();
    expect(got.utterances).toEqual([]);
  });
  it("unsure hit, line ended before whisper answered: not even the part of the hit's frame before the hit goes out", async () => {
    const { e } = makeEars({ smart: false, check: async () => "woke", plan: { at: sampleOf(14) + 300, kind: "unsure" } });
    const wavs: ArrayBuffer[] = [];
    let answer!: (r: Wake) => void;
    e.wakeCheck = () => new Promise<Wake>((r) => (answer = r));
    e.onUtterance = (w) => void wavs.push(w);
    feed(e, 4, quiet);
    await flush();
    feed(e, 22, voice);
    await flush();
    feed(e, 40, quiet);
    await flush();
    answer("woke");
    await flush();
    expect(wavs).toHaveLength(1);
    const pcm = new Int16Array(wavs[0].slice(44));
    expect(Array.from(pcm.subarray(0, 300)).every((x) => x === 0)).toBe(true);
    expect(pcm.subarray(300, FRAME).some((x) => x !== 0)).toBe(true);
  });
  it("whisper's own wake in a line the engine also hit (held after a refusal): the line goes on from the engine's hit, not from the window start", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { e, got, plan, check, address } = makeEars({ smart: false, plan: { at: sampleOf(8) + 500 } });
      check.mockImplementation(async () => "no");
      feed(e, 12, voice); // a false strict hit: refused, the 30 s hold starts
      await flush();
      feed(e, 8, voice);
      feed(e, 30, quiet);
      await flush();
      address(false);
      const wavs: ArrayBuffer[] = [];
      e.onUtterance = (w) => void wavs.push(w);
      // the next line: the engine hits (held: whisper first, says no), then whisper's own check of the window says "woke"
      const base = (e as unknown as { sampleAt: number }).sampleAt;
      plan.at = base + 20 * FRAME + 100;
      const answers: Wake[] = ["no", "woke"];
      check.mockImplementation(async () => answers.shift() ?? "no");
      for (let i = 0; i < 6; i++) {
        feed(e, 10, voice);
        await flush();
      }
      feed(e, 30, quiet);
      await flush();
      expect(wavs).toHaveLength(1);
      // the line started ~4 frames before the voice crossed the bar (pre-roll); it goes on only from the hit
      const frames = (wavs[0].byteLength - 44) / (FRAME * 2);
      expect(frames).toBeLessThanOrEqual(60 + 30 - 20);
      const pcm = new Int16Array(wavs[0].slice(44));
      expect(Array.from(pcm.subarray(0, 100)).every((x) => x === 0)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("9. each hit is confirmed by its own check (re-review, Dec 4 2026)", () => {
  it("hit A's line was only the name; hit B opens a new held line while A's check runs: A's 'woke' neither releases nor trusts B", async () => {
    const answers: ((r: Wake) => void)[] = [];
    const { e, got, plan, address } = makeEars({ smart: false, check: () => new Promise<Wake>((r) => answers.push(r)), plan: { at: sampleOf(8) + 500 } });
    feed(e, 10, voice); // "Milo" (hit A)
    await flush();
    feed(e, 15, quiet); // A's line ends: only the name
    await flush();
    address(false); // (no window: B is a fresh line)
    plan.at = (e as unknown as { sampleAt: number }).sampleAt + 6 * FRAME + 500;
    feed(e, 8, voice); // hit B: someone else, a sound-alike
    await flush();
    expect(answers).toHaveLength(2);
    answers[0]("woke"); // A's check says yes
    await flush();
    expect((e as unknown as { gate: string }).gate).toBe("held"); // B still waits for its own check
    expect(e.wokeLine).toBe(false);
    feed(e, 6, voice);
    feed(e, 15, quiet);
    await flush();
    expect(got.utterances).toEqual([]); // B wasn't handed on on A's word
    answers[1]("no");
    await flush();
    expect(got.utterances).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("after a mute, an old check still running doesn't hold up the next real line (it is handled normally)", async () => {
    const answers: ((r: Wake) => void)[] = [];
    const { e, address } = makeEars({ check: () => new Promise<Wake>((r) => answers.push(r)), plan: { at: sampleOf(8) + 500 } });
    feed(e, 10, voice); // a strict hit, its check still running
    await flush();
    feed(e, 15, quiet);
    flux(e, { type: "end", turn: 0, text: "", confidence: 1 });
    await flush();
    e.mute(true); // Milo talks
    e.mute(false);
    address(true); // a follow-up window the app opened
    feed(e, 8, voice); // the student's real follow-up
    await flush();
    expect(cloud.audio).toHaveBeenCalled(); // streamed at once, not held behind the stale check
    answers[0]?.("no");
    await flush();
    expect((e as unknown as { gate: string }).gate).not.toBe("discard");
  });
});

describe("10. every pause closes an unconfirmed wake's window and deletes its held audio (final check, Dec 4 2026)", () => {
  type Path = [string, (e: Ears, quiet: { on: boolean }) => Promise<void>];
  const paths: Path[] = [
    ["quiet hours begin", async (_e, q) => void (q.on = true)],
    ["mute (Milo talks), then unmute", async (e) => (e.mute(true), e.mute(false))],
    ["mic off, then on", async (e) => (await e.setMode("off"), await e.setMode("always"))],
    ["mode change", async (e) => await e.setMode("always")],
    ["auto-pause, then back", async (e) => (await e.setMode("off"), await e.setMode("always"))],
    ["push-to-talk, then back", async (e) => (await e.setMode("once"), await e.setMode("always"))],
    ["quit", async (e) => await e.setMode("off")],
  ];
  for (const [label, act] of paths) {
    it(`${label}: the next line in that window sends nothing, and the window closes`, async () => {
      const answers: ((r: Wake) => void)[] = [];
      const { e, got } = makeEars({ check: () => new Promise<Wake>((r) => answers.push(r)), plan: { at: sampleOf(8) + 500 } });
      (e as unknown as { open: () => Promise<void> }).open = async () => {};
      const q = { on: false };
      e.enginePaused = () => q.on;
      feed(e, 10, voice); // "Hey Milo": a strict hit, its check still running
      await flush();
      feed(e, 15, quiet);
      flux(e, { type: "end", turn: 0, text: "", confidence: 1 }); // (the name's own line: nothing to send)
      await flush();
      expect(got.wakes).toHaveLength(1);
      await act(e, q);
      tick(e, quiet); // (the pause takes effect on the next frame for quiet hours)
      await flush();
      expect(got.refused).toBe(1); // the unconfirmed window closes (the app relaxes him)
      cloud.audio.mockClear();
      if (e.mode === "always") {
        feed(e, 12, voice); // the TV, inside what was the window
        await flush();
      }
      answers.forEach((a) => a("no"));
      await flush();
      expect(cloud.audio).not.toHaveBeenCalled();
      expect(got.transcripts).toEqual([]);
      expect(got.utterances).toEqual([]);
    });
  }
});

describe("9. a timed line never cuts off an unconfirmed wake (integration review, Dec 5 2026)", () => {
  // the app's progress watch, wired as in App.tsx: its line is said with say(), and say() mutes the mic
  const appWatch = (e: Ears, guarded: boolean) => {
    const said: string[] = [];
    const clock = { fire: () => {} }; // the 1.5 s timer, fired by hand at the worst moment
    const w = new ProgressWatch({
      setTimer: (fn) => ((clock.fire = fn), 1),
      clearTimer: () => (clock.fire = () => {}),
      show: (line) => {
        said.push(line);
        e.mute(true); // say(): Milo talks, the mic is muted
      },
      hold: guarded ? () => !mayInterject({ wakePending: e.wakePending, midLine: e.midLine }) : undefined,
    });
    return { w, said, clock };
  };
  const stopRightAfterRequest = async (guarded: boolean) => {
    let answer!: (r: Wake) => void;
    const { e, got } = makeEars({ smart: false, check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(8) + 500 } });
    const { w, said, clock } = appWatch(e, guarded);
    w.start(() => "Reading problem 37"); // the last request is still working
    feed(e, 20, voice); // "Milo, stop"
    await flush();
    feed(e, 15, quiet); // the line ended; whisper hasn't answered yet
    await flush();
    expect(e.wakePending).toBe(true);
    clock.fire(); // the progress line's moment comes, right now
    answer("woke");
    await flush();
    return { got, said };
  };
  it("old wiring (no hold): the progress line mutes the mic and 'Milo, stop' is thrown away", async () => {
    const { got, said } = await stopRightAfterRequest(false);
    expect(said).toEqual(["Reading problem 37"]);
    expect(got.utterances).toEqual([]);
  });
  it("'Milo, stop' right after a request is not lost: the progress line is skipped while the wake is checked", async () => {
    const { got, said } = await stopRightAfterRequest(true);
    expect(said).toEqual([]);
    expect(got.utterances).toHaveLength(1);
    expect(got.utterances[0].woke).toBe(true);
  });
  it("wakePending is true only while whisper is checking a strict hit", async () => {
    let answer!: (r: Wake) => void;
    const { e } = makeEars({ smart: false, check: () => new Promise<Wake>((r) => (answer = r)), plan: { at: sampleOf(8) + 500 } });
    expect(e.wakePending).toBe(false);
    feed(e, 12, voice);
    await flush();
    expect(e.wakePending).toBe(true);
    answer("no");
    await flush();
    expect(e.wakePending).toBe(false);
  });
  it("midLine: a line for Milo being said counts; room talk with no wake does not", async () => {
    const { e, address } = makeEars({ smart: false, check: async () => "no" });
    feed(e, 4, quiet);
    feed(e, 8, voice); // someone else talking, no wake
    await flush();
    expect(e.midLine).toBe(false);
    feed(e, 30, quiet);
    await flush();
    address(true); // a follow-up window: this line is for Milo
    feed(e, 8, voice);
    await flush();
    expect(e.midLine).toBe(true);
    feed(e, 40, quiet);
    await flush();
    expect(e.midLine).toBe(false);
  });
});

describe("Dec 7: a probable 'Milo' shows he's listening at once (look only, nothing sent)", () => {
  // Jake's real scores: 0.78 and 0.975 ("unsure", under the 0.98 bar), so for the ~2.3 s check he showed nothing.
  for (const [score, want] of [[0.78, 1], [0.975, 1], [0.5, 1], [0.2, 0], [0.078, 0]] as const) {
    it(`an unsure hit at ${score}: ${want ? "he looks like he's listening" : "nothing (room noise)"}, and nothing leaves the Mac`, async () => {
      const answers: ((r: Wake) => void)[] = [];
      const { e, got } = makeEars({ check: () => new Promise<Wake>((r) => answers.push(r)), plan: { at: sampleOf(8) + 500, kind: "unsure", score } });
      const maybe: number[] = [];
      e.onMaybeName = (s) => void maybe.push(s);
      feed(e, 10, voice);
      await flush();
      expect(maybe).toHaveLength(want);
      expect(got.wakes).toEqual([]); // no wake, no chime until the check says yes
      expect(cloud.audio).not.toHaveBeenCalled();
    });
  }
  it("a strict hit wakes as before (no 'maybe' needed)", async () => {
    const { e, got } = makeEars({ check: () => new Promise<Wake>(() => {}), plan: { at: sampleOf(8) + 500, kind: "strict" } });
    const maybe: number[] = [];
    e.onMaybeName = (s) => void maybe.push(s);
    feed(e, 10, voice);
    await flush();
    expect(maybe).toEqual([]);
    expect(got.wakes).toHaveLength(1);
  });
});
