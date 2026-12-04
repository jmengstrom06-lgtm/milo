// Dec 4 2026, Jake's real session: "Hey Milo" said alone was thrown away (too_short, 14+ times), "Milo" later in
// a line was never heard (only the first ~3 s were checked; ~25 "no" in a row), a quiet line with "Milo" in it
// was dropped as too_quiet_not_you, and "transcribe_timeout" fired 12 s after every line.
// The mic (src/renderer/ears.ts) with a fake mic, a fake on-device check and a fake cloud: $0, no audio files.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const bbLog = vi.fn();
vi.mock("../src/main/blackbox", () => ({ log: (...a: unknown[]) => bbLog(...a) }));
vi.mock("../src/main/account", () => ({ account: () => ({ signedIn: false }), backend: async () => null }));
vi.mock("../src/main/limiter", () => ({ limited: (_n: number, f: () => unknown) => f() }));

import { Ears, WAKE_HEAD } from "../src/renderer/ears";
import { checkWake } from "../src/main/wakeGate";
import { transcribe } from "../src/main/ears";
import type { LocalEars } from "../src/main/whisper";

type Wake = "woke" | "woke_alone" | "woke_fuzzy" | "no" | "unavailable" | "busy";
const FRAME = 1024;
const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const voice = tone(0.2);
const quiet = () => new Float32Array(FRAME);
const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
  }
};
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

function makeEars(check: (wav: ArrayBuffer) => Promise<Wake>, o: { smart?: boolean; onWake?: () => void } = {}) {
  const e = new Ears();
  e.setSmart(o.smart ?? true);
  e.mode = "always";
  const got = { fuzzy: [] as boolean[], wavs: [] as number[], utterances: [] as boolean[], transcripts: [] as { text: string; woke: boolean }[], wakes: [] as boolean[], drops: [] as string[], debug: [] as { ev: string; d: Record<string, unknown> }[] };
  let addressed = false;
  e.isAddressed = () => addressed;
  e.onDebug = (ev, d) => void got.debug.push({ ev, d });
  const frames = (w: ArrayBuffer) => (w.byteLength - 44) / (FRAME * 2);
  e.onUtterance = (w, _p, _f, heardWake) => {
    got.wavs.push(frames(w));
    got.utterances.push(!!heardWake);
  };
  e.onTranscript = ((t: string, _p: boolean, _f: boolean, w: ArrayBuffer, heardWake?: boolean) => {
    got.wavs.push(frames(w));
    got.transcripts.push({ text: t, woke: !!heardWake });
  }) as Ears["onTranscript"];
  (e as unknown as { onWake: (alone: boolean, fuzzy?: boolean) => void }).onWake = (alone, fuzzy) => {
    got.wakes.push(alone);
    got.fuzzy.push(!!fuzzy);
    if (o.onWake) o.onWake();
  };
  (e as unknown as { onDropped: (d: { why: string }) => void }).onDropped = (d) => void got.drops.push(d.why);
  e.wakeCheck = check as Ears["wakeCheck"];
  return { e, got, address: (on: boolean) => (addressed = on) };
}
const nothingLeftTheMac = () => {
  expect(cloud.open).not.toHaveBeenCalled();
  expect(cloud.audio).not.toHaveBeenCalled();
};

beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  store.clear();
  bbLog.mockClear();
});

describe('1. "Hey Milo" said alone (short) wakes him; a cough does not', () => {
  it("a short voiced sound (~0.5 s, the log's voiced 0.19 s) is checked on this Mac, wakes him, and never leaves the Mac", async () => {
    const check = vi.fn(async () => "woke_alone" as Wake);
    const { e, got } = makeEars(check);
    feed(e, 7, voice); // 4 frames start the recording + 3 voiced (0.19 s): "Hey Milo"
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    expect(got.wakes).toEqual([true]); // woke, alone
    expect(got.utterances).toHaveLength(0); // nothing to transcribe: no cloud at all
    expect(got.transcripts).toHaveLength(0);
    expect(got.debug.filter((x) => x.ev === "dropped")).toHaveLength(0);
    nothingLeftTheMac();
  });
  it("he wakes at the first pause, without waiting out the ~1.8 s end-of-line silence", async () => {
    const check = vi.fn(async () => "woke_alone" as Wake);
    const { e, got } = makeEars(check);
    feed(e, 8, voice);
    feed(e, 6, quiet); // ~0.4 s of quiet: checked now
    expect(check).toHaveBeenCalledTimes(1);
    await flush();
    expect(got.wakes).toEqual([true]);
  });
  it("the next line inside the go-ahead window needs no 'Milo': it streams and goes straight through", async () => {
    const check = vi.fn(async () => "woke_alone" as Wake);
    const { e, got, address } = makeEars(check);
    feed(e, 8, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.wakes).toEqual([true]);
    address(true); // the app opened the 8 s window (WakeFlow: tests/listenFlow.test.ts)
    check.mockClear();
    feed(e, 20, voice); // "what's due tomorrow"
    expect(check).not.toHaveBeenCalled(); // no wake check: the wake word was just heard on this Mac
    expect(cloud.open).toHaveBeenCalledTimes(1);
    (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ type: "end", turn: 0, text: "what's due tomorrow", confidence: 1 });
    expect(got.transcripts.map((t) => t.text)).toEqual(["what's due tomorrow"]);
  });
  it("a short sound that isn't 'Milo' is dropped on this Mac", async () => {
    const check = vi.fn(async () => "no" as Wake);
    const { e, got } = makeEars(check);
    feed(e, 8, voice);
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    expect(got.wakes).toHaveLength(0);
    expect(got.utterances).toHaveLength(0);
    expect(got.drops).toEqual(["too_short"]);
    nothingLeftTheMac();
  });
  it("a cough or a click (a burst, no voice after it) is not even checked, and never wakes him", async () => {
    const check = vi.fn(async () => "woke_alone" as Wake); // even if the checker would say yes
    const { e, got } = makeEars(check);
    feed(e, 5, voice); // ~0.3 s burst
    feed(e, 40, quiet);
    feed(e, 2, voice); // a click: never starts a recording
    feed(e, 40, quiet);
    await flush();
    expect(check).not.toHaveBeenCalled();
    expect(got.wakes).toHaveLength(0);
    expect(got.utterances).toHaveLength(0);
    nothingLeftTheMac();
  });
  it('short but with a request ("Milo, stop"): handed on as a wake-word line, not swallowed as a bare wake', async () => {
    const { e, got } = makeEars(async () => "woke");
    feed(e, 9, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.wakes).toEqual([false]);
    expect(got.utterances).toEqual([true]);
  });
});

describe("2. 'Milo' anywhere in the line; too quiet never drops a line that woke", () => {
  it("the wake word late in a long line is found (later windows, all on this Mac), and only then may it stream", async () => {
    let n = 0;
    const check = vi.fn(async () => (++n >= 3 ? "woke" : "no") as Wake); // "Milo" ~8 s in
    const { e, got } = makeEars(check);
    for (let i = 0; i < 16; i++) {
      feed(e, 10, voice);
      if (n < 3) nothingLeftTheMac(); // every frame before the wake word stayed here
      await flush();
    }
    expect(check).toHaveBeenCalledTimes(3);
    expect(got.wakes).toEqual([false]);
    expect(cloud.open).toHaveBeenCalledTimes(1);
    (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ type: "end", turn: 0, text: "so anyway Milo what's due", confidence: 1 });
    expect(got.transcripts).toEqual([{ text: "so anyway Milo what's due", woke: true }]);
    // the first check is the first ~3 s; later ones start ~1 s back so "Milo" on a seam isn't cut in half
    const sizes = check.mock.calls.map((c) => ((c[0] as ArrayBuffer).byteLength - 44) / (FRAME * 2));
    expect(sizes[0]).toBe(WAKE_HEAD);
    expect(sizes[1]).toBeGreaterThan(WAKE_HEAD);
  });
  it("'Milo' at the very end of a line (after the last window) is found by the final check", async () => {
    let n = 0;
    const check = vi.fn(async () => (++n >= 2 ? "woke" : "no") as Wake);
    const { e, got } = makeEars(check, { smart: false });
    feed(e, WAKE_HEAD + 5, voice); // head checked: no
    await flush();
    feed(e, 20, voice); // "... right, Milo?" (less than a whole new window)
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalledTimes(2);
    expect(got.utterances).toEqual([true]);
  });
  it("it stays fast: one check at a time, at most 8 for the longest line (20 s)", async () => {
    let running = 0;
    let most = 0;
    const check = vi.fn(async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 0));
      running--;
      return "no" as Wake;
    });
    const { e, got } = makeEars(check);
    for (let i = 0; i < 30; i++) {
      feed(e, 10, voice);
      await flush();
    }
    feed(e, 40, quiet);
    await flush();
    expect(most).toBe(1);
    expect(check.mock.calls.length).toBeGreaterThanOrEqual(5);
    expect(check.mock.calls.length).toBeLessThanOrEqual(8);
    expect(got.drops).toEqual(["no_wake_word"]);
    nothingLeftTheMac();
  });
  const quietLine = (e: Ears) => {
    feed(e, 6, voice); // starts at the student's level...
    feed(e, 34, tone(0.05)); // ...then well under it: "too quiet, not you"
    feed(e, 40, quiet);
  };
  it("too_quiet_not_you never drops a line that had a wake hit", async () => {
    store.set("milo.userLevelV", "2");
    store.set("milo.userLevel", "0.12");
    const { e, got } = makeEars(async () => "woke", { smart: false });
    quietLine(e);
    await flush();
    expect(got.debug.filter((x) => x.ev === "dropped")).toHaveLength(0);
    expect(got.utterances).toEqual([true]);
  });
  it("the same quiet line without 'Milo' is still dropped as too quiet", async () => {
    store.set("milo.userLevelV", "2");
    store.set("milo.userLevel", "0.12");
    const { e, got } = makeEars(async () => "no", { smart: false });
    quietLine(e);
    await flush();
    expect(got.drops).toEqual(["too_quiet_not_you"]);
    expect(got.utterances).toHaveLength(0);
  });
});

describe("privacy: without the wake word nothing goes to the cloud, on the new paths too", () => {
  it("short sounds, long lines checked window by window, and a failing check: no stream, no audio, no line handed on", async () => {
    const seen: ArrayBuffer[] = [];
    const answers: (Wake | Error)[] = ["no", "no", "unavailable", new Error("whisper crashed")];
    for (const a of answers) {
      const check = vi.fn(async (wav: ArrayBuffer) => {
        seen.push(wav);
        if (a instanceof Error) throw a;
        return a;
      });
      const { e, got } = makeEars(check);
      feed(e, 8, voice); // the new short path
      feed(e, 40, quiet);
      await flush();
      for (let i = 0; i < 30; i++) {
        feed(e, 10, voice); // the new later-window path
        await flush();
      }
      feed(e, 40, quiet);
      await flush();
      expect(check.mock.calls.length).toBeGreaterThan(1);
      expect(got.wakes).toHaveLength(0);
      expect(got.utterances).toHaveLength(0);
      expect(got.transcripts).toHaveLength(0);
      nothingLeftTheMac();
      for (const x of got.debug) expect(Object.keys(x.d)).not.toContain("text"); // never the words
    }
    expect(seen.length).toBeGreaterThan(8); // the audio only ever went to the on-device checker
  });
  it("the on-device checker: 'Hey Milo' alone -> woke_alone, with a request -> woke, room talk -> no; never the words in the log", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wake-listen-"));
    const log = vi.fn();
    const local = (text: string): LocalEars => ({ ready: () => true, prepare: () => {}, run: async () => text });
    const wav = Buffer.alloc(44 + 16000);
    try {
      for (const t of ["Hey Milo.", "Milo", "Milo? Milo!"]) expect(await checkWake(wav, { local: local(t), tmpDir: tmp, log }), t).toBe("woke_alone");
      for (const t of ["hey, mylo!", "Okay my lo", " Hey, my low."]) expect(await checkWake(wav, { local: local(t), tmpDir: tmp, log }), t).toBe("woke_fuzzy");
      for (const t of ["Milo, stop.", "Hey Milo what's due", "so Milo can you look"]) expect(await checkWake(wav, { local: local(t), tmpDir: tmp, log }), t).toBe("woke");
      for (const t of ["(coughing)", "", "my low grade", "we went a mile or so", "Hey Mila.", "so mylo can you look"]) expect(await checkWake(wav, { local: local(t), tmpDir: tmp, log }), t).toBe("no");
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/due|stop|grade|mile|look/i);
      expect(fs.readdirSync(tmp)).toEqual([]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("3. transcribe_timeout: only when a transcription really takes 12 s", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.DEEPGRAM_API_KEY = "test-not-a-key";
  });
  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = realFetch;
    delete process.env.DEEPGRAM_API_KEY;
  });
  const timeouts = () => bbLog.mock.calls.filter((c) => c[1] === "transcribe_timeout");
  it("a normal line (heard in a second): no transcribe_timeout, even 12 s later", async () => {
    globalThis.fetch = (async () => {
      await new Promise((r) => setTimeout(r, 1000));
      return new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: "Milo, help me with this." }] }] } }), { status: 200 });
    }) as typeof fetch;
    const p = transcribe(new ArrayBuffer(64));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toEqual({ ok: true, text: "Milo, help me with this." });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(timeouts()).toHaveLength(0);
  });
  it("a transcription that hangs still gives up at 12 s (once)", async () => {
    globalThis.fetch = (() => new Promise(() => {})) as typeof fetch;
    const p = transcribe(new ArrayBuffer(64));
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await p).toEqual({ ok: false, text: "busy" });
    expect(timeouts()).toHaveLength(1);
  });
});

// ---- review fixes (Dec 4) ----
// (in these tests a line starts on the first frame fed, so the line's frame count = the frames fed)
const OVERLAP = 16; // WAKE_OVERLAP
const sizes = (check: { mock: { calls: unknown[][] } }) => check.mock.calls.map((c) => ((c[0] as ArrayBuffer).byteLength - 44) / (FRAME * 2));
const flux = (e: Ears, x: Record<string, unknown>) => (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ turn: 0, confidence: 1, ...x });

describe("privacy: a late wake hands on only the audio from the window that heard it", () => {
  it("wake in window 1: the line from its start (nothing came before it)", async () => {
    const check = vi.fn(async () => "woke" as Wake);
    const { e, got } = makeEars(check);
    feed(e, 50, voice); // head check at WAKE_HEAD frames
    await flush();
    expect(cloud.audio).toHaveBeenCalledTimes(50); // every frame of the line so far, once
    flux(e, { type: "end", text: "Milo what's due" });
    expect(got.wavs).toEqual([50]);
  });
  it("wake in window 3 (~8 s in): the cloud gets window 3 onward, never the ~6 s of talk before it", async () => {
    let n = 0;
    const check = vi.fn(async () => (++n >= 3 ? "woke" : "no") as Wake);
    const { e, got } = makeEars(check);
    let fed = 0;
    while (n < 3) {
      feed(e, 1, voice);
      fed++;
      await flush();
    }
    const total = fed; // frames in the line when the wake word was confirmed
    const [w1, w2, w3] = sizes(check);
    expect(w1).toBe(WAKE_HEAD);
    const window3Start = w1 + (w2 - OVERLAP) - OVERLAP;
    expect(window3Start).toBeGreaterThan(70); // ~4.5 s+ of earlier talk exists...
    expect(w3).toBe(total - window3Start);
    expect(cloud.audio).toHaveBeenCalledTimes(total - window3Start); // ...and none of it was streamed
    feed(e, 10, voice);
    flux(e, { type: "end", text: "Milo what's due" });
    expect(got.wavs).toEqual([total - window3Start + 10]); // nor handed on as a recording (the debug clip, the log)
  });
  it("wake in the tail (found by the last check): the recording handed on starts at the tail", async () => {
    let n = 0;
    const check = vi.fn(async () => (++n >= 2 ? "woke" : "no") as Wake);
    const { e, got } = makeEars(check, { smart: false });
    feed(e, WAKE_HEAD + 5, voice);
    await flush();
    feed(e, 10, voice);
    feed(e, 40, quiet);
    await flush();
    const total = WAKE_HEAD + 5 + 10 + 28; // the line ends after 28 quiet frames
    const tailStart = WAKE_HEAD - OVERLAP;
    expect(sizes(check)).toEqual([WAKE_HEAD, total - tailStart]);
    expect(got.utterances).toEqual([true]);
    expect(got.wavs).toEqual([total - tailStart]);
    nothingLeftTheMac(); // (no stream at all here; the recording goes to the app, which sends it to be transcribed)
  });
  const nameThenMore = async (answer: Wake, appOpensWindow: boolean) => {
    const check = vi.fn(async () => answer);
    const x = makeEars(check, { onWake: () => x.address(appOpensWindow) }); // the app opens its window on the wake (or doesn't)
    feed(x.e, 8, voice); // "My low" / "Hey Milo"
    feed(x.e, 6, quiet); // the pause: checked now (13 frames)
    feed(x.e, 10, voice); // "...score was a 40" / "...what's due": they keep talking before the answer is back
    await flush();
    feed(x.e, 20, voice);
    return { ...x, check };
  };
  it("a MISHEARD name then more talk ('My low... score was a 40'): he may chime, but nothing of that line is sent", async () => {
    const { e, got, check } = await nameThenMore("woke_fuzzy", true);
    expect(sizes(check)).toEqual([13]);
    expect(got.wakes).toEqual([true]);
    expect(got.fuzzy).toEqual([true]); // the app is told it was only a guess (no trust: tests/listenFlow.test.ts)
    feed(e, 40, quiet);
    await flush();
    nothingLeftTheMac(); // zero cloud audio for that line, even though the window is open
    expect(got.utterances).toHaveLength(0);
    expect(got.transcripts).toHaveLength(0);
    expect(got.drops).toEqual(["after_name"]);
    expect(check).toHaveBeenCalledTimes(1); // and no more checks on it either
    // the NEXT line is the go-ahead line
    feed(e, 10, voice);
    expect(cloud.open).toHaveBeenCalledTimes(1);
    expect(cloud.audio).toHaveBeenCalledTimes(8 + 10); // its own frames plus the quiet just before it (pre-roll), none of the dropped line
  });
  it("a misheard name at the end of the check (the line ended first): the rest is not handed on either", async () => {
    let say: (r: Wake) => void = () => {};
    const check = vi.fn(() => new Promise<Wake>((r) => (say = r)));
    const x = makeEars(check, { smart: false, onWake: () => x.address(true) });
    feed(x.e, 8, voice);
    feed(x.e, 6, quiet);
    feed(x.e, 12, voice);
    feed(x.e, 40, quiet); // the line ends while the first check is still running
    say("woke_fuzzy");
    await flush();
    expect(x.got.wakes).toEqual([true]);
    expect(x.got.utterances).toHaveLength(0);
    nothingLeftTheMac();
  });
  it("the EXACT name then more talk ('Hey Milo... what's due'): the rest is kept, from after the name's window", async () => {
    const { e, got } = await nameThenMore("woke_alone", true);
    expect(got.fuzzy).toEqual([false]);
    expect(cloud.audio).toHaveBeenCalledTimes(1 + 10 + 20); // only the part after the checked window
    flux(e, { type: "end", text: "what's due tomorrow" });
    expect(got.transcripts).toEqual([{ text: "what's due tomorrow", woke: false }]);
    expect(got.wavs).toEqual([31]);
  });
  it("...but only if the app really opened the window: otherwise the rest stays on the Mac", async () => {
    const { e, got } = await nameThenMore("woke_alone", false);
    expect(got.wakes).toEqual([true]);
    feed(e, 40, quiet);
    await flush();
    nothingLeftTheMac();
    expect(got.utterances).toHaveLength(0);
    expect(got.drops).toEqual(["after_name"]);
  });
});

describe("a card waiting for the student's OK: 'Milo, go' inside an open window confirms, nothing else does", () => {
  const lineInWindow = async (answer: Wake, text: string, smart = true) => {
    const check = vi.fn(async () => answer);
    const x = makeEars(check, { smart });
    x.address(true); // a window is open: the line isn't gated
    (x.e as unknown as { needCheck: () => boolean }).needCheck = () => true; // the card needs an OK
    feed(x.e, 12, voice);
    if (smart) flux(x.e, { type: "end", text });
    else feed(x.e, 40, quiet);
    await flush();
    return { ...x, check };
  };
  it("'Milo, go': checked on this Mac, comes through as a wake-word line", async () => {
    const a = await lineInWindow("woke", "Milo, go");
    expect(a.check).toHaveBeenCalledTimes(1);
    expect(a.got.transcripts).toEqual([{ text: "Milo, go", woke: true }]);
    const b = await lineInWindow("woke", "", false);
    expect(b.got.utterances).toEqual([true]);
  });
  it("'go' alone, or a misheard 'my low, go': comes through as an ordinary line (the app refuses it as an OK)", async () => {
    for (const r of ["no", "woke_fuzzy", "busy", "unavailable"] as Wake[]) {
      const a = await lineInWindow(r, "go");
      expect(a.got.transcripts, r).toEqual([{ text: "go", woke: false }]);
      const b = await lineInWindow(r, "", false);
      expect(b.got.utterances, r).toEqual([false]);
    }
  });
  it("a line that Flux itself starts (the stream was already open): 'Milo, go' confirms there too", async () => {
    for (const [answer, woke] of [["woke", true], ["no", false], ["woke_fuzzy", false]] as [Wake, boolean][]) {
      const check = vi.fn(async () => answer);
      const x = makeEars(check);
      x.address(true);
      feed(x.e, 12, voice); // an earlier line in the window opens the stream
      flux(x.e, { type: "end", text: "look at question 4" });
      (x.e as unknown as { needCheck: () => boolean }).needCheck = () => true; // its card now needs an OK
      feed(x.e, 3, quiet);
      flux(x.e, { type: "start" }); // Flux hears the next line before the mic's own detector does
      feed(x.e, 6, tone(0.02));
      flux(x.e, { type: "end", text: "Milo, go" });
      await flush();
      expect(check, answer).toHaveBeenCalledTimes(1);
      expect(x.got.transcripts.at(-1), answer).toEqual({ text: "Milo, go", woke });
    }
  });
  it("no card waiting: lines in a window are not checked (no delay)", async () => {
    const check = vi.fn(async () => "woke" as Wake);
    const x = makeEars(check);
    x.address(true);
    feed(x.e, 12, voice);
    flux(x.e, { type: "end", text: "what's due" });
    expect(check).not.toHaveBeenCalled();
    expect(x.got.transcripts).toEqual([{ text: "what's due", woke: false }]);
  });
});

describe("the on-device checks are rationed, and a check that never ran covers nothing", () => {
  it("a busy check doesn't advance what counts as checked: the next check still covers that audio", async () => {
    const answers: Wake[] = ["busy", "woke"];
    const check = vi.fn(async () => answers.shift() ?? ("no" as Wake));
    const { e, got } = makeEars(check, { smart: false });
    feed(e, WAKE_HEAD + 30, voice);
    await flush();
    feed(e, 40, voice);
    feed(e, 40, quiet);
    await flush();
    const s = sizes(check);
    expect(s[0]).toBe(WAKE_HEAD);
    expect(s[1]).toBeGreaterThan(WAKE_HEAD); // starts at frame 0 again: the head was never really checked
    expect(got.utterances).toEqual([true]);
    expect(got.wavs[0]).toBeGreaterThanOrEqual(s[1]); // handed on from frame 0
  });
  it("per minute: after the ration, sounds are dropped without a check (fail closed)", async () => {
    const check = vi.fn(async () => "no" as Wake);
    const { e, got } = makeEars(check);
    for (let i = 0; i < 40; i++) {
      feed(e, 8, voice);
      feed(e, 40, quiet);
      await flush();
    }
    expect(check).toHaveBeenCalledTimes(24); // MAX_CHECKS_MIN
    expect(got.wakes).toHaveLength(0);
    expect(got.utterances).toHaveLength(0);
    expect(got.drops).toHaveLength(40);
    nothingLeftTheMac();
  });
  it("under ~0.15 s of voice after the start: not checked at all", async () => {
    const check = vi.fn(async () => "woke_alone" as Wake);
    const { e, got } = makeEars(check);
    feed(e, 6, voice); // 2 voiced frames (0.13 s)
    feed(e, 40, quiet);
    await flush();
    expect(check).not.toHaveBeenCalled();
    expect(got.wakes).toHaveLength(0);
  });
});

describe("a late answer respects a mic that was muted or turned off meanwhile", () => {
  for (const how of ["mute", "off"] as const)
    it(`${how} while the line is being checked: no wake, nothing handed on, the drop is reported`, async () => {
      let say: (r: Wake) => void = () => {};
      const check = vi.fn(() => new Promise<Wake>((r) => (say = r)));
      const { e, got } = makeEars(check, { smart: false });
      feed(e, 20, voice);
      feed(e, 40, quiet);
      if (how === "mute") e.mute(true); // Milo started talking
      else e.mode = "off";
      say("woke");
      await flush();
      expect(got.wakes).toHaveLength(0);
      expect(got.utterances).toHaveLength(0);
      expect(got.drops).toEqual(["mic_closed"]);
    });
});

describe("every dropped line is reported (so a go-ahead window is never left hanging)", () => {
  it("an ungated line (inside a window) that is too short, or has no words, reports its drop", async () => {
    const { e, got, address } = makeEars(async () => "no");
    address(true);
    e.setSmart(false);
    feed(e, 6, voice);
    feed(e, 40, quiet);
    expect(got.drops).toEqual(["too_short"]);
    e.setSmart(true);
    feed(e, 20, voice);
    flux(e, { type: "end", text: "  " });
    expect(got.drops).toEqual(["too_short", "no_words"]);
  });
});
