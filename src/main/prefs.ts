// Small settings the student picks in Home base that the main process has to respect
// (notifications today). Saved on this Mac.

import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_KOKORO_VOICE, KOKORO_VOICES } from "./models";
import { setTalkSpeed, validSpeed } from "./talkSpeed";

/** Which body the new Milo look has: the light on a line, or the black block (3D, or drawn flat). */
export type MiloBody = "light" | "block" | "flat";
export const isMiloBody = (x: unknown): x is MiloBody => x === "light" || x === "block" || x === "flat";
export type Prefs = { notifyAway: boolean; quiet: boolean; quietFrom: number; quietTo: number; noRecord: string[]; okRecord: string[]; autofill: boolean; preflight: boolean; voiceEngine: "kokoro" | "elevenlabs"; kokoroVoice: string; localLecture: boolean; reportConsent: number; newMilo: boolean; miloBody?: MiloBody; newHome?: boolean; talkSpeed: number }; // preflight: "check this" uses the rubric check (beta); autofill: type answers into worksheets (off = show them, the student types) // noRecord: class ids Milo never listens to; okRecord: classes the student said allow recording
const DEFAULTS: Prefs = { notifyAway: true, quiet: true, quietFrom: 23, quietTo: 8, noRecord: [], okRecord: [], autofill: true, preflight: true, voiceEngine: "kokoro", kokoroVoice: DEFAULT_KOKORO_VOICE, localLecture: true, reportConsent: 0, newMilo: false, talkSpeed: 1 }; // voiceEngine: who speaks first (on-device Kokoro, cloud as backup); localLecture: transcribe classes on this Mac; reportConsent: when the student said yes to sending "Milo got this wrong" reports (0 = not yet)
const file = () => path.join(app.getPath("userData"), "prefs.json");
let cache: Prefs | null = null;

export function prefs(): Prefs {
  if (cache) return cache;
  try {
    cache = { ...DEFAULTS, ...(JSON.parse(fs.readFileSync(file(), "utf8")) as Partial<Prefs>) };
  } catch {
    cache = { ...DEFAULTS };
  }
  if (!validSpeed(cache.talkSpeed)) cache.talkSpeed = 1;
  setTalkSpeed(cache.talkSpeed);
  return cache;
}
export function setPrefs(p: Partial<Prefs>): Prefs {
  const next = { ...prefs() };
  if (typeof p.notifyAway === "boolean") next.notifyAway = p.notifyAway;
  if (typeof p.quiet === "boolean") next.quiet = p.quiet;
  if (typeof p.autofill === "boolean") next.autofill = p.autofill;
  if (typeof p.preflight === "boolean") next.preflight = p.preflight;
  if (p.voiceEngine === "kokoro" || p.voiceEngine === "elevenlabs") next.voiceEngine = p.voiceEngine;
  if (typeof p.kokoroVoice === "string" && p.kokoroVoice in KOKORO_VOICES) next.kokoroVoice = p.kokoroVoice;
  if (typeof p.localLecture === "boolean") next.localLecture = p.localLecture;
  if (typeof p.newMilo === "boolean") next.newMilo = p.newMilo;
  if (typeof p.newHome === "boolean") next.newHome = p.newHome;
  if (isMiloBody(p.miloBody)) next.miloBody = p.miloBody;
  if (validSpeed(p.talkSpeed)) next.talkSpeed = p.talkSpeed;
  if (typeof p.reportConsent === "number" && Number.isFinite(p.reportConsent) && p.reportConsent >= 0) next.reportConsent = p.reportConsent;
  if (Number.isInteger(p.quietFrom) && p.quietFrom! >= 0 && p.quietFrom! < 24) next.quietFrom = p.quietFrom!;
  if (Number.isInteger(p.quietTo) && p.quietTo! >= 0 && p.quietTo! < 24) next.quietTo = p.quietTo!;
  if (Array.isArray(p.noRecord)) next.noRecord = Array.from(new Set(p.noRecord.filter((x) => typeof x === "string" && x))).slice(0, 50);
  if (Array.isArray(p.okRecord)) next.okRecord = Array.from(new Set(p.okRecord.filter((x) => typeof x === "string" && x))).slice(0, 50);
  // a class can't be both: the newest choice wins
  if (Array.isArray(p.okRecord)) next.noRecord = next.noRecord.filter((x) => !next.okRecord.includes(x));
  else if (Array.isArray(p.noRecord)) next.okRecord = next.okRecord.filter((x) => !next.noRecord.includes(x));
  cache = next;
  setTalkSpeed(next.talkSpeed);
  try {
    fs.writeFileSync(file(), JSON.stringify(next), { mode: 0o600 });
  } catch {
    /* keep it in memory */
  }
  return next;
}

/** The prefs the windows see: MILO_NEW_LOOK=1 turns the new Milo look on for testing, whatever was saved, and
 *  MILO_BLOCK=1 (or MILO_BLOCK=flat) turns it on as the black block. MILO_HOME=1 turns on the new Home base, and the
 *  black block with it. (pure) */
export function withEnv(p: Prefs, env: Record<string, string | undefined> = process.env): Prefs {
  if (env.MILO_HOME === "1") return { ...p, newHome: true, newMilo: true, miloBody: env.MILO_BLOCK === "flat" ? "flat" : "block" };
  if (env.MILO_BLOCK === "1" || env.MILO_BLOCK === "flat") return { ...p, newMilo: true, miloBody: env.MILO_BLOCK === "1" ? "block" : "flat" };
  return env.MILO_NEW_LOOK === "1" ? { ...p, newMilo: true } : p;
}

/** The hidden unlock (Cmd+Option+Shift+M, for Jake): what to save and the one line to show. Flips what the windows
 *  see now, so it always toggles from what is on screen. (pure) */
export const NEW_LOOK_KEY = "CommandOrControl+Alt+Shift+M";
export function newLookToggle(p: Prefs, env: Record<string, string | undefined> = process.env): { patch: Partial<Prefs>; line: string } {
  const on = !withEnv(p, env).newMilo;
  return { patch: { newMilo: on }, line: on ? "New Milo look on" : "New Milo look off" };
}

/** Copied text that reads like a rubric or assignment instructions. (pure) */
export function looksLikeRubric(t: string): boolean {
  if (!t || t.length < 60 || t.length > 20000) return false;
  const hits = (t.match(/\b(rubric|criteria|points?|pts|requirements?|must|should|at least|minimum|maximum|words?|pages?|sources?|citations?|format|grading|include|exemplary|proficient)\b/gi) ?? []).length;
  return hits >= 3;
}

/** Milo records whenever the student asks, except in classes they switched off. (pure)
 *  ("ask" stays in the type for older callers; it's no longer returned.) */
export function recordDecision(classId: string | null, p: Pick<Prefs, "noRecord" | "okRecord">, _confirmed: boolean): "record" | "never" | "ask" {
  if (classId && p.noRecord.includes(classId)) return "never";
  return "record";
}

/** Is this hour inside quiet hours? Handles ranges that cross midnight (23 to 8). (pure) */
export function inQuiet(hour: number, from: number, to: number): boolean {
  if (from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}
