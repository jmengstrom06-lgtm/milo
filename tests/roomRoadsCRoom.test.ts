// Part C, the proof list: ordinary room lines (TV, friends, phone calls) on the mic Milo reopened himself, on every road
// around the gate: no card, no router, no convo, no home.echo, no milo.ask, no log of words, nothing running is stopped.
import { afterEach, describe, expect, it, vi } from "vitest";
import { finish, flush, hear, sayLine } from "./roomRoadsC.harness";
import { card, ran, research, room, RQ, snap, wentNowhere, world, type Setup } from "./roomRoadsC.shared";

const LINES = [
  // the TV
  "and the chiefs take the lead with two minutes left", "so what happens next is truly unbelievable", "coming up after the break", "but wait there's more",
  "with rates this low you can't afford to miss it", "in other news the markets closed higher today", "and that's the way the cookie crumbles", "about half of viewers said they agreed",
  "for a limited time only call today", "only on tuesday nights this fall", "not since the eighties has this happened", "especially if you have sensitive skin",
  "including all taxes and fees", "specifically designed for families like yours", "plus you get a second one free", "also available in three colors",
  "then he walks into the room and just stares", "to be continued", "on the next episode everything changes", "that's what she said last week",
  // friends
  "did you see what jake posted", "i can't believe you actually did that", "we should get food after this", "and my mom was like absolutely not",
  "so i told him to email the professor", "also sarah failed the chem exam", "but i already deleted my notes", "can you send me the answers",
  "open the window it's so hot in here", "i need to open my laptop", "you should submit it before midnight", "we have to turn in the essay tonight",
  "remind me to text my landlord", "what do you want for dinner", "are you coming to the game tomorrow", "dude that class is so boring",
  "i was gonna write it but then i fell asleep", "put it on my calendar she said", "look up where he went to school", "who even has time for that",
  "my password is taped under the keyboard", "he owes me like forty dollars", "with the blue one not the red one", "in the library on the third floor",
  // phone calls
  "hi yes this is about my appointment", "and could you also check the other account", "i'll call you back in five minutes", "so the total comes to ninety dollars",
  "can you hear me now", "yeah i'm just sitting here studying", "and tell grandma i love her", "it's under the name johnson",
  "the flight lands at seven thirty", "you're very welcome have a good one", "i already mailed the check on monday", "let me grab a pen real quick",
  "and also the dog needs his shots", "but the doctor said it's fine", "about the rent i can pay friday", "to the left of the gas station",
  // names that only sound like his, or sit inside a line
  "tell mila to open the blinds", "it was my low point honestly", "mylo can you grab the charger", "miilo is the new transfer student",
  "did you watch the milo ventimiglia interview", "my sister named her cat milo last week",
];

type Road = [name: string, setup: Setup | undefined];
const ROADS: Road[] = [
  ["nothing before it", undefined],
  ["a finished command, 2 s ago, still running (C2 merge)", ran("open my notes", 2000)],
  ["a finished command, 10 s ago, still running (C2 merge)", ran("write an email to my professor about the lab", 10_000)],
  ["an unfinished command of the student's, 7 s ago (C1 too old)", ran("open my chemistry and", 7000)],
  ["an unfinished command that was not the student's, 1 s ago", ran("open my chemistry and", 1000, false)],
  ["a finished card is up (C1 card road)", card("open my notes", 1000, false)],
  ["an unfinished card, 7 s old (C1 too old)", card("open the", 7000, true)],
  ["a finished research question, 3 s ago (C3)", research(RQ, 3000)],
  ["an unfinished research question, 7 s ago (C3 too old)", research(`${RQ} and`, 7000)],
];

it("the list is long enough", () => expect(new Set(LINES).size).toBeGreaterThanOrEqual(60));

describe.each(ROADS)("room lines: %s", (_name, setup) => {
  afterEach(() => void vi.useRealTimers());
  it.each(LINES)("'%s' goes nowhere", async (line) => {
    const w = await world(setup);
    const before = snap(w);
    // a card that is up stays on its countdown (that countdown is not the line's doing): only what the line does is looked at
    if (w.pendingRef.current) {
      sayLine(w.e);
      await flush();
      await hear(w, 0, line);
    } else {
      await room(w, line);
      await finish(w);
    }
    wentNowhere(w, line, before);
  });
});
