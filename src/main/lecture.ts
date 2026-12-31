// The lecture listener. Reliability first:
//  1. Every few minutes of audio is SAVED TO DISK before anything else (nothing is lost if the internet drops).
//  2. Each piece is turned into text on its own, on this Mac (whisper.cpp). What it can't do yet waits and is tried again after class and at
//     the next launch. Only a piece this Mac failed at (or a Mac that can't) goes to our server (docs/cost-plan.md, part 4).
//  3. The Mac is kept awake while recording.
//  4. After class: one transcript, then notes, key terms, "the professor flagged" and flashcards, filed to the class.
// Audio is deleted once it's transcribed (unless the student keeps it). Milo never speaks during class.

import { app, powerSaveBlocker } from "electron";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { saves } from "./costPlan";
import { isPaused } from "./pause";
import { prefs, setPrefs, recordDecision } from "./prefs";
import { account, backend } from "./account";
import { log as bb } from "./blackbox";
import { callTool, persona } from "./brain";
import { models } from "./gateway";
import { addNote, removeNote, setNoteCourse } from "./kitipc";
import { moveItem, saveItem } from "./library";
import { classById, classNamed } from "./classes";
import { calendarNow, googleStatus } from "./google";
import { EarsHealth, hearChunk, NotHeard } from "./whisper";
import { canHear, localEars, waitForEars } from "./onDevice";
import { writeSafe } from "./safeFile";
import { minutesText, notesMiss, notesText, scheduleMatch, usableNotes, type LectureNotes } from "./lectureNotes";

type Meta = { id: string; course: string; classId: string | null; startedAt: number; endedAt?: number; chunks: number; done?: boolean; noteId?: string; studyId?: string; keepAudio?: boolean; how?: string; /** when the notes were first due, and in which launch */ due?: { at: number; launch: string }; /** pieces this Mac really tried and couldn't hear */ fails?: Record<number, Fail>; /** when each piece began */ times?: Record<number, number>; /** pieces the note says couldn't be heard (their audio stays) */ gaps?: number[] };
type Fail = { count: number; /** one try was after class */ late: boolean; /** every try heard no words */ noWords: boolean };
const LAUNCH = randomUUID();
const FAILS_FOR_SERVER = 3, MODEL_WAIT_MS = 3 * 60_000, GIVE_UP_MS = 24 * 3600_000, HEAR_END_MS = 4 * 24 * 3600_000, PIECE_MS = 120_000;
const root = () => path.join(app.getPath("userData"), "lectures");
const dirOf = (id: string) => path.join(root(), id);
const pad = (n: number) => String(n).padStart(3, "0");
const readMeta = (id: string): Meta | null => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dirOf(id), "meta.json"), "utf8"));
  } catch {
    return null;
  }
};
const writeMeta = (m: Meta) => writeSafe(path.join(dirOf(m.id), "meta.json"), JSON.stringify(m));
/** While a class is being kept: a full disk must not stop it. What is in memory goes on. */
const keepMeta = (m: Meta) => {
  try {
    writeMeta(m);
  } catch (e) {
    bb("lecture", "save_failed", { error: (e as Error).message.slice(0, 80) });
  }
};

let current: Meta | null = null;
let awake: number | null = null;
let queue: Promise<void> = Promise.resolve();
export const lectureNow = () => (current ? { id: current.id, course: current.course, startedAt: current.startedAt, chunks: current.chunks } : null);

/** Which class is this? 1) the one they named 2) what's on their calendar right now 3) the class they had at this time last week. */
async function whichClass(said: string): Promise<{ cls: ReturnType<typeof classNamed>; how: string }> {
  const named = classNamed(said.replace(/\b(listen|record|lecture|class|lesson|notes?|take|start|my|the|this|to|on|for|mode)\b/gi, " "));
  if (named) return { cls: named, how: "named" };
  try {
    if (googleStatus().connected) {
      for (const ev of await calendarNow()) {
        const c = classNamed(ev.title);
        if (c) return { cls: c, how: "calendar" };
      }
    }
  } catch {
    /* calendar is a nice-to-have */
  }
  const past: { classId: string | null; startedAt: number }[] = [];
  try {
    for (const d of fs.readdirSync(root())) {
      const m = readMeta(d);
      if (m?.noteId) past.push({ classId: m.classId, startedAt: m.startedAt }); // only real lectures that made notes
    }
  } catch {
    /* first lecture */
  }
  const id = scheduleMatch(past, Date.now());
  if (id && classById(id)) return { cls: classById(id), how: "schedule" };
  return { cls: null, how: "unknown" };
}

export type LectureStart = Meta | { blocked: "class" | "paused" | "ask"; course: string; classId?: string | null };

export async function startLecture(said: string, confirmed = false): Promise<LectureStart> {
  if (current) return current;
  if (isPaused()) return { blocked: "paused", course: "" };
  const { cls, how } = await whichClass(said).catch(() => ({ cls: null, how: "unknown" }));
  const d = recordDecision(cls?.id ?? null, prefs(), confirmed);
  if (d === "never") {
    bb("lecture", "blocked", { how });
    return { blocked: "class", course: cls!.name };
  }
  if (d === "ask") return { blocked: "ask", course: cls?.name ?? "", classId: cls?.id ?? null };
  const id = `lec-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
  fs.mkdirSync(dirOf(id), { recursive: true });
  current = { id, course: cls?.name ?? "", classId: cls?.id ?? null, startedAt: Date.now(), chunks: 0, how };
  writeMeta(current);
  // keep the Mac (and Milo) awake through the whole class
  awake = powerSaveBlocker.start("prevent-app-suspension");
  if (prefs().localLecture) localEars.prepare(); // first lecture: fetch the on-device model in the background
  bb("lecture", "start", { course: current.course || null, how });
  return current;
}

/** "Not in this class": stop right now and throw away everything recorded. No transcript, no notes.
 *  If Milo knew the class, it goes on the never-record list so it won't happen again. */
export function discardLecture(): { ok: boolean; course: string; remembered: boolean } {
  const m = current;
  if (!m) return { ok: false, course: "", remembered: false };
  current = null;
  if (awake != null) {
    powerSaveBlocker.stop(awake);
    awake = null;
  }
  try {
    fs.rmSync(dirOf(m.id), { recursive: true, force: true });
  } catch {
    /* already gone */
  }
  let remembered = false;
  if (m.classId) {
    setPrefs({ noRecord: [...prefs().noRecord, m.classId] });
    remembered = true;
  }
  bb("lecture", "discarded", { known: !!m.classId });
  return { ok: true, course: m.course, remembered };
}

/** A few minutes of audio (16 kHz mono WAV). Saved first, then transcribed in the background. False: it isn't kept. */
export function addChunk(id: string, n: number, wav: ArrayBuffer) {
  if (current?.id !== id && !fs.existsSync(dirOf(id))) return false; // discarded: drop the late audio
  const m = current?.id === id ? current : readMeta(id);
  if (!m) return false;
  // a restarted window counts from 0 again: its pieces go after the ones that are here, never over them
  const at = n < m.chunks ? m.chunks : n;
  const file = path.join(dirOf(id), `chunk-${pad(at)}.wav`);
  m.chunks = at + 1; // (also when it can't be saved: the note says what is missing)
  m.times = { ...m.times, [at]: Date.now() - Math.max(0, wav.byteLength - 44) / 32 };
  try {
    fs.writeFileSync(file, Buffer.from(wav));
  } catch (e) {
    try {
      fs.rmSync(file, { force: true }); // (half a piece is no piece)
    } catch {
      /* nothing there */
    }
    bb("lecture", "save_failed", { n: at, error: (e as Error).message.slice(0, 80) });
    keepMeta(m);
    return false;
  }
  keepMeta(m);
  queue = queue.then(async () => void (await transcribeChunk(id, at))).catch(() => {});
  return true;
}

let grant: { token: string; until: number } | null = null;
/** A short-lived Deepgram pass from Milo's backend, so the audio goes straight to Deepgram (big uploads through the backend timed out). */
async function deepgramGrant(): Promise<string | null> {
  if (grant && Date.now() < grant.until) return grant.token;
  const res = await backend("deepgram-token", { body: "{}" }).catch(() => null);
  if (!res?.ok) return null;
  const d = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!d.access_token) return null;
  grant = { token: d.access_token, until: Date.now() + Math.max(60, (d.expires_in ?? 600) - 60) * 1000 };
  return grant.token;
}
async function hear(wav: Buffer): Promise<string | null> {
  // 1) a Deepgram key on this Mac (development)  2) signed in: a short-lived pass from the backend  3) the backend's own route
  let auth = process.env.DEEPGRAM_API_KEY ? `Token ${process.env.DEEPGRAM_API_KEY}` : null;
  if (!auth && account().signedIn) {
    const t = await deepgramGrant();
    if (t) auth = `Bearer ${t}`;
  }
  if (!auth) {
    if (!account().signedIn) throw new Error("no way to transcribe");
    const res = await backend("stt", { body: new Uint8Array(wav), contentType: "audio/wav", signal: AbortSignal.timeout(90000) }).catch(() => null);
    if (!res || !res.ok) throw new Error(`backend ${res?.status ?? "offline"}`);
    return (((await res.json()) as { text?: string }).text ?? "").trim();
  }
  const res = await fetch("https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&paragraphs=true&language=en", {
    method: "POST",
    headers: { Authorization: auth, "content-type": "audio/wav" },
    body: new Uint8Array(wav),
    signal: AbortSignal.timeout(90000),
  });
  if (res.status === 401 && auth.startsWith("Bearer")) grant = null; // expired pass: get a new one next try
  if (!res.ok) throw new Error(`deepgram ${res.status}`);
  const d = (await res.json()) as { results?: { channels?: { alternatives?: { transcript?: string; paragraphs?: { transcript?: string } }[] }[] } };
  const alt = d.results?.channels?.[0]?.alternatives?.[0];
  return (alt?.paragraphs?.transcript ?? alt?.transcript ?? "").trim();
}

/** The server has no room for more lecture audio. Not asked again for a while; tryLater comes back. */
class ServerFull extends Error {
  constructor(public month: boolean) {
    super(month ? "month_limit" : "lecture_limit");
  }
}
let full: { until: number; month: boolean } | null = null;
let noRoute = false; // the server is from before lecture-stt
/** A piece this Mac couldn't hear (LECTURE_LOCAL): our server does it, and counts it. */
async function serverHear(wav: Buffer): Promise<string | null> {
  if (process.env.DEEPGRAM_API_KEY) return hear(wav); // (a developer's own key: straight to Deepgram)
  if (full && Date.now() < full.until) throw new ServerFull(full.month);
  const res = await backend("lecture-stt", { body: new Uint8Array(wav), contentType: "audio/wav", signal: AbortSignal.timeout(120_000) }).catch(() => null);
  if (res?.status === 429) {
    const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
    if (error === "lecture_limit" || error === "month_limit") {
      full = { until: Date.now() + 9 * 60_000, month: error === "month_limit" };
      throw new ServerFull(full.month);
    }
  }
  if (res) noRoute = res.status === 404;
  if (!res?.ok) throw new Error(`backend ${res?.status ?? "offline"}`);
  return (((await res.json()) as { text?: string }).text ?? "").trim();
}

/** This Mac has had its tries at this piece. */
const macGaveUp = (f: Fail | undefined) => !!f && f.count >= FAILS_FOR_SERVER && f.late;
function countFail(id: string, n: number, during: boolean, noWords: boolean): Fail | undefined {
  const m = current?.id === id ? current : readMeta(id);
  if (!m) return;
  const was = m.fails?.[n] ?? { count: 0, late: false, noWords: true };
  const f = { count: was.count + 1, late: was.late || !during, noWords: was.noWords && noWords };
  m.fails = { ...m.fails, [n]: f };
  keepMeta(m);
  return f;
}

/** true: its words are on disk. false: it waits. noModel: this Mac can't get its model, so the server may. */
async function transcribeChunk(id: string, n: number, noModel = false): Promise<boolean | ServerFull> {
  const wavFile = path.join(dirOf(id), `chunk-${pad(n)}.wav`);
  const txtFile = path.join(dirOf(id), `chunk-${pad(n)}.txt`);
  if (fs.existsSync(txtFile)) return true;
  if (!fs.existsSync(wavFile)) return false;
  const wav = fs.readFileSync(wavFile);
  const save = saves("LECTURE_LOCAL");
  const during = current?.id === id;
  const onServer = save && (!prefs().localLecture || !canHear() || noModel || macGaveUp((during ? current : readMeta(id))?.fails?.[n]));
  const macOnly = save && !onServer;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      // after class every piece gets its own tries: one bad piece doesn't rest the Mac for the others
      const text = await hearChunk(wavFile, wav, { wantLocal: !onServer && prefs().localLecture, local: localEars, cloud: save ? serverHear : hear, macOnly, health: macOnly && !during ? new EarsHealth() : undefined, log: (e, d) => bb("lecture", e, d) });
      writeSafe(txtFile, text ?? ""); // (all of it or nothing: a full disk never leaves an empty one that counts)
      bb("lecture", "chunk_heard", { n, words: (text ?? "").split(/\s+/).filter(Boolean).length, attempt });
      return true;
    } catch (e) {
      bb("lecture", "chunk_failed", { n, attempt, error: (e as Error).message.slice(0, 80) });
      if (e instanceof ServerFull) return e;
      if (e instanceof NotHeard) {
        if (e.why === "not_ready" || e.why === "resting") return false; // not a try: it waits
        const f = countFail(id, n, during, e.why === "no_words");
        if (during) return false; // class goes on: the next try is after it
        if (macGaveUp(f)) return transcribeChunk(id, n);
      }
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
  return false;
}

/** Before the last pieces are heard: get the model and wait for it. True: it can't be had and they have waited long
 *  enough (a day, or Milo was opened again since the notes were due), so the server may. */
async function noModelFor(m: Meta): Promise<boolean> {
  if (!saves("LECTURE_LOCAL") || !prefs().localLecture || !canHear()) return false;
  if (!Array.from({ length: m.chunks }, (_, n) => n).some((n) => !fs.existsSync(path.join(dirOf(m.id), `chunk-${pad(n)}.txt`)))) return false;
  const state = await waitForEars(MODEL_WAIT_MS);
  if (state === "ready" || !m.due) return false;
  return Date.now() - m.due.at >= GIVE_UP_MS || (state === "failed" && m.due.launch !== LAUNCH);
}

const NOTES_TOOL = {
  name: "lecture_notes",
  description: "Study notes from a class lecture transcript.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "What the lecture was about, short (e.g. 'Z-scores and the normal curve')." },
      summary: { type: "string", description: "3 to 5 sentences: the big ideas." },
      sections: { type: "array", items: { type: "object", properties: { heading: { type: "string" }, points: { type: "array", items: { type: "string" } } }, required: ["heading", "points"] }, description: "The lecture in order, as topics with clear bullet points (definitions, formulas, examples, steps)." },
      key_terms: { type: "array", items: { type: "object", properties: { term: { type: "string" }, definition: { type: "string" } }, required: ["term", "definition"] } },
      exam_alerts: { type: "array", items: { type: "string" }, description: "Anything the professor said will be on a test/exam/quiz, said was important, repeated, or assigned (due dates, readings). Quote closely. Empty if none." },
      flashcards: { type: "array", items: { type: "object", properties: { q: { type: "string" }, a: { type: "string" } }, required: ["q", "a"] }, description: "8 to 20 flashcards on what was actually taught." },
      questions: { type: "array", items: { type: "string" }, description: "2 to 5 things worth reviewing or asking the professor about (unclear or skipped parts)." },
    },
    required: ["title", "summary", "sections", "key_terms", "exam_alerts", "flashcards", "questions"],
  },
};

type Finished = { ok: boolean; text: string; /** nothing is lost, and it is worth another try */ later?: true; lectureId?: string; needsClass?: boolean; noteId?: string; studyId?: string; minutes?: string; title?: string; flashcards?: number; alerts?: number };
const finishing = new Map<string, Promise<Finished>>(); // (never the same class twice at once: that would be two notes)
let again: NodeJS.Timeout | null = null, tries = 0;
/** "I'll finish it when I can": tried again after 10 minutes, then less and less often, for as long as Milo is on. */
function tryLater() {
  if (again) return;
  again = setTimeout(() => {
    again = null;
    if (isPaused()) return tryLater();
    void finishLeftovers().then((n) => void (n && (tries = 0)), () => {});
  }, Math.min(120, 10 * 2 ** tries++) * 60_000);
  again.unref?.();
}
/** Class is over: finish every transcript, make the notes and flashcards, file them, delete the audio. */
export function finishLecture(id = current?.id): Promise<Finished> {
  if (!id) return Promise.resolve({ ok: false, text: "I wasn't listening to a class." });
  const now = finishing.get(id) ?? finish(id).then((r) => (r.later && tryLater(), r)).finally(() => finishing.delete(id));
  finishing.set(id, now);
  return now;
}
async function finish(id: string): Promise<Finished> {
  const m = current?.id === id ? current : readMeta(id);
  if (!m) return { ok: false, text: "I couldn't find that lecture." };
  if (current?.id === id) {
    current = null;
    if (awake !== null && powerSaveBlocker.isStarted(awake)) powerSaveBlocker.stop(awake);
    awake = null;
  }
  m.endedAt = m.endedAt ?? Date.now();
  m.due = m.due ?? { at: Date.now(), launch: LAUNCH };
  keepMeta(m);
  await queue; // whatever's still being heard
  const noModel = await noModelFor(m);
  const waiting: number[] = [];
  let noRoom: ServerFull | null = null;
  for (let n = 0; n < m.chunks; n++) {
    const r = await transcribeChunk(id, n, noModel);
    if (r !== true) waiting.push(n);
    if (r instanceof ServerFull) noRoom = r;
  }
  const disk = readMeta(id);
  if (disk) (m.fails = disk.fails), (m.chunks = Math.max(m.chunks, disk.chunks)); // (counted meanwhile)
  const has = (n: number, ext: "wav" | "txt") => fs.existsSync(path.join(dirOf(id), `chunk-${pad(n)}.${ext}`));
  const heard = Array.from({ length: m.chunks }, (_, n) => n).some((n) => {
    try {
      return !!fs.readFileSync(path.join(dirOf(id), `chunk-${pad(n)}.txt`), "utf8").trim();
    } catch {
      return false;
    }
  });
  // Given up on, and said in the note: a piece that was never saved, and one this Mac can't hear that the server still hasn't heard
  // after days, or (a noisy one, with no words in it) has no way to. Everything else waits: offline, a broken server, no room.
  const long = Date.now() - m.due.at >= HEAR_END_MS;
  const gaps = waiting.filter((n) => {
    if (!has(n, "wav") && !has(n, "txt")) return true;
    const f = m.fails?.[n];
    return saves("LECTURE_LOCAL") && macGaveUp(f) && heard && (long || (f!.noWords && noRoute)); // (no words from any piece yet: the class waits, whole)
  });
  const missing = waiting.length - gaps.length;
  const transcript = Array.from({ length: m.chunks }, (_, n) => {
    try {
      return fs.readFileSync(path.join(dirOf(id), `chunk-${pad(n)}.txt`), "utf8").trim();
    } catch {
      return "";
    }
  })
    .filter(Boolean)
    .join("\n\n");
  const words = transcript.split(/\s+/).filter(Boolean).length;
  const length = minutesText(m.endedAt - m.startedAt);
  bb("lecture", "transcript", { chunks: m.chunks, missing, words });
  if (missing && saves("LECTURE_LOCAL"))
    return { ok: false, later: true, text: !noRoom ? "I saved the whole class. Your notes will come a bit later." : noRoom.month ? "Your class is saved. This month's AI is used up, so your notes come later." : "Your class is saved. You're out of lecture listening for now, so your notes come later." };
  if (missing) return { ok: false, later: true, text: `I saved the whole class, but couldn't turn ${missing} part${missing > 1 ? "s" : ""} into text yet (no internet?). I'll finish it when I can.` };
  if (words < 40) {
    m.done = true;
    m.gaps = gaps;
    keepMeta(m);
    const unsaved = gaps.length === m.chunks && gaps.every((n) => !has(n, "wav"));
    return { ok: false, text: unsaved ? "I couldn't save that class's recording. Your disk may be full." : "I barely heard anything in that class. Next time, sit closer or use AirPods." };
  }

  const said = transcript.slice(0, 180000);
  const write = (model: string, extra: { max_tokens: number; effort?: "medium" }) =>
    callTool<LectureNotes>(
      {
        model,
        ...extra,
        what: "lecture",
        system: `${persona()}\nTurn a class lecture transcript into excellent study notes for a college student. Be accurate: only what was actually said. Keep formulas and numbers exact.${m.course ? ` The class is ${m.course}.` : ""}`,
        tools: [NOTES_TOOL],
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: `Lecture transcript (${length}):\n\n${said}` }],
      },
      NOTES_TOOL.name
    );
  let r: Awaited<ReturnType<typeof write>>;
  let shorter = false;
  if (saves("LECTURE_NOTES")) {
    // the small model writes them; thin or wrong against the transcript, the big one does it again
    const small = await write(models.fast(), { max_tokens: 12000, effort: "medium" });
    const miss = small.ok ? notesMiss(small.data, said) : ["no_answer"];
    if (miss.length) bb("lecture", "notes_again", { miss: miss.join(",") });
    r = miss.length ? await write(models.smart(), { max_tokens: 8000 }) : small;
    if (!r.ok && /this month's AI/i.test(r.text) && small.ok && usableNotes(small.data)) (r = small), (shorter = true); // never lose the class
  } else r = await write(models.smart(), { max_tokens: 8000 });
  if (!r.ok) return { ok: false, later: true, text: `I have the full transcript, but couldn't make notes yet: ${r.text}` };
  const n = { ...r.data, sections: r.data.sections ?? [], key_terms: r.data.key_terms ?? [], exam_alerts: r.data.exam_alerts ?? [], flashcards: r.data.flashcards ?? [], questions: r.data.questions ?? [] };
  const date = new Date(m.startedAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const told = [...(shorter ? ["A shorter version: this month's AI is used up."] : []), ...gapLines(m, gaps)];
  const note = addNote({ title: `${n.title}${m.course ? "" : ""}`, course: m.course || "General", body: notesText(n, { course: m.course, date, length, note: told.join("\n") || undefined }, transcript) });
  // not on the disk: the class isn't done, and its recording stays
  if (!note) return { ok: false, later: true, text: "I made your notes, but couldn't save them on this Mac. It may be full. I kept the recording and I'll try again." };
  const study = !n.flashcards.length
    ? null
    : saveItem({
      app: "study",
      title: `${n.title}: flashcards`,
      classId: m.classId,
      data: {
        title: `${n.title}: flashcards`,
        subject: m.course || "",
        say: "",
        items: n.flashcards.map((c, i) => ({ id: `${id}-${i}`, kind: "card", skill: n.title, prompt: c.q, answer: c.a, hint: "", steps: [], graph: null })),
      },
    });
  m.done = true;
  m.noteId = note.id;
  m.studyId = study?.id;
  m.gaps = gaps;
  writeMeta(m);
  // the audio's job is done: delete it (the transcript is in the note)
  if (!m.keepAudio) for (let i = 0; i < m.chunks; i++) if (!gaps.includes(i)) fs.rmSync(path.join(dirOf(id), `chunk-${pad(i)}.wav`), { force: true });
  bb("lecture", "notes", { sections: n.sections.length, terms: n.key_terms.length, alerts: n.exam_alerts.length, cards: n.flashcards.length, words });
  return { ok: true, text: "", lectureId: id, needsClass: !m.classId, noteId: note.id, studyId: study?.id, minutes: length, title: n.title, flashcards: study ? n.flashcards.length : 0, alerts: n.exam_alerts.length };
}
/** "About 4 minutes around 10:42 couldn't be heard.", one line for each stretch. */
function gapLines(m: Meta, gaps: number[]): string[] {
  const runs: number[][] = [];
  for (const n of gaps) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === n - 1) last.push(n);
    else runs.push([n]);
  }
  return runs.map((r) => {
    const at = new Date(m.times?.[r[0]] ?? m.startedAt + r[0] * PIECE_MS).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/, "");
    return `About ${(r.length * PIECE_MS) / 60_000} minutes around ${at} couldn't be heard.`;
  });
}
/** "Which class was that?" -> "stats": file the notes and flashcards there, and remember the time slot for next week. */
export function fileLecture(lectureId: string, said: string): string | null {
  const m = readMeta(lectureId);
  const c = classNamed(said);
  if (!m || !c) return null;
  m.course = c.name;
  m.classId = c.id;
  writeMeta(m);
  if (m.noteId) setNoteCourse(m.noteId, c.name);
  if (m.studyId) moveItem(m.studyId, c.id);
  bb("lecture", "filed", {});
  return c.name;
}
/** Remove a lecture completely (tests clean up after themselves, so they don't teach the time-slot guess). */
export const removeLecture = (id: string) => fs.rmSync(dirOf(id), { recursive: true, force: true });
export const forgetLectureNote = (noteId: string) => removeNote(noteId);

/** At launch: a class that ended without notes (Milo quit, no internet) gets finished now. */
export async function finishLeftovers(): Promise<number> {
  let fixed = 0;
  try {
    for (const id of fs.readdirSync(root())) {
      const m = readMeta(id);
      if (!m || m.done || current?.id === id) continue;
      if (isPaused()) {
        tryLater();
        break;
      }
      const r = await finishLecture(id).catch(() => null);
      if (r?.ok) fixed++;
    }
  } catch {
    /* no lectures yet */
  }
  if (fixed) bb("lecture", "leftovers_finished", { fixed });
  return fixed;
}
