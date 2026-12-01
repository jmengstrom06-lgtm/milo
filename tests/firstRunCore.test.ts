import { describe, expect, it } from "vitest";
import { dayWord, goodGrade, LINES, sayCourse, sayTitle, schoolMatches, weekOf, words } from "../src/renderer/firstRunCore";
import { WEEK_ASK } from "../src/renderer/home/weekFix";
import { parse } from "../src/renderer/commands";

const NOW = new Date("2026-11-30T10:00:00").getTime(); // a Monday
const iso = (days: number, h = 23) => {
  const d = new Date(NOW + days * 86400e3);
  d.setHours(h, 59, 0, 0);
  return d.toISOString();
};

describe("first run: Milo's lines", () => {
  it("every line is 15 words or fewer, even with long names and titles", () => {
    const all = [
      LINES.hello,
      LINES.school("Jake"),
      LINES.repping("University of Houston"),
      LINES.unsupported,
      LINES.connect,
      LINES.already,
      LINES.slow,
      LINES.classes(1),
      LINES.classes(7),
      LINES.due(1),
      LINES.due(12),
      LINES.grade(97, sayCourse("Intro to Organizational Behavior")),
      LINES.offer(sayTitle("Organizational Behavior Reflective Journal Entry 3 on Team Dynamics", "OB"), "Wednesday"),
      LINES.clear,
      LINES.failed,
      LINES.failed2,
      LINES.later,
    ];
    for (const l of all) expect(words(l), l).toBeLessThanOrEqual(15);
  });
  it("counts in words", () => {
    expect(LINES.classes(5)).toBe("Got it. You're in five classes.");
    expect(LINES.due(1)).toBe("You've got one thing due this week.");
    expect(LINES.due(14)).toBe("You've got 14 things due this week.");
  });
});

describe("first run: what he says about an assignment", () => {
  it("drops codes, brackets and 'due' tails", () => {
    expect(sayTitle("OB Journal 3 (Week 12) - Due")).toBe("OB Journal 3");
    expect(sayTitle("MANA30653 Reflection Paper [Dropbox]")).toBe("Reflection Paper");
  });
  it("adds the class to generic titles", () => {
    expect(sayTitle("Homework 7", "Stats")).toBe("Stats Homework 7");
    expect(sayTitle("Quiz 4", "Organic Chemistry II Lab Section")).toBe("Quiz 4");
    expect(sayTitle("Case Study Analysis", "OB")).toBe("Case Study Analysis");
  });
  it("keeps it to 5 words", () => {
    expect(words(sayTitle("A Very Long Title About Many Different Things Indeed"))).toBe(5);
  });
  it("says the day naturally", () => {
    expect(dayWord(iso(0), NOW)).toBe("today");
    expect(dayWord(iso(1), NOW)).toBe("tomorrow");
    expect(dayWord(iso(4), NOW)).toBe("Friday");
    expect(dayWord(iso(9), NOW)).toBe("Dec 9");
    expect(dayWord(undefined, NOW)).toBe("soon");
  });
});

describe("first run: the week and grades", () => {
  it("keeps the next 7 days, soonest first, a few hours late still counts", () => {
    const items = [
      { title: "Later", course: "A", due: "", due_iso: iso(10) },
      { title: "Fri", course: "A", due: "", due_iso: iso(4) },
      { title: "JustMissed", course: "A", due: "", due_iso: new Date(NOW - 2 * 3600e3).toISOString() },
      { title: "LongGone", course: "A", due: "", due_iso: iso(-3) },
      { title: "NoDate", course: "A", due: "" },
    ];
    expect(weekOf(items, NOW).map((x) => x.title)).toEqual(["JustMissed", "Fri"]);
  });
  it("only an A is said out loud, never a bad grade", () => {
    expect(goodGrade([{ name: "Stats", grade: 84 }, { name: "OB", grade: null }])).toBeNull();
    expect(goodGrade([{ name: "Stats", grade: 91.4 }, { name: "OB", grade: 96 }, { name: "Bio", grade: 62 }])).toEqual({ name: "OB", pct: 96 });
    expect(goodGrade([{ name: "Weird", grade: 450 }])).toBeNull();
  });
});

describe("first run: finding your school", () => {
  it("TCU is first when nothing is typed", () => {
    expect(schoolMatches("")[0].id).toBe("tcu");
  });
  it("finds schools by name, start of a word, or initials", () => {
    expect(schoolMatches("tcu")[0].id).toBe("tcu");
    expect(schoolMatches("bay")[0].id).toBe("baylor");
    expect(schoolMatches("texas a")[0].id).toBe("tamu");
    expect(schoolMatches("houston")[0].id).toBe("uh");
    expect(schoolMatches("zzzz")).toEqual([]);
  });
});

describe("first run: where each choice goes", () => {
  it("'plan my week' opens the week planner and 'look at my screen' looks", () => {
    expect(WEEK_ASK.test("plan my week")).toBe(true);
    expect(parse("look at my screen", {} as never).kind).toBe("look");
  });
});
