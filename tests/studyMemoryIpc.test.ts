// Study memory v2 (S1) through the Kit's IPC, with fakes as tests/kitTaskClass.test.ts. No AI.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({ dir: "", handlers: new Map<string, (...a: any[]) => any>(), weak: [] as string[][], checkFails: false }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-kitmem-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/kit", async () => ({
  ...((await vi.importActual("../src/main/kit")) as object),
  makeStudySet: async (_request: string, o: { weak: string[] }) => (h.weak.push(o.weak), { ok: true, data: { title: "T", subject: "S", say: "", lesson: null, items: [] } }),
  checkStudy: async (_item: unknown, student: string) => (h.checkFails ? { ok: false, text: "No answer." } : { ok: true, data: { correct: student === "right", feedback: "ok" } }),
}));

import { kitTask, registerKit } from "../src/main/kitipc";
import { _resetForTests, studySyncRows, topicStates, type DeviceLog } from "../src/main/studyStore";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 9, 1, 12);
const STAT = "stat1";
const MKTG = "mktg1";
const CLASSES = [
  { id: STAT, name: "Statistics", code: "STAT 1000", subject: "stats", color: "#38bdf8" },
  { id: MKTG, name: "Marketing", code: "MARK 1000", subject: "business", color: "#60a5fa" },
];

registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
const call = (ch: string, ...a: unknown[]): Promise<any> => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a));
const logs = () => studySyncRows().map((r) => r.data as DeviceLog);
const answers = () => logs().flatMap((l) => l.log.map((a) => ({ classId: l.classId, k: a.k, r: a.r, i: a.i })));
const oldFile = () => JSON.parse(fs.readFileSync(path.join(h.dir, "study-memory.json"), "utf8")).skills;
const inClass = (id: string | null) => void kitTask.start(id, "tab", Date.now());
const study = () => call("kit:study", "quiz me", "practice", 5, "some notes");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-kitmem-"));
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: CLASSES, active: STAT }));
  h.weak.length = 0;
  h.checkFails = false;
  kitTask.forget();
  _resetForTests();
});
afterEach(() => vi.useRealTimers());

describe("kit:mark and kit:check record into the new memory and keep the old file", () => {
  it("kit:mark: today's file as before, and one answer with the item id and the task's class", async () => {
    inClass(STAT);
    expect(await call("kit:mark", "Z-Scores", false, "q3")).toBe(true);
    expect(oldFile()["Z-Scores"]).toEqual({ right: 0, wrong: 1, last: T0, classId: STAT });
    expect(answers()).toEqual([{ classId: STAT, k: "z scores", r: 0, i: "q3" }]);
  });

  it("kit:check: right and wrong are recorded with the item's id", async () => {
    inClass(STAT);
    const item = { id: "q1", prompt: "p", answer: "a", skill: "Mean" };
    await call("kit:check", item, "right");
    vi.setSystemTime(T0 + 1000);
    await call("kit:check", { ...item, id: "q2" }, "nope");
    expect(answers()).toEqual([{ classId: STAT, k: "mean", r: 1, i: "q1" }, { classId: STAT, k: "mean", r: 0, i: "q2" }]);
    expect(oldFile()["Mean"]).toMatchObject({ right: 1, wrong: 1 });
  });

  it("kit:check records nothing when there is no verdict or no skill", async () => {
    inClass(STAT);
    h.checkFails = true;
    await call("kit:check", { id: "q1", prompt: "p", answer: "a", skill: "Mean" }, "right");
    h.checkFails = false;
    await call("kit:check", { id: "q2", prompt: "p", answer: "a" }, "right");
    expect(answers()).toEqual([]);
  });

  it("the third argument of kit:mark is optional", async () => {
    inClass(STAT);
    await call("kit:mark", "Mean", true);
    expect(topicStates(STAT)).toHaveLength(1);
    expect(answers()[0]).toMatchObject({ k: "mean", r: 1 });
  });

  it("a mark with no class is kept under no class", async () => {
    fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [], active: null }));
    await call("kit:mark", "Mitosis", false);
    expect(answers()).toMatchObject([{ classId: null, k: "mitosis" }]);
    await study();
    expect(h.weak).toEqual([["Mitosis"]]);
  });

  it("an empty topic is not recorded", async () => {
    inClass(STAT);
    await call("kit:mark", "  ", false);
    expect(answers()).toEqual([]);
  });

  it('"constructor" is an ordinary topic', async () => {
    inClass(STAT);
    await call("kit:mark", "constructor", false);
    expect(topicStates(STAT).map((x) => [x.key, x.right, x.wrong])).toEqual([["constructor", 0, 1]]);
    expect((await call("kit:mastery"))["constructor"]).toMatchObject({ name: "constructor", wrong: 1 });
  });
});

describe("the one time move never counts an answer twice", () => {
  // the handler writes study-memory.json AND records: on a Mac with no study-v2.json yet, the move must not
  // pick up the answer that was just written to the old file
  it.each(["kit:mark", "kit:check"])("first ever answer through %s counts once, on top of the old counts", async (ch) => {
    inClass(STAT);
    fs.writeFileSync(path.join(h.dir, "study-memory.json"), JSON.stringify({ skills: { Mean: { right: 2, wrong: 0, last: T0 - DAY, classId: STAT } } }));
    if (ch === "kit:mark") {
      await call(ch, "Mean", false);
      await call(ch, "Mode", true);
    } else {
      await call(ch, { id: "a", prompt: "p", answer: "a", skill: "Mean" }, "nope");
      await call(ch, { id: "b", prompt: "p", answer: "a", skill: "Mode" }, "right");
    }
    _resetForTests();
    // an old answer with no class stays unclassed; the one marked in STAT is in STAT
    expect(topicStates(STAT).map((x) => [x.key, x.right, x.wrong])).toEqual([["mean", 2, 1], ["mode", 1, 0]]);
    expect(topicStates(null)).toEqual([]);
  });
});

describe("kit:study: weak spots of this class only", () => {
  it("a stats miss never shapes a marketing set, even with the same skill name", async () => {
    inClass(STAT);
    await call("kit:mark", "Elasticity", false);
    await call("kit:mark", "Z-Scores", false);
    inClass(MKTG);
    await call("kit:mark", "Brand equity", false);
    await call("kit:mark", "Elasticity", true);
    await study();
    inClass(STAT);
    await study();
    expect(h.weak[0]).toEqual(["Brand equity"]);
    expect([...h.weak[1]].sort()).toEqual(["Elasticity", "Z-Scores"]);
  });

  it("at most 4, lowest mastery first", async () => {
    inClass(STAT);
    await call("kit:mark", "Worst", false);
    await call("kit:mark", "Worst", false);
    for (const s of ["B", "C", "D", "E"]) await call("kit:mark", s, false);
    await study();
    expect(h.weak[0]).toEqual(["Worst", "B", "C", "D"]);
  });
});

describe("kit:mastery", () => {
  it("is this class's topics by topic key", async () => {
    inClass(STAT);
    await call("kit:mark", "Z-Scores", false);
    inClass(MKTG);
    await call("kit:mark", "Z-Scores", true);
    inClass(STAT);
    const m = await call("kit:mastery");
    expect(Object.keys(m)).toEqual(["z scores"]);
    expect(m["z scores"]).toMatchObject({ name: "Z-Scores", right: 0, wrong: 1, mastery: 0.25, due: T0 + 600_000, missed: true });
    inClass(MKTG);
    expect((await call("kit:mastery"))["z scores"]).toMatchObject({ right: 1, wrong: 0, mastery: 0.75, due: T0 + DAY, missed: false });
  });
});

describe("kit:weak", () => {
  const markAt = async (when: number, skill: string, right: boolean) => {
    vi.setSystemTime(when);
    inClass(STAT);
    await call("kit:mark", skill, right);
  };
  const weak = async () => {
    vi.setSystemTime(T0);
    inClass(STAT);
    return call("kit:weak");
  };

  it("weak spots first, then what is due, each once", async () => {
    await markAt(T0 - 3 * DAY, "Alpha", true); // due 2 days ago
    await markAt(T0 - 2 * DAY, "Beta", true); // due 1 day ago
    await markAt(T0 - HOUR, "Gamma", false); // weak, mastery 0.25, and due
    await markAt(T0 - HOUR, "Delta", false);
    await markAt(T0 - HOUR, "Delta", false); // weak, mastery 0.18
    await markAt(T0, "Fresh", true); // neither
    inClass(MKTG);
    await call("kit:mark", "Other class", false);
    const list = await weak();
    expect(list.map((x: { skill: string }) => x.skill)).toEqual(["Delta", "Gamma", "Alpha", "Beta"]);
    expect(list[1]).toMatchObject({ skill: "Gamma", right: 0, wrong: 1, mastery: 0.25, due: T0 - HOUR + 600_000 });
  });

  it("is at most 8", async () => {
    for (let n = 0; n < 12; n++) await markAt(T0 - 3 * DAY, `Skill ${n}`, true);
    expect(await weak()).toHaveLength(8);
  });
});
