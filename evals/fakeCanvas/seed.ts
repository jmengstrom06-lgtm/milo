// The same fictional student, course material and clock as the Brightspace fixture.
import { chicagoTime, defaultSeed, resolveWhen, type FakeD2LSeed, type SeedCourse, type SeedFile, type SeedModule, type When } from "../fakeD2L/seed";
import { docxOf } from "../fakeD2L/server";
import { PDFDocument, StandardFonts } from "pdf-lib";

export { defaultSeed };
export const TOKEN = "fake-canvas-student";
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const html = (s: string) => s.startsWith("<p>") ? s : s.split("\n").map(p => `<p>${escape(p)}</p>`).join("");
const mime = { html: "text/html", txt: "text/plain", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pdf: "application/pdf" };

async function fileBytes(f: SeedFile) {
  if (f.format === "docx") return docxOf(f.text);
  if (f.format !== "pdf") return Buffer.from(f.format === "html" ? html(f.text) : f.text);
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  let page = pdf.addPage();
  let y = 780;
  for (const paragraph of f.text.split("\n")) {
    for (const line of paragraph.match(/.{1,78}(?:\s|$)|\S+/g) ?? [""]) {
      if (y < 45) { page = pdf.addPage(); y = 780; }
      page.drawText(line.trimEnd(), { x: 40, y, size: 10, font });
      y -= 15;
    }
  }
  return Buffer.from(await pdf.save());
}

type Item = { id: number; name: string; due: When | null; points: number; instructions: string;
  type: string; group: number; score?: number | null; submitted?: When; hidden?: boolean; lock?: When | null; excused?: boolean };

// Canvas counts ungraded work as zero in final_score, and omits it from current_score.
// The only dropped-score fixture is a points group with equally sized graded practices.
function scoreFor(items: Item[], groups: { id: number; group_weight: number; rules: { drop_lowest?: number } }[],
    weighted: boolean, countUngraded: boolean): number | null {
  if (!items.some(a => !a.hidden && !a.excused && a.score != null)) return null;
  let earned = 0, possible = 0;
  for (const group of groups) {
    const counted = items.filter(a => a.group === group.id && !a.hidden && !a.excused && (countUngraded || a.score != null));
    const points = counted.reduce((n,a) => n + (a.score ?? 0), 0);
    const max = counted.reduce((n,a) => n + a.points, 0);
    // Canvas drops the item whose removal gives the best remaining group percentage.
    const dropped = group.rules.drop_lowest ? counted.filter(a => a.points > 0 && a.points < max)
      .sort((a,b) => (points-(b.score ?? 0))/(max-b.points) - (points-(a.score ?? 0))/(max-a.points))[0] : undefined;
    const denominator = max - (dropped?.points ?? 0);
    if (!denominator) continue;
    const numerator = points - (dropped?.score ?? 0);
    earned += weighted ? group.group_weight * numerator / denominator : numerator;
    possible += weighted ? group.group_weight : denominator;
  }
  return possible ? Math.round(10000 * earned / possible) / 100 : null;
}

function moduleTree(modules: SeedModule[]): SeedModule[] {
  return modules.flatMap(m => [m, ...moduleTree(m.modules ?? [])]);
}

export async function canvasSeed(base: string, now: Date, seed: FakeD2LSeed = defaultSeed) {
  const { user } = seed;
  const student = { id: user.id, name: `${user.first} ${user.last}`, short_name: user.first,
    sortable_name: `${user.last}, ${user.first}`, login_id: user.username };
  const date = (w?: When | null) => {
    if (!w) return null;
    const t = resolveWhen(w, now).getTime();
    // At the very last second of the day the shared clock can round into tomorrow.
    return new Date(w === "today" ? Math.min(t, chicagoTime(now, 1, 0, 0).getTime() - 1) : t).toISOString();
  };
  async function translate(c: SeedCourse) {
    const id = c.ou, url = `${base}/courses/${id}`, api = `${base}/api/v1/courses/${id}`;
    const context_code = `course_${id}`;
    const grades = c.grades;
    const groups = grades?.categories.length ? grades.categories :
      grades?.items.some(g => g.weight) ? grades.items.map(g => ({ ...g, weight: g.weight })) : [];
    const defaultGroup = id * 10;
    const pointsEdges = c.kind === "past";
    const groupRows = [...groups, { id: defaultGroup, name: "Assignments", weight: 0 }].map((g, i) => ({
      id: g.id, name: g.name, position: i + 1, group_weight: g.weight, rules: pointsEdges ? { drop_lowest: 1 } : {},
    }));
    const items: Item[] = [];
    // D2L stores the gradebook separately. Link upcoming work to its syllabus category
    // where there is no matching gradebook row yet.
    const groupByItem: Record<number, number> = {
      5103: 4101, 5104: 4101, 5105: 4103, 7102: 4102,
      5301: 4311, 5303: 4311, 7301: 4312, 7302: 4312,
      5401: 4403, 5402: 4403, 7401: 4402, 7402: 4402,
      5501: 4513, 5502: 4511, 5503: 4512,
    };
    function add(item: Omit<Item, "group">) {
      const grade = grades?.items.find(g => g.name === item.name);
      items.push({ ...item, group: grade ? grade.categoryId || grade.id : groupByItem[item.id] ?? defaultGroup,
        points: grade?.max ?? item.points, score: grade?.score ?? item.score });
    }
    for (const a of c.assignments) add({ ...a, type: "online_upload" });
    const quizzes = c.quizzes.filter(q => q.active !== false).map(q => {
      add({ id: q.id, name: q.name, due: q.due, lock: q.end, points: q.questions.length, instructions: q.description, type: "online_quiz" });
      return { id: q.id, title: q.name, assignment_id: q.id, description: html(q.description), html_url: `${url}/quizzes/${q.id}`,
        quiz_type: "assignment", time_limit: q.minutes, allowed_attempts: q.attempts ?? -1, due_at: date(q.due), lock_at: date(q.end),
        points_possible: items.at(-1)!.points, question_count: q.questions.length, published: true };
    });
    const topics = c.forums.filter(f => !f.hidden).flatMap(f => f.topics).map(t => {
      add({ id: t.id, name: t.name, due: t.due, lock: t.end, points: 0, instructions: t.prompt, type: "discussion_topic",
        submitted: t.posts.find(p => p.userId === student.id)?.at });
      const entries = t.posts.map(p => ({ id: p.id, user_id: p.userId, user_name: p.who, parent_id: p.parentId ?? null,
        created_at: date(p.at), updated_at: date(p.at), message: html(p.text), read_state: "read" }));
      return { entries, topic: { id: t.id, title: t.name, message: html(t.prompt), assignment_id: t.id, posted_at: date(c.start),
        html_url: `${url}/discussion_topics/${t.id}`, discussion_type: "threaded", published: true, locked: !!t.locked,
        lock_at: date(t.end), require_initial_post: false, user_can_see_posts: true, discussion_subentry_count: entries.length } };
    });
    for (const g of grades?.items ?? []) {
      if (!items.some(i => i.name === g.name)) add({ id: g.id, name: g.name, due: null, points: g.max, instructions: g.feedback ?? "", type: "none" });
    }
    // Isolate Canvas-only gradebook examples in the concluded points-based course.
    if (pointsEdges) {
      for (const [i, name] of ["Excused reflection", "Dropped practice", "Late practice", "Extra credit", "Écosystèmes 🌎 — " + "Field observations ".repeat(16)].entries()) {
        const due = i === 4 ? null : { day: -200 };
        add({ id: 60000 + i, name, due, points: i === 3 ? 0 : 10, instructions: name, type: "online_text_entry",
          excused: i === 0, score: [null, 1, 9, 2, null][i], lock: i === 4 ? { day: -151 } : null,
          submitted: i > 0 && i < 4 ? { day: -199 } : undefined });
      }
    }
    const assignments = items.map(a => ({ id: a.id, course_id: id, name: a.name, description: html(a.instructions),
      assignment_group_id: a.group, points_possible: a.points, grading_type: "points", submission_types: [a.type],
      due_at: date(a.due), lock_at: date(a.lock), unlock_at: null, published: !a.hidden, html_url: `${url}/assignments/${a.id}` }));
    const submissions = items.map(a => {
      const due = date(a.due), submitted = date(a.submitted), score = a.score ?? null;
      const late = !!(due && submitted && submitted > due);
      const missing = !!(due && due < now.toISOString() && !submitted && score === null && !a.excused);
      return { id: id * 100000 + a.id, assignment_id: a.id, user_id: student.id, score, grade: score === null ? null : String(score),
        excused: !!a.excused, submitted_at: submitted, workflow_state: score !== null || a.excused ? "graded" : submitted ? "submitted" : "unsubmitted",
        attempt: submitted ? 1 : null, late, missing, seconds_late: late ? Math.round((Date.parse(submitted!) - Date.parse(due!)) / 1000) : 0,
        late_policy_status: null, submission_type: submitted ? a.type : null };
    });
    const weighted = groups.length > 0;
    // Canvas computes the running grade itself from the gradebook, so it always matches the scores it serves.
    const current = scoreFor(items, groupRows, weighted, false);
    const final = scoreFor(items, groupRows, weighted, true);
    const scale: [number, string][] = id === 118201 ?
      [[93,"A"],[90,"A-"],[87,"B+"],[83,"B"],[80,"B-"],[77,"C+"],[73,"C"],[70,"C-"],[60,"D"]] :
      [[90,"A"],[80,"B"],[70,"C"],[60,"D"]];
    const letter = (n: number | null) => n === null ? null : scale.find(([floor]) => n >= floor)?.[1] ?? "F";
    const enrollment = { id: id * 10 + 1, user_id: student.id, course_id: id, type: "StudentEnrollment", role: "StudentEnrollment",
      enrollment_state: c.kind === "past" ? "completed" : "active", grades: { html_url: `${url}/grades/${student.id}`,
        current_score: current, current_grade: letter(current), final_score: final, final_grade: letter(final) } };
    const folderId = id * 10 + 2;
    const modules = moduleTree(c.modules);
    const materials = modules.flatMap(m => m.topics.map(t => ({ id: t.id, file: t.file })));
    for (const a of c.assignments.filter(a => !a.hidden)) for (const file of a.attachments ?? []) materials.push({ id: file.fileId, file });
    const extra = c.overviewFile ?? c.navSyllabus;
    if (extra) materials.push({ id: folderId + 1, file: extra });
    const files = await Promise.all(materials.map(async m => {
      const bytes = await fileBytes(m.file);
      return { bytes, file: { id: m.id, folder_id: folderId, display_name: m.file.name, filename: m.file.name,
        "content-type": mime[m.file.format], size: bytes.length, url: `${base}/files/${m.id}/download`, locked: false, hidden: false } };
    }));
    const syllabus = materials.find(m => /syllabus/i.test(m.file.name)) ?? materials.find(m => m.file === extra) ??
      modules.find(m => /syllabus/i.test(m.title))?.topics[0];
    const syllabus_body = !syllabus ? "" : syllabus.file.format === "pdf" ? `<p><a href="${base}/files/${syllabus.id}/download">${escape(syllabus.file.name)}</a></p>` : html(syllabus.file.text);
    const course = { id, name: c.name, course_code: c.code, start_at: date(c.start), end_at: date(c.end), time_zone: seed.school.timeZone,
      workflow_state: c.kind === "past" ? "completed" : "available", apply_assignment_group_weights: groups.length > 0,
      enrollment_term_id: c.kind === "past" ? 2 : 1 };
    const announcements = c.announcements.map(a => ({ id: a.id, title: a.title, message: html(a.body), posted_at: date(a.at), context_code,
      is_announcement: true, published: true, html_url: `${url}/discussion_topics/${a.id}` }));
    const calendar = (c.events ?? []).map(e => ({ id: e.id, title: e.title, context_code, start_at: date(e.at)!, end_at: date(e.at)!,
      type: "event", all_day: false, all_day_date: null as string | null, html_url: `${base}/calendar?event_id=${e.id}` }));
    if (c.ou === 118201) {
      const start = chicagoTime(now, 2, 0, 0);
      const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: seed.school.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(start);
      calendar.push({ id: 62000, title: "Field notes day", context_code, type: "event", all_day: true, all_day_date: localDay,
        start_at: start.toISOString(), end_at: start.toISOString(), html_url: `${base}/calendar?event_id=62000` });
    }
    return { course, enrollment, syllabus_body, groupRows, assignments, submissions, quizzes, topics, files, announcements, calendar,
      folder: { id: folderId, name: "course files", full_name: "course files", context_type: "Course", context_id: id, parent_folder_id: null,
        files_count: files.length, folders_count: 0, files_url: `${base}/api/v1/folders/${folderId}/files`, folders_url: `${base}/api/v1/folders/${folderId}/folders` },
      modules: modules.map((m,i) => ({ module: { id: m.id, name: m.title, position: i+1, published: true, items_count: m.topics.length,
        items_url: `${api}/modules/${m.id}/items` }, items: m.topics.map((t,j) => ({ id: t.id, module_id: m.id, title: t.title,
          position: j+1, type: "File", content_id: t.id, html_url: `${url}/modules/items/${t.id}`, url: `${base}/api/v1/files/${t.id}` })) })) };
  }
  return { student, courses: await Promise.all(seed.courses.filter(c => c.kind !== "tutorial").map(translate)) };
}
