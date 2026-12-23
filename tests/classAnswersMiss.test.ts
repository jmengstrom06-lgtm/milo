import { beforeAll, describe, expect, it, vi } from "vitest";
import { Q, type Course, fresh, keep, listOf, loadApp, say, signOut, usedFor, wasUsed } from "./classAnswersRoad";
import { LISTS } from "./classAnswersLists";

// K5: one miss does not lose the question. K6: anything that is not an answer ends it at once. On the app's road.

let lists: Course[][];
const at = (key: string) => lists[LISTS.findIndex((l) => l.key === key)];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await loadApp();
  lists = LISTS.map((l) => listOf(l.base, l.classes.map((x) => [x.name, x.code])));
}, 60_000);

/** Milo's one short line: every class he has, by the name the student sees; not the answerer, no action. */
function expectClassLine(r: { answer: string; action: string }, list: Course[]) {
  expect(r.answer.startsWith("ANSWER "), `no class line, got: ${r.answer}`).toBe(false);
  for (const c of list) expect(r.answer).toContain(c.short);
  expect(r.answer).not.toMatch(/\n|\u2014|2026FallREG|\((Reed|Shaw|Ode|Lum|Fox|Paz|Kane|Ives|Weber|Vance|Hirst|Amin|Donovan|Lamb|White|Colon|Weltman)\)/);
  expect(r.answer.length).toBeLessThanOrEqual(list.reduce((n, c) => n + c.short.length + 2, 80));
  expect(r.action).toBe("none");
}
const asToday = (line: string, r: { answer: string }) => expect(r.answer).toBe(`ANSWER ${line} 0`);

// [list, a short line that looks like an answer but fits no class, a good answer, the class it means]
const MISSES: [string, string, string, number][] = [
  ["freshman", "calc 3", "calc 1", 0],
  ["freshman", "french", "gen psych", 3],
  ["freshman", "its for french", "spanish 2", 5],
  ["freshman", "chem 2", "chem 1", 2],
  ["freshman", "the history class", "crim", 4],
  ["freshman", "MATH 10534", "MATH 10524", 0],
  ["business", "bio", "stats", 2],
  ["business", "mark 30163", "mark 30153", 0],
  ["premed", "calc 1", "calc 2", 3],
  ["premed", "gen chem", "orgo", 0],
  ["sequences", "calc 3", "calc 2", 1],
  ["pilot", "spanish 2", "geology", 2],
];

describe("K5: one miss keeps the question once more, and Milo says which classes he has", () => {
  it.each(MISSES)("[%s] %j, then %j", async (key, miss, good, want) => {
    const list = at(key);
    await keep(list);
    expectClassLine(await say(miss, 20_000), list);
    expect((await say(good, 40_000)).answer).toBe(usedFor(list[want]));
  });

  it("after the second try is used, it is gone", async () => {
    const list = at("freshman");
    await keep(list);
    await say("french", 20_000);
    expect((await say("calc 1", 40_000)).answer).toBe(usedFor(list[0]));
    expect(wasUsed((await say("calc 1", 50_000)).answer)).toBe(false);
  });

  it.each(["french", "calc 3", "history"])("a second miss (%j) ends it, with no second class line", async (second) => {
    const list = at("freshman");
    await keep(list);
    expectClassLine(await say("french", 20_000), list);
    asToday(second, await say(second, 30_000));
    expect(wasUsed((await say("calc 1", 40_000)).answer)).toBe(false);
  });

  it("the 2 minutes run from the question, not from the miss", async () => {
    const list = at("freshman");
    await keep(list);
    expectClassLine(await say("french", 100_000), list);
    expect((await say("calc 1", 119_999)).answer).toBe(usedFor(list[0]));
    await keep(list);
    expectClassLine(await say("french", 100_000), list);
    expect(wasUsed((await say("calc 1", 120_000)).answer)).toBe(false);
  });

  it("a miss after 2 minutes, or with no question waiting, is handled as today", async () => {
    const list = at("freshman");
    await keep(list);
    asToday("french", await say("french", 121_000));
    fresh(list);
    asToday("french", await say("french", 0));
  });

  it.each(["its for the french class", "um i think its french", "french with professor somebody else"])("a longer line that fits no class (%j) ends it as today", async (line) => {
    const list = at("freshman");
    await keep(list);
    asToday(line, await say(line, 20_000));
    expect(wasUsed((await say("calc 1", 40_000)).answer)).toBe(false);
  });
});

describe("K6: never mind, a new command, another question or a changed portal ends it at once", () => {
  const ENDS = ["never mind", "nevermind", "never mind that", "cancel", "stop", "forget it", "open my grades", "open calc", "open spotify", "play some music", "check my email", "show my grades", "what's due today", "what time is it", "calc grades", "what's my grade", "any new grades?", "email my professor"];

  it.each(ENDS)("%j right after the question", async (line) => {
    const list = at("freshman");
    await keep(list);
    asToday(line, await say(line, 20_000));
    expect(wasUsed((await say("calc 1", 40_000)).answer)).toBe(false);
  });

  it.each(ENDS)("%j after a miss", async (line) => {
    const list = at("freshman");
    await keep(list);
    expectClassLine(await say("french", 20_000), list);
    asToday(line, await say(line, 30_000));
    expect(wasUsed((await say("calc 1", 40_000)).answer)).toBe(false);
  });

  it.each(["french", "calc 1"])("a changed portal (%j said there) ends it", async (line) => {
    const list = at("freshman");
    await keep(list);
    asToday(line, await say(line, 20_000, "other"));
    expect(wasUsed((await say("calc 1", 40_000)).answer)).toBe(false);
  });

  it("a changed portal after a miss ends it", async () => {
    const list = at("freshman");
    await keep(list);
    await say("french", 20_000);
    asToday("calc 1", await say("calc 1", 30_000, "other"));
    expect(wasUsed((await say("calc 1", 40_000)).answer)).toBe(false);
  });

  it("sign-out after a miss ends it", async () => {
    const list = at("freshman");
    await keep(list);
    expectClassLine(await say("french", 20_000), list);
    signOut();
    expect(wasUsed((await say("calc 1", 40_000)).answer)).toBe(false);
  });

  it("a new syllabus question after a miss replaces the old one and gets its own second try", async () => {
    const list = at("freshman");
    await keep(list);
    await say("french", 20_000);
    const own = "what does the syllabus say about attendance";
    asToday(own, await say(own, 30_000));
    expectClassLine(await say("history", 40_000), list);
    expect((await say("calc 1", 50_000)).answer).toBe(usedFor(list[0]).replace(Q, own));
  });
});
