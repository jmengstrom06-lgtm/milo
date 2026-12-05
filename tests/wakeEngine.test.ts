// Milo's wake engine (src/main/wakeEngine.ts, wakeFeatures.ts): the features match the training side, the hit
// decision (strict / unsure / refractory / a gap starts over), every way it can fail (it fails closed and logs a label
// once), and the REAL shipped model on the small committed clip sample (tests/fixtures/wake). $0, no network.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CTX, Decider, OPEN_BACK, STEP_SAMPLES, WakeDetector, WakeEngine, readWakeConfig, type Ort } from "../src/main/wakeEngine";
import { logmel, NMEL } from "../src/main/wakeFeatures";
import { readWav, replay, score, scorerFor, trace } from "../tools/wakeword/evalClips";

const SR = 16000;
const MODEL_DIR = path.join(__dirname, "..", "assets", "wake");
const SAMPLE = path.join(__dirname, "fixtures", "wake");

describe("features: the same numbers the model was trained on", () => {
  it("TypeScript log-mel = Python log-mel (tools/wakeword/features.py) on a fixed signal", () => {
    const ref = JSON.parse(fs.readFileSync(path.join(SAMPLE, "features.json"), "utf8")) as { frames: number; mel: number[] };
    const x = new Float32Array(4000);
    let s = 1;
    for (let i = 0; i < x.length; i++) {
      s = Number((BigInt(s) * 1103515245n + 12345n) % 2147483648n);
      x[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / 16000) + 0.1 * Math.sin((2 * Math.PI * 1234.5 * i) / 16000) + 0.05 * (s / 2147483648 - 0.5);
    }
    const m = logmel(x);
    expect(m.length).toBe(ref.frames * NMEL);
    let worst = 0;
    for (let i = 0; i < m.length; i++) worst = Math.max(worst, Math.abs(m[i] - ref.mel[i]));
    expect(worst).toBeLessThan(1e-3);
  });
});

describe("the hit decision", () => {
  const th = { strict: 0.9, unsure: 0.5 };
  it("strict fires at once; unsure waits one step for a strict one; nothing again within 1.5 s", () => {
    const d = new Decider(th);
    expect(d.step(0.95, 10_000)).toMatchObject({ kind: "strict", firedAt: 10_000, at: 10_000 }); // the line opens AT the hit: nothing from before it
    expect(OPEN_BACK).toBe(0);
    expect(d.step(0.99, 10_000 + 1280)).toBeNull(); // refractory
    expect(d.step(0.6, 40_000)).toBeNull(); // unsure: wait a step
    expect(d.step(0.92, 41_280)).toMatchObject({ kind: "strict", firedAt: 41_280 }); // it became sure
    const e = new Decider(th);
    expect(e.step(0.6, 1000)).toBeNull();
    expect(e.step(0.3, 2280)).toMatchObject({ kind: "unsure", firedAt: 1000, at: 1000, score: 0.6 });
  });
  it("one score per 80 ms, only once a full second is heard; a gap in the audio starts it over", async () => {
    const seen: number[] = [];
    const det = new WakeDetector(async (mel) => {
      seen.push(mel.length);
      return 0;
    }, th);
    const f = new Float32Array(1024).fill(0.01);
    let at = 0;
    for (let i = 0; i < 15; i++, at += 1024) await det.feed(f, at); // 0.96 s: not a full second of frames yet
    expect(seen).toHaveLength(0);
    for (let i = 0; i < 25; i++, at += 1024) await det.feed(f, at); // +1.6 s
    expect(seen.length).toBeGreaterThanOrEqual(Math.floor((40 * 1024 - 400 - 99 * 160) / STEP_SAMPLES) - 1);
    expect(seen.every((n) => n === CTX * NMEL)).toBe(true);
    const before = seen.length;
    await det.feed(f, at + 16000); // a gap: starts over, needs a new full second
    expect(seen.length).toBe(before);
  });
  it("a hit carries the sample where the name ended (the newest sample it heard)", async () => {
    let k = 0;
    const det = new WakeDetector(async () => (++k === 3 ? 0.97 : 0.01), th);
    let hit = null;
    for (let at = 0; at < 3 * SR && !hit; at += 1024) hit = await det.feed(new Float32Array(1024), at);
    expect(hit).toMatchObject({ kind: "strict" });
    expect(hit!.firedAt % 160).toBe(400 % 160);
    expect(hit!.at).toBe(hit!.firedAt); // only audio from the hit onward may leave the Mac
  });
});

describe("failing closed: every failure is a label in the log, once, and the mic uses the whisper gate", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "milo-wake-test-"));
  const fakeOrt = (o: { create?: () => Promise<never>; run?: () => Promise<Record<string, { data: unknown }>> } = {}): Ort => ({
    Tensor: class {
      constructor(public type: string, public data: unknown, public dims: number[]) {}
    } as unknown as Ort["Tensor"],
    InferenceSession: {
      create: o.create ?? (async () => ({ run: o.run ?? (async () => ({ p: { data: new Float32Array([0.01]) } })), release: async () => {} })),
    },
  });
  it("no model file: off, logged once as no_model, every feed answers not ok", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "milo-wake.json"), JSON.stringify({ model: "milo-wake.onnx", strict: 0.9, unsure: 0.5 }));
    const log = vi.fn();
    const eng = new WakeEngine({ dir, ort: () => fakeOrt(), log });
    await eng.load();
    expect(eng.state).toBe("failed");
    expect(await eng.feed(new Float32Array(1024), 0)).toEqual({ ok: false, why: "failed" });
    expect(await eng.feed(new Float32Array(1024), 1024)).toEqual({ ok: false, why: "failed" });
    expect(log.mock.calls).toEqual([["wake_engine_off", { why: "no_model" }]]);
  });
  it("no config / a broken config: off (bad_config)", async () => {
    for (const cfg of [null, "{", JSON.stringify({ model: "m.onnx", strict: 0.4, unsure: 0.9 })]) {
      const dir = tmp();
      if (cfg) fs.writeFileSync(path.join(dir, "milo-wake.json"), cfg);
      const log = vi.fn();
      const eng = new WakeEngine({ dir, ort: () => fakeOrt(), log });
      await eng.load();
      expect(eng.state).toBe("failed");
      expect(log.mock.calls[0][1].why).toMatch(/no_model|bad_config/);
    }
  });
  it("onnxruntime won't load or a run throws: off, logged once, never a path or audio in the log", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "milo-wake.json"), JSON.stringify({ model: "milo-wake.onnx", strict: 0.9, unsure: 0.5 }));
    fs.writeFileSync(path.join(dir, "milo-wake.onnx"), "x");
    const log = vi.fn();
    const eng = new WakeEngine({ dir, ort: () => fakeOrt({ create: async () => Promise.reject(new Error(`cannot open ${dir}/milo-wake.onnx`)) }), log });
    await eng.load();
    expect(eng.state).toBe("failed");
    expect(log.mock.calls).toEqual([["wake_engine_off", { why: "load_or_run_error" }]]);
    let n = 0;
    const log2 = vi.fn();
    const eng2 = new WakeEngine({ dir, ort: () => fakeOrt({ run: async () => (++n > 1 ? Promise.reject(new Error("boom")) : { p: { data: new Float32Array([0.1]) } }) }), log: log2 });
    await eng2.load();
    expect(eng2.state).toBe("ready");
    let r;
    for (let at = 0; at < 2 * SR; at += 1024) r = await eng2.feed(new Float32Array(1024), at);
    expect(r).toEqual({ ok: false, why: "failed" });
    expect(log2.mock.calls.filter((c) => c[0] === "wake_engine_off")).toEqual([["wake_engine_off", { why: "load_or_run_error" }]]);
  });
  it("before it has loaded, feeding starts the load and answers not ok (the whisper gate meanwhile)", async () => {
    const eng = new WakeEngine({ dir: MODEL_DIR });
    const r = await eng.feed(new Float32Array(1024), 0);
    expect(r.ok).toBe(false);
    await eng.load();
    await eng.close();
  });
});

describe("the real model on the committed sample (fast subset of npm run eval:wake)", () => {
  const ready = fs.existsSync(path.join(MODEL_DIR, "milo-wake.json")) && fs.existsSync(path.join(SAMPLE, "quiet_pos.wav"));
  it.runIf(ready)("finds 'Milo' / 'Hey Milo' (alone and with words after), quiet and noisy; no strict hit on a Dec 4 near miss that sounds different", async () => {
    const cfg = readWakeConfig(MODEL_DIR);
    const { score: sc, release } = await scorerFor(cfg.model);
    try {
      for (const cond of ["quiet", "noisy"]) {
        const ends = (JSON.parse(fs.readFileSync(path.join(SAMPLE, `${cond}_pos.json`), "utf8")) as { end: number }[]).map((m) => m.end);
        const pos = await trace(readWav(path.join(SAMPLE, `${cond}_pos.wav`)), sc);
        const r = score(replay(pos.steps, cfg), ends, ["strict", "unsure"]);
        expect(r.found.filter(Boolean).length, `${cond}: names found`).toBeGreaterThanOrEqual(ends.length - (cond === "noisy" ? 1 : 0));
        for (const h of r.found.filter(Boolean)) expect(((h!.firedAt - ends[r.found.indexOf(h)]) / SR) * 1000).toBeLessThan(500); // a hit within 0.5 s of the end of the name
        // The Dec 4 near misses. "mylo", "myelo", "my low" (and "my lo mein", "my low score..." up to "low") SOUND
        // like the name: no model can tell them apart by sound, so for those the second opinion on this Mac decides
        // trust (tests/wakeEngineEars.test.ts). The ones that sound different must never be a strict hit.
        const segs = JSON.parse(fs.readFileSync(path.join(SAMPLE, `${cond}_neg.json`), "utf8")) as { from: number; to: number; text: string }[];
        const neg = await trace(readWav(path.join(SAMPLE, `${cond}_neg.wav`)), sc);
        const strictOn = replay(neg.steps, cfg)
          .filter((h) => h.kind === "strict")
          .map((h) => segs.find((g) => h.firedAt >= g.from && h.firedAt <= g.to + 0.6 * SR)?.text ?? "?");
        const soundsLike = /^(mylo|myelo|my low|my lo mein|my low score was a 40)$/;
        expect(strictOn.filter((t) => !soundsLike.test(t)), `${cond}: strict hits on near misses that sound different`).toEqual([]);
      }
    } finally {
      await release();
    }
  }, 20_000);
  it.runIf(ready)("the engine end to end: loads the shipped model and wakes on a sample 'Milo'", async () => {
    const eng = new WakeEngine({ dir: MODEL_DIR });
    await eng.load();
    expect(eng.state).toBe("ready");
    const x = readWav(path.join(SAMPLE, "quiet_pos.wav"));
    const first = (JSON.parse(fs.readFileSync(path.join(SAMPLE, "quiet_pos.json"), "utf8")) as { end: number }[])[0].end;
    let hit = null;
    for (let at = 0; at + 1024 <= first + SR && !hit; at += 1024) {
      const r = await eng.feed(x.subarray(at, at + 1024), at);
      if (r.ok && r.hit) hit = r.hit;
    }
    expect(hit).not.toBeNull();
    await eng.close();
  }, 20_000);
});
