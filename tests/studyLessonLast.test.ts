// Spec S6, "Fixes after review round 2" (the last round), points 1 to 4, and what the builder's probes checked after round
// 1. The same whole Milo in Node as tests/studyLessonRound1.test.ts: only the AI, the sounds and Electron are fakes.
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
  lead: false,
  budget: "ok" as "ok" | "soft" | "hard",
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
vi.mock("../src/main/usage", async (orig) => ({ ...(await orig<object>()), budget: () => h.budget }));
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
      return { ok: true, data: { title: "Set", subject: "Accounting", say: "", lesson: { points: ["first", "second", "third"].map((k) => point(`LessonPoint ${k}: ${said}`)) }, items: h.lead ? (h.made === 1 ? items.slice(0, 1) : items.slice(1).map((x: any) => ({ ...x, worked: false }))) : items } };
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
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-last-"));
  h.invoked = [];
  h.calls = [];
  h.made = 0;
  h.hold = null;
  h.correct = true;
  h.lead = false;
  h.budget = "ok";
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
  const saidAs: object[] = [];
  const asked: string[] = [];
  const opened: (string | null)[] = [];
  const ref: { current: any } = { current: null };
  const screen = mount(createElement(KitHost as any, { ref, style: {}, size: "normal", onSize: () => {}, hover: () => {}, say: async (t: string, o?: object) => void (said.push(t), saidAs.push(o ?? {})), setBubble: () => {}, runTask: async () => false, onOpenChange: (a: string | null) => opened.push(a), briefItems: () => [], ask: (q: string) => asked.push(q) }));
  open.push(screen);
  screens.push(screen);
  await settle();
  const k = () => ref.current;
  return { screen, k, said, saidAs, asked, opened, text: () => screen.text() };
}
const mark = (w: Awaited<ReturnType<typeof kit>>) => ({ invoked: h.invoked.length, calls: h.calls.length, said: w.said.length, asked: w.asked.length, opened: w.opened.length, text: w.text() });
const quietSince = (w: Awaited<ReturnType<typeof kit>>, m: ReturnType<typeof mark>, label: string) => {
  expect(roadsSince(m.invoked), label).toEqual([]);
  expect([h.calls.length - m.calls, w.said.slice(m.said), w.asked.slice(m.asked)], label).toEqual([0, [], []]);
};
const APPS = ["sketch", "sheet", "study", "planner", "notes", "pocket"] as const;

const R = { correct: true, answer: "a", feedback: "Yes." };
const W = { correct: false, answer: "b", feedback: "Not quite." };
const prog = (o: object = {}) => ({ i: 0, lesson: -1, results: [] as unknown[], left: null, finished: false, at: Date.now(), ...o });
/** What the window saves: the set and the place, and the course with them. */
const windowSave = async (id: string, progress: object) => {
  const { withProgress } = await import("../src/main/studyLesson");
  const item = await stored(id);
  await invoke("lib:save", { id, app: "study", title: item.title, data: withProgress(item.data, progress as any) });
  await settle();
};

// ================================================================ 1. no day is ever promised
const DAY_WORD = /\b(today|tonight|tomorrow|next week|(mon|tues|wednes|thurs|fri|satur|sun)day|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2})\b/i;
const BACK_WORD = /\bback\b|\bbring\b|\bcomes? (up )?again\b/i;
/** ("Back to Study" is a button, not a promise.) */
const noPromise = (words: string, label: string) => {
  const t = words.replace(/Back to Study/g, "");
  expect(t, label).not.toMatch(DAY_WORD);
  expect(t, label).not.toMatch(BACK_WORD);
};
const PICKS_UP = /Your daily study picks up what['’]s still shaky\./;

/** A lesson with every section done, each with these answers (after the worked example): then its last page. */
async function lastPage(results: unknown[], from?: object, change?: () => Promise<void>) {
  const id = await start(from);
  const { recordAnswer } = await import("../src/main/studyStore");
  for (const s of (await stored(id)).data.course.sections) recordAnswer({ classId: ACCT, topic: s.set?.items[1]?.skill ?? TOPIC, right: false });
  await onDisk(id, (d) => {
    const p = prog({ i: 2, results: [null, ...results], finished: true });
    for (const s of d.course.sections) Object.assign(s, { status: "done", progress: p, set: s.set ?? d.set });
    d.course.i = d.course.sections.length - 1;
    d.set = d.course.sections[d.course.i].set;
    d.progress = p;
  });
  await change?.();
  const w = await kit();
  w.k().lesson({ id });
  await until(() => w.said.length > 0, "the end is said");
  await settle(15);
  return { said: w.said.join(" "), seen: w.text() };
}
const rows = (seen: string, word: string) => seen.split(word).length - 1;

describe("1. no day is ever promised in a lesson", () => {
  const ENDS: [string, unknown[]][] = [["all right", [R, R]], ["one miss", [R, W]], ["a miss, then right", [W, R]], ["both missed", [W, W]], ["nothing answered", []]];
  const PAST = { name: "Exam 2", date: new Date(Date.now() - 3 * DAY).toISOString(), dateFrom: "calendar", weight: 20, units: [], unitWord: "Chapter", cumulative: false };
  const MAPS: [string, undefined | (() => Promise<void>)][] = [["a confirmed map with the exam ahead", undefined], ["no exam", () => saveMap({ exam: null })], ["the exam has passed", () => saveMap({ exam: PAST })]];
  for (const [kind, from] of [["topic", undefined], ["guide", GUIDE_FROM]] as const)
    for (const [map, change] of MAPS)
      it.each(ENDS)(`the end of a ${kind} lesson, ${map}: %s`, async (name, results) => {
        const r = await lastPage(results, from, change);
        noPromise(r.said, `said: ${r.said}`);
        noPromise(r.seen, `seen: ${r.seen}`);
      });

  it.each([["topic", undefined], ["guide", GUIDE_FROM]] as const)("per part (%s): 'Do this one again soon' for what is shaky, 'Strong' for all right", async (_k, from) => {
    const shaky = await lastPage([W, W], from);
    expect(rows(shaky.seen, "Do this one again soon")).toBeGreaterThanOrEqual(1);
    expect(shaky.seen).not.toMatch(/Strong|Worth another look/);
    open.splice(0).forEach((x) => x.unmount());
    fs.rmSync(file("library.json"), { force: true });
    await boot();
    const strong = await lastPage([R, R], from);
    expect(rows(strong.seen, "Strong")).toBeGreaterThanOrEqual(1);
    expect(strong.seen).not.toMatch(/again soon/i);
  });

  it("Today's 10 has a plan for this class: the daily study line, and nothing about when", async () => {
    const r = await lastPage([W, W]);
    expect(`${r.said} ${r.seen}`).toMatch(PICKS_UP);
  });
  it.each([["no exam", () => saveMap({ exam: null })], ["no map", async () => fs.rmSync(file("exam-map"), { recursive: true, force: true })]] as const)("no plan (%s): no word of the daily study", async (_n, change) => {
    const r = await lastPage([W, W], undefined, change);
    expect(`${r.said} ${r.seen}`).not.toMatch(/daily study/i);
  });

  it("the moments between parts promise nothing either", async () => {
    const { momentOf } = await import("../src/renderer/kit/lessonText");
    const id = await start(GUIDE_FROM);
    const course = (await stored(id)).data.course;
    for (const results of [[null, R, R], [null, R, W], [null, W, R], [null, W, W], [null]])
      for (const step of [{ step: "again" }, { step: "next", missed: false }, { step: "next", missed: true }, { step: "finished", missed: true }]) {
        const c = { ...course, sections: course.sections.map((s: any, k: number) => (k ? s : { ...s, progress: prog({ results, finished: true }) })) };
        const m = momentOf(c, step as any);
        noPromise(`${m.say} ${m.next}`, `${step.step} ${JSON.stringify(results.length)}`);
      }
  });

  it("the code behind the days is gone from the lesson's files", () => {
    for (const f of ["main/studyLessonIpc.ts", "renderer/kit/LessonDeck.tsx", "renderer/kit/lessonText.ts", "renderer/kit/KitHost.tsx"]) expect(readFileSync(path.resolve(__dirname, "../src", f), "utf8"), f).not.toMatch(/\b(comesBack|whenBack|bringsBack)\b|back tomorrow|It comes back|I'll bring/);
  });
});

// ================================================================ 2. broken questions, broken lesson-places.json
const BROKEN_ITEMS: unknown[] = [null, 5, "x", [], {}, { prompt: null, answer: "a" }, { prompt: "No answer to it?" }, { prompt: "A number?", answer: 7 }, true];
/** Every road a stored lesson is read by: none throws. */
async function everyRoad(id: string) {
  // (the window draws in microtasks: what throws there is caught and told)
  const thrown: string[] = [];
  const later = globalThis.queueMicrotask;
  vi.stubGlobal("queueMicrotask", (f: () => void) => later(() => {
    try {
      f();
    } catch (e) {
      thrown.push(String(e));
    }
  }));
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
  for (const q of [{ id }, { id, another: "no such" }, { id, over: true }]) expect(typeof (await invoke("kit:study-lesson", q)).ok).toBe("boolean");
  await settle();
  expect(thrown, "thrown in the window").toEqual([]);
}

describe("2. a null or broken question never throws", () => {
  it("dropped from the set on screen and from the sections", async () => {
    const id = await start(GUIDE_FROM);
    let good = 0;
    await onDisk(id, (d) => {
      good = d.set.items.length;
      d.set.items = [BROKEN_ITEMS[0], ...d.set.items, ...BROKEN_ITEMS.slice(1)];
      d.course.sections[0].set = d.set;
      d.course.sections[1].set = { ...d.set, items: BROKEN_ITEMS };
    });
    const { lessonIn } = await import("../src/main/lessonPlace");
    const l = lessonIn((await stored(id)).data)!;
    expect(l.set.items.length).toBe(good);
    expect(l.course.sections[0].set!.items.length).toBe(good);
    expect(l.course.sections[1].set?.items ?? []).toEqual([]);
    fakeRoads();
    await everyRoad(id);
  });
  it.each(BROKEN_ITEMS.map((x) => [JSON.stringify(x), x]))("nothing but %s", async (_n, x) => {
    const id = await start(GUIDE_FROM);
    await onDisk(id, (d) => {
      d.set.items = [x, x];
      d.course.sections[0].set = d.set;
    });
    fakeRoads();
    await everyRoad(id);
  });
  it("broken points and steps beside them", async () => {
    const id = await start(GUIDE_FROM);
    await onDisk(id, (d) => {
      d.set.lesson.points = [null, 5, {}, ...d.set.lesson.points];
      d.set.items[1].steps = [null, "x", { say: 1 }];
      d.course.sections[0].set = d.set;
    });
    fakeRoads();
    await everyRoad(id);
  });
});

const GOOD_COURSE = { v: 1, from: { kind: "topic", id: "t", title: "T" }, i: 0, sections: [{ title: "T", key: "t", status: "now", set: null, progress: null, retaught: 0 }] };
const BAD_ENTRIES: [string, unknown][] = [
  ["null", null], ["a number", 5], ["a word", "x"], ["a list", []], ["empty", {}], ["a null course", { course: null, ids: [] }],
  ["a course that is a number", { course: 5, ids: [] }], ["no sections", { course: { v: 1, i: 0, from: { title: "T" } }, ids: [] }],
  ["sections that is a number", { course: { ...GOOD_COURSE, sections: 7 }, ids: [] }],
  ["a null section", { course: { ...GOOD_COURSE, sections: [null] }, ids: [null] }],
  ["no from", { course: { ...GOOD_COURSE, from: null }, ids: [] }],
  ["i past the end", { course: { ...GOOD_COURSE, i: 9 }, ids: [] }],
  ["ids that are no list", { course: GOOD_COURSE, ids: 5 }],
  ["no ids", { course: GOOD_COURSE }],
];
const copiesNow = () => JSON.parse(fs.readFileSync(file("lesson-places.json"), "utf8"));
/** An older Milo's row: the set it had open and its place, no course. */
const olderRow = (id: string, data: any) => {
  const rows = readJson("library.json").filter((x: any) => x.id !== id);
  rows.push({ id, classId: ACCT, app: "study", title: "Lesson: T", created: Date.now(), updated: Date.now(), data: { set: data.set, mode: "learn", progress: null } });
  fs.writeFileSync(file("library.json"), JSON.stringify(rows));
};

describe("2. a wrong lesson-places.json never throws at start", () => {
  it.each(["not json {", "null", "5", '"x"', "[]", "[null]"])("the whole file is %s", async (content) => {
    const id = await start();
    await settle(15);
    fs.writeFileSync(file("lesson-places.json"), content);
    await boot();
    expect((await invoke("kit:study-lesson-resume", ACCT)).lesson.id).toBe(id);
    await windowSave(id, prog({ i: 1 }));
    expect(copiesNow()[id].course.from.title).toBe(TOPIC);
  });

  it.each(BAD_ENTRIES)("an entry that is %s, beside an older Milo's set: start, sync and save go on, the entry is dropped", async (_n, entry) => {
    const id = await start();
    await settle(15);
    const data = (await stored(id)).data;
    olderRow("bad1", data);
    fs.writeFileSync(file("lesson-places.json"), JSON.stringify({ ...copiesNow(), bad1: entry }));
    await boot(); // never a throw
    expect((await invoke("kit:study-lesson-resume", ACCT)).lesson.id).toBe(id);
    const { applyLibraryRows } = await import("../src/main/library");
    const item = await stored("bad1");
    expect(() => applyLibraryRows([{ id: "bad1", updated: item.updated + 1000, data: { ...item, updated: item.updated + 1000 } }])).not.toThrow();
    await invoke("lib:save", { id: "bad1", app: "study", title: "Lesson: T", data: { set: data.set, mode: "learn", progress: null } });
    await windowSave(id, prog({ i: 1 }));
    expect((await stored("bad1")).data.set.items.length).toBe(data.set.items.length);
    expect(copiesNow()[id].course.from.title).toBe(TOPIC);
    if (!(await stored("bad1")).data.course) expect(copiesNow().bad1).toBeUndefined();
  });
});

// ================================================================ 3. the spare example
const spares = () => h.calls.filter((c) => /one practice problem/.test(String(c.params.messages[0].content))).length;
/** On the first question of the first section, through the real deck, and missed. */
async function missedOne() {
  const id = await start(GUIDE_FROM);
  const w = await kit();
  w.k().lesson({ id });
  await until(() => w.text().includes("Show me an example"), "the points told");
  w.screen.press("Show me an example");
  await until(() => w.screen.buttons().includes("Let me try one"), "the worked example");
  w.screen.press("Let me try one");
  await until(() => w.screen.buttons().includes("Hint"), "the first question");
  await settle(20);
  h.correct = false;
  expect(w.k().voice("i got 5")).toBe(true);
  await until(() => w.screen.buttons().includes("A different example"), "checked");
  await settle(20);
  return { id, w };
}

describe("3. the spare example after a miss", () => {
  it("budget ok: made ahead, and the press asks for no other", async () => {
    const { w } = await missedOne();
    expect(spares()).toBe(1);
    w.screen.press("A different example");
    await until(() => w.screen.buttons().includes("Hint"), "the other example");
    expect(spares()).toBe(1);
  });
  it.each(["soft", "hard"] as const)("budget %s: only when the student presses for it", async (level) => {
    h.budget = level;
    const { w } = await missedOne();
    expect(spares()).toBe(0);
    w.screen.press("A different example");
    await until(() => w.screen.buttons().includes("Hint"), "the other example");
    expect(spares()).toBe(1);
  });
});

// ================================================================ 4. Home base's card: the way of showing stays
describe("4. a lesson started from Home base's card stays in its first way of showing", () => {
  const APP = readFileSync(path.resolve(__dirname, "../src/renderer/App.tsx"), "utf8");
  /** The block that opens at the first "{" from `at`. */
  const block = (at: number) => {
    let depth = 0;
    let end = APP.indexOf("{", at);
    for (; end < APP.length; end++) {
      if (APP[end] === "{") depth++;
      else if (APP[end] === "}" && --depth === 0) break;
    }
    return APP.slice(APP.indexOf("{", at), end + 1);
  };
  /** App's own onAction and say, over the same refs. Every other name in them does nothing. */
  const app = () => {
    const log: string[] = [];
    const env: Record<string, any> = {
      bb: (n: string) => void log.push(n),
      setBubble: () => {},
      sleep: async () => {},
      runTool: () => {},
      window: { milo: { home: { echo: () => {} } } },
    };
    for (const [, name, init] of APP.matchAll(/const (\w+) = useRef(?:<[^\n]*?>)?\(([^()\n]*)\)/g)) {
      let v: unknown = null;
      try {
        v = new Function(`return (${init || "null"});`)();
      } catch {
        /* made from something of App's own */
      }
      env[name] ??= { current: v };
    }
    const nothing: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : nothing), apply: () => nothing });
    const scope = new Proxy(env, { has: (_t, k) => typeof k === "string" && (k in env || !(k in globalThis)), get: (t, k) => (typeof k === "string" && k in t ? t[k] : k === Symbol.unscopables ? undefined : nothing) });
    const run = (code: string) => new Function("scope", `with (scope) { ${transformSync(code, { loader: "ts" }).code} return f; }`)(scope);
    const onAction = run(`const f = (a: any) => ${block(APP.indexOf("(a) => {", APP.indexOf("window.milo.home.onAction(")))};`);
    const sayAt = APP.indexOf("const say = useCallback(");
    const say = run(`const f = async (text: string, opts: any = {}) => ${block(APP.indexOf("=> {", sayAt))};`);
    /** Is a line of the lesson shown only, or said out loud? */
    const way = async (opts: object) => {
      log.length = 0;
      await say("A point of the lesson.", { ...opts, minMs: 0 }).catch(() => {});
      return log.includes("say_quiet") ? "quiet" : "aloud";
    };
    return { onAction, way, env };
  };
  afterEach(() => void vi.useRealTimers());

  it.each([false, true])("the card (over: %s): the same way ten minutes and an hour later, until the student changes it", async (over) => {
    // how the lesson's own lines are said when Home base's card opened it: what KitHost hands to App's say
    const id = await start();
    const w = await kit();
    w.k().lesson({ id, over });
    await until(() => w.said.length > 0, "a line of the lesson");
    const opts = w.saidAs[0];
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = app();
    a.onAction({ kind: "study_lesson", id, over });
    const first = await a.way(opts);
    for (const later of [10 * 60e3, 60 * 60e3]) {
      vi.setSystemTime(Date.now() + later);
      expect(await a.way(opts), `after ${later / 60e3} min`).toBe(first);
    }
    a.env.homeQuietUntil.current = 0; // (the student talked to him)
    expect(await a.way(opts)).toBe("aloud");
  });
});

// ================================================================ what the builder's probes checked
const activeClass = () => readJson("classes.json").active;

describe("a line only shows, and what stands over a lesson leaves it", () => {
  it.each(["open my last study set", "pull up my latest study set"])("'%s' with a lesson stored: only the card", async (line) => {
    const id = await start();
    const before = (await stored(id)).data;
    fakeRoads();
    const w = await kit();
    w.k().open("study");
    await settle();
    const m = mark(w);
    w.k().open("study", line);
    await settle(30);
    quietSince(w, m, line);
    expect(w.text()).toContain("Last time we stopped at");
    expect(w.screen.buttons()).toEqual(expect.arrayContaining(["Go on", "Start over"]));
    expect((await stored(id)).data).toEqual(before);
  });

  const inIt = async () => {
    const id = await start();
    fakeRoads();
    const w = await kit();
    w.k().lesson({ id });
    await until(() => w.text().includes("Show me an example"), "the points told");
    return { id, w };
  };
  it.each([
    ["today's plan", (w: any) => w.k().direct("today's 10")],
    ["the class setup", (w: any) => w.k().setupClasses("bio")],
    ["closing Milo's app", (w: any) => w.k().close()],
  ] as const)("covered by %s, then Study opened again: he does not talk again by himself", async (_name, cover) => {
    const { w } = await inIt();
    cover(w);
    await settle(20);
    const m = mark(w);
    w.k().open("study", "open study");
    await settle(20);
    w.k().open("study");
    await settle(30);
    quietSince(w, m, "open study");
  });

  it("a line about another class's lesson keeps the class tab", async () => {
    await start();
    fs.writeFileSync(file("classes.json"), JSON.stringify({ classes: [...CLASSES, { id: "bio1", name: "Biology", code: "BIOL 10504", subject: "science", color: "#0f0" }], active: "bio1" }));
    await boot();
    fakeRoads();
    const w = await kit();
    w.k().open("study");
    await settle();
    const m = mark(w);
    expect(w.k().voice("keep going with inventory cost flow")).toBe(true);
    await settle(30);
    quietSince(w, m, "the line");
    expect(w.text()).toContain("Last time we stopped at");
    expect(activeClass()).toBe("bio1");
  });
});

describe("what is being made", () => {
  it("opened again while the questions are still being made: they are waited for, not made twice", async () => {
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    let n = 0;
    h.lead = true;
    h.hold = () => (n++ ? gate : null);
    const r = await invoke("kit:study-lesson", { classId: ACCT, from: { kind: "topic", id: "inventory cost flow", title: TOPIC } });
    expect([r.ok, r.growing]).toEqual([true, true]);
    const id = r.item.id;
    await windowSave(id, prog({ results: [null], finished: true, of: 1 }));
    const w = await kit();
    w.k().lesson({ id });
    await until(() => w.text().includes("One moment."), "One moment.");
    const writes = () => h.calls.filter((c) => c.params.tools.some((t: any) => t.input_schema.properties.items?.items?.properties?.prompt)).length;
    const before = writes();
    go();
    await until(() => /What about [^?]*\?/.test(w.text()) && !w.text().includes("One moment."), "the questions");
    const d = (await stored(id)).data;
    expect(writes()).toBe(before);
    expect([d.course.i, d.set.items.length]).toEqual([0, 3]);
    expect(w.said.join(" ")).not.toMatch(/on we go/i);
  });

  it("start over while the next part is being made wins", async () => {
    const id = await start(GUIDE_FROM);
    await settle(20);
    const { saveItem } = await import("../src/main/library");
    const it0 = await stored(id);
    const data = structuredClone(it0.data);
    data.course.sections[1].set = null;
    saveItem({ id, app: "study", title: it0.title, data });
    await boot();
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    h.hold = () => gate;
    await windowSave(id, prog({ i: 2, results: [null, R, R], finished: true, of: 3 }));
    const on = invoke("kit:study-lesson", { id });
    await settle();
    const over = await invoke("kit:study-lesson", { id, over: true });
    expect([over.ok, over.item.data.course.i, over.item.data.progress]).toEqual([true, 0, null]);
    go();
    await on;
    await settle(20);
    const s = (await stored(id)).data;
    expect([s.course.i, s.progress, s.set.id]).toEqual([0, null, over.item.data.set.id]);
    expect(s.course.sections.map((x: any) => x.status)).toEqual(["now", "todo"]);
  });
});

describe("a dropped broken question keeps the other answers in place", () => {
  it("the one before them is broken: each answer stays with its question, and he is on the same one", async () => {
    const id = await start();
    await windowSave(id, prog({ i: 2, results: [null, R] }));
    let prompts: string[] = [];
    await onDisk(id, (d) => {
      prompts = d.set.items.map((x: any) => x.prompt);
      d.set.items[0].prompt = 5;
      d.course.sections[0].set.items[0].prompt = 5;
    });
    const { lessonIn } = await import("../src/main/lessonPlace");
    const l = lessonIn((await stored(id)).data)!;
    expect(l.set.items.map((x) => x.prompt)).toEqual(prompts.slice(1));
    for (const p of [l.progress!, l.course.sections[0].progress!]) {
      expect(p.results).toEqual([R]);
      expect(p.i).toBe(1);
    }
  });
});
