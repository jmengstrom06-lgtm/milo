// The channels of a lesson (registerKit calls this): start one from a study guide or an exam topic, go on with it, start it
// over, and one more example after a miss. The lesson is a library item, so the place is on disk after every step; what
// only this file knows are the sections being made ahead, so that the student never waits for the next one.
//
// Two write to the item: the window (the section the student is on) and main (the sections still to come). Main always
// reads it again right before it writes, and what the window saves goes through mergeLesson: neither undoes the other.
import { app, ipcMain, net } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import type { ApiErr, ApiOk } from "./brain";
import { classFilesOn, loadIndex } from "./classFiles";
import { classById, type Klass } from "./classes";
import { itemDeps, type More } from "./classSet";
import { loadMap } from "./examMapStore";
import { listItems, onLibraryChange, onRowIn, onWindowSave, saveItem, type LibItem } from "./library";
import { isPaused } from "./pause";
import type { ClassItem, ClassSet } from "./studyItems";
import { hasPlan } from "./studyToday";
import { cameLater, fitLesson, lessonIn, LOST, makeSection, mergeLesson, moreQuestions, nextStep, noQuestions, planFor, putBack, resumeOf, sectionsFor, topicFor, withProgress, wrongs, type Course, type LessonData, type LessonFrom, type LessonStep, type SectionDeps } from "./studyLesson";
import { budget, roomAhead, workedAhead } from "./usage";

const NOT_YOURS: ApiErr = { ok: false, text: "I don't know that class." };
const GONE: ApiErr = { ok: false, text: "I can't find that lesson any more." };
const FAILED: ApiErr = { ok: false, text: "I couldn't get that ready just now. Your place is kept. Try again." };
/** A lesson filed under no class (its class was removed): taught as general. */
const NO_CLASS = { id: "", name: "", code: "", subject: "other", color: "" } as Klass;
/** `growing`: its questions follow on kit:study-more. `resumed`: there was one already, at its place. */
export type LessonReply = { ok: true; item: LibItem; step?: LessonStep["step"]; missed?: boolean; growing?: true; resumed?: true } | { ok: true; items: ClassItem[] } | { ok: true; planned: boolean } | ApiErr;
type Tell = { step: (line: string) => void; more: (m: More) => void };

const text = (x: unknown, n = 200): string => (typeof x === "string" ? x.trim().slice(0, n) : "");
const ownClass = (id: unknown): Klass | null => (typeof id === "string" ? classById(id) : null);
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
type Note = { id: string; title?: string; body?: string; kind?: string };
function guideNote(id: string): Note | null {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "notes.json"), "utf8")) as Note[];
    return all.find((n) => n?.id === id && n.kind === "guide") ?? null;
  } catch {
    return null;
  }
}

// ---------- the stored lesson ----------
type Kept = { it: LibItem; d: LessonData };
function kept(id: string): Kept | null {
  const it = listItems({ app: "study" }).find((x) => x.id === id);
  const d = lessonIn(it?.data);
  return it && d ? { it, d } : null;
}
const write = (it: LibItem, d: LessonData): LibItem | null => saveItem({ id: it.id, app: "study", title: it.title, data: fitLesson(d) });

/** Where a lesson's words come from: read again every time, so a switch that was turned off counts at once. */
function sourceOf(k: Klass, from: Course["from"]): LessonFrom {
  const ix = classFilesOn(k.id) ? loadIndex(k.id) : null;
  if (from.kind === "guide") {
    const n = guideNote(from.id);
    return { ix, guide: { title: from.title, body: String(n?.body ?? "") } };
  }
  const t = loadMap(k.id)?.topics.find((x) => x.key === from.id);
  return { ix, topic: { name: from.title, detail: t?.detail ?? "", pieces: t?.files.flatMap((f) => f.pieces) ?? [] } };
}
const depsFor = (k: Klass, c: Course, i: number, step?: Tell["step"]): SectionDeps => {
  const q = sourceOf(k, c.from);
  return { ...itemDeps(k), step, ix: q.ix, plan: planFor(c, i, q), topic: topicOf(k, c, i)?.name };
};
/** The exam topic the answers of section `i` count for. */
const topicOf = (k: Klass, c: Course, i: number) => topicFor(c.from.kind === "topic" ? c.from.title : c.sections[i].title, loadMap(k.id)?.topics ?? []);
/** Made from the class's pages? Then it is not opened once they are switched off. */
const fromFiles = (s: ClassSet) => s.items.some((x) => x.src) || !!s.lesson?.points.some((p) => p.src);
const mayOpen = (k: Klass, s: ClassSet) => !fromFiles(s) || (!!classById(k.id) && classFilesOn(k.id));
const classOf = (it: LibItem): Klass => classById(it.classId) ?? NO_CLASS;

// ---------- the sections to come ----------
/** Sections being made, or made and not used yet: by lesson, section, and how often it was told. */
const making = new Map<string, Promise<ApiOk<ClassSet> | ApiErr>>();
const slot = (id: string, c: Course, i: number) => `${id}|${i}|${c.sections[i].set ? c.sections[i].retaught + 1 : 0}`;
/** Section `i`, new or told another way. Asked for twice, it is made once. */
function section({ it, d }: Kept, i: number, step?: Tell["step"]): Promise<ApiOk<ClassSet> | ApiErr> {
  const key = slot(it.id, d.course, i);
  let p = making.get(key);
  if (!p) {
    p = makeSection(d.course, i, depsFor(classOf(it), d.course, i, step))
      .catch((): ApiErr => FAILED)
      .then((r) => {
        bb("lesson", "section", { i, of: d.course.sections.length, again: !!d.course.sections[i].set, ok: r.ok, points: r.ok ? r.data.lesson?.points.length ?? 0 : 0, items: r.ok ? r.data.items.length : 0 });
        if (!r.ok) making.delete(key);
        return r;
      });
    making.set(key, p);
  }
  return p;
}
/** How much of a usual study set a section of a lesson is, and one more example. */
const SECTION = 0.4, EXAMPLE = 0.2;
const mayBuild = () => budget() === "ok" && roomAhead(SECTION) && !isPaused() && net.isOnline();
/** A section nobody pressed for yet. (Asked for twice, it is one piece of work.) */
const early = (k: Kept, i: number) => {
  if (!making.has(slot(k.it.id, k.d.course, i))) workedAhead(SECTION);
  return section(k, i);
};
/** While the student works: the next section, and after two misses this one told another way. */
function ahead(id: string): void {
  const k = kept(id);
  if (!k || !mayBuild()) return;
  const { course } = k.d;
  const s = course.sections[course.i];
  if (s.status === "now" && s.retaught < 1 && wrongs(s) >= LOST) void early(k, course.i);
  const j = course.i + 1;
  if (!course.sections[j] || course.sections[j].set) return;
  if (!mayBuild()) return; // (the one above may have been the last piece for today)
  void early(k, j).then((r) => {
    const now = r.ok ? kept(id) : null; // (the student went on meanwhile: only this section is put in)
    if (!r.ok || !now || now.d.course.sections[j].set) return;
    write(now.it, { ...now.d, course: { ...now.d.course, sections: now.d.course.sections.map((x, n) => (n === j ? { ...x, set: r.data } : x)) } });
    making.delete(slot(id, k.d.course, j));
  });
}

// ---------- start ----------
const starting = new Map<string, Promise<LessonReply>>();
/** The questions of a first section that opened without them, by lesson: they are waited for, not made a second time. */
const coming = new Map<string, Promise<unknown>>();
function start(k: Klass, from: Course["from"], tell: Tell): Promise<LessonReply> {
  const had = resumeOf(listItems({ classId: k.id, app: "study" }).filter((x) => { const f = lessonIn(x.data)?.course.from; return f?.kind === from.kind && f.id === from.id; }), Date.now());
  const there = had && kept(had.id);
  if (there) return Promise.resolve({ ok: true, item: there.it, resumed: true });
  const plans = sectionsFor(sourceOf(k, from));
  const course: Course = { v: 1, from, i: 0, sections: plans.sections.map((s, n) => ({ title: s.title, key: s.key, status: n ? "todo" : "now", set: null, progress: null, retaught: 0 })) };
  bb("lesson", "start", { class: k.id, from: from.kind, sections: course.sections.length, general: plans.general });
  if (course.sections.length > 1) tell.step(`${course.sections.length} short parts. First, ${course.sections[0].title}`);
  return new Promise((resolve) => {
    const setId = newId();
    let item: LibItem | null = null;
    const open = (set: ClassSet, growing: boolean) => {
      const mine = { ...set, id: setId, classId: k.id };
      const d: LessonData = withProgress({ set: mine, mode: "learn", progress: null, course }, null);
      item = saveItem({ app: "study", title: `Lesson: ${from.title}`, classId: k.id, data: fitLesson(d) });
      resolve(item ? { ok: true, item, ...(growing ? { growing: true as const } : {}) } : FAILED);
    };
    const all = makeSection(course, 0, { ...depsFor(k, course, 0, tell.step), taught: (set) => (open(set, true), item && coming.set(item.id, all)) })
      .catch((): ApiErr => FAILED)
      .then((r) => {
        if (!item) {
          if (!r.ok) return resolve(r);
          open(r.data, false);
        } else {
          // it is open already: its questions join it, on disk and on screen
          const now = kept((item as LibItem).id);
          const there = (now?.d ?? (item.data as LessonData)).set.items;
          const items = r.ok ? r.data.items.filter((x) => !there.some((y) => y.id === x.id)) : [];
          if (now && now.d.set.id === setId && items.length) write(now.it, withProgress({ ...now.d, set: { ...now.d.set, items: [...there, ...items] } }, now.d.progress));
          tell.more({ id: setId, items, done: true, say: (item.data as LessonData).set.say, note: r.ok ? r.data.note : "" });
        }
        if (item) ahead((item as LibItem).id);
      });
    void all.finally(() => item && coming.delete(item.id));
  });
}

// ---------- on ----------
const going = new Map<string, Promise<LessonReply>>();
/** One thing at a time in one lesson: a second tap gets the answer of the first. */
function once(id: string, f: () => Promise<LessonReply>): Promise<LessonReply> {
  const now = going.get(id);
  if (now) return now;
  const p = f().catch((e): LessonReply => {
    bb("lesson", "failed", { error: String((e as Error)?.message ?? e).slice(0, 80) });
    return FAILED;
  }).finally(() => going.delete(id));
  going.set(id, p);
  return p;
}
const inClass = (it: LibItem, set: ClassSet): LessonData["set"] => ({ ...set, id: newId(), ...(it.classId ? { classId: it.classId } : {}) });

/** `past`: it could not be told another way just now, so he goes on, and it stays a weak topic. */
async function goOn(id: string, past = false): Promise<LessonReply> {
  let never = false; // no question could be made for it
  await coming.get(id);
  const k = kept(id);
  if (!k) return GONE;
  const { course, progress } = k.d;
  const at = course.i;
  /** Started over meanwhile: what was being made for the old place changes nothing. */
  const moved = (now: Kept) => now.d.set.id !== k.d.set.id;
  // its questions never came (Milo was closed meanwhile): they are made now, and it goes on with them
  if (noQuestions(course.sections[at]) && progress?.finished && course.sections[at].status === "now") {
    const r = await moreQuestions(course, at, 2, depsFor(classOf(k.it), course, at));
    const now = kept(id);
    if (!now) return GONE;
    if (moved(now)) return { ok: true, item: now.it, step: "stay" };
    if (r.ok) {
      const set = { ...now.d.set, items: [...now.d.set.items, ...r.data.map((x) => ({ ...x, worked: false }))] };
      const item = write(now.it, withProgress({ ...now.d, set }, { ...progress, i: now.d.set.items.length, finished: false }));
      return item ? { ok: true, item, step: "stay" } : FAILED;
    }
    if (!r.ok && !net.isOnline()) return r;
    never = true;
  }
  const told: LessonStep = never ? { step: course.sections[at + 1] ? "next" : "finished", missed: false } : nextStep(course);
  const step: LessonStep = past && told.step === "again" ? { step: course.sections[at + 1] ? "next" : "finished", missed: true } : told;
  if (step.step === "stay") {
    // questions that came after he was through what was on screen: he goes on with those
    const later = cameLater(course.sections[at]);
    const item = later === null || !progress ? k.it : write(k.it, withProgress(k.d, { ...progress, i: later, finished: false, of: undefined }));
    return item ? { ok: true, item, step: "stay" } : FAILED;
  }
  const done = (c: Course): Course => ({ ...c, sections: c.sections.map((s, n) => (n === at ? { ...s, status: "done" } : s)) });
  if (step.step === "finished") {
    const item = write(k.it, { ...k.d, course: done(course) });
    bb("lesson", "finished", { sections: course.sections.length });
    return item ? { ok: true, item, ...step } : FAILED;
  }
  const again = step.step === "again";
  const to = again ? at : at + 1;
  const mine = classOf(k.it);
  let from = k; // (a section that was made from the files, and they are off now: made again without them)
  if (!again && course.sections[to].set && !mayOpen(mine, course.sections[to].set!)) from = { it: k.it, d: { ...k.d, course: { ...course, sections: course.sections.map((s, n) => (n === to ? { ...s, set: null } : s)) } } };
  const ready = again ? null : from.d.course.sections[to].set;
  const key = slot(id, from.d.course, to);
  let r = ready ? { ok: true as const, data: ready } : await section(from, to);
  if (r.ok && !mayOpen(mine, r.data)) {
    making.delete(key);
    r = await section(from, to);
  }
  if (!r.ok) return again ? goOn(id, true) : r;
  const now = kept(id);
  if (!now) return GONE;
  if (moved(now) || now.d.course.i !== at || now.d.course.sections[at].retaught !== course.sections[at].retaught) return { ok: true, item: now.it, step: "stay" };
  making.delete(key);
  const c = again ? now.d.course : done(now.d.course);
  const next: Course = { ...c, i: to, sections: c.sections.map((s, n) => (n === to ? { ...s, status: "now", retaught: again ? s.retaught + 1 : s.retaught } : s)) };
  const item = write(now.it, withProgress({ ...now.d, set: inClass(now.it, r.data), course: next }, null));
  if (!item) return FAILED;
  ahead(id);
  return { ok: true, item, ...step };
}

/** From the first section again. What is still there of it is used again: only what was cut off is made new. */
async function startOver(id: string): Promise<LessonReply> {
  await coming.get(id);
  const k = kept(id);
  if (!k) return GONE;
  const whole = (s: ClassSet | null) => (s && s.items.length > 1 && s.items.some((x) => x.steps?.length) ? s : null);
  const course: Course = { ...k.d.course, i: 0, sections: k.d.course.sections.map((s, n) => ({ ...s, status: n ? "todo" : "now", set: whole(s.set), progress: null, retaught: 0 })) };
  const r = course.sections[0].set ? { ok: true as const, data: course.sections[0].set } : await section({ it: k.it, d: { ...k.d, course } }, 0);
  if (!r.ok) return r;
  making.delete(slot(id, course, 0));
  const item = write(k.it, withProgress({ ...k.d, set: inClass(k.it, r.data), course }, null));
  if (!item) return FAILED;
  ahead(id);
  return { ok: true, item, step: "next", missed: false };
}

/** A different example on what was just missed. The window puts it in its set, right after the one that was missed.
 *  `unasked`: nobody pressed for it yet. Then it is made only while there is room for work ahead (usage.ts); none: it waits for the press. */
async function another(id: string, itemId: string, unasked: boolean): Promise<LessonReply> {
  const k = kept(id);
  if (!k) return GONE;
  if (unasked && (budget() !== "ok" || !roomAhead(EXAMPLE))) return { ok: true, items: [] };
  if (unasked) workedAhead(EXAMPLE);
  const { course, set } = k.d;
  const r = await moreQuestions(course, course.i, 1, depsFor(classOf(k.it), course, course.i), set.items.find((x) => x.id === itemId)?.prompt);
  return r.ok ? { ok: true, items: r.data.map((x) => ({ ...x, worked: false })) } : r;
}

/** For the last page: does Today's 10 go on with this class? */
function planned(id: string): LessonReply {
  const k = kept(id);
  if (!k) return GONE;
  const cls = classById(k.it.classId);
  return { ok: true, planned: !!cls && hasPlan(cls) };
}

// ---------- a Milo that knows no lessons ----------
/** It opens the section's set, and saves only that. So each lesson's course is also kept here, small: no words of the
 *  sets, which are made again when they are needed. */
type Copy = { course: Course; ids: (string | undefined)[] };
const copiesFile = () => path.join(app.getPath("userData"), "lesson-places.json");
/** A copy has no words: read as a lesson, it needs a question. */
const ANY_SET = { items: [{ id: "", skill: "", prompt: "", answer: "", steps: [] }] };
let copies: Record<string, Copy> | null = null;
function allCopies(): Record<string, Copy> {
  if (copies) return copies;
  try {
    const raw = JSON.parse(fs.readFileSync(copiesFile(), "utf8")) as Record<string, Partial<Copy> | null> | null;
    copies = Object.fromEntries(Object.entries(raw ?? {}).flatMap(([id, c]) => {
      const d = Array.isArray(c?.ids) ? lessonIn({ set: ANY_SET, progress: null, course: c.course }) : null; // (a broken one is left out)
      return d ? [[id, { ids: c!.ids!, course: d.course }]] : [];
    }));
  } catch {
    copies = {};
  }
  return copies;
}
const copyOf = (d: LessonData): Copy => ({
  ids: d.course.sections.map((s, i) => (i === d.course.i ? d.set.id : (s.set as LessonData["set"] | null)?.id)),
  course: { ...d.course, sections: d.course.sections.map((s) => ({ ...s, set: null, progress: s.progress && { ...s.progress, results: s.progress.results.map((r) => r && { correct: r.correct, answer: "", feedback: "" }) } })) },
});
function keepCopies(): void {
  const was = allCopies();
  const now: Record<string, Copy> = {};
  for (const it of listItems({ app: "study" })) {
    const d = lessonIn(it.data);
    const c = d ? copyOf(d) : Object.prototype.hasOwnProperty.call(was, it.id) ? was[it.id] : null;
    if (c) now[it.id] = c;
  }
  if (JSON.stringify(now) === JSON.stringify(was)) return;
  copies = now;
  try {
    fs.writeFileSync(`${copiesFile()}.tmp`, JSON.stringify(now));
    fs.renameSync(`${copiesFile()}.tmp`, copiesFile());
  } catch (e) {
    bb("lesson", "copy_failed", { error: (e as Error).message.slice(0, 80) });
  }
}
/** A lesson that came without its course, with it again. `cur`: as this Mac has it. Null: it was no lesson. */
function whole(id: string, cur: LessonData | null, data: unknown): LessonData | null {
  if (lessonIn(data)) return null;
  const c = cur ? copyOf(cur) : Object.prototype.hasOwnProperty.call(allCopies(), id) ? allCopies()[id] : null;
  if (!c || (data as { course?: unknown } | null)?.course) return null;
  // (a broken copy: read like any lesson)
  const d = lessonIn(putBack(cur?.course ?? c.course, c.ids, data));
  return d ? (cur ? mergeLesson(cur, d) : d) : cur;
}
const titled = (d: LessonData) => `Lesson: ${d.course.from.title}`;

export function registerStudyLesson(): void {
  onWindowSave((cur, said) => {
    const a = lessonIn(cur.data);
    if (!a) return said;
    const b = lessonIn(said.data) ?? whole(cur.id, a, said.data);
    if (!b) return said;
    const d = mergeLesson(a, b);
    // (after it is kept, so that a second miss is known)
    if (wrongs(d.course.sections[d.course.i]) >= LOST) setTimeout(() => ahead(cur.id), 0);
    return { ...said, title: titled(d), data: fitLesson(d) };
  });
  onRowIn((cur, row) => {
    const d = row.app === "study" ? whole(row.id, lessonIn(cur?.data), row.data) : null;
    // (newer than what came, so that the other Macs get the whole lesson back too)
    return d ? { ...row, title: titled(d), data: fitLesson(d), updated: Math.max(Date.now(), row.updated + 1) } : row;
  });
  // an older Milo ran on this Mac
  for (const it of listItems({ app: "study" })) {
    const d = whole(it.id, null, it.data);
    if (d) saveItem({ id: it.id, app: "study", title: titled(d), data: fitLesson(d) });
  }
  onLibraryChange(keepCopies);
  ipcMain.handle("kit:study-lesson", async (e, raw: unknown): Promise<LessonReply> => {
    const q = (raw && typeof raw === "object" ? raw : {}) as { id?: unknown; over?: unknown; another?: unknown; ahead?: unknown; planned?: unknown; classId?: unknown; from?: { kind?: unknown; id?: unknown; title?: unknown } };
    const send = (ch: string, x: unknown) => {
      try {
        e.sender.send(ch, x);
      } catch {
        /* the window is gone: the lesson is kept */
      }
    };
    const id = text(q.id);
    if (id) {
      if (text(q.another)) return another(id, text(q.another), q.ahead === true).catch(() => FAILED);
      if (q.planned === true) return planned(id);
      return q.over === true ? once(`${id}|over`, () => startOver(id)) : going.get(`${id}|over`) ?? once(id, () => goOn(id));
    }
    const k = ownClass(q.classId);
    if (!k) return NOT_YOURS;
    const kind = q.from?.kind;
    const fromId = text(q.from?.id, 400);
    const note = kind === "guide" ? guideNote(fromId) : null;
    const title = kind === "guide" ? text(note?.title) || "Study guide" : loadMap(k.id)?.topics.find((t) => t.key === fromId)?.name ?? text(q.from?.title);
    if ((kind !== "guide" && kind !== "topic") || !fromId || !title || (kind === "guide" && !note)) return { ok: false, text: kind === "guide" ? "I can't find that study guide any more." : "I don't know what to teach from." };
    const key = `${k.id}|${kind}|${fromId}`;
    const first = starting.get(key);
    if (first) return first;
    const p = start(k, { kind, id: fromId, title }, { step: (line) => send("kit:study-progress", line), more: (m) => send("kit:study-more", m) }).catch((): ApiErr => FAILED).finally(() => starting.delete(key));
    starting.set(key, p);
    return p;
  });
  /** The lesson to go on with, of one class or of all. */
  ipcMain.handle("kit:study-lesson-resume", (_e, classId: unknown) => {
    const all = classId === null || classId === undefined;
    if (!all && !ownClass(classId)) return NOT_YOURS;
    const lesson = resumeOf(listItems({ classId: all ? "all" : (classId as string), app: "study" }), Date.now());
    return { ok: true as const, lesson };
  });
}
