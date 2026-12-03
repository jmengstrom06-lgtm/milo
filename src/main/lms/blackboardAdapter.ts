// Blackboard Learn -> the class store (model.ts). Reads Blackboard's public REST API (/learn/api/public) with the
// student's own session, GET only. Works for Ultra and Original courses. Blackboard quirks handled here:
// - Paging: `paging.nextPage` (a path on the same site) until it's gone, with a page limit.
// - Due date vs availability: the grade column's `grading.due` is the due date; the content's adaptive-release
//   end is when it stops being available (closes), its start is when it opens. Never mixed up.
// - Ultra vs Original: in Original, assignments are resource/x-bb-assignment and tests resource/x-bb-asmt-test-link;
//   in Ultra both are resource/x-bb-asmt-test-link, so the name decides (test / quiz / exam) there.
// - Turn-in status: a grade record ("Graded", "NeedsGrading", exempt) or a completed attempt = turned in; no
//   attempts at all = not turned in; couldn't check = unknown.
// - The grade: the "Overall Grade" (external grade) column when the course shows it. Blackboard's API gives no
//   category weights, so none are made up.
// - A 403 is "not allowed to see this part" (often announcements for students), not "signed out".
// Mappers are pure (unit-tested); readBlackboard does the reading through a Transport.

import { getJson, LmsFailed, LmsSignIn, pool, sameOrigin, type Transport } from "./http";
import { examOr, isoMs, MAX_ABOUT, nearNow, shortOf, type ReadOpts } from "./common";
import type { Announcement, CalendarEvent, ClassStore, CourseData, GradeCategory, GradeItem, Syllabus, WorkItem, WorkKind } from "./model";
import { lmsText } from "./safeText";

const LMS = "Blackboard";
const API = "/learn/api/public";

// ---------- Blackboard's shapes (only what we read; anything can be missing) ----------
type Avail = { available?: string; adaptiveRelease?: { start?: string | null; end?: string | null } };
export type BbCourse = { id: string; courseId?: string; name?: string; ultraStatus?: string; availability?: { available?: string } };
export type BbMembership = { courseId: string; courseRoleId?: string; availability?: { available?: string }; course?: BbCourse };
export type BbContent = { id: string; parentId?: string; title?: string; body?: string | null; hasChildren?: boolean; availability?: Avail; contentHandler?: { id?: string; gradeColumnId?: string; assessmentId?: string } };
export type BbColumn = {
  id: string;
  name?: string;
  contentId?: string;
  externalGrade?: boolean;
  gradebookCategoryId?: string;
  grading?: { type?: string; due?: string | null };
  score?: { possible?: number | null };
  availability?: { available?: string };
  includeInCalculations?: boolean;
};
export type BbGrade = { columnId: string; status?: string; score?: number | null; text?: string; displayGrade?: { text?: string; score?: number | null } | null; exempt?: boolean; feedback?: string | null; changeIndex?: number };
export type BbAttempt = { status?: string; attemptDate?: string | null };
export type BbCategory = { id: string; title?: string };
export type BbAnnouncement = { id: string; title?: string; body?: string | null; created?: string | null; modified?: string | null };
export type BbCalItem = { id: string; type?: string; calendarId?: string; title?: string; start?: string | null; end?: string | null };
type Page<T> = { results?: T[]; paging?: { nextPage?: string } };

// ---------- pure mappers ----------
/** Original (Classic) or Ultra. "Undecided" courses are shown as Original. (pure) */
export const bbUltra = (c: BbCourse | undefined) => /ultra|navigation/i.test(c?.ultraStatus ?? "") && !/classic/i.test(c?.ultraStatus ?? "");

/** What kind of work a column is, from its content handler (Original) or its name (Ultra). (pure) */
export function bbKind(col: BbColumn, content: BbContent | undefined, ultra: boolean): WorkKind {
  const h = content?.contentHandler?.id ?? "";
  const name = col.name ?? content?.title ?? "";
  if (/forum|discussion/i.test(h) || /\bdiscussion\b/i.test(name)) return "discussion";
  if (h === "resource/x-bb-assignment") return examOr(name, "assignment");
  if (h === "resource/x-bb-asmt-test-link") {
    if (!ultra) return /\b(final exam|midterm|exam)\b/i.test(name) ? "exam" : "quiz"; // Original: a test
    return /\b(quiz|test)\b/i.test(name) ? "quiz" : /\b(final exam|midterm|exam)\b/i.test(name) ? "exam" : "assignment";
  }
  return examOr(name, /\b(quiz|test)\b/i.test(name) ? "quiz" : "assignment");
}
const ATTEMPT_DONE = new Set(["NeedsGrading", "Completed", "Graded"]);
/** Turned in? From the grade record, else the attempts (undefined = attempts not checked). (pure) */
export function bbDone(grade: BbGrade | undefined, attempts: BbAttempt[] | undefined): boolean | null {
  if (grade && (grade.exempt || grade.status === "Graded" || grade.status === "NeedsGrading")) return true;
  if (attempts === undefined) return null;
  if (attempts.some((a) => ATTEMPT_DONE.has(a.status ?? ""))) return true;
  return attempts.length === 0 || attempts.every((a) => /NotAttempted|InProgress|Abandoned/.test(a.status ?? "")) ? false : null;
}
/** Is this a column for the overall grade (not work)? (pure) */
const calculated = (c: BbColumn) => !!c.externalGrade || /calculated/i.test(c.grading?.type ?? "");
const visible = (a?: { available?: string }) => !a || a.available !== "No";

/** The class's work: every visible gradable column with content or a due date. (pure) */
export function bbWork(courseId: string, cols: BbColumn[], contents: Map<string, BbContent>, grades: Map<string, BbGrade>, attempts: Map<string, BbAttempt[]>, ultra: boolean, base: string): WorkItem[] {
  return cols
    .filter((c) => !calculated(c) && visible(c.availability) && (c.contentId || c.grading?.due))
    .map((c): WorkItem | null => {
      const content = c.contentId ? contents.get(c.contentId) : undefined;
      if (content && !visible(content.availability)) return null;
      const kind = bbKind(c, content, ultra);
      const about = lmsText(content?.body, MAX_ABOUT);
      return {
        id: `column:${c.id}`, // stable: the kind comes from the name in Ultra and may change
        courseId,
        kind,
        title: c.name?.trim() || content?.title?.trim() || "Untitled",
        due: isoMs(c.grading?.due),
        closes: isoMs(content?.availability?.adaptiveRelease?.end),
        opens: isoMs(content?.availability?.adaptiveRelease?.start),
        done: bbDone(grades.get(c.id), attempts.get(c.id)),
        from: "item",
        ...(about ? { about } : {}),
        ...(c.contentId ? { url: `${base}/ultra/courses/${courseId}/outline/edit/document/${c.contentId}` } : {}),
      };
    })
    .filter((w): w is WorkItem => !!w);
}

/** Grades exactly as Blackboard shows them; the overall column is the LMS's own number. (pure) */
export function bbGrades(cols: BbColumn[], grades: Map<string, BbGrade>, cats: BbCategory[]): { grades: GradeItem[]; categories: GradeCategory[]; reported: CourseData["reported"] } {
  const catName = new Map(cats.map((k) => [k.id, k.title ?? "Category"]));
  const items: GradeItem[] = cols
    .filter((c) => !calculated(c) && visible(c.availability))
    .map((c) => {
      const g = grades.get(c.id);
      const score = typeof g?.score === "number" && !g.exempt ? g.score : null;
      return {
        id: c.id,
        name: c.name?.trim() || "Untitled",
        category: (c.gradebookCategoryId && catName.get(c.gradebookCategoryId)) || null,
        score,
        outOf: c.score?.possible ?? null,
        weight: null,
        shown: g?.exempt ? "Exempt" : g?.displayGrade?.text ?? g?.text ?? "",
        feedback: lmsText(g?.feedback, 600),
        updated: null,
        bonus: (c.score?.possible ?? 0) === 0 && score != null && score > 0,
        excluded: !!g?.exempt || c.includeInCalculations === false,
      };
    });
  const used = new Set(items.map((i) => i.category).filter(Boolean));
  const categories = cats.filter((k) => used.has(k.title ?? "Category")).map((k) => ({ name: k.title ?? "Category", weight: null, dropLowest: 0, dropHighest: 0 }));
  const overall = cols.find((c) => c.externalGrade);
  const og = overall ? grades.get(overall.id) : undefined;
  const possible = overall?.score?.possible ?? null;
  const pct = og && typeof og.score === "number" && possible ? Math.round((10000 * og.score) / possible) / 100 : null;
  const reported = pct != null ? { pct, shown: og?.displayGrade?.text ?? og?.text ?? `${pct}%` } : null;
  return { grades: items, categories, reported };
}
export const bbAnnouncement = (a: BbAnnouncement): Announcement => ({ title: lmsText(a.title, 200) || "Announcement", body: lmsText(a.body, 8000), at: isoMs(a.created ?? a.modified) });
export const bbEvent = (e: BbCalItem): CalendarEvent | null => {
  const start = isoMs(e.start);
  return start == null ? null : { id: `event:${e.id}`, title: e.title?.trim() || "Event", start, end: isoMs(e.end), allDay: false };
};

// ---------- reading ----------
/** Every row of a Blackboard list, following paging.nextPage on the same site. */
export async function bbList<T>(t: Transport, origin: string, path: string, o: ReadOpts = {}): Promise<T[]> {
  const out: T[] = [];
  const first = `${origin}${API}${path}${path.includes("?") ? "&" : "?"}limit=${o.perPage ?? 100}`;
  let next: string | null = first;
  for (let i = 0; next && i < (o.maxPages ?? 20); i++) {
    const got: { data: Page<T> } = await getJson<Page<T>>(LMS, t, next, o.retry);
    const data: Page<T> = got.data;
    if (!data || !Array.isArray(data.results)) throw new LmsFailed(LMS, 200, "expected a list");
    out.push(...data.results);
    const np: string | undefined = data.paging?.nextPage;
    if (!np) break;
    let u: string;
    try {
      u = new URL(np, origin).href;
    } catch {
      throw new LmsFailed(LMS, 0, "a paging link couldn't be read");
    }
    if (!sameOrigin(u, origin)) throw new LmsFailed(LMS, 0, "a paging link pointed off the school's Blackboard");
    next = u;
    if (i === (o.maxPages ?? 20) - 1) throw new LmsFailed(LMS, 0, "more pages than Milo reads: not a complete list");
  }
  return out;
}

/** The course's content tree (folders opened a few levels deep, bounded so a huge course can't flood it).
 *  `partial` = a folder couldn't be read (so a missing syllabus may just be unread). */
async function bbContents(t: Transport, origin: string, id: string, o: ReadOpts): Promise<{ items: BbContent[]; partial: boolean }> {
  const all: BbContent[] = [];
  let partial = false;
  let level = await bbList<BbContent>(t, origin, `/v1/courses/${id}/contents`, o);
  let opened = 0;
  for (let depth = 0; depth < 4 && level.length; depth++) {
    all.push(...level);
    const folders = level.filter((c) => c.hasChildren && visible(c.availability)).slice(0, Math.max(0, 40 - opened));
    opened += folders.length;
    level = (
      await pool(folders, o.parallel ?? 3, (f) =>
        bbList<BbContent>(t, origin, `/v1/courses/${id}/contents/${f.id}/children`, o).catch((e) => {
          if (e instanceof LmsSignIn) throw e;
          partial = true;
          return [] as BbContent[];
        })
      )
    ).flat();
  }
  return { items: all, partial };
}

/** A syllabus written as a page in the course (a file attachment's words are never guessed). (pure) */
export function bbSyllabus(contents: BbContent[]): Syllabus | null {
  const s = contents.find((c) => /syllab/i.test(c.title ?? "") && lmsText(c.body).length > 0);
  return s ? { title: s.title ?? "Syllabus", text: lmsText(s.body), from: "lms" } : null;
}

/** One class. A part that fails goes in `unread`; the rest still comes back. `calendar` = this class's calendar
 *  items (null = the calendar couldn't be read). */
export async function readBlackboardCourse(t: Transport, origin: string, c: BbCourse, me: string, calendar: BbCalItem[] | null, o: ReadOpts = {}): Promise<CourseData> {
  const now = o.now ?? Date.now();
  const unread: string[] = [];
  let signIn: LmsSignIn | null = null;
  const safe = async <T>(what: string[], p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      if (e instanceof LmsSignIn) signIn = e;
      for (const w of what) if (!unread.includes(w)) unread.push(w);
      return fallback;
    }
  };
  const [cols, gradeRows, cats, tree, anns] = await Promise.all([
    safe(["work", "grades"], bbList<BbColumn>(t, origin, `/v2/courses/${c.id}/gradebook/columns`, o), [] as BbColumn[]),
    safe(["grades", "turn-in status"], bbList<BbGrade>(t, origin, `/v2/courses/${c.id}/gradebook/users/${encodeURIComponent(me)}`, o), [] as BbGrade[]),
    safe(["grades"], bbList<BbCategory>(t, origin, `/v1/courses/${c.id}/gradebook/categories`, o), [] as BbCategory[]),
    safe(["syllabus"], bbContents(t, origin, c.id, o), { items: [] as BbContent[], partial: false }),
    safe(["announcements"], bbList<BbAnnouncement>(t, origin, `/v1/courses/${c.id}/announcements`, o), [] as BbAnnouncement[]),
  ]);
  if (signIn && unread.includes("work") && unread.includes("grades")) throw signIn;
  const contents = tree.items;
  const syllabus = bbSyllabus(contents);
  if (tree.partial && !syllabus && !unread.includes("syllabus")) unread.push("syllabus"); // a folder wasn't read
  const grades = new Map(gradeRows.map((g) => [g.columnId, g]));
  const contentById = new Map(contents.map((x) => [x.id, x]));
  // turn-in status for work due around now with no grade record yet (bounded)
  const attempts = new Map<string, BbAttempt[]>();
  if (!unread.includes("turn-in status")) {
    const check = cols.filter((k) => !calculated(k) && k.contentId && !grades.has(k.id) && nearNow(isoMs(k.grading?.due), now)).slice(0, 10);
    await pool(check, o.parallel ?? 3, async (k) => {
      const a = await safe([], bbList<BbAttempt>(t, origin, `/v2/courses/${c.id}/gradebook/columns/${k.id}/attempts`, o), null as BbAttempt[] | null);
      if (a) attempts.set(k.id, a);
    });
  }
  const id = c.id;
  const work = bbWork(id, cols, contentById, grades, attempts, bbUltra(c), origin);
  // the calendar fills in due dates the columns don't have (and adds dated items it lists that they don't)
  const events: CalendarEvent[] = [];
  if (calendar === null) unread.push("calendar");
  for (const e of calendar ?? []) {
    if (e.type === "GradebookColumn") {
      const w = work.find((x) => x.id.endsWith(`:${e.id}`));
      if (w && w.due == null) w.due = isoMs(e.end ?? e.start);
      continue;
    }
    const ev = bbEvent(e);
    if (ev) events.push(ev);
  }
  const g = bbGrades(cols, grades, cats);
  const name = c.name ?? c.courseId ?? id;
  return {
    course: { id, name, short: shortOf(name), code: c.courseId ?? "" },
    reported: g.reported,
    categories: g.categories,
    grades: g.grades,
    work,
    syllabus,
    announcements: anns.map(bbAnnouncement),
    events,
    unread,
    detail: true,
  };
}

/** The student's courses this term: available, membership not turned off. (pure) */
export const bbCurrent = (m: BbMembership) => visible(m.availability) && (m.course?.availability?.available ?? "Yes") === "Yes";

/** The whole store. Throws LmsSignIn / LmsFailed only when the course list itself can't be read. */
export async function readBlackboard(t: Transport, base: string, o: ReadOpts = {}): Promise<ClassStore> {
  const now = o.now ?? Date.now();
  const origin = new URL(base).origin;
  const { data: me } = await getJson<{ id: string }>(LMS, t, `${origin}${API}/v1/users/me`, o.retry);
  const members = (await bbList<BbMembership>(t, origin, `/v1/users/me/courses?expand=course`, o)).filter(bbCurrent);
  const day = 86400e3;
  // one calendar read for every class (Blackboard allows at most 16 weeks per ask)
  const cal = await bbList<BbCalItem>(t, origin, `/v1/calendars/items?since=${new Date(now - day).toISOString()}&until=${new Date(now + 60 * day).toISOString()}`, o).catch((e) => {
    if (e instanceof LmsSignIn) throw e;
    return null;
  });
  const courses = members.map((m) => m.course ?? { id: m.courseId });
  const read = await pool(courses, o.parallel ?? 3, (c) => readBlackboardCourse(t, origin, c, me.id, cal ? cal.filter((e) => e.calendarId === c.id) : null, { ...o, now }));
  return { source: "blackboard", at: now, tz: o.tz ?? "UTC", courses: read };
}
