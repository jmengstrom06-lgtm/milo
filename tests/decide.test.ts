// Every instant decision Milo makes without his brain. Rule: only WHOLE short commands match.
// Each real bug Jake hit is a test here, so it can't come back.
import { describe, expect, it } from "vitest";
import { fastDecide, stripFiller, type DecideState } from "../src/renderer/decide";

const NOTHING: DecideState = { kitOpen: null, researchOpen: false, toolOpen: false, lessonOpen: false, hasLastAnswer: false };
const SHEET: DecideState = { ...NOTHING, kitOpen: "sheet" };
const STUDY: DecideState = { ...NOTHING, kitOpen: "study" };
const RESEARCH: DecideState = { ...NOTHING, researchOpen: true };
const d = (t: string, s = NOTHING) => fastDecide(t, s);

describe("real bugs (from the logs) never come back", () => {
  it("'close that tab with the histogram' with the Sheet open goes to the brain, NOT Chrome", () => {
    expect(d("Milo, would you close that tab with the histogram on it for me?", SHEET)).toBeNull();
    expect(d("close the tab with the histogram on it and close the Chrome tab.", SHEET)).toBeNull();
  });
  it("'Uh, can you close that now and open up your notes...' closes the Sheet, then does the rest", () => {
    expect(d("Uh, can you close that now and open up your notes and then make a note that I have a flight", SHEET)).toEqual({
      do: "close_own",
      then: "open up your notes and then make a note that i have a flight",
    });
  });
  it("'close that Chrome browser. I meant one of the things you can do...' closes Chrome, then the rest", () => {
    const f = d("close that Chrome browser. I meant one of the things you can do for me. Like, open up the sheets", STUDY);
    expect(f?.do).toBe("close_chrome_then");
  });
  it("a long 'close…' sentence with an app open is never swallowed", () => {
    expect(d("close that Chrome browser and open my sheets", STUDY)).toBeNull();
  });
  it("'open up Sheets' = Milo's Sheet, never Google Sheets", () => {
    expect(d("open up Sheets.", STUDY)).toEqual({ do: "open_kit", app: "sheet" });
    expect(d("open sheets")).toEqual({ do: "open_kit", app: "sheet" });
    expect(d("open google sheets")).toBeNull();
  });
});

describe("filler", () => {
  it.each([
    ["Uh, cool, close that", "close that"],
    ["Okay, so, um, open sheets", "open sheets"],
    ["Milo, next", "next"],
    ["so what's the weather", "what's the weather"],
  ])("%s", (a, b) => expect(stripFiller(a)).toBe(b));
  it("doesn't eat real words", () => expect(stripFiller("solve this")).toBe("solve this"));
});

describe("Milo's own things", () => {
  it.each(["close that", "close it", "close the sheet", "cool, close the sheet", "get rid of this", "close this tab", "done", "thanks"])("%s closes the open app", (t) =>
    expect(d(t, SHEET)?.do).toBe("close_own")
  );
  it("close + then", () => expect(d("close the sheet and then open notes", SHEET)).toEqual({ do: "close_own", then: "open notes" }));
  it("research box: 'close this tab' is the box", () => expect(d("close this tab", RESEARCH)?.do).toBe("close_own"));
  it("resize", () => {
    expect(d("make it full screen", SHEET)).toEqual({ do: "resize", size: "full" });
    expect(d("smaller", SHEET)).toEqual({ do: "resize", size: "compact" });
  });
  it("'close chrome' with an app open is NOT Milo's app", () => expect(d("close chrome", SHEET)).toBeNull());
});

describe("computer shortcuts only when the whole command is one", () => {
  it.each(["copy", "paste that", "undo", "select all", "close this tab", "close the window", "new tab", "open a new chrome tab", "next tab", "zoom in", "refresh", "go back", "scroll down", "quit spotify"])(
    "%s",
    (t) => expect(d(t)?.do).toBe("shortcut")
  );
  it.each([
    "close that tab with the histogram on it",
    "copy the story and paste it into my notes",
    "make a note that my bio exam is friday",
    "new tab and search for tcu basketball",
    "save that to my notes",
    "go back to the sheet",
  ])("%s -> brain", (t) => expect(d(t)?.do === "shortcut").toBe(false));
  it("no shortcuts during a homework lesson", () => expect(d("copy", { ...NOTHING, lessonOpen: true })).toBeNull());
});

describe("kit instants", () => {
  it("menu, classes, pocket", () => {
    expect(d("what can you do?")?.do).toBe("kit_menu");
    expect(d("my classes are stats, english and bio")).toEqual({ do: "classes", text: "stats, english and bio" });
    expect(d("hold this")?.do).toBe("hold");
    expect(d("drop it in ChatGPT")).toEqual({ do: "drop", target: "chatgpt" });
    expect(d("save that to my notes")).toBeNull(); // nothing to save yet
    expect(d("save that to my notes", { ...NOTHING, hasLastAnswer: true })?.do).toBe("save_notes");
  });
  it.each([
    ["open notes", "notes"],
    ["open your sketch pad", "sketch"],
    ["pull up the planner", "planner"],
    ["open excel", "sheet"],
    ["open the spreadsheet", "sheet"],
  ])("%s", (t, app) => expect(d(t)).toEqual({ do: "open_kit", app }));
});

describe("misheard commands", () => {
  it.each([
    ["Milo closed the message tab.", "close the message tab."],
    ["Milo, closed messages", "close messages"],
    ["opened sketch", "open sketch"],
  ])("%s", (a, b) => expect(stripFiller(a)).toBe(b));
  it("leaves normal sentences alone", () => {
    expect(stripFiller("the store closed early")).toBe("the store closed early");
    expect(stripFiller("I opened it already")).toBe("I opened it already");
  });
});

import { parseHomework, parsePlanVoice } from "../src/renderer/decide";
describe("start my homework", () => {
  it.each([
    ["Milo, start my stats homework", "stats"],
    ["let's start my bio lab", "bio"],
    ["help me get started on my English essay", "english"],
    ["I need to work on my calc problem set", "calc"],
    ["start my homework", ""],
    ["start my homework for chem", "chem"],
    ["make a game plan for my history paper", "history"],
  ])("%s", (said, target) => expect(parseHomework(said)).toEqual({ kind: "start", target, here: false }));
  it.each(["start this", "help me start this", "let's tackle this assignment", "get started", "break this down"])("here: %s", (said) =>
    expect(parseHomework(said)).toMatchObject({ kind: "start", here: true }));
  it.each([["pick up my stats homework", "stats"], ["resume my essay", ""], ["where was i", ""], ["back to my bio lab", "bio"]])("resume: %s", (said, target) =>
    expect(parseHomework(said)).toEqual({ kind: "resume", target, here: false }));
  it.each(["start a timer", "what's my homework", "do this whole worksheet", "open sketch", "lock in for 25 minutes", "start the lock in"])("not: %s", (said) => expect(parseHomework(said)).toBeNull());
});
describe("plan voice", () => {
  it("done / next", () => {
    expect(parsePlanVoice("next", false)).toEqual({ do: "done", step: undefined });
    expect(parsePlanVoice("I finished step 2", false)).toEqual({ do: "done", step: 2 });
    expect(parsePlanVoice("done", true)).toBeNull(); // notebook owns "done" while a lesson is up
    expect(parsePlanVoice("check it off", true)).toMatchObject({ do: "done" });
  });
  it("with me / info / skip / close", () => {
    expect(parsePlanVoice("do this step with me", false)).toMatchObject({ do: "with_me" });
    expect(parsePlanVoice("walk me through step three", false)).toEqual({ do: "with_me", step: 3 });
    expect(parsePlanVoice("what's next", false)).toEqual({ do: "next_info" });
    expect(parsePlanVoice("skip this step", false)).toMatchObject({ do: "skip" });
    expect(parsePlanVoice("close the plan", false)).toEqual({ do: "close" });
    expect(parsePlanVoice("what's the capital of France", false)).toBeNull();
  });
});

import { parseRadar } from "../src/renderer/decide";
describe("deadline radar voice", () => {
  it.each([
    ["what's due", Infinity],
    ["Milo, what's due this week?", 7],
    ["what do I have due tomorrow", 1],
    ["is anything due today", 0],
    ["what's coming up", Infinity],
    ["do I have any homework due next week", 14],
    ["show me my deadlines", Infinity],
  ])("%s", (said, days) => expect(parseRadar(said, false)).toEqual({ do: "list", days }));
  it("scan / start / later", () => {
    expect(parseRadar("check D2L", false)).toEqual({ do: "scan" });
    expect(parseRadar("start the next one", false)).toEqual({ do: "start_first" });
    expect(parseRadar("start it", true)).toEqual({ do: "start_first" });
    expect(parseRadar("yeah let's do it", true)).toEqual({ do: "start_first" });
    expect(parseRadar("later", true)).toEqual({ do: "later" });
    expect(parseRadar("not now", true)).toEqual({ do: "later" });
  });
  it("leaves other things alone", () => {
    expect(parseRadar("start it", false)).toBeNull(); // no card up: that's not the radar's
    expect(parseRadar("later", false)).toBeNull();
    expect(parseRadar("what's the capital of France", false)).toBeNull();
    expect(parseRadar("start my stats homework", false)).toBeNull();
  });
});

import { newTimeWindow } from "../src/renderer/decide";
describe("a new time window is a follow-up, not a repeat", () => {
  // Dec 7 real logs: both were flagged "frustration" and showed "My bad, trying another way…"
  it.each([
    ["What to do this week?", "What about next week?"],
    ["What's due this week?", "What's due tomorrow?"],
    ["what's due today", "what about tonight and tomorrow"],
  ])("%s -> %s", (a, b) => expect(newTimeWindow(a, b)).toBe(true));
  it.each([
    ["What's due this week?", "what's due this week"],
    ["open my stats homework", "open the stats homework"],
    ["what's due tonight", "what is due today"],
  ])("%s -> %s is not", (a, b) => expect(newTimeWindow(a, b)).toBe(false));
});

import { firstOffer, parseOfferAnswer } from "../src/renderer/decide";
describe("first-minute offer", () => {
  const now = Date.parse("2026-11-22T12:00:00Z");
  it("picks urgent, then soonest, skips long-past", () => {
    const items = [
      { title: "Essay", due_iso: "2026-11-26T05:00:00Z" },
      { title: "Old quiz", due_iso: "2026-11-20T05:00:00Z" },
      { title: "Problem set", due_iso: "2026-11-24T05:00:00Z" },
      { title: "Lab", due_iso: "2026-11-27T05:00:00Z", urgent: true },
    ];
    expect(firstOffer(items, now)?.title).toBe("Lab");
    expect(firstOffer(items.filter((i) => !i.urgent), now)?.title).toBe("Problem set");
    expect(firstOffer([], now)).toBeNull();
  });
  it.each([
    ["yes", "together"],
    ["Yeah let's do it", "together"],
    ["help me", "together"],
    ["do it with me", "together"],
    ["do it for me", "do"],
    ["yes, do it for me", "do"],
    ["just do it", "do"],
    ["you do it", "do"],
    ["can you do it by yourself", "do"],
    ["do it for me and submit it", "do_submit"],
    ["do it and turn it in", "do_submit"],
    ["just do it and hand it in", "do_submit"],
    ["do it but don't submit it", "do"],
    ["no", "no"],
    ["not now", "no"],
    ["maybe later", "no"],
    ["what's the weather", null],
  ])("%s -> %s", (t, want) => expect(parseOfferAnswer(t)).toBe(want));
});

import { parseForecast as pf2 } from "../src/renderer/decide";
describe("final-grade question, course before the exam", () => {
  it("'on the Statistical Analysis final to get an A'", () =>
    expect(pf2("what do I need on the Statistical Analysis final to get an A?")).toEqual({ exam: "final", letter: "A", course: "Statistical Analysis" }));
  it("'on my stats midterm for a B'", () => expect(pf2("what do i need on my stats midterm for a B")).toEqual({ exam: "midterm", letter: "B", course: "stats" }));
});

describe("the three ways to start an assignment", () => {
  it.each([
    ["do it for me", "do"],
    ["just do the whole thing", "do"],
    ["help me", "together"],
    ["yeah let's do it together", "together"],
    ["teach me first", "teach"],
    ["can you explain it first", "teach"],
    ["i don't understand this", "teach"],
    ["not now", "no"],
  ])("%s -> %s", (said, want) => expect(parseOfferAnswer(said)).toBe(want));
});

// Real failure, Dec 2 (Jake's log, 03:08 UTC): "what do I have to do this week" -> "One thing this week. First up:
// Journaling/Research Assignment". Then "Milo, do the entire thing for me right now." ran a worksheet sweep on the
// D2L home page ("I don't see any questions to answer on this page", 23s). With the due list up, it means that assignment.
describe("'do the whole thing for me' with the due list up", () => {
  it.each([
    "do the entire thing for me right now",
    "Milo, do the entire thing for me right now.",
    "do the whole thing for me",
    "just do it for me",
    "do it for me",
  ])("%s -> do the first one", (said) => expect(parseRadar(said, true)).toEqual({ do: "do_first" }));
  it("still a plain start when they don't say for me", () => expect(parseRadar("do it", true)).toEqual({ do: "start_first" }));
  it("no list up: not the radar's", () => expect(parseRadar("do the entire thing for me right now", false)).toBeNull());
  it("the offer hears 'entire' too", () => expect(parseOfferAnswer("do the entire thing for me right now")).toBe("do"));
});

// Review of #130: with the due list up, these must never start a do-it-for-me job.
describe("due list: not an ask to do it", () => {
  it.each(["don't do it for me", "I don't want you to do it for me", "please don't do the whole thing for me", "I'm slammed", "I'm swamped this week", "I'm out of time, what else is due", "don't just do it for me", "I'd rather you didn't do it for me", "can you not do it for me"])(
    "%s",
    (said) => expect(parseRadar(said, true)?.do).not.toBe("do_first")
  );
  it("a negated offer answer is not a yes", () => expect(parseOfferAnswer("don't do it for me")).not.toBe("do"));
  it("still do: 'I don't know, just do it for me'", () => expect(parseOfferAnswer("I don't know, just do it for me")).toBe("do"));
  it("'and turn it in' on the list still means do the first one (never submitted)", () =>
    expect(parseRadar("do the entire thing for me and turn it in", true)).toEqual({ do: "do_first" }));
});
