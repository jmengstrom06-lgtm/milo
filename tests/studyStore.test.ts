// Study memory v2 (S1): the topic key, the pure replay of answers, and the study-v2.json file.
// Expected numbers are worked out by hand from the spec rules. No AI, a fake userData folder, a fake clock.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const h = vi.hoisted(() => ({ dir: "", logs: [] as { src: string; ev: string }[], host: "made-up-mac" }));
vi.mock("node:os", async (orig) => {
  const real = (await orig()) as any;
  const hostname = () => h.host;
  return { ...real, hostname, default: { ...(real.default ?? real), hostname } };
});
vi.mock("electron", () => ({ app: { getPath: () => h.dir }, ipcMain: { handle: () => {} } }));
vi.mock("../src/main/blackbox", () => ({ log: (src: string, ev: string) => void h.logs.push({ src, ev }), onLog: () => {} }));

import { topicKey } from "../src/main/topicKey";
import { _resetForTests, dueTopics, LOG_CAP, onStudyChange, recordAnswer, replay, RETRY_MS, STEP_DAYS, studySyncRows, topicStates, weakTopics, type Answer, type DeviceLog, type TopicState } from "../src/main/studyStore";

const DAY = 86_400_000;
const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 10, 12);
const NOW = T0 + 1000 * DAY;
const DEV_A = "aaaaaaaaaaaa";
const DEV_B = "bbbbbbbbbbbb";
const DEV_C = "cccccccccccc";

const ans = (t: number, r: 0 | 1, k = "z scores"): Answer => ({ t, k, r });
const logOf = (log: Answer[], o: Partial<DeviceLog> = {}): DeviceLog => ({ dev: DEV_A, classId: "c1", updated: 1, names: {}, old: {}, log, ...o });
const one = (log: Answer[], now = NOW): TopicState => {
  const s = replay([logOf(log)], now);
  expect(s).toHaveLength(1);
  return s[0];
};

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const file = () => path.join(h.dir, "study-v2.json");
const readFile = () => JSON.parse(fs.readFileSync(file(), "utf8")) as { v: number; dev: string; logs: DeviceLog[] };
const writeOld = (skills: Record<string, unknown>) => fs.writeFileSync(path.join(h.dir, "study-memory.json"), JSON.stringify({ skills }, null, 1));
const freshMac = () => {
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-study-"));
  h.logs.length = 0;
  _resetForTests();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  h.host = "made-up-mac";
  freshMac();
});
afterEach(() => vi.useRealTimers());

describe("topicKey", () => {
  it.each([
    ["Z-Scores ", "z scores"],
    ["z scores", "z scores"],
    ["  Margin   of error (formula)! ", "margin of error formula"],
    ["C++", "c++"],
    ["C#", "c#"],
    ["Área: cónica", "área cónica"],
    ["\uFF3A Scores", "z scores"], // NFKC: a full width Z
    ["toString", "tostring"],
    [42, "42"],
    [null, ""],
    [undefined, ""],
    ["", ""],
    ["  --- ?! ", ""],
  ])("%j becomes %j", (from, to) => expect(topicKey(from)).toBe(to));

  it("is at most 80 characters, trimmed again after the cut", () => {
    expect(topicKey("a".repeat(200))).toBe("a".repeat(80));
    expect(topicKey("a".repeat(79) + " bbbb")).toBe("a".repeat(79));
  });
});

describe("replay: the schedule", () => {
  it("has the spec's numbers", () => {
    expect(STEP_DAYS).toEqual([0, 1, 3, 7, 14, 30, 60]);
    expect(RETRY_MS).toBe(600_000);
    expect(LOG_CAP).toBe(4000);
  });

  it("first wrong answer: stage 0, missed, back in ten minutes", () => {
    expect(one([ans(T0, 0)])).toMatchObject({ key: "z scores", stage: 0, missed: true, due: T0 + 10 * MIN, right: 0, wrong: 1, last: T0, mastery: 0.25 });
  });

  it("first right answer: stage 1, back tomorrow", () => {
    expect(one([ans(T0, 1)])).toMatchObject({ stage: 1, missed: false, due: T0 + DAY, right: 1, wrong: 0, mastery: 0.75 });
  });

  it("right after a miss clears it even before the retry time", () => {
    // newest weight 1, the older 0.8: (1 + 0.5) / (1.8 + 1) = 0.5357
    expect(one([ans(T0, 0), ans(T0 + MIN, 1)])).toMatchObject({ stage: 1, missed: false, due: T0 + MIN + DAY, mastery: 0.54 });
  });

  it("right on or after the due time climbs 1, 3, 7, 14, 30, 60 days and stays at stage 6", () => {
    const log: Answer[] = [];
    let t = T0;
    for (const [stage, days] of [[1, 1], [2, 3], [3, 7], [4, 14], [5, 30], [6, 60], [6, 60], [6, 60]]) {
      log.push(ans(t, 1));
      expect(one(log)).toMatchObject({ stage, due: t + days * DAY });
      t += days * DAY; // answered exactly on the due time
    }
  });

  it("cramming changes only the counts, up to one millisecond before due", () => {
    const s = one([ans(T0, 1), ans(T0 + MIN, 1), ans(T0 + DAY - 1, 1)]);
    expect(s).toMatchObject({ stage: 1, due: T0 + DAY, right: 3, wrong: 0, last: T0 + DAY - 1 });
  });

  it.each([
    [1, 0, 1, 1],
    [2, 1, 1, 1],
    [3, 1, 1, 1],
    [4, 2, 2, 3],
    [5, 2, 2, 3],
    [6, 3, 3, 7],
  ])("a miss at stage %i halves it to %i; the next right is stage %i, %i days", (from, halved, then, days) => {
    const log: Answer[] = [];
    let t = T0;
    for (let s = 1; s <= from; s++) {
      log.push(ans(t, 1));
      t += STEP_DAYS[s] * DAY;
    }
    log.push(ans(t, 0));
    expect(one(log)).toMatchObject({ stage: halved, missed: true, due: t + 10 * MIN });
    log.push(ans(t + 20 * MIN, 1));
    expect(one(log)).toMatchObject({ stage: then, missed: false, due: t + 20 * MIN + days * DAY });
  });

  it("a clock in the future counts as now", () => {
    const s = one([ans(T0 + 400 * DAY, 1)], T0);
    expect(s).toMatchObject({ last: T0, due: T0 + DAY, stage: 1 });
  });

  it("skips bad rows", () => {
    const bad = [{ t: T0, k: "", r: 1 }, { t: T0, r: 1 }, { t: NaN, k: "z scores", r: 1 }, { t: "1", k: "z scores", r: 1 }, { t: Infinity, k: "z scores", r: 1 }, { t: T0, k: "z scores", r: 2 }, { t: T0, k: "z scores", r: true }, { t: T0, k: "z scores" }, null] as unknown as Answer[];
    expect(one([...bad, ans(T0, 0)])).toMatchObject({ right: 0, wrong: 1, missed: true });
    expect(replay([logOf(bad)], NOW)).toEqual([]);
  });

  it("sorts by time, whatever order the answers and logs come in", () => {
    const s = replay([logOf([ans(T0 + 2 * MIN, 1)], { dev: DEV_A }), logOf([ans(T0, 0)], { dev: DEV_B })], NOW);
    expect(s[0]).toMatchObject({ stage: 1, missed: false, due: T0 + 2 * MIN + DAY });
  });

  it("same time: by device id, then by order in that log", () => {
    const aWrong = logOf([ans(T0, 0)], { dev: DEV_A });
    const bRight = logOf([ans(T0, 1)], { dev: DEV_B });
    for (const logs of [[aWrong, bRight], [bRight, aWrong]]) expect(replay(logs, NOW)[0]).toMatchObject({ stage: 1, missed: false });
    expect(one([ans(T0, 1), ans(T0, 0)])).toMatchObject({ stage: 0, missed: true });
    expect(one([ans(T0, 0), ans(T0, 1)])).toMatchObject({ stage: 1, missed: false });
  });
});

describe("replay: counts, mastery, names, order", () => {
  it("mastery uses the last 8 kept answers and never says 0 or 1", () => {
    // weights of 8 answers add to (1 - 0.8^8) / 0.2 = 4.1611392
    const many = (r: 0 | 1, n: number) => Array.from({ length: n }, (_, k) => ans(T0 + k * MIN, r));
    expect(one(many(1, 100)).mastery).toBe(0.9); // 4.6611392 / 5.1611392
    expect(one(many(0, 100)).mastery).toBe(0.1); // 0.5 / 5.1611392 = 0.0969
    const twoOldWrong = [ans(T0 - 2, 0), ans(T0 - 1, 0), ...many(1, 8)];
    expect(one(twoOldWrong)).toMatchObject({ mastery: 0.9, right: 8, wrong: 2 });
    // newest right, then every other one: (1 + .64 + .4096 + .262144 + .5) / 5.1611392 = 0.5448
    const alternate = Array.from({ length: 8 }, (_, k) => ans(T0 + k * MIN, (k % 2) as 0 | 1));
    expect(one(alternate).mastery).toBe(0.54);
  });

  it.each([
    [3, 1, false, 0.7], // 3.5 / 5
    [1, 3, true, 0.3], // 1.5 / 5
    [2, 2, false, 0.5],
    [0, 1, true, 0.25],
    [5, 0, false, 0.92], // 5.5 / 6
  ])("only old counts, %i right and %i wrong: missed %s, mastery %d, due now", (r, w, missed, mastery) => {
    const s = replay([logOf([], { old: { "z scores": { r, w, last: T0 } } })], NOW);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ right: r, wrong: w, stage: 0, due: 0, missed, mastery, last: T0 });
  });

  it("an old entry with no counts has no mastery", () => {
    const s = replay([logOf([], { old: { "z scores": { r: 0, w: 0, last: 0 } } })], NOW);
    for (const x of s) expect(x.mastery).toBeNull();
  });

  it("adds old counts of every device to the kept answers", () => {
    const logs = [
      logOf([ans(T0 + DAY, 1)], { dev: DEV_A, old: { "z scores": { r: 2, w: 1, last: T0 } } }),
      logOf([], { dev: DEV_B, old: { "z scores": { r: 1, w: 4, last: T0 + 5 * DAY } } }),
    ];
    expect(replay(logs, NOW)[0]).toMatchObject({ right: 4, wrong: 5, last: T0 + 5 * DAY, mastery: 0.75 });
  });

  it("takes the name from the newest device log that has one, else the key", () => {
    const a = logOf([ans(T0, 1)], { dev: DEV_A, updated: 10, names: { "z scores": "Z scores" } });
    const b = logOf([ans(T0 + 1, 1)], { dev: DEV_B, updated: 20, names: { "z scores": "Z-Scores" } });
    expect(replay([a, b], NOW)[0].name).toBe("Z-Scores");
    expect(replay([b, a], NOW)[0].name).toBe("Z-Scores");
    expect(one([ans(T0, 1)]).name).toBe("z scores");
  });

  it("sorts by key", () => {
    const s = replay([logOf([ans(T0, 1, "variance"), ans(T0, 1, "anova"), ans(T0, 0, "mean")])], NOW);
    expect(s.map((x) => x.key)).toEqual(["anova", "mean", "variance"]);
  });

  it('treats "constructor", "tostring" and the like as ordinary topics', () => {
    const keys = ["constructor", "hasownproperty", "tostring", "valueof"];
    const s = replay([logOf(keys.map((k, n) => ans(T0 + n, 0, k)))], NOW);
    expect(s.map((x) => [x.key, x.name, x.right, x.wrong, x.mastery])).toEqual(keys.map((k) => [k, k, 0, 1, 0.25]));
  });

  it("takes 5,000 answers", () => {
    const log = Array.from({ length: 5000 }, (_, n) => ans(T0 + n * MIN, (n % 2) as 0 | 1, `topic ${n % 10}`));
    const s = replay([logOf(log)], NOW);
    expect(s).toHaveLength(10);
    expect(s.reduce((n, x) => n + x.right + x.wrong, 0)).toBe(5000);
  });

  it("200 random histories give the same states however they are split over 3 devices", () => {
    const rand = rng(20261223);
    const keys = ["anova", "mean", "constructor", "z scores", "tostring"];
    let same = 0;
    for (let n = 0; n < 200; n++) {
      let t = T0;
      const log: Answer[] = [];
      const len = 1 + Math.floor(rand() * 60);
      for (let a = 0; a < len; a++) {
        t += 1 + Math.floor(rand() ** 3 * 20 * DAY); // never two at the same time
        log.push(ans(t, rand() < 0.65 ? 1 : 0, keys[Math.floor(rand() * keys.length)]));
      }
      const parts: Answer[][] = [[], [], []];
      for (const a of log) parts[Math.floor(rand() * 3)].push(a);
      for (const p of parts) p.sort(() => rand() - 0.5);
      const logs = [DEV_A, DEV_B, DEV_C].map((dev, k) => logOf(parts[k], { dev })).sort(() => rand() - 0.5);
      const whole = replay([logOf(log)], NOW);
      expect(whole.reduce((m, x) => m + x.right + x.wrong, 0)).toBe(len);
      expect(replay(logs, NOW)).toEqual(whole);
      same++;
    }
    expect(same).toBe(200);
  });
});

const state = (key: string, o: Partial<TopicState> = {}): TopicState => ({ key, name: key, right: 1, wrong: 1, last: T0, stage: 1, missed: false, due: T0, mastery: 0.5, ...o });

describe("dueTopics", () => {
  it("only what is due, the due time itself included", () => {
    const s = [state("a", { due: T0 }), state("b", { due: T0 + 1 }), state("c", { due: 0 })];
    expect(dueTopics(s, T0).map((x) => x.key).sort()).toEqual(["a", "c"]);
  });
  it("missed first, then lowest mastery, then oldest due, then key", () => {
    const s = [
      state("known", { mastery: 0.9, due: 1 }),
      state("late b", { mastery: 0.4, due: 20 }),
      state("late a", { mastery: 0.4, due: 20 }),
      state("older", { mastery: 0.4, due: 10 }),
      state("low", { mastery: 0.2, due: 30 }),
      state("missed", { mastery: 0.95, due: 40, missed: true }),
    ];
    expect(dueTopics(s, T0).map((x) => x.key)).toEqual(["missed", "low", "older", "late a", "late b", "known"]);
  });
});

describe("weakTopics", () => {
  const s = [
    state("never wrong", { wrong: 0, mastery: 0.3 }),
    state("fine", { mastery: 0.7 }),
    state("shaky", { mastery: 0.69 }),
    state("just missed", { mastery: 0.8, missed: true }),
    state("low one miss", { mastery: 0.2, wrong: 1 }),
    state("low many b", { mastery: 0.2, wrong: 5 }),
    state("low many a", { mastery: 0.2, wrong: 5 }),
  ];
  it("needs a wrong answer and (missed or mastery under 0.7); lowest mastery, most wrong, key", () => {
    expect(weakTopics(s, 10).map((x) => x.key)).toEqual(["low many a", "low many b", "low one miss", "shaky", "just missed"]);
  });
  it("gives 4 by default", () => {
    expect(weakTopics(s).map((x) => x.key)).toEqual(["low many a", "low many b", "low one miss", "shaky"]);
    expect(weakTopics(s, 1)).toHaveLength(1);
  });
});

describe("the file: first run", () => {
  it("moves every old skill into this Mac's old counts, by class, and leaves the old file alone", () => {
    writeOld({
      "Z-Scores": { right: 2, wrong: 1, last: T0 - DAY, classId: "stat" },
      "z scores ": { right: 1, wrong: 3, last: T0 - 2 * DAY, classId: "stat" },
      "Brand equity": { right: 0, wrong: 2, last: T0 - DAY, classId: "mktg" },
      Mitosis: { right: 4, wrong: 0, last: T0 - DAY },
      Meiosis: { right: 1, wrong: 0, last: T0 - DAY, classId: null },
      "???": { right: 9, wrong: 9, last: T0, classId: "stat" },
    });
    const before = fs.readFileSync(path.join(h.dir, "study-memory.json"), "utf8");
    expect(topicStates("stat")).toHaveLength(1);
    expect(topicStates("stat")[0]).toMatchObject({ key: "z scores", right: 3, wrong: 4, last: T0 - DAY, due: 0, missed: true });
    expect(topicStates("mktg").map((x) => x.key)).toEqual(["brand equity"]);
    expect(topicStates(null).map((x) => x.key)).toEqual(["meiosis", "mitosis"]);
    expect(fs.readFileSync(path.join(h.dir, "study-memory.json"), "utf8")).toBe(before);
    const f = readFile();
    expect(f.v).toBe(2);
    expect(f.dev).toMatch(/^[0-9a-f]{12}$/);
    expect(f.logs.every((l) => l.dev === f.dev && l.log.length === 0)).toBe(true);
    expect(f.logs.find((l) => l.classId === "stat")!.old["z scores"]).toEqual({ r: 3, w: 4, last: T0 - DAY });
  });

  it("keeps its device id and does not move the old counts twice", () => {
    writeOld({ Mitosis: { right: 4, wrong: 1, last: T0 } });
    topicStates(null);
    const dev = readFile().dev;
    _resetForTests();
    expect(topicStates(null)[0]).toMatchObject({ right: 4, wrong: 1 });
    expect(readFile().dev).toBe(dev);
  });

  it("works with no old file and with an unreadable old file", () => {
    expect(topicStates(null)).toEqual([]);
    freshMac();
    fs.writeFileSync(path.join(h.dir, "study-memory.json"), "{nope");
    expect(topicStates(null)).toEqual([]);
    recordAnswer({ classId: null, topic: "Mean", right: true });
    expect(topicStates(null)).toHaveLength(1);
  });

  it("each Mac gets its own id", () => {
    const ids = [1, 2].map(() => {
      freshMac();
      recordAnswer({ classId: null, topic: "Mean", right: true });
      return readFile().dev;
    });
    expect(ids[0]).not.toBe(ids[1]);
  });
});

describe("the file: which Mac it is on", () => {
  const hash = (name: string) => createHash("sha256").update(name).digest("hex");
  const host = () => (readFile() as unknown as { host: string }).host;

  it("the first read saves the file, with a short hash of the computer's name", () => {
    topicStates(null);
    expect(host().length).toBeGreaterThanOrEqual(6);
    expect(host().length).toBeLessThan(64);
    expect(hash("made-up-mac").startsWith(host())).toBe(true);
  });

  it("copied to another Mac: a new device id, the copied logs stay, and the old memory is not moved again", () => {
    writeOld({ Mitosis: { right: 4, wrong: 1, last: T0 - DAY } });
    recordAnswer({ classId: null, topic: "Mean", right: true });
    const first = readFile().dev;
    // the old file came along too, with something the move never saw
    writeOld({ Mitosis: { right: 4, wrong: 1, last: T0 - DAY }, Osmosis: { right: 1, wrong: 0, last: T0 } });
    h.host = "another-made-up-mac";
    _resetForTests();
    const seen = () => topicStates(null).map((x) => [x.key, x.right, x.wrong]);
    expect(seen()).toEqual([["mean", 1, 0], ["mitosis", 4, 1]]);
    const second = readFile().dev;
    expect(second).toMatch(/^[0-9a-f]{12}$/);
    expect(second).not.toBe(first);
    expect(hash("another-made-up-mac").startsWith(host())).toBe(true);
    recordAnswer({ classId: null, topic: "Mean", right: false, at: T0 + 1 });
    expect(seen()).toEqual([["mean", 1, 1], ["mitosis", 4, 1]]);
    const rows = studySyncRows().map((r) => r.data as DeviceLog);
    expect(rows.map((l) => l.dev).sort()).toEqual([first, second].sort());
    expect(rows.find((l) => l.dev === first)!.log).toHaveLength(1);
    expect(rows.find((l) => l.dev === second)!.log).toHaveLength(1);
    _resetForTests();
    expect(seen()).toEqual([["mean", 1, 1], ["mitosis", 4, 1]]);
    expect(readFile().dev).toBe(second);
  });
});

describe("the file: a corrupt one", () => {
  it.each(["{nope", "", "[]", '{"v":1}', '{"v":2,"dev":"aaaaaaaaaaaa","logs":"x"}', "null"])("%j is set aside and built again as on first run", (text) => {
    writeOld({ Mitosis: { right: 4, wrong: 1, last: T0 } });
    fs.writeFileSync(file(), text);
    expect(topicStates(null)[0]).toMatchObject({ key: "mitosis", right: 4, wrong: 1 });
    expect(fs.readFileSync(path.join(h.dir, "study-v2.bad.json"), "utf8")).toBe(text);
    expect(readFile().v).toBe(2);
  });
});

describe("recordAnswer", () => {
  it("saves this Mac's answer with the topic as given, and survives a restart", () => {
    recordAnswer({ classId: "stat", topic: "  Z-Scores ", right: false, item: "q3" });
    expect(readFile().logs.find((l) => l.classId === "stat")).toMatchObject({ names: { "z scores": "Z-Scores" }, updated: T0, log: [{ t: T0, k: "z scores", r: 0, i: "q3" }] });
    _resetForTests();
    expect(topicStates("stat")[0]).toMatchObject({ key: "z scores", name: "Z-Scores", wrong: 1, missed: true, due: T0 + 10 * MIN });
  });

  it("quit after a wrong answer: it is due again ten minutes later, after a restart", () => {
    recordAnswer({ classId: "stat", topic: "ANOVA", right: false });
    _resetForTests();
    expect(dueTopics(topicStates("stat", T0 + 9 * MIN), T0 + 9 * MIN)).toEqual([]);
    expect(dueTopics(topicStates("stat", T0 + 10 * MIN), T0 + 10 * MIN).map((x) => x.key)).toEqual(["anova"]);
  });

  it("keeps the newest name, cut to 80 characters", () => {
    recordAnswer({ classId: null, topic: "z scores", right: true });
    recordAnswer({ classId: null, topic: "Z-Scores", right: true });
    expect(topicStates(null)[0].name).toBe("Z-Scores");
    recordAnswer({ classId: null, topic: "A".repeat(200), right: true });
    expect(topicStates(null).find((x) => x.key.startsWith("a"))!.name).toBe("A".repeat(80));
  });

  it("uses the time given, and a time in the future counts as now", () => {
    recordAnswer({ classId: null, topic: "Mean", right: true, at: T0 - DAY });
    expect(topicStates(null)[0]).toMatchObject({ last: T0 - DAY, due: T0 });
    recordAnswer({ classId: null, topic: "Mode", right: true, at: T0 + 30 * DAY });
    expect(topicStates(null, T0).find((x) => x.key === "mode")).toMatchObject({ last: T0, due: T0 + DAY });
  });

  it("an empty topic is ignored", () => {
    let told = 0;
    onStudyChange(() => told++);
    for (const topic of ["", "   ", "?!", undefined as unknown as string]) expect(() => recordAnswer({ classId: null, topic, right: true })).not.toThrow();
    expect(topicStates(null)).toEqual([]);
    expect(studySyncRows().flatMap((r) => (r.data as DeviceLog).log)).toEqual([]);
    expect(told).toBe(0);
  });

  it("the same skill name in two classes stays two topics; no class is its own", () => {
    recordAnswer({ classId: "stat", topic: "Elasticity", right: false });
    recordAnswer({ classId: "mktg", topic: "Elasticity", right: true });
    recordAnswer({ classId: null, topic: "Elasticity", right: true });
    recordAnswer({ classId: null, topic: "Elasticity", right: true });
    expect(topicStates("stat").map((x) => [x.right, x.wrong])).toEqual([[0, 1]]);
    expect(topicStates("mktg").map((x) => [x.right, x.wrong])).toEqual([[1, 0]]);
    expect(topicStates(null).map((x) => [x.right, x.wrong])).toEqual([[2, 0]]);
    expect(weakTopics(topicStates("mktg"))).toEqual([]);
  });

  it('records "constructor" like any topic, across a restart', () => {
    recordAnswer({ classId: null, topic: "constructor", right: false });
    recordAnswer({ classId: null, topic: "toString", right: true });
    _resetForTests();
    expect(topicStates(null).map((x) => [x.key, x.name, x.right, x.wrong])).toEqual([["constructor", "constructor", 0, 1], ["tostring", "toString", 1, 0]]);
  });

  it("updated only moves forward, even when the clock goes back", () => {
    recordAnswer({ classId: null, topic: "Mean", right: true });
    vi.setSystemTime(T0 - DAY);
    recordAnswer({ classId: null, topic: "Mean", right: true });
    expect(readFile().logs.find((l) => l.classId === null)!.updated).toBe(T0 + 1);
  });

  it("tells the listeners", () => {
    let told = 0;
    onStudyChange(() => told++);
    recordAnswer({ classId: null, topic: "Mean", right: true });
    expect(told).toBeGreaterThanOrEqual(1);
  });

  it("a failed write is logged, not thrown, and the answer stays in memory", () => {
    recordAnswer({ classId: null, topic: "Mean", right: true });
    const blocker = path.join(h.dir, "not-a-folder");
    fs.writeFileSync(blocker, "x");
    h.dir = path.join(blocker, "data"); // nothing can be written under a file
    expect(() => recordAnswer({ classId: null, topic: "Mode", right: false })).not.toThrow();
    expect(h.logs).toContainEqual({ src: "study", ev: "save_failed" });
    expect(topicStates(null).map((x) => x.key)).toEqual(["mean", "mode"]);
  });
});

describe("a long history", () => {
  const DEV = "0123456789ab";
  const seed = (log: Answer[]) => fs.writeFileSync(file(), JSON.stringify({ v: 2, dev: DEV, logs: [logOf(log, { dev: DEV, classId: null })] }));

  it("5,000 answers: 4,000 are kept, the oldest become counts and none are lost", () => {
    // 4,000 already on disk, 1,000 more through recordAnswer
    seed(Array.from({ length: 4000 }, (_, n) => ans(1000 + n, n % 2 === 0 ? 1 : 0, "mean")));
    for (let n = 0; n < 1000; n++) recordAnswer({ classId: null, topic: "mean", right: true, at: T0 - 1000 + n });
    const log = readFile().logs.find((l) => l.classId === null)!;
    expect(log.log).toHaveLength(4000);
    expect(log.log[0].t).toBe(2000);
    expect(log.old["mean"]).toEqual({ r: 500, w: 500, last: 1999 });
    expect(topicStates(null)[0]).toMatchObject({ right: 3000, wrong: 2000 });
    expect(Buffer.byteLength(JSON.stringify(studySyncRows()[0].data))).toBeLessThan(550_000);
  }, 120_000);

  // 4,000 answers can pass 550,000 bytes (80 character keys in a 3 byte script, long item ids): then the oldest
  // answers go to the counts too, as with LOG_CAP.
  it("stays under 550,000 bytes with long topic names and item ids", () => {
    const keys = Array.from({ length: 40 }, (_, n) => "\u6f22".repeat(78) + String(n).padStart(2, "0"));
    seed(Array.from({ length: 4000 }, (_, n) => ({ t: T0 - 5000 + n, k: keys[n % 40], r: 1 as const, i: "i".repeat(60) })));
    recordAnswer({ classId: null, topic: keys[0], right: false, item: "i".repeat(5000) });
    expect(Buffer.byteLength(JSON.stringify(studySyncRows()[0].data))).toBeLessThan(550_000);
    expect(topicStates(null).reduce((n, x) => n + x.right + x.wrong, 0)).toBe(4001);
  });

  it("names and old counts alone too big: the topics with the oldest last answer go, and it is logged", () => {
    const keys = Array.from({ length: 1500 }, (_, n) => "\u6f22".repeat(76) + String(n).padStart(4, "0"));
    const old = Object.fromEntries(keys.map((k, n) => [k, { r: 1, w: 0, last: 1000 + n }]));
    const names = Object.fromEntries(keys.map((k) => [k, k]));
    fs.writeFileSync(file(), JSON.stringify({ v: 2, dev: DEV, logs: [logOf([], { dev: DEV, classId: null, old, names })] }));
    recordAnswer({ classId: null, topic: "Mean", right: true });
    const sent = studySyncRows()[0].data as DeviceLog;
    expect(Buffer.byteLength(JSON.stringify(sent))).toBeLessThan(550_000);
    expect(Object.hasOwn(sent.old, keys[0])).toBe(false);
    expect(Object.hasOwn(sent.names, keys[0])).toBe(false);
    expect(sent.old[keys[1499]]).toEqual({ r: 1, w: 0, last: 2499 });
    // what stayed is the newest: no gap
    const kept = keys.map((k) => Object.hasOwn(sent.old, k));
    expect(kept.slice(kept.indexOf(true)).every(Boolean)).toBe(true);
    expect(topicStates(null).some((x) => x.key === "mean")).toBe(true);
    expect(h.logs.some((l) => l.src === "study")).toBe(true);
  });
});
