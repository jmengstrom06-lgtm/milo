// "Milo" heard in a fraction of a second, ON this Mac: Milo's own wake word model (assets/wake/milo-wake.onnx,
// trained by tools/wakeword/, no third-party model inside) on 80 ms steps of 16 kHz audio.
// The mic (src/renderer/ears.ts) feeds it every frame while hands-free waits for the name; each step scores the
// last 1.0 s of log-mel (wakeFeatures.ts). A hit is "strict" (sure enough to open the line) or "unsure" (the
// on-device whisper check confirms it first, src/main/wakeGate.ts). Nothing here keeps audio: the last second of
// features lives in memory, and is dropped on reset. Never logs words; there are none here to log.
// Any failure (no model file, onnxruntime won't load, a run throws) turns it off for this launch: the mic falls back
// to the whisper gate (fail closed, never open), and it is logged once, with a label only.

import fs from "node:fs";
import path from "node:path";
import { HOP, melFrame, NMEL, WIN } from "./wakeFeatures";

export const CTX = 100; // frames the model sees (1.0 s)
export const STEP = 8; // frames per step (80 ms)
export const STEP_SAMPLES = STEP * HOP; // 1280
/** After a hit, the same name can't fire again for this long. */
export const REFRACTORY_MS = 1500;
/** How far before the moment it fired the line opens: not at all. Only audio from the hit onward may leave the Mac.
 *  (It was 200 ms, on the guess that the model fires well after the name. Measured on held-out voices it fires
 *  about 50 ms BEFORE the last sound of the name fades, so 200 ms back was the second half of the name and, for a
 *  quick speaker, could reach the word before it. The first word of the request comes after the hit anyway.) */
export const OPEN_BACK = 0;

export type WakeHitKind = "strict" | "unsure";
/** at = the absolute sample (counted from the mic's first sample) where the line opens: the moment it fired.
 *  Audio from here on is the only audio that may leave the Mac. firedAt = the newest sample when it fired. */
export type WakeHit = { kind: WakeHitKind; score: number; at: number; firedAt: number };
export type Thresholds = { strict: number; unsure: number };
/** Scores the last 1.0 s of log-mel ([CTX * NMEL], oldest frame first). */
export type Scorer = (mel: Float32Array) => Promise<number>;

/** The streaming part: audio in, features, one score per 80 ms step, the hit decision. Pure apart from the scorer
 *  (tests hand in a fake). Feed contiguous audio; `at` tells it where the chunk starts, so a gap (mic paused,
 *  Milo talked) starts it over cleanly. */
export class WakeDetector {
  private buf = new Float32Array(0); // audio not yet turned into frames (< WIN + STEP_SAMPLES)
  private bufAt = 0; // absolute sample of buf[0]
  private next = -1; // absolute sample we expect next
  private mel = new Float32Array(CTX * NMEL);
  private frames = 0; // frames in mel (up to CTX)
  private sinceStep = 0;
  private decider: Decider;
  /** every step's score and where it ended (the clip-set runner replays these at other thresholds) */
  readonly trace: { s: number; at: number }[] = [];
  keepTrace = false;
  constructor(private score: Scorer, th: Thresholds) {
    this.decider = new Decider(th);
  }

  reset() {
    this.buf = new Float32Array(0);
    this.next = -1;
    this.frames = 0;
    this.sinceStep = 0;
    this.decider.reset();
  }

  /** Feed audio starting at absolute sample `at`. Returns a hit, at most one per call. */
  async feed(pcm: Float32Array, at: number): Promise<WakeHit | null> {
    if (at !== this.next) {
      this.reset();
      this.bufAt = at;
    }
    this.next = at + pcm.length;
    const joined = new Float32Array(this.buf.length + pcm.length);
    joined.set(this.buf);
    joined.set(pcm, this.buf.length);
    let off = 0;
    let hit: WakeHit | null = null;
    while (joined.length - off >= WIN) {
      // one more frame
      if (this.frames === CTX) this.mel.copyWithin(0, NMEL);
      melFrame(joined, off, this.mel, Math.min(this.frames, CTX - 1) * NMEL);
      this.frames = Math.min(CTX, this.frames + 1);
      const newest = this.bufAt + off + WIN; // the window's newest sample
      off += HOP;
      if (++this.sinceStep < STEP || this.frames < CTX) continue;
      this.sinceStep = 0;
      const s = await this.score(this.mel);
      if (this.keepTrace) this.trace.push({ s, at: newest });
      const h = this.decider.step(s, newest);
      if (h && !hit) hit = h;
    }
    this.buf = joined.slice(off);
    this.bufAt += off;
    return hit;
  }

}

/** The hit decision, step by step: strict at once; an unsure score waits one step for a strict one, then fires as
 *  unsure; nothing fires again within REFRACTORY_MS. (pure) */
export class Decider {
  private quietUntil = -1;
  private pending: { score: number; at: number } | null = null;
  constructor(private th: Thresholds) {}
  reset() {
    this.pending = null;
  }
  step(s: number, at: number): WakeHit | null {
    const waiting = this.pending;
    this.pending = null;
    if (at < this.quietUntil) return null;
    const fire = (kind: WakeHitKind, score: number, a: number): WakeHit => {
      this.quietUntil = at + (REFRACTORY_MS * 16000) / 1000;
      return { kind, score: +score.toFixed(3), at: Math.max(0, a - OPEN_BACK), firedAt: a };
    };
    if (s >= this.th.strict) return fire("strict", s, at);
    if (waiting) return fire("unsure", Math.max(waiting.score, s), waiting.at); // one step later, still not sure
    if (s >= this.th.unsure) this.pending = { score: s, at };
    return null;
  }
}

// The slice of onnxruntime-node used here (tests hand in a fake).
type Tensor = { data: unknown };
type Session = { run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>; release?: () => Promise<void> };
export type Ort = {
  Tensor: new (type: string, data: Float32Array, dims: number[]) => Tensor;
  InferenceSession: { create(path: string, opts?: object): Promise<Session> };
};

export type EngineState = "off" | "loading" | "ready" | "failed";
export type FeedReply = { ok: true; hit: WakeHit | null } | { ok: false; why: string };

/** Where the shipped model lives: the installed app's resources, or the repo in development. */
export function wakeModelDir(o: { packaged: boolean; resourcesPath?: string; appPath: string }): string {
  return o.packaged && o.resourcesPath ? path.join(o.resourcesPath, "wake") : path.join(o.appPath, "assets", "wake");
}

/** The model and its thresholds (assets/wake/milo-wake.json, written by tools/wakeword/pick.py). */
export function readWakeConfig(dir: string): Thresholds & { model: string } {
  const j = JSON.parse(fs.readFileSync(path.join(dir, "milo-wake.json"), "utf8")) as Partial<Thresholds & { model: string }>;
  const ok = (v: unknown) => typeof v === "number" && v > 0 && v < 1;
  if (!ok(j.strict) || !ok(j.unsure) || j.unsure! > j.strict! || typeof j.model !== "string") throw new Error("bad_config");
  return { strict: j.strict!, unsure: j.unsure!, model: path.join(dir, path.basename(j.model)) };
}

/** The engine in the main process: one onnxruntime session, one detector, one run at a time. */
export class WakeEngine {
  state: EngineState = "off";
  private session: Session | null = null;
  private det: WakeDetector | null = null;
  private ort!: Ort;
  private loading: Promise<void> | null = null;
  private running: Promise<unknown> = Promise.resolve();
  private closed = false;
  private warned = false;
  constructor(private o: { dir: string; ort?: () => Ort; log?: (ev: string, d: Record<string, unknown>) => void }) {}

  /** Load once (later calls wait for the same load). Never throws: a failure leaves state "failed". */
  load(): Promise<void> {
    if (!this.loading) this.loading = this.loadOnce();
    return this.loading;
  }
  private async loadOnce() {
    this.state = "loading";
    const t0 = Date.now();
    try {
      const cfg = readWakeConfig(this.o.dir);
      if (!fs.existsSync(cfg.model)) throw new Error("no_model");
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      this.ort = this.o.ort ? this.o.ort() : (require("onnxruntime-node") as Ort);
      const s = await this.ort.InferenceSession.create(cfg.model, { executionProviders: ["cpu"], intraOpNumThreads: 1, interOpNumThreads: 1, graphOptimizationLevel: "all" });
      if (this.closed) {
        await s.release?.().catch(() => {});
        throw new Error("closed");
      }
      this.session = s;
      this.det = new WakeDetector((mel) => this.run(mel), cfg);
      // warm-up: the first run pays onnxruntime's setup cost, not the student's first "Milo"
      const p = await this.run(new Float32Array(CTX * NMEL).fill(-10));
      if (!(p >= 0 && p <= 1)) throw new Error("bad_output");
      this.state = "ready";
      this.o.log?.("wake_engine_ready", { ms: Date.now() - t0, strict: cfg.strict, unsure: cfg.unsure });
    } catch (e) {
      this.fail(e);
    }
  }
  private async run(mel: Float32Array): Promise<number> {
    const out = await this.session!.run({ mel: new this.ort.Tensor("float32", mel, [1, CTX, NMEL]) });
    const p = Number((out.p?.data as Float32Array | undefined)?.[0]);
    if (!Number.isFinite(p)) throw new Error("bad_output");
    return p;
  }
  private fail(e: unknown) {
    this.state = "failed";
    this.det = null;
    if (this.warned) return;
    this.warned = true;
    const m = String((e as Error)?.message ?? e);
    // a label only (never a path or the audio)
    const why = /no_model|ENOENT/.test(m) ? "no_model" : /bad_config|JSON/.test(m) ? "bad_config" : m === "bad_output" ? "bad_output" : m === "closed" ? "closed" : "load_or_run_error";
    this.o.log?.("wake_engine_off", { why });
  }

  /** Audio from the mic (16 kHz float). Not ready / failed = { ok: false }: the mic uses the whisper gate. */
  async feed(pcm: Float32Array, at: number): Promise<FeedReply> {
    if (this.state === "off" || this.state === "loading") {
      void this.load();
      return { ok: false, why: this.state === "loading" ? "loading" : "off" };
    }
    if (this.state !== "ready" || !this.det || this.closed) return { ok: false, why: "failed" };
    const det = this.det;
    const job = this.running.then(() => det.feed(pcm, at));
    this.running = job.catch(() => {});
    try {
      return { ok: true, hit: await job };
    } catch (e) {
      this.fail(e);
      return { ok: false, why: "failed" };
    }
  }
  /** The mic paused (off, muted, quiet hours, hands-free off): forget the last second. */
  reset() {
    this.det?.reset();
  }
  /** Free the native session before Milo exits (onnxruntime aborts the process at exit otherwise). */
  async close(): Promise<void> {
    this.closed = true;
    const s = this.session;
    this.session = null;
    this.det = null;
    await Promise.race([this.running, new Promise((r) => setTimeout(r, 1000))]);
    await s?.release?.().catch(() => {});
  }
}
