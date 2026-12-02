// Milo's on-device engines, wired to the app: models live in userData/models, downloads wait while Milo is paused,
// and a failed download or load is retried later (never in a tight loop).

import { app } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { log as bb } from "./blackbox";
import { isPaused } from "./pause";
import { prefs } from "./prefs";
import { kokoroFiles, kokoroVoiceId, whisperModelFor, KOKORO_MODEL, KOKORO_TOKENIZER, kokoroVoiceFile } from "./models";
import { ensureAll, filePath, isReady, type StoreDeps } from "./modelStore";
import { Kokoro } from "./kokoro";
import { transcribeLocal, type LocalEars } from "./whisper";
import type { LocalState, LocalVoice } from "./voiceRouter";

const RETRY_MS = 15 * 60_000;
const modelsDir = () => path.join(app.getPath("userData"), "models");
const threads = () => Math.max(2, Math.min(4, Math.floor(os.cpus().length / 2)));
const store = (src: string): StoreDeps => ({
  blocked: () => (isPaused() ? "paused" : null),
  log: (event, data) => bb(src, `model_${event}`, data),
});

// ---- voice -------------------------------------------------------------------------------------------------
let engine: Kokoro | null = null;
let engineVoice = "";
let vState: LocalState = "missing";
let vFailedAt = 0;

/** Called before quit (main.ts): onnxruntime crashes the app at exit if its session is still open. */
export async function closeLocalVoice(): Promise<void> {
  const k = engine;
  engine = null;
  vState = "missing";
  await k?.close();
}

export const localVoice: LocalVoice = {
  state() {
    const voice = kokoroVoiceId(prefs().kokoroVoice);
    if (engine && engineVoice !== voice && vState === "ready") vState = "missing"; // student picked another voice
    if (vState === "failed" && Date.now() - vFailedAt > RETRY_MS) vState = "missing";
    return vState;
  },
  prepare() {
    if (vState === "downloading" || vState === "loading" || this.state() === "failed" || vState === "ready") return;
    const voice = kokoroVoiceId(prefs().kokoroVoice);
    const dir = modelsDir();
    vState = "downloading";
    void ensureAll(dir, kokoroFiles(voice), store("voice"))
      .then(async () => {
        vState = "loading";
        const t0 = Date.now();
        const k = new Kokoro({
          modelPath: filePath(dir, KOKORO_MODEL),
          tokenizerPath: filePath(dir, KOKORO_TOKENIZER),
          voicePath: filePath(dir, kokoroVoiceFile(voice)),
          threads: threads(),
        });
        await k.load();
        engine = k;
        engineVoice = voice;
        vState = "ready";
        bb("voice", "kokoro_ready", { ms: Date.now() - t0, voice });
      })
      .catch((e: Error) => {
        // paused: just try again next time Milo talks; anything else: wait a while
        vState = e.message.startsWith("blocked:") ? "missing" : "failed";
        if (vState === "failed") vFailedAt = Date.now();
        bb("voice", "kokoro_unavailable", { error: e.message.slice(0, 80) });
      });
  },
  synth(text, timeoutMs) {
    if (!engine) return Promise.reject(new Error("not loaded"));
    return engine.synth(text, timeoutMs);
  },
};

// ---- lecture transcription -----------------------------------------------------------------------------------
let eBusy = false;
let eFailedAt = 0;
const whisperModel = () => whisperModelFor(process.arch);
export function whisperBin(): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "milo-whisper") : "",
    path.join(app.getAppPath?.() ?? "", "dist", "milo-whisper"),
    path.join(__dirname, "..", "milo-whisper"),
  ].filter(Boolean);
  return candidates.find((c) => fs.existsSync(c)) ?? null;
}

export const localEars: LocalEars = {
  ready: () => !!whisperBin() && isReady(modelsDir(), whisperModel()),
  prepare() {
    if (eBusy || !whisperBin() || Date.now() - eFailedAt < RETRY_MS) return;
    eBusy = true;
    void ensureAll(modelsDir(), [whisperModel()], store("lecture"))
      .catch((e: Error) => {
        if (!e.message.startsWith("blocked:")) eFailedAt = Date.now();
        bb("lecture", "whisper_unavailable", { error: e.message.slice(0, 80) });
      })
      .finally(() => (eBusy = false));
  },
  run(wavFile, seconds) {
    const bin = whisperBin();
    if (!bin) return Promise.reject(new Error("no whisper tool"));
    return transcribeLocal(wavFile, { bin, model: filePath(modelsDir(), whisperModel()), threads: threads(), seconds });
  },
};
