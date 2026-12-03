// Real-model check for Milo's on-device voice and lecture transcription. Runs on a macOS CI runner ($0: no AI
// account, no keys). Downloads the real models once (cached by CI), then:
//   1. Kokoro speaks 3 Milo lines the way the app does (piece by piece): audible, first sound within 3s on CI.
//      Total time, real-time factor and playback gaps are reported (not gating).
//   2. whisper.cpp transcribes a clip made with macOS `say`: word error rate under the bar.
//   3. Round trip: whisper transcribes Kokoro's own audio (proves Kokoro says the right words, not just noise).
// Pinning: a model file without a pinned SHA-256 is hashed in memory (never saved), its hash and size are printed
// ("PIN ...") and the run FAILS, so nothing unpinned can ever pass. Paste the PIN line into src/main/models.ts.
// Usage: MODELS_DIR=... WHISPER_BIN=dist/milo-whisper npx tsx tests-e2e/onDevice.ts

import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureFile, isPinned } from "../src/main/modelStore";
import { KOKORO_MODEL, KOKORO_TOKENIZER, KOKORO_VOICES, kokoroVoiceFile, WHISPER_MODELS, type ModelFile } from "../src/main/models";
import { audible, Kokoro, KOKORO_RATE, wavFromFloat32 } from "../src/main/kokoro";
import { synthBudgetMs } from "../src/main/voiceRouter";
import { speechChunks } from "../src/main/speechChunks";
import { transcribeLocal } from "../src/main/whisper";

const dir = process.env.MODELS_DIR || path.join(os.homedir(), ".milo-models");
const bin = process.env.WHISPER_BIN || "dist/milo-whisper";
const outDir = process.env.OUT_DIR || "test-results/on-device";
const LINES = [
  "Hey! Your stats quiz is Friday at nine thirty.",
  "Nice work. That essay is due tomorrow night, so let's finish the conclusion together.",
  "Okay, let's go through problem three one step at a time.",
];
const SAY_TEXT = "Today we are going to talk about the normal distribution and how to find a z score from the mean and the standard deviation.";
// What a student feels is the wait before Milo's first sound. The CI Mac (3-core virtual M1) is not a student's
// Mac and its speed varies 2-3x run to run, so this is a gross-regression bar, not the product target (~1.5s on a
// real Mac; real numbers come from the "voice timing" lines in Jake's log). Decision: PR #129, runbook.
const FIRST_AUDIO_BAR_MS = 3000;
const WER_BAR = 0.15; // whisper on a clean `say` clip
const ROUND_TRIP_BAR = 0.3; // whisper on Kokoro's voice: looser, two models' errors add up

let pass = 0;
let total = 0;
let unpinned = 0;
const check = (ok: boolean, what: string) => {
  total++;
  if (ok) pass++;
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
};

/** Word error rate (word-level edit distance / reference length). */
function wer(ref: string, hyp: string): number {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
  const r = norm(ref);
  const h = norm(hyp);
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++)
    for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return r.length ? d[r.length][h.length] / r.length : 0;
}

async function get(f: ModelFile): Promise<string> {
  if (isPinned(f)) {
    const p = await ensureFile(dir, f, { log: (e, d) => console.log(`  [${e}] ${JSON.stringify(d)}`) });
    console.log(`verified ${f.name} (${f.bytes} bytes, sha256 ok)`);
    return p;
  }
  // Not pinned: hash the bytes in memory (never written to disk, never used), print the pin to paste into
  // src/main/models.ts, and stop the run. Only pinned, verified files are ever saved or loaded.
  unpinned++;
  const res = await fetch(f.url);
  if (!res.ok) throw new Error(`${f.url}: http ${res.status}`);
  const b = Buffer.from(await res.arrayBuffer());
  console.log(`PIN ${f.name} sha256=${crypto.createHash("sha256").update(b).digest("hex")} bytes=${b.length}`);
  throw new Error(`${f.name} is not pinned: paste the PIN line into src/main/models.ts`);
}

async function revisions() {
  for (const repo of ["onnx-community/Kokoro-82M-v1.0-ONNX", "ggerganov/whisper.cpp"]) {
    try {
      const r = (await (await fetch(`https://huggingface.co/api/models/${repo}/revision/main`)).json()) as { sha?: string };
      console.log(`REVISION ${repo} main=${r.sha}`);
    } catch (e) {
      console.log(`REVISION ${repo} unknown (${(e as Error).message})`);
    }
  }
}

async function main() {
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  await revisions();

  // ---- voice files: model, tokenizer, every offered voice (checks every pinned hash against HuggingFace)
  const model = await get(KOKORO_MODEL);
  const tok = await get(KOKORO_TOKENIZER);
  const voices: Record<string, string> = {};
  for (const id of Object.keys(KOKORO_VOICES)) voices[id] = await get(kokoroVoiceFile(id));

  // ---- 1. Kokoro speaks
  const k = new Kokoro({ modelPath: model, tokenizerPath: tok, voicePath: voices.am_puck, threads: 4 });
  let t0 = Date.now();
  await k.load();
  console.log(`METRIC kokoro_load_ms ${Date.now() - t0}`);
  console.log(`METRIC kokoro_model_mb ${(fs.statSync(model).size / 1e6).toFixed(1)}`);
  const kokoroWavs: string[] = [];
  try {
    console.log(`METRIC machine "${execFileSync("sysctl", ["-n", "machdep.cpu.brand_string"]).toString().trim()}" cores ${os.cpus().length}`);
  } catch {
    /* not important */
  }
  for (const [i, line] of LINES.entries()) {
    // Spoken the way the app speaks it: pieces (src/main/speechChunks.ts), first piece first, the rest made while
    // earlier pieces play. Gate: time to the first sound. Reported only: total time and any gaps in playback.
    const pieces = speechChunks(line);
    const start = Date.now();
    let firstMs = -1;
    let playEnd = 0; // ms after start when the audio queued so far finishes playing
    let gapMs = 0;
    let overTimeout = 0;
    const all: Float32Array[] = [];
    for (const piece of pieces) {
      const t = Date.now();
      let samples: Float32Array = new Float32Array(0);
      try {
        samples = await k.synth(piece, synthBudgetMs(piece.length));
      } catch (e) {
        console.log(`  synth error: ${(e as Error).message}`);
      }
      if (Date.now() - t > synthBudgetMs(piece.length)) overTimeout++;
      const ready = Date.now() - start;
      if (firstMs < 0) {
        firstMs = ready;
        playEnd = ready;
      } else if (ready > playEnd) gapMs += ready - playEnd;
      playEnd = Math.max(playEnd, ready) + (samples.length / KOKORO_RATE) * 1000;
      all.push(samples);
    }
    const samples = new Float32Array(all.reduce((n, a) => n + a.length, 0));
    all.reduce((at, a) => (samples.set(a, at), at + a.length), 0);
    const totalMs = Date.now() - start;
    const secs = samples.length / KOKORO_RATE;
    console.log(
      `METRIC kokoro_line${i + 1} pieces ${pieces.length} first_audio_ms ${firstMs} total_ms ${totalMs} audio_s ${secs.toFixed(2)} rtf ${(totalMs / 1000 / Math.max(secs, 0.01)).toFixed(2)} gap_ms ${gapMs} over_app_timeout ${overTimeout}`
    );
    check(audible(samples) && secs > 1, `kokoro line ${i + 1}: audible audio (${secs.toFixed(1)}s)`);
    check(firstMs >= 0 && firstMs <= FIRST_AUDIO_BAR_MS, `kokoro line ${i + 1}: first sound in ${firstMs}ms <= ${FIRST_AUDIO_BAR_MS}ms`);
    const f = path.join(outDir, `kokoro-${i + 1}.wav`);
    fs.writeFileSync(f, wavFromFloat32(samples));
    kokoroWavs.push(f);
  }

  // ---- 2. whisper on a `say` clip, both models (Apple-chip and Intel picks)
  const okBin = fs.existsSync(bin);
  check(okBin, `whisper tool built (${bin})`);
  const clip = path.join(outDir, "say.wav");
  execFileSync("say", ["-o", path.join(outDir, "say.aiff"), SAY_TEXT]);
  execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", path.join(outDir, "say.aiff"), clip]);
  for (const [which, f] of Object.entries(WHISPER_MODELS)) {
    const m = await get(f);
    if (!okBin) continue;
    t0 = Date.now();
    let text = "";
    try {
      text = await transcribeLocal(clip, { bin: path.resolve(bin), model: m, threads: 4, seconds: 10 });
    } catch (e) {
      console.log(`  whisper error: ${(e as Error).message.slice(0, 300)}`);
    }
    const w = wer(SAY_TEXT, text);
    console.log(`METRIC whisper_${which}_ms ${Date.now() - t0} wer ${w.toFixed(3)} text "${text}"`);
    check(w <= WER_BAR, `whisper ${which}.en: WER ${(w * 100).toFixed(1)}% <= ${WER_BAR * 100}%`);
  }

  // ---- 3. round trip: Kokoro -> whisper (small.en)
  if (okBin) {
    const m = await get(WHISPER_MODELS.small);
    for (const [i, f] of kokoroWavs.entries()) {
      const f16 = f.replace(/\.wav$/, "-16k.wav");
      execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", f, f16]);
      let text = "";
      try {
        text = await transcribeLocal(f16, { bin: path.resolve(bin), model: m, threads: 4, seconds: 10 });
      } catch {
        /* counted below */
      }
      const w = wer(LINES[i], text);
      console.log(`METRIC roundtrip_line${i + 1} wer ${w.toFixed(3)} heard "${text}"`);
      check(w <= ROUND_TRIP_BAR, `kokoro line ${i + 1} understood by whisper: WER ${(w * 100).toFixed(1)}% <= ${ROUND_TRIP_BAR * 100}%`);
    }
  }

  const sp = k.speed();
  console.log(`METRIC kokoro_speed_ratio ${sp.ratio.toFixed(2)} pieces ${sp.pieces} (app switches to the cloud voice above 0.8)`);
  await k.close(); // the app does this before quitting; the exit code below proves no crash at exit
  check(unpinned === 0, `every model file pinned to a checksum (${unpinned} unpinned: see PIN lines)`);
  console.log(`SCORE ${pass} ${total}`);
  process.exitCode = pass === total ? 0 : 1; // natural exit: an abort in native teardown would show as a crash code
}

main().catch((e) => {
  console.log(`FAIL on-device check crashed: ${(e as Error).stack}`);
  console.log(`SCORE ${pass} ${total + 1}`);
  process.exit(1);
});
