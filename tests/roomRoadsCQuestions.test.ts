// Part C, rules C6 to C10 (the questions) and the proof list's "student who answers or finishes a sentence".
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpeningAsk } from "../src/main/lessonParts";
import { bubbles, finish, flush, hear, hisLine, said, sayLine, TASK_YES_HOW, type World } from "./roomRoadsC.harness";
import { ANSWER_HINT, card, ITEM, NEW_HINT, opened, PAPER_HINT, research, reopen, room, RQ, saidThen, TASK, world, type Setup } from "./roomRoadsC.shared";

afterEach(() => void vi.useRealTimers());

// ---- the questions, each as it stands when it was asked `ago` ms ago -----------------------------------------------
const TEACH_OR_DO = "Want me to teach it, or do it and show my work?";
const SET = (choosing: boolean) => ({ waiting: true, choosing, nonstop: false, i: 0, problems: [{ label: "1" }, { label: "2" }, { label: "3" }] });
const q = {
  set: (choosing: boolean, ago = 2000): Setup => (w) => {
    w.env.problemQ.current = SET(choosing);
    hisLine(w, choosing ? "I see three problems here. All of them nonstop, or one at a time?" : "Say next for number 2.", ago);
  },
  offer: (ago = 2000): Setup => (w) => {
    w.env.offerRef.current = { mode: "full", at: Date.now() - ago, item: ITEM };
    hisLine(w, "Essay 2: want help doing it, want me to do it, or teach it first?", ago);
  },
  opening: (ago = 2000): Setup => (w) => {
    (w.env.opening.current as OpeningAsk).set(TEACH_OR_DO, "help me with this", Date.now() - ago);
    hisLine(w, TEACH_OR_DO, ago);
  },
  walk: (ago = 2000): Setup => (w) => {
    w.env.walkRef.current = { open: true, at: Date.now() - ago };
    hisLine(w, "Want me to walk through it?", ago);
  },
  worked: (ago = 2000): Setup => (w) => {
    w.env.workedAsk.current = { at: Date.now() - ago };
    hisLine(w, "Want me to show it with a fully worked example?", ago);
  },
  nav: (ago = 2000): Setup => (w) => {
    (w.env.partCtl.current as { waiting: () => boolean }).waiting = () => true;
    hisLine(w, "Ready for part B?", ago);
  },
  step: (ago = 2000): Setup => (w) => hisLine(w, "Here is the next step.", ago),
  task: (ago = 2000): Setup => (w) => {
    w.env.pendingTask.current = TASK;
    w.env.taskAskAt.current = Date.now() - ago;
    hisLine(w, "Should I add it to your calendar?", ago);
  },
  google: (ago = 2000): Setup => (w) => {
    w.env.pendingGoogle.current = { kind: "send", draftId: "d1", at: Date.now() - ago };
    hisLine(w, "I drafted it. Want me to send it?", ago);
  },
  feed: (ago = 2000): Setup => (w) => {
    w.env.feedOfferRef.current = { portal: "https://portal.example.test", at: Date.now() - ago };
    hisLine(w, "Want me to set up a calendar backup?", ago);
  },
  said: (ago = 2000): Setup => (w) => hisLine(w, "Want me to draft it?", ago),
};
const HANDLED = ["problemSetAnswer", "homeworkRoute", "offerAnswer", "taskAnswer", "googleVoice", "feedAnswer", "routeAgain", "lessonLine", "reexplain", "nav"];
const handled = (w: World) => HANDLED.filter((k) => w.calls(k).length > 0);
const routed = (w: World) => w.calls("route").map((a) => String(a[0]));
const noMissedName = (w: World) => expect(bubbles(w).filter((b) => /didn't catch/i.test(b))).toEqual([]);

describe("C6: 'go ahead', 'start', 'sure', 'yes', 'ok' do not pick one of three", () => {
  const WORDS = ["go ahead", "start", "sure", "yes", "ok"];
  it.each(WORDS)("the homework offer: '%s' picks nothing, he says the choices once more", async (line) => {
    const w = await world(q.offer());
    await room(w, line);
    expect([...w.calls("startHomework"), ...w.calls("doItForMe"), ...w.calls("teachFirst")], "nothing picked").toEqual([]);
    expect(w.env.offerRef.current, "the offer stays").not.toBeNull();
    expect(routed(w)).toEqual([]);
    expect(said(w).filter((s) => /help.*do it.*teach/i.test(s)).length, `the choices once more: ${JSON.stringify(said(w))}`).toBe(1);
    await reopen(w);
    await room(w, line, 1);
    expect(said(w).filter((s) => /help.*do it.*teach/i.test(s)).length, "not over and over").toBe(1);
  });
  it.each(WORDS)("the problem-set choice: '%s' picks nothing, he says the choices once more", async (line) => {
    const w = await world(q.set(true));
    await room(w, line);
    expect(w.calls("startProblems"), "nothing picked").toEqual([]);
    expect(w.env.problemQ.current, "the set is still waiting").not.toBeNull();
    expect(routed(w)).toEqual([]);
    expect(said(w).filter((s) => /nonstop.*one at a time/i.test(s)).length, `the choices once more: ${JSON.stringify(said(w))}`).toBe(1);
  });
  it.each(["All of them nonstop, or one at a time?", TEACH_OR_DO, "Which class was that one?", "What would you like me to open?"])("a bare yes does not answer %j", async (asked) => {
    const w = await world((x) => hisLine(x, asked, 2000));
    await room(w, "yes");
    expect(routed(w), "no fixed word goes on").toEqual([]);
    expect(w.calls("routeAgain")).toEqual([]);
  });
});

describe("C7: a line said before the question was up never answers it", () => {
  type Case = [kind: string, line: string, ask: Setup, lesson?: "one" | "multi"];
  const CASES: Case[] = [
    ["queue", "next", q.set(false, 0)],
    ["offer", "help me", q.offer(0)],
    ["opening", "teach it", q.opening(0)],
    ["task", "no", q.task(0)],
    ["google", "no", q.google(0)],
    ["feed", "not now", q.feed(0)],
    ["said", "yes", q.said(0)],
    ["walk", "yes", q.walk(0), "one"],
    ["worked", "yes", q.worked(0), "one"],
    ["nav", "ready", q.nav(0), "multi"],
    ["lesson line", "how did you get that", q.step(0), "one"],
    ["reexplain", "i don't get it", q.step(0), "one"],
  ];
  const nothingAnswered = (w: World) => {
    expect(handled(w), `no question was answered: ${JSON.stringify(opened(w))}`).toEqual([]);
    expect(opened(w)).toEqual([]);
  };
  it.each(CASES)("%s: '%s' said before he asked", async (_k, line, ask, lesson) => {
    const w = await world(undefined, lesson);
    await saidThen(w, line, ask);
    nothingAnswered(w);
  });
  it.each(CASES)("%s: '%s' said while he is still asking", async (_k, line, ask, lesson) => {
    const w = await world(undefined, lesson);
    await saidThen(w, line, (x) => {
      ask(x);
      x.env.saidStartAt.current = Date.now() - 200;
      x.env.saidDoneAt.current = Date.now() - 20_000; // (the line before; this one has not finished)
    });
    nothingAnswered(w);
  });
  it("judged by when it was SAID: a yes said in time whose words come back late still answers", async () => {
    const w = await world(q.said(10_000));
    sayLine(w.e);
    await flush();
    await vi.advanceTimersByTimeAsync(25_000);
    await hear(w, 0, "yes");
    await finish(w);
    expect(routed(w)).toEqual(["yes"]);
  });
});

describe("C8: two questions open: the newer one is answered", () => {
  const both = (older: Setup, newer: Setup): Setup => (w) => (older(w), newer(w));
  it("an older draft, a newer backup offer: 'yes' goes to the backup offer", async () => {
    const w = await world(both(q.google(30_000), q.feed(2000)));
    await room(w, "yes");
    expect(w.calls("feedAnswer").length, JSON.stringify(said(w))).toBe(1);
    expect(w.calls("googleVoice")).toEqual([]);
  });
  it("an older task, a newer backup offer: 'no' goes to the offer, the task stays", async () => {
    const w = await world(both(q.task(60_000), q.feed(2000)));
    await room(w, "no");
    expect(w.calls("feedAnswer").length).toBe(1);
    expect(w.env.pendingTask.current).toBe(TASK);
  });
  it("an older task, a newer draft: 'no' cancels the draft, the task stays", async () => {
    const w = await world(both(q.task(30_000), q.google(2000)));
    await room(w, "no");
    expect(w.calls("googleVoice").length).toBe(1);
    expect(w.env.pendingTask.current).toBe(TASK);
  });
  it("an older offer, a newer task: 'no' cancels the task, the offer stays", async () => {
    const w = await world(both(q.offer(40_000), q.task(2000)));
    await room(w, "no");
    expect(w.env.pendingTask.current).toBeNull();
    expect(w.env.offerRef.current).not.toBeNull();
  });
  it("an older draft, a newer 'Want me to draft it?': 'yes' answers the newer", async () => {
    const w = await world(both(q.google(30_000), q.said(2000)));
    await room(w, "yes");
    expect(routed(w)).toEqual(["yes"]);
    await vi.advanceTimersByTimeAsync(500);
    // (round 2, E5: the yes goes all the way to the newer question; the draft is only never touched by it)
    expect(w.env.pendingGoogle.current, "the draft still waits").not.toBeNull();
    expect(w.calls("google_send")).toEqual([]);
    expect(said(w)).toEqual([]);
  });
  it("an older backup offer, a newer draft: 'no' goes to the draft", async () => {
    const w = await world(both(q.feed(40_000), q.google(2000)));
    await room(w, "no");
    expect(w.calls("googleVoice").length).toBe(1);
    expect(w.env.feedOfferRef.current).not.toBeNull();
  });
});

describe("C9: never silent when the student may be answering", () => {
  it.each(["yes", "no", "nope", "yeah sure", "yes please"])("his question 40 s ago, '%s': one spoken hint, once per question", async (line) => {
    const w = await world(q.said(40_000));
    await room(w, line);
    expect(said(w)).toEqual([ANSWER_HINT]);
    expect(opened(w)).toEqual([]);
    noMissedName(w);
    await reopen(w);
    await room(w, line, 1);
    expect(said(w), "once per question").toEqual([ANSWER_HINT]);
    hisLine(w, "Want me to open it?", 40_000);
    await reopen(w);
    await room(w, line, 2);
    expect(said(w), "a new question hints again").toEqual([ANSWER_HINT, ANSWER_HINT]);
  });
  it.each(["the first one", "the second one"])("a choice the gate refuses ('%s') gets the hint", async (line) => {
    const w = await world(q.set(true, 10_000));
    await room(w, line);
    expect(said(w)).toEqual([ANSWER_HINT]);
    expect(w.calls("startProblems")).toEqual([]);
  });
  it.each<[string, Setup | undefined, string]>([
    ["no question at all", undefined, "yes"],
    ["a question 70 s ago", q.said(70_000), "yes"],
    ["a statement", (w) => hisLine(w, "Here is your due list.", 5000), "yes"],
    ["a long line with a question up", q.said(40_000), "yes i already told her we are coming on friday"],
    ["a line that is no answer", q.said(40_000), "open study"],
  ])("%s: nothing is said", async (_what, setup, line) => {
    const w = await world(setup);
    await room(w, line);
    expect(said(w)).toEqual([]);
    noMissedName(w);
    expect(bubbles(w).filter((b) => b && b !== NEW_HINT)).toEqual([]);
  });
  it.each(["open study", "tell sarah i failed the chem exam", "what's due this week"])("the bubble for '%s' says press the mic, never 'Didn't catch my name'", async (line) => {
    const w = await world();
    await room(w, line);
    expect(bubbles(w)).toContain(NEW_HINT);
    noMissedName(w);
  });
});

describe("C10: the paper review is up", () => {
  const paper: Setup = (w) => void (w.env.paperRef.current = { phase: "review" });
  it.each(["yes", "accept", "looks good", "Milo, yes"])("'%s' from a line that is not sure: the press Accept line, once", async (line) => {
    const w = await world(paper);
    await room(w, line);
    expect(w.calls("paperAccept")).toEqual([]);
    expect([...said(w), ...bubbles(w)], JSON.stringify(bubbles(w))).toContain(PAPER_HINT);
    await reopen(w);
    await room(w, line, 1);
    expect(said(w).filter((s) => s === PAPER_HINT).length, "said once at most").toBeLessThanOrEqual(1);
    expect(w.calls("paperAccept")).toEqual([]);
  });
});

// ---- the student who answers, or finishes a sentence --------------------------------------------------------------
type Student = [line: string, what: string, setup: Setup | undefined, works: (w: World) => void, lesson?: "one" | "multi"];
const calls = (name: string) => (w: World) => expect(w.calls(name).length, `${name}: ${JSON.stringify(opened(w))} ${JSON.stringify(said(w))}`).toBeGreaterThan(0);
const word = (yes: string) => (w: World) => expect(routed(w)).toEqual([yes]);
const says = (re: RegExp) => (w: World) => expect(said(w).some((s) => re.test(s)), JSON.stringify(said(w))).toBe(true);
/** On the card, waiting its countdown, with the rest of the sentence in it. */
const onCard = (rest: string) => (w: World) => {
  const sets = w.calls("setPendingCmd");
  expect(sets.length, JSON.stringify(opened(w))).toBe(1);
  expect(String(sets[0][0])).toContain(rest);
  expect(sets[0][1], "waits the countdown").toBe(false);
};
const half = (text: string): Setup => (w) => {
  w.env.lastCommand.current = text;
  w.env.lastCommandAt.current = Date.now() - 500;
  w.env.lastCommandSure.current = true;
};
const STUDENT: Student[] = [
  ["nonstop", "set choice", q.set(true), calls("startProblems")],
  ["one at a time", "set choice", q.set(true), calls("startProblems")],
  ["all of them", "set choice", q.set(true), calls("startProblems")],
  ["straight through", "set choice", q.set(true), calls("startProblems")],
  ["next", "set waiting", q.set(false), calls("problemsGo")],
  ["keep going", "set waiting", q.set(false), calls("problemsGo")],
  ["go ahead", "set waiting", q.set(false), calls("problemsGo")],
  ["do the rest", "set waiting", q.set(false), calls("problemsGo")],
  ["help me", "offer", q.offer(), calls("startHomework")],
  ["teach me first", "offer", q.offer(), calls("teachFirst")],
  ["not now", "offer", q.offer(), says(/no problem/i)],
  ["teach it", "opening", q.opening(), calls("look")],
  ["teach me", "opening", q.opening(), calls("look")],
  ["yes", "walk offer", q.walk(), calls("homeworkRoute"), "one"],
  ["walk me through it", "walk offer", q.walk(), calls("homeworkRoute"), "one"],
  ["yes", "worked example", q.worked(), calls("homeworkRoute"), "one"],
  ["ready", "next part", q.nav(), calls("nav"), "multi"],
  ["next", "next part", q.nav(), calls("nav"), "multi"],
  ["how did you get that", "lesson question", q.step(), calls("lessonLine"), "one"],
  ["explain it differently", "lesson", q.step(), calls("reexplain"), "multi"],
  ["no", "task", q.task(), says(/no problem/i)],
  ["yes", "task (how to)", q.task(), (w) => expect(said(w)).toContain(TASK_YES_HOW)],
  ["no", "draft", q.google(), calls("googleVoice")],
  ["not now", "backup offer", q.feed(), calls("feedAnswer")],
  ["yes", "his question", q.said(), word("yes")],
  ["yes please", "his question: the fixed word, never the words", q.said(), word("yes")],
  ["no thanks", "his question: the fixed word, never the words", q.said(), word("no")],
  ["stop", "stop", undefined, calls("hush")],
  ["that's enough", "stop", undefined, calls("hush")],
  ["repeat that", "repeat", q.said(), says(/draft it/)],
  ["slow down", "speed", undefined, calls("setTalkSpeed")],
  ["lab notes", "finishing", half("open my chemistry and"), onCard("lab notes")],
  ["sarah about the project", "finishing", half("write an email to,"), onCard("sarah about the project")],
  ["the syllabus for stats", "finishing", half("can you find, um"), onCard("the syllabus for stats")],
  ["my english essay", "finishing", half("i want you to open so"), onCard("my english essay")],
  ["chapter three of the book", "finishing", half("make me flashcards for,"), onCard("chapter three of the book")],
  ["and then my calendar", "finishing", half("open my email, uh"), onCard("my calendar")],
  ["due on friday", "finishing", half("show me everything that's, like"), onCard("due on friday")],
  ["my notes", "finishing the card", card("open the", 500, true), onCard("my notes")],
  ["the lab rubric", "finishing the card", card("pull up, um", 500, true), onCard("the lab rubric")],
  ["for monday's class", "finishing the card", card("summarize the reading and", 500, true), onCard("for monday's class")],
  ["about the electoral college", "finishing the research question", research(`${RQ} and`, 500), onCard("electoral college")],
  ["and also the popular vote", "finishing the research question", research(`${RQ},`, 500), onCard("popular vote")],
];

describe("the student who answers or finishes a sentence: still works on the reopened mic", () => {
  it("the list is long enough", () => expect(STUDENT.length).toBeGreaterThanOrEqual(40));
  it.each(STUDENT)("'%s' (%s)", async (line, _what, setup, works, lesson) => {
    const w = await world(setup, lesson);
    sayLine(w.e);
    await flush();
    await hear(w, 0, line);
    works(w);
    noMissedName(w);
    expect(bubbles(w)).not.toContain(NEW_HINT);
  });
});
