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

/** "Milo" as a word, anywhere in the line ("hey Milo", "Milo's"), and the ways the on-device model commonly
 *  spells it when it mishears the name: mylo, mylow, milow, miloh, myelo, mielo, meelo, "my lo", "mi lo", "my-lo".
 *  "my low" is ordinary talk ("my low grade"), so it only counts right after a greeting ("hey my low").
 *  Still strict: other near misses ("mila", "milos", "smile low", "kilo", "mile long", "my lot") are a "no", so the
 *  room's talk is never sent on a guess. (pure) */
const NAME = "(?:milo|mylo|mylow|milow|miloh|myelo|mielo|meelo|my[- ]lo|mi[- ]lo)(?:'s)?";
const GREET = "(?:hey|hi|ok|okay|yo)";
const END = "(?![\\w'-])";
const WAKE = new RegExp(`\\b${NAME}${END}|\\b${GREET}[,.!]? my low${END}`, "i");
const ALONE = new RegExp(`^(?:${GREET}[,.!]? )?(?:(?:${NAME}|my low)[ ,.!?]*){1,3}$`, "i");
const tidy = (text: string) => text.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
export const heardWake = (text: string) => WAKE.test(tidy(text));
/** Only "(hey) Milo" and nothing else: he wakes and waits; no request to send anywhere. (pure) */
export const wakeAlone = (text: string) => heardWake(text) && ALONE.test(tidy(text).replace(/^[\s"'.,!?-]+/, ""));

export type WakeResult = "woke" | "woke_alone" | "no" | "unavailable";
export const WAKE_CHECK_MS = 8000; // a wake check that takes longer than this counts as "no"

type Deps = {
  local: LocalEars;
  log?: (ev: string, data: Record<string, unknown>) => void;
  tmpDir?: string;
  timeoutMs?: number;
};

/** Where a line waits (a second or two) while it's checked. Its own folder, so leftovers are easy to sweep. */
export const WAKE_TMP = path.join(os.tmpdir(), "milo-wake");
const WAKE_FILE = /^milo-wake-\d+-\d+-[a-z0-9]+\.wav$/;

/** At launch: delete any audio a wake check left behind (Milo crashed or was force-quit mid-check), in Milo's own
 *  temp folder and (older builds) directly in the system temp folder. Only files named exactly like ours, plain
 *  files only (no folders, no links). */
export function sweepWakeTemp(dir = WAKE_TMP, legacyDir = os.tmpdir()): number {
  let n = 0;
  for (const d of [dir, legacyDir]) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(d);
    } catch {
      continue;
    }
    for (const f of names) {
      if (!WAKE_FILE.test(f)) continue;
      try {
        const p = path.join(d, f);
        if (!fs.lstatSync(p).isFile()) continue;
        fs.rmSync(p, { force: true });
        n++;
      } catch {
        /* gone */
      }
    }
  }
  return n;
}

let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;

/** Did this short WAV say "Milo"? On-device only. One check at a time; a backlog over 3 is dropped as "no".
 *  (The mic sends one check at a time per line; the room is for the tail of the last line and the next one.) */
export function checkWake(wav: Buffer, d: Deps): Promise<WakeResult> {
  if (!d.local.ready()) {
    d.log?.("wake_check", { result: "unavailable" });
    return Promise.resolve("unavailable");
  }
  if (waiting >= 3) {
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
  const dir = d.tmpDir ?? WAKE_TMP;
  const file = path.join(dir, `milo-wake-${process.pid}-${t0}-${Math.random().toString(36).slice(2, 8)}.wav`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, wav, { mode: 0o600 });
    const text = await Promise.race([
      d.local.run(file, secs, d.timeoutMs ?? WAKE_CHECK_MS),
      new Promise<string>((_, rej) => setTimeout(() => rej(new Error("timeout")), d.timeoutMs ?? WAKE_CHECK_MS)),
    ]);
    const r: WakeResult = !heardWake(text) ? "no" : wakeAlone(text) ? "woke_alone" : "woke";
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
