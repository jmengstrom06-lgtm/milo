// A lesson and the student's place in it: one library item with the sections of a study guide or an exam topic. Pure and
// small: main moves the lesson on with it (studyLessonIpc.ts), and the window keeps the place with it (kit/KitHost.tsx).
// An older Milo opens the item as the section's own set: `set` and `progress` are always those of section `i`.
import type { ClassSet } from "./studyItems";
import { topicKey } from "./topicKey";

/** Where the student is in one set (the window keeps it, kit/studyProgress.ts reads it). */
export type StudyResult = { correct: boolean; answer: string; feedback: string } | null;
export type StudyProgress = {
  /** the question the student is on */
  i: number;
  /** lesson points already shown (learn mode); -1 when the lesson is over or there is none */
  lesson: number;
  results: StudyResult[];
  /** test seconds left, else null */
  left: number | null;
  finished: boolean;
  at: number;
  /** how many questions there were when it was finished (a set can get more after that) */
  of?: number;
};

/** `retaught`: how often it was explained another way. */
export type CourseSection = { title: string; key: string; status: "todo" | "now" | "done"; set: ClassSet | null; progress: StudyProgress | null; retaught: number };
export type Course = { v: 1; from: { kind: "topic" | "guide"; id: string; title: string }; i: number; sections: CourseSection[] };
/** (`id` and `classId`: as every set of a class has them once it is open.) */
type OpenedSet = ClassSet & { id?: string; classId?: string };
export type LessonData = { set: OpenedSet; mode: "learn"; progress: StudyProgress | null; course: Course };
type Item = { id: string; classId: string | null; app: string; title: string; updated: number; data: unknown };
/** again: the same section told another way. missed: it stays a weak topic, and he moves on. */
export type LessonStep = { step: "stay" | "again" } | { step: "next" | "finished"; missed: boolean };
export type Resume = { id: string; classId: string | null; title: string; section: string; i: number; of: number; line: string };

type Loose = Record<string, unknown>;
const isObj = (x: unknown): x is Loose => !!x && typeof x === "object" && !Array.isArray(x);
const goodItem = (x: unknown): boolean => isObj(x) && typeof x.prompt === "string" && typeof x.answer === "string" && Array.isArray(x.steps) && x.steps.every(isObj);
/** A set as it can be shown, or null. What is whole is given back as it is. */
function cleanSet(raw: unknown): OpenedSet | null {
  if (!isObj(raw) || !Array.isArray(raw.items)) return null;
  const items = raw.items.every(goodItem) ? raw.items : raw.items.filter(goodItem);
  const points = isObj(raw.lesson) ? raw.lesson.points : null;
  const fine = raw.lesson === null || (Array.isArray(points) && points.every(isObj));
  return (items === raw.items && fine ? raw : { ...raw, items, lesson: fine ? raw.lesson : null }) as OpenedSet;
}
function cleanPlace(raw: unknown): StudyProgress | null {
  if (!isObj(raw)) return null;
  const good = (r: unknown) => r === null || (isObj(r) && typeof r.correct === "boolean");
  const results = Array.isArray(raw.results) ? raw.results : [];
  return (results === raw.results && results.every(good) ? raw : { i: 0, lesson: -1, left: null, finished: false, at: 0, ...raw, results: results.map((r) => (good(r) ? r : null)) }) as StudyProgress;
}
/** What a library item holds, when it is a lesson that can be opened: each part of it that is broken is left out. */
export function lessonIn(data: unknown): LessonData | null {
  const d = data as Loose | null;
  const c = isObj(d) ? d.course : null;
  const set = isObj(d) ? cleanSet(d.set) : null;
  if (!isObj(c) || c.v !== 1 || !Array.isArray(c.sections) || !Number.isInteger(c.i) || !isObj(c.sections[c.i as number]) || !isObj(c.from) || typeof c.from.title !== "string" || !set?.items.length) return null;
  let whole = set === d!.set;
  const sections = c.sections.map((raw: unknown, k: number): CourseSection => {
    const s = isObj(raw) ? raw : {};
    const [own, progress] = [s.set == null ? null : cleanSet(s.set), cleanPlace(s.progress)];
    const status = s.status === "done" || s.status === "now" ? s.status : "todo";
    if (typeof s.title === "string" && typeof s.key === "string" && s.status === status && own === s.set && progress === s.progress && typeof s.retaught === "number") return raw as CourseSection;
    whole = false;
    return { title: typeof s.title === "string" && s.title ? s.title : `Part ${k + 1}`, key: typeof s.key === "string" ? s.key : `part ${k + 1}`, status: k === c.i && status === "todo" ? "now" : status, set: own, progress, retaught: typeof s.retaught === "number" ? s.retaught : 0 };
  });
  const progress = cleanPlace(d!.progress);
  if (whole && progress === d!.progress) return data as LessonData;
  const from = { kind: c.from.kind === "topic" ? "topic" : "guide", id: typeof c.from.id === "string" ? c.from.id : "", title: c.from.title } as Course["from"];
  return { ...d, set, mode: "learn", progress, course: { v: 1, from, i: c.i as number, sections } };
}
/** The exam topic a section is about, when exactly one fits: its own name, else one that holds the other. (The same rule
 *  as for the questions of Today's 10.) */
export function topicFor(title: string, topics: { key: string; name: string }[]): { key: string; name: string } | null {
  const key = topicKey(title);
  const same = topics.find((t) => t.key === key);
  const near = same ? [same] : topics.filter((t) => key && t.key && (` ${key} `.includes(` ${t.key} `) || ` ${t.key} `.includes(` ${key} `)));
  return near.length === 1 ? near[0] : null;
}

// ---------- what comes next ----------
/** The questions of a section, each with its answer so far. (The worked example is solved for the student.) */
const asked = (s: CourseSection): StudyResult[] => (s.set?.items ?? []).flatMap((x, k) => (x.worked ? [] : [s.progress?.results[k] ?? null]));
export const wrongs = (s: CourseSection): number => asked(s).filter((r) => r && !r.correct).length;
/** Two misses are not a slip: the idea itself didn't land. */
export const LOST = 2;
/** A section whose questions never came (Milo was closed while they were made). */
export const noQuestions = (s: CourseSection): boolean => !!s.set && !asked(s).length;

/** After the section's questions. (pure) */
export function nextStep(c: Course): LessonStep {
  const s = c.sections[c.i];
  if (!s?.set || !s.progress || noQuestions(s) || (!s.progress.finished && !(asked(s).length && asked(s).every(Boolean)))) return { step: "stay" };
  const lost = wrongs(s) >= LOST;
  if (lost && s.retaught < 1) return { step: "again" };
  return { step: c.i + 1 < c.sections.length ? "next" : "finished", missed: lost };
}

// ---------- the place ----------
/** The place, kept beside the set and in its section. (pure) */
export function withProgress(d: LessonData, progress: StudyProgress | null): LessonData {
  return { ...d, progress, course: { ...d.course, sections: d.course.sections.map((s, k) => (k === d.course.i ? { ...s, set: d.set, progress } : s)) } };
}

export const isOver = (c: Course): boolean => c.sections[c.i].status === "done";
const RESUME_MS = 30 * 86400e3;
/** The lesson to go on with: the newest unfinished one of the last 30 days. (pure) */
export function resumeOf(items: Item[], now: number): Resume | null {
  let best: { it: Item; d: LessonData } | null = null;
  for (const it of items) {
    const d = it?.app === "study" && now - it.updated <= RESUME_MS ? lessonIn(it.data) : null;
    if (d && !isOver(d.course) && !(best && best.it.updated >= it.updated)) best = { it, d };
  }
  if (!best) return null;
  const { i, sections, from } = best.d.course;
  return { id: best.it.id, classId: best.it.classId, title: from.title, section: sections[i].title, i, of: sections.length, line: `Last time we stopped at ${sections[i].title}, part ${i + 1} of ${sections.length}.` };
}

/** What a window saves, put together with what main kept meanwhile: a section that was made in the background, or
 *  questions that came late, are not in the window's copy yet. And a window that is still on an earlier section never
 *  takes the lesson back. (pure) */
export function mergeLesson(kept: LessonData, said: LessonData): LessonData {
  const [a, b] = [kept.course, said.course];
  // (every set gets a new id when it is opened: another one is from before a start over, or from before he went on)
  if (kept.set.id !== said.set.id) return kept;
  if (a.from.id !== b.from.id || a.sections.length !== b.sections.length) return said;
  if (b.i < a.i || (b.i === a.i && (b.sections[b.i].retaught < a.sections[a.i].retaught || (a.sections[a.i].status === "done" && b.sections[b.i].status !== "done")))) return kept;
  const had = b.i === a.i ? kept.set.items.filter((x) => !said.set.items.some((y) => y.id === x.id)) : [];
  const set = had.length ? { ...said.set, items: [...said.set.items, ...had] } : said.set;
  const sections = b.sections.map((s, k) => (k > b.i && !s.set && a.sections[k].set ? { ...s, set: a.sections[k].set } : s));
  return withProgress({ ...said, set, course: { ...b, sections } }, said.progress);
}

/** Both of them, when an older Milo saved the section's set alone: `course` is the newest one known here. The set of
 *  another section: that Milo was behind, and nothing of the lesson changes (null). (pure) */
export function putBack(course: Course, ids: (string | undefined)[], data: unknown): LessonData | null {
  const set = isObj(data) ? cleanSet(data.set) : null;
  if (!set?.items.length) return null;
  const at = set.id ? ids.indexOf(set.id) : -1;
  if (at >= 0 && at !== course.i) return null;
  return withProgress({ set, mode: "learn", progress: null, course }, cleanPlace((data as Loose).progress));
}

// ---------- the size ----------
/** The library takes 400,000 letters an item, and sync a little less. */
const MOST = 380_000;
const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
/** Small enough to keep: finished sections lose their worked steps first, then their questions; how they went stays. The
 *  section the student is on is never touched. (pure) */
export function fitLesson(d: LessonData): LessonData {
  let out = d;
  const cut = (which: (s: CourseSection, k: number) => boolean, how: (s: CourseSection) => CourseSection) => {
    for (let k = 0; k < out.course.sections.length && bytes(out) >= MOST; k++) {
      if (k === out.course.i || !out.course.sections[k].set || !which(out.course.sections[k], k)) continue;
      out = { ...out, course: { ...out.course, sections: out.course.sections.map((s, n) => (n === k ? how(s) : s)) } };
    }
  };
  const done = (s: CourseSection) => s.status === "done";
  cut(done, (s) => ({ ...s, set: { ...s.set!, items: s.set!.items.map((x) => ({ ...x, steps: [], graph: null })) } }));
  cut(done, (s) => ({ ...s, set: { ...s.set!, lesson: null, items: [] }, progress: s.progress && { ...s.progress, results: s.progress.results.map((r) => r && { correct: r.correct, answer: "", feedback: "" }) } }));
  cut((s) => !done(s), (s) => ({ ...s, set: null })); // (one that was made ahead is made again)
  return out;
}
