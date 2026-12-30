// Black-box log: a timeline of what Milo heard, decided and did, so bugs get fixed from facts.
// Everything stays on this Mac, in ~/Milo Logs. One file per launch, plus the last few voice clips.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// (The nightly smoke test keeps its log inside its own throwaway data folder, away from real sessions.)
const smokeData = process.env.MILO_SMOKE === "1" ? process.env.MILO_SMOKE_DATA : undefined;
export const LOG_DIR = smokeData ? path.join(smokeData, "Milo Logs") : process.env.MILO_LOGS || path.join(os.homedir(), "Milo Logs"); // (MILO_LOGS: devTest.ts)
const CLIP_DIR = path.join(LOG_DIR, "clips");
const KEEP_CLIPS = 40;
const KEEP_SESSIONS = 30;

const started = Date.now();
export const stamp = new Date(started).toISOString().replace(/[:T]/g, "-").slice(0, 19);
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

// Quiet words: right after a line that may not have been for Milo (a follow-up window, a barge-in, with no "Milo"
// heard on this Mac), the log keeps only the shape of what happened: every text becomes its length. Fail-closed:
// each such line keeps the log quiet for a while, and a later line for Milo doesn't end it early.
let quietUntil = 0;
export function quietWords(ms: number) {
  quietUntil = Math.max(quietUntil, Date.now() + Math.max(0, Math.min(10 * 60_000, ms)));
}
export const wordsQuiet = () => Date.now() < quietUntil;
// While quiet, an ALLOWLIST: a text survives only under a label key, only if it looks like a code-made label, and
// for keys that sometimes carry free text (why, reason, result, step) only if it's one of Milo's own known labels.
// Every other string, under any key, at any depth, becomes its length.
const LABEL = /^[\w.:-]{1,40}$/;
// (req / how / mark / line: the timing marks, src "lat" (src/main/latency.ts): a request id like "r12", how it was
// routed or looked, which progress line. Code-made labels only, never words.)
const LABEL_KEYS = new Set(["src", "ev", "kind", "mode", "status", "engine", "engines", "version", "platform", "arch", "electron", "node", "trigger", "keywordGuess", "stage", "req", "how", "mark", "line"]);
const CODE_LABEL_KEYS = new Set(["why", "reason", "result", "step", "control"]);
const CODE_LABELS = new Set([
  "no_wake_word", "too_short", "too_quiet_not_you", "no_words", "busy", "timeout", "error", "resting", "not_ready", "empty_text",
  "unavailable", "woke", "no", "ok", "flux_end_of_turn", "flux_forced", "silence", "your_voice_stopped", "too_long_cap",
  "woke_alone", "woke_fuzzy", "after_name", "mic_closed", "wake_only", // (Dec 4: the wake gate's newer answers; labels, never speech)
  "push_to_talk_send", "flux_silent_fallback", "pill", "voice", "typed", "key", "smoke", "paused", "quit", "mic_off", "mic_on",
]);
export function redactWords(v: unknown, key = ""): unknown {
  if (typeof v === "string") {
    const keep = LABEL.test(v) && (LABEL_KEYS.has(key) || (CODE_LABEL_KEYS.has(key) && CODE_LABELS.has(v)));
    return keep ? v : `(${v.length} chars)`;
  }
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => redactWords(x, key));
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = redactWords(x, k);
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
    const body = wordsQuiet() ? redactWords(scrub(data)) : scrub(data);
    const line = { t: new Date().toISOString().slice(11, 23), ms: Date.now() - started, src, ev, ...(body as object) };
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

/** Files directly in `dir` (no subfolders, no links) whose name matches `re`. Path-safe: plain names only. */
function plainFiles(dir: string, re: RegExp, skip = ""): string[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const n of names) {
    if (!re.test(n) || n.includes("/") || n.includes("\\") || n.startsWith(".")) continue;
    const p = path.join(dir, n);
    if (path.dirname(p) !== path.resolve(dir) || p === skip) continue;
    try {
      if (fs.lstatSync(p).isFile()) out.push(p);
    } catch {
      /* gone */
    }
  }
  return out;
}
const CLIP_NAME = /^clip-[\w-]+\.wav$/;
const SESSION_NAME = /^session-[\d-]+\.jsonl$/;
const remove = (files: string[]) => {
  let n = 0;
  for (const f of files) {
    try {
      fs.rmSync(f, { force: true });
      n++;
    } catch {
      /* keep going */
    }
  }
  return n;
};

/** How many saved audio clips are on this Mac (older versions saved them by default). */
export function clipCount(dir = CLIP_DIR): number {
  return plainFiles(dir, CLIP_NAME).length;
}
/** Delete the saved audio clips. Only ever called from the student's own click. Returns how many were deleted. */
export function deleteClips(dir = CLIP_DIR): number {
  return remove(plainFiles(dir, CLIP_NAME));
}
/** The privacy mark in a session log's first line (0 = none, unreadable or an older version). */
function logPrivacy(file: string): number {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(2048);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const first = buf.subarray(0, n).toString("utf8").split("\n")[0];
      const v = (JSON.parse(first) as { privacy?: unknown }).privacy;
      return typeof v === "number" ? v : 0;
    } catch {
      return 0;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return 0;
  }
}
/** Session logs written before the privacy change (they could hold other people's words): any without the mark.
 *  Never this launch's log. */
export function oldLogs(dir = LOG_DIR, current = LOG_FILE): string[] {
  return plainFiles(dir, SESSION_NAME, current).filter((f) => logPrivacy(f) < LOG_PRIVACY);
}
export const oldLogCount = (dir?: string, current?: string) => oldLogs(dir, current).length;
/** Delete those old session logs. Only ever called from the student's own click. */
export function deleteOldLogs(dir?: string, current?: string): number {
  return remove(oldLogs(dir, current));
}

/** Time a step: const done = timer(); ... log("main","x",{ ms: done() }) */
export const timer = () => {
  const t = Date.now();
  return () => Date.now() - t;
};

// privacy: 2 = written by a version that keeps no one else's words or audio (the one-time cleanup offer only
// lists session logs WITHOUT this mark; dev builds all share one version number, so the version can't tell).
export const LOG_PRIVACY = 2;
log("main", "session_start", { privacy: LOG_PRIVACY, version: (() => { try { return require("electron").app.getVersion(); } catch { return "?"; } })(), platform: process.platform, arch: process.arch, electron: process.versions.electron, node: process.versions.node });
