// Part C round 2, E5 and E6: a yes or a no on the mic he reopened himself answers the LAST thing Milo asked, whatever
// else is still open; every pair of question kinds, older and newer. And the hint for a clear yes / no he can't take.
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpeningAsk } from "../src/main/lessonParts";
import { bubbles, GOOGLE_YES_HOW, said, TASK_YES_HOW, type World } from "./roomRoadsC.harness";
import { ANSWER_HINT, ITEM, TASK } from "./roomRoadsC.shared";
import { cardWorld, line, routes, wait, type CardWorld } from "./roomRoadsD.harness";

afterEach(() => void vi.useRealTimers());

const YES = ["yes", "yes please", "ok go", "uh yes", "um yeah", "yeah sure"];
const NO = ["no", "no thanks", "nope", "um no", "uh no thanks"];
const FREE_HOW = "To answer that, press the mic and say it.";
const SET = (choosing: boolean, at: number) => ({ waiting: true, choosing, nonstop: false, i: 0, askedAt: at, problems: [{ label: "1" }, { label: "2" }, { label: "3" }] });

type Kind = {
  name: string;
  asks: string; // what he says
  lesson?: "one" | "multi";
  /** Its state, as App sets it: `start` = the moment his line starts, `done` = the moment he finished it. */
  put: (w: World, start: number, done: number) => void;
  /** It took the yes / the no ("" = a no is nothing to it). */
  yes: (w: World) => string[];
  no: ((w: World) => string[]) | null;
  /** Still waiting, and nothing was done with it. */
  waits: (w: World) => boolean;
};
const ok = (cond: boolean, what: string) => (cond ? [] : [what]);
const spoke = (w: World, re: RegExp) => said(w).some((s) => re.test(s));
const KINDS: Kind[] = [
  {
    name: "set choice",
    asks: "I see three problems here. All of them nonstop, or one at a time?",
    put: (w, start) => void (w.env.problemQ.current = SET(true, start - 5)),
    yes: (w) => [...ok(spoke(w, /nonstop.*one at a time/i), "the choices once more"), ...ok(!w.calls("startProblems").length, "nothing picked")],
    no: null,
    waits: (w) => !!w.env.problemQ.current?.choosing && !w.calls("startProblems").length && !w.calls("problemsGo").length && !spoke(w, /nonstop/i),
  },
  {
    name: "set waiting",
    asks: "That's number 1. Say next for number 2.",
    put: (w, start) => void (w.env.problemQ.current = SET(false, start - 5)),
    yes: (w) => ok(w.calls("problemsGo").length === 1, "the next problem starts"),
    no: null,
    waits: (w) => !!w.env.problemQ.current && !w.calls("problemsGo").length,
  },
  {
    name: "homework offer",
    asks: "Essay 2: want help doing it, want me to do it, or teach it first?",
    put: (w, start) => void (w.env.offerRef.current = { mode: "full", at: start - 5, item: ITEM }),
    yes: (w) => [...ok(spoke(w, /help.*do it.*teach/i), "the choices once more"), ...ok(!!w.env.offerRef.current, "the offer stays")],
    no: (w) => ok(!w.env.offerRef.current, "the offer is closed"),
    waits: (w) => !!w.env.offerRef.current && !spoke(w, /help.*do it.*teach/i) && !w.calls("startHomework").length,
  },
  {
    name: "teach it or do it",
    asks: "Want me to teach it, or do it and show my work?",
    put: (w, start) => (w.env.opening.current as OpeningAsk).set("Want me to teach it, or do it and show my work?", "help me with this", start - 5),
    yes: (w) => ok(!w.calls("look").length, "a yes picks neither"),
    no: null,
    waits: (w) => (w.env.opening.current as OpeningAsk).pending(Date.now()) && !w.calls("look").length,
  },
  {
    name: "walk offer",
    asks: "Not quite, it is one tenth of the cost. Want me to walk through it?",
    lesson: "one",
    put: (w, start) => void (w.env.walkRef.current = { open: true, at: start - 5 }),
    yes: (w) => ok(w.calls("reexplain").length === 1, "he walks through it"),
    no: (w) => [...ok(!w.env.walkRef.current.open, "the offer is closed"), ...ok(!w.calls("reexplain").length, "no walk")],
    waits: (w) => !!w.env.walkRef.current.open && !w.calls("reexplain").some((a) => a[1] !== true),
  },
  {
    name: "worked example",
    asks: "Want me to show it with a fully worked example?",
    lesson: "one",
    put: (w, start) => void (w.env.workedAsk.current = { at: start - 5 }),
    yes: (w) => ok(w.calls("reexplain").length === 1 && w.calls("reexplain")[0][1] === true, "he shows the worked example"),
    no: (w) => [...ok(!w.env.workedAsk.current, "the offer is closed"), ...ok(!w.calls("reexplain").length, "no example")],
    waits: (w) => !!w.env.workedAsk.current && !w.calls("reexplain").some((a) => a[1] === true),
  },
  {
    name: "next part",
    asks: "Ready for part B?",
    lesson: "multi",
    put: (w) => void ((w.env.partCtl.current as { waiting: () => boolean }).waiting = () => true),
    yes: (w) => ok(w.calls("nav").length === 1, "on to part B"),
    no: null,
    waits: (w) => !w.calls("nav").length,
  },
  {
    name: "task",
    asks: "Should I add it to your calendar?",
    put: (w, _start, done) => void ((w.env.pendingTask.current = TASK), (w.env.taskAskAt.current = done)),
    yes: (w) => [...ok(said(w).includes(TASK_YES_HOW), "he says how to say yes"), ...ok(!w.calls("runTask").length, "nothing runs"), ...ok(w.env.pendingTask.current === TASK, "the task stays")],
    no: (w) => ok(!w.env.pendingTask.current, "the task is dropped"),
    waits: (w) => w.env.pendingTask.current === TASK && !said(w).includes(TASK_YES_HOW) && !w.calls("runTask").length,
  },
  {
    name: "draft",
    asks: "I drafted it. Want me to send it?",
    put: (w, start) => void (w.env.pendingGoogle.current = { kind: "send", draftId: "d1", at: start - 5 }),
    yes: (w) => [...ok(said(w).includes(GOOGLE_YES_HOW), "he says how to say yes"), ...ok(!!w.env.pendingGoogle.current, "the draft stays")],
    no: (w) => ok(!w.env.pendingGoogle.current, "the draft is dropped"),
    waits: (w) => !!w.env.pendingGoogle.current && !said(w).includes(GOOGLE_YES_HOW) && !w.calls("google_send").length,
  },
  {
    name: "backup offer",
    asks: "Want a backup so I can always see what's due, even if you get signed out? I'll open a D2L page. Just tap Reset.",
    put: (w, _start, done) => void (w.env.feedOfferRef.current = { portal: "https://portal.example.test", at: done }),
    yes: (w) => ok(!w.env.feedOfferRef.current && !spoke(w, /No problem/), "the backup is set up"),
    no: (w) => [...ok(!w.env.feedOfferRef.current, "the offer is closed"), ...ok(spoke(w, /No problem/), "he says so")],
    waits: (w) => !!w.env.feedOfferRef.current,
  },
  {
    name: "free question",
    asks: "What's it about?",
    put: (w, start) => void (w.env.paperTopic.current = { at: start - 5 }),
    yes: (w) => ok(said(w).includes(FREE_HOW), "he says to press the mic"),
    no: null,
    waits: (w) => !!w.env.paperTopic.current && !said(w).includes(FREE_HOW),
  },
  {
    name: "plain question",
    asks: "Want me to draft it?",
    put: () => {},
    yes: (w) => ok(routes(w).join() === "yes" && !said(w).includes(ANSWER_HINT), "the fixed yes goes on"),
    no: (w) => ok(routes(w).join() === "no" && !said(w).includes(ANSWER_HINT), "the fixed no goes on"),
    waits: () => true,
  },
];

/** `older` asked, then (a `gap` after he finished it) `newer`, which he finished 2 s ago. */
const asked = async (older: Kind | null, newer: Kind, gap: number): Promise<CardWorld> => {
  const lesson = [older?.lesson, newer.lesson].includes("multi") ? "multi" : older?.lesson || newer.lesson;
  const w = await cardWorld({ lesson });
  const now = Date.now();
  const d2 = now - 2000;
  const s2 = d2 - 1500;
  const d1 = s2 - gap;
  if (older) older.put(w, d1 - 1500, d1);
  newer.put(w, s2, d2);
  w.env.lastSaid.current = newer.asks;
  w.env.saidStartAt.current = s2;
  w.env.saidDoneAt.current = d2;
  return w;
};
const wrong = async (older: Kind | null, newer: Kind, gap: number, words: string[], yes: boolean): Promise<string[]> => {
  const out: string[] = [];
  for (const word of words) {
    const w = await asked(older, newer, gap);
    await line(w, word);
    await wait(500);
    const bad = [...(yes ? newer.yes(w) : newer.no?.(w) ?? []), ...(older && !older.waits(w) ? [`the older "${older.name}" was answered`] : [])];
    if (newer.name !== "plain question" && routes(w).length && (yes || newer.no) && !(newer.name === "free question")) bad.push(`"${routes(w)}" went on to the router`);
    if (bad.length) out.push(`${gap} ms, '${word}': ${bad.join("; ")} (he said ${JSON.stringify(said(w))})`);
    vi.useRealTimers();
  }
  return out;
};

describe("E5: one question open", () => {
  it.each(KINDS.map((k) => [k.name, k] as const))("%s: every yes and every no is its answer", async (_n, k) => {
    expect([...(await wrong(null, k, 0, YES, true)), ...(await wrong(null, k, 0, NO, false))]).toEqual([]);
  });
});

const SAME_SLOT = (a: Kind, b: Kind) => a === b || (a.name.startsWith("set ") && b.name.startsWith("set "));
const PAIRS = KINDS.flatMap((older) => KINDS.filter((newer) => older.name !== "plain question" && !SAME_SLOT(older, newer)).map((newer) => [older.name, newer.name, older, newer] as const));
describe("E5: two questions open: the last one he asked is answered, the older one waits", () => {
  it("every pair of kinds", () => expect(PAIRS.length).toBe(11 * 11 - 2));
  it.each(PAIRS)("older %s, newer %s", async (_o, _n, older, newer) => {
    expect([
      ...(await wrong(older, newer, 15_000, YES, true)),
      ...(await wrong(older, newer, 300, ["yes", "uh yes"], true)),
      ...(await wrong(older, newer, 15_000, NO, false)),
      ...(await wrong(older, newer, 300, ["no"], false)),
    ]).toEqual([]);
  }, 60_000);
  it("a yes to a plain question goes all the way, an older task open or not", async () => {
    const reach = async (older: Kind | null) => {
      const w = await asked(older, KINDS.at(-1)!, 15_000);
      await line(w, "yes please");
      await wait(500);
      const r = w.log.filter((l) => ["route", "convo", "ai_route"].includes(l.what)).map((l) => `${l.what} ${String(l.args[0])}`);
      vi.useRealTimers();
      return r;
    };
    const alone = await reach(null);
    expect(alone).toEqual(["route yes", "convo yes", "ai_route yes"]);
    for (const older of KINDS.filter((k) => ["task", "draft", "backup offer", "homework offer", "set waiting"].includes(k.name))) expect(await reach(older), older.name).toEqual(alone);
  });
});

describe("E6: the hint is said for a clear yes or no, fillers in front or not", () => {
  const CLEAR = ["yes", "no", "uh yes", "um yeah", "um, yes", "well yes", "oh yes", "so yes", "um no", "uh no", "well no", "oh no thanks", "ok yeah", "uh yeah sure", "um, no thanks", "uh nope"];
  it.each(CLEAR)("'%s', his question 40 s ago", async (word) => {
    const w = await cardWorld();
    w.env.lastSaid.current = "Want me to draft it?";
    w.env.saidStartAt.current = Date.now() - 41_500;
    w.env.saidDoneAt.current = Date.now() - 40_000;
    await line(w, word);
    await wait(500);
    expect(said(w)).toEqual([ANSWER_HINT]);
    expect(routes(w)).toEqual([]);
  });
  it.each(["um yes that was hilarious", "well no one told him", "uh open the window"])("'%s' is not one: nothing is said", async (word) => {
    const w = await cardWorld();
    w.env.lastSaid.current = "Want me to draft it?";
    w.env.saidStartAt.current = Date.now() - 41_500;
    w.env.saidDoneAt.current = Date.now() - 40_000;
    await line(w, word);
    await wait(500);
    expect(said(w)).toEqual([]);
    expect(routes(w)).toEqual([]);
  });

  /** He really says the question (App's own say), then `ago` ms pass. */
  const heSays = async (question: string, ago: number, put?: (w: CardWorld) => void) => {
    const w = await cardWorld({ realSay: true });
    put?.(w);
    void w.env.say(question);
    await wait(3000);
    expect(w.env.lastSaid.current).toBe(question);
    await wait(ago);
    return w;
  };
  const Q = "Want me to draft it?";
  const CHOICE = "I see three problems here. All of them nonstop, or one at a time?";
  const CASES: [string, string, number, string, ((w: CardWorld) => void) | undefined][] = [
    ["a yes too late", Q, 38_000, "yes", undefined],
    ["a no with a filler", Q, 38_000, "um no", undefined],
    ["a pick the gate refuses", CHOICE, 8000, "the first one", (w) => void (w.env.problemQ.current = SET(true, Date.now()))],
  ];
  it.each(CASES.flatMap((c) => [true, false].map((ptt) => [c[0], ptt ? "pressed" : "no press", ptt, c] as const)))("%s, then 'repeat that' (%s): his question again, not the hint", async (_n, _p, ptt, [, question, ago, word, put]) => {
    const w = await heSays(question, ago, put);
    await line(w, word);
    await wait(4000);
    expect(said(w)).toEqual([question, ANSWER_HINT]);
    await line(w, "repeat that", { ptt });
    await wait(4000);
    expect(said(w), JSON.stringify(bubbles(w))).toEqual([question, ANSWER_HINT, question]);
  });
  it("the hint does not open the question again, and is said once", async () => {
    const w = await heSays(Q, 38_000);
    for (let i = 0; i < 3; i++) {
      await line(w, "yes");
      await wait(4000);
    }
    expect(said(w)).toEqual([Q, ANSWER_HINT]);
    expect(routes(w)).toEqual([]);
  });
});
