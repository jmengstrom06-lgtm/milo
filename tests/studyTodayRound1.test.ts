// S5, fixes after review round 1: what a whole day costs (points 2, 3 and 4), with counted fake AI and calendar calls,
// and points 5 to 8 through the real channels. The real kitipc and stores; time is simulated.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { DAY, MKT, NOW, TOPICS, answered, fakeSet, savedSet, seedAnswers, seedClasses, seedMap } from "./fixtures/todayWorld";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  sent: [] as { ch: string; payload: any }[],
  writes: [] as { count: number }[],
  gate: null as null | Promise<void>,
  /** the gate holds the writer from its nth call on */
  gateFrom: 1,
  fail: false,
  google: false,
  busy: [] as { start: number; end: number }[],
  calendar: 0,
  calendarFails: false,
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  const net = { isOnline: () => true, online: true };
  return { ...stub, net, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/usage", async (orig) => ({ ...(await orig<object>()), budget: () => "ok" }));
vi.mock("../src/main/pause", async (orig) => ({ ...(await orig<object>()), isPaused: () => false, pauseState: () => ({ on: false, since: null, until: null }) }));
vi.mock("../src/main/google", async (orig) => ({
  ...(await orig<object>()),
  googleStatus: () => ({ ready: h.google, connected: h.google, email: null }),
  calendarBusy: async () => {
    h.calendar++;
    if (h.calendarFails) throw new Error("no calendar");
    return h.busy;
  },
}));
vi.mock("../src/main/studyItems", async (orig) => ({
  ...(await orig<object>()),
  makeClassSet: async (q: any) => {
    h.writes.push({ count: q.count });
    if (h.writes.length >= h.gateFrom) await h.gate;
    return h.fail ? { ok: false, text: "no" } : fakeSet(q);
  },
}));

const MIN = 60e3;
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: (c: string, payload: any) => h.sent.push({ ch: c, payload }) } }, ...a)) as Promise<any>;
const settle = async () => {
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(10);
};
let today: typeof import("../src/main/studyToday");
const boot = async () => {
  vi.resetModules();
  h.handlers.clear();
  const { registerKit } = await import("../src/main/kitipc");
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
  today = await import("../src/main/studyToday");
};
const build = async () => {
  await today.prebuild();
  await settle();
};
/** Ten hours of the app being open: a look every ten minutes (or `step`), each doing `what`. */
const tenHours = async (what: () => Promise<unknown>, step = 10 * MIN) => {
  for (let t = 0; t < 600 * MIN; t += step) {
    await what();
    await vi.advanceTimersByTimeAsync(step);
  }
};
const made = () => h.writes.reduce((n, w) => n + w.count, 0);
const more = () => h.sent.filter((s) => s.ch === "kit:study-today-more").flatMap((s) => s.payload.items as { id: string }[]);
const start = (size?: number) => call("kit:study-today-start", MKT.id, size);
const ids = (items: { id: string }[]) => items.map((i) => i.id);
const gate = () => {
  let open!: () => void;
  h.gate = new Promise<void>((r) => (open = r));
  return () => {
    h.gate = null;
    open();
  };
};
const dayFile = () => path.join(h.dir, "study-today.json");
const localDay = () => new Date().toLocaleDateString("en-CA");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-today-r1-"));
  Object.assign(h, { sent: [], writes: [], gate: null, gateFrom: 1, fail: false, google: false, busy: [], calendar: 0, calendarFails: false });
  seedClasses(h.dir);
  await boot();
  await seedMap(MKT.id, 10);
  await seedAnswers();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("point 2: the day file", () => {
  it("can't be written: not one AI call in ten hours", async () => {
    const realWrite = fs.writeFileSync;
    const realRename = fs.renameSync;
    const refuse = (p: unknown) => {
      if (String(p).includes("study-today.json")) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    };
    vi.spyOn(fs, "writeFileSync").mockImplementation(((p: any, ...a: any[]) => (refuse(p), (realWrite as any)(p, ...a))) as typeof fs.writeFileSync);
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => (refuse(b), realRename(a, b)));
    await tenHours(build);
    expect(h.writes).toEqual([]);
  });
  it("can't be read (it is a folder): not one AI call in ten hours", async () => {
    fs.mkdirSync(dayFile());
    await tenHours(build);
    expect(h.writes).toEqual([]);
  });
  const JUNK = (day: string) => [
    "not json",
    "",
    "null",
    "[]",
    "{}",
    JSON.stringify({ day: 7, done: false, tries: 0, at: 0 }),
    JSON.stringify({ day, done: "no", tries: 0, at: 0 }),
    JSON.stringify({ day, done: false, tries: "none", at: 0 }),
    JSON.stringify({ day, done: false, tries: null, at: 0 }),
    JSON.stringify({ day, done: false, tries: -5, at: 0 }),
    `{"day":"${day}","done":false,"tries":0,"at":1e999}`,
    JSON.stringify({ day, done: false, tries: 1, at: "noon" }),
  ];
  it.each(JUNK("2027-02-22").map((j, i) => [i, j] as const))("junk %i counts as a day that had its try", async (_i, junk) => {
    h.fail = true;
    fs.writeFileSync(dayFile(), junk);
    await build();
    await vi.advanceTimersByTimeAsync(30 * MIN);
    await build();
    expect(h.writes, junk).toEqual([]);
    await tenHours(build);
    expect(h.writes.length, junk).toBeLessThanOrEqual(1);
    // and the next day is a new day
    h.fail = false;
    h.writes = [];
    vi.setSystemTime(NOW + DAY);
    await build();
    expect(made(), junk).toBe(10);
  });
});

describe("point 3: what waits is kept", () => {
  it("five idle days: one set, made once, only its day changes", async () => {
    await build();
    const set = savedSet(h.dir, MKT.id)!.set.items;
    expect(made()).toBe(10);
    for (let d = 1; d <= 5; d++) {
      vi.setSystemTime(NOW + d * DAY);
      if (d === 3) await boot();
      await build();
      await tenHours(build, 60 * MIN);
      expect(savedSet(h.dir, MKT.id), `day ${d}`).toMatchObject({ day: localDay(), set: { items: set } });
    }
    expect(made()).toBe(10);
    // and it is what Start gives, at once
    expect(ids((await start(12)).data.items).sort()).toEqual(ids(set).sort());
    expect(made()).toBe(10);
  });
  it("new topics on the exam: that set is thrown away and another made", async () => {
    await build();
    const old = ids(savedSet(h.dir, MKT.id)!.set.items);
    await seedMap(MKT.id, 10, [...TOPICS, "Branding"]);
    vi.setSystemTime(NOW + DAY);
    await build();
    expect(made()).toBe(20);
    expect(ids(savedSet(h.dir, MKT.id)!.set.items).filter((i) => old.includes(i))).toEqual([]);
  });
  it("an opened set is not one that waits: the next day builds again", async () => {
    await build();
    await start(12);
    await settle();
    h.writes = [];
    for (const i of savedSet(h.dir, MKT.id)!.set.items) await answered(MKT.id, i.skill, 1, 0, 1000, i.id);
    vi.setSystemTime(NOW + DAY);
    await build();
    expect(made()).toBeGreaterThan(0);
  });

  it("a second Start while one runs joins it: nothing is made twice", async () => {
    const open = gate();
    const both = [start(12), start(12)];
    await settle();
    expect(h.writes).toHaveLength(1);
    open();
    const [a, b] = await Promise.all(both);
    await settle();
    expect(a.ok && b.ok).toBe(true);
    expect(ids(b.data.items).slice(0, 4)).toEqual(ids(a.data.items).slice(0, 4));
    expect(h.writes.map((w) => w.count)).toEqual([4, 6]);
  });
  it("and one more while the rest is on its way", async () => {
    h.gateFrom = 2; // the first four come, the other six are held
    const open = gate();
    const first = (await start(12)).data.items;
    expect(first).toHaveLength(4);
    await settle();
    expect(h.writes).toHaveLength(2);
    const second = await Promise.all([start(12), start(12)]);
    await settle();
    expect(h.writes).toHaveLength(2);
    for (const r of second) expect(ids(r.data.items)).toEqual(ids(first));
    open();
    await settle();
    expect(h.writes.map((w) => w.count)).toEqual([4, 6]);
  });

  it("40 minutes is made ten at a time, the next when the student is 4 from the end, and nothing while he is away", async () => {
    await build();
    h.writes = [];
    const set = (await start(40)).data;
    let have = set.items.length;
    expect(have).toBe(10);
    await tenHours(async () => {});
    vi.setSystemTime(NOW);
    expect(h.writes).toEqual([]);
    const reach = async (at: number) => {
      await call("kit:study-today-start", MKT.id, undefined, { id: set.id, at });
      await settle();
      return set.items.length + more().length;
    };
    for (const want of [20, 30, 32]) {
      expect(await reach(have - 8), `not yet at ${have}`).toBe(have);
      expect(await reach(have - 4), `near the end of ${have}`).toBe(want);
      have = want;
    }
    expect(h.writes.map((w) => w.count)).toEqual([10, 10, 2]);
    await reach(31);
    expect(h.writes).toHaveLength(3);
    expect(new Set([...ids(set.items), ...ids(more())]).size).toBe(32);
  });
});

describe("point 4: the calendar", () => {
  const everything = async () => {
    await Promise.all([call("kit:study-today", ""), call("kit:study-today", ""), today.prebuild(), today.todayFor("")]);
    await start(5);
    await settle();
  };
  it("is read at most once in ten minutes, for all of it together", async () => {
    h.google = true;
    await tenHours(everything, MIN);
    expect(h.calendar).toBeGreaterThan(0);
    expect(h.calendar).toBeLessThanOrEqual(61);
  });
  it("also when it fails", async () => {
    h.google = true;
    h.calendarFails = true;
    await tenHours(everything, 2 * MIN);
    expect(h.calendar).toBeLessThanOrEqual(61);
  });
  it("and not at all when no exam is within 21 days", async () => {
    h.google = true;
    await seedMap(MKT.id, 30);
    await tenHours(async () => {
      await call("kit:study-today", "");
      await build();
    });
    expect(h.calendar).toBe(0);
    expect(h.writes).toEqual([]);
  });
});

describe("point 5: the gaps reach the plan", () => {
  it("two gaps of 6 minutes: 5 minutes, and 12 is not offered", async () => {
    h.google = true;
    const at = (hh: number, m = 0) => new Date(2027, 1, 22, hh, m).getTime();
    vi.setSystemTime(at(18));
    h.busy = [{ start: at(18, 21), end: at(19) }, { start: at(19, 36), end: at(21, 45) }];
    const { plan } = await call("kit:study-today", "");
    expect(plan).toMatchObject({ minutes: 5, sizes: [5], fits: true });
  });
});

/** The exam's day is known, its hour is not (from the syllabus). */
const noHour = async (days: number) => {
  await seedMap(MKT.id, days);
  const { loadMap, saveMap } = await import("../src/main/examMapStore");
  const m = loadMap(MKT.id)!;
  saveMap({ ...m, exam: { ...m.exam!, date: new Date(2027, 1, 22 + days, 12).toISOString(), dateFrom: "syllabus" } });
};

describe("point 6: an exam with no known hour", () => {
  const clock = (hh: number, m = 0, day = 0) => vi.setSystemTime(new Date(2027, 1, 22 + day, hh, m));
  it("says Today until the evening, not after 18:00, and asks for the score the next morning", async () => {
    await noHour(0);
    clock(17);
    expect((await call("kit:study-today", "")).plan).toMatchObject({ days: 0 });
    for (const hh of [18, 21, 23]) {
      clock(hh, 30);
      const r = await call("kit:study-today", "");
      expect(r.plan, `${hh}:30`).toBeNull();
      expect(r.ask, `${hh}:30`).toBeUndefined();
    }
    clock(8, 0, 1);
    expect((await call("kit:study-today", "")).ask).toEqual({ classId: MKT.id, exam: "Midterm" });
  });
});

describe("point 7: the score", () => {
  beforeEach(async () => {
    await seedMap(MKT.id, 0);
    await call("kit:study-today", "");
    vi.setSystemTime(NOW + DAY);
  });
  const give = (x: unknown) => call("kit:study-score", MKT.id, "Midterm", x);
  const kept = () => Object.values(JSON.parse(fs.readFileSync(path.join(h.dir, "exam-scores.json"), "utf8")) as Record<string, { score: unknown }>)[0].score;
  it("can be changed", async () => {
    expect((await give(78)).line).toContain("You got 78.");
    expect((await give(87.5)).line).toContain("You got 87.5.");
    expect(kept()).toBe(87.5);
  });
  it("0 to 120 with one decimal", async () => {
    for (const ok of [0, 120, 99.9]) expect(await give(ok), String(ok)).toMatchObject({ ok: true });
    for (const bad of [120.1, 121, 150, -0.1, 78.55, Infinity, "90"]) expect(await give(bad), String(bad)).toMatchObject({ ok: false });
    expect(kept()).toBe(99.9);
  });
});

describe("point 8: an exam that is over", () => {
  it("has no bars and no estimate on the Exam Map card", async () => {
    await seedMap(MKT.id, 0); // 14:00 today
    const before = await call("kit:study-ready", MKT.id);
    expect(before.ready).toHaveLength(4);
    expect(before.estimate).not.toBeNull();
    vi.setSystemTime(NOW + 5 * 3600e3);
    expect(await call("kit:study-ready", MKT.id)).toEqual({ ok: true, ready: [], estimate: null });
    vi.setSystemTime(NOW + 3 * DAY);
    expect(await call("kit:study-ready", MKT.id)).toEqual({ ok: true, ready: [], estimate: null });
  });
});
