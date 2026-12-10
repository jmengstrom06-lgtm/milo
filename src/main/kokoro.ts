// Kokoro-82M on the student's Mac: text -> phonemes (phonemize, MIT, pure JS) -> tokens (Kokoro's own table) ->
// onnxruntime-node (MIT) -> 24 kHz audio. Inference runs on onnxruntime's native threads, so the main process's
// event loop (and the UI) never waits on it. One line at a time, in order, so chunks of a long line play in order.
// We don't use the kokoro-js package: it depends on `phonemizer`, which is eSpeak NG (GPL-3.0) compiled to WASM.
// The input layout (padding, style row, speed) follows kokoro-js (Apache-2.0).

import { talkSpeed } from "./talkSpeed";
import fs from "node:fs";

export const KOKORO_RATE = 24000;
const STYLE = 256;
const MAX_TOKENS = 510;

const VOWELS = "aeiouæɑɐɒɔəɛɜɪʊʌɨᵻAIOWY";

/** phonemize's IPA -> the symbols Kokoro was trained on (misaki's US set). (pure) */
export function toKokoroPhonemes(ipa: string): string {
  return ipa
    .replace(/eɪ/g, "A")
    .replace(/aɪ/g, "I")
    .replace(/aʊ/g, "W")
    .replace(/ɔɪ/g, "Y")
    .replace(/oʊ/g, "O")
    .replace(/d͡?ʒ/g, "ʤ")
    .replace(/t͡?ʃ/g, "ʧ")
    .replace(/ɝ/g, "ɜɹ")
    .replace(/ɚ/g, "əɹ")
    .replace(/[ɫɬ]/g, "l")
    .replace(/ʲ/g, "j")
    .replace(/r/g, "ɹ")
    .replace(/x/g, "k")
    .replace(/g/g, "ɡ")
    // stress goes right before the vowel it stresses, as Kokoro was trained ("ˈθɜɹdi" -> "θˈɜɹdi")
    .replace(new RegExp(`([ˈˌ])([^${VOWELS}ˈˌ\\s]+)(?=[${VOWELS}])`, "g"), "$2$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Phonemes -> Kokoro token ids, padded with 0 at both ends. Unknown symbols are dropped. (pure) */
export function tokenize(phonemes: string, vocab: Record<string, number>): number[] {
  const ids: number[] = [];
  for (const ch of phonemes) {
    const id = vocab[ch];
    if (typeof id === "number") ids.push(id);
    if (ids.length >= MAX_TOKENS) break;
  }
  return [0, ...ids, 0];
}

/** Long text -> pieces short enough for one Kokoro pass, split at sentence ends, then commas. (pure) */
export function splitForKokoro(text: string, max = 280): string[] {
  const out: string[] = [];
  const sentences = text.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]*["')\]]*\s*/g) ?? [];
  for (const s0 of sentences) {
    let s = s0.trim();
    while (s.length > max) {
      let cut = s.lastIndexOf(", ", max);
      if (cut < max / 3) cut = s.lastIndexOf(" ", max);
      if (cut < 1) cut = max;
      out.push(s.slice(0, cut + 1).trim());
      s = s.slice(cut + 1).trim();
    }
    if (s) out.push(s);
  }
  return out;
}

/** Float samples -> 16-bit mono WAV. (pure) */
export function wavFromFloat32(samples: Float32Array, rate = KOKORO_RATE): Buffer {
  const data = samples.length * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return b;
}

/** Is this real speech, not silence or nothing? (pure) */
export function audible(samples: Float32Array, rate = KOKORO_RATE): boolean {
  if (samples.length < rate * 0.15) return false;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length) > 0.005;
}

// The slice of onnxruntime-node Milo uses (so tests can hand in a fake).
type Tensor = { data: unknown };
export type Ort = {
  Tensor: new (type: string, data: unknown, dims: number[]) => Tensor;
  InferenceSession: { create(path: string, opts?: object): Promise<{ run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>> }> };
};

export type KokoroOptions = {
  modelPath: string;
  tokenizerPath: string;
  voicePath: string;
  ort?: () => Ort;
  phonemize?: (text: string) => string;
  threads?: number;
};

type Job = { text: string; ms: number; res: (v: Float32Array) => void; rej: (e: Error) => void };

export class Kokoro {
  private session: Awaited<ReturnType<Ort["InferenceSession"]["create"]>> | null = null;
  private ort!: Ort;
  private vocab: Record<string, number> = {};
  private style = new Float32Array(0);
  private phon!: (text: string) => string;
  private jobs: Job[] = [];
  private running: Promise<unknown> | null = null;
  private stuck = false;
  private closed = false;
  private ema = 0;
  private measured = 0;
  constructor(private o: KokoroOptions) {}

  async load(): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    this.ort = this.o.ort ? this.o.ort() : (require("onnxruntime-node") as Ort);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    this.phon = this.o.phonemize ?? ((t) => (require("phonemize") as { phonemize: (t: string) => string }).phonemize(t));
    const tok = JSON.parse(fs.readFileSync(this.o.tokenizerPath, "utf8")) as { model?: { vocab?: Record<string, number> } };
    this.vocab = tok.model?.vocab ?? {};
    if (Object.keys(this.vocab).length < 20) throw new Error("tokenizer has no vocab");
    const raw = fs.readFileSync(this.o.voicePath);
    this.style = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    if (this.style.length < STYLE * 2) throw new Error("voice file too small");
    const session = await this.ort.InferenceSession.create(this.o.modelPath, {
      executionProviders: ["cpu"],
      intraOpNumThreads: this.o.threads ?? 4,
      graphOptimizationLevel: "all",
    });
    if (this.closed) {
      await (session as { release?: () => Promise<void> }).release?.().catch(() => {});
      throw new Error("closed");
    }
    this.session = session;
    // Warm-up: one tiny run now, so the student's first real line doesn't pay onnxruntime's first-run cost
    // (memory planning, kernel setup). Its sound is thrown away. A failure here means the engine can't speak.
    try {
      await this.synthAll("Hi.", { cancelled: false });
    } catch (e) {
      // the files loaded fine (don't delete them); the engine just couldn't run here. Free it and say so.
      this.session = null;
      await (session as { release?: () => Promise<void> }).release?.().catch(() => {});
      throw new Error(`warmup: ${(e as Error).message}`);
    }
  }

  /**
   * Free the native session. Must run before the app exits: onnxruntime aborts the process at exit otherwise.
   * No new work starts; queued lines are refused; a line being made gets up to `waitMs` to finish (it stops at
   * the next sentence; pieces are short, so normally well under a second). Returns false if it was still running:
   * then the session is NOT released mid-run (that would crash), and the exit may still abort. There is no safe
   * way to stop a native run from JS, so this is logged (kokoro_close_busy) rather than forced.
   */
  async close(waitMs = 5000): Promise<boolean> {
    this.closed = true;
    for (const j of this.jobs.splice(0)) j.rej(new Error("closed"));
    if (this.running) {
      const done = await Promise.race([this.running.then(() => true, () => true), new Promise<boolean>((r) => setTimeout(() => r(false), waitMs))]);
      if (!done) return false;
    }
    const s = this.session as { release?: () => Promise<void> } | null;
    this.session = null;
    await s?.release?.().catch(() => {});
    return true;
  }

  /**
   * One piece of text -> samples. One real run at a time on the session, in order. The time limit starts when
   * this line's turn comes. A line that runs out of time is cancelled at its next sentence, and while it is
   * still stopping every new line is refused at once ("busy"), so a stuck engine never piles up runs.
   */
  synth(text: string, timeoutMs: number): Promise<Float32Array> {
    if (this.closed) return Promise.reject(new Error("closed"));
    if (this.stuck) return Promise.reject(new Error("busy"));
    return new Promise((res, rej) => {
      this.jobs.push({ text, ms: timeoutMs, res, rej });
      this.pump();
    });
  }

  private pump() {
    if (this.running || !this.jobs.length) return;
    const job = this.jobs.shift()!;
    if (this.closed) return job.rej(new Error("closed"));
    const ctl = { cancelled: false };
    const t = setTimeout(() => {
      ctl.cancelled = true;
      this.stuck = true;
      job.rej(new Error("timeout"));
      for (const j of this.jobs.splice(0)) j.rej(new Error("busy"));
    }, job.ms);
    const began = Date.now();
    const work = this.synthAll(job.text, ctl);
    this.running = work;
    work
      .then(
        (v) => {
          this.measure(Date.now() - began, v.length);
          job.res(v);
        },
        (e: Error) => job.rej(e)
      )
      .finally(() => {
        clearTimeout(t);
        this.running = null;
        this.stuck = false;
        this.pump();
      });
  }

  /** Speed: time to make a piece / how long it plays (EMA over pieces; queue wait and warm-up not counted). Above 1
   *  this Mac can't keep up with playback, so speech has gaps. */
  private measure(ms: number, samples: number) {
    if (samples <= 0) return;
    const r = ms / ((samples / KOKORO_RATE) * 1000);
    this.ema = this.measured ? 0.5 * this.ema + 0.5 * r : r;
    this.measured++;
  }
  speed(): { ratio: number; pieces: number } {
    return { ratio: this.ema, pieces: this.measured };
  }
  resetSpeed() {
    this.ema = 0;
    this.measured = 0;
  }

  private async synthAll(text: string, ctl: { cancelled: boolean }): Promise<Float32Array> {
    if (!this.session) throw new Error("not loaded");
    const parts: Float32Array[] = [];
    for (const piece of splitForKokoro(text)) {
      if (ctl.cancelled || this.closed || !this.session) throw new Error("cancelled");
      const ids = tokenize(toKokoroPhonemes(this.phon(piece)), this.vocab);
      if (ids.length <= 2) continue;
      const row = Math.min(Math.max(ids.length - 2, 0), MAX_TOKENS - 1) * STYLE;
      const feeds = {
        input_ids: new this.ort.Tensor("int64", BigInt64Array.from(ids.map((i) => BigInt(i))), [1, ids.length]),
        style: new this.ort.Tensor("float32", this.style.slice(row, row + STYLE), [1, STYLE]),
        speed: new this.ort.Tensor("float32", new Float32Array([talkSpeed()]), [1]),
      };
      const out = await this.session.run(feeds);
      const wave = (out.waveform ?? Object.values(out)[0])?.data;
      if (wave instanceof Float32Array) parts.push(wave);
    }
    const total = parts.reduce((n, p) => n + p.length, 0);
    const all = new Float32Array(total);
    let at = 0;
    for (const p of parts) (all.set(p, at), (at += p.length));
    return all;
  }
}
