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

/** The quick settings for a short clip (the "Milo" check, a lesson control): whisper normally works through a
 *  full 30 s window however short the clip is. These tell it to look only at the clip's own length (plus a
 *  margin), pick each word greedily, and never retry. Dec 7: every check took ~2.3 s, so "Hey Milo" felt deaf. (pure) */
export function quickArgs(seconds: number): string[] {
  const ctx = Math.min(1500, Math.max(300, Math.ceil(seconds * 50) + 100)); // 50 frames per second of sound
  return ["-ac", String(ctx), "-bs", "1", "-bo", "1", "-nf", "-mc", "0"];
}
/** Set when this whisper build refused the quick settings once: the normal ones from then on (never deaf). */
let quickBroken = false;
let quickMissed = 0; // clips the quick way heard nothing in and the normal way heard words in
let quickProven = false; // the quick way has heard words on this Mac
let quickDoubts = 0; // silences double-checked so far
const QUICK_DOUBTS = 4;
const QUICK_DOUBT_MS = 20_000;
let quickDoubtAt = 0;
/** What the "quick way is proven on this Mac" file holds: the app version that proved it, nothing else. A new
 *  version (a new whisper build or model) proves itself again: with the proof trusted, a quick run that hears
 *  nothing is believed, so a stale proof could leave him deaf to his name for good. (pure) */
export const quickProof = (version: string) => `quick-ok ${version}`;
export const quickProofOk = (file: string | null | undefined, version: string) => !!file && file.trim() === quickProof(version);
export const quickState = {
  broken: () => quickBroken,
  proven: () => quickProven,
  /** The quick way heard words on this Mac in an earlier launch (saved by the caller). Dec 7, Jake's Mac: each
   *  launch started unproven, two noisy clips the quick way heard nothing in switched it off, and every "Milo"
   *  check after that took 2.2 s instead of 0.5 s. Proven once on a Mac = proven on that Mac. */
  trust: () => void (quickProven = true),
  reset: () => void ((quickBroken = false), (quickMissed = 0), (quickProven = false), (quickDoubts = 0), (quickDoubtAt = 0)) };

/** A 16 kHz mono WAV -> text. Throws on any failure. Time limit: a slow Mac gets 3x real time, plus a minute.
 *  quick: a short clip that someone is waiting on (normal priority and quickArgs); if the tool refuses those
 *  settings, the same clip is run again the normal way and they are not tried again. */
export async function transcribeLocal(
  wavFile: string,
  o: { bin: string; model: string; threads: number; seconds: number; exec?: Exec; timeoutMs?: number; quick?: boolean; onQuickFail?: () => void; onQuickProven?: () => void }
): Promise<string> {
  const base = [o.bin, "-m", o.model, "-f", wavFile, "-l", "en", "-t", String(o.threads), "-nt", "-np"];
  const exec = o.exec ?? realExec;
  const timeout = o.timeoutMs ?? 60_000 + o.seconds * 3000;
  if (o.quick && !quickBroken) {
    const t0 = Date.now();
    let text: string | null = null;
    try {
      text = cleanTranscript(await exec(base[0], [...base.slice(1), ...quickArgs(o.seconds)], { timeout }));
    } catch (e) {
      // a time-out is a slow Mac, not a refused setting: the caller's own limit decides, nothing to retry
      if (Date.now() - t0 >= timeout - 50) throw e;
      quickBroken = true;
      o.onQuickFail?.();
    }
    if (text) {
      if (!quickProven) o.onQuickProven?.();
      quickProven = true; // it hears words on this Mac
      return text;
    }
    // Nothing heard the quick way. Usually that is the truth (a noise). But a build that doesn't know a quick
    // setting can print its help and still "succeed" with no words: he would be deaf without an error. So until
    // the quick way has heard words once on this Mac, its first few silences are heard the normal way too (not
    // every one: room noise would queue up behind itself). Words there twice = quick is off for good.
    // (after the first few, still one every QUICK_DOUBT_MS until words are heard one way or the other: a build that
    // only ever "hears" silence can't stay unnoticed)
    if (text === "" && (quickProven || (quickDoubts >= QUICK_DOUBTS && Date.now() - quickDoubtAt < QUICK_DOUBT_MS))) return "";
    if (text === "") (quickDoubts++, (quickDoubtAt = Date.now()));
    const slow = cleanTranscript(await exec("nice", ["-n", "10", ...base], { timeout }));
    if (text === "" && slow && ++quickMissed >= 2) {
      quickBroken = true;
      o.onQuickFail?.();
    }
    return slow;
  }
  const out = await exec("nice", ["-n", "10", ...base], { timeout });
  return cleanTranscript(out);
}

export type LocalEars = {
  /** Tool and model on disk, pinned and verified. */
  ready(): boolean;
  /** Start the model download in the background (no-op if under way or paused). */
  prepare(): void;
  /** timeoutMs: kill the tool after this long (default: 3x real time plus a minute). */
  run(wavFile: string, seconds: number, timeoutMs?: number, quick?: boolean): Promise<string>;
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

/** `macOnly` and this Mac couldn't: the audio waits. no_words and failed are real tries of this piece; the others are not. */
export class NotHeard extends Error {
  constructor(public why: "not_ready" | "resting" | "no_words" | "failed") {
    super(`not heard: ${why}`);
  }
}

/**
 * One lecture chunk -> text. On-device first when the student allows it and it's ready; any failure, or a blank
 * result from audio that clearly has speech in it, goes to `cloud` (which throws when it can't, so lecture.ts
 * retries now and at the next launch, as before). macOnly (and on-device allowed): never `cloud`, it throws NotHeard.
 */
export async function hearChunk(
  wavFile: string,
  wav: Buffer,
  o: { wantLocal: boolean; local: LocalEars; cloud: (wav: Buffer) => Promise<string | null>; log: (event: string, data: Record<string, unknown>) => void; health?: EarsHealth; macOnly?: boolean }
): Promise<string> {
  const seconds = Math.max(1, Math.round((wav.length - 44) / 32000));
  const h = o.health ?? health;
  let why: NotHeard["why"] = "not_ready";
  if (o.wantLocal && h.resting()) {
    why = "resting";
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
      why = "no_words";
      o.log("fallback", { from: "whisper", reason: "empty_text" });
    } catch (e) {
      h.fail();
      why = "failed";
      const err = e as Error & { killed?: boolean };
      o.log("fallback", { from: "whisper", reason: err.killed ? "timeout" : "error", error: err.message.slice(0, 80) });
    }
  } else if (o.wantLocal) {
    o.local.prepare();
    o.log("fallback", { from: "whisper", reason: "not_ready" });
  }
  if (o.wantLocal && o.macOnly) throw new NotHeard(why);
  const text = ((await o.cloud(wav)) ?? "").trim();
  o.log("heard", { engine: "cloud", secs: seconds, words: text.split(/\s+/).filter(Boolean).length });
  return text;
}
