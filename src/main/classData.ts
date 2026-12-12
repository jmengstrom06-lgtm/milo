// Everything about the student's classes in one look, straight from D2L: every grade item (score, out of,
// percent, weight, the professor's feedback), the current grade, quizzes (when, how long, how many tries),
// discussions (did they post, how many replies) and assignments (did they turn it in). Read in parallel,
// cached for a few minutes. Whatever can't be read is listed as unread, never guessed.
// The builders are pure (tested); readClasses does the fetching.

import { log as bb } from "./blackbox";
import { CALENDAR_BACK_DAYS, calendarAssignment, calendarDue, courses, d2lGet, D2L_LE as LE, d2lStrip, matchCourse, myUserId, type CalendarDue, type Course } from "./d2l";
import { asksSyllabus, dueAt, gradeLine, storeFacts, syllabusLookup } from "./lms/compute";
import { syllabusSource } from "./syllabus";
import { loadSyllabus, saveSyllabus } from "./syllabusStore";
import type { Assignment } from "./school";
import { buildD2lStore } from "./lms/d2lAdapter";
import { localTz, type ClassStore, type Syllabus } from "./lms/model";
import { SAME_ITEM_MS, stillShown } from "./lms/when";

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
/** Did the student turn it in? From D2L's "my submissions" answer (it comes in a few shapes). Null = can't tell. (pure) */
export function submittedOf(raw: unknown): { submitted: boolean | null; at: string | null } {
  if (raw == null) return { submitted: null, at: null };
  const list: Sub[] = Array.isArray(raw) ? raw : [raw as Sub];
  const subs = list.flatMap((e) => e?.Submissions ?? []);
  const dates = subs.map((s) => s.SubmissionDate ?? "").filter(Boolean).sort();
  if (subs.length) return { submitted: true, at: dates[dates.length - 1] ?? null };
  if (list.some((e) => e?.Status === 1 || e?.Status === 3)) return { submitted: true, at: list.find((e) => e?.CompletionDate)?.CompletionDate ?? null };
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

/** One class, everything at once. A part that fails goes in `unread`; the rest still comes back. */
export async function readClass(get: Get, c: Course, me: number | null, now = Date.now()): Promise<ClassInfo> {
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
    safe("assignments", get<Folder[]>(`${L}/dropbox/folders/`), [] as Folder[]),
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
        safe("discussion posts", get<P[]>(`${L}/discussions/forums/${f.ForumId}/topics/${t.TopicId}/posts/`), null as P[] | null, true).then((ps) => posts.set(t.TopicId, ps))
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
      .map((f) => safe("turn-in status", get<unknown>(`${L}/dropbox/folders/${f.Id}/submissions/mysubmissions/`), undefined as unknown, true).then((r) => r !== undefined && subs.set(f.Id, submittedOf(r))))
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
  const [classes, calendar] = await Promise.all([Promise.all((one ? [one] : all).map((c) => readClass(get, c, me))), calendarDue(portal).catch(() => null)]);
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
  turnInCache = null;
};

/** What's due, for the deadline radar, the brief and "what's due this week" (one list, so they always agree): the
 *  class store's work (D2L's calendar for every class, with turn-in status), CALENDAR_BACK_DAYS back through 60 days
 *  out. Work already turned in is never listed (not even future work); past-due work by the shared rule (not turned
 *  in: a week; unknown: a day). Throws SignInNeeded like any D2L read. */
export async function dueList(portal: string, now = Date.now()): Promise<Assignment[]> {
  return (await dueRead(portal, now)).items;
}

/** Turn-in status of one class's dropbox folders due around now (14 days back, 30 ahead, at most 10): the same
 *  read-only GETs readClass makes. Null when the folder list couldn't be read (then nothing is known). */
export async function turnInsOf(get: Get, courseId: number, now = Date.now()): Promise<AsgInfo[] | null> {
  type Folder = { Id: number; Name: string; DueDate?: string | null; IsHidden?: boolean };
  const L = `/d2l/api/le/${LE}/${courseId}`;
  const folders = await within(get<Folder[]>(`${L}/dropbox/folders/`), 12000).catch(() => null);
  if (!Array.isArray(folders)) return null;
  const near_ = folders.filter((f) => !f.IsHidden && f.DueDate && near(f.DueDate, now, 14, 30)).slice(0, 10);
  return Promise.all(
    near_.map(async (f) => {
      const r = await within(get<unknown>(`${L}/dropbox/folders/${f.Id}/submissions/mysubmissions/`), 12000).catch(() => undefined);
      return { id: f.Id, name: f.Name, due: f.DueDate ?? null, ...(r === undefined ? { submitted: null, at: null } : submittedOf(r)) };
    })
  );
}

/** Put turn-in status on the store's work, for the classes whose folders were just read (same name, due within
 *  SAME_ITEM_MS). Returns the ids of those classes: their items' status is fresh news. (pure) */
export function applyTurnIns(store: ClassStore, turnIns: Map<string, AsgInfo[]>): Set<string> {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const read = new Set<string>();
  for (const c of store.courses) {
    const list = turnIns.get(c.course.id);
    if (!list) continue;
    read.add(c.course.id);
    for (const w of c.work) {
      if (w.done != null) continue; // the class's own full read already said
      const t = w.due ?? w.closes;
      const a = list.find((x) => norm(x.name) === norm(w.title) && x.due && t != null && Math.abs(Date.parse(x.due) - t) <= SAME_ITEM_MS);
      if (a && a.submitted != null) w.done = a.submitted;
    }
  }
  return read;
}

let turnInCache: { portal: string; at: number; map: Map<string, AsgInfo[]> } | null = null;
/** Turn-in status for every class not read in full in the last 5 minutes (kept a minute, so the brief and the
 *  radar asking back to back read D2L once). */
async function coldTurnIns(portal: string, ids: number[], now: number): Promise<Map<string, AsgInfo[]>> {
  if (turnInCache && turnInCache.portal === portal && Date.now() - turnInCache.at < 60e3 && ids.every((id) => turnInCache!.map.has(String(id)))) return turnInCache.map;
  const get: Get = (p) => d2lGet(portal, p);
  const lists = await Promise.all(ids.map((id) => turnInsOf(get, id, now)));
  const map = new Map<string, AsgInfo[]>();
  ids.forEach((id, i) => lists[i] && map.set(String(id), lists[i]!));
  turnInCache = { portal, at: Date.now(), map };
  return map;
}

export type DueReadOpts = {
  /** Called once ("Checking D2L…") if the read is still going after PROGRESS_MS, so a voice ask is never silent. */
  progress?: (t: string) => void;
  /** Give up after this long with an honest "can't reach D2L right now" (the read goes on and warms the caches). */
  deadlineMs?: number;
};
export const PROGRESS_MS = 700;
export const CANT_REACH = "I can't reach D2L right now.";

/** dueList, plus the date range D2L's calendar lists in full (so the radar can drop what D2L removed). Each item is
 *  `checked` when its class's turn-in status was read just now (a class read in the last 5 minutes, or this read's
 *  own look at the class's dropbox folders); only then is `done` news. Only GETs: nothing is posted or changed. */
export async function dueRead(portal: string, now = Date.now(), opts: DueReadOpts = {}): Promise<{ items: Assignment[]; covers: { from: number; to: number } }> {
  const run = dueReadInner(portal, now);
  if (!opts.progress && !opts.deadlineMs) return run;
  let done = false;
  const tick = opts.progress ? setTimeout(() => !done && opts.progress!("Checking D2L…"), PROGRESS_MS) : null;
  try {
    if (!opts.deadlineMs) return await run;
    run.catch(() => {}); // still going after the deadline: never an unhandled rejection
    return await Promise.race([run, new Promise<never>((_, no) => setTimeout(() => no(new Error(CANT_REACH)), opts.deadlineMs))]);
  } finally {
    done = true;
    if (tick) clearTimeout(tick);
  }
}
async function dueReadInner(portal: string, now: number): Promise<{ items: Assignment[]; covers: { from: number; to: number } }> {
  const calendar = await calendarDue(portal, 60, now, CALENDAR_BACK_DAYS);
  const snap = cachedSnapshot(portal);
  const store = storeOf({ at: now, classes: snap?.classes ?? [], all: false, calendar }, now);
  // classes not read in full just now: read their turn-in status (dropbox folders due around now)
  const cold = store.courses.filter((c) => !c.detail && c.work.length).map((c) => Number(c.course.id));
  const fresh = cold.length ? applyTurnIns(store, await coldTurnIns(portal, cold, now)) : new Set<string>();
  const url = new Map(calendar.map((e) => [`${e.courseId}|${e.title}`, e.url]));
  const items = store.courses
    .flatMap((c) =>
      c.work
        .filter((w) => {
          const t = dueAt(w);
          if (t == null || t >= now + 60 * 86400e3 || w.done === true) return false; // turned in: never "due"
          return t >= now || stillShown(t, w.done, now); // past: the shared rule
        })
        .map((w) => calendarAssignment({ title: w.title, courseId: Number(c.course.id), course: c.course.short, end: new Date(dueAt(w)!).toISOString(), kind: w.kind, url: url.get(`${c.course.id}|${w.title}`) }, w.done, c.detail || fresh.has(c.course.id)))
    )
    .sort((a, b) => (a.due_iso ?? "").localeCompare(b.due_iso ?? ""));
  // the range the radar may drop from when D2L stops listing something: yesterday on (older work is past due and
  // leaves the radar by the shared rule anyway)
  return { items, covers: { from: now - 86400e3, to: now + 60 * 86400e3 } };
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
