// Milo's on-device engines, wired to the app: models live in userData/models, downloads wait while Milo is paused
// (and stop if he gets paused mid-download), need free disk space, and are re-checked once per launch before use.
// A model that fails to load is deleted so it downloads and verifies again. Failures are retried later, never in a
// tight loop. The voice's native session is freed before Milo exits (closeLocalVoice).

import { app } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { log as bb } from "./blackbox";
import { stopBridge } from "./bridge";
import { isPaused } from "./pause";
import { smokeOn } from "./smoke";
import { prefs } from "./prefs";
import { kokoroFiles, kokoroVoiceId, whisperModelFor, KOKORO_MODEL, KOKORO_TOKENIZER, kokoroVoiceFile } from "./models";
import { ensureAll, filePath, isReady, removeFile, type StoreDeps } from "./modelStore";
import { Kokoro } from "./kokoro";
import { transcribeLocal, type LocalEars } from "./whisper";
import type { LocalState, LocalVoice } from "./voiceRouter";

const RETRY_MS = 15 * 60_000;
const modelsDir = () => path.join(app.getPath("userData"), "models");
/** Called once if this Mac's whisper refuses the quick settings (main.ts logs it). */
let quickFailed: (() => void) | null = null;
export const onQuickFail = (fn: () => void) => void (quickFailed = fn);
let quickProvenHook: (() => void) | null = null;
export const onQuickProven = (fn: () => void) => void (quickProvenHook = fn);
const threads = () => Math.max(2, Math.min(4, Math.floor(os.cpus().length / 2)));
const store = (src: string): StoreDeps => ({
  // paused: wait; smoke test: no network, and a download would slow the app under test
  blocked: () => (isPaused() ? "paused" : smokeOn() ? "smoke" : null),
  log: (event, data) => bb(src, `model_${event}`, data),
  rehashOnce: true,
});

// ---- voice -------------------------------------------------------------------------------------------------
let engine: Kokoro | null = null;
let engineVoice = "";
let vState: LocalState = "missing";
let vFailedAt = 0;
let loading: Promise<void> | null = null;
let closing = false;

/** Before Milo exits: wait for a load under way, refuse new lines, let the current line stop, free the session. */
export async function closeLocalVoice(): Promise<void> {
  closing = true;
  await loading?.catch(() => {});
  const k = engine;
  engine = null;
  vState = "missing";
  if (k && !(await k.close())) bb("voice", "kokoro_close_busy", {});
}

/** app.exit() skips before-quit: every exit path goes through this so Chrome's connection files go and the voice session is freed first (6s cap:
 *  a line being made gets up to 5s to stop at its next piece). capMs: how long to wait at most (the quit deadline
 *  passes 0: the voice already had its chance, Milo must be gone now). */
export async function exitSafely(code = 0, capMs = 6000): Promise<void> {
  stopBridge();
  await Promise.race([closeLocalVoice().catch(() => {}), new Promise((r) => setTimeout(r, capMs))]);
  app.exit(code);
}

export const localVoice: LocalVoice = {
  state() {
    const voice = kokoroVoiceId(prefs().kokoroVoice);
    if (engine && engineVoice !== voice && vState === "ready") {
      // the student picked another voice: free the old session, load the new one next time
      const old = engine;
      engine = null;
      vState = "missing";
      void old.close();
    }
    if (vState === "failed" && Date.now() - vFailedAt > RETRY_MS) vState = "missing";
    return vState;
  },
  prepare() {
    if (closing || loading || this.state() !== "missing") return;
    const voice = kokoroVoiceId(prefs().kokoroVoice);
    const dir = modelsDir();
    const files = kokoroFiles(voice);
    vState = "downloading";
    let stage: "download" | "load" = "download";
    loading = ensureAll(dir, files, store("voice"))
      .then(async () => {
        stage = "load";
        vState = "loading";
        const t0 = Date.now();
        const k = new Kokoro({
          modelPath: filePath(dir, KOKORO_MODEL),
          tokenizerPath: filePath(dir, KOKORO_TOKENIZER),
          voicePath: filePath(dir, kokoroVoiceFile(voice)),
          threads: threads(),
        });
        await k.load();
        if (closing) {
          await k.close();
          throw new Error("closing");
        }
        engine = k;
        engineVoice = voice;
        vState = "ready";
        bb("voice", "kokoro_ready", { ms: Date.now() - t0, voice });
      })
      .catch((e: Error) => {
        // self-heal: a model that won't LOAD is fetched and verified again. A warm-up failure (files loaded, the
        // engine couldn't run on this Mac) keeps the ~100 MB of files.
        if (stage === "load" && !closing && !e.message.startsWith("warmup:")) for (const f of files) removeFile(dir, f);
        // paused: just try again next time Milo talks; anything else: wait a while
        vState = e.message.startsWith("blocked:") || closing ? "missing" : "failed";
        if (vState === "failed") vFailedAt = Date.now();
        bb("voice", "kokoro_unavailable", { stage, error: e.message.slice(0, 80) });
      })
      .finally(() => (loading = null));
  },
  synth(text, timeoutMs) {
    if (!engine || closing) return Promise.reject(new Error("not loaded"));
    return engine.synth(text, timeoutMs);
  },
  speed: () => engine?.speed() ?? { ratio: 0, pieces: 0 },
  resetSpeed: () => engine?.resetSpeed(),
};

// ---- lecture transcription -----------------------------------------------------------------------------------
let eBusy = false;
let eFailedAt = 0;
let eChecked = false; // model re-hashed (or freshly downloaded) during this launch
let eLoading: Promise<unknown> | null = null;
const whisperModel = () => whisperModelFor(process.arch);
export function whisperBin(): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "milo-whisper") : "", // the installed app
    path.join(app.getAppPath(), "dist", "milo-whisper"), // npm run dev
  ].filter(Boolean);
  return candidates.find((c) => fs.existsSync(c)) ?? null;
}

/** Get the model ready and wait for it, `ms` at most. "downloading": still on its way. "failed": it can't be had right now. */
export async function waitForEars(ms: number): Promise<"ready" | "downloading" | "failed"> {
  localEars.prepare();
  let t: ReturnType<typeof setTimeout> | undefined;
  if (eLoading) await Promise.race([eLoading, new Promise((r) => (t = setTimeout(r, ms)))]);
  clearTimeout(t);
  return localEars.ready() ? "ready" : eLoading ? "downloading" : "failed";
}

/** This Mac has the tool that turns speech into words (its model may still be on the way). */
export const canHear = () => !!whisperBin();
export const localEars: LocalEars = {
  ready: () => eChecked && !!whisperBin() && isReady(modelsDir(), whisperModel()),
  prepare() {
    if (eBusy || eChecked || !whisperBin() || Date.now() - eFailedAt < RETRY_MS) return;
    eBusy = true;
    eLoading = ensureAll(modelsDir(), [whisperModel()], store("lecture"))
      .then(() => (eChecked = true))
      .catch((e: Error) => {
        if (!e.message.startsWith("blocked:")) eFailedAt = Date.now();
        bb("lecture", "whisper_unavailable", { error: e.message.slice(0, 80) });
      })
      .finally(() => ((eBusy = false), (eLoading = null)));
  },
  run(wavFile, seconds, timeoutMs, quick) {
    const bin = whisperBin();
    if (!bin) return Promise.reject(new Error("no whisper tool"));
    return transcribeLocal(wavFile, { bin, model: filePath(modelsDir(), whisperModel()), threads: threads(), seconds, timeoutMs, quick, onQuickFail: () => quickFailed?.(), onQuickProven: () => quickProvenHook?.() });
  },
};
