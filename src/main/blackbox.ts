// Black-box log: a timeline of what Milo heard, decided and did, so bugs get fixed from facts.
// Everything stays on this Mac, in ~/Milo Logs. One file per launch, plus the last few voice clips.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// (The nightly smoke test keeps its log inside its own throwaway data folder, away from real sessions.)
const smokeData = process.env.MILO_SMOKE === "1" ? process.env.MILO_SMOKE_DATA : undefined;
export const LOG_DIR = smokeData ? path.join(smokeData, "Milo Logs") : path.join(os.homedir(), "Milo Logs");
const CLIP_DIR = path.join(LOG_DIR, "clips");
const KEEP_CLIPS = 40;
const KEEP_SESSIONS = 30;

const started = Date.now();
const stamp = new Date(started).toISOString().replace(/[:T]/g, "-").slice(0, 19);
export const LOG_FILE = path.join(LOG_DIR, `session-${stamp}.jsonl`);

let ready = false;
let clipN = 0;

function ensure() {
  if (ready) return;
  fs.mkdirSync(CLIP_DIR, { recursive: true });
  // Keep the folder small: drop the oldest sessions.
  try {
    const old = fs.readdirSync(LOG_DIR).filter((f) => f.startsWith("session-")).sort();
    for (const f of old.slice(0, Math.max(0, old.length - KEEP_SESSIONS + 1))) fs.rmSync(path.join(LOG_DIR, f), { force: true });
  } catch {
    /* ignore */
  }
  ready = true;
}

// Never write secrets, even by accident.
function scrub(v: unknown): unknown {
  if (typeof v === "string") return v.replace(/sk-ant-[\w-]+/g, "sk-ant-…").replace(/\bsk_[\w]{10,}/g, "sk_…").slice(0, 2000);
  if (Array.isArray(v)) return v.slice(0, 50).map(scrub);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (/key|token|secret|password|audio|jpeg|image|wav/i.test(k) && typeof x === "string" && x.length > 40) o[k] = `(${x.length} chars)`;
      else o[k] = scrub(x);
    }
    return o;
  }
  return v;
}

type Listener = (src: string, ev: string, data: Record<string, unknown>) => void;
const listeners: Listener[] = [];
/** Get told about every log line (telemetry uses this to count a few safe events). */
export function onLog(fn: Listener) {
  listeners.push(fn);
}

/** Add one line to the timeline. src: "main" | "ears" | "app" | "voice" | ... */
export function log(src: string, ev: string, data: Record<string, unknown> = {}) {
  for (const fn of listeners) {
    try {
      fn(src, ev, data);
    } catch {
      /* a listener must never break logging */
    }
  }
  try {
    ensure();
    const line = { t: new Date().toISOString().slice(11, 23), ms: Date.now() - started, src, ev, ...(scrub(data) as object) };
    fs.appendFileSync(LOG_FILE, JSON.stringify(line) + "\n");
  } catch {
    /* logging must never break Milo */
  }
}

/** Debug mode for audio clips: off unless MILO_DEBUG_CLIPS=1. Even then, only lines said TO Milo are kept, never
 *  other people talking in the room (Dec 3 2026: hands-free saved clips of a whole class). */
export const clipDebug = () => process.env.MILO_DEBUG_CLIPS === "1";
export const clipsOn = (addressed: boolean) => clipDebug() && addressed;

/** Save what the mic recorded for one utterance (debug mode only). Returns the clip's file name, "" when not saved. */
export function saveClip(wav: ArrayBuffer | Uint8Array): string {
  if (!clipDebug()) return "";
  try {
    ensure();
    const name = `clip-${stamp}-${String(++clipN).padStart(3, "0")}.wav`;
    fs.writeFileSync(path.join(CLIP_DIR, name), Buffer.from(wav instanceof Uint8Array ? wav : new Uint8Array(wav)));
    const clips = fs.readdirSync(CLIP_DIR).filter((f) => f.endsWith(".wav")).sort();
    for (const f of clips.slice(0, Math.max(0, clips.length - KEEP_CLIPS))) fs.rmSync(path.join(CLIP_DIR, f), { force: true });
    return name;
  } catch {
    return "";
  }
}

/** How many saved audio clips are on this Mac (older versions saved them by default). */
export function clipCount(dir = CLIP_DIR): number {
  try {
    return fs.readdirSync(dir).filter((f) => /^clip-.*\.wav$/.test(f)).length;
  } catch {
    return 0;
  }
}
/** Delete the saved audio clips. Only ever called from the student's own click. Returns how many were deleted. */
export function deleteClips(dir = CLIP_DIR): number {
  let n = 0;
  try {
    for (const f of fs.readdirSync(dir).filter((x) => /^clip-.*\.wav$/.test(x))) {
      try {
        fs.rmSync(path.join(dir, f), { force: true });
        n++;
      } catch {
        /* keep going */
      }
    }
  } catch {
    /* no folder: nothing to delete */
  }
  return n;
}

/** Time a step: const done = timer(); ... log("main","x",{ ms: done() }) */
export const timer = () => {
  const t = Date.now();
  return () => Date.now() - t;
};

log("main", "session_start", { version: (() => { try { return require("electron").app.getVersion(); } catch { return "?"; } })(), platform: process.platform, arch: process.arch, electron: process.versions.electron, node: process.versions.node });
