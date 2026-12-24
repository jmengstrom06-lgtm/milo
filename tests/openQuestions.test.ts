// Reopened-mic privacy, part A, free unit tests (SPEC2 section 5, "Free unit tests"). Pure: no App, no Ears, no network.
//
// src/renderer/openQuestions.ts does not exist on this base: that is the expected failure. The builder pastes the file of
// SPEC2 section 3.1 and adds paceChoice to src/renderer/problemQueue.ts, and never edits this test.
//
// Table driven: [what the line is, the state, the line, the expected question (or null)]. The state is only what Milo has
// open right now (see OpenState); every row names the one thing that is open, so a row that expects null proves the line
// is NOT an answer to anything he asked.
import { describe, expect, it } from "vitest";
import { ASK_MS, openReply, quietDrop, stopLine, type OpenReply, type OpenState } from "../src/renderer/openQuestions";
import { paceChoice, queueVoice } from "../src/renderer/problemQueue";

const NOW = 5_000_000;
const NONE: OpenState = { now: NOW, lastSaid: "", saidAt: 0, opening: false, queue: null, lesson: null, walkAt: 0, workedAt: 0, offer: null, task: false, googleAt: 0, feedAt: 0, local: false };
const S = (o: Partial<OpenState> = {}): OpenState => ({ ...NONE, ...o });
const ago = (ms: number) => NOW - ms;
const ABOUT = "Equipment costs 50,000 with a 5,000 salvage value and a 10 year life. Straight-line depreciation expense for one year.";
const LESSON = (o: Partial<NonNullable<OpenState["lesson"]>> = {}) => ({ multi: false, waiting: false, about: ABOUT, free: 0, ...o });

type Row = [name: string, state: OpenState, line: string, want: OpenReply | null];
const run = (rows: Row[]) =>
  it.each(rows)("%s: %j", (_name, state, line, want) => {
    expect(openReply(line, state)).toEqual(want);
  });

describe("the shapes the builder must use", () => {
  it("ASK_MS holds the freshness window of each kind of question, in milliseconds", () => {
    expect(ASK_MS).toEqual({ said: 30e3, lesson: 20e3, walk: 90e3, offer: 90e3, google: 60e3, feed: 60e3, queue: 120e3 });
  });
  it("an empty line answers nothing", () => {
    expect(openReply("", S({ queue: { choosing: true }, saidAt: ago(1000) }))).toBeNull();
    expect(openReply("   ", S({ task: true }))).toBeNull();
    expect(openReply("...", S({ task: true }))).toBeNull();
  });
  it("with nothing open, nothing is an answer (except stop, speed and repeat, which need no question)", () => {
    for (const line of ["yes", "no", "ok", "next", "do it", "teach it", "go", "open study", "help me", "not now"]) expect(openReply(line, S()), line).toBeNull();
  });
});

describe("row 1: a set of problems waits on the student (choosing)", () => {
  const st = S({ queue: { choosing: true }, saidAt: ago(5000), lastSaid: "I see five problems here. All of them nonstop, or one at a time?" });
  run([
    ["choosing", st, "nonstop", { q: "queue" }],
    ["choosing", st, "non-stop", { q: "queue" }],
    ["choosing", st, "straight through", { q: "queue" }],
    ["choosing", st, "one at a time", { q: "queue" }],
    ["choosing", st, "all of them", { q: "queue" }],
    ["choosing", st, "next", { q: "queue" }],
    ["choosing", st, "let's do all of them nonstop", { q: "queue" }],
    ["choosing", st, "Milo, nonstop", { q: "queue" }],
    ["choosing", st, "open all my notes", null],
    ["choosing", st, "open study", null],
    ["choosing", st, "tell sarah i want all of them", null],
    ["choosing, his question 3 minutes old", S({ queue: { choosing: true }, saidAt: ago(180e3) }), "nonstop", null],
    ["choosing, his last line never finished", S({ queue: { choosing: true }, saidAt: 0 }), "nonstop", null],
    ["no set", S({ saidAt: ago(5000) }), "nonstop", null],
  ]);
});

describe("row 1: a set of problems waits on the student (waiting for next)", () => {
  const st = S({ queue: { choosing: false }, saidAt: ago(5000), lastSaid: "Say next for number 4." });
  run([
    ["waiting", st, "next", { q: "queue" }],
    ["waiting", st, "yes", { q: "queue" }],
    ["waiting", st, "do the rest", { q: "queue" }],
    ["waiting", st, "stop", { q: "queue" }],
    ["waiting", st, "that's enough", { q: "queue" }],
    ["waiting", st, "go ahead", { q: "queue" }],
    ["waiting", st, "okay next one", { q: "queue" }],
    ["waiting", st, "yes open my notes", null],
    ["waiting", st, "open study", null],
    ["waiting", st, "next week i have a quiz on chapter three", null],
    ["waiting, stale", S({ queue: { choosing: false }, saidAt: ago(130e3) }), "next", null],
  ]);
  it("the choosing and waiting words are the real parsers: queueVoice for waiting, paceChoice for choosing", () => {
    expect(queueVoice("do the rest")).toBe("nonstop");
    expect(queueVoice("that's enough")).toBe("stop");
    expect(paceChoice("nonstop")).toBe("all");
    expect(paceChoice("one at a time")).toBe("one");
    expect(paceChoice("open study")).toBeNull();
  });
});

describe("paceChoice (the two regexes of App.tsx 5166, moved, not changed)", () => {
  it.each([
    ["one at a time", "one"],
    ["one by one", "one"],
    ["each one", "one"],
    ["stop after each", "one"],
    ["wait", "one"],
    ["continue", "one"],
    ["next", "one"],
    ["go ahead", "one"],
    ["start", "one"],
    ["nonstop", "all"],
    ["non-stop", "all"],
    ["all of them", "all"],
    ["do every one", "all"],
    ["straight through", "all"],
    ["the whole thing", "all"],
    ["them all", "all"],
    ["let's do all of them nonstop", "all"],
    ["one at a time, not all", "one"], // (one wins when both appear, as on main)
    ["open study", null],
    ["hello there", null],
    ["", null],
  ] as const)("%j is %j", (line, want) => {
    expect(paceChoice(line)).toBe(want);
  });
});

describe("row 10: the homework offer ('want help doing it, want me to do it, or teach it first?')", () => {
  const st = S({ offer: { at: ago(5000), mode: "full" } });
  run([
    ["offer 5 s old", st, "help me", { q: "offer", a: "together" }],
    ["offer 5 s old", st, "do it for me", { q: "offer", a: "do" }],
    ["offer 5 s old", st, "you do it", { q: "offer", a: "do" }],
    ["offer 5 s old", st, "teach me first", { q: "offer", a: "teach" }],
    ["offer 5 s old", st, "not now", { q: "offer", a: "no" }],
    ["offer 5 s old", st, "do it and turn it in", { q: "offer", a: "do_submit" }],
    ["offer 5 s old", st, "Milo, help me", { q: "offer", a: "together" }],
    ["offer 5 s old", st, "please open study", null],
    ["offer 5 s old", st, "go open study", null],
    ["offer 5 s old", st, "start a study set for chapter 3", null],
    ["offer 5 s old", st, "help me find my keys", null],
    ["offer 5 s old", st, "did you turn in the rent check", null],
    ["offer 5 s old", st, "open all my notes", null],
    ["offer 200 s old", S({ offer: { at: ago(200e3), mode: "full" } }), "help me", null],
    ["offer 200 s old", S({ offer: { at: ago(200e3), mode: "full" } }), "do it for me", null],
    ["offer 200 s old", S({ offer: { at: ago(200e3), mode: "full" } }), "not now", null],
    ["do_only offer, 5 s old", S({ offer: { at: ago(5000), mode: "do_only" } }), "explain this", null],
    ["do_only offer, 5 s old", S({ offer: { at: ago(5000), mode: "do_only" } }), "help me", null],
    ["do_only offer, 5 s old", S({ offer: { at: ago(5000), mode: "do_only" } }), "do it for me", null],
    ["no offer", S(), "help me", null],
  ]);
  // (part C, C6: a bare "sure" no longer picks one of the three; this row read { q: "offer", a: "together" } before)
  it.each(["go ahead", "start", "sure", "yes", "ok"])("offer 5 s old: %j picks none of the three", (line) => {
    expect(openReply(line, st)).not.toMatchObject({ q: "offer", a: "together" });
  });
});

describe("rows 7 and 9: a lesson is up (parts, controls, a line about the work)", () => {
  const multi = S({ lesson: LESSON({ multi: true }), saidAt: ago(5000), lastSaid: "Here is part A." });
  const one = S({ lesson: LESSON(), saidAt: ago(5000), lastSaid: "Here is the first step." });
  run([
    ["lesson with parts", multi, "next", { q: "nav" }],
    ["lesson with parts", multi, "go back", { q: "nav" }],
    ["lesson with parts", multi, "repeat that", { q: "nav" }],
    ["lesson with parts, waiting on 'Ready for part B?'", S({ lesson: LESSON({ multi: true, waiting: true }), saidAt: ago(5000), lastSaid: "Ready for part B?" }), "yes", { q: "nav" }],
    ["lesson with parts, waiting on 'Ready for part B?'", S({ lesson: LESSON({ multi: true, waiting: true }), saidAt: ago(5000), lastSaid: "Ready for part B?" }), "ready", { q: "nav" }],
    ["lesson with parts, waiting on 'Ready for part B?'", S({ lesson: LESSON({ multi: true, waiting: true }), saidAt: ago(5000), lastSaid: "Ready for part B?" }), "ok", { q: "nav" }],
    ["lesson", one, "explain it differently", { q: "reexplain" }],
    ["lesson", one, "i don't get it", { q: "reexplain" }],
    ["lesson", one, "how did you get that", { q: "lesson_line" }],
    ["lesson", one, "keep going", { q: "lesson_line" }],
    ["lesson with parts", multi, "do part b for me", { q: "lesson_line" }],
    ["lesson", one, "i still don't get it why she left", null],
    ["lesson", one, "email professor smith one more time", null],
    ["lesson", one, "open study", null],
    ["lesson", one, "quiz me on chapter 3", null],
    ["lesson", one, "what do you want for dinner", null],
    ["lesson", one, "open my notes", null],
    ["lesson", one, "tell sarah i failed the chem exam", null],
    ["his line ended 30 s ago", S({ lesson: LESSON(), saidAt: ago(30e3) }), "how did you get that", null],
    ["his line ended 30 s ago", S({ lesson: LESSON(), saidAt: ago(30e3) }), "explain it differently", null],
    ["his line never ended", S({ lesson: LESSON(), saidAt: 0 }), "how did you get that", null],
    ["no lesson", S({ saidAt: ago(5000) }), "how did you get that", null],
    ["no lesson", S({ saidAt: ago(5000) }), "explain it differently", null],
    ["no lesson", S({ saidAt: ago(5000) }), "next", null],
  ]);
  describe("the limit: two no-name lesson lines in a row, not for 'explain again' and 'keep going'", () => {
    const two = S({ lesson: LESSON({ free: 2 }), saidAt: ago(5000) });
    run([
      ["2 in a row already", two, "how did you get that", null],
      ["2 in a row already", two, "what's the next step", null],
      ["2 in a row already", two, "explain it differently", { q: "reexplain" }],
      ["2 in a row already", two, "keep going", { q: "lesson_line" }],
      ["1 in a row so far", S({ lesson: LESSON({ free: 1 }), saidAt: ago(5000) }), "how did you get that", { q: "lesson_line" }],
      ["0 in a row so far", S({ lesson: LESSON({ free: 0 }), saidAt: ago(5000) }), "how did you get that", { q: "lesson_line" }],
    ]);
  });
});

describe("rows 5 and 6: 'Want me to walk through it?' and 'Want me to show it with a fully worked example?'", () => {
  const walk = S({ lesson: LESSON(), walkAt: ago(5000) });
  const worked = S({ lesson: LESSON(), workedAt: ago(5000) });
  run([
    ["walk offer", walk, "walk me through it", { q: "walk" }],
    ["walk offer", walk, "show me", { q: "walk" }],
    ["walk offer", walk, "yeah sure", { q: "walk" }],
    ["walk offer", walk, "not now", { q: "walk" }],
    ["walk offer", walk, "i'm good", { q: "walk" }],
    ["walk offer", walk, "i got it", { q: "walk" }],
    ["walk offer", walk, "go ahead", { q: "walk" }],
    ["walk offer", walk, "no thanks", { q: "walk" }],
    ["walk offer", walk, "yes but why is it three days", null],
    ["walk offer", walk, "open study", null],
    ["walk offer, 2 minutes old", S({ lesson: LESSON(), walkAt: ago(120e3) }), "walk me through it", null],
    ["walk offer, 2 minutes old", S({ lesson: LESSON(), walkAt: ago(120e3) }), "not now", null],
    ["no lesson, walk offer stale flag", S({ walkAt: ago(5000) }), "walk me through it", null],
    ["worked offer", worked, "show me", { q: "worked" }],
    ["worked offer", worked, "yes please", { q: "worked" }],
    ["worked offer", worked, "no thanks", { q: "worked" }],
    ["worked offer", worked, "yes but why is it three days", null],
    ["worked offer, 2 minutes old", S({ lesson: LESSON(), workedAt: ago(120e3) }), "show me", null],
  ]);
});

describe("row 4: 'Want me to teach it, or do it and show my work?'", () => {
  const st = S({ opening: true });
  run([
    ["opening pending", st, "teach it", { q: "opening" }],
    ["opening pending", st, "Teach it, please.", { q: "opening" }],
    ["opening pending", st, "do it", { q: "opening" }],
    ["opening pending", st, "the first one", { q: "opening" }],
    ["opening pending", st, "explain it to me", { q: "opening" }],
    ["opening pending, 10 words with teach in it", st, "i would like you to teach it to me please", null],
    ["opening pending", st, "open study", null],
    ["opening pending", st, "tell sarah to do it for me later today please", null],
    ["no opening", S(), "teach it", null],
    ["no opening", S(), "do it", null],
  ]);
});

describe("row 14: his last line asked a yes / no question and ended under 30 s ago", () => {
  const asked = S({ lastSaid: "Want me to draft it?", saidAt: ago(5000) });
  run([
    ["his question 5 s old", asked, "yes", { q: "said", yes: true }],
    ["his question 5 s old", asked, "no", { q: "said", yes: false }],
    ["his question 5 s old", asked, "ok", { q: "said", yes: true }],
    ["his question 5 s old", asked, "yes please", { q: "said", yes: true }],
    ["his question 5 s old", asked, "yes open study", null],
    ["his question 5 s old", asked, "ok open study", null],
    ["his question 5 s old", asked, "open study", null],
    ["his question 5 s old", asked, "yes please open study", null],
    ["his question 45 s old", S({ lastSaid: "Want me to draft it?", saidAt: ago(45e3) }), "yes", null],
    ["his question 45 s old", S({ lastSaid: "Want me to draft it?", saidAt: ago(45e3) }), "no", null],
    ["no question", S({ lastSaid: "Here is your due list for this week.", saidAt: ago(5000) }), "yes", null],
    ["no question", S({ lastSaid: "Here is your due list for this week.", saidAt: ago(5000) }), "not now", null],
    ["no line of his at all", S({ lastSaid: "", saidAt: 0 }), "yes", null],
    ["his line never finished", S({ lastSaid: "Want me to draft it?", saidAt: 0 }), "yes", null],
    ["the paper review is open: a bare yes is its accept", S({ lastSaid: "Want me to draft it?", saidAt: ago(5000), local: true }), "yes", null],
    ["the paper review is open: a bare no", S({ lastSaid: "Want me to draft it?", saidAt: ago(5000), local: true }), "no", null],
  ]);
});

describe("rows 11 to 13: a hands task, a Gmail draft or event, the calendar backup", () => {
  run([
    ["a hands task asked", S({ task: true }), "yes", { q: "task", yes: true }],
    ["a hands task asked", S({ task: true }), "no", { q: "task", yes: false }],
    ["a hands task asked", S({ task: true }), "yes please", { q: "task", yes: true }],
    ["a hands task asked", S({ task: true }), "not now", { q: "task", yes: false }],
    ["a hands task asked", S({ task: true }), "ok cool", null],
    ["a hands task asked", S({ task: true }), "sure whatever", null],
    ["a hands task asked", S({ task: true }), "yes open study", null],
    ["a hands task asked", S({ task: true }), "open study", null],
    ["a draft waits, 5 s old", S({ googleAt: ago(5000) }), "yes", { q: "google", yes: true }],
    ["a draft waits, 5 s old", S({ googleAt: ago(5000) }), "no", { q: "google", yes: false }],
    ["a draft waits, 5 s old", S({ googleAt: ago(5000) }), "send it", { q: "google", yes: true }], // (a yes only reaches googleVoice, which never sends without the name: part B5)
    ["a draft waits, 5 s old", S({ googleAt: ago(5000) }), "yes send it to everyone", null],
    ["a draft waits, 90 s old", S({ googleAt: ago(90e3) }), "yes", null],
    ["a draft waits, 90 s old", S({ googleAt: ago(90e3) }), "no", null],
    ["the backup offer, 5 s old", S({ feedAt: ago(5000) }), "not now", { q: "feed", yes: false }],
    ["the backup offer, 5 s old", S({ feedAt: ago(5000) }), "yes", { q: "feed", yes: true }],
    ["the backup offer, 5 s old", S({ feedAt: ago(5000) }), "yes open study", null],
    ["the backup offer, 90 s old", S({ feedAt: ago(90e3) }), "not now", null],
    ["a task and a draft are both open: the task is asked first", S({ task: true, googleAt: ago(5000) }), "yes", { q: "task", yes: true }],
    ["a draft and the backup are both open: the draft is asked first", S({ googleAt: ago(5000), feedAt: ago(5000) }), "yes", { q: "google", yes: true }],
    ["a task is open and his line asked too: the task is asked first", S({ task: true, lastSaid: "Should I pick 3 pm?", saidAt: ago(5000) }), "no", { q: "task", yes: false }],
  ]);
});

describe("rows 2, 3 and 8: stop, talk speed and repeat need no question", () => {
  run([
    ["no question open", S(), "stop", { q: "stop" }],
    ["no question open", S(), "can you stop", { q: "stop" }],
    ["no question open", S(), "you can stop now", { q: "stop" }],
    ["no question open", S(), "that's enough", { q: "stop" }],
    ["no question open", S(), "stop doing that right now", { q: "stop" }],
    ["no question open", S(), "quit it", { q: "stop" }],
    ["no question open", S(), "please stop", { q: "stop" }],
    ["no question open", S(), "shut up", { q: "stop" }],
    ["no question open", S(), "Milo, stop", { q: "stop" }],
    ["no question open", S(), "pause the video", null],
    ["no question open", S(), "wait open study", null],
    ["no question open", S(), "stop by the store", null],
    ["no question open", S(), "slow down", { q: "speed", dir: -1 }],
    ["no question open", S(), "talk faster", { q: "speed", dir: 1 }],
    ["no question open", S(), "slow down the video", null],
    ["something was said", S({ lastSaid: "Here is your due list for this week.", saidAt: ago(5000) }), "repeat that", { q: "repeat" }],
    ["something was said", S({ lastSaid: "Here is your due list for this week.", saidAt: ago(5000) }), "say that again", { q: "repeat" }],
    ["something was said", S({ lastSaid: "Here is your due list for this week.", saidAt: ago(5000) }), "email professor smith one more time", null],
    ["something was said", S({ lastSaid: "Here is your due list for this week.", saidAt: ago(5000) }), "repeat after me", null],
    ["nothing was said yet", S(), "repeat that", null],
    ["a set waits: stop is the set's own", S({ queue: { choosing: false }, saidAt: ago(5000) }), "stop", { q: "queue" }],
    ["a set waits but is stale: stop is the plain stop", S({ queue: { choosing: false }, saidAt: ago(300e3) }), "stop", { q: "stop" }],
  ]);
});

describe("stopLine (the whole line asks him to stop)", () => {
  it.each(["stop", "Stop.", "please stop", "can you stop", "could you please stop", "you can stop now", "that's enough", "thats enough", "that's enough now", "stop doing that right now", "stop talking", "quit it", "cut it out", "knock it off", "shut up", "be quiet", "quiet", "hush", "just stop", "okay stop"])("%j stops", (t) => {
    expect(stopLine(t)).toBe(true);
  });
  it.each(["pause the video", "wait open study", "stop by the store", "stop the music and open study", "don't stop", "i can't stop laughing", "open study", "yes", "what is enough", "enough about that, open my notes", ""])("%j does not", (t) => {
    expect(stopLine(t)).toBe(false);
  });
});

describe("quietDrop (thanks, okay, got it: not a missed name, dropped with no hint)", () => {
  it.each(["thanks", "Thanks.", "okay", "got it", "what", "ok thanks", "thank you milo", "thank you so much", "thanks a lot", "makes sense", "that makes sense", "uh huh", "mhm", "cool", "yeah", "wow", "huh", "good night", "bye", "ok cool great"])("%j is dropped quietly", (t) => {
    expect(quietDrop(t)).toBe(true);
  });
  it.each(["open study", "thanks open study", "okay open my notes", "tell sarah thanks", "what's due this week", "yes please open study", "make me a study set", "do the whole worksheet", ""])("%j is not", (t) => {
    expect(quietDrop(t)).toBe(false);
  });
});

describe("a line can answer only the question that is open (cross checks)", () => {
  it("the same 'yes' goes to the question that asked, and to no other", () => {
    expect(openReply("yes", S({ task: true }))).toEqual({ q: "task", yes: true });
    expect(openReply("yes", S({ googleAt: ago(1000) }))).toEqual({ q: "google", yes: true });
    expect(openReply("yes", S({ feedAt: ago(1000) }))).toEqual({ q: "feed", yes: true });
    expect(openReply("yes", S({ lastSaid: "Ready?", saidAt: ago(1000) }))).toEqual({ q: "said", yes: true });
    expect(openReply("yes", S())).toBeNull();
  });
  it("a line that is an answer to nothing is null in every state, however many things are open", () => {
    const everything = S({
      now: NOW,
      lastSaid: "Want me to draft it?",
      saidAt: ago(1000),
      opening: true,
      queue: { choosing: false },
      lesson: LESSON({ multi: true }),
      walkAt: ago(1000),
      workedAt: ago(1000),
      offer: { at: ago(1000), mode: "full" },
      task: true,
      googleAt: ago(1000),
      feedAt: ago(1000),
    });
    for (const line of ["open study", "tell sarah i failed the chem exam", "make me a study set for chapter 3", "what's due this week", "email professor smith", "do the whole worksheet and email my professor", "open my notes"]) expect(openReply(line, everything), line).toBeNull();
  });
});
