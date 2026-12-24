// Part C round 2, E7: hands-free is exactly as on 22373ac: what he does, says, shows, sends and logs, word for word, on
// App.tsx's real card. tests/fixtures/roomRoadsD.handsFree.json was written from 22373ac's src and is never rewritten
// (the harness refuses to write it on any other src). A line comes in three ways: in the follow window with no name (it
// could be anyone), with his name heard on this Mac, and in the go-ahead window after "Hey Milo".
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpeningAsk } from "../src/main/lessonParts";
import { hisLine, type World } from "./roomRoadsC.harness";
import type { Setup } from "./roomRoadsC.shared";
import { cardWorld, frozen, line, standing, traceOf, wait } from "./roomRoadsD.harness";
import { STATES as SURE_STATES } from "./roomRoadsD.states";

afterEach(() => void vi.useRealTimers());

const LINES = [
  "yes", "yes please", "ok go", "uh yes", "um yeah", "yeah sure", "no", "no thanks", "um no", "nope", "ok", "sure", "go", "go ahead", "do it", "send it", "start", "stop", "that's enough", "never mind", "cancel that", "wait", "thanks", "got it", "repeat that", "slow down", "talk faster",
  "next", "keep going", "ready", "the first one", "the second one", "nonstop", "one at a time", "help me", "do it for me", "teach me first", "teach it", "not now", "walk me through it", "explain it differently", "how did you get that", "i don't get it", "go back",
  "accept", "looks good", "keep them all", "save it to word",
  "and my mail", "so what about english", "then email it to sarah", "also the other one", "my mail", "lab notes", "lab notes go", "with the blue theme", "and also the 1930s", "about the electoral college", "no i meant open the dictionary", "actually open study",
  "open study", "open my notes", "what's due this week", "what is the capital of france", "look up the", "open the", "tell me about world war two and", "email my professor about the lab", "make me a study set for chapter 3", "who won the 1920 election",
  "coming up after the break", "and the chiefs take the lead", "remind me to text my landlord", "can you send me the answers", "so i told him to email the professor", "i'll call you back in five minutes",
  "Milo, open study", "milo yes", "open study milo", "mila open study", "my low, open my notes", "Milo, go",
];
const LESSON = ["the walk offer", "the worked example", "ready for part b", "his answer awaited"];
const STATES: [name: string, setup: Setup | undefined, lesson?: "one" | "multi" | "waiting"][] = [
  ...SURE_STATES.map(([n, s]): [string, Setup | undefined] => [n, s]),
  ["the opening question", (w: World) => void ((w.env.opening.current as OpeningAsk).set("Want me to teach it, or do it and show my work?", "help me with this", Date.now() - 2000), hisLine(w, "Want me to teach it, or do it and show my work?", 2000))],
  ["a paper topic asked", (w) => void ((w.env.paperTopic.current = { at: Date.now() - 2000 }), hisLine(w, "What's it about?", 2000))],
  [LESSON[0], (w) => void ((w.env.walkRef.current = { open: true, at: Date.now() - 2000 }), hisLine(w, "Not quite. Want me to walk through it?", 2000)), "one"],
  [LESSON[1], (w) => void ((w.env.workedAsk.current = { at: Date.now() - 2000 }), hisLine(w, "Want me to show it with a fully worked example?", 2000)), "one"],
  [LESSON[2], (w) => void (((w.env.partCtl.current as { waiting: () => boolean }).waiting = () => true), hisLine(w, "Ready for part B?", 2000)), "multi"],
  [LESSON[3], undefined, "waiting"],
  ["a task asked, then the walk offer", (w) => void ((w.env.pendingTask.current = "add dinner"), (w.env.taskAskAt.current = Date.now() - 20_000), (w.env.walkRef.current = { open: true, at: Date.now() - 2000 }), hisLine(w, "Want me to walk through it?", 2000)), "one"],
];
type Way = [name: string, lines: string[], open: (w: World) => boolean];
const WAYS: Way[] = [
  ["follow window", LINES, () => false],
  ["his name heard", LINES.filter((_l, i) => i % 5 === 0), () => true],
  ["go-ahead window", LINES.filter((_l, i) => i % 5 === 2), (w) => ((w.env.wakeFlow.current.takeLine = () => true), false)],
];
const SNAP = frozen("roomRoadsD.handsFree");

describe.each(WAYS)("E7: hands-free, %s: no difference from 22373ac", (way, lines, open) => {
  it.each(STATES.map((s) => [s[0], s] as const))("%s", async (name, [, setup, lesson]) => {
    const out: string[][] = [];
    for (const text of lines) {
      const w = await cardWorld({ mode: "always", lesson });
      w.env.inFollow = () => way === "follow window";
      w.env.followUntil.current = Date.now() + 12_000;
      setup?.(w);
      const woke = open(w);
      const from = w.log.length;
      await line(w, text, { woke });
      const early = standing(w, text);
      await wait(6000);
      if (w.pendingRef.current) await wait(30_000);
      out.push([...traceOf(w, from, text), early, standing(w, text)]);
      vi.useRealTimers();
    }
    SNAP.check(`${way} / ${name}`, lines, out);
  }, 120_000);
});
it("at least 2,000 line and state pairs", () => {
  SNAP.save();
  expect(SNAP.count()).toBeGreaterThanOrEqual(2000);
});
