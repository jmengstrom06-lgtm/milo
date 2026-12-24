import { beforeAll, describe, expect, it, vi } from "vitest";
import { Q, type Course, keep, listOf, loadApp, say, usedFor, wasUsed } from "./classAnswersRoad";
import { answerLines, LISTS, type Line } from "./classAnswersLists";

// Class answers a student really says (K1 to K4), "never a wrong class", and the speed rule, all on the app's road.

const LINES = answerLines();
let lists: Course[][];
const got = new Map<Line, string>();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await loadApp();
  lists = LISTS.map((l) => listOf(l.base, l.classes.map((x) => [x.name, x.code])));
  for (const x of LINES) {
    await keep(lists[x.list]);
    got.set(x, (await say(x.line, 20_000)).answer);
  }
}, 240_000);

const show = (x: Line) => `[${LISTS[x.list].key}] ${JSON.stringify(x.line)} -> ${x.want == null ? "none" : lists[x.list][x.want].short}`;
const missed = (kinds: Line["kind"][], list: number) => LINES.filter((x) => x.list === list && kinds.includes(x.kind)).filter((x) => (x.want == null ? wasUsed(got.get(x)!) : got.get(x) !== usedFor(lists[x.list][x.want]))).map(show);

describe("the lines", () => {
  it("at least 7 class lists and 600 answer lines", () => {
    expect(LISTS.length).toBeGreaterThanOrEqual(7);
    expect(new Set(LINES.map((x) => `${x.list}|${x.line}`)).size).toBeGreaterThanOrEqual(600);
  });
});

describe("never a wrong class", () => {
  it("over every line, a class that is used is the one a person would pick", () => {
    const wrong = LINES.filter((x) => wasUsed(got.get(x)!) && (x.want == null || got.get(x) !== usedFor(lists[x.list][x.want]))).map((x) => `${show(x)} but got: ${got.get(x)!.slice(Q.length + 8)}`);
    expect(wrong).toEqual([]);
  });
});

describe.each(LISTS.map((l, i) => [l.key, i] as [string, number]))("the %s list", (_key, i) => {
  it("K1 to K3: numbers, everyday short forms, department and number", () => {
    expect(missed(["K1-K3"], i)).toEqual([]);
  });
  it("lines that fit none of the classes use none", () => {
    expect(missed(["none"], i)).toEqual([]);
  });
  it("K4: a correction ends on the class meant", () => {
    expect(missed(["K4"], i)).toEqual([]);
  });
  it("K4: two classes, a taken-back class or a correction to a class he does not have use none", () => {
    expect(missed(["K4-none"], i)).toEqual([]);
  });
});

describe("speed: every line under 50 ms with 12 classes (median), input of any length", () => {
  const cycle = (w: string[], n: number) => Array.from({ length: n }, (_, k) => w[k % w.length]).join(" ");
  const SPEED: [string, string][] = [
    ["one word", "stats"],
    ["a number form", "calc 1"],
    ["a short form", "intro to criminal justice"],
    ["a code", "MARK 30153"],
    ["a correction", "geology, no wait, stats"],
    ["a miss", "french 4"],
    ["12 words of class words", cycle(["gen", "chem", "comp", "stats", "econ", "calc"], 12)],
    ["12 near words", cycle(["statistcal", "analisys", "chemistri", "psycology"], 12)],
    ["13 words", cycle(["geology", "no", "wait"], 13)],
    ["2,000 words", cycle(["gen", "chem", "no", "wait", "stats", "not", "calc", "1"], 2000)],
    ["20,000 words", cycle(["its", "for", "my", "stats", "class"], 20_000)],
    ["one 200,000-letter word", "a".repeat(200_000)],
    ["200,000 spaces and commas", `stats${" ,".repeat(100_000)}`],
  ];
  it.each(SPEED)("%s", async (_name, line) => {
    const twelve = [...lists[0], ...lists[1]];
    const ms: number[] = [];
    await keep(twelve);
    await say("stats", 1000); // warm up
    for (let k = 0; k < 5; k++) {
      await keep(twelve);
      const t = performance.now();
      await say(line, 20_000);
      ms.push(performance.now() - t);
    }
    expect(ms.sort((a, b) => a - b)[2]).toBeLessThan(50);
  }, 120_000);
});
