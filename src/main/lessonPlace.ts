// A lesson and the student's place in it: one library item with the sections of a study guide or an exam topic. Pure and
// small: main moves the lesson on with it (studyLessonIpc.ts), and the window keeps the place with it (kit/KitHost.tsx).
// An older Milo opens the item as the section's own set: `set` and `progress` are always those of section `i`.
import type { ClassSet } from "./studyItems";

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

/** What a library item holds, when it is a lesson that can be opened. */
export function lessonIn(data: unknown): LessonData | null {
  const d = data as Partial<LessonData> | null;
  const c = d?.course;
  if (!c || c.v !== 1 || !Array.isArray(c.sections) || !Number.isInteger(c.i) || !c.sections[c.i] || typeof c.from?.title !== "string") return null;
  return c.sections.every((s) => s && typeof s.title === "string") && Array.isArray(d.set?.items) ? (d as LessonData) : null;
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
  if (!s?.set || !s.progress || (!s.progress.finished && !(asked(s).length && asked(s).every(Boolean)))) return { step: "stay" };
  const lost = wrongs(s) >= LOST;
  if (lost && s.retaught < 1) return { step: "again" };
  return { step: c.i + 1 < c.sections.length ? "next" : "finished", missed: lost };
}

// ---------- the place ----------
/** The place, kept beside the set and in its section. (pure) */
export function withProgress(d: LessonData, progress: StudyProgress | null): LessonData {
  return { ...d, progress, course: { ...d.course, sections: d.course.sections.map((s, k) => (k === d.course.i ? { ...s, set: d.set, progress } : s)) } };
}

const RESUME_MS = 30 * 86400e3;
/** The lesson to go on with: the newest unfinished one of the last 30 days. (pure) */
export function resumeOf(items: Item[], now: number): Resume | null {
  let best: { it: Item; d: LessonData } | null = null;
  for (const it of items) {
    const d = it?.app === "study" && now - it.updated <= RESUME_MS ? lessonIn(it.data) : null;
    if (d && d.course.sections[d.course.i].status !== "done" && !(best && best.it.updated >= it.updated)) best = { it, d };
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
  if (a.from.id !== b.from.id || a.sections.length !== b.sections.length) return said;
  if (b.i < a.i || (b.i === a.i && (b.sections[b.i].retaught < a.sections[a.i].retaught || (a.sections[a.i].status === "done" && b.sections[b.i].status !== "done")))) return kept;
  const had = b.i === a.i ? kept.set.items.filter((x) => !said.set.items.some((y) => y.id === x.id)) : [];
  const set = had.length ? { ...said.set, items: [...said.set.items, ...had] } : said.set;
  const sections = b.sections.map((s, k) => (k > b.i && !s.set && a.sections[k].set ? { ...s, set: a.sections[k].set } : s));
  return withProgress({ ...said, set, course: { ...b, sections } }, said.progress);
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
