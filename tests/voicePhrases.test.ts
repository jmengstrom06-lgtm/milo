// Dec 9: lines from Jake's 150 recorded clips that Milo heard right but had no rule for (or that whisper wrote
// over and over). Each must now be understood ON this Mac, and look-alike talk must still be left alone.
import { describe, expect, it } from "vitest";
import { collapseRepeats, localCommand } from "../src/main/wakeGate";
import { parseLessonNav } from "../src/main/lessonParts";
import { isResume, isStop } from "../src/main/lessonDecider";

const lesson = { lesson: true, waiting: false };
const waiting = { lesson: true, waiting: true };

describe("lines from Jake's recordings", () => {
  it("start over goes back to the first part", () => {
    for (const s of ["Start over.", "start over", "Okay, start over.", "Start from the beginning.", "From the top."]) expect(localCommand(s, lesson)).toBe("cmd:part:A");
    expect(localCommand("Start over.", { ...lesson, single: true })).toBe("cmd:repeat");
    expect(localCommand("Start over.", null)).toBeNull(); // no lesson: nothing
  });
  it("skip this one is next", () => {
    expect(localCommand("Skip this one.", lesson)).toBe("cmd:next");
    expect(parseLessonNav("skip it")).toEqual({ kind: "next" });
  });
  it("back to the homework picks the lesson back up", () => {
    expect(localCommand("Okay, back to the homework.", lesson)).toBe("cmd:resume");
    expect(isResume("back to it")).toBe(true);
    expect(isResume("back to the store")).toBe(false);
  });
  it("yes, ready answers Ready for part B?", () => {
    expect(localCommand("Yes, ready.", waiting)).toBe("cmd:next");
    expect(localCommand("Yeah, I'm ready.", waiting)).toBe("cmd:next");
    expect(localCommand("Yes, ready.", lesson)).toBeNull(); // not asked: a bare yes is nothing
  });
  it("a corrected part: the last one named", () => {
    expect(localCommand('Go to "No way" Do part C', lesson)).toBe("cmd:part:C");
    expect(localCommand("Go to, no wait, do part C.", lesson)).toBe("cmd:part:C");
    expect(localCommand("No, I said part C.", lesson)).toBe("cmd:part:C");
    expect(localCommand("Sorry, I missed part C.", lesson)).toBeNull();
    expect(localCommand("No, I said part C.", { ...lesson, single: true })).toBeNull();
  });
  it("whisper stuck on a short line: one phrase", () => {
    const hold = Array(70).fill("Hold on.").join(" ") + " Hold";
    expect(localCommand(hold, lesson)).toBe("cmd:stop");
    expect(localCommand(Array(60).fill("Start over.").join(" ") + " Start", lesson)).toBe("cmd:part:A");
    expect(collapseRepeats("hold on hold on hold on")).toBe("hold on");
    expect(collapseRepeats("go to the store")).toBe("go to the store");
    expect(collapseRepeats("no no")).toBe("no");
  });
  it("look-alike talk is still left alone", () => {
    for (const s of ["I want to start over with my life", "skip class tomorrow", "back to the dorm", "no I said pizza", "start over there by the door"]) expect(localCommand(s, lesson)).toBeNull();
    expect(isStop("back to the homework")).toBe(false);
  });
});

import { lessonLine } from "../src/main/lessonLine";
const ABOUT = "Adjusting entries. On April 1 it bought a press for $54,000 with an 8-year life. Employees earn $4,750 for a five-day week. Brazos Outfitters uses a periodic inventory system.";
describe("lesson questions said without his name (Dec 9, Jake: yes, with the same limits)", () => {
  it("questions about the work pass", () => {
    for (const s of ["wait why is it only nine months", "Why is it three days and not five?", "What's the difference between FIFO and OLEFO?", "why do we debit prepaid insurance", "how is the break even found"]) expect(lessonLine(s, ABOUT), s).toBe(true);
  });
  it("room talk with numbers or business words still stays on the Mac", () => {
    for (const s of ["why is it nine already", "why is my mom's flight three hours late", "why is she five minutes late", "what do you want for dinner", "how was the game", "why is my credit card declined", "what time is it"]) expect(lessonLine(s, ABOUT), s).toBe(false);
  });
});
