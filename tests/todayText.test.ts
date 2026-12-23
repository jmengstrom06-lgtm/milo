// Spec S5: the words of Today's 10 (todayText.ts, pure) and the three lines that start it.
// S5 RULE (the spec names no exports): todayWords(plan) the card's second line, estimateWords(estimate),
// miloWords(plan) what Milo says by himself, scoreWords(estimate the card gave, score | "skipped").
import { describe, expect, it } from "vitest";
import { estimateWords, miloWords, scoreWords, todayWords } from "../src/renderer/kit/todayText";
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
  it("start my study, today's 10, what should I study today open the Study app", () => {
    for (const line of ["start my study", "Start my study.", "today's 10", "todays 10", "Milo, what should I study today?", "what should i study today"])
      expect(fastDecide(line, idle), line).toMatchObject({ do: "open_kit", app: "study" });
  });
  it("other lines about studying are not it", () => {
    for (const line of ["what should I study for a career in marketing", "start my study group email"]) expect(fastDecide(line, idle), line).not.toMatchObject({ do: "open_kit", app: "study" });
  });
});
