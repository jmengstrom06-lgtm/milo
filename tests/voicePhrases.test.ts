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
    // (L2, Dec 12, Jake: a bare "start over" is everyday talk; it needs "Milo" unless he is waiting on his own question)
    for (const s of ["Start over.", "start over", "Okay, start over.", "Start from the beginning.", "Let's start over."]) expect(localCommand(s, waiting)).toBe("cmd:part:A");
    for (const s of ["Start over.", "start over", "Okay, start over.", "Let's start over."]) expect(localCommand(s, lesson), s).toBeNull();
    expect(localCommand("Start from the beginning.", lesson)).toBe("cmd:part:A");
    expect(localCommand("Start over.", { ...waiting, single: true })).toBe("cmd:repeat");
    expect(localCommand("Start over.", null)).toBeNull(); // no lesson: nothing
  });
  it("skip this one is next", () => {
    expect(localCommand("Skip this one.", lesson)).toBe("cmd:next");
    expect(parseLessonNav("skip it")).toBeNull();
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
    expect(localCommand(Array(60).fill("Start over.").join(" ") + " Start", waiting)).toBe("cmd:part:A");
    expect(localCommand(Array(60).fill("Start over.").join(" ") + " Start", lesson)).toBeNull(); // (L2, Dec 12: needs "Milo" unless he is waiting)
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
const ABOUT = "Adjusting entries. On September 1 the company paid $7,200 for a 12-month insurance policy. On April 1 it bought a press for $54,000 with an 8-year life. Employees earn $4,750 for a five-day week. Brazos Outfitters uses a periodic inventory system.";
describe("lesson questions said without his name (Dec 9, Jake: yes, with the same limits)", () => {
  it("questions about the work pass", () => {
    for (const s of ["wait why is it only nine months", "Why is it three days and not five?", "how is the insurance found in this step"]) expect(lessonLine(s, ABOUT), s).toBe(true);
    // (Dec 11: a pointing question passes only when its words are the problem's own; "break even" isn't in this one,
    //  so until the sorter is ready it needs his name)
    expect(lessonLine("how is the break even found in this step", ABOUT)).toBe(false);
  });
  it("room talk with numbers or business words still stays on the Mac", () => {
    for (const s of ["why is it nine already", "why is my mom's flight three hours late", "why is she five minutes late", "what do you want for dinner", "how was the game", "why is my credit card declined", "what time is it"]) expect(lessonLine(s, ABOUT), s).toBe(false);
  });
});

describe("Dec 9 review: room talk that must still do nothing", () => {
  it("everyday business words never send a line to the cloud on their own", () => {
    for (const s of ["how much are your expenses this month", "why are textbooks such an expense", "how much revenue did taylor swift make", "what's the markup on those shoes", "how much inventory does target have", "what's your prepaid plan", "how is the equity in your house", "how do i break even on this bet", "how do you split expenses with roommates"]) expect(lessonLine(s, ABOUT), s).toBe(false);
  });
  it("a part that is mentioned, not asked for, never moves him", () => {
    for (const s of ["there's no part c", "the homework has no part c", "i think there's no part d", "she literally said no part c", "wait there is no part b", "honestly i mean part c"]) expect(localCommand(s, lesson), s).toBeNull();
    expect(localCommand("Actually, just do part C.", lesson)).toBe("cmd:only:C");
    expect(localCommand("No, do part B.", lesson)).toBe("cmd:part:B");
  });
  it("number words: only a number right before a unit", () => {
    for (const s of ["how many days is this one", "how many units is that one", "why is half the year gone", "why is it nine already"]) expect(lessonLine(s, ABOUT), s).toBe(false);
  });
  it("back to work, restart, start again: not lesson moves", () => {
    expect(localCommand("Okay, back to work.", lesson)).toBeNull();
    expect(localCommand("Restart.", lesson)).toBeNull();
    expect(localCommand("Start again.", lesson)).toBeNull();
  });
  it("skip right after 'Ready for part B?' is not a move made on the Mac", () => {
    expect(localCommand("Skip this one.", waiting)).toBeNull();
    expect(localCommand("Okay skip this one.", waiting)).toBeNull();
  });
  it("a short stuck run collapses too", () => {
    expect(localCommand("start over start over start", waiting)).toBe("cmd:part:A");
    expect(localCommand("start over start over start", lesson)).toBeNull(); // (L2, Dec 12: needs "Milo" unless he is waiting)
    expect(localCommand("hold on hold on hold", lesson)).toBe("cmd:stop");
  });
});

describe("Dec 9, second review", () => {
  it("numbers with units in everyday talk stay on the Mac", () => {
    for (const s of ["how was your two weeks in mexico", "why are we leaving in two days", "why does the refund take five days", "how is a coffee already six dollars", "why do you need twenty dollars", "how are you paying back the fifty dollars", "why is the lease twelve months", "how did you make a hundred dollars", "why did it take three weeks to ship", "how is spring break only two weeks away", "why is it two weeks until break", "why is it twenty dollars"]) expect(lessonLine(s, ABOUT), s).toBe(false);
  });
  it("skip right after 'Ready for part B?' never starts part B on the Mac", () => {
    for (const s of ["skip this one", "skip that one"]) expect(parseLessonNav(s, { waiting: true }), s).toBeNull();
    for (const s of ["Skip to part C.", "Let's skip to part D."]) expect(localCommand(s, waiting), s).not.toBeNull();
    expect(localCommand("Skip it.", lesson)).toBeNull(); // (a song, not a lesson)
    expect(localCommand("Skip this one.", lesson)).toBe("cmd:next");
  });
  it("a weak business word with one generic shared word stays on the Mac", () => {
    expect(lessonLine("how much inventory does your store have", "A store buys shoes for $40 and sells them for $65 at the end of the year.")).toBe(false);
  });
  it("from the top / back to the start: not moves", () => {
    for (const s of ["From the top.", "Back to the start."]) expect(localCommand(s, lesson), s).toBeNull();
  });
});

describe("Dec 9, third review and the big-assistant phrase set", () => {
  it("card, loan and phone talk with class words stays on the Mac", () => {
    for (const s of ["where's my debit card?", "what's my debit card number?", "what's my debit pin?", "why was I debited twice?", "how do I pay with debit?", "how much depreciation on my truck?", "how does my loan amortize?", "what's the salvage value of my car?", "how much interest accrued on my card?", "which journal entry did you post on insta?", "why is it a straight line on the road?", "what's unearned income?"]) expect(lessonLine(s, ABOUT), s).toBe(false);
  });
  it("the ways people steer a voice lesson (Gemini Live style) work without his name", () => {
    const c = (s: string, w = false) => localCommand(s, w ? waiting : lesson);
    expect(c("Go on to the next part.")).toBe("cmd:next");
    expect(c("Skip ahead.")).toBe("cmd:next");
    expect(c("Go back a step.")).toBe("cmd:back");
    expect(c("Previous step.")).toBe("cmd:back");
    expect(c("What's next?", true)).toBe("cmd:next");
    expect(c("Sounds good.", true)).toBe("cmd:next");
    expect(c("What's next?")).toBeNull(); // (mid-part it may be a question about the show on TV)
    expect(c("Sounds good.")).toBeNull();
  });
});

describe("Dec 9, fourth review", () => {
  it("class words alone never send a line: a year, a card or a bank in the problem changes nothing", () => {
    // (a problem that itself shares two words with the line, e.g. "card" and "month", passes on main too: a
    //  follow-up for the on-Mac judge of meaning)
    for (const about of [ABOUT, "The critical value is 1.96. The line of best fit. Median household income."]) for (const s of ["how much did my car depreciate this year?", "how much did your phone depreciate this year?", "how much interest accrued on my card this month?", "why did the bank debit me twice this week?", "what's the salvage value of my car?", "what's the straight line distance to dallas?", "what's unearned income?", "where's my debit card from the bank?", "where's my debit card?"]) expect(lessonLine(s, about), s).toBe(false);
  });
  it("after 'Ready for part B?': I'm good is not a yes, and skip ahead with filler is not a move", () => {
    for (const s of ["I'm good.", "I'm good, thanks.", "All good."]) expect(localCommand(s, waiting), s).toBeNull();
    for (const s of ["Just skip ahead.", "Just skip this step.", "Skip ahead."]) expect(localCommand(s, waiting), s).toBeNull();
  });
});

describe("Dec 9, final review", () => {
  it("the new skip and step moves never leave the Mac as text", () => {
    for (const s of ["skip this one", "skip that one", "skip ahead", "skip this step", "yeah skip that one", "ok skip this one", "can you skip this one", "skip this one please", "previous step", "the step before", "back a step", "go back a step"]) {
      expect(lessonLine(s, ABOUT), s).toBe(false);
      expect(localCommand(s, { ...waiting, single: true }), s).toBeNull();
    }
  });
  it("price talk with a number word stays on the Mac", () => {
    for (const s of ["why is it twenty dollars", "why is it three dollars"]) expect(lessonLine(s, ABOUT + " $4,750 dollars"), s).toBe(false);
  });
});
