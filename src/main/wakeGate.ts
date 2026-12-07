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
import { parseLessonNav } from "./lessonParts";

/** "Milo" as a word, anywhere in the line ("hey Milo", "Milo's"). Strict on purpose: a near miss ("my low",
 *  "mylo", "mila") is a "no", so the room's talk is never sent on a guess. Any line that carries a request needs
 *  this exact match. (pure) */
const WAKE = /\bmilo(?:'s)?\b/i;
const tidy = (text: string) => text.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
export const heardWake = (text: string) => WAKE.test(tidy(text));

/** The name said ALONE: the whole (short) utterance is just "Milo", optionally after hey/ok/hi/yo. Only here are
 *  the common mishearings accepted too (mylo, mylow, milow, miloh, myelo, mielo, meelo, "my lo", "mi lo",
 *  "my low"): "Hey Mylo." and "My low." wake him, while "my low score was a 60", "my lo mein is cold" or "Mylo is
 *  a brand" never do. A name said alone sends nothing anywhere: he chimes and waits for the request. (pure) */
const NAME = "(?:milo|mylo|mylow|milow|miloh|myelo|mielo|meelo|my[- ]lo|mi[- ]lo|my[- ]low)";
const ALONE = new RegExp(`^(?:(?:hey|hi|ok|okay|yo)[,.!]? )?${NAME}(?:[ ,.!?]+${NAME}){0,2}[ .!?]*$`, "i");
export const wakeAlone = (text: string) => ALONE.test(tidy(text).replace(/^[\s"'.,!?-]+/, ""));
/** The name alone, spelled exactly ("Milo.", "Hey Milo."): as sure as a wake word gets. A mishearing alone
 *  ("My low.") is only a guess: it may wake him, but it earns no trust and nothing of that line is sent. (pure) */
export const wakeAloneStrict = (text: string) => wakeAlone(text) && !new RegExp(`\\b(?!milo\\b)${NAME}(?![\\w'-])`, "i").test(tidy(text));

/** woke: "Milo" (exact) with a request. woke_alone: just "(hey) Milo", exact. woke_fuzzy: just the name, misheard. */
export type WakeResult = "woke" | "woke_alone" | "woke_fuzzy" | "no" | "unavailable" | "busy" | LocalCommand;

/** A lesson control heard ON this Mac ("next", "go back", "repeat that", "just do part C"), only while a lesson's
 *  parts are up. Dec 6: in hands-free every line needed "Milo", so "next" after "Ready for part B?" was dropped and
 *  Jake had to click. The words never leave this Mac: only the control does (it moves the box, nothing else). */
export type LocalCommand = `cmd:${"next" | "back" | "repeat" | `part:${string}` | `only:${string}`}`;
export type CommandCtx = { lesson: boolean; waiting: boolean };
/** A short line that is only a lesson control (5 words at most, no "Milo": that line wakes him as usual). (pure) */
export function localCommand(text: string, ctx: CommandCtx | null | undefined): LocalCommand | null {
  if (!ctx?.lesson) return null;
  if (heardWake(text)) return null;
  // what whisper makes of a short, quiet word: fillers around it, and the usual near misses of "next" / "go back"
  let t = tidy(text).toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:(?:ok|okay|um|uh|alright|all right|so|and|now|please) )+/, "").replace(/(?: (?:please|now|thanks|thank you))+$/, "");
  if (/^(?:necks|nex|nexts|next up|next please|next 1|the next one|next question|next problem)$/.test(t)) t = "next";
  if (/^(?:goback|go bak|go bac|go backward|go backwards|go back please|go back 1|back 1)$/.test(t)) t = "go back";
  if (!t || t.split(" ").length > 5) return null;
  const nav = parseLessonNav(t, { waiting: ctx.waiting });
  if (!nav) return null;
  if (nav.kind === "part") return `cmd:${nav.only ? "only" : "part"}:${nav.label.slice(0, 4)}`;
  return `cmd:${nav.kind}`;
}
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

/** Did this short WAV say "Milo"? On-device only. One check at a time; a backlog over 3 is not checked at all
 *  ("busy": the mic treats it as a "no", and knows that audio is still unchecked).
 *  (The mic sends one check at a time per line; the room is for the tail of the last line and the next one.) */
export function checkWake(wav: Buffer, d: Deps, cmds?: CommandCtx | null): Promise<WakeResult> {
  if (!d.local.ready()) {
    d.log?.("wake_check", { result: "unavailable" });
    return Promise.resolve("unavailable");
  }
  if (waiting >= 3) {
    d.log?.("wake_check", { result: "no", why: "busy" });
    return Promise.resolve("busy");
  }
  waiting++;
  const run = chain.then(() => once(wav, d, cmds)).finally(() => waiting--);
  chain = run.catch(() => {});
  return run;
}

async function once(wav: Buffer, d: Deps, cmds?: CommandCtx | null): Promise<WakeResult> {
  const t0 = Date.now();
  const secs = Math.max(1, Math.round((wav.length - 44) / 32000));
  const dir = d.tmpDir ?? WAKE_TMP;
  const file = path.join(dir, `milo-wake-${process.pid}-${t0}-${Math.random().toString(36).slice(2, 8)}.wav`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, wav, { mode: 0o600 });
    const text = await Promise.race([
      d.local.run(file, secs, d.timeoutMs ?? WAKE_CHECK_MS, true), // quick: someone is waiting on this
      new Promise<string>((_, rej) => setTimeout(() => rej(new Error("timeout")), d.timeoutMs ?? WAKE_CHECK_MS)),
    ]);
    const r: WakeResult = wakeAlone(text) ? (wakeAloneStrict(text) ? "woke_alone" : "woke_fuzzy") : heardWake(text) ? "woke" : (localCommand(text, cmds) ?? "no");
    // never the words (a control is a label); how many words, and whether controls were listened for, are counts
    d.log?.("wake_check", { result: r, secs, ms: Date.now() - t0, ...(cmds?.lesson ? { cmds: true, words: tidy(text).split(" ").filter(Boolean).length } : {}) });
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
