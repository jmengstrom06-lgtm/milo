// Hands-free, private by design: "Hey Milo" is heard ON this Mac, never in the cloud.
// In hands-free mode the mic hears the whole room (a class, roommates, a TV). Until someone says "Milo", that audio
// stays on this Mac: the first few seconds of each line go to whisper.cpp here (the same pinned on-device model as
// lecture notes), and only a line that starts with (or contains) "Milo" may go on to the cloud speech service.
// No model yet, or it failed: the line is dropped, never sent "just this once". Nothing heard is logged or saved.
// (Dec 3 2026: hands-free streamed 15 minutes of a class to the cloud and saved clips of it.)

import { isBareSpeed, talkSpeedAsked } from "./talkSpeed";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LocalEars } from "./whisper";
import { parseLessonNav } from "./lessonParts";
import { isResume, isStop, isThinkingTalk } from "./lessonDecider";
import { collapseRepeats, heardWake, PADDING, paddedPhrases, plainLine, sideTalk, tidy } from "./sideTalk";

// ("Milo" as a word, the plain words of a short line, and side talk live in ./sideTalk.ts: pure, no Node, so the
// renderer's lesson controls use the very same rule.)
export { collapseRepeats, heardWake, sideTalk };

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
export type WakeResult = "woke" | "woke_alone" | "woke_fuzzy" | "no" | "unavailable" | "busy" | LocalCommand | SaidLine;

/** A lesson control heard ON this Mac ("next", "go back", "repeat that", "just do part C"), only while a lesson's
 *  parts are up. Dec 6: in hands-free every line needed "Milo", so "next" after "Ready for part B?" was dropped and
 *  Jake had to click. The words never leave this Mac: only the control does (it moves the box, nothing else). */
export type LocalCommand = `cmd:${"next" | "back" | "repeat" | "stop" | "resume" | "slower" | "faster" | "normal_speed" | `part:${string}` | `only:${string}`}`;
import { lessonLine } from "./lessonLine";
import { answerLine, type AnswerAsk } from "./answerLine";
/** answering (W2 round 5): his check question waits on the student's answer; then "wait" / "hold on" is thinking talk,
 *  never a stop (as in the lesson decider). Carried only as `true`.
 *  `answer`: L3 (Dec 12, Jake): the line began inside the 5 s after he asked "Your turn. What do you get?" (the mic
 *  sets it, src/renderer/ears.ts): his check question and the lesson's answer, for judging a short answer here.
 *  `answerOnly`: (L3 round 2) the two no-name replies are used up, so the window may pass a short answer and
 *  nothing else: the lesson-line judge is skipped (stop, controls and "Milo" are unchanged). */
export type CommandCtx = { lesson: boolean; waiting: boolean; single?: boolean; barged?: boolean; about?: string; answering?: boolean; answer?: AnswerAsk; answerOnly?: boolean };
/** The ctx as it comes over IPC from the renderer ("milo:wake-check" in main.ts), rebuilt field by field: the five
 *  fields it always had, `answer` only when both its parts are text (each capped), `answerOnly` and `answering` (W2) only as `true`.
 *  Anything else: null. (pure) */
export function ctxFromIpc(raw: unknown): CommandCtx | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const ctx: CommandCtx = { lesson: c.lesson === true, waiting: c.waiting === true, single: c.single === true, barged: c.barged === true, about: typeof c.about === "string" ? c.about.slice(0, 2000) : "" };
  const a = c.answer;
  if (a && typeof a === "object" && !Array.isArray(a)) {
    const { question, answer } = a as Record<string, unknown>;
    if (typeof question === "string" && typeof answer === "string") ctx.answer = { question: question.slice(0, 2000), answer: answer.slice(0, 2000) };
  }
  if (c.answerOnly === true) ctx.answerOnly = true; // (kept even with no answer: then nothing passes as a reply)
  if (c.answering === true) ctx.answering = true; // (W2: only as true, never an extra field otherwise)
  return ctx;
}
/** A line said over him during a lesson that this Mac judged to be for him and about the lesson (lessonLine.ts):
 *  its words, read here. Only ever made for a line that interrupted him while a lesson was up. */
export type SaidLine = `said:${string}`;
/** The words of lesson controls. With PADDING: all a log line may show of a line that was not understood. */
const CONTROL_WORDS = new Set("next go back up previous part one step repeat that it this again say on to forward skip move last before continue keep going ahead only do teach explain show solve".split(" "));
/** The line's shape for the log, when a line with a control word in it was not understood: "c" for a control
 *  word, "p" for padding, "_" for any other word. Never a word itself (it may be anyone's talk), and nothing at
 *  all for a line with no control word in it. (pure) */
export function controlShape(text: string): string | null {
  const w = tidy(text).toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(" ").filter(Boolean);
  if (!w.some((x) => CONTROL_WORDS.has(x))) return null;
  return w.slice(0, 10).map((x) => (CONTROL_WORDS.has(x) ? "c" : PADDING.has(x) ? "p" : "_")).join("");
}
/** A short line that is only a lesson control (5 words at most, no "Milo": that line wakes him as usual). (pure) */
export function localCommand(text: string, ctx: CommandCtx | null | undefined): LocalCommand | null {
  if (!ctx?.lesson) return null;
  if (heardWake(text)) return null;
  // what whisper makes of a short, quiet word: fillers around it, and the usual near misses of "next" / "go back"
  let t = plainLine(text);
  if (/^(?:necks|nex|nexts|next up|next please|next 1|the next one|next question|next problem)$/.test(t)) t = "next";
  if (/^(?:goback|go bak|go bac|go backward|go backwards|go back please|go back 1|back 1)$/.test(t)) t = "go back";
  // Dec 9, Jake's 150 recorded lines: on a short clip whisper can get stuck and write the same words over and over
  // ("hold on hold on hold on ..." 70 times), and the line was thrown out as too long. The same phrase back to
  // back is one phrase.
  t = collapseRepeats(t);
  if (!t || t.split(" ").length > 7) return null;
  // (W2 round 5: while his check question waits on the answer, "wait" / "hold on" / "one sec" is the student thinking,
  // never a stop, as in the lesson decider. Not a control: the line goes the way of any line with no name, and nothing
  // more leaves this Mac than before.)
  if (ctx.answering && isThinkingTalk(t)) return null;
  // L2 (Dec 12): everyday words need "Milo" unless he is waiting on his own question. While he waits, "huh" /
  // "what" ask him to say it again (as "what was that" already did).
  if (sideTalk(text, ctx)) return null;
  if (ctx.waiting && /^(?:huh|what)$/.test(t)) return "cmd:repeat";
  // "skip this one" right after "Ready for part B?" most likely means skip B, not "go to B": not a move made here
  // (with padding around it either). The lesson, which knows where it is, decides. (Dec 9 review.)
  if (ctx.waiting && /\bskip (?:(?:this|that) (?:one|step)|ahead)\b/.test(t)) return null;
  // "Start over" / "from the top": back to the first part ("repeat" when the lesson has no parts). (Dec 9: 0 of 3.)
  if (/^(?:start over|start from the (?:beginning|top|start)|start (?:it|the lesson|the problem) over|go back to the (?:beginning|start)|let'?s start over)$/.test(t)) return ctx.single ? "cmd:repeat" : "cmd:part:A";
  // A part said after a correction: "go to, no wait, do part C" / "no, I said part C" (Dec 9). Only the part
  // named last counts, and only when the line ends on it. ("no way": how whisper wrote "no wait" on Jake's clip.)
  // (anchored: a lead-in move, then the correction, then the part. A bare "no" counts only before "I said" / a verb,
  //  so "there's no part C" or "wait, there is no part B" never move him. Dec 9 review.)
  const CORR = "(?:no way|no wait|wait|i said|i mean|i meant|actually|sorry|no(?= (?:i said|i mean|i meant|do|go to|teach|skip to|jump to)\\b))";
  const fix = new RegExp(`^(?:(?:go to|do|teach|skip to|jump to|go back to)(?: the)?(?: part [a-z0-9]+)? )?${CORR}(?: ${CORR})* ((?:just |only )?(?:do |go to |teach |skip to |jump to )?(?:the )?part [a-z0-9]+(?: only| alone)?)$`).exec(t);
  if (fix && !ctx.single) {
    const got = parseLessonNav(fix[1], {});
    if (got?.kind === "part") return `cmd:${got.only ? "only" : "part"}:${got.label.slice(0, 4)}`;
  }
  // "Stop" / "wait" / "hold on": he stops talking. Heard on this Mac, no name needed, nothing sent; the worst a
  // stranger's "stop" can do is pause him. (Dec 7, Jake: "saying stop while he's talking didn't work".)
  // (Dec 8, the fake student: "hold on a second", "stop stop stop" and "hold on hold on" were not heard as stop,
  // because this list was its own and padding was only allowed around moves. One rule now: the lesson decider's
  // isStop, alone or with the same padding a move may have.)
  // "slow down" / "talk faster" / "normal speed" during a lesson: how fast he talks, set on this Mac (Dec 9). Never
  // a bare "slower" / "too fast": with no name it could be an answer ("faster or slower?").
  const sp = isBareSpeed(t) ? null : talkSpeedAsked(t);
  if (sp !== null) return sp < 0 ? "cmd:slower" : sp > 0 ? "cmd:faster" : "cmd:normal_speed";
  if (isStop(t)) return "cmd:stop";
  // (W2 round 8: a lead and then a stop or hush word, "wait stop", "wait, stop", "hold on stop", "hold on, be quiet":
  // he stops, on this Mac. Only a stop: nothing is sent anywhere)
  if (leadThenStop(t)) return "cmd:stop";
  // "Keep going" / "continue": he picks up where he stopped. Heard on this Mac, no name needed, nothing sent.
  // (Dec 8, Jake: "Milo, keep going" was missed once and sat on a card for 4 s twice.)
  if (isResume(t)) return "cmd:resume";
  // (whole-line moves are anchored, so a longer one is safe: "go on to the next part" is 6 words)
  let nav = t.split(" ").length <= 7 ? parseLessonNav(t, { waiting: ctx.waiting }) : null;
  // Dec 7, Jake's Mac: "go back" (0.4 s of voice) came out of the on-device check as 4 words, then as 6, and was
  // dropped both times; the third time it came out as 2 words and worked. Whisper pads a very short clip (a
  // "thank you" on the end, the phrase twice, a stray word before it). So: the control at the start or the end
  // of the line, and everything else only padding. Any other word in the line = not a control.
  if (!nav) {
    // (side talk with padding around it was already turned away above: sideTalk runs the same loop)
    for (const phrase of paddedPhrases(t.split(" "))) {
      if (isStop(phrase)) return "cmd:stop";
      if (isResume(phrase)) return "cmd:resume";
      const got = parseLessonNav(phrase, {}); // (a bare "yes" / "ok" never counts with padding around it)
      if (got) {
        nav = got;
        break;
      }
    }
  }
  if (!nav) return null;
  // (a lesson with no parts to move between: "repeat" is the only move there is)
  if (ctx.single && nav.kind !== "repeat") return null;
  if (nav.kind === "part") return `cmd:${nav.only ? "only" : "part"}:${nav.label.slice(0, 4)}`;
  return `cmd:${nav.kind}`;
}
const LEAD_PHRASES = new Set(["hold on", "hang on", "hold up", "no wait"]);
const STOP_PHRASES = new Set(["stop it", "stop talking", "be quiet", "shut up"]);
const LEAD_WORD = /^(?:oh|um|uh|ok|okay|so|well|wait|hm+|no)$/;
const STOP_ONE = /^(?:stop|shh+|shush|hush|quiet|pause)$/;
/** Lead words ("wait", "hold on", "oh", "no") and stop or hush words only, with at least one stop or hush word:
 *  "wait stop", "hold on be quiet", "oh wait no stop". Read word by word (no repeated regex). (pure) */
function leadThenStop(t: string): boolean {
  const w = t.split(" ").filter(Boolean);
  let stops = 0;
  for (let i = 0; i < w.length; ) {
    const two = i + 1 < w.length ? `${w[i]} ${w[i + 1]}` : "";
    if (STOP_PHRASES.has(two)) (stops++, (i += 2));
    else if (LEAD_PHRASES.has(two)) i += 2;
    else if (STOP_ONE.test(w[i])) (stops++, i++);
    else if (LEAD_WORD.test(w[i])) i++;
    else return false;
  }
  return stops > 0;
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
    let r: WakeResult = wakeAlone(text) ? (wakeAloneStrict(text) ? "woke_alone" : "woke_fuzzy") : heardWake(text) ? "woke" : (localCommand(text, cmds) ?? "no");
    // He was talked over during a lesson and the line has no name in it: let through only if this Mac judges it
    // is for him and about the lesson (src/main/lessonLine.ts). Its words go back to the app, nowhere else here.
    // (L2, Dec 12: everyday words with no name while he is not waiting on an answer are side talk: not read as a
    // lesson line either, so "what was that" / "back up" to a roommate never reach the lesson by this road.)
    // (L3, Dec 12, Jake: a line begun in the 5 s after "Your turn. What do you get?" also passes when it is a short
    // answer, src/main/answerLine.ts. Only the mic sets `answer`, and only for such a line.)
    // (L3 round 2: with `answerOnly`, the two no-name replies are used up: a short answer, or nothing. Never the
    // lesson-line judge, so the window never gets around the reply chain.)
    const said = cmds?.answerOnly
      ? r === "no" && cmds.lesson && cmds.barged === true && !!cmds.answer && answerLine(text, cmds.answer, cmds.about ?? "")
      : r === "no" && cmds?.lesson && cmds.barged === true && ((!sideTalk(text, cmds) && lessonLine(text, cmds.about ?? "")) || (!!cmds.answer && answerLine(text, cmds.answer, cmds.about ?? "")));
    if (said) r = `said:${text.replace(/\s+/g, " ").trim().slice(0, 300)}`;
    // never the words (a control is a label); how many words, and whether controls were listened for, are counts
    d.log?.("wake_check", { result: said ? "said" : r, secs, ms: Date.now() - t0, ...(cmds?.lesson ? { cmds: true, words: tidy(text).split(" ").filter(Boolean).length, ...(r === "no" && controlShape(text) ? { shape: controlShape(text) } : {}) } : {}) });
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
