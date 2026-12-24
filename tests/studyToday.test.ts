// Spec S5: studyToday.ts, the plan from what is on this Mac and the building ahead. The real stores; the calendar, the
// AI's set writer (makeClassSet), the budget, the network and the pause switch are fakes. Clocks are passed in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { ART, DAY, MKT, NOW, answered, bankItem, fakeSet, savedSet, seedAnswers, seedBank, seedClasses, seedMap } from "./fixtures/todayWorld";

const h = vi.hoisted(() => ({
  dir: "",
  budget: "ok" as "ok" | "soft" | "hard",
  online: true,
  paused: false,
  google: false,
  busy: [] as { title: string; start: number; end: number }[],
  calendarFails: false,
  asked: [] as string[],
  writes: [] as { count: number; topics: { name: string }[] }[],
  fail: false,
  gate: null as null | Promise<void>,
  fake: null as null | ((q: any) => unknown),
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  const net = { isOnline: () => h.online, get online() { return h.online; } };
  return { ...stub, net, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: () => {}, on: () => {} } };
});
vi.mock("../src/main/usage", async (orig) => ({ ...(await orig<object>()), budget: () => h.budget }));
vi.mock("../src/main/pause", async (orig) => ({ ...(await orig<object>()), isPaused: () => h.paused, pauseState: () => ({ on: h.paused, since: null, until: null }) }));
vi.mock("../src/main/google", async (orig) => ({
  ...(await orig<object>()),
  googleStatus: () => ({ ready: h.google, connected: h.google, email: null }),
  calendarBusy: async () => {
    if (h.calendarFails || !h.google) throw new Error("no calendar");
    return h.busy;
  },
}));
vi.mock("../src/main/d2l", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  const spy = (name: string) => async () => {
    h.asked.push(name);
    throw new Error("no D2L here");
  };
  return { ...real, courses: spy("courses"), calendarDue: spy("calendar"), d2lGet: spy("get"), assignmentsFor: spy("assignments"), contentTopics: spy("topics") };
});
vi.mock("../src/main/studyItems", async (orig) => ({
  ...(await orig<object>()),
  makeClassSet: async (q: any) => {
    h.writes.push({ count: q.count, topics: q.topics });
    await h.gate;
    return h.fail ? { ok: false, text: "no" } : h.fake!(q);
  },
}));

const PORTAL = "https://school.example.invalid/d2l/home";
let today: typeof import("../src/main/studyToday");
const load = async () => {
  vi.resetModules();
  today = await import("../src/main/studyToday");
};
const settle = () => vi.advanceTimersByTimeAsync(0);
const asked = () => h.writes.reduce((n, w) => n + w.count, 0);
const build = async () => {
  await today.prebuild();
  await settle();
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-today-"));
  Object.assign(h, { budget: "ok", online: true, paused: false, google: false, busy: [], calendarFails: false, asked: [], writes: [], fail: false, gate: null, fake: fakeSet });
  seedClasses(h.dir);
  await load();
});
afterEach(() => vi.useRealTimers());

describe("todayFor", () => {
  beforeEach(async () => {
    await seedMap(MKT.id, 6);
    await seedAnswers();
  });
  it("is the plan from the saved maps and answers, with no D2L call", async () => {
    const p = (await today.todayFor(PORTAL))!;
    expect(p).toMatchObject({ classId: MKT.id, className: "Marketing", exam: "Midterm", days: 6, minutes: 12, count: 10, line: "Marketing midterm in 6 days" });
    expect(p.topics[0].name).toBe("Pricing");
    expect(h.asked).toEqual([]);
    expect(h.writes).toEqual([]);
  });
  it("Google not connected, or the calendar fails: no claim that it fits", async () => {
    expect(await today.todayFor(PORTAL)).toMatchObject({ fits: false, full: false, minutes: 12 });
    h.google = true;
    h.calendarFails = true;
    expect(await today.todayFor(PORTAL)).toMatchObject({ fits: false, full: false });
  });
  it("Google connected: the day's calendar decides", async () => {
    h.google = true;
    expect(await today.todayFor(PORTAL)).toMatchObject({ fits: true, minutes: 12 });
    h.busy = [{ title: "Shift", start: NOW - 3600e3, end: NOW + 13 * 3600e3 }];
    vi.setSystemTime(NOW + 11 * 60e3); // (round 1, point 4: one calendar read in 10 minutes)
    expect(await today.todayFor(PORTAL)).toMatchObject({ full: true, count: 0 });
  });
  it("no exam in 21 days: nothing", async () => {
    await seedMap(MKT.id, 30);
    expect(await today.todayFor(PORTAL)).toBeNull();
  });
});

describe("prebuild", () => {
  beforeEach(async () => {
    await seedMap(MKT.id, 6);
    await seedAnswers();
  });
  it("makes the 12 minute set of the plan and keeps it under today's date", async () => {
    await build();
    expect(asked()).toBe(10);
    const s = savedSet(h.dir, MKT.id)!;
    expect(s.day).toBe(new Date().toLocaleDateString("en-CA"));
    expect(s.set.items).toHaveLength(10);
    expect(s.topics.length).toBeGreaterThan(0);
  });
  it("saved questions first: only the rest is made", async () => {
    await seedBank(MKT.id, [bankItem("b1", "Pricing"), bankItem("b2", "Channel margins"), bankItem("bad", "Pricing", "none")]);
    await seedBank(ART.id, [bankItem("art", "Pricing")]);
    await build();
    const ids = savedSet(h.dir, MKT.id)!.set.items.map((i) => i.id);
    expect(ids).toHaveLength(10);
    expect(ids).toEqual(expect.arrayContaining(["b1", "b2"]));
    expect(ids).not.toContain("bad");
    expect(ids).not.toContain("art");
    expect(asked()).toBe(8);
  });
  it.each([
    ["over the soft budget", () => (h.budget = "soft"), () => (h.budget = "ok")],
    ["over the hard budget", () => (h.budget = "hard"), () => (h.budget = "ok")],
    ["offline", () => (h.online = false), () => (h.online = true)],
    ["paused", () => (h.paused = true), () => (h.paused = false)],
  ])("%s: nothing is made, and the day is not used up", async (_n, off, on) => {
    off();
    await build();
    expect(h.writes).toEqual([]);
    expect(savedSet(h.dir, MKT.id)).toBeNull();
    on();
    await build();
    expect(asked()).toBe(10);
  });
  it("class files off: nothing is made", async () => {
    const { setClassFiles } = await import("../src/main/classFiles");
    setClassFiles(MKT.id, false);
    await build();
    expect(h.writes).toEqual([]);
    expect(savedSet(h.dir, MKT.id)).toBeNull();
  });
  it("no exam near: nothing is made", async () => {
    await seedMap(MKT.id, 30);
    await build();
    expect(h.writes).toEqual([]);
  });
  it("one exam a day, once a day, also after a restart; tomorrow again", async () => {
    await seedMap(ART.id, 20);
    await build();
    await build();
    await load();
    await build();
    expect(asked()).toBe(10);
    expect(savedSet(h.dir, ART.id)).toBeNull();
    // round 1, point 3: nobody opened it, so tomorrow it is the same set under the new day, and nothing is made
    const items = savedSet(h.dir, MKT.id)!.set.items;
    vi.setSystemTime(NOW + DAY);
    await build();
    expect(asked()).toBe(10);
    expect(savedSet(h.dir, MKT.id)).toMatchObject({ day: new Date().toLocaleDateString("en-CA"), set: { items } });
  });
  it("a failure is tried once more an hour later, and not again that day", async () => {
    h.fail = true;
    await build();
    await build();
    expect(h.writes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3600e3 + 1000);
    await build();
    expect(h.writes).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3 * 3600e3);
    await build();
    expect(h.writes).toHaveLength(2);
    h.fail = false;
    vi.setSystemTime(NOW + DAY);
    await build();
    expect(savedSet(h.dir, MKT.id)!.set.items).toHaveLength(10);
  });
  it("two calls at once make one set", async () => {
    let open!: () => void;
    h.gate = new Promise<void>((r) => (open = r));
    const both = [today.prebuild(), today.prebuild()];
    await settle();
    await settle();
    expect(h.writes).toHaveLength(1);
    open();
    await Promise.all(both);
    expect(h.writes).toHaveLength(1);
  });
  it("never throws", async () => {
    h.fake = () => {
      throw new Error("boom");
    };
    await answered(MKT.id, "Pricing", 1);
    await expect(build()).resolves.toBeUndefined();
  });
});
