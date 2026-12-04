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

type Wake = "woke" | "woke_alone" | "no" | "unavailable";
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

function makeEars(check: (wav: ArrayBuffer) => Promise<Wake>, o: { smart?: boolean } = {}) {
  const e = new Ears();
  e.setSmart(o.smart ?? true);
  e.mode = "always";
  const got = { utterances: [] as boolean[], transcripts: [] as { text: string; woke: boolean }[], wakes: [] as boolean[], drops: [] as string[], debug: [] as { ev: string; d: Record<string, unknown> }[] };
  let addressed = false;
  e.isAddressed = () => addressed;
  e.onDebug = (ev, d) => void got.debug.push({ ev, d });
  e.onUtterance = (_w, _p, _f, heardWake) => void got.utterances.push(!!heardWake);
  e.onTranscript = ((t: string, _p: boolean, _f: boolean, _w: ArrayBuffer, heardWake?: boolean) => void got.transcripts.push({ text: t, woke: !!heardWake })) as Ears["onTranscript"];
  (e as unknown as { onWake: (alone: boolean) => void }).onWake = (alone) => void got.wakes.push(alone);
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
      for (const t of ["Hey Milo.", "Milo", "hey, mylo!", "Okay my lo", "Milo? Milo!", " Hey, my low."]) expect(await checkWake(wav, { local: local(t), tmpDir: tmp, log }), t).toBe("woke_alone");
      for (const t of ["Milo, stop.", "Hey Milo what's due", "so mylo can you look"]) expect(await checkWake(wav, { local: local(t), tmpDir: tmp, log }), t).toBe("woke");
      for (const t of ["(coughing)", "", "my low grade", "we went a mile or so", "Hey Mila."]) expect(await checkWake(wav, { local: local(t), tmpDir: tmp, log }), t).toBe("no");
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
