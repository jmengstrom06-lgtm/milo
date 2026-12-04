// A class study guide, built against a fake D2L and a fake Google Docs. $0: the writer is a recorded answer.
// Dec 4 2026 (log 18:35:53): "make me a study guide for my next exam in stats" read nothing from the class and
// was kept only in Milo's notes.
import { describe, it, expect } from "vitest";
import { buildClassGuide, coverage, dateIn, docRequests, examLine, findNextExam, guideBody, GUIDE_FOLDER, pickFiles, unitsLabel, wantsClassGuide, type GuideDeps, type GuideMaterial, type Topic } from "../src/main/classGuide";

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
    const f = fake({ readTopic: async (t) => (t.Title.startsWith("CH07") ? { text: "Standard error." } : null), syllabus: async () => ({ title: "Syllabus", text: "Exam 2: Dec 10, Chapters 6-8" }) });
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
