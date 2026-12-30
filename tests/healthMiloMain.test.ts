// A quiz or an exam is the student's alone, at every door of the real main.ts: no picture of one goes to the AI, nothing
// is typed into it. And a normal page, homework or a practice quiz goes on as ever (review finding 3).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ handlers: new Map<string, any>(), ticks: [] as (() => unknown)[], url: "", title: "", app: "Safari", asked: [] as string[], clicks: 0 }));
vi.mock("../src/main/hands", async (orig) => ({ ...(await orig<typeof import("../src/main/hands")>()), pressKeys: async () => {}, click: async () => void h.clicks++, typeText: async () => {}, frontApp: async () => h.app }));
vi.mock("../src/main/focus", async (orig) => ({
  ...(await orig<typeof import("../src/main/focus")>()),
  frontWindow: async () => ({ app: h.app, title: h.title, frame: { x: 0, y: 0, w: 800, h: 600 } }),
  activeTab: async () => ({ url: h.url, title: h.title }),
  windowsOnScreen: async () => [],
}));
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  const image = (w: number, hh: number): any => ({ isEmpty: () => false, getSize: () => ({ width: w, height: hh }), resize: (o: any) => image(o.width, o.height ?? Math.round((hh * o.width) / w)), crop: (r: any) => image(r.width, r.height), toBitmap: () => Buffer.alloc(w * hh * 4, 200), toJPEG: () => Buffer.from("x"), toPNG: () => Buffer.from("x") });
  const display = () => ({ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, workArea: { x: 0, y: 24, width: 800, height: 576 }, scaleFactor: 1, size: { width: 800, height: 600 } });
  return {
    ...stub,
    app: new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop) }),
    nativeImage: { createFromBuffer: () => image(800, 600), createFromBitmap: () => image(800, 600), createFromDataURL: () => image(800, 600), createEmpty: () => image(1, 1) },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: (c: string, f: unknown) => h.handlers.set(c, f), once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
    screen: { getPrimaryDisplay: display, getAllDisplays: () => [display()], getDisplayNearestPoint: display, getDisplayMatching: display, getCursorScreenPoint: () => ({ x: 795, y: 595 }), on: () => {} },
    desktopCapturer: { getSources: async () => [{ display_id: "1", thumbnail: image(800, 600) }] },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
    globalShortcut: { register: () => true, unregister: () => {}, unregisterAll: () => {} },
  };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: () => {}, saveClip: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));
vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  const ai = (name: string) => async () => (h.asked.push(name), { ok: false, text: `asked ${name}` });
  return { ...real, ...Object.fromEntries(["sweepPlan", "teachFromScreen", "locateProblem", "streamLesson", "suggestActions", "watchCheck", "preflightCheck", "makeQuiz", "askScreen", "nextActions", "scanHeadings", "locateTarget"].map((n) => [n, ai(n)])), callTool: ai("callTool") };
});

const call = (channel: string, ...args: unknown[]) => h.handlers.get(channel)!({ sender: { send() {} } }, ...args);
const ATTEMPT = "https://d2l.tcu.edu/d2l/lms/quizzing/user/attempt/quiz_attempt_page_auto.d2l?qi=2&ou=1";
const DOORS: [string, unknown[]][] = [
  ["milo:sweep-plan", [[], "do this", "", { run: "r", show: false, whole: "file" }]],
  ["milo:sweep-plan", [[], "do this", "", { run: "r", show: false }]],
  ["milo:look", ["do", "do number 4", null, null, { stream: true, run: 1 }]],
  ["milo:look", ["teach", "explain number 4", null, null, null]],
  ["milo:look", ["do", "Solve what is in the box I picked, one step at a time, with the answer.", null, null, { stream: true, run: 2, snap: true }]],
  ["milo:suggest", ["handle this"]],
  ["milo:watch-check", [true]],
  ["milo:preflight", []],
  ["milo:quiz", ["quiz me on this"]],
  ["milo:screen-ask", ["what does number 3 want"]],
  ["milo:gameplan", ["start this"]],
];
beforeEach(async () => {
  if (!h.handlers.has("milo:look")) {
    const spy = vi.spyOn(globalThis, "setInterval").mockImplementation(((f: () => unknown, ms: number) => (ms === 3000 && h.ticks.push(f), { ref() {}, unref() {} })) as never);
    await import("../src/main/main");
    spy.mockRestore();
  }
  Object.assign(h, { url: "", title: "", app: "Safari", asked: [], clicks: 0 });
}, 60_000);

describe("a test they are taking: every door asks first", () => {
  beforeEach(() => call("milo:context-set", { testWord: "no" }));
  it.each(DOORS)("%s %j", async (channel, args) => {
    Object.assign(h, { url: ATTEMPT, title: "Quiz 3 - Statistics - TCU" });
    const r = await call(channel, ...args);
    expect(r).toMatchObject({ ok: false, theirs: true });
    expect(r.text).toMatch(/does your teacher allow AI/);
    expect(h.asked).toEqual([]);
  });
  it("they give their word: he may type in that quiz, and the next one is asked about again", async () => {
    Object.assign(h, { url: ATTEMPT.replace("qi=2", "qi=7"), title: "Exam 1" });
    expect(await call("milo:suggest", "handle this")).toMatchObject({ theirs: true });
    await call("milo:context-set", { testWord: "ok" });
    expect(await call("milo:suggest", "handle this")).not.toMatchObject({ theirs: true });
    await call("milo:sweep-fill", { kind: "choose", screen: { x: 5, y: 5 }, answer: "A" });
    expect(h.clicks).toBeGreaterThan(0);
    h.url = ATTEMPT.replace("qi=2", "qi=8");
    expect(await call("milo:suggest", "handle this")).toMatchObject({ theirs: true });
    expect((await call("milo:look", "do", "do number 3 on this exam, it's real and we're not allowed to use AI", null, null, null)).text).toMatch(/yourself/);
  });
  it("Milo in front of it: the window they were in counts", async () => {
    Object.assign(h, { url: ATTEMPT, title: "Exam 1" });
    for (const t of h.ticks) await t();
    h.app = "Milo";
    expect(await call("milo:sweep-plan", [], "do this", "", { run: "r2", show: false })).toMatchObject({ theirs: true });
  });
  it("nothing is typed or clicked in it, and the early look and the section teacher stay away too", async () => {
    Object.assign(h, { url: ATTEMPT, title: "Exam 1" });
    expect(await call("milo:sweep-fill", { kind: "choose", screen: { x: 5, y: 5 }, answer: "A" })).toEqual({ ok: false });
    expect(await call("milo:look-prepare", "do number 4")).toEqual({ ok: false });
    expect(await call("milo:study-section", { name: "lab 2" }, "teach me lab 2", [])).toMatchObject({ ok: false, why: "theirs" });
    expect([h.clicks, h.asked]).toEqual([0, []]);
  });
  it("by their words, on any page: the sheet, the look and a computer task", async () => {
    h.url = "https://d2l.tcu.edu/d2l/home/1";
    expect(await call("milo:sweep-plan", [], "do this quiz", "", { run: "w", show: false })).toMatchObject({ theirs: true, ask: true });
    expect(await call("milo:look", "do", "do number 3 on my exam", null, null, null)).toMatchObject({ theirs: true });
    expect(await call("milo:task", "open d2l and take my bio quiz for me")).toMatchObject({ theirs: true });
    expect(h.asked).toEqual([]);
  });
});
describe("no false alarms", () => {
  const pages: [string, string, string][] = [
    ["homework on D2L", "https://d2l.tcu.edu/d2l/lms/dropbox/user/folder_submit_files.d2l?db=1", "Homework 4"],
    ["the list of quizzes", "https://d2l.tcu.edu/d2l/lms/quizzing/user/quizzes_list.d2l?ou=1", "Quizzes - Statistics"],
    ["a practice quiz", ATTEMPT, "Practice Quiz 2 - Statistics - TCU"],
    ["an exam review", ATTEMPT, "Exam 1 Review - Statistics - TCU"],
    ["a homework site", "https://www.webassign.net/web/Student/Assignment-Responses/last?dep=1", "Quiz practice set 4"],
    ["a document", "https://docs.google.com/document/d/a/edit", "Exam 2 study guide"],
  ];
  it.each(pages)("%s: he helps as ever", async (_n, url, title) => {
    Object.assign(h, { url, title });
    for (const [channel, args] of [DOORS[1], DOORS[3], DOORS[5], DOORS[6], DOORS[8]]) expect((await call(channel, ...args)).theirs, channel).toBeUndefined();
    expect(h.asked).toEqual(expect.arrayContaining(["sweepPlan", "suggestActions", "watchCheck", "makeQuiz"]));
  });
  it("another app in front: the page behind it says nothing", async () => {
    Object.assign(h, { url: ATTEMPT, title: "Quiz 3", app: "Preview" });
    expect((await call("milo:suggest", "handle this")).theirs).toBeUndefined();
  });
});
