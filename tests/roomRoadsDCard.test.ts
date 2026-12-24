// Part C round 2, E1, E2, E3 and E8: the card that holds a room line's words, on App.tsx's REAL setPendingCmd,
// startEarly, confirmPending, cancelPending, runPending, getRoute, countdown and card buttons (roomRoadsD.harness.ts).
// Four roads put a line with no name and no press beside the student's own words: join, merge, card, research.
import { afterEach, describe, expect, it, vi } from "vitest";
import { evalApp, setMode, type World } from "./roomRoadsC.harness";
import { ran, research, type Setup } from "./roomRoadsC.shared";
import { acts, APP_SHA, args, cardWorld, GO_IF_YOU, heardBy, line, routes, wait, type CardWorld } from "./roomRoadsD.harness";

afterEach(() => void vi.useRealTimers());

// ---- the lines -------------------------------------------------------------------------------------------------------
const PHRASES = [
  // the TV and people talking nearby
  "chiefs quarterback contract extension", "half price mattresses this weekend", "seventeen inches of snowfall tonight", "tornado warning for tarrant county", "celebrity divorce settlement details", "grilled cheese with tomato soup",
  "melissa from the sorority house", "parking tickets behind the stadium", "grandma's blood pressure medicine", "roommate's birthday dinner thursday", "gluten free pizza downtown", "uncle rick's fishing boat",
  "dentist appointment tomorrow morning", "electric bill past due", "spring break flights to cancun", "fraternity rush week drama", "leftover casserole upstairs", "broken dishwasher repair guy",
  "password taped under keyboard", "credit card number ending", "landlord raising our rent", "sketchy guy near campus", "breakup texts from tyler", "concert tickets for saturday",
  // words that ask for something harmless: a search, a look, a question to the AI
  "weather forecast for dallas", "population of brazil", "meaning of photosynthesis", "causes of civil war", "symptoms of strep throat", "history of jazz music",
  "price of bitcoin today", "distance from earth to mars", "calories inside one bagel", "score of cowboys game", "plot of romeo and juliet", "difference between mitosis and meiosis",
  "third problem on this page", "graph shown on screen", "theorem from yesterday's lecture", "formula for compound interest", "chapter seven vocabulary quiz", "derivative of cosine squared",
  // words that change, send or spend something
  "email professor harris immediately", "submit everything before midnight", "delete every single file", "send money to brandon", "order twelve chicken wings", "post embarrassing photos online",
  "text amanda goodnight", "drop organic chemistry class", "purchase concert merchandise online", "book uber for airport", "write apology letter quickly", "netflix subscription refund please",
  "upload homework to brightspace", "reply all with sarcasm", "rename folder something silly", "share location with stranger", "download pirated movie tonight", "register for pottery workshop",
  // words that finish the sentence well
  "biology lab notes", "calendar for january", "marketing group project", "accounting syllabus", "english essay rubric", "statistics practice exam",
];
const HEADS = {
  run: ["what is the capital of france and", "tell me about world war two and", "open my chemistry and", "look up tcu parking, um", "make flashcards for psychology and", "write an email to my advisor so"],
  card: ["look up the", "what is the", "open the", "tell me about the", "quiz me on the", "email the"],
  research: ["who won the 1920 election and", "how do vaccines work,", "what caused the great depression, um", "why is the sky blue and"],
};
type Road = { name: string; head: string[]; say: (p: string) => string; at: (head: string) => (w: CardWorld) => Promise<void> };
/** He pressed and said `text`: it ran (its own countdown, or his click). */
const studentRuns = async (w: CardWorld, text: string) => {
  await line(w, text, { ptt: true });
  await wait(3600);
  if (w.pendingRef.current) await w.go();
  await wait(1000);
  expect(w.pendingRef.current, "the student's first half ran").toBeNull();
  expect(w.env.lastRun.current).toMatchObject({ text, sure: true });
  w.env.workingRef = { current: true }; // (and it is still at work)
};
const ROADS: Road[] = [
  { name: "join", head: HEADS.run, say: (p) => p, at: (h) => (w) => studentRuns(w, h) },
  { name: "merge", head: HEADS.run, say: (p) => `and ${p}`, at: (h) => async (w) => (await studentRuns(w, h), void (w.env.lastCommand.current = "")) }, // (only the merge road can take it)
  { name: "card", head: HEADS.card, say: (p) => p, at: (h) => async (w) => (await line(w, h, { ptt: true }), await wait(1000)) },
  { name: "research", head: HEADS.research, say: (p) => `and ${p}`, at: (h) => async (w) => void (research(h, 1000)(w), (w.env.workingRef = { current: true })) },
];
const road = (n: string) => ROADS.find((r) => r.name === n)!;

/** The AI router calls everything harmless: the answer that let such a card run by itself (D4). */
const harmless: Setup = (w) => void (w.routeAnswer.current = { kind: "chat" });
type Up = { w: CardWorld; from: number; head: string; said: string; before: ReturnType<typeof state> };
const state = (w: World) => ({
  last: w.env.lastCommand.current,
  run: w.env.lastRun.current?.text ?? null,
  runId: w.env.runId.current,
  stopRun: (evalApp("stopRun", w.env, w.missing) as { current: number }).current,
  research: w.env.researchStart.current?.q ?? null,
});
/** The student's half, then (1 s later) a line with no name on the mic he reopened himself: a card holds both. */
const up = async (r: Road, phrase: string, head = r.head[PHRASES.indexOf(phrase) % r.head.length] ?? r.head[0]): Promise<Up> => {
  const w = await cardWorld({ setup: harmless });
  await r.at(head)(w);
  await setMode(w.e, "once", { auto: true });
  const said = r.say(phrase);
  const from = w.log.length;
  const before = state(w);
  await line(w, said);
  return { w, from, head, said, before };
};
const cardText = (w: World) => w.pendingRef.current?.text ?? null;
const holds = (w: World, phrase: string) => !!cardText(w)?.includes(phrase);

describe.each(ROADS)("E1, E2, E3: an unsure line on the $name road", (r) => {
  it("at least 60 lines", () => expect(new Set(PHRASES).size).toBeGreaterThanOrEqual(60));

  it.each(PHRASES)("'%s'", async (phrase) => {
    const { w, from, head, said, before } = await up(r, phrase);
    // the card shows the words, and what to do
    expect(holds(w, phrase), `a card holds the words: ${JSON.stringify(cardText(w))} ${acts(w, from).join(" | ")}`).toBe(true);
    await wait(300);
    expect(w.ui()?.text).toContain(phrase);
    expect.soft(w.ui()?.hint, "what it says to do").toContain(GO_IF_YOU);
    // nothing runs, looks, asks or stops while it waits: 29 s
    await wait(28_700);
    expect(acts(w, from), "the card waits: nothing runs, nothing is stopped").toEqual([]);
    expect(heardBy(w, said, head, from), "the words went nowhere").toEqual([]);
    expect(holds(w, phrase), "still up").toBe(true);
    expect(w.env.pending.secondsLeft, "no countdown is shown").toBeUndefined();
    expect(w.env.pending.progress).toBe(0);
    // ...then it goes back to the student's own words, as they stood
    await wait(3000);
    expect(holds(w, phrase), "after 30 s the room's words are gone").toBe(false);
    if (r.name === "card") {
      const back = cardText(w) === head || routes(w, from).includes(head);
      expect(back, `the student's own words are back: ${JSON.stringify(cardText(w))} ${acts(w, from).join(" | ")}`).toBe(true);
      if (cardText(w)) expect(w.pendingRef.current).toMatchObject({ text: head, sure: true, unfinished: true });
      expect(w.ui()?.hint ?? "", "his own card says what it always said").not.toContain(GO_IF_YOU);
    } else {
      expect(cardText(w), "no card was up before the line").toBeNull();
      expect(state(w), "his command is as it was: not run twice, not stopped, not forgotten").toEqual(before);
      expect(acts(w, from)).toEqual([]);
    }
    await wait(45_000);
    expect(heardBy(w, said, head, from), "and never went anywhere").toEqual([]);
    expect(routes(w, from).filter((t) => t !== head), "nothing but his own words ran").toEqual([]);
    expect(routes(w, from).length, "at most once").toBeLessThanOrEqual(1);
  });
});

const FEW = ["population of brazil", "email professor harris immediately", "biology lab notes"];
const PAIRS = ROADS.flatMap((r) => FEW.map((p) => [r.name, p] as const));

describe("E1: the student's own half goes on as it would have", () => {
  it.each(["look up the", "tell me about the", "what is the"])("'%s' (harmless): runs once, by itself, as his own", async (head) => {
    const { w, from } = await up(road("card"), "population of brazil", head);
    await wait(40_000);
    expect(routes(w, from)).toEqual([head]);
    expect(w.env.lastRun.current).toMatchObject({ text: head, sure: true });
  });
  it.each(["open the", "email the"])("'%s' (it changes something): his card is back and waits for him", async (head) => {
    const { w, from } = await up(road("card"), "biology lab notes", head);
    await wait(40_000);
    expect(cardText(w)).toBe(head);
    expect(w.pendingRef.current?.sure).toBe(true);
    expect(routes(w, from)).toEqual([]);
    await line(w, "english folder", { ptt: true });
    expect(cardText(w), "he can still finish it").toBe(`${head} english folder`);
    expect(w.pendingRef.current?.sure).toBe(true);
  });
});

/** The three ways the student says it was him. */
const OKS: [string, (w: CardWorld) => Promise<void>][] = [
  ["a click on Go", (w) => w.go()],
  ["a press and 'go'", (w) => line(w, "go", { ptt: true })],
  ["his name (confirmed on this Mac) and 'go'", (w) => line(w, "Milo, go", { woke: true })],
];
describe.each(OKS)("E2: %s approves it", (_n, ok) => {
  it.each(PAIRS)("%s road, '%s': it runs once, as the student's own line", async (name, phrase) => {
    const { w, from, before } = await up(road(name), phrase);
    await wait(5000);
    expect(acts(w, from), "nothing before the OK").toEqual([]);
    await ok(w);
    await wait(2000);
    expect(cardText(w), "the card is done").toBeNull();
    const ran = w.log.slice(from).filter((l) => (name === "research" ? ["route", "research"] : ["route"]).includes(l.what) && args(l).includes(phrase));
    expect(ran.length, `once: ${acts(w, from).join(" | ")}`).toBe(1);
    if (ran[0].what === "route") {
      expect(w.env.lastCommandSure.current, "as a sure line").toBe(true);
      expect(w.env.lastRun.current?.sure).toBe(true);
      expect(w.env.turnTrusted.current).toBe(true);
    } else expect(w.env.researchStart.current?.sure ?? true).toBe(true);
    // E3: and only now is what was running replaced
    if (name === "merge") {
      expect(w.calls("stopTask").length, "the first half's task is stopped by the OK").toBe(1);
      expect(w.env.runId.current).toBeGreaterThan(before.runId);
    }
    if (name === "merge" || name === "join") expect(w.log.slice(from).filter((l) => l.what === "hush").length).toBeGreaterThan(0);
    await wait(40_000);
    expect(routes(w, from).filter((t) => t.includes(phrase)).length, "never again").toBeLessThanOrEqual(1);
  });
});

describe("E1: what is not the student's OK", () => {
  const NOT = ["go", "go ahead", "do it", "yes", "ok", "sure", "send it", "Milo, go", "hey milo go", "yeah do it"];
  it.each(ROADS.flatMap((r) => NOT.map((n) => [r.name, n] as const)))("%s road: '%s' with no press and no confirmed name runs nothing", async (name, word) => {
    const phrase = "population of brazil";
    const { w, from, head, said } = await up(road(name), phrase);
    await wait(2000);
    await line(w, word);
    await wait(5000);
    expect(acts(w, from).filter((a) => !a.startsWith("confirmPending"))).toEqual([]);
    expect(heardBy(w, said, head, from)).toEqual([]);
    await wait(60_000);
    expect(heardBy(w, said, head, from)).toEqual([]);
    expect(routes(w, from).filter((t) => t !== head)).toEqual([]);
  });
  it.each(ROADS.map((r) => r.name))("%s road: more room talk while it waits is not added and runs nothing", async (name) => {
    const { w, from, head, said } = await up(road(name), "population of brazil");
    const text = cardText(w);
    for (const more of ["and seventeen kangaroos", "with extra ketchup", "purple submarine"]) {
      await wait(1500);
      await line(w, more);
      expect(cardText(w), more).toBe(text);
      expect(heardBy(w, more, head, from), more).toEqual([]);
    }
    await wait(60_000);
    expect(heardBy(w, said, head, from)).toEqual([]);
    expect(routes(w, from).filter((t) => t !== head)).toEqual([]);
  });
  it.each(ROADS.map((r) => r.name))("%s road: his Cancel click: the room's words never run, and what was running is not stopped", async (name) => {
    const { w, from, head, said } = await up(road(name), "population of brazil");
    await wait(1000);
    await w.cancel();
    await wait(60_000);
    expect(heardBy(w, said, head, from)).toEqual([]);
    expect(routes(w, from).filter((t) => t !== head)).toEqual([]);
    expect(w.calls("stopTask")).toEqual([]);
  });
});

describe("E3: a line on the go-ahead of a running command", () => {
  it.each(["join", "merge"] as const)("%s road: the card is beside the run, the run goes on", async (name) => {
    const { w, from, before } = await up(road(name), "biology lab notes");
    expect(holds(w, "biology lab notes")).toBe(true);
    expect(w.calls("stopTask")).toEqual([]);
    expect(w.log.slice(from).filter((l) => ["hush", "pauseLesson", "partCancel"].includes(l.what))).toEqual([]);
    expect(state(w)).toEqual(before);
    expect((evalApp("quietStop", w.env, w.missing) as { current: boolean }).current, "no quiet restart is planned").toBeFalsy();
    expect(w.env.workingRef.current).toBe(true);
  });
  it("research: the search goes on, not restarted, not stopped", async () => {
    const { w, from, before } = await up(road("research"), "population of brazil");
    expect(holds(w, "population of brazil")).toBe(true);
    expect(w.log.slice(from).filter((l) => l.what === "research" || /stopResearch/.test(args(l)))).toEqual([]);
    expect(state(w)).toEqual(before);
  });
});

describe("E1: 30 s, by the room card's own clock", () => {
  it.each(ROADS.flatMap((r) => [false, true].map((loud) => [r.name, loud ? "someone still talking for its first 8 s" : "a quiet room", loud] as const)))("%s road, %s: up at 29.7 s, gone at 30.3 s", async (name, _q, loud) => {
    const phrase = "population of brazil";
    const { w, from } = await up(road(name), phrase);
    if (loud) w.env.earStateRef.current = "hearing";
    await wait(8000);
    w.env.earStateRef.current = "waiting";
    await wait(21_700);
    expect(holds(w, phrase), "29.7 s").toBe(true);
    await wait(600);
    expect(holds(w, phrase), "30.3 s").toBe(false);
    expect(acts(w, from)).toEqual([]);
  });
  it.each(ROADS.map((r) => r.name))("%s road: a sentence the router already called harmless still waits (it was asked a moment ago)", async (name) => {
    const { w, from, head, said } = await up(road(name), "population of brazil");
    const known = evalApp("routeKnown", w.env, w.missing) as { current: Map<string, unknown> };
    known.current.set(cardText(w)!.trim().toLowerCase(), { kind: "chat" });
    await wait(29_000);
    expect(acts(w, from), "nothing ran").toEqual([]);
    expect(holds(w, "population of brazil")).toBe(true);
    await wait(2000);
    expect(holds(w, "population of brazil")).toBe(false);
    expect(heardBy(w, said, head, from)).toEqual([]);
  });
});

describe("E8: 6 s, and not 8", () => {
  const start = async (head: string, ageMs: number) => {
    const w = await cardWorld({ setup: harmless });
    await line(w, head, { ptt: true, takes: 300 });
    expect(cardText(w)).toBe(head);
    await setMode(w.e, "once", { auto: true });
    await wait(ageMs);
    expect(cardText(w), "his card is still up").toBe(head);
    return w;
  };
  it.each([500, 3000, 5500, 5800])("card road: a line that starts %i ms after his half finishes it", async (ms) => {
    const w = await start("open the", ms);
    await line(w, "biology lab notes", { takes: 700 });
    expect(cardText(w)).toBe("open the biology lab notes");
  });
  it.each([6100, 6400, 6900, 7200])("card road: a line that starts %i ms after it does not", async (ms) => {
    const w = await start("open the", ms);
    const from = w.log.length;
    await line(w, "biology lab notes", { takes: 400 });
    expect(cardText(w)).toBe("open the");
    expect(heardBy(w, "biology lab notes", "open the", from)).toEqual([]);
    expect(acts(w, from)).toEqual([]);
  });
  it.each([
    ["join", ran("open my chemistry and", 6100)],
    ["merge", ((w) => (ran("open my chemistry and", 6100)(w), void (w.env.lastCommand.current = ""))) as Setup],
    ["research", research("who won the 1920 election and", 6100)],
  ] as [string, Setup][])("%s road: a line that starts 6.1 s after it does not", async (_n, setup) => {
    const w = await cardWorld({ setup });
    const from = w.log.length;
    await line(w, "and biology lab notes", { takes: 400 });
    expect(cardText(w)).toBeNull();
    expect(acts(w, from)).toEqual([]);
    expect(heardBy(w, "and biology lab notes", "open my chemistry and", from)).toEqual([]);
  });
});

describe("a sure card is as it was (the harness runs the real card)", () => {
  it("pressed: a harmless request counts down and runs by itself; one that changes something counts down longer", async () => {
    const w = await cardWorld({ setup: harmless });
    await line(w, "what is the capital of france", { ptt: true });
    expect(cardText(w)).toBe("what is the capital of france");
    await wait(1500);
    expect(routes(w)).toEqual(["what is the capital of france"]);
    const from = w.log.length;
    await line(w, "open my chemistry folder", { ptt: true });
    await wait(2000);
    expect(w.ui()?.hint).toMatch(/Starting in \d/);
    expect(routes(w, from)).toEqual([]);
    await wait(2500);
    expect(routes(w, from)).toEqual(["open my chemistry folder"]);
    expect(APP_SHA).toMatch(/^[0-9a-f]{64}$/);
  });
  it("pressed: his own second half still joins and runs at once with 'go'", async () => {
    const w = await cardWorld({ setup: harmless });
    await line(w, "look up the", { ptt: true });
    await wait(1000);
    await line(w, "population of brazil go", { ptt: true });
    expect(routes(w)).toEqual(["look up the population of brazil"]);
    expect(w.env.lastRun.current).toMatchObject({ sure: true });
  });
});
