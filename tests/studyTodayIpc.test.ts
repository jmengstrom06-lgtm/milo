// Spec S5: the channels of Today's 10 through the real kitipc and stores: kit:study-today, -start (with the
// kit:study-today-more event), kit:study-score, kit:study-ready, and the registry. D2L, the set writer (makeClassSet),
// the calendar, the budget and the network are fakes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { ART, DAY, MKT, NOW, TOPICS, answered, bankItem, fakeSet, savedSet, seedAnswers, seedBank, seedClasses, seedMap } from "./fixtures/todayWorld";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  sent: [] as { ch: string; payload: any }[],
  writes: [] as { count: number }[],
  gates: [] as (null | Promise<void>)[],
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  const net = { isOnline: () => true, online: true };
  return { ...stub, net, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/usage", async (orig) => ({ ...(await orig<object>()), budget: () => "ok" }));
vi.mock("../src/main/pause", async (orig) => ({ ...(await orig<object>()), isPaused: () => false, pauseState: () => ({ on: false, since: null, until: null }) }));
vi.mock("../src/main/google", async (orig) => ({ ...(await orig<object>()), googleStatus: () => ({ ready: false, connected: false, email: null }), calendarBusy: async () => Promise.reject(new Error("no")) }));
// a D2L with one class, for the refresh
const COURSE = { id: 3015, name: "Marketing 030", short: "Marketing", code: "MARK30153-030", subject: "MARK" };
vi.mock("../src/main/d2l", async (orig) => ({
  ...(await orig<object>()),
  courses: async () => [COURSE],
  contentTopics: async () => [{ Title: "Course Syllabus", Url: "/content/enforced/3015/Course_Syllabus.txt", TypeIdentifier: "File", path: "Unit", LastModifiedDate: "2027-02-01T00:00:00.000Z" }],
  fileBase64: async () => Buffer.from("Midterm covers segmentation, pricing.").toString("base64"),
  calendarDue: async () => [{ title: "Midterm", courseId: 3015, course: "", end: new Date(2027, 1, 28, 14).toISOString(), kind: "exam" }],
  d2lGet: async (_p: string, url: string) => (/\/quizzes\/$/.test(url) ? { Objects: [] } : []),
  d2lOptional: async () => [],
  d2lStatus: async () => [],
  myUserId: async () => 1,
  myUserIdQuiet: async () => 1,
  assignmentsFor: async () => [],
}));
vi.mock("../src/main/studyItems", async (orig) => ({
  ...(await orig<object>()),
  makeClassSet: async (q: any) => {
    h.writes.push({ count: q.count });
    await h.gates[h.writes.length - 1];
    return fakeSet(q);
  },
}));

const PORTAL = "https://school.example.invalid/d2l/home";
const call = (ch: string, ...a: unknown[]) => {
  const fn = h.handlers.get(ch);
  if (!fn) throw new Error(`no handler for ${ch}`);
  return Promise.resolve(fn({ sender: { send: (c: string, payload: any) => h.sent.push({ ch: c, payload }) } }, ...a)) as Promise<any>;
};
const settle = async () => {
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(10);
};
const gate = () => {
  let open!: () => void;
  const p = new Promise<void>((r) => (open = r));
  return { p, open };
};
/** A call that must come back without waiting for any writer that is held. */
const now = async (p: Promise<any>) => {
  let out: any;
  void p.then((r) => (out = r));
  await settle();
  expect(out, "answered at once").toBeDefined();
  expect(out.ok, JSON.stringify(out)).toBe(true);
  return out;
};
const boot = async () => {
  vi.resetModules();
  h.handlers.clear();
  const { registerKit } = await import("../src/main/kitipc");
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
};
const more = () => h.sent.filter((s) => s.ch === "kit:study-today-more").flatMap((s) => s.payload.items as { id: string }[]);
const idsOf = (items: { id: string }[]) => items.map((i) => i.id);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-today-ipc-"));
  h.sent = [];
  h.writes = [];
  h.gates = [];
  seedClasses(h.dir);
  await boot();
});
afterEach(() => vi.useRealTimers());

describe("kit:study-today and kit:study-ready", () => {
  it("nothing to study for: no plan and no question", async () => {
    const r = await call("kit:study-today", PORTAL);
    expect(r).toMatchObject({ ok: true, plan: null });
    expect(r.ask).toBeUndefined();
  });
  it("the plan, the bars and the estimate of its class", async () => {
    await seedMap(MKT.id, 6);
    await seedAnswers();
    const r = await call("kit:study-today", PORTAL);
    expect(r.plan).toMatchObject({ classId: MKT.id, line: "Marketing midterm in 6 days", minutes: 12, fits: false });
    expect(r.ready.map((x: any) => x.name)).toEqual(TOPICS);
    expect(r.ready[3].score).toBeNull();
    expect(r.estimate).toMatchObject({ answers: 15 });
    expect(r.ask).toBeUndefined();
    const map = await call("kit:study-ready", MKT.id);
    expect(map).toEqual({ ok: true, ready: r.ready, estimate: r.estimate });
  });
  it("a class that is not the student's: refused", async () => {
    for (const id of ["nope", "../classes", null]) {
      expect(await call("kit:study-ready", id)).toMatchObject({ ok: false });
      expect(await call("kit:study-today-start", id, 12)).toMatchObject({ ok: false });
      expect(await call("kit:study-score", id, "Midterm", 80)).toMatchObject({ ok: false });
    }
    expect(h.writes).toEqual([]);
  });
});

describe("kit:study-today-start: the first question within 5 seconds", () => {
  beforeEach(async () => {
    await seedMap(MKT.id, 6);
    await seedAnswers();
  });
  const prebuilt = async () => {
    const t = await import("../src/main/studyToday");
    await t.prebuild();
    await settle();
    expect(savedSet(h.dir, MKT.id)!.set.items).toHaveLength(10);
    h.writes = [];
  };
  it("a saved set: at once and with no AI, cut to the size", async () => {
    await prebuilt();
    expect((await now(call("kit:study-today-start", MKT.id, 12))).data.items).toHaveLength(10);
    expect((await now(call("kit:study-today-start", MKT.id, 5))).data.items).toHaveLength(4);
    expect((await now(call("kit:study-today-start", MKT.id, 12))).data.items).toHaveLength(10); // the saved set is not cut down
    expect(h.writes).toEqual([]);
  });
  it("40 minutes: the saved ones at once, the rest follows as the student goes", async () => {
    await prebuilt();
    const set = (await now(call("kit:study-today-start", MKT.id, 40))).data;
    expect(set.items.length).toBeGreaterThanOrEqual(10);
    // round 1, point 3: the next ten are made when the student is near the end of what there is
    for (let len = set.items.length; len < 32; len = set.items.length + more().length) {
      await call("kit:study-today-start", MKT.id, undefined, { id: set.id, at: len - 3 });
      await settle();
      expect(set.items.length + more().length, "it grows").toBeGreaterThan(len);
    }
    expect(new Set([...idsOf(set.items), ...idsOf(more())]).size).toBe(32);
  });
  it("saved questions only: they come while the writer is still busy, and the set only grows", async () => {
    await seedBank(MKT.id, TOPICS.flatMap((t, i) => [bankItem(`k${i}a`, t), bankItem(`k${i}b`, t)]));
    const g = gate();
    h.gates = [g.p];
    const first = (await now(call("kit:study-today-start", MKT.id, 12))).data.items;
    expect(first.length).toBeGreaterThan(0);
    expect(idsOf(first).every((i) => i.startsWith("k"))).toBe(true);
    g.open();
    await settle();
    expect(new Set([...idsOf(first), ...idsOf(more())]).size).toBe(10);
  });
  it("a question answered in the last 20 hours is not asked again", async () => {
    await seedBank(MKT.id, [bankItem("old", "Pricing"), bankItem("justnow", "Pricing")]);
    await answered(MKT.id, "Pricing", 0, 1, 3600e3, "justnow");
    const g = gate();
    h.gates = [g.p];
    const first = (await now(call("kit:study-today-start", MKT.id, 12))).data.items;
    expect(idsOf(first)).toContain("old");
    expect(idsOf(first)).not.toContain("justnow");
    g.open();
    await settle();
  });
  it("nothing saved: 4 are made first, then the rest", async () => {
    const g = gate();
    h.gates = [null, g.p];
    const first = (await now(call("kit:study-today-start", MKT.id, 12))).data.items;
    expect(first).toHaveLength(4);
    expect(h.writes[0].count).toBe(4);
    g.open();
    await settle();
    expect(h.writes.map((w) => w.count)).toEqual([4, 6]);
    expect(new Set([...idsOf(first), ...idsOf(more())]).size).toBe(10);
  });
});

describe("the saved set goes away", () => {
  beforeEach(async () => {
    await seedMap(MKT.id, 6);
    await seedAnswers();
    const t = await import("../src/main/studyToday");
    await t.prebuild();
    await settle();
    expect(savedSet(h.dir, MKT.id)).not.toBeNull();
  });
  it("when the class's files are turned off", async () => {
    await call("kit:study-files-set", MKT.id, false);
    await settle();
    expect(savedSet(h.dir, MKT.id)).toBeNull();
  });
  it("when the class is removed", async () => {
    await call("kit:classes-save", [ART], ART.id);
    await settle();
    expect(savedSet(h.dir, MKT.id)).toBeNull();
  });
});

describe("a map refresh builds ahead", () => {
  const refresh = () => call("kit:study-map-refresh", MKT.id, PORTAL);
  it("a fresh map, not confirmed yet, builds nothing: not one AI call", async () => {
    const r = await refresh();
    expect(r.map.exam.name).toBe("Midterm");
    expect(r.map.confirmed).toBe(false);
    await settle();
    expect(h.writes).toEqual([]);
    expect(savedSet(h.dir, MKT.id)).toBeNull();
  });
  it("after kit:study-map-refresh of a confirmed map the set of today is made", async () => {
    await refresh();
    await settle();
    // the yes, put in the store itself: only the refresh below can ask for the set
    const { loadSaid, saveSaid, remakeMap } = await import("../src/main/examMapStore");
    saveSaid(MKT.id, { ...loadSaid(MKT.id), ok: true });
    expect(remakeMap(MKT.id)!.confirmed).toBe(true);
    expect(h.writes).toEqual([]);
    await refresh();
    await settle();
    expect(savedSet(h.dir, MKT.id)!.set.items).toHaveLength(10);
  });
  it("saying Yes on the map builds it at once", async () => {
    await refresh();
    await settle();
    expect(h.writes).toEqual([]);
    const r = await call("kit:study-map-say", MKT.id, { ok: true });
    expect(r.map.confirmed).toBe(true);
    await settle();
    expect(savedSet(h.dir, MKT.id)?.set.items).toHaveLength(10);
  });
});

describe("after the exam", () => {
  const scores = () => Object.values(JSON.parse(fs.readFileSync(path.join(h.dir, "exam-scores.json"), "utf8")) as Record<string, { said: any; score: unknown }>);
  let said: { low: number; high: number };
  beforeEach(async () => {
    await seedMap(MKT.id, 0);
    await seedAnswers();
    const r = await call("kit:study-today", PORTAL); // the exam's day
    said = r.estimate;
    expect(said).toBeTruthy();
    expect(r.ask).toBeUndefined();
    vi.setSystemTime(NOW + DAY);
    await answered(MKT.id, "Pricing", 30, 0, 1000); // what comes after the exam doesn't change what was said
    await answered(MKT.id, "Channel margins", 30, 0, 500);
  });
  const ask = async () => (await call("kit:study-today", PORTAL)).ask;
  it("asks how it went, and compares with what was said on the day", async () => {
    expect(await ask()).toEqual({ classId: MKT.id, exam: "Midterm" });
    const r = await call("kit:study-score", MKT.id, "Midterm", 78);
    expect(r).toEqual({ ok: true, line: `I said ${said.low} to ${said.high}. You got 78.` });
    expect(scores()).toEqual([expect.objectContaining({ score: 78, said: expect.objectContaining({ low: said.low, high: said.high }) })]);
    expect(await ask()).toBeUndefined();
    await boot();
    expect(await ask()).toBeUndefined();
  });
  it("still asks when the map has moved on to the next exam", async () => {
    await seedMap(MKT.id, 15, TOPICS, "Final");
    const r = await call("kit:study-today", PORTAL);
    expect(r.ask).toEqual({ classId: MKT.id, exam: "Midterm" });
    expect(r.plan.exam).toBe("Final");
  });
  it("skip is fine and is never asked again", async () => {
    await ask();
    expect(await call("kit:study-score", MKT.id, "Midterm", null)).toMatchObject({ ok: true });
    expect(scores()[0].score).toBe("skipped");
    expect(await ask()).toBeUndefined();
    vi.setSystemTime(NOW + 5 * DAY);
    await boot();
    expect(await ask()).toBeUndefined();
  });
  it("something that is not a score is not kept", async () => {
    await ask();
    for (const bad of ["abc", Number.NaN, {}, -5]) expect(await call("kit:study-score", MKT.id, "Midterm", bad), String(bad)).toMatchObject({ ok: false });
    expect(await ask()).toEqual({ classId: MKT.id, exam: "Midterm" });
  });
});

describe("the registry", () => {
  it("the study tool owns the four channels and has the step review_today after verify_items", async () => {
    const { toolById, toolForChannel } = await import("../src/main/toolRegistry");
    const study = toolById("study")!;
    for (const c of ["kit:study-today", "kit:study-today-start", "kit:study-score", "kit:study-ready"]) {
      expect(toolForChannel(c), c).toBe(study);
      expect(h.handlers.has(c), c).toBe(true);
    }
    const steps = study.steps.map((s) => s.name);
    expect(steps[steps.indexOf("verify_items") + 1]).toBe("review_today");
    expect(study.steps).toContainEqual({ name: "review_today", writes: "none", needs: "none" });
  });
});
