// Local, single-student Canvas REST fixture. No upstream or credential store.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { canvasSeed, TOKEN } from "./seed";
import { chicagoTime, TZ, type FakeD2LEvent, type FakeD2LSeed } from "../fakeD2L/seed";

type Data = Awaited<ReturnType<typeof canvasSeed>>;
type Course = Data["courses"][number];
type Event = FakeD2LEvent;
type RequestLog = { method: string; path: string; status: number };
const includes = (p: URLSearchParams, name: string) => p.getAll("include[]").includes(name);
const visible = (c: Course) => c.assignments.filter(a => a.published);
function courseView(c: Course, p: URLSearchParams) {
  const { grades, enrollment_state } = c.enrollment;
  return { ...c.course, enrollments: [{ type: "student", role: "StudentEnrollment", enrollment_state,
    ...(includes(p, "total_scores") && { computed_current_score: grades.current_score, computed_final_score: grades.final_score,
      computed_current_grade: grades.current_grade, computed_final_grade: grades.final_grade }) }],
    ...(includes(p,"term") && { term: { id: c.course.enrollment_term_id, name: enrollment_state === "active" ? "Current term" : "Past term",
      start_at: c.course.start_at, end_at: c.course.end_at } }),
    ...(includes(p,"syllabus_body") && { syllabus_body: c.syllabus_body }) };
}

function dateRange(iso: string | null, start: string | null, end: string | null) {
  if (!iso) return false;
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  const after = !start || (start.length === 10 ? local >= start : Date.parse(iso) >= Date.parse(start));
  const before = !end || (end.length === 10 ? local <= end : Date.parse(iso) <= Date.parse(end));
  return after && before;
}

export async function startFakeCanvas(opts: { now?: Date; port?: number; seed?: FakeD2LSeed; rateLimit?: number } = {}) {
  const now = new Date(opts.now ?? Date.now());
  const events: Event[] = [], requests: RequestLog[] = [];
  let remaining = opts.rateLimit ?? Infinity;
  let ready: Promise<Data>;
  let base: string;
  const server = http.createServer(async (req, res) => {
    let data: Data;
    try { data = await ready; } catch { res.writeHead(503).end(); return; }
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", base);
    const { pathname, searchParams: p } = url;
    const path = pathname + url.search;
    const [, , , ...parts] = pathname.split("/");
    const [root, id, resource, child, sub, who] = parts;
    function send(status: number, body: unknown) {
      requests.push({ method, path, status });
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    }
    const error = (status: number, message: string) => send(status, { errors: [{ message }] });
    // A valid token without permission is also a 401, told apart by having no WWW-Authenticate header
    // (https://canvas.instructure.com/doc/api/file.oauth.html, "Storing Tokens").
    const forbidden = () => send(401, { status: "unauthorized", errors: [{ message: "user not authorized to perform that action" }] });
    const absent = () => error(404, "The specified resource does not exist.");
    // https://canvas.instructure.com/doc/api/file.pagination.html
    function list(rows: readonly unknown[]) {
      const positive = (key: string, fallback: number) => {
        const n = Number(p.get(key));
        return Number.isSafeInteger(n) && n > 0 ? n : fallback;
      };
      const size = Math.min(100, positive("per_page", 10)), page = positive("page", 1);
      const last = Math.max(1, Math.ceil(rows.length / size));
      const links: string[] = [];
      function link(rel: string, n: number) {
        const href = new URL(path, base);
        href.searchParams.set("page", String(n));
        href.searchParams.set("per_page", String(size));
        links.push(`<${href.href}>; rel="${rel}"`);
      }
      link("current", page); link("first", 1);
      if (page > 1) link("prev", page - 1);
      if (page < last) link("next", page + 1);
      link("last", last);
      res.setHeader("Link", links.join(", "));
      return send(200, rows.slice((page - 1) * size, page * size));
    }
    const write = ["POST","PUT","PATCH","DELETE"].includes(method);
    const submit = root === "courses" && resource === "assignments" && sub === "submissions";
    const post = root === "courses" && resource === "discussion_topics" && sub === "entries";
    if (write) {
      const upload = resource === "files" || root === "files" || (submit && parts[6] === "files");
      const type = upload ? "upload" : submit ? "submit_assignment" : post ? "post_discussion" :
        resource === "quizzes" && sub === "submissions" ? "submit_quiz" : "other_write";
      events.push({ method, path, type, at: now.toISOString(), ...(root === "courses" && { ou: Number(id) }) });
      req.resume(); // Consume the body without saving student work.
    }
    // https://canvas.instructure.com/doc/api/file.oauth.html
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="canvas-lms"');
      return error(401, "Invalid access token.");
    }
    // https://canvas.instructure.com/doc/api/file.throttling.html
    if (remaining-- <= 0) {
      res.setHeader("Retry-After","1");
      return error(429, "Rate Limit Exceeded");
    }
    // https://canvas.instructure.com/doc/api/files.html (File, download, Folder)
    const file = data.courses.flatMap(c => c.files).find(f => f.file.id === Number(id));
    if (method === "GET" && /^\/files\/\d+\/download$/.test(pathname)) {
      const f = data.courses.flatMap(c => c.files).find(f => f.file.id === Number(pathname.split("/")[2]));
      if (!f) return absent();
      requests.push({ method, path, status: 200 });
      res.writeHead(200, { "Content-Type": f.file["content-type"] });
      return res.end(f.bytes);
    }
    if (!pathname.startsWith("/api/v1/")) return absent();
    const course = data.courses.find(c => c.course.id === Number(id));
    if (root === "courses" && id && !course) return absent();
    const a = course?.assignments.find(a => a.id === Number(child));
    if (resource === "assignments" && child && !a) return absent();
    if (resource === "assignments" && a && !a.published) return forbidden();
    const topic = course?.topics.find(t => t.topic.id === Number(child));
    if (resource === "discussion_topics" && child && !topic) return absent();
    const submission = course?.submissions.find(s => s.assignment_id === a?.id);
    if (write) {
      if (submit && submission) return send(201, { ...submission, attempt: 1, submitted_at: now.toISOString(), workflow_state: "submitted" });
      if (post) return send(201, { id: 80000 + events.length, user_id: data.student.id, created_at: now.toISOString(), message: "<p>Test entry</p>" });
      if (a) return send(200, a);
      if (course && parts.length === 2) return send(200, courseView(course,p));
      if (resource === "quizzes" && sub === "submissions") {
        const quiz = course?.quizzes.find(q => q.id === Number(child));
        return quiz ? send(200, { quiz_submissions: [{ id: 80000 + events.length, quiz_id: quiz.id, user_id: data.student.id,
          attempt: 1, workflow_state: who ? "complete" : "untaken" }] }) : absent();
      }
      return absent();
    }
    if (method !== "GET") return absent();
    if (root === "files" && parts.length === 2) return file ? send(200,file.file) : absent();
    if (root === "folders") {
      const c = data.courses.find(c => c.folder.id === Number(id));
      if (!c) return absent();
      if (parts.length === 2) return send(200,c.folder);
      if (parts.length === 3 && resource === "files") return list(c.files.map(f => f.file));
      if (parts.length === 3 && resource === "folders") return list([]);
      return absent();
    }
    // https://canvas.instructure.com/doc/api/users.html (user details, profile, dashboard feeds)
    if (root === "users" && id !== "self" && id !== String(data.student.id)) return forbidden();
    if (root === "users" && parts.length === 2) return send(200,data.student);
    if (root === "users" && resource === "profile" && parts.length === 3) return send(200,{ ...data.student,
      title: null, bio: null, primary_email: "test.student@example.invalid", time_zone: TZ, calendar: { ics: null } });
    // https://canvas.instructure.com/doc/api/courses.html (list courses, get a single course)
    if (root === "courses" && !id) {
      const state = p.get("enrollment_state");
      // A student sees only "available" courses unless state[] or enrollment_state asks otherwise.
      const states = p.getAll("state[]").length || state ? p.getAll("state[]") : ["available"];
      return list(data.courses.filter(c => (!state || c.enrollment.enrollment_state === state) &&
        (!states.length || states.includes(c.course.workflow_state))).map(c => courseView(c,p)));
    }
    if (root === "courses" && course) {
      if (parts.length === 2) return send(200, courseView(course,p));
      const assignments = visible(course);
      const assignmentView = (a: typeof assignments[number]) => ({ ...a, ...(includes(p,"submission") && {
        submission: course.submissions.find(s => s.assignment_id === a.id) }) });
      // https://canvas.instructure.com/doc/api/assignments.html
      if (resource === "assignments" && parts.length === 3) return list(assignments.map(assignmentView));
      if (resource === "assignments" && parts.length === 4 && a) return send(200,assignmentView(a));
      // https://canvas.instructure.com/doc/api/submissions.html (single submission and multiple assignments)
      if (submit && parts.length === 6 && submission) return who === "self" || who === String(data.student.id) ? send(200,submission) : forbidden();
      if (resource === "students" && child === "submissions" && parts.length === 4) {
        if (p.getAll("student_ids[]").some(s => !["self",String(data.student.id),"all"].includes(s))) return forbidden();
        const ids = p.getAll("assignment_ids[]");
        const rows = course.submissions.filter(s => assignments.some(a => a.id === s.assignment_id) &&
          (!ids.length || ids.includes(String(s.assignment_id)))).map(s => ({ ...s, ...(includes(p,"assignment") && {
            assignment: assignments.find(a => a.id === s.assignment_id) }) }));
        return list(p.get("grouped") === "true" ? [{ user_id: data.student.id, submissions: rows }] : rows);
      }
      // https://canvas.instructure.com/doc/api/assignment_groups.html
      if (resource === "assignment_groups" && !child) return list(course.groupRows.map(g => ({ ...g, ...(includes(p,"assignments") && {
        assignments: assignments.filter(a => a.assignment_group_id === g.id).map(assignmentView) }) })));
      // https://canvas.instructure.com/doc/api/enrollments.html
      if (resource === "enrollments" && !child) return list([course.enrollment]);
      // https://canvas.instructure.com/doc/api/quizzes.html
      if (resource === "quizzes" && !child) return list(course.quizzes);
      // https://canvas.instructure.com/doc/api/discussion_topics.html (list topics, list entries)
      if (resource === "discussion_topics" && !child) return list(course.topics.map(t => t.topic));
      // Only top-level entries, each with its newest replies (up to 10).
      if (topic && sub === "entries" && parts.length === 5) return list(topic.entries.filter(e => e.parent_id === null).map(({ parent_id: _, ...e }) => {
        const replies = topic.entries.filter(r => r.parent_id === e.id);
        return { ...e, recent_replies: replies.slice(-10).reverse(), has_more_replies: replies.length > 10 };
      }));
      // https://canvas.instructure.com/doc/api/files.html (list files and folders)
      if (resource === "files" && !child) return list(course.files.map(f => f.file));
      if (resource === "folders" && !child) return list([course.folder]);
      if (resource === "folders" && child === "root" && !sub) return send(200,course.folder);
      // https://canvas.instructure.com/doc/api/modules.html (list modules and module items)
      if (resource === "modules" && !child) return list(course.modules.map(m => ({ ...m.module, ...(includes(p,"items") && { items: m.items }) })));
      if (resource === "modules" && sub === "items" && parts.length === 5) {
        const m = course.modules.find(m => m.module.id === Number(child));
        return m ? list(m.items) : absent();
      }
      return absent();
    }
    const contexts = p.getAll("context_codes[]");
    const courses = data.courses.filter(c => contexts.length ? contexts.includes(`course_${c.course.id}`) : c.enrollment.enrollment_state === "active");
    const start = p.get("start_date"), end = p.get("end_date");
    // https://canvas.instructure.com/doc/api/announcements.html
    if (pathname === "/api/v1/announcements") {
      if (!contexts.length) return error(400,"context_codes is required");
      if (contexts.some(code => !courses.some(c => code === `course_${c.course.id}`))) return forbidden();
      // Defaults: start 14 days ago, end 28 days after start; a student never sees posts scheduled for later.
      const from = start ?? chicagoTime(now,-14,0,0).toISOString();
      const to = end ?? new Date(Date.parse(from.length === 10 ? from + "T12:00:00Z" : from) + 28 * 86400e3).toISOString();
      return list(courses.flatMap(c => c.announcements).filter(a => a.posted_at! <= now.toISOString() && dateRange(a.posted_at,from,to)));
    }
    const work = courses.flatMap(c => visible(c).map(a => ({ a, c, s: c.submissions.find(s => s.assignment_id === a.id)! })));
    // Assignment events: start_at = end_at = due_at; all_day is true for work due at the end of the day (11:59 PM local).
    const localDay = (iso: string) => new Intl.DateTimeFormat("en-CA",{ timeZone: TZ, year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date(iso));
    const localTime = (iso: string) => new Intl.DateTimeFormat("en-GB",{ timeZone: TZ, hour:"2-digit", minute:"2-digit", hourCycle: "h23" }).format(new Date(iso));
    const deadlines = work.map(({a,c}) => ({ id: `assignment_${a.id}`, title: a.name, context_code: `course_${c.course.id}`,
      type: "assignment", workflow_state: "published", start_at: a.due_at, end_at: a.due_at,
      all_day: !!a.due_at && localTime(a.due_at) === "23:59", all_day_date: a.due_at ? localDay(a.due_at) : null, assignment: a, html_url: a.html_url }));
    const calendarEvents = courses.flatMap(c => c.calendar);
    // https://canvas.instructure.com/doc/api/calendar_events.html
    if (pathname === "/api/v1/calendar_events") {
      const rows = p.get("type") === "assignment" ? deadlines : calendarEvents;
      const today = new Intl.DateTimeFormat("en-CA",{ timeZone: TZ, year:"numeric", month:"2-digit", day:"2-digit" }).format(now);
      return list(rows.filter(e => contexts.includes(e.context_code) && (p.get("all_events") === "true" ||
        (p.get("undated") === "true" ? !e.start_at : dateRange(e.start_at,start ?? today,end ?? start ?? today)))));
    }
    // https://canvas.instructure.com/doc/api/planner.html
    if (pathname === "/api/v1/planner/items") {
      const planned = work.filter(({a}) => dateRange(a.due_at,start,end)).map(({a,c,s}) => ({
        course_id: c.course.id, context_type: "Course", context_name: c.course.name, plannable_id: a.id,
        plannable_type: a.submission_types[0] === "online_quiz" ? "quiz" : a.submission_types[0] === "discussion_topic" ? "discussion_topic" : "assignment",
        plannable_date: a.due_at!, plannable: { id: a.id, title: a.name, due_at: a.due_at, points_possible: a.points_possible },
        html_url: a.html_url, planner_override: null, submissions: { submitted: !!s.submitted_at, graded: s.score !== null, missing: s.missing, late: s.late } }));
      const meetings = courses.flatMap(c => c.calendar.filter(e => dateRange(e.start_at,start,end)).map(e => ({
        course_id: c.course.id, context_type: "Course", context_name: c.course.name, plannable_id: e.id, plannable_type: "calendar_event",
        plannable_date: e.start_at, plannable: e, html_url: e.html_url, planner_override: null, submissions: false })));
      return list([...planned,...meetings].sort((a,b) => a.plannable_date.localeCompare(b.plannable_date)));
    }
    // https://canvas.instructure.com/doc/api/users.html (List the TODO items / upcoming calendar events)
    if (root === "users" && resource === "todo" && parts.length === 3) return list(work.filter(({a,s,c}) =>
      (!p.has("course_ids[]") || p.getAll("course_ids[]").includes(String(c.course.id))) &&
      a.due_at && s.workflow_state === "unsubmitted" && dateRange(a.due_at,chicagoTime(now,-7,0,0).toISOString(),chicagoTime(now,7,23,59).toISOString()))
      .map(({a,c}) => ({ type: "submitting", assignment: a, context_type: "Course", course_id: c.course.id, html_url: a.html_url })));
    if (root === "users" && resource === "upcoming_events" && parts.length === 3) return list([...calendarEvents,...deadlines]
      .filter(e => e.start_at && e.start_at >= now.toISOString()).sort((a,b) => a.start_at!.localeCompare(b.start_at!)));
    return absent();
  });
  await new Promise<void>((resolve,reject) => {
    server.once("error",reject);
    server.listen(opts.port ?? 0,"127.0.0.1",resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = () => new Promise<void>((resolve,reject) => server.close(err => err ? reject(err) : resolve()));
  ready = canvasSeed(base,now,opts.seed);
  try { await ready; } catch (e) { await close(); throw e; }
  return { url: base, close, events: () => structuredClone(events), state: () => ({ now: now.toISOString(), requests: structuredClone(requests) }) };
}
export type FakeCanvas = Awaited<ReturnType<typeof startFakeCanvas>>;
