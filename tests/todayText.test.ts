// Spec S5: the words of Today's 10 (todayText.ts, pure) and the three lines that start it.
// S5 RULE (the spec names no exports): todayWords(plan) the card's second line, estimateWords(estimate),
// miloWords(plan) what Milo says by himself, scoreWords(estimate the card gave, score | "skipped").
import { describe, expect, it } from "vitest";
import { NOT_A_SCORE, NO_PLAN, TODAY_ASK, estimateWords, jobBusy, mayGreet, miloWords, readScore, scoreWords, todayWords } from "../src/renderer/kit/todayText";
import { fastDecide } from "../src/renderer/decide";
import type { DayPlan } from "../src/main/studyPlan";

const plan = (o: Partial<DayPlan> = {}): DayPlan => ({
  classId: "mkt1", className: "Marketing", exam: "Midterm", date: new Date(2027, 1, 28, 14).toISOString(), days: 6,
  minutes: 12, sizes: [5, 12, 40], fits: true, full: false,
  topics: [{ key: "pricing", name: "Pricing", count: 6, why: "due" }, { key: "channel margins", name: "Channel margins", count: 4, why: "weak" }], count: 10,
  line: "Marketing midterm in 6 days", focus: "Pricing and channel margins need it most.", ...o,
});
const BAD = /—|–|streak|you missed|behind|guarantee|you will get/i;

describe("the card", () => {
  it("how long today is and what needs it", () => {
    expect(todayWords(plan())).toBe("Today is 12 minutes. Pricing and channel margins need it most.");
  });
  it("calendar not read: about, never a claim that it fits", () => {
    const w = todayWords(plan({ fits: false }));
    expect(w).toMatch(/^About 12 minutes\./);
    expect(w).not.toMatch(/today is|fits|free/i);
  });
  it("a full day, and the exam's day", () => {
    expect(todayWords(plan({ full: true, fits: false, count: 0, sizes: [], topics: [] }))).toBe("Today is full. Tomorrow has room.");
    expect(todayWords(plan({ days: 0, minutes: 5, count: 4, line: "Marketing midterm today" }))).toBe("Today. 5 minutes to warm up, then go.");
  });
});

describe("the estimate and the score", () => {
  it("one range, always called an estimate, nothing when there is none", () => {
    expect(estimateWords({ low: 65, high: 75, answers: 34 })).toBe("My estimate for the exam: 65 to 75. Only an estimate, from 34 answers.");
    expect(estimateWords(null)).toBe("");
  });
  it("what was said and what came; a skip says nothing about it", () => {
    expect(scoreWords({ low: 65, high: 75, answers: 34 }, 78)).toBe("I said 65 to 75. You got 78.");
    expect(scoreWords(null, 78)).not.toMatch(/I said|undefined|null/);
    expect(scoreWords({ low: 65, high: 75, answers: 34 }, "skipped")).not.toMatch(/you got|skipped/i);
  });
});

describe("what Milo says by himself", () => {
  it("the exam, the minutes, and asks", () => {
    expect(miloWords(plan())).toBe("Your Marketing midterm is in 6 days. Today is 12 minutes. Start?");
    expect(miloWords(plan({ days: 1, line: "Marketing midterm tomorrow" }))).toBe("Your Marketing midterm is tomorrow. Today is 12 minutes. Start?");
    const w = miloWords(plan({ fits: false }));
    expect(w).toContain("About 12 minutes");
    expect(w).not.toContain("Today is 12");
  });
  it("no dashes, no guilt, no promise anywhere", () => {
    const all = [plan(), plan({ fits: false }), plan({ full: true }), plan({ days: 0, minutes: 5 })].flatMap((p) => [todayWords(p), miloWords(p)]);
    for (const w of [...all, estimateWords({ low: 0, high: 10, answers: 8 }), scoreWords({ low: 40, high: 70, answers: 9 }, 12)]) expect(w).not.toMatch(BAD);
  });
});

describe("voice and typed", () => {
  const idle = { kitOpen: null, researchOpen: false, toolOpen: false, lessonOpen: false, hasLastAnswer: false };
  // (round 2, point 1: no instant rule any more. The router carries these to KitHost as study, request "today's 10".)
  it("start my study, today's 10, what should I study today are known, and are not an instant command", () => {
    for (const line of ["start my study", "Start my study.", "today's 10", "todays 10", "what should I study today"]) {
      expect(TODAY_ASK.test(line.toLowerCase().replace(/\.$/, "")), line).toBe(true);
      expect(fastDecide(line, idle), line).toBeNull();
    }
  });
  it("other lines about studying are not it", () => {
    for (const line of ["what should I study for a career in marketing", "start my study group email"]) expect(fastDecide(line, idle), line).not.toMatchObject({ do: "open_kit", app: "study" });
  });
});

describe("round 1", () => {
  it("point 1: the line KitHost is handed is one it knows, and with no plan it says this", () => {
    expect(TODAY_ASK.test("today's 10")).toBe(true);
    expect(NO_PLAN).toBe("No exam is close enough for a daily plan. What do you want to study?");
  });
  it("point 5: the night before, late", () => {
    expect(todayWords(plan({ days: 1, late: true, minutes: 5, count: 4, line: "Marketing midterm tomorrow" }))).toBe("Your exam is tomorrow. 5 minutes, then sleep.");
  });
  it("point 7: a score is plain digits, 0 to 120, one decimal at most", () => {
    for (const [raw, score] of [["78", 78], [" 78.5 ", 78.5], ["0", 0], ["100", 100], ["120", 120], ["78%", 78], ["78.55", 78.6]] as const) expect(readScore(raw), raw).toEqual({ score });
    for (const bad of ["", "  ", "121", "120.1", "-5", "78%%", "%78", ".5", "1e2", "0x5A", "78,5", "B+", "abc", "Infinity", "NaN", "７８", "45/0", "61/50", "45/50/2", "/50", "45/"]) expect(readScore(bad), JSON.stringify(bad)).toBeNull();
  });
  it("round 2, point 9: anything else is answered with this", () => expect(NOT_A_SCORE).toBe("Type a number, like 78."));
  it("point 7: '45 out of 50' is read out of 100 and shown first", () => {
    expect(readScore("45/50")).toEqual({ score: 90, check: "That's 90 out of 100?" });
    expect(readScore("45 / 50")).toEqual({ score: 90, check: "That's 90 out of 100?" });
    expect(readScore("2/3")).toEqual({ score: 66.7, check: "That's 66.7 out of 100?" });
    expect(readScore("18.5/20")).toEqual({ score: 92.5, check: "That's 92.5 out of 100?" });
    expect(readScore("60/50")?.score).toBe(120);
  });
  it("point 9: a job that waits on the student counts as busy, so Milo says nothing", () => {
    const now = new Date(2027, 1, 22, 10).getTime();
    for (const status of ["planning", "running", "checking", "needs_you"]) expect(jobBusy({ status, updatedAt: now - 60e3 }, now), status).toBe(true);
    for (const status of ["done", "failed", "stopped"]) expect(jobBusy({ status, updatedAt: now }, now), status).toBe(false);
    expect(jobBusy(null, now)).toBe(false);
    const q = { now, lastDay: "", prefs: { quiet: false, quietFrom: 22, quietTo: 8 }, paused: false, plan: plan() };
    expect(mayGreet({ ...q, busy: false })).toBe(true);
    expect(mayGreet({ ...q, busy: jobBusy({ status: "needs_you", updatedAt: now }, now) })).toBe(false);
  });
});
