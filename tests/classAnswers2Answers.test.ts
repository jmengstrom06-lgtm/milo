import { beforeAll, describe, expect, it, vi } from "vitest";
import { Q, type Course, keep, listOf, loadApp, say, usedFor, wasUsed } from "./classAnswersRoad";
import { LISTS, REVIEWER, ROOM } from "./classAnswers2Shapes";

// W2 to W8 (CLASSNAMES round 2): the answer to "which class?", on the app's road.

let lists: Record<string, Course[]>;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await loadApp();
  lists = Object.fromEntries(Object.entries(LISTS).map(([k, rows], i) => [k, listOf((i + 1) * 1000, rows)]));
}, 60_000);

const NO_SEE = "I don't see that class. Which class is it?";
const of = (key: string, part: string) => {
  const c = lists[key].find((x) => x.short === part) ?? lists[key].find((x) => x.name.startsWith(part));
  if (!c) throw new Error(`no class ${part} on ${key}`);
  return c;
};
/** After the question, `line` is answered with this class. */
async function takes(key: string, line: string, cls: string) {
  await keep(lists[key]);
  expect((await say(line, 20_000)).answer).toBe(usedFor(of(key, cls)));
}

describe("W3: room words and names are no answer, on every list", () => {
  it.each(Object.keys(LISTS))("%s", async (key) => {
    const list = lists[key];
    const bad: string[] = [];
    for (const line of ROOM.filter((l) => l !== "the states")) {
      // ("states" is a whole word of a history class's name: X1 lets it count)
      await keep(list);
      const r = await say(line, 20_000);
      if (wasUsed(r.answer)) bad.push(`${line}: taken as ${r.answer.slice(Q.length + 8)}`);
      else if (line === "hey milo") continue; // (calling Milo: whether the question stays is not pinned)
      else if (r.answer !== `ANSWER ${line} 0`) bad.push(`${line}: ${r.answer}`);
      else if (wasUsed((await say(list[0].short, 40_000)).answer)) bad.push(`${line}: the question stayed`);
    }
    expect(bad).toEqual([]);
  });

  it.each([["freshman", "comp to", "English Composition II"], ["freshman", "comp too", "English Composition II"], ["freshman", "english comp to", "English Composition II"], ["freshman", "calc won", "Calculus I"], ["freshman", "it's calc won", "Calculus I"], ["freshman", "chem won", "General Chemistry I"], ["twins", "calc to", "Calculus II"]])("[%s] a misheard level ending a whole answer: %j", async (key, line, cls) => {
    await takes(key, line, cls);
  });

  it.each(["cow won", "calc won the game", "i want to comp", "hey calc", "hey comp two", "kim two", "cow one"])("%j is not taken", async (line) => {
    await keep(lists.freshman);
    expect(wasUsed((await say(line, 20_000)).answer)).toBe(false);
  });
});

describe("W1/W2: the reviewer's request lines are never taken as the answer", () => {
  // the lines that ask for something, or are too long to be an answer
  const ASKS = REVIEWER.filter((l) => l.split(" ").length >= 5 || /\b(open|notes|homework|hw|quiz|quizzes|test|exam|exams|grade|essay|paper|lab|hours|worksheet|problems|practice|flashcards|due|midterms?|credits|review|kit|plus)\b/.test(l));
  it("has the lines", () => expect(ASKS.length).toBeGreaterThanOrEqual(75));
  it.each(Object.keys(LISTS))("%s", async (key) => {
    const bad: string[] = [];
    for (const line of ASKS) {
      await keep(lists[key]);
      if (wasUsed((await say(line, 20_000)).answer)) bad.push(line);
    }
    expect(bad).toEqual([]);
  });

  it.each([["humanities", "stats"], ["freshman", "calc 7.3"], ["freshman", "chem 4.1"], ["freshman", "calc 8"], ["freshman", "calc 9"]])("[%s] %j is none of his classes", async (key, line) => {
    await keep(lists[key]);
    expect(wasUsed((await say(line, 20_000)).answer)).toBe(false);
  });
});

describe("W4: the line names the classes when there are 4 or fewer; with more it is short", () => {
  it.each([2, 3, 4])("%i classes: each is named", async (n) => {
    const list = lists.freshman.slice(0, n);
    await keep(list);
    const r = await say("french", 20_000);
    expect(r.answer.startsWith("ANSWER ")).toBe(false);
    for (const c of list) expect(r.answer).toContain(c.short);
    expect(r.action).toBe("none");
  });
  it.each([5, 6])("%i classes: the short line, and the question stays", async (n) => {
    const list = lists.freshman.slice(0, n);
    await keep(list);
    const r = await say("french", 20_000);
    expect(r.answer).toBe(NO_SEE);
    expect(r.action).toBe("none");
    expect((await say("calc 1", 40_000)).answer).toBe(usedFor(list[0]));
  });
  it("8 classes", async () => {
    await keep(lists.near);
    expect((await say("french", 20_000)).answer).toBe(NO_SEE);
  });
});

/** The classes a "Which one: A, B or C?" line names, in the line's order. */
async function whichOne(key: string, word: string): Promise<Course[]> {
  await keep(lists[key]);
  const line = (await say(word, 20_000)).answer;
  expect(line).toMatch(/^Which one: .+ or .+\?$/);
  const names = line.slice("Which one: ".length, -1).split(/, | or /);
  return names.map((n) => of(key, n));
}

describe("W5: after 'Is it X?', yes takes it and no ends the question", () => {
  const isIt = async () => {
    await keep(lists.one);
    expect((await say("french", 20_000)).answer).toBe("Is it Calculus I?");
  };
  it.each(["yes", "yeah", "yep", "Yes.", "yes please"])("%j takes it", async (line) => {
    await isIt();
    expect((await say(line, 40_000)).answer).toBe(usedFor(lists.one[0]));
  });
  it.each(["no", "nope", "No."])("%j ends it", async (line) => {
    await isIt();
    expect(wasUsed((await say(line, 40_000)).answer)).toBe(false);
    expect(wasUsed((await say("calc", 50_000)).answer)).toBe(false);
  });
  it("a yes after 2 minutes takes nothing", async () => {
    await isIt();
    expect(wasUsed((await say("yes", 121_000)).answer)).toBe(false);
  });
  it("a yes that answers no 'Is it X?' takes nothing", async () => {
    await keep(lists.freshman);
    expect(wasUsed((await say("yes", 20_000)).answer)).toBe(false);
    await keep(lists.freshman);
    await say("french", 20_000);
    expect(wasUsed((await say("yes", 40_000)).answer)).toBe(false);
  });
});

describe("W5: after 'Which one: A or B?', the level alone or the position", () => {
  const CASES: [string, string][] = [["twins", "calc"], ["near", "american lit"]];
  it.each(CASES)("[%s] %j, then the level", async (key, word) => {
    for (const [line, level] of [["2", 1], ["two", 1], ["1", 0], ["one", 0]] as [string, number][]) {
      const named = await whichOne(key, word);
      const want = named.find((c) => c.name.startsWith(`${key === "twins" ? "Calculus" : "American Literature"} ${["I", "II"][level]} `))!;
      expect((await say(line, 40_000)).answer, line).toBe(usedFor(want));
    }
  });
  it.each([...CASES, ["near", "accounting"] as [string, string]])("[%s] %j, then the position", async (key, word) => {
    for (const [line, pick] of [["the first one", (n: Course[]) => n[0]], ["the second one", (n: Course[]) => n[1]], ["the last one", (n: Course[]) => n[n.length - 1]]] as [string, (n: Course[]) => Course][]) {
      const named = await whichOne(key, word);
      expect((await say(line, 40_000)).answer, line).toBe(usedFor(pick(named)));
    }
  });
  it("a level none of them has takes nothing", async () => {
    await whichOne("near", "american lit");
    expect(wasUsed((await say("4", 40_000)).answer)).toBe(false);
  });
  it.each(["2", "two", "the first one", "the second one", "the last one"])("%j with no 'Which one' before it takes nothing", async (line) => {
    await keep(lists.twins);
    expect(wasUsed((await say(line, 20_000)).answer)).toBe(false);
    await keep(lists.near);
    await say("french", 20_000);
    expect(wasUsed((await say(line, 40_000)).answer)).toBe(false);
  });
});

describe("W6: 'not sure' is no miss: no line, the question stays for its 2 minutes", () => {
  it.each(["not sure", "i don't know", "idk", "I don't know.", "I don\u2019t know"])("%j", async (line) => {
    await keep(lists.freshman);
    expect((await say(line, 20_000)).answer).toBe(`ANSWER ${line} 0`);
    expect((await say("calc 1", 119_000)).answer).toBe(usedFor(lists.freshman[0]));
    await keep(lists.freshman);
    await say(line, 20_000);
    expect(wasUsed((await say("calc 1", 121_000)).answer)).toBe(false);
  });
  it("it does not use up the one miss", async () => {
    await keep(lists.freshman);
    await say("not sure", 20_000);
    await say("idk", 30_000);
    expect((await say("french", 40_000)).answer).toBe(NO_SEE);
    expect((await say("calc 1", 50_000)).answer).toBe(usedFor(lists.freshman[0]));
  });
});

describe("W7 and W8", () => {
  it.each([
    ["humanities", "us history", "United States History to 1877"],
    ["humanities", "it's us history", "United States History to 1877"],
    ["humanities", "poli sci", "American and Texas Government"],
    ["humanities", "political science", "American and Texas Government"],
    ["mixed", "business calc", "Survey of Calculus with Applications for Business"],
    ["near", "american lit 1, no, 2", "American Literature II"],
    ["near", "american lit 2, no, 1", "American Literature I"],
    ["near", "american literature one, no, two", "American Literature II"],
    ["twins", "calc 1, no, 2", "Calculus II"],
  ])("[%s] %j", async (key, line, cls) => {
    await takes(key, line, cls);
  });
  it.each([["freshman", "us history"], ["freshman", "poli sci"], ["twins", "business calc"]])("[%s] %j, which he does not have, takes nothing", async (key, line) => {
    await keep(lists[key]);
    expect(wasUsed((await say(line, 20_000)).answer)).toBe(false);
  });
});
