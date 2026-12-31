// A class study guide, built against a fake D2L and a fake Google Docs. $0: the writer is a recorded answer.
// Dec 4 2026 (log 18:35:53): "make me a study guide for my next exam in stats" read nothing from the class and
// was kept only in Milo's notes.
import { describe, it, expect } from "vitest";
import { aboutProblem, buildClassGuide, coverage, dateIn, docRequests, examLine, findNextExam, folderName, guideBody, GUIDE_FOLDER, isExam, TEXT_BUDGET, pickFiles, unitsLabel, wantsClassGuide, type GuideDeps, type GuideMaterial, type Topic } from "../src/main/classGuide";

const NOW = new Date(2026, 11, 4, 12, 0, 0).getTime(); // Dec 4 2026, the day of the log
const STAT = { id: "cmwmii5lb1", name: "Statistical Analysis", code: "INSC 20153" };
const ASK = "make a study guide for my next stats exam";
const iso = (mo: number, day: number) => new Date(2026, mo - 1, day, 12).toISOString();

const TOPICS: Topic[] = [
  { Title: "Syllabus INSC 20153", Url: "/content/syllabus.pdf", path: "Start Here" },
  { Title: "CH05 Discrete Distributions slides", Url: "/content/ch05.pptx", path: "Unit 2" },
  { Title: "CH06 Normal Distribution slides", Url: "/content/ch06.pptx", path: "Unit 3" },
  { Title: "CH07 Sampling Distributions slides", Url: "/content/ch07.pptx", path: "Unit 3" },
  { Title: "CH08 Confidence Intervals slides", Url: "/content/ch08.pptx", path: "Unit 3" },
  { Title: "CH09 Hypothesis Tests slides", Url: "/content/ch09.pptx", path: "Unit 4" },
];
const FILE_TEXT: Record<string, string> = {
  "CH06 Normal Distribution slides": "z = (x - mu) / sigma. Empirical rule.",
  "CH07 Sampling Distributions slides": "Standard error = sigma / sqrt(n). Central limit theorem.",
  "CH08 Confidence Intervals slides": "p-hat plus or minus z * sqrt(p-hat(1 - p-hat) / n).",
};
const SYLLABUS = ["Course schedule", "Exam 1: Oct 8, Chapters 1-5", "Exam 2: Dec 10, Chapters 6-8", "Final Exam: Dec 17, cumulative", "Chapter 6: the normal distribution", "Chapter 9: hypothesis tests"].join("\n");

type Fake = Partial<GuideDeps> & { connected?: boolean; drive?: "ok" | "signed-out" };
function fake(o: Fake = {}) {
  const docs: { folders: string[]; title: string; body: string }[] = [];
  const notes: { id: string; title: string; course: string; body: string; doc?: string }[] = [];
  const logs: { ev: string; data: Record<string, unknown> }[] = [];
  const written: { fromClass: boolean; covers: string; material: GuideMaterial }[] = [];
  const read: string[] = [];
  const deps: GuideDeps = {
    now: () => NOW,
    d2l: true,
    calendar: async () => [{ title: "CH08 Homework", end: iso(12, 6) }, { title: "Exam 2", end: iso(12, 10) }, { title: "Final Exam", end: iso(12, 17) }],
    quizzes: async () => [],
    syllabus: async () => ({ title: "Syllabus INSC 20153", text: SYLLABUS }),
    announcements: async () => [],
    topics: async () => TOPICS,
    readTopic: async (t) => (read.push(t.Title), FILE_TEXT[t.Title] ? { text: FILE_TEXT[t.Title] } : null),
    homework: async () => ["CH05 Homework", "CH07 Homework", "CH08 Homework"],
    notes: () => [],
    write: async (q) => {
      written.push({ fromClass: q.fromClass, covers: q.covers, material: q.material });
      return { ok: true, title: "Exam 2", sections: [{ topic: "Chapter 6: Normal distribution", points: ["z = (x - mu) / sigma"] }, { topic: "Chapter 7: Sampling distributions", points: ["SE = sigma / sqrt(n)"] }, { topic: "Chapter 8: Confidence intervals", points: ["p-hat +/- z * SE", "Sources: my memory"] }] };
    },
    saveNote: (n) => (notes.push({ id: `n${notes.length + 1}`, ...n }), notes[notes.length - 1]),
    linkNote: (id, url) => void (notes.find((n) => n.id === id)!.doc = url),
    google: {
      connected: () => o.connected !== false,
      create: async (folders, title, body) => {
        if (o.drive === "signed-out") throw new Error("Connect Google first.");
        docs.push({ folders, title, body });
        return { url: "https://docs.google.com/document/d/FAKE/edit", filed: true };
      },
    },
    log: (ev, data) => void logs.push({ ev, data }),
    ...o,
  };
  return { deps, docs, notes, logs, written, read };
}

describe("the whole build, against a fake D2L with files for chapters 6 to 8", () => {
  it("says which exam, cites the three files, files the Doc under Milo Study Guides/<Class>, and keeps a linked copy", async () => {
    const f = fake();
    const r = await buildClassGuide(ASK, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    // 1. the exam, from D2L
    expect(r.say).toContain("Your next Statistical Analysis exam is Exam 2 on Dec 10, chapters 6 to 8.");
    // 2. only the files for that range were read (not chapter 5 or 9, not the syllabus as a "file")
    expect(f.read).toEqual(["CH06 Normal Distribution slides", "CH07 Sampling Distributions slides", "CH08 Confidence Intervals slides"]);
    expect(f.written[0].fromClass).toBe(true);
    expect(f.written[0].material.files.map((x) => x.text)).toEqual(Object.values(FILE_TEXT));
    expect(f.written[0].material.homework).toEqual(["CH07 Homework", "CH08 Homework"]);
    expect(f.written[0].material.syllabus).toContain("Chapter 6: the normal distribution");
    expect(f.written[0].material.syllabus).not.toContain("Chapter 9");
    // 3. organized by exam topic, with a Sources line made from what was read (the writer's own "Sources" is dropped)
    const body = f.notes[0].body;
    expect(body).toContain("## Chapter 6: Normal distribution");
    expect(body).toContain("## Chapter 8: Confidence intervals");
    expect(body.split("\n").at(-1)).toBe("Sources: CH06 Normal Distribution slides; CH07 Sampling Distributions slides; CH08 Confidence Intervals slides; Syllabus INSC 20153");
    expect(body).not.toContain("my memory");
    expect(r.sources).toHaveLength(4);
    // 4. Google Docs: the right folder, the right class; Milo's copy linked to the Doc
    expect(f.docs).toHaveLength(1);
    expect(f.docs[0].folders).toEqual([GUIDE_FOLDER, "Statistical Analysis"]);
    expect(f.docs[0].folders[0]).toBe("Milo Study Guides");
    expect(f.docs[0].body).toBe(body);
    expect(f.notes[0].course).toBe("Statistical Analysis");
    expect(f.notes[0].doc).toBe("https://docs.google.com/document/d/FAKE/edit");
    expect(r.docUrl).toBe(f.notes[0].doc);
    expect(r.connect).toBe(false);
    expect(r.say).toContain("I built it from 3 class files.");
    expect(r.say).toContain("It's in Google Docs, in Milo Study Guides, Statistical Analysis.");
    // what was used is in the log, names only
    const m = f.logs.find((l) => l.ev === "material")!.data;
    expect(m.files).toEqual(f.read);
    expect(JSON.stringify(m)).not.toContain("Central limit"); // no file contents in the log
  });

  it("no class material: says so plainly, no Sources line, and the writer is told it is not class material", async () => {
    const f = fake({ topics: async () => [], syllabus: async () => null, homework: async () => [], announcements: async () => [{ title: "Exam 2", text: "Exam 2 is Dec 10 and covers chapters 6-8." }] });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect(r.say).toContain("I couldn't find your Statistical Analysis files in D2L, so this one is from general textbook topics. Want me to use something else?");
    expect(r.say).not.toMatch(/built it from/);
    expect(r.fromClass).toBe(false);
    expect(r.sources).toEqual([]);
    expect(f.written[0].fromClass).toBe(false);
    expect(f.notes[0].body).not.toMatch(/Sources/i);
    expect(f.notes[0].body).toContain("Not from your Statistical Analysis class files");
    expect(f.docs[0].body).toContain("Not from your Statistical Analysis class files");
  });
  it("files that can't be read are never cited", async () => {
    const f = fake({ readTopic: async (t) => (t.Title.startsWith("CH07") ? { text: "Standard error of the mean is sigma over root n." } : null), syllabus: async () => ({ title: "Syllabus", text: "Exam 2: Dec 10, Chapters 6-8" }) });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect(r.sources).toEqual(["CH07 Sampling Distributions slides", "Syllabus"]);
    expect(r.say).toContain("I built it from 1 class file.");
  });
  it("no D2L files but saved notes for the class: says it is from the notes", async () => {
    const f = fake({ topics: async () => [], syllabus: async () => null, calendar: async () => [], announcements: async () => [], notes: () => [{ title: "Ch 7 lecture notes", body: "Chapter 7: sampling distributions" }] });
    const r = await buildClassGuide(`${ASK} covering chapters 6 to 8`, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect(r.say).toContain("I couldn't find your Statistical Analysis files in D2L, so this one is from your saved notes.");
    expect(r.sources).toEqual(['your note "Ch 7 lecture notes"']);
  });

  it("Google not connected: one sentence, an offer to connect, and the library copy is kept", async () => {
    const f = fake({ connected: false });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect(r.connect).toBe(true);
    expect(r.docUrl).toBeNull();
    expect(r.say).toContain("Google isn't connected, so it's only in Milo's notes. Want to connect?");
    expect(f.docs).toHaveLength(0);
    expect(f.notes).toHaveLength(1);
    expect(f.notes[0].doc).toBeUndefined();
    expect(f.notes[0].body).toContain("Sources: CH06");
  });
  it("Google sign-in gone mid-way: same offer, the copy is still kept", async () => {
    const f = fake({ drive: "signed-out" });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect([r.connect, r.docUrl, f.notes.length]).toEqual([true, null, 1]);
  });

  it("exam not found: says so and asks what it covers; nothing is written or saved, no date is made up", async () => {
    const f = fake({ calendar: async () => [{ title: "CH08 Homework", end: iso(12, 6) }], syllabus: async () => ({ title: "Syllabus", text: "Grading: homework 20%, exams 60%." }) });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    expect(r).toMatchObject({ ok: true, kind: "ask", exam: null });
    if (r.ok) expect(r.say).toBe("I couldn't find your next Statistical Analysis exam in D2L. What does it cover?");
    expect([f.written.length, f.notes.length, f.docs.length]).toEqual([0, 0, 0]);
    if (r.ok) expect(r.say).not.toMatch(/\b(Dec|Jan|chapter \d)/i);
  });
  it("exam found but D2L doesn't say what it covers: says the exam, asks which chapters, invents none", async () => {
    const f = fake({ syllabus: async () => null });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    expect(r).toMatchObject({ ok: true, kind: "ask" });
    if (r.ok) expect(r.say).toBe("Your next Statistical Analysis exam is Exam 2 on Dec 10. I couldn't find what it covers. Which chapters?");
    expect(f.written).toHaveLength(0);
  });
  it("the student says what it covers: built for that range, and the exam line claims no chapters D2L didn't give", async () => {
    const f = fake({ syllabus: async () => null });
    const r = await buildClassGuide(`${ASK} covering chapters 7 and 8`, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect(f.read).toEqual(["CH07 Sampling Distributions slides", "CH08 Confidence Intervals slides"]);
    expect(r.say).toContain("Your next Statistical Analysis exam is Exam 2 on Dec 10.");
  });
  it("D2L unreachable: asks, never guesses", async () => {
    const f = fake({ d2l: false });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    expect(r).toMatchObject({ ok: true, kind: "ask", exam: null });
  });
  it("a D2L call that fails doesn't sink the guide", async () => {
    const f = fake({ quizzes: async () => Promise.reject(new Error("403")), homework: async () => Promise.reject(new Error("slow")) });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    expect(r).toMatchObject({ ok: true, kind: "built" });
  });
});

describe("review fixes: only real material, only real exams, one bounded call", () => {
  it("a file that is not real words (a spreadsheet or picture read as text) is never sent or cited", async () => {
    const junk = "PK\u0003\u0004\u0014\u0000\u0006\u0000\b\u0000\u0000\u0000!\u0000\ufffd\ufffd\ufffd\ufffd xl/workbook.xml \ufffd\ufffd\u0001\u0002\ufffd\ufffd\ufffd".repeat(20);
    const f = fake({ readTopic: async (t) => (t.Title.startsWith("CH07") ? { text: junk } : t.Title.startsWith("CH08") ? { text: "p-hat plus or minus z times the standard error." } : null) });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect(r.sources).toEqual(["CH08 Confidence Intervals slides", "Syllabus INSC 20153"]);
    expect(f.written[0].material.files.map((x) => x.name)).toEqual(["CH08 Confidence Intervals slides"]);
  });
  it("calendar items that only sound like exams are not exams", () => {
    const none = { quizzes: [], syllabus: "", announcements: [], now: NOW };
    expect(findNextExam({ ...none, calendar: [{ title: "Final Paper due", end: iso(12, 9) }] })).toBeNull();
    expect(findNextExam({ ...none, calendar: [{ title: "Lab 9: paired t test", end: iso(12, 8) }] })).toBeNull();
    for (const t of ["Final Project", "Exam 2 review session", "Homework 8: hypothesis tests", "Test statistic worksheet", "Practice Exam 2", "Quiz 9"]) expect(isExam(t), t).toBe(false);
    for (const t of ["Exam 2", "Midterm", "Final Exam", "Test 3", "Unit Test", "Chapter 6-8 Exam"]) expect(isExam(t), t).toBe(true);
    expect(isExam("Quiz 9", true)).toBe(true);
    // and the real exam is still found behind them
    expect(findNextExam({ ...none, calendar: [{ title: "Final Paper due", end: iso(12, 9) }, { title: "Exam 2", end: iso(12, 10) }] })?.name).toBe("Exam 2");
  });
  it("re-review 7: more real exam names, and still no papers, labs or t tests", () => {
    for (const t of ["Chapter 6 test", "Unit 3 Test", "Chapters 6-8 test", "Lab Practical Exam", "Lab exam", "Lab Practical", "Practical", "FINAL", "Midterm", "final"]) expect(isExam(t), t).toBe(true);
    for (const t of ["Final Paper due", "Final Project", "Final Essay", "Lab 9: paired t test", "Lab 4", "Lab report: practical write-up", "Practice final", "One-sample t test homework", "Finalize group topic", "Midterm reflection essay"]) expect(isExam(t), t).toBe(false);
    // "Final" or "Midterm" inside a longer name only when D2L itself files the item as an exam or quiz
    expect(isExam("Final - Part 1 (online)")).toBe(false);
    expect(isExam("Final - Part 1 (online)", false, true)).toBe(true);
    expect(isExam("Final Paper due", false, true)).toBe(false);
    const none = { syllabus: "", announcements: [], now: NOW };
    expect(findNextExam({ ...none, calendar: [], quizzes: [{ name: "Midterm - Part 1", due: iso(12, 9) }] })?.name).toBe("Midterm");
    expect(findNextExam({ ...none, quizzes: [], calendar: [{ title: "FINAL", end: iso(12, 17) }] })?.name).toBe("Final");
    expect(findNextExam({ ...none, quizzes: [], calendar: [{ title: "Lab Practical Exam", end: iso(12, 11) }] })?.name).toBe("Lab Practical Exam");
    expect(findNextExam({ ...none, quizzes: [], calendar: [{ title: "Chapter 6 test", end: iso(12, 11) }] })).toMatchObject({ name: "Chapter 6 Test", units: [6] });
    expect(findNextExam({ ...none, quizzes: [], calendar: [{ title: "Lab 9: paired t test", end: iso(12, 8), kind: "exam" }] })).toBeNull();
  });
  it("re-review 6: one folder name for a class everywhere, even with a slash in it", async () => {
    expect(folderName("Calculus I/II: Honors")).toBe("Calculus I II Honors");
    expect(folderName("  Statistical   Analysis ")).toBe("Statistical Analysis");
    expect(folderName("")).toBe("General");
    const f = fake();
    await buildClassGuide(ASK, { id: "c", name: "Calculus I/II: Honors" }, f.deps);
    expect(f.docs[0].folders).toEqual([GUIDE_FOLDER, folderName("Calculus I/II: Honors")]);
  });
  it("a paper due next week never becomes 'your next exam': Milo asks", async () => {
    const f = fake({ calendar: async () => [{ title: "Final Paper due", end: iso(12, 9) }, { title: "Lab 9: paired t test", end: iso(12, 8) }], syllabus: async () => null });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    expect(r).toMatchObject({ ok: true, kind: "ask", exam: null });
  });
  it("PDFs: at most 2, 40 pages in all; one left out is not cited; the size sent is logged", async () => {
    const { PDFDocument } = await import("pdf-lib");
    const pdf = async (pages: number) => {
      const d = await PDFDocument.create();
      for (let i = 0; i < pages; i++) d.addPage([200, 200]);
      return Buffer.from(await d.save()).toString("base64");
    };
    const big = await pdf(30);
    const f = fake({ readTopic: async () => ({ pdf: big }) });
    const told: unknown[] = [];
    f.deps.big = (n, run) => (told.push(n, f.written.length), run());
    const r = await buildClassGuide(ASK, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect(told).toEqual([40, 0]); // (the big job is told how many pages go along, and begins with the writing)
    const sent = f.written[0].material.pdfs;
    expect(sent.map((p) => p.name)).toEqual(["CH06 Normal Distribution slides", "CH07 Sampling Distributions slides"]);
    let pages = 0;
    for (const p of sent) pages += (await PDFDocument.load(Buffer.from(p.b64, "base64"))).getPageCount();
    expect(pages).toBe(40);
    expect(r.sources).not.toContain("CH08 Confidence Intervals slides");
    expect(f.logs.find((l) => l.ev === "sent")!.data).toMatchObject({ pdfs: 2, pdfPages: 40, pdfsLeftOut: 1 });
  });
  it("all the file text together stays under the budget", async () => {
    const many: Topic[] = Array.from({ length: 8 }, (_, i) => ({ Title: `CH06 part ${i + 1}`, Url: `/c/${i}.html`, path: "Unit 3" }));
    const f = fake({ topics: async () => many, readTopic: async () => ({ text: "The normal distribution is symmetric. ".repeat(600) }) });
    await buildClassGuide(ASK, STAT, f.deps);
    const chars = f.written[0].material.files.reduce((n, x) => n + x.text.length, 0);
    expect(chars).toBeLessThanOrEqual(TEXT_BUDGET);
    expect(f.logs.find((l) => l.ev === "sent")!.data.textChars).toBe(chars);
  });
  it("in Docs but not in its folder (an older Google sign-in): saved anyway, with a reconnect to offer", async () => {
    const f = fake();
    f.deps.google.create = async () => ({ url: "https://docs.google.com/document/d/FAKE/edit", filed: false });
    const r = await buildClassGuide(ASK, STAT, f.deps);
    if (!r.ok || r.kind !== "built") throw new Error("not built");
    expect([r.reconnect, r.connect, r.docUrl]).toEqual([true, false, "https://docs.google.com/document/d/FAKE/edit"]);
    expect(f.notes[0].doc).toBe(r.docUrl);
    expect(r.say).toContain("Connect Google again");
  });
  it("a book guide tagged by the book router never reaches the class builder", () => {
    expect(wantsClassGuide("make me a study guide (about: Citizen: An American Lyric)")).toBe(false);
    expect(wantsClassGuide("make a study guide for chapters 6 to 8 (about: Hamlet)")).toBe(false);
  });
});

describe("finding the exam", () => {
  const none = { calendar: [], quizzes: [], syllabus: "", announcements: [], now: NOW };
  it("the next one, not a past one or a quiz", () => {
    const e = findNextExam({ ...none, calendar: [{ title: "Exam 1", end: iso(10, 8) }, { title: "Quiz 9", end: iso(12, 5) }, { title: "Exam 2", end: iso(12, 10) }, { title: "Final Exam", end: iso(12, 17) }], syllabus: SYLLABUS });
    expect(e).toMatchObject({ name: "Exam 2", units: [6, 7, 8], unitWord: "chapter", from: "calendar" });
  });
  it("from the syllabus alone, with its date", () => {
    const e = findNextExam({ ...none, syllabus: SYLLABUS })!;
    expect([e.name, e.units, e.from]).toEqual(["Exam 2", [6, 7, 8], "syllabus"]);
    expect(new Date(e.date!).getDate()).toBe(10);
  });
  it("a D2L quiz named like an exam, with what the professor says it covers", () => {
    const e = findNextExam({ ...none, quizzes: [{ name: "Midterm 2", due: iso(12, 9), about: "Covers modules 4 to 6." }] });
    expect(e).toMatchObject({ name: "Midterm 2", units: [4, 5, 6], unitWord: "module", from: "quiz" });
  });
  it("nothing upcoming: null (never a guess)", () => {
    expect(findNextExam({ ...none, calendar: [{ title: "Exam 1", end: iso(10, 8) }], syllabus: "Exam 1: Oct 8, Chapters 1-5" })).toBeNull();
    expect(findNextExam(none)).toBeNull();
  });
  it("no chapters anywhere: the exam with empty units", () => {
    expect(findNextExam({ ...none, calendar: [{ title: "Exam 2", end: iso(12, 10) }] })).toMatchObject({ name: "Exam 2", units: [] });
  });
});

describe("the small pieces", () => {
  it("wantsClassGuide: a guide for a class or exam, not the screen, a book, or a question", () => {
    for (const s of [ASK, "Would you make me a study guide for my next exam and stats?", "i need a review sheet for the geology final", "make a study guide for chapters 6 to 8"]) expect(wantsClassGuide(s), s).toBe(true);
    for (const s of ["make notes on this page", "make a study guide from this pdf", "what's on my study guide", "open my study guide", "make me a study guide for the book Citizen", "add to my notes: exam 3 is Nov 25"]) expect(wantsClassGuide(s), s).toBe(false);
  });
  it("coverage and its label", () => {
    expect(coverage("Chapters 6-8")).toEqual({ word: "chapter", units: [6, 7, 8] });
    expect(coverage("ch. 6, 7 and 9")).toEqual({ word: "chapter", units: [6, 7, 9] });
    expect(coverage("covers modules 3 through 5")).toEqual({ word: "module", units: [3, 4, 5] });
    expect(coverage("CH08 Confidence Intervals")?.units).toEqual([8]);
    expect(coverage("the exam is hard")).toBeNull();
    expect(unitsLabel("chapter", [6, 7, 8])).toBe("chapters 6 to 8");
    expect(unitsLabel("chapter", [6, 9])).toBe("chapters 6 and 9");
    expect(unitsLabel("", [7])).toBe("chapter 7");
  });
  it("dates in a syllabus line", () => {
    expect(new Date(dateIn("Exam 2: Dec 10", NOW)!).getMonth()).toBe(11);
    expect(new Date(dateIn("Final 12/17", NOW)!).getDate()).toBe(17);
    expect(new Date(dateIn("Exam 1: January 20th", NOW)!).getFullYear()).toBe(2027);
    expect(dateIn("Exam 2 covers a lot", NOW)).toBeNull();
  });
  it("examLine says only what was found", () => {
    expect(examLine("Statistical Analysis", { name: "Exam 2", date: iso(12, 10), unitWord: "chapter", units: [6, 7, 8], from: "calendar" })).toBe("Your next Statistical Analysis exam is Exam 2 on Dec 10, chapters 6 to 8.");
    expect(examLine("Statistical Analysis", { name: "Exam 2", date: null, unitWord: "", units: [], from: "syllabus" })).toBe("Your next Statistical Analysis exam is Exam 2.");
  });
  it("pickFiles: the range in order, never housekeeping", () => {
    expect(pickFiles(TOPICS, [6, 7, 8]).map((t) => t.Title.slice(0, 4))).toEqual(["CH06", "CH07", "CH08"]);
    expect(pickFiles([{ Title: "Lecture slides", Url: "/a.pdf", path: "Chapter 7" }, { Title: "Lecture slides", Url: "/b.pdf", path: "Chapter 2" }], [7])).toHaveLength(1);
    expect(pickFiles(TOPICS, [], true).some((t) => /syllabus/i.test(t.Title))).toBe(false);
  });
  it("guideBody: no sources means no Sources line", () => {
    expect(guideBody({ examLine: "", sections: [{ topic: "A", points: ["b"] }], sources: [], className: "Stats" })).not.toMatch(/Sources/);
    expect(guideBody({ examLine: "", sections: [{ topic: "A", points: ["b"] }], sources: ["x.pdf"], className: "Stats" })).toMatch(/Sources: x\.pdf$/);
  });
  it("docRequests: plain text plus styles at the right places", () => {
    const d = docRequests("T", "Line\n\n## Head\n- one\n- two\nSources: x");
    expect(d.text).toBe("T\nLine\n\nHead\none\ntwo\nSources: x\n");
    const at = (s: string) => 1 + d.text.indexOf(s);
    expect(d.requests).toContainEqual({ updateParagraphStyle: { range: { startIndex: at("Head"), endIndex: at("Head") + 5 }, paragraphStyle: { namedStyleType: "HEADING_2" }, fields: "namedStyleType" } });
    expect(d.requests).toContainEqual({ createParagraphBullets: { range: { startIndex: at("one"), endIndex: at("two") + 4 }, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } });
  });
});

describe("a guide about one problem of the homework (Dec 25: it made one for Exam 2)", () => {
  const SAID = "Create me a study guide based on problem sixteen in my homework";
  const focus = { name: "problem 16", asks: ["16a: state the hypotheses", "16b: find the p-value"], title: "CH08TwoGroupsHomework" };
  it("about that problem and its chapter; no exam, and never somebody's answers", async () => {
    const seen: unknown[] = [], f = fake({ focus: async () => focus, topics: async () => [...TOPICS, { Title: "CH08 Homework Answers", Url: "/content/a.docx", path: "Unit 3" }] });
    const write = f.deps.write;
    f.deps.write = async (q) => (seen.push(q.focus, q.exam, q.covers), write(q));
    const r = await buildClassGuide(SAID, STAT, f.deps);
    expect(seen).toEqual([focus, null, "problem 16 (chapter 8)"]);
    expect(f.read).toEqual(["CH08 Confidence Intervals slides"]);
    expect(r).toMatchObject({ ok: true, kind: "built", title: "Statistical Analysis: problem 16 study guide", exam: null });
    expect((r as { say: string }).say).toMatch(/^This one is about problem 16 \(chapter 8\) on your homework\./);
  });
  it("the homework is not open, or no such problem: he says so and builds nothing", async () => {
    for (const [got, says] of [[null, /can't see that Statistical Analysis homework/], [{ ask: "I see problems 1 and 2. Which one do you want?" }, /^I see problems/]] as const) {
      const f = fake({ focus: async () => got as never }), r = await buildClassGuide(SAID, STAT, f.deps);
      expect(r).toMatchObject({ kind: "ask", say: expect.stringMatching(says) });
      expect(f.written).toEqual([]);
    }
  });
  it("an exam guide is as ever", async () => {
    const f = fake({ focus: async () => { throw new Error("asked"); } });
    expect(await buildClassGuide(ASK, STAT, f.deps)).toMatchObject({ kind: "built", title: "Statistical Analysis: Exam 2 study guide" });
    for (const s of ["make a study guide with practice questions", "study guide for exam 2 chapters 6 to 8", "a study guide for my next stats exam", "study guide with 10 questions", "study guide for exam 2 problems one through ten", "study guide for chapter 4 problems 1 to 10", "study guide for the first question on the midterm", "make a study guide with questions 10 to 20 from the exam review"]) expect(aboutProblem(s), s).toBe(false);
    for (const s of [SAID, "make a study guide for question 4", "study guide on number 16 of my homework", "a study guide for the last problem", "study guide for problem 3 on my chapter 8 homework"]) expect(aboutProblem(s), s).toBe(true);
  });
});
