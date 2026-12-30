// Spec S6, "Fixes after review round 1", points 1 to 9, and the Home base road of "Overseer's decision after the first
// build". One whole Milo in Node: the real main handlers and stores, the real preload, the real KitHost with its cards
// and decks (on tests/fixtures/miniReact.ts). Only the AI (brain.callTool), the sounds and Electron are fakes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  listeners: new Map<string, Set<(...a: any[]) => void>>(),
  api: null as any,
  invoked: [] as { ch: string; args: any[] }[],
  calls: [] as { params: any; name: string }[],
  made: 0,
  hold: null as null | ((body: string) => Promise<void> | null),
  correct: true,
}));
vi.mock("react", async () => await import("./fixtures/miniReact"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  const event = {
    sender: {
      send: (ch: string, payload: unknown) => h.listeners.get(ch)?.forEach((f) => f({}, payload)),
    },
  };
  return {
    ...stub,
    net: { isOnline: () => true, online: true },
    app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }),
    ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} },
    contextBridge: { exposeInMainWorld: (_name: string, api: unknown) => (h.api = api) },
    webUtils: { getPathForFile: () => "" },
    ipcRenderer: {
      invoke: async (ch: string, ...args: any[]) => {
        h.invoked.push({ ch, args });
        const fn = h.handlers.get(ch);
        return fn ? structuredClone(await fn(event, ...structuredClone(args))) : { ok: false, text: "no" };
      },
      send: () => {},
      sendSync: () => undefined,
      on: (ch: string, f: (...a: any[]) => void) => void (h.listeners.get(ch) ?? h.listeners.set(ch, new Set()).get(ch)!).add(f),
      removeListener: (ch: string, f: (...a: any[]) => void) => void h.listeners.get(ch)?.delete(f),
    },
  };
});
vi.mock("../src/renderer/sfx", () => ({ sfx: new Proxy({}, { get: () => () => {} }) }));
vi.mock("../src/main/usage", async (orig) => ({ ...(await orig<object>()), budget: () => "ok" }));
vi.mock("../src/main/pause", async (orig) => ({ ...(await orig<object>()), isPaused: () => false }));
/** The writer quotes the first page it is given; the reader and the judge agree; a typed answer is right or wrong as set. */
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<object>()),
  callTool: async (params: any, name: string) => {
    h.calls.push({ params, name });
    if (name === "compute") return { ok: true, data: { checkable: false, code: "", parts: [] } };
    if (name === "check") return { ok: true, data: { correct: h.correct, feedback: h.correct ? "Yes." : "Not quite." } };
    const tool = params.tools.find((t: any) => t.name === name) ?? params.tools[0];
    const props = tool.input_schema.properties;
    const body = String(params.messages[0].content);
    if (props.items?.items?.properties?.prompt) {
      await h.hold?.(body);
      const page = body.match(/<page tag="(S\d+)"[^>]*>\n([\s\S]*?)\n<\/page>/);
      const said = page ? page[2].split("\n").pop()! : "";
      const src = { source: page ? page[1] : "none", quote: said };
      const about = said.split(" ").slice(0, 3).join(" ") || "the basics";
      const n = String(++h.made).replace(/\d/g, (d) => "abcdefghij"[Number(d)]);
      const items = ["one", "two", "three"].map((k, j) => ({ kind: "card", skill: "Basics", prompt: `What about ${about}, case ${n} ${k}?`, answer: "the oldest ones", hint: "", steps: [{ say: "Think it over.", write: "Think it over." }], ...(j ? {} : { worked: true }), ...src }));
      const point = (s: string) => ({ say: s, write: s, ...src });
      return { ok: true, data: { title: "Set", subject: "Accounting", say: "", lesson: { points: ["first", "second", "third"].map((k) => point(`LessonPoint ${k}: ${said}`)) }, items } };
    }
    const [list, schema] = Object.entries<any>(props).find(([, v]) => v.type === "array")!;
    if (schema.items.properties.verdict) return { ok: true, data: { [list]: Array.from({ length: 41 }, (_, n) => ({ n, verdict: "same" })) } };
    const asked = [...body.matchAll(/<question n="(\d+)"[^>]*>\n([\s\S]*?)<\/question>/g)];
    return { ok: true, data: { [list]: asked.map(([, n, q]) => ({ n: Number(n), answer: q.includes("LessonPoint") ? "supported" : "the oldest ones", quoted: true })) } };
  },
}));

// ---------------------------------------------------------------- the world
vi.setConfig({ testTimeout: 30_000 });
const ACCT = "acct1";
const CLASSES = [{ id: ACCT, name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business", color: "#60a5fa" }];
const TOPIC = "Inventory cost flow";
const PAGES = [
  "Inventory cost flow\nZebracorn inventory costs leave oldest first under FIFO.",
  "Bank reconciliations\nNarwhal reconciliations subtract outstanding checks from the statement.",
];
const GUIDE = "## Inventory cost flow\n- FIFO takes the oldest inventory costs\n\n## Bank reconciliations\n- Subtract outstanding checks from the statement";
const DAY = 86400e3;
const KEY = "/content/1/Ch6.pdf";
const file = (name: string) => path.join(h.dir, name);
const readJson = (name: string) => JSON.parse(fs.readFileSync(file(name), "utf8"));

const boot = async () => {
  vi.resetModules();
  h.handlers.clear();
  h.listeners.clear();
  const { registerKit } = await import("../src/main/kitipc");
  const { registerLibrary } = await import("../src/main/library");
  registerLibrary();
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
  await import("../src/main/preload");
};
const invoke = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a)) as Promise<any>;
const settle = async (n = 8) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 3));
};
const screens: { text: () => string; buttons: () => string[] }[] = [];
const until = async (what: () => boolean, label: string, ms = 3000) => {
  for (const end = Date.now() + ms; !what(); ) {
    if (Date.now() > end) throw new Error(`never: ${label} | screen: ${screens.at(-1)?.text().slice(0, 500)} | buttons: ${screens.at(-1)?.buttons().join(",")} | invoked: ${h.invoked.map((x) => x.ch.replace("kit:", "")).slice(-8).join(",")}`);
    await new Promise((r) => setTimeout(r, 15));
  }
  await settle();
};
const stored = async (id: string) => (await import("../src/main/library")).listItems({ app: "study" }).find((x) => x.id === id) as any;
const lessons = async () => (await import("../src/main/library")).listItems({ app: "study" });
/** Change the stored item on disk, as if it had been saved that way, and open Milo again. */
const onDisk = async (id: string, change: (data: any) => void) => {
  await settle();
  const rows = readJson("library.json");
  change(rows.find((x: any) => x.id === id).data);
  fs.writeFileSync(file("library.json"), JSON.stringify(rows));
  await boot();
};
const start = async (from: object = { kind: "topic", id: "inventory cost flow", title: TOPIC }) => {
  const r = await invoke("kit:study-lesson", { classId: ACCT, from });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  await settle();
  return r.item.id as string;
};
const GUIDE_FROM = { kind: "guide", id: "g1", title: "Accounting: Exam 2 study guide" };

const saveMap = async (o: { topics?: string[]; exam?: object | null; confirmed?: boolean } = {}) => {
  const { saveMap: save } = await import("../src/main/examMapStore");
  const { loadIndex } = await import("../src/main/classFiles");
  const piece = loadIndex(ACCT)?.files[0].pieces[0].id ?? "";
  const names = o.topics ?? [TOPIC];
  const exam = o.exam === undefined ? { name: "Exam 2", date: new Date(Date.now() + 10 * DAY).toISOString(), dateFrom: "calendar", weight: 20, units: [], unitWord: "Chapter", cumulative: false } : o.exam;
  save({
    v: 1, classId: ACCT, at: Date.now(), ask: "", files: [KEY], news: [], newsAt: 0, exam,
    confirmed: o.confirmed ?? true, dayOk: o.confirmed ?? true,
    topics: exam ? names.map((name) => ({ key: name.toLowerCase(), name, detail: "", units: [], said: { from: "syllabus", quote: name }, covered: true, files: [{ key: KEY, title: "Ch 6 Slides", url: KEY, pieces: [piece] }] })) : [],
  } as any);
};

beforeEach(async () => {
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-round1-"));
  h.invoked = [];
  h.calls = [];
  h.made = 0;
  h.hold = null;
  h.correct = true;
  fs.writeFileSync(file("classes.json"), JSON.stringify({ classes: CLASSES, active: ACCT }));
  fs.writeFileSync(file("notes.json"), JSON.stringify([{ id: "g1", title: GUIDE_FROM.title, course: CLASSES[0].name, body: GUIDE, created: 1, updated: 1, kind: "guide" }]));
  const mem = new Map<string, string>([["milo.plan", JSON.stringify({ title: "Week", say: "", days: [] })]]);
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
  vi.stubGlobal("document", { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, activeElement: null, body: { contains: () => false } });
  vi.stubGlobal("window", {
    get milo() {
      return h.api;
    },
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (t: any) => clearTimeout(t),
    setInterval: (f: () => void, ms: number) => setInterval(f, ms),
    clearInterval: (t: any) => clearInterval(t),
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    innerWidth: 1280,
    innerHeight: 800,
  });
  await boot();
  const cf = await import("../src/main/classFiles");
  const { cutPieces } = await import("../src/main/materialIndex");
  cf.setClassFiles(ACCT, true);
  cf.saveIndex({ v: 1, classId: ACCT, at: 1, more: 0, files: [{ key: KEY, title: "Ch 6 Slides", path: "", url: KEY, stamp: "s", at: 1, status: "ok", why: "", pieces: cutPieces(KEY, { kind: "pdf", pages: PAGES }), units: [], source: "d2l" }] });
  await saveMap();
});
const open: { unmount: () => void }[] = [];
afterEach(async () => {
  open.splice(0).forEach((x) => x.unmount());
  await settle(3);
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------- the window
/** The AI behind the other apps' roads, and the study road: nothing is made, what was asked is in h.invoked. */
const fakeRoads = () => {
  for (const ch of ["kit:study", "kit:sketch", "kit:table", "kit:plan", "kit:notes-ask", "kit:note-make", "kit:guide", "kit:study-today", "kit:study-today-start"]) h.handlers.set(ch, async () => ({ ok: false, text: "not in this test" }));
};
const AI_ROADS = ["kit:study", "kit:study-lesson", "kit:sketch", "kit:table", "kit:plan", "kit:notes-ask", "kit:note-make", "kit:guide", "kit:study-today-start"];
const roadsSince = (n: number) => h.invoked.slice(n).map((x) => x.ch).filter((c) => AI_ROADS.includes(c));

async function kit() {
  const { mount } = await import("./fixtures/miniReact");
  const { createElement } = await import("react");
  const { default: KitHost } = await import("../src/renderer/kit/KitHost");
  const said: string[] = [];
  const asked: string[] = [];
  const opened: (string | null)[] = [];
  const ref: { current: any } = { current: null };
  const screen = mount(createElement(KitHost as any, { ref, style: {}, size: "normal", onSize: () => {}, hover: () => {}, say: async (t: string) => void said.push(t), setBubble: () => {}, runTask: async () => false, onOpenChange: (a: string | null) => opened.push(a), briefItems: () => [], ask: (q: string) => asked.push(q) }));
  open.push(screen);
  screens.push(screen);
  await settle();
  const k = () => ref.current;
  return { screen, k, said, asked, opened, text: () => screen.text() };
}
const mark = (w: Awaited<ReturnType<typeof kit>>) => ({ invoked: h.invoked.length, calls: h.calls.length, said: w.said.length, asked: w.asked.length, opened: w.opened.length, text: w.text() });
const quietSince = (w: Awaited<ReturnType<typeof kit>>, m: ReturnType<typeof mark>, label: string) => {
  expect(roadsSince(m.invoked), label).toEqual([]);
  expect([h.calls.length - m.calls, w.said.slice(m.said), w.asked.slice(m.asked)], label).toEqual([0, [], []]);
};
const APPS = ["sketch", "sheet", "study", "planner", "notes", "pocket"] as const;

// ================================================================ 1. a line never starts a lesson
/** About the stored lesson "Inventory cost flow". */
const MINE = [
  "go on with my lesson",
  "Go on with my lesson.",
  "go on with the lesson",
  "keep going with my lesson",
  "continue my lesson",
  "continue with my lesson",
  "pick up my lesson",
  "go on with my lesson please",
  "keep going with inventory cost flow",
  "keep going with Inventory Cost Flow",
  "continue with inventory cost flow",
  "go on with my inventory cost flow lesson",
];
/** Never a lesson of this student's: the road each takes on main. */
const OTHERS = [
  "keep going", "continue", "go on", "carry on", "resume",
  "continue with step 2", "continue with step two", "keep going with step 3", "continue with the next step", "go on with the next one",
  "keep going with this", "continue with that", "keep going with the problems", "continue my homework", "go on with my homework",
  "keep going with the essay", "continue with the quiz", "keep going with the flashcards", "continue with chapter 4", "keep going with photosynthesis",
  "keep going with inventory", "keep going with cost flow", "go on with receivables", "continue writing", "keep going with the research",
  "continue with the email", "go back to work", "get back to my paper", "go on with my french lesson", "continue with question 3",
  "keep going with the plan", "carry on with the reading", "continue from there", "keep going with part b", "continue with the spreadsheet",
  "go on with the drawing", "keep going please", "keep going with bank reconciliations",
];

describe("1. a line never starts a lesson", () => {
  it("the table holds at least 40 lines", () => expect(new Set([...MINE, ...OTHERS]).size).toBeGreaterThanOrEqual(40));

  for (const stored of [true, false])
    it(`${stored ? "with" : "without"} a stored lesson, in every open app: the other lines are not the kit's, nothing happens`, { timeout: 60_000 }, async () => {
      if (stored) await start();
      for (const app of APPS) {
        const w = await kit();
        w.k().open(app);
        await settle();
        const m = mark(w);
        for (const line of stored ? OTHERS : [...OTHERS, ...MINE]) expect(w.k().voice(line), `${app}: ${line}`).toBe(false);
        await settle();
        quietSince(w, m, app);
        expect(w.text(), app).toBe(m.text);
        w.screen.unmount();
      }
    });

  for (const door of ["voice", "direct", "open"] as const)
    it(`a line about the stored lesson (${door}): the Study page with its resume card, and nothing starts`, { timeout: 90_000 }, async () => {
      const id = await start();
      const before = (await stored(id)).data;
      fakeRoads();
      for (const [n, line] of MINE.entries()) {
        const app = APPS[n % APPS.length];
        const w = await kit();
        if (door !== "open") w.k().open(app);
        await settle();
        const m = mark(w);
        const took = door === "open" ? w.k().open("study", line) : w.k()[door](line);
        if (door !== "open") expect(took, `${app}: ${line}`).toBe(true);
        await until(() => w.text().includes("Last time we stopped at"), `the resume card after "${line}" in ${app}`);
        expect(w.k().current(), line).toBe("study");
        expect(w.screen.buttons(), line).toEqual(expect.arrayContaining(["Go on", "Start over"]));
        quietSince(w, m, line);
        w.screen.unmount();
      }
      expect((await stored(id)).data).toEqual(before);
      expect(await lessons()).toHaveLength(1);
    });

  it("the card's lesson is the one the line named, also when a newer one is there", async () => {
    await start();
    await settle(20);
    await start(GUIDE_FROM);
    const w = await kit();
    w.k().open("study", "keep going with inventory cost flow");
    await until(() => w.text().includes(`Last time we stopped at`), "the card");
    w.screen.press("Go on");
    await until(() => w.text().includes("LessonPoint"), "the lesson");
    expect((await lessons()).length).toBe(2);
    expect(w.text()).toContain("Zebracorn");
    expect(w.text()).not.toContain("Narwhal");
  });

  it("the router's road (direct) for a line that is no lesson of his is the app's own, as on main", { timeout: 60_000 }, async () => {
    await start();
    fakeRoads();
    // what main's KitHost does with a line sent to the open app, nothing on screen in it
    const ROAD: Record<string, string[]> = { study: ["kit:study"], sheet: ["kit:table"], sketch: ["kit:sketch"], planner: ["kit:plan"], notes: ["kit:note-make"], pocket: [] };
    for (const app of APPS)
      for (const line of ["keep going with photosynthesis", "continue with step 2", "go on with my french lesson"]) {
        const w = await kit();
        w.k().open(app);
        await settle();
        const n = h.invoked.length;
        expect(w.k().direct(line), `${app}: ${line}`).toBe(app !== "pocket");
        await settle();
        expect(roadsSince(n), `${app}: ${line}`).toEqual(ROAD[app]);
        if (app === "study") expect(h.invoked.slice(n).find((x) => x.ch === "kit:study")!.args[0]).toBe(line);
        w.screen.unmount();
      }
  });

  it("only with Study open ON that lesson do 'keep going' and 'go on' continue it, without starting anything", async () => {
    const id = await start();
    const w = await kit();
    w.k().lesson({ id });
    await until(() => w.text().includes("Show me an example"), "the points told");
    const n = h.invoked.length;
    for (const line of ["keep going", "go on", "go on with my lesson", "keep going with inventory cost flow"]) expect(w.k().voice(line), line).toBe(true);
    await settle();
    expect(w.text()).not.toContain("Last time we stopped at");
    expect(h.invoked.slice(n).filter((x) => x.ch === "kit:study-lesson" && x.args[0]?.from)).toEqual([]);
    expect(await lessons()).toHaveLength(1);
  });

  it("'my lesson please' is not a topic (9)", async () => {
    const { lessonAsk } = await import("../src/renderer/kit/lessonText");
    for (const line of ["go on with my lesson please", "keep going with my lesson please", "continue my lesson please"]) expect(lessonAsk(line), line).toEqual({ topic: "" });
  });
});

// ================================================================ 2. promises
const DAY_WORD = /\b(today|tomorrow|(mon|tues|wednes|thurs|fri|satur|sun)day|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2})\b/i;
/** A lesson from the topic, one miss in it, every section done: then its last page. */
async function endOfLesson(from?: object) {
  const id = await start(from);
  const { recordAnswer } = await import("../src/main/studyStore");
  const data = (await stored(id)).data;
  for (const s of data.course.sections) recordAnswer({ classId: ACCT, topic: s.set?.items[1]?.skill ?? TOPIC, right: false });
  await onDisk(id, (d) => {
    const ok = { correct: true, answer: "a", feedback: "Yes." };
    const no = { correct: false, answer: "b", feedback: "Not quite." };
    const p = { i: 2, lesson: -1, results: [null, ok, no], left: null, finished: true, at: Date.now() };
    for (const s of d.course.sections) Object.assign(s, { status: "done", progress: p, set: s.set ?? d.set });
    d.course.i = d.course.sections.length - 1;
    d.set = d.course.sections[d.course.i].set;
    d.progress = p;
  });
  return id;
}
const lastPage = async (id: string) => {
  const w = await kit();
  w.k().lesson({ id });
  await until(() => w.said.length > 0, "the end is said");
  await settle(15);
  return { said: w.said.join(" "), seen: w.text() };
};

describe("2. no day is promised, whatever Today's 10 will bring back (round 2, point 1)", () => {
  const none: [string, () => Promise<void>][] = [
    ["a confirmed exam map that holds the topic, its day ahead", async () => {}],
    ["the map does not hold the topic", () => saveMap({ topics: ["Merchandising"] })],
    ["no exam", () => saveMap({ exam: null })],
    ["a map the student has not confirmed", () => saveMap({ confirmed: false })],
    ["the exam has passed", () => saveMap({ exam: { name: "Exam 2", date: new Date(Date.now() - 3 * DAY).toISOString(), dateFrom: "calendar", weight: 20, units: [], unitWord: "Chapter", cumulative: false } })],
    ["an exam with no day", () => saveMap({ exam: { name: "Exam 2", date: null, dateFrom: null, weight: null, units: [], unitWord: "Chapter", cumulative: false } })],
    ["no map at all", async () => fs.rmSync(file("exam-map"), { recursive: true, force: true })],
  ];
  it.each(none)("%s: no day, 'again soon'", async (_name, change) => {
    const id = await endOfLesson();
    await change();
    const r = await lastPage(id);
    expect(r.said).not.toMatch(DAY_WORD);
    expect(r.seen).not.toMatch(DAY_WORD);
    expect(`${r.said} ${r.seen}`).toMatch(/again soon/i);
  });

  const skills = async () => {
    const d = (await stored(await start(GUIDE_FROM))).data;
    return [...new Set(d.set.items.map((x: any) => x.skill))];
  };
  it("a guide lesson's answers count under the map's topic when exactly one fits the heading", async () => {
    await saveMap({ topics: ["Inventory cost flow methods", "Merchandising"] });
    expect(await skills()).toEqual(["Inventory cost flow methods"]);
  });
  it.each([
    ["none fits", ["Merchandising"]],
    ["two fit", ["Inventory", "Cost flow"]],
  ])("and under the heading when %s", async (_name, topics) => {
    await saveMap({ topics });
    expect(await skills()).toEqual([TOPIC]);
  });
});

// ================================================================ 3. reopened while the questions were being made
describe("3. reopened while the questions were still being made", () => {
  it("'One moment.' and then that section's questions, never 'on we go'", async () => {
    const id = await start();
    await onDisk(id, (d) => {
      const p = { i: 0, lesson: -1, results: [null], left: null, finished: true, at: Date.now() };
      const set = { ...d.set, items: [d.set.items[0]] };
      d.set = set;
      d.progress = p;
      Object.assign(d.course.sections[0], { set, progress: p });
    });
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    h.hold = () => gate;
    const w = await kit();
    w.k().lesson({ id });
    await until(() => w.text().includes("One moment."), "One moment.");
    go();
    await until(() => /What about [^?]*\?/.test(w.text()) && !w.text().includes("One moment."), "the questions");
    const d = (await stored(id)).data;
    expect(d.course.i).toBe(0);
    expect(d.set.items.length).toBeGreaterThanOrEqual(3);
    expect(d.course.sections[0].status).toBe("now");
    expect(w.said.join(" ")).not.toMatch(/on we go/i);
  });
});

// ================================================================ 4. start over asks once
describe("4. 'Start over' on the cards asks once", () => {
  const overs = () => h.invoked.filter((x) => x.ch === "kit:study-lesson" && x.args[0]?.over);
  it("the card on the Study page", async () => {
    await start();
    const w = await kit();
    w.k().open("study");
    await until(() => w.text().includes("Last time we stopped at"), "the card");
    w.screen.press("Start over");
    await settle();
    expect(w.text()).toContain("Start this lesson over?");
    expect(w.screen.buttons()).toEqual(expect.arrayContaining(["Start over", "Keep my place"]));
    expect(overs()).toEqual([]);
    w.screen.press("Keep my place");
    await settle();
    expect(w.text()).toContain("Last time we stopped at");
    expect(overs()).toEqual([]);
    w.screen.press("Start over");
    await settle();
    w.screen.press("Start over");
    await until(() => overs().length === 1, "started over");
  });
  it("the card on Home base", async () => {
    const { mount } = await import("./fixtures/miniReact");
    const { createElement } = await import("react");
    const { default: TodayCard } = await import("../src/renderer/home/TodayCard");
    const got: [string, boolean][] = [];
    const lesson = { id: "l1", classId: ACCT, title: TOPIC, section: TOPIC, i: 0, of: 2, line: `Last time we stopped at ${TOPIC}, part 1 of 2.` };
    const screen = mount(createElement(TodayCard as any, { today: { reply: null, lesson, score: async () => "" }, classes: CLASSES, onStart: () => {}, onLesson: (id: string, over: boolean) => got.push([id, over]) }));
    open.push(screen);
    screen.press("Start over");
    await settle();
    expect(screen.text()).toContain("Start this lesson over?");
    expect(got).toEqual([]);
    screen.press("Keep my place");
    await settle();
    screen.press("Start over");
    await settle();
    screen.press("Start over");
    expect(got).toEqual([["l1", true]]);
  });
});

// ================================================================ 5 to 8. the stored lesson
const prog = (o: object = {}) => ({ i: 0, lesson: -1, results: [] as unknown[], left: null, finished: false, at: Date.now(), ...o });
const ok = { correct: true, answer: "a", feedback: "Yes." };
/** What the window saves: the set and the place, and the course with them. */
const windowSave = async (item: any, progress: object) => {
  const { withProgress } = await import("../src/main/studyLesson");
  return invoke("lib:save", { id: item.id, app: "study", title: item.title, data: withProgress(item.data, progress as any) });
};

describe("5. a save with an old set id never undoes a start over", () => {
  it("the window that was still open saves its old place: the lesson stays started over", async () => {
    const id = await start(GUIDE_FROM);
    await windowSave(await stored(id), prog({ i: 2, results: [null, ok, ok], finished: true }));
    expect((await invoke("kit:study-lesson", { id })).step).toBe("next");
    await settle();
    const old = await stored(id);
    expect((await invoke("kit:study-lesson", { id, over: true })).ok).toBe(true);
    await settle();
    const fresh = await stored(id);
    expect([fresh.data.course.i, fresh.data.progress]).toEqual([0, null]);
    await windowSave(old, prog({ i: 2, results: [null, ok] }));
    await boot();
    const d = (await stored(id)).data;
    expect([d.course.i, d.progress, d.set.id]).toEqual([0, null, fresh.data.set.id]);
    expect(d.course.sections.map((s: any) => s.status)).toEqual(["now", "todo"]);
  });
});

describe("6. a broken lesson opens as what can be read, never a crash", () => {
  const broken: [string, (d: any) => void][] = [
    ["items is not a list (the section beside)", (d) => (d.course.sections[1].set = { ...d.set, items: "no" })],
    ["items is not a list (the section he is on)", (d) => (d.course.sections[0].set.items = { a: 1 })],
    ["the set is gone", (d) => delete d.set],
    ["i past the end", (d) => (d.course.i = 9)],
    ["i below zero", (d) => (d.course.i = -1)],
    ["i is a word", (d) => (d.course.i = "2")],
    ["a section is null", (d) => (d.course.sections[1] = null)],
    ["sections is not a list", (d) => (d.course.sections = 7)],
    ["no sections", (d) => (d.course.sections = [])],
    ["from is gone", (d) => delete d.course.from],
    ["progress is junk", (d) => ((d.progress = "x"), (d.course.sections[0].progress = { results: 5 }))],
    ["a point is null", (d) => ((d.set.lesson.points = [null]), (d.course.sections[0].set = d.set))],
  ];
  it.each(broken)("%s", async (_name, change) => {
    const id = await start(GUIDE_FROM);
    await onDisk(id, change);
    fakeRoads();
    h.handlers.set("kit:study-lesson-over", async () => null);
    for (const who of [ACCT, null]) expect((await invoke("kit:study-lesson-resume", who)).ok).toBe(true);
    const w = await kit();
    w.k().open("study");
    await settle();
    w.k().lesson({ id });
    await settle(20);
    w.k().voice("keep going");
    w.k().open("study", "go on with my lesson");
    await settle(20);
    expect(w.k().current()).toBe("study");
    for (const q of [{ id }, { id, over: true }]) expect(typeof (await invoke("kit:study-lesson", q)).ok).toBe("boolean");
  });
});

describe("7. class files switched off: a section made before is made again as general", () => {
  it("made ahead from the pages, not yet opened: not shown, none of its words sent", async () => {
    const id = await start(GUIDE_FROM);
    await until(() => readJson("library.json")[0].data.course.sections[1].set, "the next section made ahead");
    const early = (await stored(id)).data.course.sections[1].set;
    expect(early.items.some((x: any) => x.src)).toBe(true);
    await windowSave(await stored(id), prog({ i: 2, results: [null, ok, ok], finished: true }));
    (await import("../src/main/classFiles")).setClassFiles(ACCT, false);
    const n = h.calls.length;
    const r = await invoke("kit:study-lesson", { id });
    expect([r.ok, r.step]).toEqual([true, "next"]);
    await settle(15);
    const d = (await stored(id)).data;
    expect(d.course.i).toBe(1);
    expect(d.set.items.every((x: any) => !x.src)).toBe(true);
    expect((d.set.lesson?.points ?? []).every((p: any) => !p.src)).toBe(true);
    const before = new Set(early.items.map((x: any) => x.prompt));
    expect(d.set.items.filter((x: any) => before.has(x.prompt))).toEqual([]);
    expect(h.calls.length).toBeGreaterThan(n);
    expect(JSON.stringify(h.calls.slice(n).map((c) => c.params))).not.toMatch(/Zebracorn|Narwhal/);
  });
});

describe("8. an older Milo's save without the course", () => {
  /** What a Milo that knows no lessons saves: the set it has open and its place. */
  const oldData = (d: any, progress: object) => ({ set: d.set, mode: d.mode, progress });
  const check = async (id: string, was: any, progress: object) => {
    await boot();
    const d = (await stored(id)).data;
    expect(d.course?.sections.map((s: any) => [s.title, s.status])).toEqual(was.course.sections.map((s: any) => [s.title, s.status]));
    expect([d.course.i, d.course.from]).toEqual([was.course.i, was.course.from]);
    expect(d.progress).toEqual(progress);
    expect(d.set.items.map((x: any) => x.prompt)).toEqual(was.set.items.map((x: any) => x.prompt));
  };
  it("saved on this Mac: the course is put back, the place is the older Milo's", async () => {
    const id = await start();
    const was = (await stored(id)).data;
    const p = prog({ i: 2, results: [null, ok] });
    await invoke("lib:save", { id, app: "study", title: "Lesson", data: oldData(was, p) });
    await check(id, was, p);
  });
  it("came from another Mac by sync, after a restart of this one", async () => {
    const id = await start();
    await settle(15);
    const item = await stored(id);
    const p = prog({ i: 2, results: [null, ok] });
    await boot();
    const { applyLibraryRows } = await import("../src/main/library");
    applyLibraryRows([{ id, updated: item.updated + 1000, data: { ...item, updated: item.updated + 1000, data: oldData(item.data, p) } }]);
    await check(id, item.data, p);
  });
  it("this Mac's copy beside the library is small: no pages' words in it", async () => {
    await start();
    await settle(15);
    const copy = fs.readFileSync(file("lesson-places.json"), "utf8");
    expect(copy.length).toBeLessThan(20_000);
    expect(copy).not.toContain("Zebracorn");
  });
});

// ================================================================ 9. "Show me" is no miss
describe("9. 'Show me' before answering is no miss for the re-teach", () => {
  /** On the first question of the first section, through the real deck. */
  const atQuestion = async () => {
    const id = await start(GUIDE_FROM);
    const w = await kit();
    w.k().lesson({ id });
    await until(() => w.text().includes("Show me an example"), "the points told");
    w.screen.press("Show me an example");
    await until(() => w.screen.buttons().includes("Let me try one"), "the worked example");
    w.screen.press("Let me try one");
    await until(() => w.screen.buttons().includes("Hint"), "the first question");
    return { id, w };
  };
  const wrong = async (w: Awaited<ReturnType<typeof kit>>) => {
    h.correct = false;
    expect(w.k().voice("i got 5")).toBe(true);
    await until(() => w.text().includes("Not quite."), "checked");
  };
  const onward = async (w: Awaited<ReturnType<typeof kit>>, id: string) => {
    w.k().voice("next"); // past the last question
    await until(() => {
      const c = readJson("library.json").find((x: any) => x.id === id).data.course;
      return c.i === 1 || c.sections[0].retaught === 1;
    }, "the section ended");
    return (await stored(id)).data.course;
  };
  it("shown one, missed one: on to the next section", { timeout: 20_000 }, async () => {
    const { id, w } = await atQuestion();
    expect(w.k().voice("show me how")).toBe(true);
    await until(() => w.screen.buttons().includes("Go on"), "shown");
    w.screen.press("Go on");
    await until(() => w.screen.buttons().includes("Hint"), "the second question");
    await wrong(w);
    const c = await onward(w, id);
    expect([c.i, c.sections[0].retaught]).toEqual([1, 0]);
  });
  it("two real misses still tell it another way", { timeout: 20_000 }, async () => {
    const { id, w } = await atQuestion();
    await wrong(w);
    w.screen.press("Go on");
    await until(() => w.screen.buttons().includes("Hint"), "the second question");
    await wrong(w);
    w.k().voice("next");
    await until(() => readJson("library.json").find((x: any) => x.id === id).data.course.sections[0].retaught === 1, "told again");
    expect((await stored(id)).data.course.i).toBe(0);
  });
});

// ================================================================ the Home base road
describe("Home base reaches a lesson as every door does", () => {
  const APP = readFileSync(path.resolve(__dirname, "../src/renderer/App.tsx"), "utf8");
  /** App's own home.onAction callback, run with the real runTool. */
  const act = async (action: object) => {
    const at = APP.indexOf("window.milo.home.onAction(");
    expect(at).toBeGreaterThan(0);
    const from = APP.indexOf("(a) => {", at);
    let depth = 0;
    let end = APP.indexOf("{", from);
    for (; end < APP.length; end++) {
      if (APP[end] === "{") depth++;
      else if (APP[end] === "}" && --depth === 0) break;
    }
    const code = transformSync(`const f = ${APP.slice(from, end + 1)};`, { loader: "ts" }).code;
    const { runTool } = await import("../src/renderer/runTool");
    const log: unknown[][] = [];
    const rec = (what: string) => (...a: unknown[]) => void log.push([what, ...a]);
    const env = {
      runTool,
      homeQuietUntil: { current: 0 },
      typedAsk: { current: false },
      micStopped: { current: false },
      unasked: { current: true }, // (silent until the student asks for something)
      toolHost: { current: { study: rec("study") } },
      kitRef: { current: { lesson: rec("lesson"), today: rec("today"), open: rec("open") } },
      bb: rec("mark"),
      startHomeworkRef: { current: rec("homework") },
      teachFirstRef: { current: rec("teach") },
      doItForMeRef: { current: rec("doit") },
      readWhere: () => null, // (not a message about where Milo is: src/renderer/oneMilo.ts)
    };
    new Function(...Object.keys(env), `${code}\nreturn f;`)(...Object.values(env))(action);
    return log;
  };
  it.each([
    ["on with it", { kind: "study_lesson", id: "l1", over: false }, { id: "l1", over: false }],
    ["start over", { kind: "study_lesson", id: "l1", over: true }, { id: "l1", over: true }],
    ["a topic", { kind: "study_lesson", classId: ACCT, topic: "inventory cost flow" }, { classId: ACCT, topic: "inventory cost flow" }],
  ])("%s: runTool's step teach_lesson, the Study app opened the doors' way, then the lesson", async (_name, action, q) => {
    const log = await act(action);
    expect(log.map((x) => x[0])).toEqual(["mark", "study", "lesson"]);
    expect(log[0]).toEqual(["mark", "tool_run", { tool: "study", step: "teach_lesson", via: "home", status: "started" }]);
    expect(log[1][1]).toEqual({ app: "study" });
    expect(log[2][1]).toMatchObject(q);
  });
  it("no side event is left beside that road", () => {
    for (const f of ["renderer/App.tsx", "renderer/kit/KitHost.tsx", "main/preload.ts", "main/main.ts", "renderer/home/HomeApp.tsx"]) expect(readFileSync(path.resolve(__dirname, "../src", f), "utf8"), f).not.toContain("study-lesson-open");
  });
});
