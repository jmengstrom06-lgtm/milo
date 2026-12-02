// Which engine speaks a line, and the fallback rules. Milo must never go silent because of the on-device voice:
// not ready, failed to load, too slow, an error, or no sound at all -> the line goes to the cloud voice (ElevenLabs).
// Logs say which engine spoke and why it fell back, never the words.

import { audible, wavFromFloat32, KOKORO_RATE } from "./kokoro";

export type Engine = "kokoro" | "elevenlabs";
export type LocalState = "missing" | "downloading" | "loading" | "ready" | "failed";
export type SpeakResult = { ok: true; audio: string; engine: Engine } | { ok: false; text: string };

export type CloudSay = (text: string) => Promise<{ ok: true; audio: string } | { ok: false; text: string }>;

export type LocalVoice = {
  state(): LocalState;
  /** Start downloading / loading in the background (does nothing if already under way or Milo is paused). */
  prepare(): void;
  synth(text: string, timeoutMs: number): Promise<Float32Array>;
  /** Make time / play time, averaged over recent pieces (see Kokoro.speed). */
  speed?(): { ratio: number; pieces: number };
  resetSpeed?(): void;
};

/** Enough time for a slow Mac, short enough that a stuck engine doesn't leave the student waiting. (pure) */
export const synthBudgetMs = (chars: number) => 3000 + chars * 30;

/** After this many failures in a row, skip the on-device voice for a while (no repeated waits on a broken engine). */
export const FAILS_BEFORE_REST = 3;
export const REST_MS = 10 * 60_000;
/** Slower than this (make time / play time), the next piece isn't ready when the last one ends: gaps. */
export const SLOW_RATIO = 0.8;
export const SLOW_MIN_PIECES = 2;
export const SLOW_REST_MS = 30 * 60_000;

export class VoiceRouter {
  private fails = 0;
  private restUntil = 0;
  private slowUntil = 0;
  constructor(
    private o: {
      local: LocalVoice;
      log: (event: string, data: Record<string, unknown>) => void;
      now?: () => number;
    }
  ) {}

  /** Which engine should try first. (pure given state) */
  pick(want: Engine): { engine: Engine; reason?: string } {
    if (want !== "kokoro") return { engine: "elevenlabs", reason: "setting" };
    const now = (this.o.now ?? Date.now)();
    if (now < this.restUntil) return { engine: "elevenlabs", reason: "resting" };
    if (now < this.slowUntil) return { engine: "elevenlabs", reason: "slow" };
    const sp = this.o.local.speed?.();
    if (sp && sp.pieces >= SLOW_MIN_PIECES && sp.ratio > SLOW_RATIO) {
      // this Mac can't make speech as fast as it plays (choppy): cloud voice for a while, then measure again
      this.slowUntil = now + SLOW_REST_MS;
      this.o.local.resetSpeed?.();
      this.o.log("kokoro_slow", { ratio: +sp.ratio.toFixed(2), pieces: sp.pieces, rest_min: SLOW_REST_MS / 60_000 });
      return { engine: "elevenlabs", reason: "slow" };
    }
    const s = this.o.local.state();
    if (s !== "ready") return { engine: "elevenlabs", reason: `not_ready_${s}` };
    return { engine: "kokoro" };
  }

  async speak(text: string, want: Engine, cloud: CloudSay): Promise<SpeakResult> {
    const chars = text.length;
    const p = this.pick(want);
    if (want === "kokoro" && p.reason?.startsWith("not_ready")) this.o.local.prepare();
    if (p.engine === "kokoro") {
      const t0 = (this.o.now ?? Date.now)();
      let reason: string;
      try {
        const samples = await this.o.local.synth(text, synthBudgetMs(chars));
        if (audible(samples)) {
          this.fails = 0;
          this.o.log("engine", { engine: "kokoro", ms: (this.o.now ?? Date.now)() - t0, chars, secs: +(samples.length / KOKORO_RATE).toFixed(1) });
          return { ok: true, audio: wavFromFloat32(samples).toString("base64"), engine: "kokoro" };
        }
        reason = "empty_audio";
      } catch (e) {
        reason = (e as Error).message === "timeout" ? "timeout" : "synth_error";
      }
      if (++this.fails >= FAILS_BEFORE_REST) {
        this.restUntil = (this.o.now ?? Date.now)() + REST_MS;
        this.fails = 0;
      }
      this.o.log("fallback", { from: "kokoro", reason, chars });
    } else if (want === "kokoro") {
      this.o.log("fallback", { from: "kokoro", reason: p.reason, chars });
    }
    const r = await cloud(text);
    if (!r.ok) return r;
    this.o.log("engine", { engine: "elevenlabs", chars });
    return { ...r, engine: "elevenlabs" };
  }
}
