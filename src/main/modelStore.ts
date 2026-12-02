// Downloads on-device model files into a folder (the app's userData/models), in the background:
// resumes a half-done download, checks size and SHA-256 before a file is ever used, and never downloads while
// Milo is paused. No Electron imports, so it runs in unit tests and the CI model check as-is.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ModelFile } from "./models";

export type StoreDeps = {
  fetch?: typeof fetch;
  /** A reason not to download right now ("paused"), or null. */
  blocked?: () => string | null;
  log?: (event: string, data: Record<string, unknown>) => void;
  /** Abort when no bytes arrive for this long. */
  stallMs?: number;
  /** Free bytes on the disk holding `dir` (tests pass a fake). */
  freeBytes?: (dir: string) => number;
  /** Re-check the SHA-256 of an already-downloaded file once per app launch before it is used. */
  rehashOnce?: boolean;
};

/** Room to spare after a download, so a model never fills the student's disk. */
export const DISK_MARGIN = 500 * 1024 * 1024;
const freeBytesOn = (dir: string) => {
  const s = fs.statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
};

/** Delete a model file and its marker (it failed to load: download and verify it again next time). */
export function removeFile(dir: string, f: ModelFile): void {
  for (const p of [markerPath(dir, f), filePath(dir, f), partPath(dir, f)]) fs.rmSync(p, { force: true });
  rehashed.delete(filePath(dir, f));
}
const rehashed = new Set<string>();
/** Tests: act like a new app launch (nothing re-checked yet). */
export const __forgetChecks = () => rehashed.clear();

export const filePath = (dir: string, f: ModelFile) => path.join(dir, f.name);
const markerPath = (dir: string, f: ModelFile) => path.join(dir, `${f.name}.ok`);
const partPath = (dir: string, f: ModelFile) => path.join(dir, `${f.name}.part`);

/** Pinned = we know exactly which bytes to expect. Unpinned files are never downloaded or used. */
export const isPinned = (f: ModelFile) => /^[0-9a-f]{64}$/.test(f.sha256) && f.bytes > 0;

/** Ready = downloaded, verified (marker holds the hash it was verified against) and still the right size. */
export function isReady(dir: string, f: ModelFile): boolean {
  if (!isPinned(f)) return false;
  try {
    return fs.readFileSync(markerPath(dir, f), "utf8").trim() === f.sha256 && fs.statSync(filePath(dir, f)).size === f.bytes;
  } catch {
    return false;
  }
}

async function hashFile(file: string, h: crypto.Hash): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const s = fs.createReadStream(file);
    s.on("data", (c) => h.update(c));
    s.on("end", () => resolve());
    s.on("error", reject);
  });
}

const inflight = new Map<string, Promise<string>>();

/** Make sure one file is on disk and verified. Resolves to its path; throws if it can't (Milo then uses the cloud). */
export function ensureFile(dir: string, f: ModelFile, deps: StoreDeps = {}): Promise<string> {
  const key = filePath(dir, f);
  const running = inflight.get(key);
  if (running) return running;
  const p = download(dir, f, deps).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function download(dir: string, f: ModelFile, deps: StoreDeps): Promise<string> {
  const log = deps.log ?? (() => {});
  if (!isPinned(f)) throw new Error("unpinned");
  if (isReady(dir, f)) {
    if (!deps.rehashOnce || rehashed.has(filePath(dir, f))) return filePath(dir, f);
    const h = crypto.createHash("sha256");
    await hashFile(filePath(dir, f), h);
    if (h.digest("hex") === f.sha256) {
      rehashed.add(filePath(dir, f));
      return filePath(dir, f);
    }
    log("bad_checksum", { file: f.name, when: "launch_check" });
    removeFile(dir, f); // changed on disk since it was verified: fetch it again
  }
  const why = deps.blocked?.();
  if (why) throw new Error(`blocked:${why}`);
  fs.mkdirSync(dir, { recursive: true });
  const part = partPath(dir, f);
  let have = 0;
  try {
    have = fs.statSync(part).size;
  } catch {
    /* fresh start */
  }
  if (have > f.bytes) {
    fs.rmSync(part, { force: true });
    have = 0;
  }
  const free = (deps.freeBytes ?? freeBytesOn)(dir);
  if (free < f.bytes - have + DISK_MARGIN) {
    log("no_space", { file: f.name, free_mb: Math.round(free / 1e6) });
    throw new Error("no_space");
  }
  const hash = crypto.createHash("sha256");
  const ctrl = new AbortController();
  let stall: NodeJS.Timeout | null = null;
  const poke = () => {
    if (stall) clearTimeout(stall);
    stall = setTimeout(() => ctrl.abort(new Error("stalled")), deps.stallMs ?? 60_000);
  };
  try {
    if (have < f.bytes) {
      poke();
      const res = await (deps.fetch ?? fetch)(f.url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: ctrl.signal });
      if (res.status === 206 && have) {
        await hashFile(part, hash); // resuming: count the bytes we already have
      } else if (res.ok) {
        if (have) log("restart", { file: f.name }); // the server ignored the range: start over
        have = 0;
        fs.writeFileSync(part, Buffer.alloc(0));
      } else {
        throw new Error(`http ${res.status}`);
      }
      if (!res.body) throw new Error("no body");
      log("download", { file: f.name, from: have });
      const out = fs.openSync(part, "a");
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const stop = deps.blocked?.();
          if (stop) throw new Error(`blocked:${stop}`); // paused mid-download: keep what we have, resume later
          poke();
          hash.update(value);
          fs.writeSync(out, value);
          have += value.byteLength;
          if (have > f.bytes) throw new Error("too big");
        }
      } finally {
        fs.closeSync(out);
        void reader.cancel().catch(() => {}); // stop the transfer if we bailed out early
      }
    } else {
      await hashFile(part, hash); // the whole file is there from last time, just not checked yet
    }
  } finally {
    if (stall) clearTimeout(stall);
  }
  const got = hash.digest("hex");
  if (have !== f.bytes || got !== f.sha256) {
    fs.rmSync(part, { force: true }); // wrong bytes are never kept or resumed
    log("bad_checksum", { file: f.name, size: have });
    throw new Error(have !== f.bytes ? "size mismatch" : "checksum mismatch");
  }
  fs.renameSync(part, filePath(dir, f));
  fs.writeFileSync(markerPath(dir, f), f.sha256);
  rehashed.add(filePath(dir, f));
  log("ready", { file: f.name, bytes: f.bytes });
  return filePath(dir, f);
}

/** Every file of a model, one after another. */
export async function ensureAll(dir: string, files: ModelFile[], deps: StoreDeps = {}): Promise<string[]> {
  const out: string[] = [];
  for (const f of files) out.push(await ensureFile(dir, f, deps));
  return out;
}
