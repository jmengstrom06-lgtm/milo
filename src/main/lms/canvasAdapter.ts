// Canvas -> the class store (model.ts). Reads Canvas's public REST API (/api/v1) with the student's own session,
// GET only. Canvas quirks handled here:
// - Paging: every list follows the Link header's rel="next" (same site only, a page limit so it can't loop).
// - Turn-in status from the submission's workflow_state, submitted_at, excused and Canvas's own `missing` flag.
//   Work with no online turn-in (on paper, none) is "unknown", never "not turned in".
// - lock_at = when it closes, unlock_at = when it opens.
// - Graded quizzes and discussions are assignments in Canvas (submission_types says which).
// - The grade: Canvas's own current score when the course shows totals; hidden totals = no LMS number.
// - A 401 without WWW-Authenticate is "not allowed to see this part", not "signed out".
// Mappers are pure (unit-tested); readCanvas does the reading through a Transport.

import { getJson, getWithRetry, LmsFailed, LmsSignIn, parseLinkHeader, pool, sameOrigin, type LmsResponse, type Transport } from "./http";
import { examOr, isoMs, MAX_ABOUT, shortOf, type ReadOpts } from "./common";
import type { Announcement, CalendarEvent, ClassStore, CourseData, GradeCategory, GradeItem, Syllabus, WorkItem, WorkKind } from "./model";
import { lmsText } from "./safeText";
import { zonedTime } from "./when";

const LMS = "Canvas";

// ---------- Canvas's shapes (only the fields we read; any of them can be missing) ----------
export type CvEnrollment = { type?: string; role?: string; enrollment_state?: string; computed_current_score?: number | null; computed_current_grade?: string | null };
export type CvCourse = { id: number; name?: string; course_code?: string; workflow_state?: string; syllabus_body?: string | null; apply_assignment_group_weights?: boolean; enrollments?: CvEnrollment[]; access_restricted_by_date?: boolean };
export type CvSubmission = { workflow_state?: string; submitted_at?: string | null; score?: number | null; grade?: string | null; excused?: boolean | null; missing?: boolean; late?: boolean; posted_at?: string | null };
export type CvAssignment = {
  id: number;
  name?: string;
  description?: string | null;
  due_at?: string | null;
  lock_at?: string | null;
  unlock_at?: string | null;
  points_possible?: number | null;
  grading_type?: string;
  submission_types?: string[];
  assignment_group_id?: number;
  published?: boolean;
  omit_from_final_grade?: boolean;
  html_url?: string;
  submission?: CvSubmission | null;
};
export type CvGroup = { id: number; name?: string; group_weight?: number | null; rules?: { drop_lowest?: number; drop_highest?: number } };
export type CvQuiz = { id: number; title?: string; assignment_id?: number | null; due_at?: string | null; lock_at?: string | null; unlock_at?: string | null; published?: boolean; html_url?: string; description?: string | null };
export type CvAnnouncement = { id: number; title?: string; message?: string | null; posted_at?: string | null };
export type CvEvent = { id: number | string; title?: string; start_at?: string | null; end_at?: string | null; all_day?: boolean; all_day_date?: string | null };
export type CvFile = { id: number; display_name?: string; filename?: string; "content-type"?: string; size?: number; url?: string };

// ---------- pure mappers ----------
const NO_ONLINE_TURN_IN = new Set(["none", "on_paper", "not_graded", "external_tool"]);
/** Turned in? true / false / null (unknown). (pure) */
export function canvasDone(a: CvAssignment, s: CvSubmission | null | undefined): boolean | null {
  if (!s) return null;
  if (s.excused) return true; // nothing to do
  if (s.missing) return false; // Canvas itself says it's missing
  if (s.submitted_at || s.workflow_state === "submitted" || s.workflow_state === "pending_review") return true;
  if (s.workflow_state === "graded") return true; // graded (on paper, or entered by the professor): nothing left to turn in
  const types = a.submission_types ?? [];
  if (!types.length || types.every((t) => NO_ONLINE_TURN_IN.has(t))) return null; // turned in outside Canvas: can't tell
  return s.workflow_state === "unsubmitted" ? false : null;
}
const kindOfAssignment = (a: CvAssignment): WorkKind => {
  const t = a.submission_types ?? [];
  if (t.includes("online_quiz")) return "quiz";
  if (t.includes("discussion_topic")) return "discussion";
  return examOr(a.name ?? "", "assignment");
};
/** One assignment as work. Unpublished ones are left out (students can't see them). (pure) */
export function canvasWork(courseId: string, a: CvAssignment): WorkItem | null {
  if (a.published === false) return null;
  const kind = kindOfAssignment(a);
  const about = lmsText(a.description, MAX_ABOUT);
  return {
    id: `${kind}:${a.id}`,
    courseId,
    kind,
    title: a.name?.trim() || "Untitled",
    due: isoMs(a.due_at),
    closes: isoMs(a.lock_at),
    opens: isoMs(a.unlock_at),
    done: canvasDone(a, a.submission),
    from: "item",
    ...(about ? { about } : {}),
    ...(a.html_url ? { url: a.html_url } : {}),
  };
}
/** An ungraded quiz (practice, survey): graded ones are already assignments. (pure) */
export function canvasQuizWork(courseId: string, q: CvQuiz): WorkItem | null {
  if (q.published === false || q.assignment_id) return null;
  return { id: `quiz:q${q.id}`, courseId, kind: "quiz", title: q.title?.trim() || "Quiz", due: isoMs(q.due_at), closes: isoMs(q.lock_at), opens: isoMs(q.unlock_at), done: null, from: "item", ...(q.html_url ? { url: q.html_url } : {}) };
}
/** Grades as Canvas has them: every graded assignment, its group (category) and the group weights when the
 *  course weights groups. Unposted scores stay "not graded yet". (pure) */
export function canvasGrades(course: CvCourse, assignments: CvAssignment[], groups: CvGroup[]): { grades: GradeItem[]; categories: GradeCategory[]; reported: CourseData["reported"] } {
  const weighted = !!course.apply_assignment_group_weights;
  const gName = new Map(groups.map((g) => [g.id, g.name ?? "Assignments"]));
  const categories: GradeCategory[] = groups.map((g) => ({ name: g.name ?? "Assignments", weight: weighted && g.group_weight != null ? g.group_weight : null, dropLowest: g.rules?.drop_lowest ?? 0, dropHighest: g.rules?.drop_highest ?? 0 }));
  const grades: GradeItem[] = assignments
    .filter((a) => a.published !== false && a.grading_type !== "not_graded" && a.points_possible != null)
    .map((a) => {
      const s = a.submission ?? null;
      const score = s && typeof s.score === "number" && !s.excused ? s.score : null;
      const outOf = a.points_possible ?? null;
      return {
        id: String(a.id),
        name: a.name?.trim() || "Untitled",
        category: a.assignment_group_id != null ? gName.get(a.assignment_group_id) ?? null : null,
        score,
        outOf,
        weight: null,
        shown: s?.excused ? "Excused" : s?.grade ?? "",
        feedback: "",
        updated: null,
        bonus: outOf === 0 && score != null && score > 0,
        excluded: !!s?.excused || !!a.omit_from_final_grade,
      };
    });
  const e = (course.enrollments ?? []).find((x) => /student/i.test(x.type ?? x.role ?? "")) ?? null;
  const pct = typeof e?.computed_current_score === "number" ? e.computed_current_score : null;
  const reported = pct != null ? { pct, shown: e?.computed_current_grade ? `${e.computed_current_grade} (${pct}%)` : `${pct} %` } : null;
  return { grades, categories, reported };
}
/** A calendar event: all-day ones land on that date in the student's zone. (pure) */
export function canvasEvent(e: CvEvent, tz: string): CalendarEvent | null {
  let start = isoMs(e.start_at);
  if (e.all_day && e.all_day_date && /^\d{4}-\d{2}-\d{2}$/.test(e.all_day_date)) {
    const [y, m, d] = e.all_day_date.split("-").map(Number);
    start = zonedTime(y, m, d, 0, 0, tz);
  }
  if (start == null) return null;
  return { id: `event:${e.id}`, title: e.title?.trim() || "Event", start, end: e.all_day ? null : isoMs(e.end_at), allDay: !!e.all_day };
}
export const canvasAnnouncement = (a: CvAnnouncement): Announcement => ({ title: lmsText(a.title, 200) || "Announcement", body: lmsText(a.message, 8000), at: isoMs(a.posted_at) });

/** The next page from a Link header, only on the same site. Null = this was the last page. A header that can't be
 *  read, or a next link that can't be used, throws: a list is never taken as complete when it might not be. (pure) */
export function nextLink(link: string | undefined, base: string): string | null {
  if (!link) return null;
  const links = parseLinkHeader(link);
  if (!links) throw new LmsFailed(LMS, 0, "a paging header couldn't be read");
  const next = links.find((l) => l.rel.includes("next"));
  if (!next) return null;
  let u: string;
  try {
    u = new URL(next.href, base).href;
  } catch {
    throw new LmsFailed(LMS, 0, "a paging link couldn't be read");
  }
  if (!sameOrigin(u, base)) throw new LmsFailed(LMS, 0, "a paging link pointed off the school's Canvas");
  return u;
}

// ---------- reading ----------
/** Every row of a Canvas list, following Link: rel="next". */
export async function canvasList<T>(t: Transport, url: string, o: ReadOpts = {}): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = url;
  for (let i = 0; next && i < (o.maxPages ?? 20); i++) {
    const { data, res }: { data: T[]; res: LmsResponse } = await getJson<T[]>(LMS, t, next, o.retry);
    if (!Array.isArray(data)) throw new LmsFailed(LMS, 200, "expected a list");
    out.push(...data);
    next = nextLink(res.headers["link"], url);
  }
  if (next) throw new LmsFailed(LMS, 0, "more pages than Milo reads: not a complete list");
  return out;
}

const SYLLABUS_LINK_ONLY = 300; // a syllabus page shorter than this is usually just a link to the file
/** The syllabus: the course's Syllabus page, else a file named "syllabus" (PDF read as is). */
async function canvasSyllabus(t: Transport, base: string, c: CvCourse, o: ReadOpts): Promise<Syllabus | null> {
  const text = lmsText(c.syllabus_body);
  if (text.length >= SYLLABUS_LINK_ONLY) return { title: "Syllabus", text, from: "lms" };
  const files = await canvasList<CvFile>(t, `${base}/api/v1/courses/${c.id}/files?search_term=syllabus&per_page=${o.perPage ?? 50}`, o);
  const f = files.find((x) => /syllab/i.test(x.display_name ?? x.filename ?? "") && /pdf/i.test(x["content-type"] ?? "")) ?? null;
  if (f?.url && sameOrigin(f.url, base) && (f.size ?? 0) <= 12e6) {
    const r = await getWithRetry(t, f.url, { binary: true, maxBytes: 12e6 }, o.retry);
    // real Canvas sends file downloads to its file store on another site: that comes back as not read
    if (r.status === 200 && (!r.url || sameOrigin(r.url, base)) && r.body) return { title: f.display_name ?? "Syllabus", text: "", pdf: r.body, from: "lms" };
    throw new LmsFailed(LMS, r.status, "syllabus file not read");
  }
  return text ? { title: "Syllabus", text, from: "lms" } : null;
}

/** One class, every part at once. A part that fails goes in `unread`; the rest still comes back. */
export async function readCanvasCourse(t: Transport, base: string, c: CvCourse, o: ReadOpts = {}): Promise<CourseData> {
  const now = o.now ?? Date.now();
  const tz = o.tz ?? "UTC";
  const id = String(c.id);
  const per = o.perPage ?? 100;
  const api = `${base}/api/v1/courses/${c.id}`;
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
  const day = 86400e3;
  const iso = (ms: number) => new Date(ms).toISOString();
  const [assignments, groups, quizzes, announcements, events, syllabus] = await Promise.all([
    safe(["work", "turn-in status", "grades"], canvasList<CvAssignment>(t, `${api}/assignments?include[]=submission&per_page=${per}`, o), [] as CvAssignment[]),
    safe(["grades"], canvasList<CvGroup>(t, `${api}/assignment_groups?per_page=${per}`, o), [] as CvGroup[]),
    safe(["quizzes"], canvasList<CvQuiz>(t, `${api}/quizzes?per_page=${per}`, o), [] as CvQuiz[]),
    safe(["announcements"], canvasList<CvAnnouncement>(t, `${base}/api/v1/announcements?context_codes[]=course_${c.id}&start_date=${iso(now - 14 * day)}&end_date=${iso(now)}&per_page=${per}`, o), [] as CvAnnouncement[]),
    safe(["calendar"], canvasList<CvEvent>(t, `${base}/api/v1/calendar_events?type=event&context_codes[]=course_${c.id}&start_date=${iso(now - day)}&end_date=${iso(now + 60 * day)}&per_page=${per}`, o), [] as CvEvent[]),
    safe(["syllabus"], canvasSyllabus(t, base, c, o), null as Syllabus | null),
  ]);
  if (signIn && unread.includes("work") && unread.includes("grades")) throw signIn; // signed out, not a bad part
  const work = [...assignments.map((a) => canvasWork(id, a)), ...quizzes.map((q) => canvasQuizWork(id, q))].filter((w): w is WorkItem => !!w);
  const g = unread.includes("grades") && !assignments.length ? { grades: [], categories: [], reported: canvasGrades(c, [], []).reported } : canvasGrades(c, assignments, groups);
  return {
    course: { id, name: c.name ?? id, short: shortOf(c.name ?? id), code: c.course_code ?? "" },
    reported: g.reported,
    categories: g.categories,
    grades: g.grades,
    work,
    syllabus,
    announcements: announcements.map(canvasAnnouncement),
    events: events.map((e) => canvasEvent(e, tz)).filter((e): e is CalendarEvent => !!e),
    unread,
    detail: true,
  };
}

/** Which enrollments are this term's real classes: the student's, active, not restricted by date. (pure) */
export const canvasCurrent = (c: CvCourse) => !c.access_restricted_by_date && (c.workflow_state ?? "available") === "available" && (!c.enrollments?.length || c.enrollments.some((e) => /student/i.test(e.type ?? e.role ?? "") && (e.enrollment_state ?? "active") === "active"));

/** The whole store. Throws LmsSignIn / LmsFailed only when the course list itself can't be read (then the caller
 *  keeps its previous store); any other part that fails is listed in that class's `unread`. */
export async function readCanvas(t: Transport, base: string, o: ReadOpts = {}): Promise<ClassStore> {
  const now = o.now ?? Date.now();
  const origin = new URL(base).origin;
  const courses = (await canvasList<CvCourse>(t, `${origin}/api/v1/courses?enrollment_state=active&include[]=total_scores&include[]=syllabus_body&per_page=${o.perPage ?? 100}`, o)).filter(canvasCurrent);
  const read = await pool(courses, o.parallel ?? 3, (c) => readCanvasCourse(t, origin, c, { ...o, now }));
  return { source: "canvas", at: now, tz: o.tz ?? "UTC", courses: read };
}
