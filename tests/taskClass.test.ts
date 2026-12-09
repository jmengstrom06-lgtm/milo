import fs from "node:fs";
// Which class a Kit task is for: decided once, in order (named, screen, last task, ask). Pure.
// Dec 4 2026: a CH08 statistics homework on screen, "make flashcards on this" -> filed under American Writers.
import { describe, it, expect } from "vitest";
import { classForCourse, classQuestion, courseForClass, courseIdInUrl, decideClass, fileClash, SAVE_MIN, seenFromLocate, seenHolder, subjectIn, taskPin, type TaskClass } from "../src/main/taskClass";

// the owner's real class list (session log, 18:36:00)
const CRJU: TaskClass = { id: "cmwmii5lb4", name: "Introduction to Criminal Justice", code: "CRJU 20413", subject: "history" };
const ENGL: TaskClass = { id: "cmwmii5lb0", name: "American Writers", code: "ENGL 20503", subject: "english" };
const GEOL: TaskClass = { id: "cmwmii5lb2", name: "Understanding the Earth", code: "GEOL 10113", subject: "science" };
const STAT: TaskClass = { id: "cmwmii5lb1", name: "Statistical Analysis", code: "INSC 20153", subject: "stats" };
const MANA: TaskClass = { id: "cmwmii5lb3", name: "Organizational Behavior and Management", code: "MANA 30253", subject: "business" };
const classes = [CRJU, ENGL, GEOL, STAT, MANA];
// what Milo had said about the screen 25 seconds before (log 18:07:25)
const SEEN = "A D2L stats homework: CH08 confidence intervals, problem 37 on voter sentiment.";

describe("the class is decided once, in order", () => {
  it("a stats homework on screen + 'make flashcards on this' is Statistical Analysis (not the tab that was on)", () => {
    const d = decideClass({ said: "make flashcards on this", classes, screen: { courseClassId: STAT.id, hints: [SEEN] }, recentClassId: ENGL.id });
    expect(d.classId).toBe(STAT.id);
    expect(d.ask).toBeNull();
    expect(d.confidence).toBeGreaterThanOrEqual(SAVE_MIN);
  });
  it("only Milo's description of the screen (no course, no class name in the title): asks, stats first, never English", () => {
    const d = decideClass({ said: "make flashcards on this", classes, screen: { hints: [SEEN] }, recentClassId: ENGL.id });
    expect(d.classId).toBeNull();
    expect(d.ask?.options[0].id).toBe(STAT.id);
  });
  it("final check: Milo's own words about the screen never confirm a class, even when they spell out its name or code", () => {
    for (const hint of ["A Statistical Analysis homework on confidence intervals.", "INSC 20153 CH08 homework", "Statistical Analysis Exam Study Guide"]) {
      const d = decideClass({ said: "make flashcards on this", classes, screen: { hints: [hint] }, recentClassId: ENGL.id });
      expect([hint, d.classId, d.ask?.options[0].id]).toEqual([hint, null, STAT.id]);
    }
    // the same words in a real tab or file title do confirm
    expect(decideClass({ said: "make flashcards on this", classes, screen: { titles: ["INSC 20153 CH08 homework"] } }).classId).toBe(STAT.id);
    // and a hint never outvotes or blocks a real title
    expect(decideClass({ said: "make flashcards on this", classes, screen: { titles: ["CH08 Homework - Statistical Analysis"], hints: ["A stats homework."] } }).classId).toBe(STAT.id);
  });
  it("a subject on screen is a hint, never enough to save on (review, Dec 4)", () => {
    // a psychology research-methods PDF is full of statistics words
    const psych: TaskClass = { id: "p", name: "General Psychology", code: "PSYC 10213", subject: "science" };
    const a = decideClass({ said: "make flashcards on this", classes: [psych, STAT, ENGL], screen: { titles: ["Research Methods in Psychology, ch 4: statistics.pdf"], text: "Correlation, standard deviation, hypothesis testing, p-values and regression in psychological research." } });
    expect(a.classId).toBeNull();
    expect(a.ask?.options[0].id).toBe(STAT.id); // pre-selected on the card, not saved
    // an English essay about inflation is not Microeconomics
    const econ: TaskClass = { id: "e", name: "Microeconomics", code: "ECON 10223", subject: "business" };
    const b = decideClass({ said: "make notes on this", classes: [econ, ENGL, STAT], screen: { titles: ["Essay 3 draft - Google Docs"], text: "In this essay I argue that inflation and opportunity cost shape the choices of the characters. Elasticity of hope. GDP." } });
    expect(b.classId).toBeNull();
    expect(b.ask?.options[0].id).toBe("e");
    // every decision that files is at or over SAVE_MIN
    for (const d of [a, b]) expect(d.confidence).toBe(0);
  });
  it("the D2L course open in the browser decides it", () => {
    const d = decideClass({ said: "make flashcards on this", classes, screen: { courseClassId: STAT.id, titles: ["CH08 Homework"] } });
    expect([d.classId, d.how]).toEqual([STAT.id, "screen-course"]);
  });
  it("a tab or file title that names the class or its code decides it", () => {
    expect(decideClass({ said: "quiz me on this", classes, screen: { titles: ["CH08 Homework - Statistical Analysis (INSC-20153-080)"] } }).classId).toBe(STAT.id);
    expect(decideClass({ said: "make notes on this", classes, screen: { titles: ["Week 12 reading - ENGL 20503"] } }).classId).toBe(ENGL.id);
  });
  it("the page's own text only pre-selects the card", () => {
    const text = "Construct a 95% confidence interval for the population proportion. Find the margin of error and the critical value. State the point estimate. Standard error of the sample proportion.";
    const d = decideClass({ said: "make flashcards on this", classes, screen: { text } });
    expect([d.classId, d.ask?.options[0].id]).toEqual([null, STAT.id]); // a hint: first on the card
  });
  it("a class the student named wins over what's on screen", () => {
    const d = decideClass({ said: "make flashcards on the reading for American Writers", classes, screen: { courseClassId: STAT.id, hints: [SEEN] } });
    expect([d.classId, d.how]).toEqual([ENGL.id, "named"]);
    expect(decideClass({ said: "make a study guide for my next stats exam", classes, screen: { titles: ["American Writers - ENGL 20503"] } }).classId).toBe(STAT.id);
  });
  it("a named class + 'this' + a screen that is clearly another subject: confirm once", () => {
    const d = decideClass({ said: "make flashcards for English on this", classes, screen: { hints: [SEEN] } });
    expect(d.classId).toBeNull();
    expect(d.ask?.question).toBe("This looks like stats. File it under American Writers anyway?");
    expect(d.ask?.options.slice(0, 2).map((c) => c.id)).toEqual([ENGL.id, STAT.id]);
    // no "this", or no clash: the named class wins, no question
    expect(decideClass({ said: "make flashcards for English on chapter 3", classes, screen: { hints: [SEEN] } }).classId).toBe(ENGL.id);
    expect(decideClass({ said: "make flashcards for stats on this", classes, screen: { hints: [SEEN] } }).classId).toBe(STAT.id);
    expect(decideClass({ said: "make flashcards for English on this", classes, screen: { titles: ["Untitled document"] } }).classId).toBe(ENGL.id);
  });
  it("a soft task (a drawing, a table) is never asked about: unfiled, with classes for a one-tap chip", () => {
    const d = decideClass({ said: "draw this", classes, screen: { hints: [SEEN] }, soft: true });
    expect([d.classId, d.ask]).toEqual([null, null]);
    expect(d.suggest?.[0].id).toBe(STAT.id);
    expect(decideClass({ said: "draw this", classes, screen: { courseClassId: STAT.id }, soft: true }).classId).toBe(STAT.id); // sure: filed
  });
  it("the request's own topic wins over the page ('quiz me on z-scores' with English open)", () => {
    expect(decideClass({ said: "quiz me on z-scores", classes, screen: { courseClassId: ENGL.id } }).classId).toBe(STAT.id);
  });
  it("a topic in the student's own words saves only with one class of that subject and every subject known", () => {
    expect(decideClass({ said: "quiz me on z-scores", classes }).classId).toBe(STAT.id);
    // a class Milo can't place might be the one it's for: ask, best guess first
    const odd: TaskClass = { id: "o", name: "Research Methods", code: "PSYC 30333", subject: "other" };
    const a = decideClass({ said: "quiz me on z-scores", classes: [...classes, odd] });
    expect([a.classId, a.ask?.options[0].id]).toEqual([null, STAT.id]);
    // two stats classes: ask between them
    const two = decideClass({ said: "quiz me on z-scores", classes: [...classes, { id: "x", name: "Business Statistics", code: "INSC 30313", subject: "stats" }] });
    expect(two.classId).toBeNull();
    // naming the class still wins, whatever the others are
    expect(decideClass({ said: "quiz me on z-scores for my stats class", classes: [...classes, odd] }).classId).toBe(STAT.id);
  });
  it("nothing named, nothing on screen: the last task's class, while it is fresh", () => {
    const d = decideClass({ said: "make me five more", classes, recentClassId: STAT.id });
    expect([d.classId, d.how, d.confidence]).toEqual([STAT.id, "recent", SAVE_MIN]);
  });
  it("an ambiguous request with nothing on screen and no recent task asks, naming two or three", () => {
    const d = decideClass({ said: "make flashcards on this", classes });
    expect(d.classId).toBeNull();
    expect(d.ask?.options.length).toBeGreaterThanOrEqual(2);
    expect(d.ask?.options.length).toBeLessThanOrEqual(3);
    expect(d.ask?.question).toMatch(/^Which class is this for: .+ or .+\?$/);
  });
  it("the screen pointing at two classes asks between those two (never a coin flip)", () => {
    const d = decideClass({ said: "make flashcards on this", classes, screen: { courseClassId: ENGL.id, hints: [SEEN] } });
    expect(d.classId).toBeNull();
    expect(d.ask?.options.slice(0, 2).map((c) => c.id).sort()).toEqual([ENGL.id, STAT.id].sort());
  });
  it("two classes of the subject on screen: asks between them", () => {
    const two = [...classes, { id: "x", name: "Business Statistics", code: "INSC 30313", subject: "stats" } as TaskClass];
    const d = decideClass({ said: "make flashcards on this", classes: two, screen: { titles: ["CH08 confidence intervals homework"] } });
    expect(d.classId).toBeNull();
    expect(d.ask?.options.slice(0, 2).map((c) => c.id).sort()).toEqual([STAT.id, "x"].sort());
  });
  it("a soft task (a plan across classes) is never held up: it stays unfiled", () => {
    const d = decideClass({ said: "plan my week", classes, soft: true });
    expect([d.classId, d.ask]).toEqual([null, null]);
  });
  it("no classes set up: nothing to ask, nothing to file under", () => {
    expect(decideClass({ said: "make flashcards on this", classes: [] })).toMatchObject({ classId: null, ask: null });
  });
  it("classQuestion reads like the card", () => {
    expect(classQuestion([STAT, ENGL])).toBe("Which class is this for: Statistical Analysis or American Writers?");
  });
});

describe("subjectIn", () => {
  it("one clear subject, or nothing", () => {
    expect(subjectIn(SEEN)).toBe("stats");
    expect(subjectIn("CH08 Confidence Intervals: proportions. Statistics")).toBe("stats");
    expect(subjectIn("make flashcards on this")).toBeNull();
    expect(subjectIn("Symbolism in the Civil War novel")).toBe("english"); // two english words to one history
    expect(subjectIn("the constitution as a poem")).toBeNull(); // one each: no claim
  });
});

describe("what Milo made contradicts the class: ask, never file silently", () => {
  it("a statistics set headed for American Writers asks (stats first)", () => {
    const c = fileClash("CH08 Confidence Intervals: proportions. Statistics", ENGL.id, classes, "recent");
    expect(c?.options.map((o) => o.id)).toEqual([STAT.id, ENGL.id]);
    expect(c?.question).toMatch(/looks like stats, not American Writers/);
  });
  it("the same set under Statistical Analysis is fine", () => {
    expect(fileClash("CH08 Confidence Intervals: proportions. Statistics", STAT.id, classes, "screen-topic")).toBeNull();
  });
  it("no clear subject, an unfiled item, or a class the student named or tapped: no question", () => {
    expect(fileClash("Week 12 review", ENGL.id, classes)).toBeNull();
    expect(fileClash("Confidence intervals", null, classes)).toBeNull();
    expect(fileClash("Confidence intervals", ENGL.id, classes, "named")).toBeNull();
    expect(fileClash("Confidence intervals", ENGL.id, classes, "card")).toBeNull();
  });
  it("math and stats are close enough", () => {
    const math: TaskClass = { id: "m", name: "Calculus I", code: "MATH 10524", subject: "math" };
    expect(fileClash("Standard deviation practice", "m", [math, ENGL])).toBeNull();
  });
});

describe("the pin and the helpers", () => {
  it("one task, one class; the last class is 'recent' for 20 minutes", () => {
    const p = taskPin();
    expect(p.current()).toBeNull();
    const t = p.start(STAT.id, "screen-topic", 1000);
    expect(p.current()).toEqual({ task: t.task, classId: STAT.id, how: "screen-topic", at: 1000 });
    expect(p.recent(1000 + 19 * 60e3)).toBe(STAT.id);
    expect(p.recent(1000 + 21 * 60e3)).toBeNull();
    p.start(null, "none", 2000); // an unfiled task doesn't erase the last real class
    expect(p.recent(3000)).toBe(STAT.id);
  });
  it("a clash unpin: no class now, and that class is not 'the last task' for the next one", () => {
    const p = taskPin();
    p.start(ENGL.id, "tab", 1000);
    const t = p.unpin(2000);
    expect([t.classId, p.current()?.classId, p.recent(3000)]).toEqual([null, null, null]);
    // an older, different class is still remembered
    p.start(STAT.id, "named", 4000);
    p.start(ENGL.id, "recent", 5000);
    p.start(null, "none", 6000);
    expect(p.recent(7000)).toBe(ENGL.id);
  });
  it("a lesson's pin is reused only inside that lesson, for 20 minutes", () => {
    const p = taskPin();
    p.start(STAT.id, "screen-course", 0);
    expect(p.forLesson("bio guide", 1000)).toBeNull(); // a Kit task's pin is not the lesson's
    const t = p.start(GEOL.id, "screen-course", 1000, "geology guide");
    expect(p.forLesson("geology guide", 2000)?.task).toBe(t.task);
    expect(p.forLesson("another guide", 2000)).toBeNull();
    expect(p.forLesson("geology guide", 1000 + 21 * 60e3)).toBeNull();
  });
  it("Milo's description of the screen is kept for three minutes", () => {
    const s = seenHolder();
    s.note(SEEN, 0);
    expect(s.recent(2 * 60e3)).toBe(SEEN);
    expect(s.recent(4 * 60e3)).toBe("");
  });
  it("D2L course <-> the student's class, and the course id in an address", () => {
    const d2l = [
      { id: 111, name: "Statistical Analysis INSC-20153-080", short: "Statistical Analysis", code: "INSC-20153-080" },
      { id: 222, name: "American Writers", short: "American Writers", code: "ENGL-20503-015" },
    ];
    expect(classForCourse(d2l[0], classes)?.id).toBe(STAT.id);
    expect(courseForClass(ENGL, d2l)?.id).toBe(222);
    expect(classForCourse({ name: "Tutorial for students", code: "TUT-1" }, classes)).toBeNull();
    expect(courseIdInUrl("https://tcu.brightspace.com/d2l/le/content/123456/viewContent/9/View")).toBe(123456);
    expect(courseIdInUrl("https://tcu.brightspace.com/d2l/home/123456")).toBe(123456);
    expect(courseIdInUrl("https://tcu.brightspace.com/d2l/lms/dropbox/user/folder_submit_files.d2l?db=1&ou=123456")).toBe(123456);
    expect(courseIdInUrl("https://tcu.brightspace.com/d2l/home")).toBe(0);
  });
});

// Integration review, Dec 5 2026: "help me with problem 4" no longer goes through suggest(), which noted what was on
// screen for the class hints. The locate call's own reading of the problem is noted instead (no new AI call).
describe("the direct problem path still notes what is on screen", () => {
  it("the locate result becomes the screen's description (pure)", () => {
    expect(seenFromLocate({ found: true, label: "#4", problemText: "Find the  z-score\nfor x = 72." })).toBe("Problem 4: Find the z-score for x = 72.");
    expect(seenFromLocate({ found: true, label: "", problemText: "Compute the mean." })).toBe("A problem: Compute the mean.");
    expect(seenFromLocate({ found: false, label: "4", problemText: "x" })).toBe("");
    expect(seenFromLocate({ found: true, label: "4", problemText: "" })).toBe("");
    expect(seenFromLocate(null)).toBe("");
    expect(seenFromLocate({ found: true, problemText: "a".repeat(900) }).length).toBe(300);
  });
  it("a statistics problem noted this way points the class hint at Statistics", () => {
    const seen = seenHolder();
    seen.note(seenFromLocate({ found: true, label: "4", problemText: "Find the z-score and the standard deviation of the sample." }));
    const d = decideClass({ said: "make flashcards on this", classes, screen: { hints: [seen.recent()] } });
    expect(d.ask?.options[0]?.id).toBe(STAT.id); // a hint: Statistics first on the card (a hint alone never saves)
  });
  it("main.ts notes it in the locate call (every direct look goes through startLocate)", () => {
    const main = fs.readFileSync("src/main/main.ts", "utf8");
    const body = main.slice(main.indexOf("async function startLocate("), main.indexOf('ipcMain.handle("milo:look-prepare"'));
    expect(body).toMatch(/const seen = seenFromLocate\(loc\);\s*if \(seen\) screenSeen\.note\(seen\);/);
  });
});
