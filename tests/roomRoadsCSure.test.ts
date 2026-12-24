// Part C: a SURE line (pressed, typed, or the name confirmed on the Mac) behaves exactly as on 22373ac. The snapshot
// beside this file was written on 22373ac, before any change to src/: every call each line made. It is frozen: a builder
// never updates it (no `-u`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { finish, hisLine, namedLine, pttLine, typedLine, type World } from "./roomRoadsC.harness";
import { card, ITEM, ran, research, RQ, TASK, world, type Setup } from "./roomRoadsC.shared";

afterEach(() => void vi.useRealTimers());

const SEEN = ["route", "runPending", "setPendingCmd", "confirmPending", "cancelPending", "card_run", "refused", "say", "bubble", "research", "stopTask", "hush", "runTask", "doItForMe", "startHomework", "teachFirst", "paperAccept", "google_send", "google_event_add", "milo", "convo", "getRoute", "ai_route", "kit_open", "look", "nav", "startProblems", "problemsGo", "setTalkSpeed", "runSweep", "grade", "startDraft", "lockStart", "control", "pauseLesson", "lessonLine", "reexplain", "setFeedback", "askClasses", "setNameState"];
const trace = (w: World, from: number) =>
  w.log
    .slice(from)
    // (a bubble counts when it shows words: clearing it, or an updater function, is not a call a student sees)
    .filter((l) => SEEN.includes(l.what) && (l.what !== "bubble" || (typeof l.args[0] === "string" && !!l.args[0])))
    .map((l) => `${l.what} ${JSON.stringify(l.args.filter((a) => typeof a !== "function"))}`);

const SET = (choosing: boolean) => ({ waiting: true, choosing, nonstop: false, i: 0, problems: [{ label: "1" }, { label: "2" }, { label: "3" }] });
type State = [name: string, setup: Setup | undefined, lines: string[]];
const STATES: State[] = [
  ["idle", undefined, ["open study", "open my notes", "what's due this week", "make me a study set for chapter 3", "go", "go ahead", "do it", "send it", "start", "yes", "no", "ok", "sure", "stop", "quit it", "repeat that", "slow down", "talk faster", "thanks", "never mind", "email my professor about the lab", "who won the 1920 election", "what's on my screen", "help me with this", "mila open study", "my low, open my notes", "milo open study", "open study milo", "how do i submit my essay", "take a note that the exam moved", "what time is it", "read this chapter", "cite this in apa", "teach me how to do number 4", "open sketch", "what can you do", "flag that", "how did i do on exam 2", "do my discussion post for bio", "move to the top left", "set up my calendar backup", "what do i need on the final for a b in stats"]],
  ["a finished command 2 s ago", ran("open my notes", 2000), ["and my mail", "so what about english", "then email it to sarah", "go", "go ahead", "do it", "send it", "start", "also the other one", "my mail", "stop", "open study", "to the english folder", "with the blue theme"]],
  ["a finished command 10 s ago", ran("write an email to my professor about the lab", 10_000), ["and say i will be late", "so make it polite", "go", "do it", "open study", "what's next"]],
  ["an unfinished command 2 s ago", ran("open my chemistry and", 2000), ["lab notes", "lab notes go", "and biology too", "go", "open study", "never mind"]],
  ["an unfinished command 7 s ago", ran("open my chemistry and", 7000), ["lab notes", "and biology too", "go"]],
  ["a finished card", card("open my notes", 500, false), ["go", "go ahead", "do it", "send it", "yes", "ok", "no", "cancel", "and my mail", "my english folder", "no i meant open the dictionary", "actually open study"]],
  ["an unfinished card 1 s old", card("open the", 1000, true), ["my notes", "my notes go", "dictionary do it", "stop", "go"]],
  ["an unfinished card 7 s old", card("open the", 7000, true), ["my notes", "calendar", "cancel"]],
  ["research 2 s ago", research(RQ, 2000), ["and also the 1930s", "and include the losing side", "about the electoral college", "especially the popular vote", "open study", "go", "thanks"]],
  ["unfinished research 7 s ago", research(`${RQ} and`, 7000), ["and also the 1930s", "about the vice president"]],
  ["the homework offer", (w) => void ((w.env.offerRef.current = { mode: "full", at: Date.now() - 2000, item: ITEM }), hisLine(w, "Want help doing it, want me to do it, or teach it first?", 2000)), ["go ahead", "start", "sure", "yes", "ok", "help me", "do it for me", "teach me first", "not now", "open study"]],
  ["the set choice", (w) => void ((w.env.problemQ.current = SET(true)), hisLine(w, "All of them nonstop, or one at a time?", 2000)), ["go ahead", "start", "sure", "yes", "ok", "nonstop", "one at a time", "the first one", "open study"]],
  ["the set waiting", (w) => void ((w.env.problemQ.current = SET(false)), hisLine(w, "Say next for number 2.", 2000)), ["next", "go", "yes", "do the rest", "that's enough", "keep going", "go ahead", "ok"]],
  ["a task asked", (w) => void ((w.env.pendingTask.current = TASK), (w.env.taskAskAt.current = Date.now() - 2000), hisLine(w, "Should I add it?", 2000)), ["yes", "go ahead", "no", "do it", "open study"]],
  ["a draft waiting", (w) => void ((w.env.pendingGoogle.current = { kind: "send", draftId: "d1", at: Date.now() - 2000 }), hisLine(w, "Want me to send it?", 2000)), ["yes", "send it", "no", "open study"]],
  ["the backup offer", (w) => void ((w.env.feedOfferRef.current = { portal: "https://portal.example.test", at: Date.now() - 2000 }), hisLine(w, "Want me to set up a calendar backup?", 2000)), ["not now", "no", "open study", "yes", "ok go"]],
  ["his question", (w) => hisLine(w, "Want me to draft it?", 2000), ["yes", "yes please", "no thanks", "sure", "open study", "do it", "go ahead"]],
  ["the paper review", (w) => void (w.env.paperRef.current = { phase: "review" }), ["yes", "accept", "looks good", "no", "save it to word", "no wait add a conclusion"]],
];

const TOTAL = STATES.reduce((n, s) => n + s[2].length, 0);
it("at least 150 sure lines", () => expect(TOTAL).toBeGreaterThanOrEqual(150));

const at = async (setup: Setup | undefined) => {
  const w = await world((x) => {
    vi.setSystemTime(new Date("2026-12-23T18:00:00Z"));
    x.env.isFrustrated = () => false; // (App's helper reads a component-local `words` the harness cannot rebuild)
    setup?.(x);
  });
  return w;
};

describe.each(STATES)("sure lines: %s", (_name, setup, lines) => {
  it.each(lines)("pressed: '%s'", async (line) => {
    const w = await at(setup);
    const from = w.log.length;
    await pttLine(w, line);
    await finish(w);
    expect(trace(w, from)).toMatchSnapshot();
  });
});

describe("sure lines: typed, and the name confirmed on the Mac", () => {
  const PICK: [string, Setup | undefined, string][] = STATES.flatMap(([name, setup, lines]) => lines.slice(0, 2).map((l) => [name, setup, l] as [string, Setup | undefined, string]));
  it.each(PICK)("typed, %s: '%s'", async (_n, setup, line) => {
    const w = await at(setup);
    const from = w.log.length;
    await typedLine(w, line);
    await finish(w);
    expect(trace(w, from)).toMatchSnapshot();
  });
  it.each(["Milo, open study", "Mila, open study", "Milo, go", "Milo, and my mail", "Milo, yes"])("name confirmed: '%s'", async (line) => {
    const w = await at(ran("open my notes", 2000));
    const from = w.log.length;
    await namedLine(w, line);
    await finish(w);
    expect(trace(w, from)).toMatchSnapshot();
  });
});
