// The Exam Map card's pure rules (spec S3). News lines are made by examMap itself (tests/examMap.test.ts).
import { describe, expect, it } from "vitest";
import { dateLine, daysLeft, fileLink, mapIsOld } from "../src/renderer/kit/examMapText";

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
  // a syllabus line or the student gives a day, not a time, so none is shown (noon is only a filler)
  it("no made-up time for a day that came without one", () => {
    for (const dateFrom of ["syllabus", "student"]) expect(flat(dateLine(exam({ date: iso(2030, 1, 1), dateFrom, weight: null, units: [] })))).toBe("Tue, Jan 1");
  });
  it("no date: the rest of the line still reads", () => {
    expect(flat(dateLine(exam({ date: null, dateFrom: null })))).toBe("20% of your grade · Chapters 5 to 8");
  });
});

describe("when the card looks again by itself", () => {
  const at = new Date(2030, 0, 1, 12, 0).getTime();
  it("only a map older than 30 minutes is old", () => {
    for (const min of [0, 1, 29, 30]) expect(mapIsOld(at, at + min * 60e3), `${min} min`).toBe(false);
    expect(mapIsOld(at, at + 30 * 60e3 + 1)).toBe(true);
    expect(mapIsOld(at, at + 86400e3)).toBe(true);
    expect(mapIsOld(0, at)).toBe(true); // never read
  });
});

// (the spec gives the rule, addition 9; fileLink is the name the card uses for it: null means it does not open)
describe("a file's address opens only on the school's own D2L", () => {
  const site = "https://d2l.school.example.invalid";
  it("on the school's D2L, as a path or in full", () => {
    const want = `${site}/content/enforced/1/a.pdf`;
    expect(fileLink("/content/enforced/1/a.pdf", site)).toBe(want);
    expect(fileLink(want, site)).toBe(want);
  });
  it("anywhere else: never", () => {
    for (const url of [
      "https://evil.example.invalid/a.pdf",
      "//evil.example.invalid/a.pdf",
      "/\\evil.example.invalid/a.pdf",
      "http://d2l.school.example.invalid/a.pdf",
      "https://d2l.school.example.invalid:8443/a.pdf",
      "https://d2l.school.example.invalid.evil.example.invalid/a.pdf",
      "https://d2l.school.example.invalid@evil.example.invalid/a.pdf",
      "https://user:pass@d2l.school.example.invalid/a.pdf",
      "javascript:alert(1)",
      "file:///etc/hosts",
      "data:text/html,hi",
      "",
    ])
      expect(fileLink(url, site), url).toBeNull();
    expect(fileLink("/content/a.pdf", "")).toBeNull();
  });
});
