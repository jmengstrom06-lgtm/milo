// Everything about the student's classes in one look, straight from D2L: every grade item (score, out of,
// percent, weight, the professor's feedback), the current grade, quizzes (when, how long, how many tries),
// discussions (did they post, how many replies) and assignments (did they turn it in). Read in parallel,
// cached for a few minutes. Whatever can't be read is listed as unread, never guessed.
// The builders are pure (tested); readClasses does the fetching.

import { log as bb } from "./blackbox";
import { CALENDAR_BACK_DAYS, calendarAssignment, calendarDue, calendarRead, courses, d2lGet, D2L_LE as LE, d2lStatus, d2lStrip, matchCourse, myUserId, myUserIdQuiet, type CalendarDue, type Course } from "./d2l";
import { resolveClass } from "./classResolve";
import { asksSyllabus, dueAt, gradeLine, storeFacts, syllabusLookup } from "./lms/compute";
import { syllabusSource } from "./syllabus";
import { loadSyllabus, saveSyllabus } from "./syllabusStore";
import type { Assignment } from "./school";
import { buildD2lStore } from "./lms/d2lAdapter";
import { localTz, type ClassStore, type Syllabus, type WorkItem } from "./lms/model";
import { PAST_SHOWN, SAME_ITEM_MS } from "./lms/when";

export type GItem = { id: number; name: string; category: string; score: number | null; outOf: number | null; pct: number | null; shown: string; weight: number | null; feedback: string; when: string | null; bonus?: boolean; excluded?: boolean };
export type QuizInfo = { id: number; name: string; due: string | null; start: string | null; end: string | null; minutes: number | null; attempts: number | null; about: string };
export type DiscInfo = { forumId: number; topicId: number; name: string; forum: string; due: string | null; end: string | null; locked: boolean; posted: boolean | null; replies: number };
export type AsgInfo = { id: number; name: string; due: string | null; submitted: boolean | null; at: string | null };
export type ClassInfo = {
  course: Course;
  current: { pct: number | null; shown: string } | null;
  categories: { name: string; weight: number; pct: number | null; dropLowest?: number; dropHighest?: number }[];
  grades: GItem[];
  quizzes: QuizInfo[];
  discussions: DiscInfo[];
  assignments: AsgInfo[];
  unread: string[];
};
/** `calendar`: every class's due dates from D2L's calendar (null = couldn't read it), so counts cover all classes. */
export type Snapshot = { at: number; classes: ClassInfo[]; all: boolean; calendar?: CalendarDue[] | null };

// ---------- pure builders ----------
type GObj = { Id: number; Name: string; GradeType?: string; Weight?: number; MaxPoints?: number; CategoryId?: number; IsBonus?: boolean; ExcludeFromFinalGradeCalculation?: boolean };
type GCat = { Id: number; Name: string; Weight?: number; NumberOfLowestToDrop?: number; NumberOfHighestToDrop?: number };
type GVal = {
  GradeObjectIdentifier: string;
  GradeObjectName?: string;
  PointsNumerator?: number | null;
  PointsDenominator?: number | null;
  DisplayedGrade?: string;
  Comments?: { Text?: string; Html?: string };
  LastModified?: string | null;
  ReleasedDate?: string | null;
};
const round = (n: number) => Math.round(n * 10) / 10;

/** A class's grades exactly as D2L has them, with percents worked out (never estimated). (pure) */
export function gradesOf(objs: GObj[], cats: GCat[], vals: GVal[], fin: { DisplayedGrade?: string; PointsNumerator?: number | null; PointsDenominator?: number | null } | null) {
  const valOf = new Map(vals.map((v) => [String(v.GradeObjectIdentifier), v]));
  const catName = new Map(cats.map((k) => [k.Id, k.Name]));
  const items: GItem[] = objs
    .filter((o) => !/^category$/i.test(o.GradeType ?? ""))
    .map((o) => {
      const v = valOf.get(String(o.Id));
      const score = v?.PointsNumerator ?? null;
      const outOf = v?.PointsDenominator ?? (o.MaxPoints || null);
      const pct = score != null && outOf ? round((100 * score) / outOf) : null;
      return {
        id: o.Id,
        name: o.Name,
        category: catName.get(o.CategoryId ?? -1) ?? "",
        score,
        outOf,
        pct,
        shown: (v?.DisplayedGrade ?? "").trim(),
        weight: o.Weight ? round(o.Weight) : null,
        feedback: d2lStrip(v?.Comments?.Html || v?.Comments?.Text || "").slice(0, 600),
        when: v?.LastModified ?? v?.ReleasedDate ?? null,
        ...(o.IsBonus ? { bonus: true } : {}),
        ...(o.ExcludeFromFinalGradeCalculation ? { excluded: true } : {}),
      };
    });
  // a value D2L released for an item that isn't in the item list (it happens): keep it
  for (const v of vals) if (!objs.some((o) => String(o.Id) === String(v.GradeObjectIdentifier)) && v.PointsNumerator != null) {
    const pct = v.PointsDenominator ? round((100 * v.PointsNumerator) / v.PointsDenominator) : null;
    items.push({ id: Number(v.GradeObjectIdentifier), name: v.GradeObjectName ?? "item", category: "", score: v.PointsNumerator, outOf: v.PointsDenominator ?? null, pct, shown: (v.DisplayedGrade ?? "").trim(), weight: null, feedback: d2lStrip(v.Comments?.Html || v.Comments?.Text || "").slice(0, 600), when: v.LastModified ?? null });
  }
  const categories = cats
    .filter((k) => (k.Weight ?? 0) > 0)
    .map((k) => {
      const got = objs.filter((o) => o.CategoryId === k.Id).map((o) => items.find((i) => i.id === o.Id)).filter((i): i is GItem => !!i && i.pct != null && !!i.outOf);
      const pts = got.reduce((n, i) => n + i.outOf!, 0);
      return { name: k.Name, weight: round(k.Weight!), pct: got.length && pts ? round(got.reduce((n, i) => n + i.pct! * i.outOf!, 0) / pts) : null, ...(k.NumberOfLowestToDrop ? { dropLowest: k.NumberOfLowestToDrop } : {}), ...(k.NumberOfHighestToDrop ? { dropHighest: k.NumberOfHighestToDrop } : {}) };
    });
  const shown = (fin?.DisplayedGrade ?? "").trim();
  const finPct = fin?.PointsNumerator != null && fin?.PointsDenominator ? round((100 * fin.PointsNumerator) / fin.PointsDenominator) : parseFloat(shown);
  const current = shown || isFinite(finPct) ? { pct: isFinite(finPct) ? round(finPct) : null, shown } : null;
  return { current, categories, grades: items };
}

type QRaw = {
  QuizId: number;
  Name: string;
  IsActive?: boolean;
  StartDate?: string | null;
  EndDate?: string | null;
  DueDate?: string | null;
  Description?: { Text?: { Text?: string; Html?: string } | string; Html?: string };
  Instructions?: { Text?: { Text?: string; Html?: string } | string };
  AttemptsAllowed?: { IsUnlimited?: boolean; NumberOfAttemptsAllowed?: number | null };
  TimeLimit?: { IsEnforced?: boolean; TimeLimitValue?: number | null } | number | null;
  TimeLimitValue?: number | null;
};
const rich = (x: unknown): string => (typeof x === "string" ? x : x && typeof x === "object" ? String((x as { Html?: string; Text?: string }).Html || (x as { Text?: string }).Text || "") : "");
/** D2L's quiz list (either shape it comes in) as plain quiz facts. Inactive (hidden) quizzes are left out. (pure) */
export function quizzesOf(raw: unknown): QuizInfo[] {
  const list: QRaw[] = Array.isArray(raw) ? raw : ((raw as { Objects?: QRaw[] })?.Objects ?? []);
  return list
    .filter((q) => q && q.IsActive !== false)
    .map((q) => {
      const tl = typeof q.TimeLimit === "number" ? q.TimeLimit : q.TimeLimit && q.TimeLimit.IsEnforced !== false ? q.TimeLimit.TimeLimitValue ?? null : q.TimeLimitValue ?? null;
      const at = q.AttemptsAllowed;
      return {
        id: q.QuizId,
        name: q.Name,
        due: q.DueDate ?? null,
        start: q.StartDate ?? null,
        end: q.EndDate ?? null,
        minutes: tl && tl > 0 ? tl : null,
        attempts: at?.IsUnlimited ? null : at?.NumberOfAttemptsAllowed ?? null,
        about: d2lStrip(rich(q.Description?.Text) || rich(q.Description) || rich(q.Instructions?.Text)).slice(0, 500),
      };
    });
}

type Sub = { Status?: number; Submissions?: { SubmissionDate?: string; Files?: unknown[] }[]; CompletionDate?: string | null };
/** Did the student turn it in? From D2L's "my submissions" answer (it comes in a few shapes). Null = can't tell.
 *  Status 1 = submitted. Status 3 = feedback published: that alone is no turn-in when D2L lists the submissions and
 *  there are none (and no completion date). (pure) */
export function submittedOf(raw: unknown): { submitted: boolean | null; at: string | null } {
  if (raw == null) return { submitted: null, at: null };
  const list: Sub[] = Array.isArray(raw) ? raw : [raw as Sub];
  const subs = list.flatMap((e) => e?.Submissions ?? []);
  const dates = subs.map((s) => s.SubmissionDate ?? "").filter(Boolean).sort();
  if (subs.length) return { submitted: true, at: dates[dates.length - 1] ?? null };
  const said = (e: Sub) => e?.Status === 1 || (e?.Status === 3 && (!Array.isArray(e.Submissions) || !!e.CompletionDate));
  if (list.some(said)) return { submitted: true, at: list.find((e) => e?.CompletionDate)?.CompletionDate ?? null };
  return { submitted: false, at: null };
}

/** A question comparing classes needs every class read, even if it names one ("is stats my worst class?"). (pure) */
export function crossClass(ask: string): boolean {
  return /\b(all|every|each|classes|courses|which class|what class|lowest|highest|worst|best|average|gpa|other class)\b/i.test(ask);
}

// ---------- the text the answerer reads ----------
const fmt = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(+d) ? "" : d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};
const num = (n: number | null) => (n == null ? "" : Number.isInteger(n) ? String(n) : String(round(n)));

/** The whole snapshot as plain lines: every number already worked out, every date written out. (pure) */
export function snapshotText(s: Snapshot, now = Date.now()): string {
  const out: string[] = [`Today: ${fmt(new Date(now).toISOString())}`];
  const cur = s.classes.filter((c) => c.current?.pct != null);
  if (cur.length > 1) out.push(`Current grades: ${cur.map((c) => `${c.course.short} ${num(c.current!.pct)}%`).join(", ")}. Average of these: ${num(cur.reduce((n, c) => n + c.current!.pct!, 0) / cur.length)}%.`);
  for (const c of s.classes) {
    out.push("", `## ${c.course.short} (${c.course.name})`);
    out.push(c.current ? `Current grade: ${c.current.shown || `${num(c.current.pct)}%`}${c.current.pct != null && !/%/.test(c.current.shown) ? ` (${num(c.current.pct)}%)` : ""}` : "Current grade: not shown in D2L");
    if (c.categories.length) out.push(`Weights: ${c.categories.map((k) => `${k.name} ${num(k.weight)}% (${k.pct == null ? "nothing graded yet" : `${num(k.pct)}% so far`})`).join("; ")}`);
    const graded = c.grades.filter((g) => g.score != null || g.shown);
    const open = c.grades.filter((g) => g.score == null && !g.shown);
    if (graded.length) {
      out.push("Graded:");
      for (const g of graded)
        out.push(
          `- ${g.name}${g.category ? ` [${g.category}]` : ""}: ${g.score != null ? `${num(g.score)}/${num(g.outOf)}${g.pct != null ? ` = ${num(g.pct)}%` : ""}` : g.shown}${g.weight ? `, worth ${num(g.weight)}%` : ""}${g.when ? `, updated ${fmt(g.when)}` : ""}${g.feedback ? `. Feedback: "${g.feedback.replace(/\s+/g, " ")}"` : ""}`
        );
    } else if (!c.unread.includes("grades")) out.push("Graded: nothing posted yet");
    if (open.length) out.push(`Not graded yet: ${open.map((g) => `${g.name}${g.weight ? ` (worth ${num(g.weight)}%)` : ""}`).join("; ")}`);
    if (c.quizzes.length)
      out.push(
        "Quizzes:",
        ...c.quizzes.map(
          (q) =>
            `- ${q.name}: ${q.due ? `due ${fmt(q.due)}` : q.end ? `closes ${fmt(q.end)}` : "no due date"}${q.start && Date.parse(q.start) > now ? `, opens ${fmt(q.start)}` : ""}${q.end && q.due ? `, closes ${fmt(q.end)}` : ""}${q.minutes ? `, ${q.minutes} min time limit` : ", no time limit shown"}${q.attempts ? `, ${q.attempts} attempt${q.attempts > 1 ? "s" : ""}` : q.attempts === null ? ", attempts: not limited or not shown" : ""}${q.about ? `. About: ${q.about.replace(/\s+/g, " ").slice(0, 200)}` : ""}`
        )
      );
    if (c.discussions.length)
      out.push(
        "Discussions:",
        ...c.discussions.map(
          (d) => `- ${d.name}${d.forum && d.forum !== d.name ? ` (${d.forum})` : ""}: ${d.due ? `due ${fmt(d.due)}` : d.end ? `closes ${fmt(d.end)}` : "no due date"}${d.locked ? ", locked" : ""}, ${d.posted == null ? "posting status unknown" : d.posted ? `you posted${d.replies ? ` and replied ${d.replies} time${d.replies > 1 ? "s" : ""}` : ", no replies yet"}` : d.replies ? `no main post yet, ${d.replies} repl${d.replies > 1 ? "ies" : "y"}` : "you haven't posted"}`
        )
      );
    if (c.assignments.length)
      out.push(
        "Assignments:",
        ...c.assignments.map((a) => `- ${a.name}: ${a.due ? `due ${fmt(a.due)}` : "no due date"}, ${a.submitted == null ? "turn-in status unknown" : a.submitted ? `turned in${a.at ? ` ${fmt(a.at)}` : ""}` : "not turned in"}`)
      );
    if (c.unread.length) out.push(`Couldn't read from D2L: ${c.unread.join(", ")}`);
  }
  // worked out by code from the one class store (lms/), so every answer gives the same numbers
  out.push("", "## Worked out by Milo (exact; copy these, don't recount)", ...storeFacts(storeOf(s, now), now));
  if (s.calendar === null) out.push("D2L's calendar couldn't be read, so the counts only cover the classes above.");
  return out.join("\n");
}

/** The snapshot as the LMS-neutral class store: the classes read in full, plus every class's calendar due dates. */
export function storeOf(s: Snapshot, now = Date.now(), tz = localTz()): ClassStore {
  const all = new Map<number, Course>();
  for (const c of s.classes) all.set(c.course.id, c.course);
  for (const e of s.calendar ?? []) if (!all.has(e.courseId)) all.set(e.courseId, { id: e.courseId, name: e.course, short: e.course, code: "", subject: "" });
  return buildD2lStore([...all.values()], s.classes, s.calendar ?? [], now, tz);
}

// ---------- reading it ----------
type Get = <T>(path: string) => Promise<T>;
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error("slow")), ms))]);
const near = (iso: string | null | undefined, now: number, back: number, ahead: number) => !iso || (Date.parse(iso) > now - back * 86400e3 && Date.parse(iso) < now + ahead * 86400e3);

/** One class, everything at once. A part that fails goes in `unread`; the rest still comes back. `status` reads the
 *  turn-in and posting status (dropbox folders, "my submissions", posts): a failure there is "unknown", never a
 *  sign-out (d2l.ts d2lStatus). */
export async function readClass(get: Get, c: Course, me: number | null, now = Date.now(), status: Get = get): Promise<ClassInfo> {
  const L = `/d2l/api/le/${LE}/${c.id}`;
  const unread: string[] = [];
  const safe = <T>(what: string, p: Promise<T>, fallback: T, quiet = false) =>
    within(p, 12000).catch(() => {
      if (!quiet && !unread.includes(what)) unread.push(what);
      return fallback;
    });
  type F = { ForumId: number; Name: string; IsHidden?: boolean };
  type T = { TopicId: number; Name: string; DueDate?: string | null; EndDate?: string | null; IsLocked?: boolean; IsHidden?: boolean };
  type Folder = { Id: number; Name: string; DueDate?: string | null; IsHidden?: boolean };
  const [objs, cats, vals, fin, quizRaw, folders, forums] = await Promise.all([
    safe("grades", get<GObj[]>(`${L}/grades/`), [] as GObj[]),
    safe("grades", get<GCat[]>(`${L}/grades/categories/`), [] as GCat[], true),
    safe("grades", get<GVal[]>(`${L}/grades/values/myGradeValues/`), [] as GVal[]),
    safe("final grade", get<{ DisplayedGrade?: string; PointsNumerator?: number; PointsDenominator?: number }>(`${L}/grades/final/values/myGradeValue`), null, true),
    safe("quizzes", get<unknown>(`${L}/quizzes/`), [] as unknown),
    safe("assignments", status<Folder[]>(`${L}/dropbox/folders/`), [] as Folder[]),
    safe("discussions", get<F[]>(`${L}/discussions/forums/`), [] as F[]),
  ]);
  const g = gradesOf(objs ?? [], cats ?? [], vals ?? [], fin);
  // discussions: every topic; posting status for the ones that matter now (open, due recently or soon)
  const topicLists = await Promise.all(
    (forums ?? []).filter((f) => !f.IsHidden).slice(0, 15).map((f) => safe("discussions", get<T[]>(`${L}/discussions/forums/${f.ForumId}/topics/`), [] as T[]).then((ts) => (ts ?? []).filter((t) => !t.IsHidden).map((t) => ({ f, t }))))
  );
  const topics = topicLists.flat();
  type P = { PostingUserId?: number; ParentPostId?: number | null; IsDeleted?: boolean };
  const check = topics.filter(({ t }) => near(t.DueDate ?? t.EndDate, now, 10, 30)).slice(0, 8);
  const posts = new Map<number, P[] | null>();
  if (me)
    await Promise.all(
      check.map(({ f, t }) =>
        safe("discussion posts", status<P[]>(`${L}/discussions/forums/${f.ForumId}/topics/${t.TopicId}/posts/`), null as P[] | null, true).then((ps) => posts.set(t.TopicId, ps))
      )
    );
  const discussions: DiscInfo[] = topics.map(({ f, t }) => {
    const ps = posts.get(t.TopicId);
    const mine = ps ? ps.filter((p) => !p.IsDeleted && p.PostingUserId === me) : null;
    return { forumId: f.ForumId, topicId: t.TopicId, name: t.Name, forum: f.Name, due: t.DueDate ?? null, end: t.EndDate ?? null, locked: !!t.IsLocked, posted: mine ? mine.some((p) => !p.ParentPostId) : null, replies: mine ? mine.filter((p) => p.ParentPostId).length : 0 };
  });
  // assignments: turn-in status for the ones due around now
  const fs = (folders ?? []).filter((f) => !f.IsHidden);
  const subs = new Map<number, ReturnType<typeof submittedOf>>();
  await Promise.all(
    fs
      .filter((f) => near(f.DueDate, now, 14, 30))
      .slice(0, 10)
      .map((f) => safe("turn-in status", status<unknown>(`${L}/dropbox/folders/${f.Id}/submissions/mysubmissions/`), undefined as unknown, true).then((r) => r !== undefined && subs.set(f.Id, submittedOf(r))))
  );
  const assignments: AsgInfo[] = fs.map((f) => ({ id: f.Id, name: f.Name, due: f.DueDate ?? null, ...(subs.get(f.Id) ?? { submitted: null, at: null }) }));
  const byDue = <X extends { due: string | null; end?: string | null }>(a: X, b: X) => (Date.parse(a.due ?? a.end ?? "") || 9e15) - (Date.parse(b.due ?? b.end ?? "") || 9e15);
  return { course: c, ...g, quizzes: quizzesOf(quizRaw).sort(byDue), discussions: discussions.sort(byDue), assignments: assignments.sort(byDue), unread };
}

let cache: { key: string; snap: Snapshot } | null = null;
/** Read the classes a question needs (one class, or all of them). Cached for 5 minutes. */
export async function readClasses(portal: string, ask = "", opts: { fresh?: boolean; progress?: (t: string) => void } = {}): Promise<Snapshot> {
  const all = await courses(portal);
  const one = crossClass(ask) ? null : matchCourse(ask, all);
  const key = `${portal}|${one?.id ?? "all"}`;
  if (!opts.fresh && cache && Date.now() - cache.snap.at < 5 * 60e3) {
    if (cache.key === key) return cache.snap;
    if (one && cache.snap.all) return { ...cache.snap, classes: cache.snap.classes.filter((c) => c.course.id === one.id), all: false };
  }
  opts.progress?.(one ? `Checking ${one.short} in D2L…` : `Checking your ${all.length} classes in D2L…`);
  const t0 = Date.now();
  const me = await myUserId(portal).catch(() => null);
  const get: Get = (p) => d2lGet(portal, p);
  const [classes, calendar] = await Promise.all([Promise.all((one ? [one] : all).map((c) => readClass(get, c, me, Date.now(), quietGet(portal)))), calendarDue(portal).catch(() => null)]);
  const snap: Snapshot = { at: Date.now(), classes, all: !one, calendar };
  cache = { key, snap };
  bb("classes", "read", { classes: classes.length, ms: Date.now() - t0, unread: classes.flatMap((c) => c.unread.map((u) => `${c.course.short}:${u}`)).slice(0, 10) });
  return snap;
}
/** The last full read of every class, if it's still fresh (5 minutes): no new D2L requests. */
export const cachedSnapshot = (portal: string): Snapshot | null => (cache && cache.key.startsWith(`${portal}|`) && Date.now() - cache.snap.at < 5 * 60e3 ? cache.snap : null);
/** Something changed (a post, a submission): read fresh next time. */
export const forgetClasses = () => {
  cache = null;
  statusCache.clear();
  pendingSyllabus = null;
};
/** A status read as a getter that throws on "status unknown" (for readClass's fallbacks). */
const quietGet =
  (portal: string): Get =>
  async <T>(p: string) => {
    const v = await d2lStatus<T>(portal, p);
    if (v === undefined) throw new Error("status unknown");
    return v;
  };

/** What's due, for the deadline radar, the brief and "what's due this week" (one list, so they always agree): the
 *  class store's work (D2L's calendar for every class, with turn-in status), CALENDAR_BACK_DAYS back through 60 days
 *  out. Work turned in (or a quiz taken, a discussion posted in) is never listed, not even future work, and work D2L
 *  ever said was turned in stays that way when a later status read fails. Past-due work not known to be turned in is
 *  listed for a week (PAST_SHOWN.notTurnedIn), whether D2L said "not turned in" or the status couldn't be read: a
 *  failed status read never hides real overdue work. Throws SignInNeeded like any main D2L read. */
export async function dueList(portal: string, now = Date.now()): Promise<Assignment[]> {
  return (await dueRead(portal, now)).items;
}

// ---------- turn-in status for the due list ----------
// Read with background status reads (d2l.ts d2lStatus): a dropbox folder list, "my submissions", discussion posts or
// quiz attempts that fail are "status unknown", never a sign-out. Read for exactly the item (its D2L id from the
// calendar), so a past copy of a weekly item never speaks for this week's.
/** A status D2L gave is reused this long (the brief and the radar asking back to back, a re-ask a few minutes later). */
export const TURN_IN_KEEP_MS = 10 * 60e3;
/** A read with a deadline (a spoken ask) stops waiting for status this long before its deadline and answers with what
 *  it has (the rest is "unknown"; the reads go on and fill the cache), so a normal D2L is never "slow". */
const QUICK_MARGIN_MS = 350;
/** A student who is asking (a voice ask, the brief) gets the status of anything due this close re-read, whatever
 *  the cache says: work turned in a minute ago is never listed with a day-before warning. */
export const ASK_FRESH_MS = 48 * 3600e3;
/** A background read waits this long for status once D2L's calendar is in. */
const STATUS_WAIT_MS = 15000;
const PER_CLASS = { folders: 10, quizzes: 10, topics: 8 };
type Ent = NonNullable<CalendarDue["entity"]>;
/** `closes`: a quiz that only says when it closes (no due date): its attempts are read like any quiz's, and it goes in
 *  dueRead's `closing`, never in `items`. */
type Row = { courseId: string; w: WorkItem; t: number; ent?: Ent; key: string; closes?: boolean };
const statusCache = new Map<string, { done: boolean; at: number }>();
/** Items D2L said were turned in (posted in, taken) this session: a later failed status read doesn't bring them back. */
const everDone = new Set<string>();
function remember(key: string, done: boolean, at: number) {
  const had = statusCache.get(key);
  if (had && had.at > at) return;
  statusCache.set(key, { done, at });
  if (done) everDone.add(key);
  else everDone.delete(key);
}
const freshStatus = (key: string) => {
  const s = statusCache.get(key);
  return s && Date.now() - s.at < TURN_IN_KEEP_MS ? s : null;
};
const normT = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The D2L item behind a store entry: its own id (a class read in full), else the calendar entry's. (pure) */
function entOf(courseId: string, w: WorkItem, calendar: CalendarDue[]): Ent | undefined {
  const m = w.id.match(/^(assignment|quiz|discussion):(\d+)$/);
  if (m) return { type: m[1] === "assignment" ? "dropbox" : m[1] === "quiz" ? "quiz" : "topic", id: Number(m[2]) };
  const t = w.due ?? w.closes;
  return calendar.find((e) => String(e.courseId) === courseId && e.entity && t != null && normT(e.title) === normT(w.title) && Math.abs(Date.parse(e.end) - t) <= SAME_ITEM_MS)?.entity;
}
type Attempt = { UserId?: number | string | null; Completed?: string | boolean | null; SubmittedDate?: string | null; IsGraded?: boolean | null; Score?: number | null };
/** A quiz attempt that clearly shows it was finished. D2L's QuizAttemptData has `Completed` as the UTC date the
 *  attempt was completed, null while it is in progress. (Older shapes: `Completed` true, or a `SubmittedDate`.) One
 *  only started (Completed null or false) is not. (pure) */
export const attemptFinished = (a: Attempt): boolean => {
  if (!a || a.Completed === false || a.Completed === null) return false;
  if (typeof a.Completed === "string") return a.Completed.trim() !== "" && !isNaN(Date.parse(a.Completed));
  return a.Completed === true || !!a.SubmittedDate || a.IsGraded === true;
};
const nearestFirst = (now: number) => (a: Row, b: Row) => Math.abs(a.t - now) - Math.abs(b.t - now);

/** One class's status reads for the items that need one: dropbox folder list then "my submissions", quiz attempts,
 *  discussion posts. Nearest to now first; each result is kept the moment it lands. `settle(key)` is told the moment
 *  an item's status read is over (landed, failed, or not read at all). Never throws. */
/** Status GETs in flight, by portal and path: a second read that needs the same one waits for it instead of asking
 *  D2L again. Gone the moment it lands, so a later ask re-reads (ASK_FRESH_MS) as usual. */
const statusInFlight = new Map<string, Promise<unknown>>();
function sharedStatus<T>(portal: string, path: string, prio?: number): Promise<T | undefined> {
  const k = `${portal}|${path}`;
  const had = statusInFlight.get(k);
  if (had) return had as Promise<T | undefined>;
  const p = d2lStatus<T>(portal, path, undefined, prio).finally(() => {
    if (statusInFlight.get(k) === p) statusInFlight.delete(k);
  });
  statusInFlight.set(k, p);
  return p;
}
async function readCourseStatus(portal: string, courseId: string, rows: Row[], now: number, me: (prio?: number) => Promise<number | null>, settle: (key: string) => void = () => {}): Promise<void> {
  const L = `/d2l/api/le/${LE}/${courseId}`;
  // each read's place in line: how far its item is from now (the nearest work's status lands first)
  const get = <T>(p: string, prio?: number) => sharedStatus<T>(portal, `${L}${p}`, prio);
  const prio = (r: Row) => Math.abs(r.t - now);
  const nearest = (rs: Row[]) => (rs.length ? Math.min(...rs.map(prio)) : undefined);
  const order = nearestFirst(now);
  const done = (rs: Row[]) => rs.forEach((r) => settle(r.key));
  type Folder = { Id: number; Name: string; DueDate?: string | null; IsHidden?: boolean };
  const asg = rows.filter((r) => (r.ent ? r.ent.type === "dropbox" : r.w.kind === "assignment" || r.w.kind === "exam"));
  const folders = async () => {
    try {
      const listP = get<Folder[]>(`/dropbox/folders/`, nearest(asg));
      // an item whose folder D2L's calendar names: its "my submissions" is read alongside the folder list, and counts
      // only if that list has the folder (shown)
      const early = new Map(
        asg
          .filter((r) => r.ent)
          .sort(order)
          .slice(0, PER_CLASS.folders)
          .map((r) => [r.key, get<unknown>(`/dropbox/folders/${r.ent!.id}/submissions/mysubmissions/`, prio(r)).catch(() => undefined)] as const)
      );
      const list = await listP;
      if (!Array.isArray(list)) return;
      const pairs = asg
        .map((r) => ({ r, f: list.find((f) => !f.IsHidden && (r.ent ? f.Id === r.ent.id : normT(f.Name) === normT(r.w.title) && !!f.DueDate && Math.abs(Date.parse(f.DueDate) - r.t) <= SAME_ITEM_MS)) }))
        .filter((x): x is { r: Row; f: Folder } => !!x.f)
        .sort((a, b) => order(a.r, b.r))
        .slice(0, PER_CLASS.folders);
      done(asg.filter((r) => !pairs.some((x) => x.r === r))); // no folder to read: status unknown, nothing to wait for
      await Promise.all(
        pairs.map(async ({ r, f }) => {
          try {
            const raw = await (early.get(r.key) ?? get<unknown>(`/dropbox/folders/${f.Id}/submissions/mysubmissions/`, prio(r)));
            const s = raw === undefined ? null : submittedOf(raw).submitted;
            if (s != null) remember(r.key, s, Date.now());
          } finally {
            settle(r.key);
          }
        })
      );
    } finally {
      done(asg);
    }
  };
  const quizRows = rows.filter((r) => r.ent?.type === "quiz").sort(order);
  const quizzes = quizRows.slice(0, PER_CLASS.quizzes);
  const attempts = (r: Row) => async () => {
    try {
      const raw = await get<{ Objects?: Attempt[] } | Attempt[]>(`/quizzes/${r.ent!.id}/attempts/`, prio(r));
      if (raw === undefined) return;
      // an answer that is not an attempts list (an error body, {}) is no answer: status unknown, never "not taken"
      const list: Attempt[] | undefined = Array.isArray(raw) ? raw : Array.isArray(raw?.Objects) ? raw.Objects : undefined;
      if (!list) return;
      const finished = list.filter(attemptFinished);
      if (!finished.length) return remember(r.key, false, Date.now()); // none, or only started: still to take
      const id = await me(prio(r));
      if (id == null) return; // can't tell whose attempt it is: status unknown, never "taken"
      remember(r.key, finished.some((a) => a.UserId == null || Number(a.UserId) === id), Date.now());
    } finally {
      settle(r.key);
    }
  };
  type F = { ForumId: number; IsHidden?: boolean };
  type T = { TopicId: number; IsHidden?: boolean };
  type P = { PostingUserId?: number; ParentPostId?: number | null; IsDeleted?: boolean };
  const topics = rows.filter((r) => r.ent?.type === "topic");
  const posts = async () => {
    try {
      const first = nearest(topics);
      const [forums, id] = await Promise.all([get<F[]>(`/discussions/forums/`, first), me(first)]);
      if (!Array.isArray(forums) || id == null) return;
      const lists = await Promise.all(forums.filter((f) => !f.IsHidden).slice(0, 15).map((f) => get<T[]>(`/discussions/forums/${f.ForumId}/topics/`, first).then((ts) => (Array.isArray(ts) ? ts : []).map((t) => [t.TopicId, f.ForumId] as const))));
      const forumOf = new Map(lists.flat());
      const pick = topics.filter((r) => forumOf.has(r.ent!.id)).sort(order).slice(0, PER_CLASS.topics);
      done(topics.filter((r) => !pick.includes(r)));
      await Promise.all(
        pick.map(async (r) => {
          try {
            const ps = await get<P[]>(`/discussions/forums/${forumOf.get(r.ent!.id)}/topics/${r.ent!.id}/posts/`, prio(r));
            if (Array.isArray(ps)) remember(r.key, ps.some((p) => !p.IsDeleted && p.PostingUserId === id && !p.ParentPostId), Date.now());
          } finally {
            settle(r.key);
          }
        })
      );
    } finally {
      done(topics);
    }
  };
  // what no read here looks at (another kind of item, past the per-class cap): nothing to wait for
  done(rows.filter((r) => !asg.includes(r) && !quizzes.includes(r) && !topics.includes(r)));
  const jobs = [folders(), ...quizzes.map((r) => attempts(r)()), ...(topics.length ? [posts()] : [])];
  try {
    await Promise.all(jobs.map((j) => j.catch(() => {})));
  } finally {
    done(rows);
  }
}

export type DueReadOpts = {
  /** Called once ("Checking D2L…") if the read is still going after PROGRESS_MS, so a voice ask is never silent. */
  progress?: (t: string) => void;
  /** Give up waiting after this long with an honest "D2L is slow" (the read goes on: ask again to get it). A read with
   *  a deadline is a voice ask (see `ask`). */
  deadlineMs?: number;
  /** A student is asking (the brief; a voice ask too): re-read the status of anything due within ASK_FRESH_MS. */
  ask?: boolean;
  /** A read that answered while some status reads were still going (`pending` > 0: a deadline, or the status cutoff
   *  of a read with none): called once, when those reads are over, with the full list (`pending` 0). */
  later?: (full: DueResult) => void;
};
/** An item D2L said is turned in (posted in, taken), as the radar keys it, so a restart that can't read status never
 *  brings it back as due or new (radar.ts mergeScan). */
export type TurnedIn = { title: string; course: string; due_iso?: string; code?: string; /** the student ticked it off themselves (dueStore.ts) */ ticked?: true };
/** `covers`: the date range D2L's calendar lists in full, the items in it D2L said are turned in, and (`checking`) the
 *  items whose status was still being read when a quick read answered: in `items` with status unknown, but the radar
 *  never lists them, drops them or calls them news (radar.ts mergeScan). `pending`: how many items those are (0 = the
 *  list is whole). */
/** `closing`: quizzes that only say when they close (no due date: "Quiz 9: Networks" closes Wednesday), still open
 *  and not taken (their attempts read the same way as any quiz's; a taken one is in covers.turnedIn, one still being
 *  read in covers.checking), kind "closes": work, worded "closes", never in `items` (D2L's due list). */
export type DueResult = { items: Assignment[]; covers: { from: number; to: number; turnedIn?: TurnedIn[]; checking?: TurnedIn[] }; pending: number; closing?: Assignment[] };
export const PROGRESS_MS = 700;
/** What a read with a deadline rejects with when D2L hasn't answered by then (it is still being read). */
export const SLOW_D2L = "D2L is slow right now.";

/** A read's answer, and (when it answered before every status read was over) the full list once they are; `peek` is
 *  the list as it stands right now (what has landed so far), `laterTaken` that a caller's `later` is already waiting
 *  on `full` (one later per read). */
type Inner = { result: DueResult; full?: Promise<DueResult>; peek?: () => DueResult; laterTaken?: boolean };
/** The read going on, until its last status read is over (its full list, when a quick answer went first): a dueRead
 *  meanwhile joins it and never starts the same status reads again. */
let running: { portal: string; p: Promise<Inner> } | null = null;
/** dueList, plus the date range D2L's calendar lists in full (so the radar can drop what D2L removed). Each item is
 *  `checked` when its own status was read (just now, or within TURN_IN_KEEP_MS); only then is `done` news. One read
 *  at a time, until its last status read is over: a dueRead meanwhile (the brief and the radar, a re-ask after "D2L
 *  is slow", a second "what's due") joins it and starts no status read of its own. A joiner with no deadline gets the
 *  full list (never pending items); one with a deadline gets the full list if it lands in time, else the list as it
 *  stands. A quick read (a deadline) never states as due an item whose status read is still going: it is named in
 *  covers.checking and counted in `pending`, and `later` gets the full list when those reads are over (once per
 *  read). Only GETs: nothing is posted or changed. */
export async function dueRead(portal: string, now = Date.now(), opts: DueReadOpts = {}): Promise<DueResult> {
  let inner: Promise<Inner>;
  const t0 = Date.now();
  const quickUntil = opts.deadlineMs ? t0 + opts.deadlineMs - QUICK_MARGIN_MS : undefined;
  const joined = !!running && running.portal === portal;
  if (running && joined) inner = running.p;
  else {
    const mine = { portal, p: dueReadInner(portal, now, { quickUntil, ask: !!opts.ask || !!opts.deadlineMs }) };
    running = mine;
    const clear = () => {
      if (running === mine) running = null;
    };
    // still "running" until the last status read is over: a second ask joins those reads (and that full list)
    mine.p.then((x) => (x.full ? x.full.then(clear, clear) : clear()), clear);
    inner = mine.p;
  }
  if (opts.later) {
    const later = opts.later;
    inner.then(
      (x) => {
        // one later per read: a caller that joins a read whose later is already waiting gets no second one
        if (!x.full || x.laterTaken) return;
        x.laterTaken = true;
        x.full.then(
          (full) => {
            try {
              later(full);
            } catch {
              /* the caller's trouble, not the read's */
            }
          },
          () => {}
        );
      },
      () => {}
    );
  }
  const run = inner.then((x) => (joined ? joinedAnswer(x, quickUntil) : x.result));
  if (!opts.progress && !opts.deadlineMs) return run;
  let done = false;
  const tick = opts.progress ? setTimeout(() => !done && opts.progress!("Checking D2L…"), PROGRESS_MS) : null;
  let cut: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!opts.deadlineMs) return await run;
    run.catch(() => {}); // still going after the deadline: never an unhandled rejection
    return await Promise.race([run, new Promise<never>((_, no) => (cut = setTimeout(() => no(new Error(SLOW_D2L)), opts.deadlineMs)))]);
  } finally {
    done = true;
    if (tick) clearTimeout(tick);
    clearTimeout(cut);
  }
}
/** What a read that joined a running one answers with. No deadline (the brief, the first run, a background scan): the
 *  full list, never pending items; if the full list fails, the first answer without the items whose status was never
 *  read, still counted in `pending` (so the list says it is not whole: never "N things", "Nothing due" or "caught
 *  up"). A deadline (a spoken ask): the full list if it lands by this ask's own quick cutoff, else the list as it
 *  stands then (what is still being read counted in `pending`; the read's one later brings the rest). */
async function joinedAnswer(x: Inner, quickUntil?: number): Promise<DueResult> {
  if (!x.full) return x.result;
  if (quickUntil == null) return x.full.catch(() => withoutUnread(x.result));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cut = new Promise<null>((ok) => (timer = setTimeout(() => ok(null), Math.max(0, quickUntil - Date.now()))));
  try {
    const full = await Promise.race([x.full.catch(() => null), cut]);
    return full ?? (x.peek ? x.peek() : x.result);
  } finally {
    clearTimeout(timer);
  }
}
/** A list without the items whose status was still being read (covers.checking): they stay named there and counted in
 *  `pending`, never in `items`, where a caller that ignores `pending` (morningBrief, weekOf) would show them as due. */
function withoutUnread(r: DueResult): DueResult {
  const unread = r.covers.checking ?? [];
  if (!unread.length) return r;
  const k = (t: { title: string; course: string; due_iso?: string }) => `${t.course}|${t.title}|${t.due_iso ?? ""}`;
  const out = new Set(unread.map(k));
  return { ...r, items: r.items.filter((a) => !out.has(k(a))), ...(r.closing ? { closing: r.closing.filter((a) => !out.has(k(a))) } : {}), pending: unread.length };
}
async function dueReadInner(portal: string, now: number, o: { quickUntil?: number; ask: boolean }): Promise<Inner> {
  const { due: calendar, closes: closeOnly } = await calendarRead(portal, 60, now, CALENDAR_BACK_DAYS);
  const calAt = Date.now();
  const snap = cachedSnapshot(portal);
  const store = storeOf({ at: now, classes: snap?.classes ?? [], all: false, calendar }, now);
  // what can be listed: due in the next 60 days, or past due within the week
  const rows: Row[] = store.courses.flatMap((c) =>
    c.work.flatMap((w) => {
      const t = dueAt(w);
      if (t == null || t >= now + 60 * 86400e3 || t < now - PAST_SHOWN.notTurnedIn) return [];
      const closes = w.due == null && w.closes != null;
      if (closes && t < now) return []; // closed: nothing left to do
      const ent = entOf(c.course.id, w, closes ? closeOnly : calendar);
      const key = `${portal}|${c.course.id}|${ent ? `${ent.type}:${ent.id}` : `${normT(w.title)}@${t}`}`;
      if (w.done != null) remember(key, w.done, snap?.at ?? now); // the class's own full read just said
      return [{ courseId: c.course.id, w, t, ent, key, ...(closes ? { closes: true } : {}) }];
    })
  );
  // a quiz that only says when it closes, from D2L's calendar (not already a row from a class read in full): read its
  // attempts like any quiz's, and list it apart (closing)
  for (const e of closeOnly) {
    const t = Date.parse(e.end);
    const courseId = String(e.courseId);
    if (!e.entity || rows.some((r) => r.courseId === courseId && r.ent?.type === e.entity!.type && r.ent.id === e.entity!.id)) continue;
    const w: WorkItem = { id: `quiz:${e.entity.id}`, courseId, kind: "quiz", title: e.title, due: null, closes: t, opens: null, done: null, from: "calendar" };
    rows.push({ courseId, w, t, ent: e.entity, key: `${portal}|${courseId}|${e.entity.type}:${e.entity.id}`, closes: true });
  }
  // a student asking: anything due within ASK_FRESH_MS is read again (a cached "not turned in" may be minutes old)
  const askFresh = (r: Row) => o.ask && Math.abs(r.t - now) <= ASK_FRESH_MS;
  const need = rows.filter((r) => !freshStatus(r.key) || askFresh(r));
  /** Items whose status read is still going (a quick read answering before they are over). */
  let open = new Set<string>();
  let reads: Promise<unknown> | null = null;
  const settled = new Set<string>();
  let over = false;
  /** Items whose status read is not over yet. */
  const openNow = () => (over ? new Set<string>() : new Set(need.filter((r) => !settled.has(r.key)).map((r) => r.key)));
  if (need.length) {
    const byCourse = new Map<string, Row[]>();
    for (const r of need) byCourse.set(r.courseId, [...(byCourse.get(r.courseId) ?? []), r]);
    let meP: Promise<number | null> | null = null;
    const me = (prio?: number) => (meP ??= myUserIdQuiet(portal, prio));
    reads = Promise.all([...byCourse].map(([id, rs]) => readCourseStatus(portal, id, rs, now, me, (k) => settled.add(k))))
      .catch(() => {})
      .then(() => (over = true));
    // a read with a deadline answers before it with what it has; the rest of the status lands in the cache
    const until = o.quickUntil ? Math.min(Math.max(o.quickUntil, calAt + 250), o.quickUntil + QUICK_MARGIN_MS - 100) : calAt + STATUS_WAIT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([reads, new Promise<void>((ok) => (timer = setTimeout(ok, Math.max(0, until - Date.now()))))]);
    clearTimeout(timer);
    // past the cutoff (a quick read's deadline, or the status cutoff of a read with none): what is still being read is
    // pending, never stated as due or as not turned in
    if (!over) open = openNow();
  }
  const urlAt = new Map([...calendar, ...closeOnly].map((e) => [`${e.courseId}|${e.title}|${Date.parse(e.end)}`, e.url]));
  const urlOf = new Map(calendar.map((e) => [`${e.courseId}|${e.title}`, e.url]));
  const short = new Map(store.courses.map((c) => [c.course.id, c.course.short]));
  // a class with no snapshot and no due event (only a close-only quiz) is named by its own calendar entry
  for (const e of [...calendar, ...closeOnly]) if (e.course && !short.get(String(e.courseId))) short.set(String(e.courseId), e.course);
  // D2L's own course code for each class ("MARK30153-015"; courses().code), carried with every item so the radar
  // matches a calendar feed's "MARK 30153" to exactly this class
  const codeOf = new Map<string, string>();
  for (const e of [...calendar, ...closeOnly]) if (e.code) codeOf.set(String(e.courseId), e.code);
  for (const c of snap?.classes ?? []) if (c.course.code) codeOf.set(String(c.course.id), c.course.code);
  const build = (pending: Set<string>): DueResult => {
    const turnedIn: TurnedIn[] = [];
    const checking: TurnedIn[] = [];
    const closing: Assignment[] = [];
    const items = rows
      .flatMap((r) => {
        const s = freshStatus(r.key);
        const done = s ? s.done : everDone.has(r.key) ? true : null;
        const url = urlAt.get(`${r.courseId}|${r.w.title}|${r.t}`) ?? urlOf.get(`${r.courseId}|${r.w.title}`);
        const code = codeOf.get(r.courseId);
        const a = calendarAssignment({ title: r.w.title, courseId: Number(r.courseId), course: short.get(r.courseId) ?? "", end: new Date(r.t).toISOString(), kind: r.closes ? "closes" : r.w.kind, url, ...(code ? { code } : {}) }, s ? s.done : null, !!s);
        if (r.ent?.type === "quiz") a.quiz = true;
        const mark = { title: a.title, course: a.course, due_iso: a.due_iso, ...(code ? { code } : {}) };
        if (done === true) {
          turnedIn.push(mark);
          return []; // turned in (a quiz taken): never "due", never listed
        }
        // its status is still being read: listed as unknown, and named in covers.checking so the radar (and so the voice
        // list and the alerts) never states it as due until its status lands
        if (pending.has(r.key)) checking.push(mark);
        // a quiz that only closes: apart from D2L's due list
        if (r.closes) {
          closing.push(a);
          return [];
        }
        return [a];
      })
      .sort((a, b) => (a.due_iso ?? "").localeCompare(b.due_iso ?? ""));
    closing.sort((a, b) => (a.due_iso ?? "").localeCompare(b.due_iso ?? ""));
    // the range the radar may drop from when D2L stops listing something: yesterday on (older work is past due and
    // leaves the radar by the shared rule anyway)
    return { items, covers: { from: now - 86400e3, to: now + 60 * 86400e3, turnedIn, ...(checking.length ? { checking } : {}) }, pending: checking.length, ...(closing.length ? { closing } : {}) };
  };
  const result = build(open);
  if (!result.pending || !reads) return { result };
  bb("classes", "due_pending", { pending: result.pending, quick: !!o.quickUntil });
  // a read with no deadline (the brief, the first run, a background scan) answers without the items still being
  // read: its callers (morningBrief, weekOf) read `items` as the list; they stay named in covers.checking and counted
  // in `pending`, and the full list goes to `later`
  return { result: o.quickUntil ? result : withoutUnread(result), full: reads.then(() => build(new Set())), peek: () => build(openNow()) };
}

/** "What's my grade in calc": D2L's own number, or the running grade worked out from the scored items and weights
 *  (never "no scores" when D2L has scored items). Null when D2L has nothing scored for the class. */
export async function gradeAnswer(portal: string, course: Course): Promise<string | null> {
  const snap = await readClasses(portal, course.short);
  const c = storeOf(snap).courses.find((x) => x.course.id === String(course.id));
  return c ? gradeLine(c) : null;
}

/** A class's syllabus: the copy kept on this Mac, else found in D2L (and kept). Null if D2L doesn't have one. */
export async function syllabusOf(portal: string, c: Course): Promise<Syllabus | null> {
  const kept = loadSyllabus(c.id);
  if (kept && (kept.text || kept.pdf)) return { title: kept.title, text: kept.text, pdf: kept.pdf, from: kept.from === "file" ? "file" : "lms" };
  const src = await syllabusSource(portal, c).catch(() => null);
  if (!src || (!src.text && !src.pdf)) return null;
  saveSyllabus(c.id, { title: src.title, text: src.text, pdf: src.pdf, from: "d2l" });
  return { title: src.title, text: src.text, pdf: src.pdf, from: "lms" };
}
export type SyllabusPart = { course: string; found: boolean } & Partial<ReturnType<typeof syllabusLookup>>;
/** A question about what a syllabus says, for the one class it's about: the part of that syllabus it needs (or
 *  "not found"), so the answer comes from the syllabus itself. Empty when it isn't a syllabus question or no
 *  single class is meant (then the answerer asks which class). */
export async function syllabusFor(portal: string, ask: string, snap: Snapshot): Promise<SyllabusPart[]> {
  if (!asksSyllabus(ask) || snap.all || snap.classes.length !== 1) return [];
  const c = snap.classes[0].course;
  const s = await syllabusOf(portal, c);
  bb("classes", "syllabus", { course: c.short, found: !!s, pdf: !!s?.pdf });
  return [s ? { course: c.short, found: true, ...syllabusLookup(s, ask) } : { course: c.short, found: false }];
}

/** The one syllabus question waiting for a class (memory only, never saved or logged). */
let pendingSyllabus: { q: string; portal: string; at: number } | null = null;
const PENDING_MS = 2 * 60_000;
/** The words of a line: lower-cased, curly apostrophes straightened, punctuation dropped. */
const wordsOf = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
/** Words that may sit beside a class name in an answer to "which class?". */
const FILLER = new Set(["its", "it's", "it", "is", "for", "the", "my", "in", "on", "of", "and", "a", "class", "course", "content", "syllabus", "lab", "lecture", "one", "that", "i", "mean", "meant", "ok", "okay", "yeah", "yes", "um", "uh", "please", "thanks"]);
/** An answer to "which class?" is short: a longer line is not one, and is never looked up. */
const MAX_ANSWER_WORDS = 12;
/** Request words: alone (no other word of the class beside them) they ask for something, they don't name a class. */
const REQUEST = new Set(["quiz", "review", "study", "test", "exam", "homework", "grades", "notes", "lab"]);
/** Number words and single letters only pick a class read out together ("one oh one one three", "o b"). */
const SPELLED = /^(zero|oh|one|two|three|four|five|six|seven|eight|nine|[a-z])$/;
/** Does this line only name the class (at least one word of its name or code, and nothing but filler besides)? */
function onlyNamesClass(ask: string, c: Course, all?: Course[]): boolean {
  const words = wordsOf(ask);
  if (words.length > MAX_ANSWER_WORDS) return false;
  const namesOf = (x: Course) => [x.name, x.short, x.code].flatMap((n) => wordsOf(String(n ?? "")));
  const own = new Set(namesOf(c));
  // (with the student's own words, a filler word that is also in the class's name ("the", "lab") does not name it)
  const isClass = words.map((w) => own.has(w) && !(all && FILLER.has(w)));
  if (all) {
    // with the student's own words and the class list: a word (or a run of neighbouring words) that alone picks
    // this class through resolveClass (nicknames like "geology", "stats") counts as a class word too
    const picks = (t: string) => {
      const r = resolveClass(t, all);
      return !!r.course && !r.ambiguous && String(r.course.id) === String(c.id);
    };
    // a word that can't be part of any class ends it before every run is tried: not filler or spelled out, not (the
    // start of) a word of a class's name or code ("org", "earths"), no nickname by itself or with its neighbor
    const known = all.flatMap(namesOf);
    const hits = (t: string) => {
      const r = resolveClass(t, all);
      return !!r.course || r.ambiguous;
    };
    const couldBe = (w: string, i: number) => {
      const stem = w.replace(/'?s$/, "");
      return FILLER.has(w) || SPELLED.test(w) || known.includes(w) || (stem.length > 2 && known.some((k) => k.startsWith(stem))) || hits(w) || (i > 0 && hits(`${words[i - 1]} ${w}`) && !hits(words[i - 1])) || (i + 1 < words.length && hits(`${w} ${words[i + 1]}`) && !hits(words[i + 1]));
    };
    if (!words.every(couldBe)) return false;
    // (a run counts only when it is the shortest that picks the class: "geology grades" is "geology" plus an extra word)
    const run = (i: number, j: number) => words.slice(i, j).join(" ");
    for (let i = 0; i < words.length; i++) for (let j = i + 1; j <= words.length; j++) if (picks(run(i, j)) && (j - i === 1 || (!picks(run(i + 1, j)) && !picks(run(i, j - 1))))) for (let k = i; k < j; k++) isClass[k] = true;
  }
  if (all && !words.some((w) => own.has(w) && !FILLER.has(w))) {
    // (no word of the class's own name: the nickname alone decides) the line as a whole must not pick another class (or be ambiguous): "the geology lab" is the lab section
    const r = resolveClass(ask, all);
    if (r.ambiguous || (r.course && String(r.course.id) !== String(c.id))) return false;
  }
  if (words.some((w) => REQUEST.has(w)) && !words.some((w, i) => isClass[i] && !REQUEST.has(w) && !FILLER.has(w))) return false;
  return isClass.some(Boolean) && words.every((w, i) => isClass[i] || FILLER.has(w));
}
/** One classes ask: syllabusFor, plus: a syllabus question asked with no single class is kept; the next ask, on the
 *  same portal within 2 minutes, picking exactly one class and only naming that class, is answered as the kept
 *  question about that class. Every call reads and clears the slot first, so it is used at most once. */
export async function syllabusTurn(portal: string, ask: string, snap: Snapshot, now: number, raw?: { said: string; all: Course[] }): Promise<{ ask: string; parts: SyllabusPart[] }> {
  const pending = pendingSyllabus;
  pendingSyllabus = null;
  const one = !snap.all && snap.classes.length === 1;
  if (pending && pending.portal === portal && now - pending.at >= 0 && now - pending.at < PENDING_MS && one && onlyNamesClass(raw ? raw.said : ask, snap.classes[0].course, raw?.all)) {
    return { ask: `${pending.q} (${snap.classes[0].course.short})`, parts: await syllabusFor(portal, pending.q, snap) };
  }
  if (asksSyllabus(ask) && !one) pendingSyllabus = { q: raw ? raw.said : ask, portal, at: now };
  return { ask, parts: await syllabusFor(portal, ask, snap) };
}
export async function syllabusForAsk(portal: string, ask: string, snap: Snapshot, now: number): Promise<SyllabusPart[]> {
  return (await syllabusTurn(portal, ask, snap, now)).parts;
}
