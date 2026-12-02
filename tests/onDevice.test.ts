import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { getPath: () => fs.mkdtempSync(path.join(os.tmpdir(), "prefs-")) } }));
import { __forgetChecks, DISK_MARGIN, ensureFile, isPinned, isReady, filePath, removeFile } from "../src/main/modelStore";
import { audible, Kokoro, splitForKokoro, tokenize, toKokoroPhonemes, wavFromFloat32, type Ort } from "../src/main/kokoro";
import { FAILS_BEFORE_REST, REST_MS, SLOW_REST_MS, synthBudgetMs, VoiceRouter, type LocalState, type LocalVoice } from "../src/main/voiceRouter";
import { cleanTranscript, EarsHealth, hearChunk, transcribeLocal, wavRms, type LocalEars } from "../src/main/whisper";
import { KOKORO_MODEL, KOKORO_TOKENIZER, KOKORO_VOICES, kokoroFiles, kokoroVoiceId, WHISPER_MODELS, whisperModelFor, type ModelFile } from "../src/main/models";
import { prefs, setPrefs } from "../src/main/prefs";
import { speechChunks } from "../src/main/speechChunks";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "models-"));
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
const speech = (secs = 1) => Float32Array.from({ length: 24000 * secs }, (_, i) => 0.3 * Math.sin(i / 10));

// ---- engine choice and fallback ------------------------------------------------------------------------
function router(state: LocalState, synth: LocalVoice["synth"], now = () => 1000) {
  const logs: [string, Record<string, unknown>][] = [];
  const local = { state: () => state, prepare: vi.fn(), synth: vi.fn(synth) };
  const cloud = vi.fn(async () => ({ ok: true as const, audio: "Y2xvdWQ=" }));
  const r = new VoiceRouter({ local, log: (e, d) => logs.push([e, d]), now });
  return { r, local, cloud, logs };
}

describe("voice: which engine speaks", () => {
  it("Kokoro speaks when it is chosen and ready", async () => {
    const { r, cloud, logs } = router("ready", async () => speech());
    const out = await r.speak("Hi there.", "kokoro", cloud);
    expect(out).toMatchObject({ ok: true, engine: "kokoro" });
    expect(Buffer.from((out as { audio: string }).audio, "base64").subarray(0, 4).toString()).toBe("RIFF");
    expect(cloud).not.toHaveBeenCalled();
    expect(logs[0][0]).toBe("engine");
  });
  it("the setting can pick the cloud voice", async () => {
    const { r, local, cloud } = router("ready", async () => speech());
    expect(await r.speak("Hi.", "elevenlabs", cloud)).toMatchObject({ ok: true, engine: "elevenlabs" });
    expect(local.synth).not.toHaveBeenCalled();
  });
  it.each(["missing", "downloading", "loading", "failed"] as LocalState[])("model %s: cloud speaks and the download starts", async (s) => {
    const { r, local, cloud, logs } = router(s, async () => speech());
    expect(await r.speak("Hi.", "kokoro", cloud)).toMatchObject({ ok: true, engine: "elevenlabs" });
    expect(local.prepare).toHaveBeenCalled();
    expect(logs.find(([e]) => e === "fallback")?.[1]).toMatchObject({ reason: `not_ready_${s}` });
  });
  it.each([
    ["synth error", async () => Promise.reject(new Error("onnx boom")), "synth_error"],
    ["timeout", async () => Promise.reject(new Error("timeout")), "timeout"],
    ["empty audio", async () => new Float32Array(0), "empty_audio"],
    ["silent audio", async () => new Float32Array(24000), "empty_audio"],
  ] as [string, LocalVoice["synth"], string][])("%s: falls back to the cloud, never silent", async (_n, synth, reason) => {
    const { r, cloud, logs } = router("ready", synth);
    expect(await r.speak("Hi.", "kokoro", cloud)).toMatchObject({ ok: true, engine: "elevenlabs" });
    expect(cloud).toHaveBeenCalledWith("Hi.");
    expect(logs.find(([e]) => e === "fallback")?.[1]).toMatchObject({ from: "kokoro", reason });
  });
  it("logs never include the words", async () => {
    const { r, cloud, logs } = router("ready", async () => Promise.reject(new Error("x")));
    await r.speak("my secret essay topic", "kokoro", cloud);
    expect(JSON.stringify(logs)).not.toContain("secret");
  });
  it("rests after repeated failures, then tries again", async () => {
    let t = 1000;
    const { r, local, cloud } = router("ready", async () => Promise.reject(new Error("x")), () => t);
    for (let i = 0; i < FAILS_BEFORE_REST; i++) await r.speak("Hi.", "kokoro", cloud);
    expect(r.pick("kokoro")).toEqual({ engine: "elevenlabs", reason: "resting" });
    await r.speak("Hi.", "kokoro", cloud);
    expect(local.synth).toHaveBeenCalledTimes(FAILS_BEFORE_REST);
    t += REST_MS + 1;
    expect(r.pick("kokoro")).toEqual({ engine: "kokoro" });
  });
  it("a piece that overruns mid-line goes to the cloud: every word spoken exactly once, in order", async () => {
    const line =
      "Okay, so here is the plan for tonight. First we finish the outline for your history paper, all five sections of it, with one source each. " +
      "Then we write the intro together, and after that you take a short break. When you're back we draft the first body section and check every citation against the list. " +
      "Last, we read it out loud once.";
    const pieces = speechChunks(line);
    expect(pieces.length).toBeGreaterThanOrEqual(3);
    // piece 1 overruns its time limit; the engine then refuses the next one while it stops (busy); later ones work
    const outcome = [async () => speech(), async () => Promise.reject(new Error("timeout")), async () => Promise.reject(new Error("busy"))];
    let n = 0;
    const { r, cloud } = router("ready", async () => (outcome[n++] ?? (async () => speech()))());
    const spoken: { engine: string; text: string }[] = [];
    for (const p of pieces) {
      const out = await r.speak(p, "kokoro", cloud);
      expect(out.ok).toBe(true);
      spoken.push({ engine: (out as { engine: string }).engine, text: p });
    }
    expect(spoken.map((x) => x.engine).slice(0, 3)).toEqual(["kokoro", "elevenlabs", "elevenlabs"]);
    expect(cloud.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual([pieces[1], pieces[2]]); // only the failed pieces, once each
    expect(spoken.map((x) => x.text).join(" ").split(/\s+/)).toEqual(line.split(/\s+/));
  });
  it("a Mac too slow to keep up (make time > 0.8x play time on 2+ pieces): cloud voice for 30 min, then re-test", async () => {
    let t = 1000;
    let sp = { ratio: 1.2, pieces: 2 };
    const logs: [string, Record<string, unknown>][] = [];
    const local = { state: () => "ready" as LocalState, prepare: vi.fn(), synth: vi.fn(async () => speech()), speed: () => sp, resetSpeed: vi.fn(() => (sp = { ratio: 0, pieces: 0 })) };
    const r = new VoiceRouter({ local, log: (e, d) => logs.push([e, d]), now: () => t });
    const cloud = vi.fn(async () => ({ ok: true as const, audio: "Y2xvdWQ=" }));
    expect(await r.speak("Hi there.", "kokoro", cloud)).toMatchObject({ engine: "elevenlabs" });
    expect(logs.find(([e]) => e === "kokoro_slow")?.[1]).toMatchObject({ ratio: 1.2, pieces: 2 });
    expect(logs.find(([e]) => e === "fallback")?.[1]).toMatchObject({ reason: "slow" });
    expect(JSON.stringify(logs)).not.toContain("Hi there");
    expect(local.resetSpeed).toHaveBeenCalled();
    t += SLOW_REST_MS - 1;
    expect(r.pick("kokoro")).toEqual({ engine: "elevenlabs", reason: "slow" });
    expect(local.synth).not.toHaveBeenCalled();
    t += 2;
    expect(r.pick("kokoro")).toEqual({ engine: "kokoro" }); // measured again from scratch
  });
  it("one slow piece, or a fast Mac, keeps Kokoro", () => {
    const mk = (sp: { ratio: number; pieces: number }) => new VoiceRouter({ local: { state: () => "ready", prepare: vi.fn(), synth: vi.fn(), speed: () => sp }, log: () => {} });
    expect(mk({ ratio: 3, pieces: 1 }).pick("kokoro")).toEqual({ engine: "kokoro" });
    expect(mk({ ratio: 0.3, pieces: 10 }).pick("kokoro")).toEqual({ engine: "kokoro" });
  });
  it("a cloud failure is passed on (the renderer then uses the Mac voice)", async () => {
    const { r } = router("missing", async () => speech());
    expect(await r.speak("Hi.", "kokoro", async () => ({ ok: false, text: "no-key" }))).toEqual({ ok: false, text: "no-key" });
  });
  it("time budget grows with the line", () => expect(synthBudgetMs(200)).toBeGreaterThan(synthBudgetMs(20)));
});

// ---- Kokoro pieces -------------------------------------------------------------------------------------
describe("Kokoro text and audio", () => {
  it("maps phonemize's IPA to Kokoro's symbols", () => {
    expect(toKokoroPhonemes("heɪ  naɪs θɝdi ɡoʊ ɫɛt dʒʌst tʃɪp aʊt bɔɪ ɚ r")).toBe("hA nIs θɜɹdi ɡO lɛt ʤʌst ʧɪp Wt bY əɹ ɹ");
  });
  it("puts stress right before the vowel, as Kokoro was trained", () => {
    expect(toKokoroPhonemes("ˈθɝˌdi")).toBe("θˈɜɹdˌi");
    expect(toKokoroPhonemes("ˈfɹaɪˌdeɪ təˈmɔɹoʊ")).toBe("fɹˈIdˌA təmˈɔɹO");
    expect(toKokoroPhonemes("ˌoʊˈkeɪ")).toBe("ˌOkˈA");
  });
  it("tokenizes with padding, drops unknown symbols, caps length", () => {
    const vocab = { h: 50, A: 24, " ": 16 };
    expect(tokenize("hA ?", vocab)).toEqual([0, 50, 24, 16, 16, 0].filter((x, i) => i !== 4));
    expect(tokenize("h".repeat(900), vocab).length).toBe(512);
  });
  it("splits long text at sentence ends and keeps every word", () => {
    const t = "First one. " + "word, ".repeat(80) + "end. Last!";
    const parts = splitForKokoro(t, 120);
    expect(parts.every((p) => p.length <= 121)).toBe(true);
    expect(parts.join(" ").split(/\s+/).length).toBe(t.trim().split(/\s+/).length);
  });
  it("makes a valid WAV", () => {
    const w = wavFromFloat32(new Float32Array([0, 1, -1]));
    expect(w.length).toBe(50);
    expect(w.readUInt32LE(24)).toBe(24000);
    expect(w.readInt16LE(46)).toBe(32767);
  });
  it("tells speech from silence", () => {
    expect(audible(speech())).toBe(true);
    expect(audible(new Float32Array(24000))).toBe(false);
    expect(audible(speech().slice(0, 100))).toBe(false);
  });

  it("runs the model with Kokoro's inputs (fake runtime), in order", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "tok.json"), JSON.stringify({ model: { vocab: Object.fromEntries([..."hAIOləwɜɹdˈ ,.!abcdefgijk"].map((c, i) => [c, i + 1])) } }));
    fs.writeFileSync(path.join(dir, "voice.bin"), Buffer.from(new Float32Array(510 * 256).fill(0.5).buffer));
    const seen: { ids: number[]; style: number; speed: number }[] = [];
    const ort: Ort = {
      Tensor: class {
        constructor(public type: string, public data: unknown, public dims: number[]) {}
      } as unknown as Ort["Tensor"],
      InferenceSession: {
        create: async () => ({
          run: async (f: Record<string, { data: unknown; dims?: number[] }>) => {
            seen.push({ ids: Array.from(f.input_ids.data as BigInt64Array, Number), style: (f.style.data as Float32Array).length, speed: (f.speed.data as Float32Array)[0] });
            return { waveform: { data: speech() } };
          },
        }),
      },
    };
    const k = new Kokoro({ modelPath: "m.onnx", tokenizerPath: path.join(dir, "tok.json"), voicePath: path.join(dir, "voice.bin"), ort: () => ort, phonemize: () => "həˈloʊ" });
    await expect(k.synth("x", 1000)).rejects.toThrow("not loaded");
    await k.load();
    expect(seen).toHaveLength(1); // the warm-up run happened during load, before any real line
    seen.length = 0;
    const [a, b] = await Promise.all([k.synth("Hello there.", 5000), k.synth("Hi.", 5000)]);
    expect(a.length).toBe(24000);
    expect(b.length).toBe(24000);
    expect(seen[0].ids[0]).toBe(0);
    expect(seen[0].ids.at(-1)).toBe(0);
    expect(seen[0]).toMatchObject({ style: 256, speed: 1 });
  });
  // a controllable fake engine: each run() waits until the test lets it finish
  function gated() {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "tok.json"), JSON.stringify({ model: { vocab: Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz. "].map((c, i) => [c, i + 1])) } }));
    fs.writeFileSync(path.join(dir, "voice.bin"), Buffer.alloc(510 * 256 * 4));
    const st = { warmed: false, live: 0, maxLive: 0, runs: 0, release: vi.fn(async () => {}), gates: [] as (() => void)[], createGate: null as null | Promise<void> };
    const ort = {
      Tensor: class {},
      InferenceSession: {
        create: async () => {
          if (st.createGate) await st.createGate;
          return {
            release: st.release,
            run: () =>
              new Promise((r) => {
                if (!st.warmed) return (st.warmed = true), r({ waveform: { data: speech() } }); // load's warm-up
                st.runs++;
                st.maxLive = Math.max(st.maxLive, ++st.live);
                st.gates.push(() => (st.live--, r({ waveform: { data: speech() } })));
              }),
          };
        },
      },
    } as unknown as Ort;
    const k = new Kokoro({ modelPath: "m", tokenizerPath: path.join(dir, "tok.json"), voicePath: path.join(dir, "voice.bin"), ort: () => ort, phonemize: (t) => t });
    const tick = () => new Promise((r) => setTimeout(r, 5));
    return { k, st, tick };
  }

  it("a timed-out line is cancelled at its next sentence, and new lines are refused (busy) instead of piling up", async () => {
    const { k, st, tick } = gated();
    await k.load();
    const first = k.synth("one. two. three.", 20);
    const queued = k.synth("queued.", 5000);
    await expect(first).rejects.toThrow("timeout");
    await expect(queued).rejects.toThrow("busy");
    await expect(k.synth("new line.", 5000)).rejects.toThrow("busy");
    st.gates.shift()!(); // the stuck run finally returns
    await tick();
    expect(st.runs).toBe(1); // it stopped before sentences two and three
    expect(st.maxLive).toBe(1); // never two runs on one session
    const after = k.synth("after.", 5000); // engine free again
    await tick();
    st.gates.shift()!();
    expect((await after).length).toBe(24000);
  });
  it("close() refuses new and queued lines, waits for the line being made, then releases", async () => {
    const { k, st, tick } = gated();
    await k.load();
    const running = k.synth("now.", 5000);
    const queued = k.synth("later.", 5000);
    await tick();
    const closed = k.close(1000);
    await expect(queued).rejects.toThrow("closed");
    await expect(k.synth("x.", 1000)).rejects.toThrow("closed");
    expect(st.release).not.toHaveBeenCalled(); // never mid-run
    st.gates.shift()!();
    await running;
    expect(await closed).toBe(true);
    expect(st.release).toHaveBeenCalledTimes(1);
  });
  it("close() never releases a session that is still running (gives up after the wait)", async () => {
    const { k, st, tick } = gated();
    await k.load();
    void k.synth("stuck.", 5000).catch(() => {});
    await tick();
    expect(await k.close(20)).toBe(false);
    expect(st.release).not.toHaveBeenCalled();
  });
  it("close() during load: the session made afterwards is released, not leaked", async () => {
    const { k, st } = gated();
    let open!: () => void;
    st.createGate = new Promise((r) => (open = r));
    const loading = k.load();
    await new Promise((r) => setTimeout(r, 5));
    await k.close();
    open();
    await expect(loading).rejects.toThrow("closed");
    expect(st.release).toHaveBeenCalledTimes(1);
  });
  it("measures speed per piece (warm-up not counted)", async () => {
    const { k, st, tick } = gated();
    await k.load();
    expect(k.speed().pieces).toBe(0);
    const a = k.synth("one.", 5000);
    await tick();
    st.gates.shift()!();
    await a;
    expect(k.speed().pieces).toBe(1);
    expect(k.speed().ratio).toBeGreaterThanOrEqual(0);
    k.resetSpeed();
    expect(k.speed()).toEqual({ ratio: 0, pieces: 0 });
  });
  it("a warm-up failure frees the session and says 'warmup' (so the files are kept)", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "tok.json"), JSON.stringify({ model: { vocab: Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz. "].map((c, i) => [c, i + 1])) } }));
    fs.writeFileSync(path.join(dir, "voice.bin"), Buffer.alloc(510 * 256 * 4));
    const release = vi.fn(async () => {});
    const ort = { Tensor: class {}, InferenceSession: { create: async () => ({ run: async () => Promise.reject(new Error("bad op")), release }) } } as unknown as Ort;
    const k = new Kokoro({ modelPath: "m", tokenizerPath: path.join(dir, "tok.json"), voicePath: path.join(dir, "voice.bin"), ort: () => ort, phonemize: (t) => t });
    await expect(k.load()).rejects.toThrow(/^warmup: bad op/);
    expect(release).toHaveBeenCalledTimes(1);
  });
  it("close() frees the native session (onnxruntime aborts at exit otherwise) and stops new work", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "tok.json"), JSON.stringify({ model: { vocab: Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz"].map((c, i) => [c, i + 1])) } }));
    fs.writeFileSync(path.join(dir, "voice.bin"), Buffer.alloc(510 * 256 * 4));
    const release = vi.fn(async () => {});
    const ort = { Tensor: class {}, InferenceSession: { create: async () => ({ run: async () => ({}), release }) } } as unknown as Ort;
    const k = new Kokoro({ modelPath: "m", tokenizerPath: path.join(dir, "tok.json"), voicePath: path.join(dir, "voice.bin"), ort: () => ort, phonemize: (t) => t });
    await k.load();
    await k.close();
    expect(release).toHaveBeenCalledTimes(1);
    await expect(k.synth("hello", 1000)).rejects.toThrow("closed");
  });
  it("a load with a bad tokenizer or voice file fails (so Milo stays on the cloud voice)", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "tok.json"), "{}");
    fs.writeFileSync(path.join(dir, "voice.bin"), Buffer.alloc(10));
    const k = new Kokoro({ modelPath: "m", tokenizerPath: path.join(dir, "tok.json"), voicePath: path.join(dir, "voice.bin"), ort: () => ({}) as Ort, phonemize: (t) => t });
    await expect(k.load()).rejects.toThrow(/vocab/);
  });
  it("times out a stuck synthesis", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "tok.json"), JSON.stringify({ model: { vocab: Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz"].map((c, i) => [c, i + 1])) } }));
    fs.writeFileSync(path.join(dir, "voice.bin"), Buffer.alloc(510 * 256 * 4));
    let warm = false; // load's warm-up run answers; every real line after it hangs
    const ort = { Tensor: class {}, InferenceSession: { create: async () => ({ run: () => (warm ? new Promise(() => {}) : ((warm = true), Promise.resolve({ waveform: { data: speech() } }))) }) } } as unknown as Ort;
    const k = new Kokoro({ modelPath: "m", tokenizerPath: path.join(dir, "tok.json"), voicePath: path.join(dir, "voice.bin"), ort: () => ort, phonemize: (t) => t });
    await k.load();
    await expect(k.synth("hello", 30)).rejects.toThrow("timeout");
  });
});

// ---- download, checksum, resume -------------------------------------------------------------------------
function fakeServer(body: Buffer, o: { range?: boolean; status?: number; cutAt?: number } = {}) {
  const calls: (string | undefined)[] = [];
  const f = (async (_url: string, init?: { headers?: Record<string, string> }) => {
    const range = init?.headers?.Range;
    calls.push(range);
    if (o.status) return new Response("nope", { status: o.status });
    let start = 0;
    if (range && o.range !== false) start = Number(/bytes=(\d+)-/.exec(range)![1]);
    const part = body.subarray(start);
    const cut = o.cutAt;
    const dropping = cut != null && calls.length === 1;
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent) return dropping ? c.error(new Error("connection lost")) : c.close();
        sent = true;
        c.enqueue(new Uint8Array(dropping ? part.subarray(0, cut) : part));
      },
    });
    return new Response(stream, { status: start ? 206 : 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("model download", () => {
  const body = crypto.randomBytes(5000);
  const file: ModelFile = { name: "m.bin", url: "https://example.test/m.bin", sha256: sha(body), bytes: body.length };

  it("downloads, verifies and marks the file ready", async () => {
    const dir = tmp();
    const { f } = fakeServer(body);
    expect(isReady(dir, file)).toBe(false);
    await ensureFile(dir, file, { fetch: f });
    expect(isReady(dir, file)).toBe(true);
    expect(fs.readFileSync(filePath(dir, file)).equals(body)).toBe(true);
  });
  it("resumes after a dropped connection instead of starting over", async () => {
    const dir = tmp();
    const s = fakeServer(body, { cutAt: 2000 });
    await expect(ensureFile(dir, file, { fetch: s.f })).rejects.toThrow();
    expect(fs.statSync(filePath(dir, file) + ".part").size).toBe(2000);
    await ensureFile(dir, file, { fetch: s.f });
    expect(s.calls[1]).toBe("bytes=2000-");
    expect(isReady(dir, file)).toBe(true);
  });
  it("starts over when the server ignores the range", async () => {
    const dir = tmp();
    fs.writeFileSync(filePath(dir, file) + ".part", body.subarray(0, 1000));
    await ensureFile(dir, file, { fetch: fakeServer(body, { range: false }).f });
    expect(fs.readFileSync(filePath(dir, file)).equals(body)).toBe(true);
  });
  it("throws away a file with the wrong checksum and never uses it", async () => {
    const dir = tmp();
    const bad = Buffer.from(body);
    bad[10] ^= 1;
    await expect(ensureFile(dir, file, { fetch: fakeServer(bad).f })).rejects.toThrow("checksum");
    expect(isReady(dir, file)).toBe(false);
    expect(fs.existsSync(filePath(dir, file))).toBe(false);
    expect(fs.existsSync(filePath(dir, file) + ".part")).toBe(false);
  });
  it("a wrong size is rejected too", async () => {
    await expect(ensureFile(tmp(), { ...file, bytes: 10 }, { fetch: fakeServer(body).f })).rejects.toThrow(/too big|size/);
  });
  it("a server error fails cleanly", async () => {
    await expect(ensureFile(tmp(), file, { fetch: fakeServer(body, { status: 503 }).f })).rejects.toThrow("http 503");
  });
  it("never downloads while Milo is paused", async () => {
    const s = fakeServer(body);
    await expect(ensureFile(tmp(), file, { fetch: s.f, blocked: () => "paused" })).rejects.toThrow("blocked:paused");
    expect(s.calls).toHaveLength(0);
  });
  it("refuses a file that isn't pinned to a checksum", async () => {
    const s = fakeServer(body);
    await expect(ensureFile(tmp(), { ...file, sha256: "" }, { fetch: s.f })).rejects.toThrow("unpinned");
    expect(s.calls).toHaveLength(0);
  });
  it("pausing mid-download stops it, keeps what arrived, and resumes from there", async () => {
    const dir = tmp();
    const chunks = [body.subarray(0, 1500), body.subarray(1500)];
    let calls = 0;
    const f = (async (_u: string, init?: { headers?: Record<string, string> }) => {
      calls++;
      if (init?.headers?.Range) return new Response(new Uint8Array(body.subarray(Number(/=(\d+)-/.exec(init.headers.Range)![1]))), { status: 206 });
      let i = 0;
      return new Response(new ReadableStream<Uint8Array>({ pull(c) { if (i >= chunks.length) return c.close(); c.enqueue(new Uint8Array(chunks[i++])); } }), { status: 200 });
    }) as unknown as typeof fetch;
    let checks = 0; // 1: before starting, 2: after chunk one, 3: after chunk two <- the student pauses here
    await expect(ensureFile(dir, file, { fetch: f, blocked: () => (++checks >= 3 ? "paused" : null) })).rejects.toThrow("blocked:paused");
    expect(fs.statSync(filePath(dir, file) + ".part").size).toBe(1500);
    expect(isReady(dir, file)).toBe(false);
    await ensureFile(dir, file, { fetch: f, blocked: () => null });
    expect(calls).toBe(2);
    expect(isReady(dir, file)).toBe(true);
  });
  it("not enough free disk space: no download (Milo stays on the cloud)", async () => {
    const s = fakeServer(body);
    await expect(ensureFile(tmp(), file, { fetch: s.f, freeBytes: () => body.length + DISK_MARGIN - 1 })).rejects.toThrow("no_space");
    expect(s.calls).toHaveLength(0);
    await ensureFile(tmp(), file, { fetch: s.f, freeBytes: () => body.length + DISK_MARGIN });
  });
  it("re-checks a downloaded file once per launch and fetches it again if it changed", async () => {
    const dir = tmp();
    await ensureFile(dir, file, { fetch: fakeServer(body).f });
    const p = filePath(dir, file);
    const bad = fs.readFileSync(p);
    bad[0] ^= 1; // same size, different bytes: the marker check alone can't see this
    fs.writeFileSync(p, bad);
    expect(isReady(dir, file)).toBe(true);
    __forgetChecks(); // a new app launch
    const s = fakeServer(body);
    await ensureFile(dir, file, { fetch: s.f, rehashOnce: true });
    expect(s.calls).toHaveLength(1);
    expect(fs.readFileSync(p).equals(body)).toBe(true);
  });
  it("removeFile deletes the model and its marker (self-heal after a failed load)", async () => {
    const dir = tmp();
    await ensureFile(dir, file, { fetch: fakeServer(body).f });
    removeFile(dir, file);
    expect(isReady(dir, file)).toBe(false);
    expect(fs.existsSync(filePath(dir, file))).toBe(false);
  });
  it("one download at a time per file", async () => {
    const dir = tmp();
    const s = fakeServer(body);
    await Promise.all([ensureFile(dir, file, { fetch: s.f }), ensureFile(dir, file, { fetch: s.f })]);
    expect(s.calls).toHaveLength(1);
  });
  it("a file changed on disk is no longer ready", async () => {
    const dir = tmp();
    await ensureFile(dir, file, { fetch: fakeServer(body).f });
    fs.appendFileSync(filePath(dir, file), "x");
    expect(isReady(dir, file)).toBe(false);
  });
});

describe("model manifest", () => {
  it("voices: am_puck is the default and every voice file is pinned", () => {
    expect(kokoroVoiceId(undefined)).toBe("am_puck");
    expect(kokoroVoiceId("nope")).toBe("am_puck");
    for (const id of Object.keys(KOKORO_VOICES)) expect(isPinned(kokoroFiles(id)[2])).toBe(true);
  });
  it("every model file is pinned, from huggingface over https, at a fixed commit (never a moving branch)", () => {
    for (const f of [KOKORO_MODEL, KOKORO_TOKENIZER, WHISPER_MODELS.small, WHISPER_MODELS.base, ...Object.keys(KOKORO_VOICES).map((v) => kokoroFiles(v)[2])]) {
      expect(isPinned(f), f.name).toBe(true);
      expect(f.url).toMatch(/^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\//);
    }
  });
  it("Apple-chip Macs get small.en, Intel Macs get base.en", () => {
    expect(whisperModelFor("arm64").name).toContain("small.en");
    expect(whisperModelFor("x64").name).toContain("base.en");
  });
});

// ---- settings ----------------------------------------------------------------------------------------------
describe("voice and lecture settings", () => {
  it("defaults: Kokoro with Milo's voice, lectures on this Mac", () => {
    expect(prefs()).toMatchObject({ voiceEngine: "kokoro", kokoroVoice: "am_puck", localLecture: true });
  });
  it("accepts real choices and ignores junk", () => {
    expect(setPrefs({ voiceEngine: "elevenlabs", kokoroVoice: "af_heart", localLecture: false })).toMatchObject({ voiceEngine: "elevenlabs", kokoroVoice: "af_heart", localLecture: false });
    expect(setPrefs({ voiceEngine: "robot" as "kokoro", kokoroVoice: "../../etc", localLecture: "yes" as unknown as boolean })).toMatchObject({ voiceEngine: "elevenlabs", kokoroVoice: "af_heart", localLecture: false });
  });
});

// ---- lecture transcription --------------------------------------------------------------------------------
const wavOf = (amp: number, secs = 2) => {
  const b = Buffer.alloc(44 + secs * 32000);
  for (let i = 0; i < secs * 16000; i++) b.writeInt16LE(Math.round(amp * 32767 * Math.sin(i / 5)), 44 + i * 2);
  return b;
};
function ears(o: { ready?: boolean; run?: LocalEars["run"] } = {}) {
  const local = { ready: () => o.ready ?? true, prepare: vi.fn(), run: vi.fn(o.run ?? (async () => "local words")) };
  const cloud = vi.fn(async () => "cloud words");
  const logs: [string, Record<string, unknown>][] = [];
  return { local, cloud, logs, log: (e: string, d: Record<string, unknown>) => logs.push([e, d]) };
}

describe("lecture: on-device transcription with cloud fallback", () => {
  it("uses whisper on the Mac when ready", async () => {
    const e = ears();
    expect(await hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e })).toBe("local words");
    expect(e.cloud).not.toHaveBeenCalled();
  });
  it("model not ready: cloud, and the download starts", async () => {
    const e = ears({ ready: false });
    expect(await hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e })).toBe("cloud words");
    expect(e.local.prepare).toHaveBeenCalled();
  });
  it("whisper fails: cloud", async () => {
    const e = ears({ run: async () => Promise.reject(Object.assign(new Error("killed"), { killed: true })) });
    expect(await hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e })).toBe("cloud words");
    expect(e.logs.find(([n]) => n === "fallback")?.[1]).toMatchObject({ reason: "timeout" });
  });
  it("blank text from audio with speech in it: cloud", async () => {
    const e = ears({ run: async () => "" });
    expect(await hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e })).toBe("cloud words");
  });
  it("blank text from a silent chunk is fine (no paid call for silence)", async () => {
    const e = ears({ run: async () => "" });
    expect(await hearChunk("c.wav", wavOf(0), { wantLocal: true, ...e })).toBe("");
    expect(e.cloud).not.toHaveBeenCalled();
  });
  it("setting off: cloud only, nothing downloaded", async () => {
    const e = ears();
    expect(await hearChunk("c.wav", wavOf(0.3), { wantLocal: false, ...e })).toBe("cloud words");
    expect(e.local.run).not.toHaveBeenCalled();
    expect(e.local.prepare).not.toHaveBeenCalled();
  });
  it("both fail: throws, so lecture.ts keeps the chunk and retries later", async () => {
    const e = ears({ run: async () => Promise.reject(new Error("x")) });
    e.cloud.mockRejectedValueOnce(new Error("offline"));
    await expect(hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e })).rejects.toThrow("offline");
  });
  it("after 3 failures in a row: rests 10 minutes, straight to the cloud, then tries again", async () => {
    let t = 0;
    const health = new EarsHealth(() => t);
    const e = ears({ run: async () => Promise.reject(new Error("x")) });
    for (let i = 0; i < EarsHealth.FAILS; i++) await hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e, health });
    expect(e.local.run).toHaveBeenCalledTimes(3);
    await hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e, health });
    expect(e.local.run).toHaveBeenCalledTimes(3);
    expect(e.logs.at(-2)?.[1]).toMatchObject({ reason: "resting" });
    t += EarsHealth.REST_MS + 1;
    await hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e, health });
    expect(e.local.run).toHaveBeenCalledTimes(4);
  });
  it("a success resets the failure count", async () => {
    const health = new EarsHealth(() => 0);
    let n = 0;
    const e = ears({ run: async () => (++n % 3 === 0 ? "ok words" : Promise.reject(new Error("x"))) });
    for (let i = 0; i < 6; i++) await hearChunk("c.wav", wavOf(0.3), { wantLocal: true, ...e, health });
    expect(health.resting()).toBe(false);
  });
  it("cleans whisper's tags and measures loudness", () => {
    expect(cleanTranscript(" [BLANK_AUDIO]\n Today we cover  z-scores. (music) [Applause] ")).toBe("Today we cover z-scores.");
    expect(wavRms(wavOf(0))).toBe(0);
    expect(wavRms(wavOf(0.3))).toBeGreaterThan(0.1);
  });
  it("runs the whisper tool at low priority, English, no timestamps, with a time limit", async () => {
    const exec = vi.fn(async () => "[BLANK_AUDIO] Hello class.\n");
    expect(await transcribeLocal("/x/c.wav", { bin: "/app/milo-whisper", model: "/m/ggml.bin", threads: 4, seconds: 300, exec })).toBe("Hello class.");
    const [cmd, args, opts] = exec.mock.calls[0] as unknown as [string, string[], { timeout: number }];
    expect(cmd).toBe("nice");
    expect(args).toEqual(expect.arrayContaining(["/app/milo-whisper", "-m", "/m/ggml.bin", "-f", "/x/c.wav", "-l", "en", "-nt", "-np"]));
    expect(opts.timeout).toBe(60_000 + 900_000);
  });
});
