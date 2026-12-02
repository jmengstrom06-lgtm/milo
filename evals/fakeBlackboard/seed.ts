import { chicagoTime, defaultSeed, resolveWhen, type FakeD2LSeed, type SeedFile, type SeedModule, type When } from "../fakeD2L/seed";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { docxOf } from "../fakeD2L/server";

export const TOKEN = "fake-blackboard-student";
export const CLIENT_ID = "fake-blackboard-client";
export const CLIENT_PASSWORD = "fake-blackboard-password";
export const bbId = (id: number) => `_${id}_1`;

export async function blackboardSeed(now: Date, seed: FakeD2LSeed = defaultSeed) {
  const date = (when?: When | null) => {
    if (!when) return null;
    const t = resolveWhen(when, now).getTime();
    return new Date(when === "today" ? Math.min(t, chicagoTime(now, 1, 0, 0).getTime() - 1) : t).toISOString();
  };
  const user = { id: bbId(seed.user.id), userName: seed.user.username,
    name: { given: seed.user.first, family: seed.user.last }, availability: { available: "Yes" } };
  const files = new Map<string, { id: string; fileName: string; mimeType: string; bytes: Buffer }>();
  const data = (f: SeedFile) => ({ mimeType: { pdf: "application/pdf", html: "text/html", txt: "text/plain",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }[f.format] });
  async function attach(id: number, f: SeedFile) {
    const { mimeType } = data(f);
    let bytes = f.format === "docx" ? docxOf(f.text) : Buffer.from(f.text);
    if (f.format === "pdf") {
      const pdf = await PDFDocument.create({ updateMetadata: false });
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const page = pdf.addPage();
      f.text.split("\n").flatMap(line => line.match(/.{1,85}/g) ?? [""]).forEach((line, i) => {
        page.drawText(line.replace(/[^\x20-\x7e]/g, " "), { x: 40, y: 790 - i * 13, size: 10, font });
      });
      bytes = Buffer.from(await pdf.save());
    }
    const file = { id: bbId(id), fileName: f.name, mimeType, bytes };
    files.set(file.id, file);
  }
  const courses = await Promise.all(seed.courses.filter(c => c.kind !== "tutorial").map(async c => {
    const course = { id: bbId(c.ou), courseId: c.code, name: c.name, description: c.description,
      availability: { available: c.kind === "past" ? "Disabled" : "Yes",
        duration: { type: "DateRange", start: date(c.start), end: date(c.end) } }, ultraStatus: "Ultra" };
    const visibility = (hidden?: boolean) => ({ available: hidden ? "No" : "Yes" });
    // Content handlers per https://docs.anthology.com/docs/blackboard/rest-apis/advanced/content-handler:
    // folders, documents (HTML body), files (file.fileName / file.mimeType), and in Ultra both assignments and
    // tests are resource/x-bb-asmt-test-link with assessmentId + gradeColumnId (x-bb-assignment is Original only).
    type Handler = { id: string; assessmentId?: string; gradeColumnId?: string; isBbPage?: boolean; file?: { fileName: string; mimeType: string } };
    const contents: { id: string; parentId?: string; title: string; body?: string; position: number; hasChildren: boolean; hasGradebookColumns: boolean;
      availability: { available: string; adaptiveRelease?: { start?: string | null; end?: string | null } }; contentHandler: Handler; fileId?: string }[] = [];
    const push = (item: Omit<typeof contents[number], "position" | "hasGradebookColumns"> & { hasGradebookColumns?: boolean }) =>
      contents.push({ ...item, hasGradebookColumns: !!item.hasGradebookColumns, position: contents.filter(x => x.parentId === item.parentId).length });
    async function topic(id: number, title: string, f: SeedFile, parentId?: string) {
      const attachment = f.format !== "html" && f.format !== "txt";
      if (attachment) await attach(id, f);
      push({ id: bbId(id), parentId, title, body: attachment ? undefined : f.text,
        hasChildren: false, availability: visibility(),
        contentHandler: attachment ? { id: "resource/x-bb-file", file: { fileName: f.name, mimeType: data(f).mimeType } } : { id: "resource/x-bb-document" },
        fileId: attachment ? bbId(id) : undefined });
    }
    async function addModule(m: SeedModule, parentId?: string) {
      push({ id: bbId(m.id), parentId, title: m.title, hasChildren: true,
        availability: visibility(), contentHandler: { id: "resource/x-bb-folder", isBbPage: false } });
      for (const t of m.topics) await topic(t.id, t.title, t.file, bbId(m.id));
      for (const child of m.modules ?? []) await addModule(child, bbId(m.id));
    }
    for (const m of c.modules) await addModule(m);
    const syllabus = c.navSyllabus ?? c.overviewFile;
    if (syllabus) await topic(c.ou + 200000, "Syllabus", syllabus);
    const edge = c.kind === "past" ? [
      { id: 5991, name: "Excused reflection", points: 10, due: null, instructions: "Excused.", exempt: true },
      { id: 5992, name: "Dropped practice", points: 10, due: { day: -205 }, instructions: "Lowest practice score.", score: 1 },
      { id: 5993, name: "Late practice", points: 10, due: { day: -204 }, submitted: { day: -203 }, instructions: "Practice.", score: 9 },
      { id: 5994, name: "Extra credit", points: 0, due: null, instructions: "Optional.", score: 2 },
      { id: 5995, name: "Écosystèmes 🌎 " + "extensive field notes ".repeat(12), points: 0, due: null,
        instructions: "Closes next week.", close: { day: -151 } },
    ] : [];
    const work = [...c.assignments.map(a => ({ ...a })), ...edge].map(a => ({
      ...a, score: "score" in a ? a.score as number : c.grades?.items.find(g => g.name === a.name)?.score,
      categoryId: c.grades?.items.find(g => g.name === a.name)?.categoryId ?? c.grades?.categories[0]?.id ?? 0,
      exempt: "exempt" in a && a.exempt === true, close: "close" in a ? a.close as When : null,
      hidden: "hidden" in a && a.hidden === true, submitted: "submitted" in a ? a.submitted : undefined,
    }));
    // Each graded item's column: the matching gradebook row's id if D2L has one, else the item's own id.
    const columnOf = (id: number, _name: string) => bbId(id);
    for (const a of work) {
      const attachments = "attachments" in a ? a.attachments as (SeedFile & { fileId: number })[] | undefined : undefined;
      const file = attachments?.[0];
      if (file) await attach(file.fileId, file);
      // Close-only work: availability ends (adaptive release) but there is no due date.
      push({ id: bbId(a.id), title: a.name, body: a.instructions, hasChildren: false, hasGradebookColumns: true,
        availability: { ...visibility(a.hidden), ...(a.close && { adaptiveRelease: { start: null, end: date(a.close) } }) },
        contentHandler: { id: "resource/x-bb-asmt-test-link", assessmentId: bbId(a.id + 700000), gradeColumnId: columnOf(a.id, a.name) },
        fileId: file && bbId(file.fileId) });
    }
    const tests = c.quizzes.filter(q => q.active !== false);
    for (const q of tests) {
      push({ id: bbId(q.id), title: q.name, body: q.description, hasChildren: false, hasGradebookColumns: true,
        availability: { ...visibility(), ...(q.end && { adaptiveRelease: { start: null, end: date(q.end) } }) },
        contentHandler: { id: "resource/x-bb-asmt-test-link", assessmentId: bbId(q.id), gradeColumnId: columnOf(q.id, q.name) } });
    }
    const gradeOf = (name: string) => c.grades?.items.find(g => g.name === name);
    const gradeItems = [
      ...work.map(a => ({ id: a.id, name: a.name, max: a.points, due: a.due, categoryId: a.categoryId,
        score: a.score, exempt: a.exempt, hidden: a.hidden, submitted: a.submitted, contentId: bbId(a.id), attempts: 1 as number | null })),
      ...tests.map(q => ({ id: q.id, name: q.name, max: gradeOf(q.name)?.max ?? q.questions.length, due: q.due,
        categoryId: gradeOf(q.name)?.categoryId ?? c.grades?.categories.find(g => /quiz/i.test(g.name))?.id ?? 0,
        score: gradeOf(q.name)?.score, exempt: false, hidden: false, submitted: undefined as When | undefined, contentId: bbId(q.id), attempts: q.attempts })),
      ...c.grades?.items.filter(g => !work.some(a => a.name === g.name) && !tests.some(q => q.name === g.name)).map(g => ({ ...g,
        due: null, exempt: false, hidden: false, submitted: undefined, contentId: undefined, attempts: null })) ?? [],
    ];
    const weighted = c.grades?.categories.length ? c.grades.categories :
      (c.grades?.items.filter(item => item.weight > 0) ?? []);
    const aliases = Object.fromEntries(weighted.map((item, i) => [`part${i + 1}`, bbId(item.id)]));
    const formula = weighted.length ? {
      formula: weighted.map((item, i) => `part${i + 1} * ${item.weight / 100}`).join(" + "),
      aliases,
    } : undefined;
    // The public grade-column response exposes includeInCalculations. Materialize the
    // drop-lowest result through that flag in the concluded, points-based practice set.
    const dropped = c.kind === "past" ? gradeItems.filter(item => item.score != null && item.max > 0 && !item.exempt)
      .sort((a, b) => a.score! / a.max - b.score! / b.max)[0]?.id : undefined;
    const counted = gradeItems.filter(item => !item.hidden && !item.exempt && item.id !== dropped && item.score != null);
    const overallPossible = weighted.length ? 100 : counted.reduce((total, item) => total + item.max, 0);
    // The Overall Grade is Blackboard's own calculation over graded items, so it always matches the grades served.
    const sum = (rows: typeof counted, f: (r: typeof counted[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
    const parts = weighted.map(w => {
      const rows = counted.filter(item => c.grades?.categories.length ? item.categoryId === w.id : item.id === w.id);
      return { weight: w.weight, max: sum(rows, r => r.max), score: sum(rows, r => r.score ?? 0) };
    }).filter(part => part.max > 0);
    const round = (n: number) => Math.round(n * 100) / 100;
    const overallScore = weighted.length
      ? parts.length ? round(100 * parts.reduce((n, p) => n + p.weight * p.score / p.max, 0) / parts.reduce((n, p) => n + p.weight, 0)) : undefined
      : c.kind === "past" ? sum(counted, r => r.score ?? 0) : undefined;
    const columns = gradeItems.map(item => ({ id: bbId(item.id), name: item.name, contentId: item.contentId,
      gradebookCategoryId: item.categoryId ? bbId(item.categoryId) : undefined,
      grading: { type: item.contentId ? "Attempts" : "Manual", due: date(item.due), attemptsAllowed: item.contentId ? item.attempts ?? 0 : null,
        scoringModel: item.contentId ? "Last" : null },
      score: { possible: item.max }, availability: visibility(item.hidden), includeInCalculations: item.id !== dropped && !item.hidden,
      ...(item.id === dropped && { description: "Lowest-scoring practice; excluded by the fixture's drop-lowest rule." }),
    }));
    // Grade records exist only once there is something to show: a score, an exemption, or work waiting to be graded.
    // status is "Graded" or "NeedsGrading" (attempt statuses like "Completed" belong to attempts, not grades).
    const grades = gradeItems.filter(item => !item.hidden && (item.score != null || item.exempt || item.submitted)).map(item => ({
      userId: user.id, columnId: bbId(item.id), status: item.score == null && !item.exempt ? "NeedsGrading" : "Graded",
      ...(item.score != null && { score: item.score, text: String(item.score),
        displayGrade: { scaleType: "Score", score: item.score, text: String(item.score) } }),
      exempt: item.exempt,
    }));
    const overallId = bbId(c.ou + 600000);
    const overall = weighted.length || c.kind === "past" ? {
      id: overallId, name: "Overall Grade", externalGrade: true, formula, grading: { type: "Calculated", due: null },
      score: { possible: overallPossible }, availability: visibility(), includeInCalculations: false,
    } : undefined;
    if (overallScore !== undefined) grades.push({ userId: user.id, columnId: overallId, status: "Graded", score: overallScore,
      text: String(overallScore), displayGrade: { scaleType: "Score", score: overallScore, text: String(overallScore) }, exempt: false });
    const attempts = gradeItems.filter(item => !item.hidden && item.submitted).map(item => ({
      id: bbId(item.id + 500000), columnId: bbId(item.id), userId: user.id,
      attemptDate: date(item.submitted), status: "Completed", score: item.score ?? undefined,
    }));
    const categories = c.grades?.categories.map(g => ({ id: bbId(g.id), title: g.name })) ?? [];
    const schemas = [{ id: bbId(c.ou), title: "Letter", symbols: [90, 80, 70, 60, 0].map((lowerBound, i) =>
      ({ symbol: "ABCDF"[i], lowerBound, upperBound: i ? [90,80,70,60][i - 1] : 100 })) }];
    const announcements = c.announcements.map(a => ({ id: bbId(a.id), title: a.title, body: a.body,
      created: date(a.at), modified: date(a.at), availability: { duration: { type: "Permanent" } } }));
    const discussions = c.forums.filter(f => !f.hidden).flatMap(f => f.topics.map(t => ({
      discussion: { id: bbId(t.id), title: t.name, description: t.prompt, availability: visibility() },
      messages: t.posts.map(p => ({ id: bbId(p.id), title: p.subject, body: p.text,
        authorId: bbId(p.userId), created: date(p.at) })),
    })));
    // Calendar items per https://docs.anthology.com/docs/blackboard/rest-apis/hands-on/calendar-apis: graded work is a
    // read-only "GradebookColumn" item whose id is the column id; there is no all-day flag, so an all-day course item
    // runs from local midnight to the next local midnight.
    const columnItems = gradeItems.filter(g => !g.hidden && g.due && g.contentId).map(g => ({ id: bbId(g.id), title: g.name, type: "GradebookColumn",
      start: date(g.due)!, end: date(g.due)!, dynamicCalendarItemProps: { attemptable: true, categoryId: g.categoryId ? bbId(g.categoryId) : null,
        dateRangeLimited: false, eventType: "Assignment", gradable: true } }));
    const courseItems = [
      ...c.forums.filter(f => !f.hidden).flatMap(f => f.topics.filter(t => t.due).map(t => ({ id: bbId(t.id), title: t.name, start: date(t.due)!, end: date(t.due)! }))),
      ...c.events?.map(e => ({ id: bbId(e.id), title: e.title, start: date(e.at)!, end: date(e.at)! })) ?? [],
      ...(c.ou === 118201 ? [{ id: bbId(2199), title: "Field notes day", start: date({ day: 2, at: "00:00" })!, end: chicagoTime(now, 3, 0, 0).toISOString() }] : []),
    ].map(e => ({ ...e, type: "Course", description: "", location: null, recurrence: null }));
    const calendar = (c.kind === "past" ? [] : [...columnItems, ...courseItems]).map(e => ({ ...e, calendarId: course.id, calendarName: course.name,
      modified: date(c.start)!, color: "#2c7a7b", disableResizing: e.type === "GradebookColumn", createdByUserId: bbId(41999) }));
    return { course, contents, columns: overall ? [...columns, overall] : columns, grades, attempts, categories, schemas, announcements, discussions, calendar, quizzes: c.quizzes };
  }));
  return { user, courses, files, pageSize: seed.pageSize };
}
