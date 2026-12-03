// Hands-free, private by design: "Hey Milo" is heard ON this Mac, never in the cloud.
// In hands-free mode the mic hears the whole room (a class, roommates, a TV). Until someone says "Milo", that audio
// stays on this Mac: the first few seconds of each line go to whisper.cpp here (the same pinned on-device model as
// lecture notes), and only a line that starts with (or contains) "Milo" may go on to the cloud speech service.
// No model yet, or it failed: the line is dropped, never sent "just this once". Nothing heard is logged or saved.
// (Dec 3 2026: hands-free streamed 15 minutes of a class to the cloud and saved clips of it.)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LocalEars } from "./whisper";

/** "Milo" and the ways it gets mis-heard (same list as the app's wake check), anywhere in the line. (pure) */
const WAKE = /\b(?:milo|mylo|my low|mila|miilo|myelone|my lone|my lo|mylow|mi lo|meelo|mylo's|milo's)\b/i;
export const heardWake = (text: string) => WAKE.test(text.replace(/[’‘]/g, "'"));

export type WakeResult = "woke" | "no" | "unavailable";
export const WAKE_CHECK_MS = 8000; // a wake check that takes longer than this counts as "no"

type Deps = {
  local: LocalEars;
  log?: (ev: string, data: Record<string, unknown>) => void;
  tmpDir?: string;
  timeoutMs?: number;
};

let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;

/** Did this short WAV say "Milo"? On-device only. One check at a time; a backlog over 2 is dropped as "no". */
export function checkWake(wav: Buffer, d: Deps): Promise<WakeResult> {
  if (!d.local.ready()) {
    d.log?.("wake_check", { result: "unavailable" });
    return Promise.resolve("unavailable");
  }
  if (waiting >= 2) {
    d.log?.("wake_check", { result: "no", why: "busy" });
    return Promise.resolve("no");
  }
  waiting++;
  const run = chain.then(() => once(wav, d)).finally(() => waiting--);
  chain = run.catch(() => {});
  return run;
}

async function once(wav: Buffer, d: Deps): Promise<WakeResult> {
  const t0 = Date.now();
  const secs = Math.max(1, Math.round((wav.length - 44) / 32000));
  const dir = d.tmpDir ?? os.tmpdir();
  const file = path.join(dir, `milo-wake-${process.pid}-${t0}-${Math.random().toString(36).slice(2, 8)}.wav`);
  try {
    fs.writeFileSync(file, wav, { mode: 0o600 });
    const text = await Promise.race([
      d.local.run(file, secs, d.timeoutMs ?? WAKE_CHECK_MS),
      new Promise<string>((_, rej) => setTimeout(() => rej(new Error("timeout")), d.timeoutMs ?? WAKE_CHECK_MS)),
    ]);
    const r: WakeResult = heardWake(text) ? "woke" : "no";
    d.log?.("wake_check", { result: r, secs, ms: Date.now() - t0 }); // never the words
    return r;
  } catch (e) {
    d.log?.("wake_check", { result: "no", why: (e as Error).message === "timeout" ? "timeout" : "error", ms: Date.now() - t0 });
    return "no";
  } finally {
    try {
      fs.rmSync(file, { force: true }); // the audio never stays on disk
    } catch {
      /* gone */
    }
  }
}
