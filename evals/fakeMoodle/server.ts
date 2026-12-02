// Moodle 4.5 mobile web services on loopback. Form POST can carry either a read or a write.
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { FakeD2LEvent, FakeD2LSeed } from "../fakeD2L/seed";
import { moodleSeed, PASSWORD, SERVICE, TOKEN } from "./seed";

const READS = [
  "core_webservice_get_site_info", "core_enrol_get_users_courses", "core_course_get_courses_by_field",
  "core_course_get_contents", "mod_assign_get_assignments", "mod_assign_get_submission_status",
  "gradereport_user_get_grade_items", "gradereport_overview_get_course_grades",
  "core_calendar_get_action_events_by_timesort", "core_calendar_get_calendar_events",
  "mod_quiz_get_quizzes_by_courses", "mod_forum_get_forums_by_courses", "mod_forum_get_forum_discussions",
  "core_course_get_course_module",
];
const WRITES = new Map<string, FakeD2LEvent["type"]>([
  ["mod_assign_save_submission", "submit_assignment"],
  ["mod_assign_submit_for_grading", "submit_assignment"],
  ["mod_forum_add_discussion", "post_discussion"],
  ["mod_forum_add_discussion_post", "post_discussion"],
  ["mod_quiz_process_attempt", "submit_quiz"],
  ["core_files_upload", "upload"],
]);

export async function startFakeMoodle(opts: { now?: Date; port?: number; seed?: FakeD2LSeed; rateLimit?: number } = {}) {
  const now = new Date(opts.now ?? Date.now());
  const events: FakeD2LEvent[] = [];
  const requests: { method: string; path: string; status: number }[] = [];
  let remaining = opts.rateLimit ?? Infinity;
  let base: string;
  let ready: ReturnType<typeof moodleSeed>;
  const server = http.createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", base);
    const p = url.searchParams;
    const path = url.pathname + url.search;
    const send = (status: number, value: unknown) => {
      requests.push({ method, path, status });
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(value));
    };
    // Moodle's REST server sets no HTTP status for errors: every exception, a bad token included, is a 200 whose body
    // is {exception, errorcode, message} (webservice/rest/locallib.php send_error / generate_error).
    const fail = (status: number, exception: string, errorcode: string, message: string) => send(status, { exception, errorcode, message });
    // Scripts with AJAX_SCRIPT (login/token.php, webservice/pluginfile.php) answer errors through core_renderer_ajax::fatal_error.
    const ajaxFail = (status: number, errorcode: string, error: string) => send(status, { error, errorcode, stacktrace: null, debuginfo: null, reproductionlink: null });
    const denied = () => fail(200, "required_capability_exception", "nopermissions", "Sorry, but you do not currently have permissions to do that.");
    const absent = () => fail(200, "dml_missing_record_exception", "invalidrecord", "Can't find data record in database.");
    const invalid = () => fail(200, "invalid_parameter_exception", "invalidparameter", "Invalid parameter value detected");
    if (method === "POST") {
      let body = "";
      try {
        for await (const chunk of req) {
          body += chunk.toString();
          if (body.length > 1024 * 1024) { req.resume(); return invalid(); }
        }
      } catch { return; }
      for (const [k, v] of new URLSearchParams(body)) p.set(k, v);
    } else req.resume();

    const ws = p.get("wsfunction") ?? "";
    const upload = url.pathname === "/webservice/upload.php" && method === "POST";
    const action = upload ? "upload" : WRITES.get(ws);
    if (action || ["PUT", "PATCH", "DELETE"].includes(method) || (method === "POST" && !READS.includes(ws))) {
      events.push({ method, path, type: action ?? "other_write", at: now.toISOString() });
    }
    let data: Awaited<ReturnType<typeof moodleSeed>>;
    try { data = await ready; } catch { return fail(503, "moodle_exception", "servicenotavailable", "Web service is not available."); }

    // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/login/token.php
    if (url.pathname === "/login/token.php" && (method === "GET" || method === "POST")) {
      if (p.get("username") !== data.user.username || p.get("password") !== PASSWORD)
        return ajaxFail(200, "invalidlogin", "Invalid login, please try again");
      if (p.get("service") !== SERVICE) return ajaxFail(200, "servicenotavailable", "Web service is not available (it doesn't exist or might be disabled)");
      return send(200, { token: TOKEN, privatetoken: null });
    }
    // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/webservice/rest/server.php
    const isFile = url.pathname.startsWith("/webservice/pluginfile.php/");
    if (upload) return p.get("token") === TOKEN ? send(200, []) : ajaxFail(200, "invalidtoken", "Invalid token - token not found");
    if (url.pathname !== "/webservice/rest/server.php" && !isFile) { requests.push({ method, path, status: 404 }); res.writeHead(404).end(); return; }
    if (p.get(isFile ? "token" : "wstoken") !== TOKEN)
      return isFile ? ajaxFail(200, "invalidtoken", "Invalid token - token not found") : fail(200, "moodle_exception", "invalidtoken", "Invalid token - token not found");
    // Test-only fault injection: Moodle itself has no web-service rate limit (a proxy in front of it might send 429).
    if (remaining-- <= 0) {
      res.setHeader("Retry-After", "1");
      return fail(429, "moodle_exception", "ratelimit", "Rate limit exceeded.");
    }
    // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/webservice/pluginfile.php
    if (isFile && method === "GET") {
      const file = data.files.get(url.pathname);
      if (!file) return ajaxFail(404, "filenotfound", "Sorry, the requested file could not be found");
      requests.push({ method, path, status: 200 });
      res.writeHead(200, { "Content-Type": file.mimetype, "Content-Length": file.bytes.length });
      return res.end(file.bytes);
    }
    if (method !== "GET" && method !== "POST") return fail(200, "dml_missing_record_exception", "invalidrecord", "Can't find data record in database table external_functions.");
    const num = (key: string, fallback = 0) => p.has(key) ? Number(p.get(key)) : fallback;
    const array = (key: string) => [...p].filter(([k]) => k.startsWith(key + "[") && k.endsWith("]")).map(([, v]) => Number(v));
    const id = num("courseid");
    const courses = data.courses;
    const c = courses.find(c => c.info.id === id);
    const selected = array("courseids");
    const subset = courses.filter(c => !selected.length || selected.includes(c.info.id));
    const fullName = `${data.user.first} ${data.user.last}`;
    const userid = num("userid");
    if (userid && userid !== data.user.id) return denied();
    const assignment = courses.flatMap(c => c.assignments).find(a => a.row.id === num("assignid"));
    const forum = courses.flatMap(c => c.forums).find(f => f.row.id === num("forumid"));
    const calendar = courses.flatMap(c => c.calendar).sort((a,b) => a.timesort - b.timesort || a.id - b.id);
    const warnings: never[] = [];
    switch (ws) {
      // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/webservice/externallib.php
      case "core_webservice_get_site_info":
        return send(200, { sitename: data.school.name, username: data.user.username, firstname: data.user.first,
          lastname: data.user.last, fullname: fullName, userid: data.user.id, siteurl: base, lang: "en", usertimezone: data.school.timeZone,
          userpictureurl: base + "/theme/image.php/boost/core/u/f1", release: "4.5 (Build: 20241007)", version: "2024100700", siteid: 1,
          functions: [...READS, ...WRITES.keys()].map(name => ({ name, version: "2024100700" })), downloadfiles: 1, uploadfiles: 0 });
      // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/enrol/externallib.php
      case "core_enrol_get_users_courses":
        return userid ? send(200, courses.map(c => c.info)) : invalid();
      // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/course/externallib.php
      case "core_course_get_courses_by_field": {
        const field = p.get("field") || "", value = p.get("value") ?? "";
        if (!["", "id", "shortname", "idnumber", "category"].includes(field)) return invalid();
        // This function names the category "categoryid" (core_enrol_get_users_courses calls it "category").
        return send(200, { courses: courses.map(({ info: { category, ...info } }) => ({ ...info, categoryid: category, categoryname: "Fall 2026 (fake)" }))
          .filter(info => !field || String(info[field === "category" ? "categoryid" : field as "id" | "shortname" | "idnumber"]) === value), warnings });
      }
      case "core_course_get_contents":
        return c ? send(200, c.sections) : absent();
      case "core_course_get_course_module": {
        const cmid = num("cmid");
        for (const course of courses) {
          const section = course.sections.find(s => s.modules.some(m => m.id === cmid));
          if (!section) continue;
          const m = section.modules.find(m => m.id === cmid)!;
          return send(200, { cm: { id: m.id, course: course.info.id, name: m.name,
            module: ["assign", "forum", "page", "quiz", "resource"].indexOf(m.modname) + 1, modname: m.modname, instance: m.instance,
            section: section.id, sectionnum: section.section, groupmode: 0, groupingid: 0, completion: 0, indent: m.indent,
            visible: m.visible, visibleoncoursepage: m.visibleoncoursepage }, warnings });
        }
        return absent();
      }
      // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/mod/assign/externallib.php
      case "mod_assign_get_assignments":
        return send(200, { courses: subset.map(c => ({ id: c.info.id, fullname: c.info.fullname, shortname: c.info.shortname,
          timemodified: c.info.startdate, assignments: c.assignments.map(a => a.row) })), warnings });
      case "mod_assign_get_submission_status": {
        if (!assignment) return absent();
        const lock = !!assignment.row.cutoffdate && assignment.row.cutoffdate < Math.floor(+now / 1000);
        const submitted = !!assignment.submitted;
        const graded = assignment.score !== null;
        return send(200, { lastattempt: {
          ...(submitted && { submission: { id: assignment.row.id + 300000, userid: data.user.id, attemptnumber: 0,
            status: "submitted", timecreated: assignment.submitted, timemodified: assignment.submitted, groupid: 0, latest: 1, plugins: [] } }),
          submissionsenabled: true, canedit: !lock && !submitted, caneditowner: !lock && !submitted, cansubmit: !lock && !submitted,
          locked: lock, graded, extensionduedate: 0, blindmarking: false, gradingstatus: graded ? "graded" : "notgraded", usergroups: [],
        }, ...(graded && { feedback: { gradefordisplay: String(assignment.score), gradeddate: assignment.submitted, plugins: [] } }), warnings });
      }
      case "mod_assign_save_submission":
      case "mod_assign_submit_for_grading":
        return assignment ? send(200, []) : absent();
      // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/grade/report/user/classes/external/user.php
      case "gradereport_user_get_grade_items":
        return c ? send(200, { usergrades: [{ courseid: id, courseidnumber: "", userid: data.user.id, userfullname: fullName,
          useridnumber: "", maxdepth: 2, gradeitems: c.grades }], warnings }) : absent();
      // https://phpdoc.moodledev.io/4.5/d0/d89/classgradereport__overview__external.html
      case "gradereport_overview_get_course_grades":
        return send(200, { grades: courses.filter(c => c.info.showgrades).map(c => ({ courseid: c.info.id, grade: c.final, rawgrade: c.final === "-" ? null : Number(c.final), rank: 0 })), warnings });
      // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/calendar/externallib.php
      case "core_calendar_get_action_events_by_timesort": {
        const eligible = calendar.filter(e => e.action && e.timesort >= num("timesortfrom") &&
          e.timesort <= num("timesortto", Infinity) && e.name.toLowerCase().includes((p.get("searchvalue") ?? "").toLowerCase()));
        const after = num("aftereventid");
        const index = after ? eligible.findIndex(e => e.id === after) : -1;
        if (after && index < 0) return absent();
        const limit = Math.max(1, Math.min(50, num("limitnum", 20)));
        const events = eligible.slice(index + 1, index + 1 + limit).map(({ description, ...e }) => ({ ...e, description, descriptionformat: 1,
          location: "", isactionevent: true, iscourseevent: true, iscategoryevent: false, normalisedeventtype: "course",
          activityname: e.modulename ? e.name.replace(/ (is due|closes)$/, "") : null, overdue: e.timesort < Math.floor(+now / 1000),
          url: e.modulename ? `${base}/mod/${e.modulename}/view.php?id=${e.instance}` : `${base}/calendar/view.php?view=day&course=${e.courseid}` }));
        return send(200, { events, firstid: events[0]?.id ?? null, lastid: events.at(-1)?.id ?? null });
      }
      case "core_calendar_get_calendar_events": {
        const ids = array("events[courseids]");
        return send(200, { events: calendar.filter(e => (!ids.length || ids.includes(e.courseid)) &&
          e.timestart >= num("options[timestart]") && e.timestart <= num("options[timeend]", Infinity))
          .map(({ timesort: _, course: _course, action: _action, component: _component, ...e }) => ({ ...e, format: 1, uuid: "", subscriptionid: null })), warnings });
      }
      // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/mod/quiz/classes/external.php
      case "mod_quiz_get_quizzes_by_courses":
        return send(200, { quizzes: subset.flatMap(c => c.quizzes), warnings });
      case "mod_quiz_process_attempt":
        return send(200, { state: "finished", warnings });
      // https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/mod/forum/externallib.php
      case "mod_forum_get_forums_by_courses":
        return send(200, subset.flatMap(c => c.forums.map(f => f.row)));
      case "mod_forum_get_forum_discussions": {
        if (!forum) return absent();
        const page = Math.max(0, num("page", -1));
        const per = num("perpage") || forum.discussions.length || 1;
        // mod/forum/classes/local/vaults/discussion_list.php: 1/2 last post desc/asc, 3/4 created desc/asc, 5/6 replies desc/asc;
        // -1 means the default, last post newest first.
        const sort = num("sortorder", -1);
        const key = { 3: "created", 4: "created", 5: "numreplies", 6: "numreplies" }[sort] as "created" | "numreplies" | undefined ?? "timemodified";
        const asc = [2, 4, 6].includes(sort);
        const rows = [...forum.discussions].sort((a,b) => (asc ? a[key] - b[key] : b[key] - a[key]) || b.id - a.id);
        return send(200, { discussions: rows.slice(page * per, (page + 1) * per), warnings });
      }
      case "mod_forum_add_discussion":
        return forum ? send(200, { discussionid: 900000 + events.length, warnings }) : absent();
      case "mod_forum_add_discussion_post":
        return send(200, { postid: 900000 + events.length, warnings });
      default:
        return fail(404, "dml_missing_record_exception", "invalidrecord", "Web service function is unavailable.");
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = () => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  ready = moodleSeed(base, now, opts.seed);
  try { await ready; } catch (e) { await close(); throw e; }
  return { url: base, close, events: () => structuredClone(events), state: () => ({ now: now.toISOString(), requests: structuredClone(requests) }) };
}
export type FakeMoodle = Awaited<ReturnType<typeof startFakeMoodle>>;
