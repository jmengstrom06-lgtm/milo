// Lecture transcription on the Mac with whisper.cpp (MIT). We run its command-line tool, built from a pinned
// source commit when the app is built (scripts/build-whisper.js), as a separate low-priority process: a crash or
// hang there can never take Milo down, and a class keeps recording while it works.
// If the tool or model isn't there, or it fails, the chunk goes to the cloud path exactly as before.

import { execFile } from "node:child_process";

/** Drop whisper's non-speech tags ([BLANK_AUDIO], (music), [Applause]) and tidy spacing. (pure) */
export function cleanTranscript(s: string): string {
  return s
    .replace(/\[[^\]]{1,40}\]|\((?:music|applause|laughter|silence|inaudible|blank_audio|upbeat music)[^)]{0,20}\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Loudness of a 16-bit PCM WAV (0..1). Used to tell a silent chunk from a failed transcription. (pure) */
export function wavRms(wav: Buffer): number {
  const start = 44;
  const n = Math.floor((wav.length - start) / 2);
  if (n <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = wav.readInt16LE(start + i * 2) / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}
/** Louder than room hiss: someone was talking. */
export const SPEECH_RMS = 0.01;

export type Exec = (cmd: string, args: string[], opts: { timeout: number }) => Promise<string>;
const realExec: Exec = (cmd, args, opts) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout: opts.timeout, maxBuffer: 16 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(String(out))))
  );

/** A 16 kHz mono WAV -> text. Throws on any failure. Time limit: a slow Mac gets 3x real time, plus a minute. */
export async function transcribeLocal(
  wavFile: string,
  o: { bin: string; model: string; threads: number; seconds: number; exec?: Exec; timeoutMs?: number }
): Promise<string> {
  const args = ["-n", "10", o.bin, "-m", o.model, "-f", wavFile, "-l", "en", "-t", String(o.threads), "-nt", "-np"];
  const out = await (o.exec ?? realExec)("nice", args, { timeout: o.timeoutMs ?? 60_000 + o.seconds * 3000 });
  return cleanTranscript(out);
}

export type LocalEars = {
  /** Tool and model on disk, pinned and verified. */
  ready(): boolean;
  /** Start the model download in the background (no-op if under way or paused). */
  prepare(): void;
  /** timeoutMs: kill the tool after this long (default: 3x real time plus a minute). */
  run(wavFile: string, seconds: number, timeoutMs?: number): Promise<string>;
};

/** After 3 on-device failures in a row, rest 10 minutes (straight to the cloud), like the voice. */
export class EarsHealth {
  static FAILS = 3;
  static REST_MS = 10 * 60_000;
  private fails = 0;
  private until = 0;
  constructor(private now: () => number = Date.now) {}
  resting = () => this.now() < this.until;
  ok() {
    this.fails = 0;
  }
  fail() {
    if (++this.fails >= EarsHealth.FAILS) {
      this.until = this.now() + EarsHealth.REST_MS;
      this.fails = 0;
    }
  }
}
const health = new EarsHealth();

/**
 * One lecture chunk -> text. On-device first when the student allows it and it's ready; any failure, or a blank
 * result from audio that clearly has speech in it, goes to `cloud` (which throws when it can't, so lecture.ts
 * retries now and at the next launch, as before).
 */
export async function hearChunk(
  wavFile: string,
  wav: Buffer,
  o: { wantLocal: boolean; local: LocalEars; cloud: (wav: Buffer) => Promise<string | null>; log: (event: string, data: Record<string, unknown>) => void; health?: EarsHealth }
): Promise<string> {
  const seconds = Math.max(1, Math.round((wav.length - 44) / 32000));
  const h = o.health ?? health;
  if (o.wantLocal && h.resting()) {
    o.log("fallback", { from: "whisper", reason: "resting" });
  } else if (o.wantLocal && o.local.ready()) {
    const t0 = Date.now();
    try {
      const text = await o.local.run(wavFile, seconds);
      if (text || wavRms(wav) < SPEECH_RMS) {
        h.ok();
        o.log("heard", { engine: "whisper", secs: seconds, ms: Date.now() - t0, words: text.split(/\s+/).filter(Boolean).length });
        return text;
      }
      h.fail();
      o.log("fallback", { from: "whisper", reason: "empty_text" });
    } catch (e) {
      h.fail();
      const err = e as Error & { killed?: boolean };
      o.log("fallback", { from: "whisper", reason: err.killed ? "timeout" : "error", error: err.message.slice(0, 80) });
    }
  } else if (o.wantLocal) {
    o.local.prepare();
    o.log("fallback", { from: "whisper", reason: "not_ready" });
  }
  const text = ((await o.cloud(wav)) ?? "").trim();
  o.log("heard", { engine: "cloud", secs: seconds, words: text.split(/\s+/).filter(Boolean).length });
  return text;
}
