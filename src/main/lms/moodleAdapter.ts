// Moodle -> the class store (model.ts). Reads Moodle's web services (the same ones the official Moodle app uses:
// /webservice/rest/server.php?wsfunction=...), GET only, with the student's own app token (made by the student
// signing in through Moodle's own page: see moodleAuth.ts). Moodle quirks handled here:
// - Errors come back as HTTP 200 with {exception, errorcode, message}: never read as data. A bad or expired
//   token is "sign in again"; anything else is a failed read.
// - Every time is Unix seconds; 0 means "not set" (never 1970).
// - Assignments (mod_assign: duedate, cutoffdate = closes, allowsubmissionsfromdate = opens) and quizzes
//   (mod_quiz: no due date at all, timeclose = closes, timeopen = opens) are different modules. Forums with a due
//   date are discussions.
// - Turn-in status: submission status "submitted" = turned in; "draft", "new" and "reopened" are not.
// - Calendar paging: action events page by `aftereventid`.
// - The grade: the course total row when Moodle shows it; categories with their weights; dropped / excluded items
//   are left out, "extra" items are extra credit.
// Mappers are pure (unit-tested); readMoodle does the reading through a Transport.

import { getJson, getWithRetry, LmsFailed, LmsSignIn, pool, sameOrigin, type Transport } from "./http";
import { examOr, MAX_ABOUT, nearNow, secMs, shortOf, type ReadOpts } from "./common";
import type { Announcement, CalendarEvent, ClassStore, CourseData, GradeCategory, GradeItem, Syllabus, WorkItem } from "./model";
import { lmsText } from "./safeText";
import { startOfDay } from "./when";

const LMS = "Moodle";

// ---------- Moodle's shapes (only what we read) ----------
export type MdCourse = { id: number; shortname?: string; fullname?: string; displayname?: string; visible?: number; hidden?: boolean; startdate?: number; enddate?: number; completed?: boolean };
export type MdAssign = { id: number; cmid: number; course: number; name?: string; intro?: string; duedate?: number; cutoffdate?: number; allowsubmissionsfromdate?: number; nosubmissions?: number; teamsubmission?: number };
export type MdQuiz = { id: number; coursemodule: number; course: number; name?: string; intro?: string; timeopen?: number; timeclose?: number };
export type MdForum = { id: number; cmid: number; course: number; type?: string; name?: string; intro?: string; duedate?: number; cutoffdate?: number };
export type MdSubStatus = { lastattempt?: { submission?: { status?: string }; teamsubmission?: { status?: string }; submissionsenabled?: boolean; graded?: boolean; gradingstatus?: string } };
export type MdGradeItem = { id: number; itemname?: string | null; itemtype?: string; itemmodule?: string; iteminstance?: number; cmid?: number; categoryid?: number; weightraw?: number; graderaw?: number | null; grademax?: number; gradeformatted?: string; feedback?: string; gradeishidden?: boolean; status?: string };
export type MdEvent = { id: number; name?: string; courseid?: number; modulename?: string; instance?: number; eventtype?: string; timestart?: number; timesort?: number; timeduration?: number };
export type MdDiscussion = { id: number; name?: string; subject?: string; message?: string; created?: number; timemodified?: number };
export type MdModule = { id: number; name?: string; modname?: string; contents?: { fileurl?: string; mimetype?: string; filesize?: number; filename?: string }[] };
export type MdSection = { modules?: MdModule[] };

// ---------- pure mappers ----------
/** Moodle's error envelope (sent with HTTP 200), or null when it's data. (pure) */
export function moodleError(data: unknown): { errorcode: string; message: string } | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as { exception?: unknown; errorcode?: unknown; message?: unknown; error?: unknown };
  if (d.exception || (typeof d.errorcode === "string" && (d.message || d.error))) return { errorcode: String(d.errorcode ?? "unknown"), message: String(d.message ?? d.error ?? "") };
  return null;
}
/** Only a bad or expired token means "sign in again"; accessexception, requireloginerror and the rest are one part
 *  that couldn't be read (a course the student can't open, a module turned off). */
const SIGN_IN_CODES = new Set(["invalidtoken"]);

/** Turned in? From mod_assign_get_submission_status (undefined = not checked). (pure) */
export function moodleAssignDone(s: MdSubStatus | undefined, a: MdAssign): boolean | null {
  if (!s) return null;
  if (a.nosubmissions) return null; // turned in outside Moodle: can't tell
  const last = s.lastattempt ?? {};
  const status = (a.teamsubmission ? last.teamsubmission?.status : last.submission?.status) ?? last.submission?.status;
  if (status === "submitted") return true;
  if (last.graded || last.gradingstatus === "graded") return true;
  if (last.submissionsenabled === false) return null;
  return false; // "new", "draft" (saved but not submitted), "reopened" or no attempt at all
}
export function moodleAssignWork(a: MdAssign, base: string, done: boolean | null): WorkItem {
  const about = lmsText(a.intro, MAX_ABOUT);
  return { id: `assignment:${a.cmid}`, courseId: String(a.course), kind: examOr(a.name ?? "", "assignment"), title: a.name?.trim() || "Assignment", due: secMs(a.duedate), closes: secMs(a.cutoffdate), opens: secMs(a.allowsubmissionsfromdate), done, from: "item", ...(about ? { about } : {}), url: `${base}/mod/assign/view.php?id=${a.cmid}` };
}
/** A quiz has no due date in Moodle: it closes. (pure) */
export function moodleQuizWork(q: MdQuiz, base: string): WorkItem {
  return { id: `quiz:${q.coursemodule}`, courseId: String(q.course), kind: "quiz", title: q.name?.trim() || "Quiz", due: null, closes: secMs(q.timeclose), opens: secMs(q.timeopen), done: null, from: "item", url: `${base}/mod/quiz/view.php?id=${q.coursemodule}` };
}
export function moodleForumWork(f: MdForum, base: string): WorkItem | null {
  if (f.type === "news" || !secMs(f.duedate)) return null;
  return { id: `discussion:${f.cmid}`, courseId: String(f.course), kind: "discussion", title: f.name?.trim() || "Discussion", due: secMs(f.duedate), closes: secMs(f.cutoffdate), opens: null, done: null, from: "item", url: `${base}/mod/forum/view.php?id=${f.cmid}` };
}

/** Grades from gradereport_user_get_grade_items. (pure) */
export function moodleGrades(items: MdGradeItem[]): { grades: GradeItem[]; categories: GradeCategory[]; reported: CourseData["reported"] } {
  const catRows = items.filter((g) => g.itemtype === "category");
  const catName = new Map(catRows.map((g) => [g.iteminstance ?? g.id, (g.itemname ?? "Category").replace(/\s+total$/i, "")]));
  const weighted = new Set(catRows.filter((g) => (g.weightraw ?? 0) > 0).map((g) => g.iteminstance ?? g.id));
  const categories = catRows.map((g) => ({ name: catName.get(g.iteminstance ?? g.id)!, weight: g.weightraw ? Math.round(g.weightraw * 10000) / 100 : null, dropLowest: 0, dropHighest: 0 }));
  const grades: GradeItem[] = items
    .filter((g) => (g.itemtype === "mod" || g.itemtype === "manual") && !g.gradeishidden)
    .map((g) => {
      const shown = g.gradeformatted && g.gradeformatted !== "-" ? g.gradeformatted : "";
      const inWeighted = g.categoryid != null && weighted.has(g.categoryid);
      return {
        id: String(g.id),
        name: g.itemname?.trim() || "Grade item",
        category: (g.categoryid != null && catName.get(g.categoryid)) || null,
        score: typeof g.graderaw === "number" ? g.graderaw : null,
        outOf: g.grademax ?? null,
        weight: !inWeighted && g.weightraw && g.status !== "extra" ? Math.round(g.weightraw * 10000) / 100 : null,
        shown,
        feedback: lmsText(g.feedback, 600),
        updated: null,
        bonus: g.status === "extra",
        excluded: g.status === "excluded" || g.status === "dropped",
      };
    });
  const total = items.find((g) => g.itemtype === "course");
  const pct = total && typeof total.graderaw === "number" && total.grademax ? Math.round((10000 * total.graderaw) / total.grademax) / 100 : null;
  return { grades, categories, reported: pct != null ? { pct, shown: total?.gradeformatted && total.gradeformatted !== "-" ? total.gradeformatted : `${pct}%` } : null };
}
/** A course event (not work). Moodle has no all-day flag: a day-long event starting at local midnight is one. (pure) */
export function moodleEvent(e: MdEvent, tz: string): CalendarEvent | null {
  const start = secMs(e.timestart);
  if (start == null) return null;
  const dur = (e.timeduration ?? 0) * 1000;
  const allDay = dur > 0 && dur % 86400e3 === 0 && startOfDay(start, tz) === start;
  return { id: `event:${e.id}`, title: e.name?.trim() || "Event", start, end: dur > 0 && !allDay ? start + dur : null, allDay };
}
export const moodleAnnouncement = (d: MdDiscussion): Announcement => ({ title: lmsText(d.name ?? d.subject, 200) || "Announcement", body: lmsText(d.message, 8000), at: secMs(d.created ?? d.timemodified) });

/** The class's current courses: visible, not hidden, not ended, not marked completed. (pure) */
export const moodleCurrent = (c: MdCourse, now: number) => c.visible !== 0 && !c.hidden && !c.completed && (!c.enddate || c.enddate * 1000 > now);

// ---------- reading ----------
export type MoodleSession = { t: Transport; origin: string; token: string; retry?: ReadOpts["retry"] };
/** One web-service call. Moodle's 200-with-an-error answers become LmsSignIn / LmsFailed. */
export async function moodleCall<T>(s: MoodleSession, fn: string, params: Record<string, string | number> = {}): Promise<T> {
  const q = new URLSearchParams({ wstoken: s.token, wsfunction: fn, moodlewsrestformat: "json" });
  for (const [k, v] of Object.entries(params)) q.set(k, String(v));
  const { data } = await getJson<T>(LMS, s.t, `${s.origin}/webservice/rest/server.php?${q}`, s.retry);
  const err = moodleError(data);
  if (err) {
    if (SIGN_IN_CODES.has(err.errorcode)) throw new LmsSignIn(LMS);
    throw new LmsFailed(LMS, 200, `${fn}: ${err.errorcode}`);
  }
  return data;
}
const ids = (name: string, list: number[]) => Object.fromEntries(list.map((id, i) => [`${name}[${i}]`, id]));

/** A file from Moodle (syllabus): the web-service file address with the token, on the same site only. */
async function moodleFile(s: MoodleSession, url: string, binary: boolean): Promise<string | null> {
  if (!sameOrigin(url, s.origin)) return null;
  const u = new URL(url);
  u.searchParams.set("token", s.token);
  const r = await getWithRetry(s.t, u.href, { binary, maxBytes: 12e6 }, s.retry);
  if (r.status !== 200 || !r.body) throw new LmsFailed(LMS, r.status, "file not read");
  if (!binary && /^\s*\{/.test(r.body) && moodleError(safeParse(r.body))) throw new LmsFailed(LMS, 200, "file not read");
  return r.body;
}
const safeParse = (t: string) => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};
/** The syllabus: a page or a PDF in the course whose name says syllabus. */
async function moodleSyllabus(s: MoodleSession, courseId: number): Promise<Syllabus | null> {
  const sections = await moodleCall<MdSection[]>(s, "core_course_get_contents", { courseid: courseId });
  const m = (sections ?? []).flatMap((x) => x.modules ?? []).find((x) => /syllab/i.test(x.name ?? "") && (x.modname === "page" || x.modname === "resource"));
  const f = m?.contents?.[0];
  if (!m || !f?.fileurl) return null;
  if (m.modname === "page" || /html|text/i.test(f.mimetype ?? "")) {
    const html = await moodleFile(s, f.fileurl, false);
    return html ? { title: m.name ?? "Syllabus", text: lmsText(html), from: "lms" } : null;
  }
  if (/pdf/i.test(f.mimetype ?? "") && (f.filesize ?? 0) <= 12e6) {
    const pdf = await moodleFile(s, f.fileurl, true);
    return pdf ? { title: m.name ?? "Syllabus", text: "", pdf, from: "lms" } : null;
  }
  return null;
}

/** Every action event (due dates) in the window, following aftereventid paging. */
async function moodleActionEvents(s: MoodleSession, from: number, to: number, o: ReadOpts): Promise<MdEvent[]> {
  const out: MdEvent[] = [];
  let after = 0;
  for (let i = 0; i < (o.maxPages ?? 20); i++) {
    const r = await moodleCall<{ events?: MdEvent[]; lastid?: number | null }>(s, "core_calendar_get_action_events_by_timesort", { timesortfrom: Math.floor(from / 1000), timesortto: Math.floor(to / 1000), limitnum: o.perPage ?? 50, ...(after ? { aftereventid: after } : {}) });
    const evs = r.events ?? [];
    out.push(...evs);
    if (evs.length < (o.perPage ?? 50)) return out;
    if (!r.lastid || r.lastid === after) throw new LmsFailed(LMS, 200, "calendar paging couldn't continue");
    after = r.lastid;
  }
  throw new LmsFailed(LMS, 200, "more calendar pages than Milo reads: not a complete list");
}

/** The whole store. Throws LmsSignIn / LmsFailed only when the site or course list can't be read. */
export async function readMoodle(t: Transport, base: string, token: string, o: ReadOpts = {}): Promise<ClassStore> {
  const now = o.now ?? Date.now();
  const tz = o.tz ?? "UTC";
  const origin = new URL(base).origin;
  const s: MoodleSession = { t, origin, token, retry: o.retry };
  const site = await moodleCall<{ userid: number }>(s, "core_webservice_get_site_info");
  const courses = (await moodleCall<MdCourse[]>(s, "core_enrol_get_users_courses", { userid: site.userid })).filter((c) => moodleCurrent(c, now));
  const cids = courses.map((c) => c.id);
  const failedAll: string[] = [];
  const all = async <T>(what: string[], p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      if (e instanceof LmsSignIn) throw e;
      failedAll.push(...what);
      return fallback;
    }
  };
  const day = 86400e3;
  const [assigns, quizzes, forums, actions, cal] = cids.length
    ? await Promise.all([
        all(["assignments", "turn-in status"], moodleCall<{ courses?: { id: number; assignments?: MdAssign[] }[] }>(s, "mod_assign_get_assignments", ids("courseids", cids)).then((r) => (r.courses ?? []).flatMap((c) => c.assignments ?? [])), [] as MdAssign[]),
        all(["quizzes"], moodleCall<{ quizzes?: MdQuiz[] }>(s, "mod_quiz_get_quizzes_by_courses", ids("courseids", cids)).then((r) => r.quizzes ?? []), [] as MdQuiz[]),
        all(["discussions", "announcements"], moodleCall<MdForum[]>(s, "mod_forum_get_forums_by_courses", ids("courseids", cids)), [] as MdForum[]),
        all(["calendar"], moodleActionEvents(s, now - day, now + 60 * day, o), [] as MdEvent[]),
        all(["calendar"], moodleCall<{ events?: MdEvent[] }>(s, "core_calendar_get_calendar_events", { ...ids("events[courseids]", cids), "options[timestart]": Math.floor((now - day) / 1000), "options[timeend]": Math.floor((now + 60 * day) / 1000) }).then((r) => r.events ?? []), [] as MdEvent[]),
      ])
    : [[], [], [], [], []];
  const read = await pool(courses, o.parallel ?? 3, async (c): Promise<CourseData> => {
    const unread = [...new Set(failedAll)];
    const safe = async <T>(what: string, p: Promise<T>, fallback: T): Promise<T> => {
      try {
        return await p;
      } catch (e) {
        if (e instanceof LmsSignIn) throw e;
        if (what && !unread.includes(what)) unread.push(what);
        return fallback;
      }
    };
    const mine = assigns.filter((a) => a.course === c.id);
    const status = new Map<number, MdSubStatus>();
    await pool(mine.filter((a) => nearNow(secMs(a.duedate), now)).slice(0, 10), 2, async (a) => {
      const st = await safe("turn-in status", moodleCall<MdSubStatus>(s, "mod_assign_get_submission_status", { assignid: a.id }), undefined as MdSubStatus | undefined);
      if (st) status.set(a.id, st);
    });
    const news = forums.find((f) => f.course === c.id && f.type === "news");
    const [gradeItems, syllabus, discussions] = await Promise.all([
      safe("grades", moodleCall<{ usergrades?: { gradeitems?: MdGradeItem[] }[] }>(s, "gradereport_user_get_grade_items", { courseid: c.id, userid: site.userid }).then((r) => r.usergrades?.[0]?.gradeitems ?? []), [] as MdGradeItem[]),
      safe("syllabus", moodleSyllabus(s, c.id), null as Syllabus | null),
      news ? safe("announcements", moodleCall<{ discussions?: MdDiscussion[] }>(s, "mod_forum_get_forum_discussions", { forumid: news.id, sortorder: -1, page: 0, perpage: 10 }).then((r) => r.discussions ?? []), [] as MdDiscussion[]) : Promise.resolve([] as MdDiscussion[]),
    ]);
    const work: WorkItem[] = [
      ...mine.map((a) => moodleAssignWork(a, origin, moodleAssignDone(status.get(a.id), a))),
      ...quizzes.filter((q) => q.course === c.id).map((q) => moodleQuizWork(q, origin)),
      ...forums.filter((f) => f.course === c.id).map((f) => moodleForumWork(f, origin)).filter((w): w is WorkItem => !!w),
    ];
    // action events fill in dates an item doesn't carry (by module and instance)
    for (const e of actions.filter((x) => x.courseid === c.id)) {
      const w = work.find((x) => (e.modulename === "assign" && x.id === `assignment:${mine.find((a) => a.id === e.instance)?.cmid}`) || (e.modulename === "quiz" && x.id === `quiz:${quizzes.find((q) => q.id === e.instance)?.coursemodule}`));
      if (w && w.due == null && w.closes == null) w.closes = secMs(e.timesort ?? e.timestart);
    }
    const g = moodleGrades(gradeItems);
    const name = c.fullname ?? c.displayname ?? c.shortname ?? String(c.id);
    return {
      course: { id: String(c.id), name, short: shortOf(name), code: c.shortname ?? "" },
      reported: g.reported,
      categories: g.categories,
      grades: g.grades,
      work,
      syllabus,
      announcements: discussions.map(moodleAnnouncement),
      events: cal.filter((e) => e.courseid === c.id && !e.modulename).map((e) => moodleEvent(e, tz)).filter((e): e is CalendarEvent => !!e),
      unread,
      detail: true,
    };
  });
  return { source: "moodle", at: now, tz, courses: read };
}
