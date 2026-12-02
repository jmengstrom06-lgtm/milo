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
      startdate: time(c.start), enddate: time(c.end), categoryid: 1, showgrades: Number(!!c.grades), progress: null, completed: c.kind === "past" };
    function moduleRow(id: number, instance: number, name: string, modname: string, description?: string) {
      return { id, instance, name, modname, modplural: modname, visible: 1, uservisible: true, visibleoncoursepage: 1,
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
    async function resource(id: number, title: string, file: SeedFile): Promise<Module> {
      const page = file.format === "html" || file.format === "txt";
      const modname = page ? "page" : "resource";
      return { ...moduleRow(id, id + 100000, title, modname, page ? file.text : undefined),
        contents: [await addFile(id, file, modname, "content")] };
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
    const forums = c.forums.filter(f => !f.hidden).map(f => {
      general.push(moduleRow(f.id, f.id, f.name, "forum"));
      return { row: { id: f.id, course: c.ou, cmid: f.id, type: "general", name: f.name, intro: "", introformat: 1,
        numdiscussions: f.topics.length }, discussions: f.topics.map(t => {
        const first = t.posts[0];
        return { id: first?.id ?? t.id, discussion: t.id, name: t.name, subject: t.name, message: paragraph(t.prompt),
          messageformat: 1, created: time(first?.at ?? c.start), modified: time(first?.at ?? c.start),
          timemodified: time(first?.at ?? c.start), userid: first?.userId ?? 0, userfullname: first?.who ?? c.professor,
          usermodified: first?.userId ?? 0, usermodifiedfullname: first?.who ?? c.professor,
          userpictureurl: `${base}/theme/image.php/boost/core/u/f1`, usermodifiedpictureurl: `${base}/theme/image.php/boost/core/u/f1`,
          groupid: -1, timestart: 0, timeend: time(t.end), parent: 0, mailed: 1, messagetrust: 0, attachment: "",
          totalscore: 0, mailnow: 0, numunread: 0, locked: !!t.locked, numreplies: t.posts.length, pinned: false,
          starred: false, canreply: !t.locked, canlock: false, canfavourite: true };
      }) };
    });

    const format = (grade: number | null) => grade === null ? "-" : grade.toFixed(2);
    const grades = (c.grades?.items ?? []).map(g => {
      const a = work.find(a => a.name === g.name && !a.hidden);
      const quiz = quizzes.find(q => q.name === g.name);
      const module = a ? "assign" : quiz ? "quiz" : "";
      return { id: g.id, itemname: g.name, itemtype: module ? "mod" : "manual", itemmodule: module,
        iteminstance: a?.id ?? quiz?.id ?? 0, cmid: a?.id ?? quiz?.id ?? 0,
        categoryid: g.categoryId, ...(g.weight && { weightraw: g.weight / 100 }), weightformatted: g.weight ? `${g.weight.toFixed(2)} %` : "-",
        graderaw: g.score ?? null, grademin: 0, grademax: g.max, gradeformatted: format(g.score ?? null),
        feedback: g.feedback ?? "", feedbackformat: 1, gradeishidden: false, gradeislocked: false, status: "" };
    });
    for (const category of c.grades?.categories ?? []) {
      grades.push({ id: category.id, itemname: category.name, itemtype: "category", itemmodule: "", iteminstance: category.id, cmid: 0,
        categoryid: 0, weightraw: category.weight / 100, weightformatted: `${category.weight.toFixed(2)} %`, graderaw: null, grademin: 0, grademax: 100,
        gradeformatted: "-", feedback: "", feedbackformat: 1, gradeishidden: false, gradeislocked: false, status: "" });
    }
    for (const a of work.filter(a => !a.hidden && !grades.some(g => g.itemname === a.name))) {
      grades.push({ id: a.id, itemname: a.name, itemtype: "mod", itemmodule: "assign", iteminstance: a.id, cmid: a.id,
        categoryid: 0, weightformatted: a.dropped ? "0.00 %" : a.extra ? "Extra credit" : "-",
        graderaw: a.score, grademin: 0, grademax: a.points, gradeformatted: format(a.score), feedback: "", feedbackformat: 1,
        gradeishidden: false, gradeislocked: false, status: a.excluded ? "excluded" : a.dropped ? "dropped" : "" });
    }
    const final = c.grades?.final?.num ?? null;
    if (c.grades) grades.push({ id: c.ou, itemname: "Course total", itemtype: "course", itemmodule: "", iteminstance: c.ou, cmid: 0,
      categoryid: 0, weightformatted: "-", graderaw: final, grademin: 0, grademax: c.grades.final?.den ?? 100,
      gradeformatted: format(final), feedback: "", feedbackformat: 1, gradeishidden: false, gradeislocked: false, status: "" });
    const calendar = c.kind === "past" ? [] : [
      ...assignments.filter(a => a.row.duedate || a.row.cutoffdate).map(a => ({
        id: a.row.id, name: a.row.name, at: a.row.duedate || a.row.cutoffdate, module: "assign", action: !a.submitted, duration: 0 })),
      ...quizzes.filter(q => q.timeclose).map(q => ({ id: q.id, name: q.name, at: q.timeclose, module: "quiz", action: true, duration: 0 })),
      ...c.forums.filter(f => !f.hidden).flatMap(f => f.topics.filter(t => t.due ?? t.end).map(t =>
        ({ id: t.id, name: t.name, at: time(t.due ?? t.end), module: "forum", action: !t.posts.some(p => p.userId === seed.user.id), duration: 0 }))),
      ...(c.events ?? []).map(e => ({ id: e.id, name: e.title, at: time(e.at), module: "", action: false, duration: 0 })),
      ...(c.ou === 118201 ? [{ id: 2199, name: "Field notes day", at: epoch(chicagoTime(now, 2, 0, 0)),
        module: "", action: false, duration: epoch(chicagoTime(now, 3, 0, 0)) - epoch(chicagoTime(now, 2, 0, 0)) }] : []),
    ].map(e => ({ id: e.id, name: e.name, description: "", format: 1, courseid: c.ou, userid: seed.user.id,
      groupid: 0, repeatid: 0, modulename: e.module, instance: e.module ? e.id : 0, eventtype: e.module ? "due" : "course",
      timestart: e.at, timesort: e.at, timeduration: e.duration, visible: 1, sequence: 0, timemodified: time(c.start),
      course: info, ...(e.action && { action: { name: "Go to activity", url: `${base}/mod/${e.module}/view.php?id=${e.id}`, itemcount: 1, actionable: true } }) }));
    return { info, sections, assignments, quizzes, forums, grades: grades.map(g => ({ ...g, itemnumber: 0, idnumber: "", outcomeid: 0, scaleid: 0 })), final: format(final), calendar };
  }));
  return { user: seed.user, school: seed.school, courses, files };
}
