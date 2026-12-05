// Hands-free privacy: until someone says "Milo", the room's audio never leaves the Mac (Dec 3 2026: hands-free
// streamed ~15 minutes of a class to the cloud speech service, every line "ignored, no wake word").
// The mic's gate (src/renderer/ears.ts) with a fake mic and a fake cloud, and the on-device check
// (src/main/wakeGate.ts) with a fake whisper.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---- a fake window: the cloud stream (Flux) and the log ----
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

import { Ears, WAKE_HEAD } from "../src/renderer/ears";
import { checkWake, heardWake, sweepWakeTemp, wakeAlone } from "../src/main/wakeGate";
import type { LocalEars } from "../src/main/whisper";

const FRAME = 1024;
const voice = () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const quiet = () => new Float32Array(FRAME);
type Priv = { frame: (a: Float32Array, b: Float32Array) => void };
const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    const f = mk();
    (e as unknown as Priv).frame(f, f);
  }
};
const flush = () => new Promise((r) => setTimeout(r, 0));

function makeEars(o: { mode?: "always" | "once"; addressed?: boolean; check?: (wav: ArrayBuffer) => Promise<"woke" | "no" | "unavailable"> } = {}) {
  const e = new Ears();
  e.setSmart(true); // smart ears on: the cloud stream is available, so the gate is what keeps it closed
  e.mode = o.mode ?? "always"; // (set directly: no real microphone in a unit test)
  e.isAddressed = () => !!o.addressed;
  const debug: { ev: string; d: Record<string, unknown> }[] = [];
  e.onDebug = (ev, d) => debug.push({ ev, d });
  const got = { utterances: [] as ArrayBuffer[], transcripts: [] as string[], unavailable: 0 };
  e.onUtterance = (wav) => void got.utterances.push(wav);
  e.onTranscript = (t) => void got.transcripts.push(t);
  e.onWakeUnavailable = () => void got.unavailable++;
  if (o.check) e.wakeCheck = o.check;
  return { e, debug, got };
}

beforeEach(() => {
  cloud.open.mockClear();
  cloud.audio.mockClear();
  cloud.close.mockClear();
  cloud.force.mockClear();
});

describe("hands-free: nothing goes to the cloud before the wake word", () => {
  it("a class talking (no 'Milo'): checked on this Mac, dropped; no cloud stream, no audio, no words anywhere", async () => {
    const check = vi.fn(async () => "no" as const);
    const { e, debug, got } = makeEars({ check });
    feed(e, 300, voice); // ~19 s of someone else talking (up to the hands-free cap)
    feed(e, 40, quiet);
    await flush();
    // the whole line is checked on this Mac, a window at a time (Dec 4: "Milo" later in a line was never heard);
    // one check at a time, the first one the first ~3 s
    expect(check.mock.calls.length).toBeGreaterThan(1);
    expect(check.mock.calls.length).toBeLessThanOrEqual(8);
    const wav = check.mock.calls[0][0] as ArrayBuffer;
    expect(wav.byteLength).toBe(44 + WAKE_HEAD * FRAME * 2);
    expect(cloud.open).not.toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(got.utterances).toHaveLength(0);
    expect(got.transcripts).toHaveLength(0);
    const drop = debug.find((x) => x.ev === "dropped");
    expect(drop?.d).toEqual({ why: "no_wake_word", seconds: expect.any(Number) });
    for (const x of debug) expect(Object.keys(x.d)).not.toContain("text");
  });

  it('"Milo, ..." heard on this Mac: only then is the line handed on (to be transcribed in the cloud)', async () => {
    let say: (r: "woke") => void = () => {};
    const check = vi.fn(() => new Promise<"woke">((r) => (say = r)));
    const { e, got } = makeEars({ check });
    feed(e, WAKE_HEAD + 10, voice);
    expect(check).toHaveBeenCalledTimes(1);
    expect(got.utterances).toHaveLength(0); // still waiting on the check: nothing handed over
    expect(cloud.audio).not.toHaveBeenCalled();
    say("woke");
    await flush();
    // "Milo" was heard on this Mac: from here (and only from here) this line may stream, so the words show live
    expect(cloud.open).toHaveBeenCalledTimes(1);
    feed(e, 20, voice);
    (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ type: "end", turn: 0, text: "Milo, what's due tomorrow?", confidence: 1 });
    expect(got.transcripts).toEqual(["Milo, what's due tomorrow?"]);
  });

  it("a short line that ends before 3 s: the whole line is checked; handed on only if it said Milo", async () => {
    const check = vi.fn(async () => "woke" as const);
    const { e, got } = makeEars({ check });
    feed(e, 20, voice); // ~1.3 s: "Milo, what's due?"
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    expect(got.utterances).toHaveLength(1);
    expect(cloud.audio).not.toHaveBeenCalled();

    const no = vi.fn(async () => "no" as const);
    const b = makeEars({ check: no });
    feed(b.e, 20, voice);
    feed(b.e, 40, quiet);
    await flush();
    expect(no).toHaveBeenCalledTimes(1);
    expect(b.got.utterances).toHaveLength(0);
  });

  it("no on-device check yet (model downloading): nothing is sent, and the app is told once", async () => {
    const { e, got } = makeEars({ check: async () => "unavailable" });
    feed(e, 20, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.utterances).toHaveLength(0);
    expect(got.unavailable).toBe(1);
    expect(cloud.open).not.toHaveBeenCalled();

    const none = makeEars(); // no checker at all: still nothing passes
    feed(none.e, 20, voice);
    feed(none.e, 40, quiet);
    await flush();
    expect(none.got.utterances).toHaveLength(0);
    expect(cloud.audio).not.toHaveBeenCalled();
  });

  it("a check that fails counts as no", async () => {
    const { e, got } = makeEars({ check: async () => Promise.reject(new Error("whisper crashed")) });
    feed(e, 20, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.utterances).toHaveLength(0);
  });

  it("an open stream is closed (not fed the room) once nobody is talking to Milo", () => {
    let addressed = true;
    const { e } = makeEars({ check: async () => "no" });
    e.isAddressed = () => addressed;
    feed(e, 6, voice); // a follow-up: the stream opens
    expect(cloud.open).toHaveBeenCalledTimes(1);
    (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ type: "end", turn: 0, text: "x", confidence: 1 });
    addressed = false; // the follow-up window is over
    cloud.audio.mockClear();
    feed(e, 3, quiet);
    expect(cloud.close).toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
  });
});

describe("the student is clearly talking to Milo: no gate", () => {
  it("push-to-talk streams right away", () => {
    const check = vi.fn(async () => "no" as const);
    const { e } = makeEars({ mode: "once", check });
    feed(e, 10, voice);
    expect(cloud.open).toHaveBeenCalled();
    expect(cloud.audio).toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });
  it("a follow-up (Milo just answered, a card waiting) streams right away", () => {
    const check = vi.fn(async () => "no" as const);
    const { e } = makeEars({ addressed: true, check });
    feed(e, 10, voice);
    expect(cloud.open).toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });
});

// ---- the on-device check (main process) ----
describe("checkWake: on this Mac only, never the words in the log", () => {
  it("leftover audio from a check cut off by a crash is swept at launch (only those files)", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wake-sweep-"));
    try {
      fs.writeFileSync(path.join(d, "milo-wake-123-1700000000000-abc123.wav"), "x");
      fs.writeFileSync(path.join(d, "notes.txt"), "keep");
      expect(sweepWakeTemp(d)).toBe(1);
      expect(fs.readdirSync(d)).toEqual(["notes.txt"]);
      expect(fs.readFileSync(path.join(__dirname, "../src/main/main.ts"), "utf8")).toMatch(/app\.whenReady\(\)\.then\(\(\) => \{\s*sweepWakeTemp\(\);/);
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });
  it("older leftovers sitting directly in the temp folder are swept too (exact names, files only, no links)", () => {
    const own = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wake-own-"));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wake-tmpdir-"));
    try {
      fs.writeFileSync(path.join(tmp, "milo-wake-9-1700000000000-zz9.wav"), "x");
      fs.writeFileSync(path.join(tmp, "milo-wake-notes.wav"), "keep"); // not one of ours
      fs.writeFileSync(path.join(tmp, "other.wav"), "keep");
      fs.mkdirSync(path.join(tmp, "milo-wake-1-1-dir.wav"));
      fs.symlinkSync(path.join(tmp, "other.wav"), path.join(tmp, "milo-wake-2-2-lnk.wav"));
      expect(sweepWakeTemp(own, tmp)).toBe(1);
      expect(fs.readdirSync(tmp).sort()).toEqual(["milo-wake-1-1-dir.wav", "milo-wake-2-2-lnk.wav", "milo-wake-notes.wav", "other.wav"]);
      expect(fs.readFileSync(path.join(tmp, "other.wav"), "utf8")).toBe("keep");
    } finally {
      fs.rmSync(own, { recursive: true, force: true });
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
  const wav = Buffer.alloc(44 + 32000 * 2);
  let tmp = "";
  beforeEach(() => (tmp = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wake-test-"))));
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const local = (text: string | Error | null, ready = true): LocalEars & { run: ReturnType<typeof vi.fn> } => ({
    ready: () => ready,
    prepare: () => {},
    run: vi.fn((file: string) => {
      expect(fs.existsSync(file)).toBe(true); // the audio is on this Mac while it's checked...
      if (text === null) return new Promise<string>(() => {});
      return text instanceof Error ? Promise.reject(text) : Promise.resolve(text);
    }),
  });

  it("says Milo -> woke; anything else -> no; the temp audio is deleted either way", async () => {
    const log = vi.fn();
    expect(await checkWake(wav, { local: local("Hey Milo, what's due tomorrow?"), tmpDir: tmp, log })).toBe("woke");
    expect(await checkWake(wav, { local: local("so the mitochondria is the powerhouse"), tmpDir: tmp, log })).toBe("no");
    expect(fs.readdirSync(tmp)).toEqual([]); // ...and gone right after
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toMatch(/mitochondria|due tomorrow/);
  });
  it("no model yet -> unavailable (the tool is never run, nothing sent anywhere)", async () => {
    const l = local("milo", false);
    expect(await checkWake(wav, { local: l, tmpDir: tmp })).toBe("unavailable");
    expect(l.run).not.toHaveBeenCalled();
  });
  it("whisper fails or hangs -> no", async () => {
    expect(await checkWake(wav, { local: local(new Error("crash")), tmpDir: tmp })).toBe("no");
    expect(await checkWake(wav, { local: local(null), tmpDir: tmp, timeoutMs: 20 })).toBe("no");
    expect(fs.readdirSync(tmp)).toEqual([]);
  });
  it("the wake word and its usual mis-hearings, anywhere in the line", () => {
    for (const t of ["Milo, open Chrome", "hey Milo", "okay so Milo what's next", "Milo's turn", "MILO."]) expect(heardWake(t), t).toBe(true);
    // near misses are a "no" (fail closed): never sent on a guess
    for (const t of ["the professor said", "smile low", "kilo grams", "mile long", "my low, help", "mila", "my lo", "mi lo", "hey mylo", "milos"]) expect(heardWake(t), t).toBe(false);
    // ordinary speech that a looser match would wake on (review, Dec 4): a line with a request needs the exact name
    for (const t of ["Okay, my low score was a 60", "ok my low back hurts", "my lo mein is cold", "a mi lo que me gusta es", "Mi lo traes", "the myelo cells", "Mylo is a brand", "yo my low key love it"]) {
      expect(heardWake(t), t).toBe(false);
      expect(wakeAlone(t), t).toBe(false);
    }
  });
  it("the name said alone: common mishearings wake him too (nothing is sent for a name alone); anything more needs 'Milo'", async () => {
    for (const t of ["Hey Mylo.", "My low.", "Milo", "hey, milo!", "Okay my lo", "mi lo?", "Myelo.", "Milo? Milo!", " Hey, my low."]) expect(wakeAlone(t), t).toBe(true);
    for (const t of ["Hey Mylo, what's due", "My low grade", "so mylo can you look", "Hey Mila.", "milos", "hey", "my love", "my lot.", "Milo, stop"]) expect(wakeAlone(t), t).toBe(false);
    const said = async (t: string) => checkWake(wav, { local: local(t), tmpDir: tmp });
    // a mishearing alone is its own answer (a guess: no trust, nothing of that line sent); the exact name is not
    for (const t of ["Hey Mylo.", "My low.", "Okay my lo", "mi lo?", "Myelo.", "milow", "Milo, my low."]) expect(await said(t), t).toBe("woke_fuzzy");
    for (const t of ["Hey Milo.", "Milo", "Milo? Milo!", "ok, milo."]) expect(await said(t), t).toBe("woke_alone");
    expect(await said("Milo, stop.")).toBe("woke");
    for (const t of ["Hey Mylo, what's due", "so mylo can you look", "Okay, my low score was a 60", "my lo mein is cold", "Mylo is a brand"]) expect(await said(t), t).toBe("no");
  });
  it("a check that can't run (backlog) says so: 'busy', never a silent 'no' for audio that wasn't checked", async () => {
    const slow = local(null);
    const first = [0, 1, 2].map(() => checkWake(wav, { local: slow, tmpDir: tmp, timeoutMs: 30 }));
    expect(await checkWake(wav, { local: slow, tmpDir: tmp, timeoutMs: 30 })).toBe("busy");
    expect(await Promise.all(first)).toEqual(["no", "no", "no"]);
  });
});
