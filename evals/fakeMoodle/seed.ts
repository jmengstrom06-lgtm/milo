import { PDFDocument, StandardFonts } from "pdf-lib";
import { docxOf } from "../fakeD2L/server";
import { chicagoTime, defaultSeed, resolveWhen, type FakeD2LSeed, type SeedFile, type SeedModule, type When } from "../fakeD2L/seed";

export const TOKEN = "fake-moodle-student";
export const PASSWORD = "fake-moodle-password";
export const SERVICE = "moodle_mobile_app";

const paragraph = (text: string) => text.startsWith("<p>") ? text :
  text.split("\n").map(line => `<p>${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>`).join("");
const epoch = (date: Date) => Math.floor(date.getTime() / 1000);

export async function moodleSeed(base: string, now: Date, seed: FakeD2LSeed = defaultSeed) {
  function time(when?: When | null) {
    if (!when) return 0;
    const t = resolveWhen(when, now);
    return epoch(when === "today" ? new Date(Math.min(+t, +chicagoTime(now, 1, 0, 0) - 1)) : t);
  }
  const files = new Map<string, { bytes: Buffer; mimetype: string }>();
  async function addFile(id: number, file: SeedFile, modname: string, area: string) {
    const mimetype = { pdf: "application/pdf", html: "text/html", txt: "text/plain",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }[file.format];
    let bytes = file.format === "docx" ? docxOf(file.text) : Buffer.from(file.format === "html" ? paragraph(file.text) : file.text);
    if (file.format === "pdf") {
      const pdf = await PDFDocument.create({ updateMetadata: false });
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const lines = file.text.split("\n").flatMap(line => line.match(/.{1,85}/g) ?? [""]);
      for (let i = 0; i < lines.length; i += 50) {
        const page = pdf.addPage();
        lines.slice(i, i + 50).forEach((line, row) => page.drawText(line.replace(/[^\x20-\x7e]/g, " "),
          { x: 40, y: 790 - row * 14, size: 10, font }));
      }
      bytes = Buffer.from(await pdf.save());
    }
    const path = `/webservice/pluginfile.php/${id}/mod_${modname}/${area}/1/${encodeURIComponent(file.name)}`;
    files.set(path, { bytes, mimetype });
    return { type: "file", filename: file.name, filepath: "/", filesize: bytes.length, fileurl: base + path,
      timecreated: time({ day: -100 }), timemodified: time({ day: -100 }), sortorder: 0, mimetype, isexternalfile: false };
  }
  const courses = await Promise.all(seed.courses.filter(c => c.kind !== "tutorial").map(async c => {
    const info = { id: c.ou, shortname: c.code, fullname: c.name, displayname: c.name, enrolledusercount: 1,
      idnumber: "", visible: 1, summary: paragraph(c.description), summaryformat: 1, format: "topics",
      startdate: time(c.start), enddate: time(c.end), category: 1, showgrades: !!c.grades || c.kind === "past", progress: null,
      completed: false, hidden: false, lastaccess: time({ day: -1, at: "10:00" }), isfavourite: false, timemodified: time(c.start) };
    function moduleRow(id: number, instance: number, name: string, modname: string, description?: string) {
      const modplural = ({ assign: "Assignments", forum: "Forums", page: "Pages", quiz: "Quizzes", resource: "Files" } as Record<string, string>)[modname] ?? modname;
      return { id, instance, name, modname, modplural, visible: 1, uservisible: true, visibleoncoursepage: 1,
        url: `${base}/mod/${modname}/view.php?id=${id}`, modicon: `${base}/theme/image.php/boost/${modname}/icon`,
        description: description && paragraph(description), indent: 0 };
    }
    type Module = ReturnType<typeof moduleRow> & { contents?: Awaited<ReturnType<typeof addFile>>[] };
    const sections: { id: number; name: string; section: number; summary: string; summaryformat: number;
      visible: number; uservisible: boolean; hiddenbynumsections: number; modules: Module[] }[] = [];
    function addSection(id: number, name: string, modules: Module[]) {
      sections.push({ id, name, section: sections.length, summary: "", summaryformat: 1, visible: 1, uservisible: true,
        hiddenbynumsections: 0, modules });
    }
    // A page's text is its content file index.html (description is only the intro); a resource is the file itself.
    async function resource(id: number, title: string, file: SeedFile): Promise<Module> {
      const page = file.format === "html" || file.format === "txt";
      const modname = page ? "page" : "resource";
      return { ...moduleRow(id, id + 100000, title, modname),
        contents: [await addFile(id, page ? { ...file, format: "html", name: "index.html" } : file, modname, "content")] };
    }
    const general: Module[] = [];
    const syllabus = c.navSyllabus ?? c.overviewFile;
    if (syllabus) general.push(await resource(c.ou + 100000, "Syllabus", syllabus));
    addSection(c.ou, "General", general);
    async function addModule(m: SeedModule) {
      addSection(m.id, m.title, await Promise.all(m.topics.map(t => resource(t.id, t.title, t.file))));
      for (const child of m.modules ?? []) await addModule(child);
    }
    for (const m of c.modules) await addModule(m);

    const edge = c.kind === "past" ? [
      { id: 5991, name: "Excused reflection", points: 10, due: null, instructions: "Excused.", excluded: true },
      { id: 5992, name: "Dropped practice", points: 10, due: { day: -205 }, instructions: "Lowest practice score.", score: 1, dropped: true },
      { id: 5993, name: "Late practice", points: 10, due: { day: -204 }, submitted: { day: -203 }, instructions: "Practice.", score: 9 },
      { id: 5994, name: "Extra credit", points: 0, due: null, instructions: "Optional.", score: 2, extra: true },
      { id: 5995, name: "Écosystèmes 🌎 " + "extensive field notes ".repeat(12), points: 0, due: null, instructions: "Closes after class.", close: { day: -151 } },
    ] : [];
    const work = [...c.assignments, ...edge].map(a => ({ ...a,
      hidden: "hidden" in a && a.hidden === true, close: "close" in a ? a.close as When : null,
      submitted: "submitted" in a ? a.submitted : undefined,
      score: "score" in a ? a.score as number : c.grades?.items.find(g => g.name === a.name)?.score ?? null,
      excluded: "excluded" in a && a.excluded === true, dropped: "dropped" in a && a.dropped === true,
      extra: "extra" in a && a.extra === true,
    }));
    const assignments = await Promise.all(work.filter(a => !a.hidden).map(async a => {
      const attachments = "attachments" in a ? a.attachments as (SeedFile & { fileId: number })[] | undefined : undefined;
      const introattachments = await Promise.all((attachments ?? []).map(f => addFile(a.id, f, "assign", "introattachment")));
      return { row: { id: a.id, cmid: a.id, course: c.ou, name: a.name, intro: paragraph(a.instructions),
        introformat: 1, introattachments, duedate: time(a.due), cutoffdate: time(a.close), allowsubmissionsfromdate: 0,
        grade: a.points, nosubmissions: 0, submissiondrafts: 1, timemodified: time(c.start), completionsubmit: 1,
        gradingduedate: 0, teamsubmission: 0, configs: [] }, submitted: time(a.submitted), score: a.score };
    }));
    for (const { row } of assignments) general.push(moduleRow(row.cmid, row.id, row.name, "assign", row.intro));
    const quizzes = c.quizzes.filter(q => q.active !== false).map(q => {
      general.push(moduleRow(q.id, q.id, q.name, "quiz", q.description));
      return { id: q.id, course: c.ou, coursemodule: q.id, name: q.name, intro: paragraph(q.description),
        introformat: 1, timeopen: 0, timeclose: time(q.end ?? q.due), timelimit: (q.minutes ?? 0) * 60,
        attempts: q.attempts ?? 0, grade: c.grades?.items.find(g => g.name === q.name)?.max ?? q.questions.length };
    });
    // Moodle keeps due and cut-off dates on the forum, so each graded D2L topic is one forum (its prompt is the intro)
    // and each top-level post starts a discussion in it.
    const forums = c.forums.filter(f => !f.hidden).flatMap(f => f.topics).map(t => {
      general.push(moduleRow(t.id, t.id, t.name, "forum", t.prompt));
      const top = t.posts.filter(p => !p.parentId);
      return { row: { id: t.id, course: c.ou, cmid: t.id, type: "general", name: t.name, intro: paragraph(t.prompt), introformat: 1,
        duedate: time(t.due), cutoffdate: time(t.end), numdiscussions: top.length, cancreatediscussions: !t.locked,
        lockdiscussionafter: 0, timemodified: time(c.start), istracked: false, unreadpostscount: 0 },
        discussions: top.map(first => {
        const replies = t.posts.filter(p => p.parentId === first.id);
        const last = replies.at(-1) ?? first;
        return { id: first.id, discussion: first.id, name: first.subject, subject: first.subject, message: paragraph(first.text),
          messageformat: 1, created: time(first.at), modified: time(last.at), timemodified: time(last.at),
          userid: first.userId, userfullname: first.who, usermodified: last.userId, usermodifiedfullname: last.who,
          userpictureurl: `${base}/theme/image.php/boost/core/u/f1`, usermodifiedpictureurl: `${base}/theme/image.php/boost/core/u/f1`,
          groupid: -1, timestart: 0, timeend: 0, parent: 0, mailed: 1, messagetrust: 0, attachment: "",
          totalscore: 0, mailnow: 0, numunread: 0, locked: !!t.locked, numreplies: replies.length, pinned: false,
          starred: false, canreply: !t.locked, canlock: false, canfavourite: true };
      }) };
    });

    // Grade items in gradereport_user_get_grade_items' shape. status is Moodle's aggregation status for the item
    // (lib/grade/grade_grade.php: used, dropped, excluded, novalue, extra); totals are Moodle's own calculation
    // over the grades it serves (weighted mean of categories / items, empty grades left out).
    const format = (grade: number | null) => grade === null ? "-" : grade.toFixed(2);
    type Row = { id: number; itemname: string | null; itemtype: string; itemmodule: string; iteminstance: number; cmid: number; categoryid: number;
      weightraw?: number; weightformatted: string; graderaw: number | null; grademin: number; grademax: number; gradeformatted: string;
      percentageformatted: string; feedback: string; feedbackformat: number; gradeishidden: boolean; gradeislocked: boolean; status: string };
    const row = (r: Omit<Row, "gradeformatted" | "percentageformatted" | "feedback" | "feedbackformat" | "gradeishidden" | "gradeislocked"> & { feedback?: string }): Row => ({
      ...r, gradeformatted: format(r.graderaw), percentageformatted: r.graderaw === null || !r.grademax ? "-" : `${(100 * r.graderaw / r.grademax).toFixed(2)} %`,
      feedback: r.feedback ?? "", feedbackformat: 1, gradeishidden: false, gradeislocked: false });
    const grades: Row[] = [];
    for (const g of c.grades?.items ?? []) {
      const a = work.find(a => a.name === g.name && !a.hidden);
      const quiz = quizzes.find(q => q.name === g.name);
      const module = a ? "assign" : quiz ? "quiz" : "";
      grades.push(row({ id: g.id, itemname: g.name, itemtype: module ? "mod" : "manual", itemmodule: module,
        iteminstance: a?.id ?? quiz?.id ?? 0, cmid: a?.id ?? quiz?.id ?? 0, categoryid: g.categoryId || c.ou,
        ...(g.weight && { weightraw: g.weight / 100 }), weightformatted: g.weight ? `${g.weight.toFixed(2)} %` : "-",
        graderaw: g.score ?? null, grademin: 0, grademax: g.max, feedback: g.feedback, status: g.score == null ? "novalue" : "used" }));
    }
    for (const a of work.filter(a => !a.hidden && !grades.some(g => g.itemname === a.name))) {
      const status = a.excluded ? "excluded" : a.dropped ? "dropped" : a.extra ? "extra" : a.score === null ? "novalue" : "used";
      grades.push(row({ id: a.id, itemname: a.name, itemtype: "mod", itemmodule: "assign", iteminstance: a.id, cmid: a.id,
        categoryid: c.ou, weightformatted: a.dropped ? "0.00 %" : a.extra ? "Extra credit" : "-",
        graderaw: a.excluded ? null : a.score, grademin: 0, grademax: a.points, status }));
    }
    const used = (rows: Row[]) => rows.filter(g => (g.status === "used" || g.status === "extra") && g.graderaw !== null);
    const pct = (rows: Row[]) => {
      const max = used(rows).filter(g => g.status === "used").reduce((n, g) => n + g.grademax, 0);
      return max ? used(rows).reduce((n, g) => n + g.graderaw!, 0) / max : null;
    };
    const categoryRows = (c.grades?.categories ?? []).map(category => {
      const p = pct(grades.filter(g => g.categoryid === category.id));
      return row({ id: category.id, itemname: `${category.name} total`, itemtype: "category", itemmodule: "", iteminstance: category.id, cmid: 0,
        categoryid: category.id, weightraw: category.weight / 100, weightformatted: `${category.weight.toFixed(2)} %`,
        graderaw: p === null ? null : Math.round(10000 * p) / 100, grademin: 0, grademax: 100, status: p === null ? "novalue" : "used" });
    });
    grades.push(...categoryRows);
    // Course total: weighted mean of the weighted parts that have grades; natural (points) otherwise.
    const parts = c.grades?.categories.length ? categoryRows.map(r => ({ w: r.weightraw!, p: r.graderaw === null ? null : r.graderaw / 100 }))
      : grades.filter(g => g.weightraw).map(g => ({ w: g.weightraw!, p: g.graderaw === null ? null : g.graderaw / g.grademax }));
    const graded = parts.filter(x => x.p !== null);
    const totalPct = parts.length ? (graded.length ? graded.reduce((n, x) => n + x.w * x.p!, 0) / graded.reduce((n, x) => n + x.w, 0) : null) : pct(grades);
    const totalMax = parts.length ? 100 : used(grades).filter(g => g.status === "used").reduce((n, g) => n + g.grademax, 0);
    const finalRaw = totalPct === null ? null : totalPct * totalMax;
    const final = finalRaw === null ? null : Math.round(finalRaw * 100) / 100;
    if (info.showgrades) grades.push(row({ id: c.ou, itemname: null, itemtype: "course", itemmodule: "", iteminstance: c.ou, cmid: 0,
      categoryid: c.ou, weightformatted: "-", graderaw: final, grademin: 0, grademax: totalMax, status: final === null ? "novalue" : "used" }));
    // Calendar: Moodle has no all-day flag (an all-day event is a local midnight start with a day-long timeduration).
    // Assignments make a "due" event, quizzes a "close" event, forums a "due" event; a cut-off date makes none.
    const calendar = c.kind === "past" ? [] : [
      ...assignments.filter(a => a.row.duedate).map(a => ({
        id: a.row.id, name: `${a.row.name} is due`, at: a.row.duedate, module: "assign", type: "due", action: !a.submitted, duration: 0 })),
      ...quizzes.filter(q => q.timeclose).map(q => ({ id: q.id, name: `${q.name} closes`, at: q.timeclose, module: "quiz", type: "close", action: true, duration: 0 })),
      ...forums.filter(f => f.row.duedate).map(f => ({ id: f.row.id, name: `${f.row.name} is due`, at: f.row.duedate, module: "forum", type: "due",
        action: !f.discussions.some(d => d.userid === seed.user.id), duration: 0 })),
      ...(c.events ?? []).map(e => ({ id: e.id, name: e.title, at: time(e.at), module: "", type: "course", action: false, duration: 0 })),
      ...(c.ou === 118201 ? [{ id: 2199, name: "Field notes day", at: epoch(chicagoTime(now, 2, 0, 0)), module: "", type: "course",
        action: false, duration: epoch(chicagoTime(now, 3, 0, 0)) - epoch(chicagoTime(now, 2, 0, 0)) }] : []),
    ].map(e => ({ id: e.id, name: e.name, description: "", courseid: c.ou, categoryid: 0, userid: seed.user.id,
      groupid: 0, repeatid: 0, modulename: e.module, instance: e.module ? e.id : 0, eventtype: e.type,
      timestart: e.at, timesort: e.at, timeduration: e.duration, visible: 1, sequence: 1, timemodified: time(c.start),
      component: e.module ? `mod_${e.module}` : null, course: info,
      ...(e.action && { action: { name: e.module === "quiz" ? "Attempt quiz now" : e.module === "forum" ? "Add discussion topic" : "Add submission",
        url: `${base}/mod/${e.module}/view.php?id=${e.id}`, itemcount: 1, actionable: true, showitemcount: false } }) }));
    return { info, sections, assignments, quizzes, forums, grades: grades.map(g => ({ ...g, itemnumber: 0, idnumber: "", outcomeid: 0, scaleid: 0 })),
      final: format(final), finalRaw, calendar };
  }));
  return { user: seed.user, school: seed.school, courses, files };
}
