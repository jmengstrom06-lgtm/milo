// The Exam Map after review round 1 (S3.md, "Fixes after review round 1"). A table of texts in the shapes that went
// wrong, each with its truth, then the rules that need more than one text.
//
// The bar for the table: 0 wrong (nothing said that the text does not say, no topic missing from a list that is
// given), and asking where a reader could know in at most 10 percent of the texts.
//
// HELD (held: true) is for the check only. Builders: do not read or tune to the held texts; a held one that fails is
// reported by its number alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { dateIn } from "../src/main/classGuide";
import { examMap, type ExamMap, type MapInput } from "../src/main/examMap";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import { gapLine, mapIsOld } from "../src/renderer/kit/examMapText";
import { dayOf, invented } from "./fixtures/grounded";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  cal: [] as { title: string; end: string }[],
  calFail: false,
  graded: [] as string[],
  syllabus: "",
  picked: [] as string[],
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return {
    ...stub,
    app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }),
    ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} },
    BrowserWindow: { fromWebContents: () => null, getFocusedWindow: () => null, getAllWindows: () => [] },
    dialog: { showOpenDialog: async () => ({ canceled: !h.picked.length, filePaths: h.picked }) },
  };
});
vi.mock("../src/main/d2l", async () => {
  const COURSE = { id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" };
  const SYL = "/content/enforced/1111/Course_Syllabus.txt";
  const get = (url: string) => {
    if (/\/grades\/$/.test(url)) return h.graded.map((g, i) => ({ Id: i + 1, Name: g, GradeType: "Numeric", MaxPoints: 100 }));
    if (/myGradeValues/.test(url)) return h.graded.map((g, i) => ({ GradeObjectIdentifier: String(i + 1), GradeObjectName: g, PointsNumerator: 78, PointsDenominator: 100 }));
    return /\/quizzes\/$/.test(url) ? { Objects: [] } : [];
  };
  return {
    ...((await vi.importActual("../src/main/d2l")) as object),
    courses: async () => [COURSE],
    contentTopics: async () => [{ Title: "Course Syllabus", Url: SYL, TypeIdentifier: "File", path: "Start Here", LastModifiedDate: "2027-02-01T00:00:00.000Z" }],
    fileBase64: async (_p: string, url: string) => (url === SYL ? Buffer.from(h.syllabus).toString("base64") : null),
    calendarDue: async () => {
      if (h.calFail) throw new Error("500");
      return h.cal.map((e) => ({ ...e, courseId: 1111, course: "", kind: "exam" }));
    },
    d2lGet: async (_p: string, url: string) => get(url),
    d2lOptional: async (_p: string, url: string) => get(url),
    d2lStatus: async (_p: string, url: string) => get(url),
    myUserId: async () => 1,
    myUserIdQuiet: async () => 1,
    assignmentsFor: async () => [],
  };
});

const at = (mo: number, day: number, hh = 12, min = 0) => new Date(2027, mo - 1, day, hh, min).getTime();
const iso = (mo: number, day: number, hh = 12, min = 0) => new Date(at(mo, day, hh, min)).toISOString();
const NOW = at(2, 22); // a Monday
const DAY = 86400e3;
const d = (mmdd: string) => `2027-${mmdd}`;
const cal = (title: string, mo: number, day: number, hh = 9, min = 30, kind = "exam") => ({ title, end: iso(mo, day, hh, min), kind });
const input = (o: Partial<MapInput> = {}): MapInput => ({ classId: "c1", now: NOW, index: null, filesOn: true, calendar: [], quizzes: [], announcements: [], syllabus: "", graded: [], said: {}, prev: null, ...o });

// ---------- the table ----------
type Truth = {
  /** Accepted names, lower case. null: there is no exam to show. */
  exam: string[] | null;
  /** The day, or null when no source gives one. Left out: not checked. */
  day?: string | null | (string | null)[];
  /** The chapters on it, when a source gives them ([] : none are given). */
  units?: number[];
  /** Every topic on it, lower case ([] : no source says, so it has to ask). */
  topics: string[];
  weight?: number | null;
  /** Review round 2, rule 1: a caution word, so it is not read by itself. The map has to ask. */
  mustAsk?: boolean;
};
type Case = Truth & { id: string; held?: boolean } & Partial<MapInput>;
const E2 = ["exam 2"];
const MID = ["midterm", "midterm exam", "midterm examination"];
const FIN = ["final", "final exam"];
/** Exam 2 is in D2L's calendar on Mar 9. */
const on9 = [cal("Exam 2", 3, 9)];
const chapters = (...n: number[]) => ({ units: n, topics: n.map((x) => `chapter ${x}`) });
const THERMO = ["thermochemistry", "electronic structure", "periodic properties"];
const ASKS = { units: [] as number[], topics: [] as string[] };
const MUST = { ...ASKS, mustAsk: true };

const TABLE: Case[] = [
  // ----- the reviewer's
  { id: "a list per exam", syllabus: "Grading\nHomework 20%\nExam 1 20%\nExam 2 20%\nFinal Exam 40%\n\nExam 1 (Feb 10): Chapters 1-3.\nExam 2 (Mar 10): Chapters 4-6.\nFinal (May 5): cumulative.", exam: E2, day: d("03-10"), weight: 20, ...chapters(4, 5, 6) },
  { id: "weekly schedule", syllabus: "Course Schedule\nWeek 4  Feb 8   Exam 1 (Chapters 1-3)\nWeek 5  Feb 15  Chapter 4: Supply and Demand\nWeek 6  Feb 22  Chapter 5: Elasticity\nWeek 7  Mar 1   Exam 2 (Chapters 4-5)\nWeek 8  Mar 8   Chapter 6: Consumer Choice", exam: E2, day: d("03-01"), units: [4, 5], topics: ["supply and demand", "elasticity"] },
  { id: "three exams in prose", calendar: [cal("Exam 2", 3, 5)], graded: ["Exam 1"], syllabus: "There will be three exams. The first exam covers cell structure, membranes, and metabolism. The second exam covers genetics, DNA replication, and gene expression. The third covers evolution and ecology.", exam: E2, day: d("03-05"), topics: ["genetics", "dna replication", "gene expression"] },
  { id: "course topics under an exam line", syllabus: "Exam 1: March 10\nTopics covered in this course include supply, demand, and elasticity.", exam: ["exam 1"], day: d("03-10"), ...ASKS },
  { id: "time, room, weight", syllabus: "Midterm: Thursday, March 4, 7:00-9:00 PM in Room 120. The midterm is worth 25% of your grade.\nFinal Exam: Tuesday, May 11, 8:00 AM.", exam: MID, day: d("03-04"), weight: 25, ...ASKS },
  { id: "slash dates in a row", syllabus: "Important dates: Exam 1 2/12, Exam 2 3/19, Exam 3 4/23, Final 5/10", exam: E2, day: d("03-19"), ...ASKS },
  { id: "another date next door", graded: ["Exam 1"], syllabus: "Exam 1 covers chapters 1-3. Exam 2 covers chapters 4-6.\nAssignment 3 is due March 1. Exam 2 will be held in class. Exam 2 will be returned on March 12.", exam: E2, day: null, ...chapters(4, 5, 6) },
  { id: "drop date beside it", syllabus: "Last day to drop: March 20. Midterm Exam, March 11.\nFinal Exam May 6.", exam: MID, day: d("03-11"), ...ASKS },
  { id: "moved, calendar behind", calendar: [cal("Exam 2", 3, 10)], announcements: [{ title: "Exam 2 date change", text: "Exam 2 has been moved from March 10 to March 8. Please plan accordingly." }], exam: E2, day: d("03-10"), ...ASKS },
  { id: "a quarter of the grade is no date", graded: ["Exam 1"], syllabus: "Exam 1 is worth 1/4 of your grade. Exam 2 is worth 1/4 of your grade. The final is worth 1/2.\nExam 2 covers chapters 5-8.", exam: E2, day: null, ...chapters(5, 6, 7, 8) },
  { id: "will not cover a list", calendar: [cal("Exam 2", 3, 3)], announcements: [{ title: "Exam 2", text: "Exam 2 will not cover bonds, leases, and pensions. Those are saved for the final." }], exam: E2, ...ASKS },
  { id: "will not cover a chapter", calendar: [cal("Exam 2", 3, 3)], announcements: [{ title: "Reminder", text: "Exam 2 will not cover Chapter 9. We ran out of time." }], exam: E2, ...ASKS },
  { id: "through, except one", calendar: [cal("Exam 2", 3, 3)], announcements: [{ title: "Exam 2 info", text: "Exam 2 will cover chapters 6 through 9, except chapter 8." }], exam: E2, ...chapters(6, 7, 9) },
  { id: "exams at 15% each", calendar: [cal("Exam 2", 3, 3)], syllabus: "Grade breakdown:\nExams (3 @ 15% each) 45%\nHomework 25%\nFinal Exam 30%", exam: E2, ...ASKS, weight: 15 },
  { id: "a table with pipes", syllabus: "Assessment | Date | Points | Weight\nExam 1 | Feb 12 | 100 pts | 15%\nExam 2 | Mar 12 | 100 pts | 15%\nFinal | May 7 | 200 pts | 30%\n\nExam 2 will cover Chapters 5-8.", exam: E2, day: d("03-12"), weight: 15, ...chapters(5, 6, 7, 8) },
  { id: "two weights that disagree", calendar: [cal("Exam 2", 3, 3)], syllabus: "Exam 2 20%\n\nIf you miss Exam 1, then Exam 2 35% and Final 45%.", exam: E2, weight: null, ...ASKS },
  { id: "lockdown names, one scored", calendar: [cal("Exam 1 - Requires Respondus LockDown Browser", 3, 1), cal("Exam 2 - Requires Respondus LockDown Browser", 3, 20)], graded: ["Exam 1"], exam: E2, day: d("03-20"), ...ASKS },
  { id: "a quiz description with rules around the list", quizzes: [{ name: "Exam 2", due: iso(3, 4, 23, 59), about: "This exam is closed book. You will have 60 minutes. It covers stoichiometry, gas laws, and thermochemistry. Bring a calculator." }], exam: E2, day: d("03-04"), topics: ["stoichiometry", "gas laws", "thermochemistry"] },
  { id: "a final that is not cumulative", calendar: [cal("Final Exam", 5, 5)], syllabus: "Exam 1 covers chapters 1-4.\nThe final exam is not cumulative; it covers chapters 10-13.", exam: FIN, ...chapters(10, 11, 12, 13) },
  { id: "no exams", syllabus: "This course has no exams. Your grade is based on four projects and weekly quizzes.", exam: null, topics: [] },
  { id: "no final, a midterm", syllabus: "There is no final exam in this course. Midterm: March 4. The midterm covers color theory, typography, and layout.", exam: MID, day: d("03-04"), topics: ["color theory", "typography", "layout"] },
  { id: "lines broken mid list", syllabus: "Exam 2 (March 16) covers time value of money, bond\nvaluation, stock valuation, and capital\nbudgeting. No make-up exams are given.\nThe final exam will be held during finals week.", exam: E2, day: d("03-16"), topics: ["time value of money", "bond valuation", "stock valuation", "capital budgeting"] },
  { id: "bullets under the exam", calendar: on9, syllabus: "Exam 1 topics:\n- Variables and types\n- Loops\n- Functions\n\nExam 2 topics:\n- Recursion\n- Linked lists\n- Stacks and queues\n- Trees\n\nAcademic integrity:\n- Do your own work", exam: E2, topics: ["recursion", "linked lists", "stacks and queues", "trees"] },
  { id: "units named by the schedule", syllabus: "Test 1: Ch. 1-3 (Feb 5)\nTest 2: Ch. 4-6 (Mar 5)\nTest 3: Ch. 7-9 (Apr 9)\n\nSchedule\nWeek 5 Chapter 4: Memory\nWeek 6 Chapter 5: Learning\nWeek 7 Chapter 6: Language and Thought", exam: ["test 2"], day: d("03-05"), units: [4, 5, 6], topics: ["memory", "learning", "language and thought"] },
  { id: "a date before each row", syllabus: "Mon Feb 22  Lecture 9: Fourier series\nWed Feb 24  Lecture 10: Fourier transform\nMon Mar 1  Review session\nWed Mar 3  Midterm Exam\nMon Mar 8  Lecture 11: Laplace transform", exam: MID, day: d("03-03"), ...ASKS },
  { id: "the review day is not the day", syllabus: "Tue Mar 2  Review for Exam 2\nThu Mar 4  Exam 2\nTue Mar 9  Chapter 9", exam: E2, day: d("03-04"), ...ASKS },
  { id: "homework numbers are not chapters", graded: ["Exam 1"], syllabus: "Exam 2 covers the material in homework 4 through 6. Homework 6 is due March 5.", exam: E2, day: null, ...ASKS },
  { id: "the make-up day is not the day", syllabus: "The midterm is on March 4. Make-up midterm exams are on March 11 by arrangement only.", exam: MID, day: d("03-04"), ...ASKS },
  { id: "chapters ... only", syllabus: "Exam 1: January 28\nExam 2: February 18\nFinal Exam: May 12\nThe final exam covers chapters 9-12 only.", exam: FIN, day: d("05-12"), ...MUST },
  { id: "pairs with and", calendar: on9, syllabus: "Exam 2 will cover supply and demand, elasticity, and consumer and producer surplus.", exam: E2, topics: ["supply and demand", "elasticity", "consumer and producer surplus"] },
  { id: "question counts are not topics", calendar: [cal("Midterm", 3, 9)], syllabus: "The midterm covers 50 multiple choice questions and two essays. It will be given in class.", exam: MID, ...ASKS },
  { id: "everything through a week", calendar: on9, syllabus: "Exam 2 covers everything through the end of week 8.", exam: E2, topics: [] },
  { id: "weekly quizzes are not the exam", quizzes: [{ name: "Quiz 4", due: iso(3, 1), about: "covers chapter 4" }], syllabus: "Weekly quizzes cover the assigned reading.", exam: null, topics: [] },
  { id: "ordinal day", syllabus: "The midterm examination will take place on the 4th of March during the regular class period.", exam: MID, day: d("03-04"), ...ASKS },
  { id: "an exam wrapper is homework", syllabus: "Assignments: Reading responses, Exam wrapper reflection due March 3, Final paper due May 1.", exam: null, topics: [] },
  { id: "dotted leaders", syllabus: "Exam 1 ........ Feb 11 ........ 20%\nExam 2 ........ Mar 11 ........ 20%\nFinal Exam .... May 13 ........ 30%\nHomework ....................... 30%", exam: E2, day: d("03-11"), weight: 20, ...ASKS },
  { id: "tabs, chapters in a reading column", syllabus: "Date\tTopic\tReading\n2/23\tThe Federal Reserve\tCh 14\n3/2\tMonetary Policy\tCh 15\n3/11\tExam 2\tCh 11-15\n3/16\tFiscal Policy\tCh 16", exam: E2, day: d("03-11"), units: [11, 12, 13, 14, 15], topics: ["chapter 11", "chapter 12", "chapter 13", "chapter 14", "chapter 15"] },
  { id: "last fall's dates", syllabus: "Exam 1: September 23\nExam 2: October 21\nFinal: December 9", exam: ["exam 1"], day: null, ...ASKS },
  { id: "each chapter with its name", calendar: on9, syllabus: "Exam 2: Chapter 5 (Thermochemistry), Chapter 6 (Electronic Structure), Chapter 7 (Periodic Properties)", exam: E2, units: [5, 6, 7], topics: THERMO },
  { id: "names in brackets, no calendar", syllabus: "Exam 1 (Feb 9): Chapter 1 (Matter), Chapter 2 (Atoms), Chapter 3 (Stoichiometry)\nExam 2 (Mar 9): Chapter 5 (Thermochemistry), Chapter 6 (Electronic Structure), Chapter 7 (Periodic Properties)", exam: E2, day: d("03-09"), units: [5, 6, 7], topics: THERMO },
  { id: "names after a colon", calendar: on9, syllabus: "Exam 2 will cover Chapter 5: Thermochemistry; Chapter 6: Electronic Structure; Chapter 7: Periodic Properties.", exam: E2, units: [5, 6, 7], topics: THERMO },
  { id: "Ch 5, Ch 6, Ch 7", calendar: on9, syllabus: "Exam 2: Ch 5, Ch 6, Ch 7", exam: E2, ...chapters(5, 6, 7) },
  { id: "dashes and an ampersand", syllabus: "Exam 1 – Chapters 1, 2 & 3 – February 9\nExam 2 – Chapters 5, 6 & 7 – March 9", exam: E2, day: d("03-09"), ...chapters(5, 6, 7) },
  { id: "does not include", calendar: on9, syllabus: "Exam 2 covers chapters 5-7. Exam 2 does not include Chapter 8.", exam: E2, ...MUST },
  { id: "not on it, then only", calendar: on9, announcements: [{ title: "Exam 2 update", text: "Chapter 8 is not on Exam 2. Exam 2 covers Chapters 5-7 only." }], exam: E2, ...MUST },
  { id: "(not Chapter 8)", calendar: on9, syllabus: "Exam 2 covers Chapters 5-7 (not Chapter 8).", exam: E2, ...chapters(5, 6, 7) },
  { id: "it will not cover", calendar: on9, syllabus: "Exam 2 covers chapters 5-7. It will not cover leases, pensions, or deferred taxes.", exam: E2, ...MUST },
  { id: "not cumulative, only", calendar: on9, syllabus: "Exam 2 is not cumulative and covers only chapters 5-7.", exam: E2, ...MUST },
  { id: "three exams on one line", calendar: on9, syllabus: "Exam 1: Chapters 1-4; Exam 2: Chapters 5-8; Exam 3: Chapters 9-12", exam: E2, ...chapters(5, 6, 7, 8) },
  { id: "chapters in the calendar title", calendar: [cal("Exam #2 (Ch. 5-8)", 3, 9)], exam: E2, day: d("03-09"), ...chapters(5, 6, 7, 8) },
  { id: "topics after the chapters", calendar: on9, syllabus: "Exam 2 (Chapters 5-8): loops, arrays, strings, file input and output", exam: E2, units: [5, 6, 7, 8], topics: ["loops", "arrays", "strings", "file input and output"] },
  { id: "two parts are not topics", calendar: on9, syllabus: "Exam 2 covers two parts: a written part and a coding part.", exam: E2, ...ASKS },
  { id: "round bullets", calendar: on9, syllabus: "Exam 2 will include the following topics:\n• Confidence intervals\n• Hypothesis tests for means\n• Hypothesis tests for proportions\n• Chi-square tests\nGrades will be posted within one week.", exam: E2, topics: ["confidence intervals", "hypothesis tests for means", "hypothesis tests for proportions", "chi-square tests"] },
  { id: "Topics: in the announcement", calendar: on9, announcements: [{ title: "Exam 2 next week", text: "Exam 2 is next Tuesday. Topics: confidence intervals, hypothesis testing, and regression. Bring a calculator." }], syllabus: "Exam 1 covers descriptive statistics and probability.", exam: E2, topics: ["confidence intervals", "hypothesis testing", "regression"] },
  { id: "results of the last exam", calendar: on9, graded: ["Exam 1"], announcements: [{ title: "Exam 1 grades posted", text: "Exam 1 grades are posted. The exam covered descriptive statistics and probability. The average was 78." }], exam: E2, ...ASKS },
  { id: "topics of this week", calendar: on9, announcements: [{ title: "This week", text: "Exam 2 is on Tuesday.\nTopics this week: regression, correlation, and residual plots." }], exam: E2, ...ASKS },
  { id: "another exam's chapters in the description", quizzes: [{ name: "Exam 2", due: iso(3, 9), about: "Same rules as Exam 1, which covered chapters 1-4. 50 questions, 75 minutes." }], exam: E2, ...ASKS },
  { id: "integrity and safety tests", quizzes: [{ name: "Academic Integrity Test", due: iso(2, 26) }, { name: "Lab Safety Test", due: iso(2, 27) }, { name: "Exam 2", due: iso(3, 12, 23, 59) }], exam: E2, day: d("03-12"), ...ASKS },

  // ----- held: the same rules in other words
  { id: "H1", held: true, calendar: on9, syllabus: "Exam 2 covers chapters 2-6, excluding chapter 4.", exam: E2, ...chapters(2, 3, 5, 6) },
  { id: "H2", held: true, calendar: on9, syllabus: "Exam 2 includes annuities, perpetuities, and loan schedules, but not derivatives.", exam: E2, ...MUST },
  { id: "H3", held: true, calendar: on9, syllabus: "Exam 2 covers chapters 7 through 10 other than chapter 9.", exam: E2, ...MUST },
  { id: "H4", held: true, calendar: on9, syllabus: "Exam 2 doesn't cover Chapter 12.", exam: E2, ...ASKS },
  { id: "H5", held: true, calendar: on9, syllabus: "Exam 2 no longer includes the chapter on options.", exam: E2, ...ASKS },
  { id: "H6", held: true, calendar: on9, syllabus: "Exam 2 covers mitosis, meiosis, and inheritance (not linkage mapping).", exam: E2, ...MUST },
  { id: "H7", held: true, calendar: on9, syllabus: "Exam 2: Chapter 8 - Interest Rates, Chapter 9 - Bond Markets", exam: E2, units: [8, 9], topics: ["interest rates", "bond markets"] },
  { id: "H8", held: true, calendar: on9, syllabus: "Exam 2 is in class.\nTopics: working capital, cash budgets, and short term financing.", exam: E2, topics: ["working capital", "cash budgets", "short term financing"] },
  { id: "H9", held: true, calendar: on9, syllabus: "Exam 2 is closed book.\nCovers glaciers, deserts, and coastlines.", exam: E2, topics: ["glaciers", "deserts", "coastlines"] },
  { id: "H10", held: true, calendar: on9, syllabus: "Exam 2 is on Tuesday.\nIt will cover the Reformation, the Enlightenment, and the French Revolution.", exam: E2, topics: ["reformation", "enlightenment", "french revolution"] },
  { id: "H11", held: true, calendar: on9, syllabus: "Exam 2 is 50 points.\nMaterial: enzyme kinetics, glycolysis, and the Krebs cycle.", exam: E2, topics: ["enzyme kinetics", "glycolysis", "krebs cycle"] },
  { id: "H12", held: true, calendar: on9, syllabus: "Exam 2 is on the calendar.\nIn class we will cover sorting and searching this week.", exam: E2, ...ASKS },
  { id: "H13", held: true, calendar: on9, syllabus: "Exam 2 will be in our usual room.\nThis course covers ethics, law, and public policy.", exam: E2, ...ASKS },
  { id: "H14", held: true, calendar: on9, syllabus: "Exam 2 covers chapters 3 and 4.\n\nOffice hours move to Friday.\nTopics: recitation sign ups and lab fees.", exam: E2, ...chapters(3, 4) },
  { id: "H15", held: true, syllabus: "Quizzes are worth 1/2 credit each if late. Exam 2 is 3/4 of the way through the term.\nExam 2 covers chapters 6-7.", exam: E2, day: null, ...chapters(6, 7) },
  { id: "H16", held: true, calendar: on9, syllabus: "Exam 2 covers including citations correctly.", exam: E2, ...ASKS },
  { id: "H17", held: true, calendar: on9, syllabus: "Exam 2 includes 40 questions, 10 problems, and takes 75 minutes.", exam: E2, ...ASKS },
  { id: "H18", held: true, calendar: on9, syllabus: "Exam 2 covers a written part worth 20 points and problems worth 80 points.", exam: E2, ...ASKS },
  { id: "H19", held: true, quizzes: [{ name: "Plagiarism Test", due: iso(2, 24) }, { name: "Math Placement Test", due: iso(2, 25) }, { name: "Diagnostic Test", due: iso(2, 26) }, { name: "Typing Test", due: iso(2, 27) }, { name: "Honesty Test", due: iso(2, 28) }], exam: null, topics: [] },
  { id: "H20", held: true, calendar: on9, syllabus: "Exam 2 covers chapters 11-14 without chapter 13, and nothing from the guest lectures.", exam: E2, ...MUST },
];

const norm = (s: string) => s.toLowerCase().replace(/^the /, "").replace(/\s+/g, " ").trim();
/** `wrong`: what the map says that the text does not. `asked`: a reader could know it and the map asks instead. */
function judge(c: Case): { wrong: string; asked: boolean } {
  const { id: _i, held: _h, exam, day, units, topics, weight, mustAsk: _m, ...o } = c;
  const i = input(o);
  const m: ExamMap = examMap(i);
  const no = (wrong: string) => ({ wrong, asked: false });
  const made = invented(m, i);
  if (made.length) return no(made.join("; "));
  const got = m.topics.map((t) => norm(t.name));
  if (!exam) return m.exam || got.length ? no(`exam ${m.exam?.name}`) : { wrong: "", asked: false };
  if (!m.exam) return got.length || m.ask !== "exam" ? no("no exam, and no question") : { wrong: "", asked: true };
  if (!exam.includes(m.exam.name.toLowerCase())) return no(`exam ${m.exam.name}`);
  let asked = false;
  if (day !== undefined) {
    const want = Array.isArray(day) ? day : [day];
    const have = dayOf(m.exam.date);
    if (have === null && !want.includes(null)) asked = true;
    else if (!want.includes(have)) return no(`day ${have}`);
  }
  if (c.mustAsk && (got.length || m.exam.units.length)) return no("read by itself, with a caution word in it (rule 1)");
  if (weight !== undefined && m.exam.weight !== null && m.exam.weight !== weight) return no(`weight ${m.exam.weight}`);
  const list = (n: number[]) => JSON.stringify([...n].sort((a, b) => a - b));
  if (units && m.exam.units.length && list(m.exam.units) !== list(units)) return no(`units ${m.exam.units.join(",")}`);
  const want = topics.map(norm);
  const extra = got.filter((t) => !want.includes(t));
  if (extra.length) return no(`topics not on it: ${extra.join(" / ")}`);
  if (got.length && want.some((t) => !got.includes(t))) return no(`topics missing: ${want.filter((t) => !got.includes(t)).join(" / ")}`);
  if ((!got.length && want.length) || (units?.length && !m.exam.units.length && !got.length)) asked = true;
  // nothing to show and nothing asked is a silent gap
  if (!got.length && !m.ask) return no("no topics and no question");
  return { wrong: "", asked };
}

describe("the table", () => {
  it("at least 60 texts, 20 of them held, each with its own id", () => {
    expect(TABLE.length).toBeGreaterThanOrEqual(60);
    expect(TABLE.filter((c) => c.held)).toHaveLength(20);
    expect(new Set(TABLE.map((c) => c.id)).size).toBe(TABLE.length);
  });
  const results = () => TABLE.map((c, n) => ({ c, n, ...judge(c) }));
  const name = (r: { c: Case; n: number }, why: string) => (r.c.held ? `held #${r.n}` : `${r.c.id}: ${why}`);
  it("0 wrong", () => {
    expect(results().filter((r) => r.wrong).map((r) => name(r, r.wrong))).toEqual([]);
  });
  it("asks where a reader could know in at most 10 percent", () => {
    const asked = results().filter((r) => r.asked);
    expect(asked.length, asked.map((r) => name(r, "asked")).join("\n")).toBeLessThanOrEqual(Math.floor(TABLE.length / 10));
  });
});

describe("point 4: a fraction is not a date (the study guide too)", () => {
  it("1/4 of, worth 1/4, 1/2 credit, 3/4 of", () => {
    for (const s of ["Exam 1 is 1/4 of your grade", "The final is worth 1/4", "Late labs get 1/2 credit", "Drop 3/4 of the lowest quiz", "Exam 2 is worth 1/3 of the grade"]) expect(dateIn(s, NOW), s).toBeNull();
    expect(dayOf(new Date(dateIn("Exam 2 is on 3/4", NOW)!).toISOString())).toBe("2027-03-04");
  });
});

describe("point 8: dates that disagree are said", () => {
  it("an announcement that the exam moved, against the calendar: the calendar's day, and check", () => {
    const i = { calendar: [cal("Exam 2", 3, 10)], announcements: [{ title: "Exam 2 date change", text: "Exam 2 has been moved from March 10 to March 8." }] };
    const m = examMap(input(i));
    expect([dayOf(m.exam!.date), m.exam!.dateFrom]).toEqual([d("03-10"), "calendar"]);
    expect(m.news).toContain("An announcement says it moved to Mar 8. Check the date.");
  });
  it("an announcement that agrees with the calendar says nothing", () => {
    const m = examMap(input({ calendar: [cal("Exam 2", 3, 8)], announcements: [{ title: "Exam 2 date change", text: "Exam 2 has been moved from March 10 to March 8." }] }));
    expect(m.news.join(" ")).not.toMatch(/announcement/i);
  });
});

// ---------- point 5 ----------
type F = { title: string; text: string; path?: string };
const entry = (f: F): FileEntry => {
  const key = `/content/enforced/1/${f.title.replace(/\W+/g, "_").toLowerCase()}.txt`;
  return { key, title: f.title, path: f.path ?? "Unit", url: key, stamp: "s", at: NOW, status: "ok", why: "", pieces: cutPieces(key, { kind: "text", text: f.text }), units: [], source: "d2l" };
};
const index = (...files: F[]): ClassIndex => ({ v: 1, classId: "c1", at: NOW, files: files.map(entry), more: 0 });
const ECON = "Exam 2 covers elasticity, consumer choice, production costs, and perfect competition.";
const material = (syllabus: string, ...files: F[]) => Object.fromEntries(examMap(input({ calendar: on9, syllabus, index: index(...files) })).topics.map((t) => [t.name, t.files.map((f) => f.title).sort()]));
const nothing = (m: Record<string, string[]>) => Object.values(m).flat();
const ALL = "Elasticity is measured. Elasticity matters. Consumer choice is studied, then consumer choice again. Production costs rise; production costs fall. Perfect competition sets price, and perfect competition ends profit.";

describe("point 5: a list of topics is not material, and a passing word is not either", () => {
  it("a schedule, calendar, outline, syllabus, glance, overview, welcome or objectives file, by its title", () => {
    for (const title of ["Course Schedule", "Class Calendar", "Course Outline", "Syllabus addendum", "Econ at a Glance", "Course Overview", "Welcome Letter", "Learning Objectives"]) expect(nothing(material(ECON, { title, text: ALL })), title).toEqual([]);
  });
  it("a file that names three or more of the exam's topics once each, in one piece", () => {
    expect(nothing(material(ECON, { title: "Exam 2 Study Guide", text: "Know: elasticity; consumer choice; production costs; perfect competition." }))).toEqual([]);
    expect(nothing(material(ECON, { title: "Week plan", text: "Week 5 elasticity. Week 6 consumer choice. Week 7 production costs." }))).toEqual([]);
  });
  it("real slides still count", () => {
    const m = material(ECON, { title: "Elasticity slides", text: "Price elasticity of demand. Elasticity is the percent change in quantity over the percent change in price." }, { title: "Lecture 9", text: "A firm's production costs: fixed and variable. Production costs rise with output." });
    expect([m["Elasticity"], m["Production costs"], m["Perfect competition"]]).toEqual([["Elasticity slides"], ["Lecture 9"], []]);
  });
  const STATS = "Exam 2 covers regression, probability, and capital budgeting.";
  const filler = "the data was collected from many stores across town during a long and busy year of sales ";
  it("a topic's words stand together, within 12 words", () => {
    const apart = `We raised capital for the shop. ${filler}. Then ${filler} we talked about budgeting.`;
    expect(material(STATS, { title: "Chapter notes", text: `${apart} ${filler}. ${apart}` })["Capital budgeting"]).toEqual([]);
    expect(material(STATS, { title: "Chapter notes", text: "Capital budgeting ranks projects. In capital budgeting we discount cash flows." })["Capital budgeting"]).toEqual(["Chapter notes"]);
  });
  it("one mention of what comes later, or came before, does not count", () => {
    for (const s of [
      "Later in the term we study regression.",
      "Next we turn to regression.",
      "In an upcoming unit: regression.",
      "We will meet regression soon.",
      "Chapter 9 will cover regression.",
      "As seen previously, regression.",
      "Last week was about regression.",
      "You saw regression in chapter 3.",
    ]) expect(material(STATS, { title: "Chapter 1 Slides", path: "Chapter 1", text: `Statistics is the science of data. ${s} Today: kinds of variables.` })["Regression"], s).toEqual([]);
    expect(material(STATS, { title: "Chapter 1 Slides", text: "A regression line fits the points. The slope of a regression is its rate. We test whether the regression is useful." })["Regression"]).toEqual(["Chapter 1 Slides"]);
  });
});

describe("point 10: the work on one text is bounded", () => {
  const run = (syllabus: string) => examMap(input({ calendar: on9, syllabus, announcements: [{ title: "Exam 2", text: syllabus.slice(0, 50000) }] }));
  // the fastest of three runs: a busy machine only ever adds time, and unbounded work is slow all three times
  it("a 290 KB line ends well under the bar (400 ms; the aim is 150)", () => {
    for (const [what, text] of Object.entries({
      words: "Aaa Bbb Ccc Ddd ".repeat(18100) + "Test",
      commas: "Exam 2 covers " + "a, ".repeat(96000),
      brackets: "Exam 2 covers " + "(".repeat(290000) + "x, y",
      numbers: "Exam 2 covers chapters " + "5, ".repeat(96000),
      exams: "Exam 2 covers x. ".repeat(17000),
      spaces: "Exam 2" + " ".repeat(290000) + "covers a, b",
    })) {
      let best = Infinity;
      for (let k = 0; k < 3 && best >= 400; k++) {
        const t = performance.now();
        run(text);
        best = Math.min(best, performance.now() - t);
      }
      expect(best, what).toBeLessThan(400);
    }
  }, 30000);
  it("at most 4,000 lines and 300,000 characters are read", () => {
    const line = "Exam 2 covers torts, contracts, and agency.";
    const names = (s: string) => examMap(input({ calendar: on9, syllabus: s })).topics.map((t) => t.name);
    expect(names(`${"Office hours are posted.\n".repeat(3000)}${line}`)).toHaveLength(3);
    expect(names(`${"Office hours are posted.\n".repeat(4100)}${line}`)).toEqual([]);
    expect(names(`${("word ".repeat(199) + "\n").repeat(310)}${line}`)).toEqual([]);
  }, 30000);
});

// ---------- the rules that need the saved map ----------
describe("kept answers and the card", () => {
  const PORTAL = "https://school.example.invalid/d2l/home";
  const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business" as const, color: "#60a5fa" };
  const START = Date.parse("2027-02-22T18:00:00Z");
  const EXAM2 = { title: "Exam 2", end: "2027-03-03T15:30:00.000Z" };
  const FINAL = { title: "Final Exam", end: "2027-05-10T15:30:00.000Z" };
  let store: typeof import("../src/main/examMapStore");
  const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a)) as Promise<any>;
  const refresh = () => store.refreshMap(PORTAL, K);
  const names = (m: ExamMap) => m.topics.map((t) => t.name);
  const later = (days: number) => vi.setSystemTime(START + days * DAY);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START });
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-r1-"));
    fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [K], active: K.id }));
    h.handlers.clear();
    h.picked = [];
    h.graded = [];
    h.calFail = false;
    h.cal = [EXAM2, FINAL];
    h.syllabus = "Exam 2 covers inventory cost flow, merchandising, receivables.\nThe Final Exam is cumulative.";
    vi.resetModules();
    const { registerKit } = await import("../src/main/kitipc");
    registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
    store = await import("../src/main/examMapStore");
  });
  afterEach(() => vi.useRealTimers());

  it("point 7: a skip belongs to the exam it was made for and ends with it", async () => {
    const m = await refresh();
    const r = await call("kit:study-map-say", K.id, { skip: [m.topics.find((t) => t.name === "Receivables")!.key] });
    expect(names(r.map)).toEqual(["Inventory cost flow", "Merchandising"]);
    expect(names(await refresh())).toEqual(["Inventory cost flow", "Merchandising"]);
    later(12); // Exam 2 is over: the cumulative final has all three
    h.graded = ["Exam 2"];
    const n = await refresh();
    expect(n.exam!.name).toBe("Final Exam");
    expect(names(n)).toEqual(["Inventory cost flow", "Merchandising", "Receivables"]);
    expect(store.loadSaid(K.id).skip ?? []).toEqual([]);
  });
  it("point 8: a date typed while D2L had none gives way to D2L's, and it is said", async () => {
    h.cal = [];
    await refresh();
    const r = await call("kit:study-map-say", K.id, { date: "2027-03-10" });
    expect([dayOf(r.map.exam.date), r.map.exam.dateFrom]).toEqual(["2027-03-10", "student"]);
    h.cal = [{ title: "Exam 2", end: "2027-03-04T15:30:00.000Z" }];
    later(1);
    const m = await refresh();
    expect([dayOf(m.exam!.date), m.exam!.dateFrom]).toEqual(["2027-03-04", "calendar"]);
    expect(m.news).toContain("D2L now says Mar 4.");
  });
  it("point 8: a date changed while D2L had one stays; when D2L then changes, both are said", async () => {
    await refresh();
    const r = await call("kit:study-map-say", K.id, { date: "2027-03-10" });
    expect([dayOf(r.map.exam.date), r.map.exam.dateFrom]).toEqual(["2027-03-10", "student"]);
    later(1);
    const same = await refresh();
    expect([dayOf(same.exam!.date), same.news.join(" ")]).toEqual(["2027-03-10", expect.not.stringContaining("D2L now says")]);
    h.cal = [{ title: "Exam 2", end: "2027-03-04T15:30:00.000Z" }, FINAL];
    later(2);
    const m = await refresh();
    expect([dayOf(m.exam!.date), m.exam!.dateFrom]).toEqual(["2027-03-10", "student"]);
    expect(m.news).toContain("D2L now says Mar 4. You said Mar 10.");
  });
  // (gapLine is the name the card uses for the line under the topics; the spec gives its words)
  it("point 11: with a topic skipped and the others covered, the rest have material", async () => {
    const m = await refresh();
    const covered = { ...m, topics: m.topics.map((t) => ({ ...t, covered: true })) };
    expect(gapLine({ ...covered, topics: covered.topics.slice(1) }, "2 of 2 topics have material.", 1)).toBe("The rest have material.");
    expect(gapLine(covered, "3 of 3 topics have material.")).toBe("You have material for every topic.");
  });
  it("point 11: a calendar that failed the first time leaves a map that is not fresh", async () => {
    h.calFail = true;
    await refresh();
    const kept = store.loadMap(K.id);
    if (kept) expect(mapIsOld(kept.at, Date.now())).toBe(true);
    h.calFail = false;
    later(0.001);
    expect((await refresh()).exam!.name).toBe("Exam 2");
    expect(mapIsOld(store.loadMap(K.id)!.at, Date.now())).toBe(false);
  });
  // (`mine` is the list of own files in the reply the card draws from; the spec does not name it)
  it("point 11: a file added before the first index is on the card at once", async () => {
    const file = path.join(h.dir, "My Outline.txt");
    fs.writeFileSync(file, "Merchandising means buying goods to sell them again.");
    h.picked = [file];
    expect(await call("kit:study-file-add", K.id)).toMatchObject({ ok: true, added: ["My Outline"] });
    const r = await call("kit:study-map", K.id);
    expect(r.mine.map((f: { title: string }) => f.title)).toEqual(["My Outline"]);
  });
});
