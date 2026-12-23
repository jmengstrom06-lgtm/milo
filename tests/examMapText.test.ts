// The Exam Map card's words (spec S3). The spec names the file and what it says, not the functions.
// PROPOSED (spec gap): daysLeft(date: string, now: number): string
//                      dateLine(exam: NonNullable<ExamMap["exam"]>): string
// News lines are made by examMap itself (tests/examMap.test.ts).
import { describe, expect, it } from "vitest";
import { dateLine, daysLeft } from "../src/renderer/kit/examMapText";

const iso = (y: number, mo: number, d: number, h = 12, min = 0) => new Date(y, mo - 1, d, h, min).toISOString();
const flat = (s: string) => s.replace(/\s+/g, " ");
const exam = (o: object = {}) => ({ name: "Exam 2", date: iso(2030, 1, 1, 9, 30), dateFrom: "calendar" as const, weight: 20 as number | null, units: [5, 6, 7, 8], unitWord: "chapter", cumulative: false, ...o });

describe("days left: days on the calendar, not 24 hour spans", () => {
  const now = new Date(2029, 11, 23, 23, 0).getTime();
  it("today, tomorrow, in 9 days", () => {
    expect(daysLeft(iso(2029, 12, 23, 23, 59), now)).toBe("today");
    expect(daysLeft(iso(2029, 12, 24, 8, 0), now)).toBe("tomorrow");
    expect(daysLeft(iso(2030, 1, 1, 9, 30), now)).toBe("in 9 days");
  });
});

describe("the date line", () => {
  it("day, time, weight and chapters", () => {
    expect(flat(dateLine(exam()))).toBe("Tue, Jan 1 at 9:30 AM · 20% of your grade · Chapters 5 to 8");
  });
  it("only what is known", () => {
    expect(flat(dateLine(exam({ weight: null, units: [], unitWord: "" })))).toBe("Tue, Jan 1 at 9:30 AM");
  });
  // PROPOSED RULE: a syllabus line or the student gives a day, not a time, so none is shown (noon is only a filler)
  it("no made-up time for a day that came without one", () => {
    for (const dateFrom of ["syllabus", "student"]) expect(flat(dateLine(exam({ date: iso(2030, 1, 1), dateFrom, weight: null, units: [] })))).toBe("Tue, Jan 1");
  });
  it("no date: the rest of the line still reads", () => {
    expect(flat(dateLine(exam({ date: null, dateFrom: null })))).toBe("20% of your grade · Chapters 5 to 8");
  });
});
