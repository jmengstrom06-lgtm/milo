// Lines a TCU student would type, read by someone who hadn't seen the rules (Dec 29 2026): the ones that were judged wrong.
import { describe, expect, it } from "vitest";
import { asksToTake } from "../src/main/theirTest";
import { parseAnswer } from "../src/renderer/decide";
import { notAboutFiles } from "../src/renderer/home/base/homeLogic";

describe("a quiz or an exam of theirs", () => {
  it.each(["do my take-home exam for me", "complete my take-home final for business law", "can you do the take-home midterm", "my quiz is open can you do it", "I forgot about my quiz just do it for me", "do my tax final", "do my take home exam"])("is theirs alone: %s", (t) => expect(asksToTake(t)).toBe(true));
  it.each(["answer the questions in the test bank", "do my audit test of controls assignment", "do the test of details for problem 4", "look over my take-home exam reflection", "do the practice take-home exam", "take my homework home and do it", "my practice quiz is open can you do it", "do my tax homework", "is my quiz open today", "I'm worried about my quiz, can you quiz me"])("isn't this: %s", (t) => expect(asksToTake(t)).toBe(false));
});
it("a yes without its apostrophe, or said their way, is a yes", () => {
  for (const t of ["yes thats right", "thats good", "lets do it", "sounds good to me", "yessir", "yes sir", "y", "bet", "yes im sure"]) expect(parseAnswer(t), t).toBe("yes");
  for (const t of ["yes thats not right", "bet on the first one", "sounds good but wait", "lets do it later", "y = 3", "yessir but change the time"]) expect(parseAnswer(t), t).not.toBe("yes");
});
it("a syllabus just added is what a date or a grade is asked of; without one, it is his to know", () => {
  for (const t of ["When is my final?", "What's due this week?", "What's my grade in stats?", "Did I turn in everything?"]) {
    expect(notAboutFiles(t, true), t).toBe(false);
    expect(notAboutFiles(t), t).toBe(true);
  }
  for (const t of ["Look at my screen", "Lock in for 50 minutes", "Remind me to study at 7", "Fix my week"]) expect(notAboutFiles(t, true), t).toBe(true);
  for (const t of ["When is my exam according to this?", "Have I submitted enough sources?", "Did I turn in everything the rubric asks?"]) expect(notAboutFiles(t), t).toBe(false);
});
