// S5, fixes after review round 2: a line only shows today's plan (1, KitHost's side; the App's side is in
// runToolDoors.test.ts), a bigger Start (2), the same set again (3), a set cut short (4), pause and quiet hours (5), a D2L
// "ends 23:59" (6), what was said about an exam with no hour (10), drifted topic names (11), maps not yet confirmed (12),
// and the small source pin of point 8. Fake AI and calendar, the real stores, time simulated.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { transformSync } from "esbuild";
import { ART, DAY, MKT, NOW, TOPICS, fakeSet, seedAnswers, answered, seedClasses, seedMap } from "./fixtures/todayWorld";
import PlanCard from "../src/renderer/kit/PlanCard";
import TodayCard from "../src/renderer/home/TodayCard";
import { parseBrowse } from "../src/renderer/kit/Library";
import { NO_PLAN, TODAY_ASK, checkWords, dayOf, miloWords, todayWords } from "../src/renderer/kit/todayText";
import { scoreWords } from "../src/main/examWords";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  sent: [] as { ch: string; payload: any }[],
  writes: [] as { count: number }[],
  gate: null as null | Promise<void>,
  /** the writer fails from its nth call on */
  failFrom: 0,
  /** what the writer says every question is about (else: the topics it was given) */
  skill: "",
  paused: false,
  calendar: 0,
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  const net = { isOnline: () => true, online: true };
  return { ...stub, net, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/usage", async (orig) => ({ ...(await orig<object>()), budget: () => "ok" }));
vi.mock("../src/main/pause", async (orig) => ({ ...(await orig<object>()), isPaused: () => h.paused, pauseState: () => ({ on: h.paused, since: null, until: null }) }));
vi.mock("../src/main/google", async (orig) => ({
  ...(await orig<object>()),
  googleStatus: () => ({ ready: true, connected: true, email: null }),
  calendarBusy: async () => (h.calendar++, []),
}));
vi.mock("../src/main/studyItems", async (orig) => ({
  ...(await orig<object>()),
  makeClassSet: async (q: any) => {
    const n = h.writes.push({ count: q.count });
    await h.gate;
    if (h.failFrom && n >= h.failFrom) return { ok: false, text: "no" };
    const r = fakeSet(q);
    if (h.skill) r.data.items = r.data.items.map((i) => ({ ...i, skill: h.skill }));
    return r;
  },
}));

const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: (c: string, payload: any) => h.sent.push({ ch: c, payload }) } }, ...a)) as Promise<any>;
const settle = async () => {
  for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(10);
};
let today: typeof import("../src/main/studyToday");
const boot = async () => {
  vi.resetModules();
  h.handlers.clear();
  const { registerKit } = await import("../src/main/kitipc");
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
  today = await import("../src/main/studyToday");
};
const start = (size?: number) => call("kit:study-today-start", MKT.id, size);
const look = () => call("kit:study-today", "");
const mores = (id: string) => h.sent.filter((s) => s.ch === "kit:study-today-more" && s.payload.id === id).map((s) => s.payload);
const have = (set: { id: string; items: unknown[] }) => set.items.length + mores(set.id).reduce((n, m) => n + m.items.length, 0);
const ids = (items: { id: string }[]) => items.map((i) => i.id);
const gate = () => {
  let open!: () => void;
  h.gate = new Promise<void>((r) => (open = r));
  return () => {
    h.gate = null;
    open();
  };
};
const clock = (day: number, hh: number, mm = 0) => vi.setSystemTime(new Date(2027, 1, 22 + day, hh, mm));
const examMap = async (patch: (m: any) => any, classId = MKT.id) => {
  const { loadMap, saveMap } = await import("../src/main/examMapStore");
  saveMap(patch(loadMap(classId)!));
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-today-r2-"));
  Object.assign(h, { sent: [], writes: [], gate: null, failFrom: 0, skill: "", paused: false, calendar: 0 });
  seedClasses(h.dir);
  await boot();
  await seedMap(MKT.id, 10);
  await seedAnswers();
});
afterEach(() => void vi.useRealTimers());

// ---------- point 1: KitHost's own code, run with every outside call recorded ----------
const HOST = fs.readFileSync(path.join(__dirname, "../src/renderer/kit/KitHost.tsx"), "utf8");
const TREE = ts.createSourceFile("KitHost.tsx", HOST, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
/** The source of `const name = …` or of a `name: (…) => …` property in KitHost.tsx. */
function sourceOf(name: string, kind: "const" | "prop"): string {
  let found = "";
  const walk = (n: ts.Node) => {
    if (!found && kind === "const" && ts.isVariableDeclaration(n) && n.name.getText() === name && n.initializer) found = n.initializer.getText();
    if (!found && kind === "prop" && ts.isPropertyAssignment(n) && n.name.getText() === name && ts.isArrowFunction(n.initializer)) found = n.initializer.getText();
    ts.forEachChild(n, walk);
  };
  walk(TREE);
  if (!found) throw new Error(`KitHost.tsx: ${name} not found`);
  return found;
}
/** That code, with `scope` for what it reaches. Every other name is a recorder that answers nothing. */
function run<T>(name: string, scope: Record<string, unknown>, log: string[], kind: "const" | "prop" = "const"): T {
  const code = transformSync(`(${sourceOf(name, kind)})`, { loader: "tsx" }).code.trim().replace(/;$/, "");
  const all = new Proxy(scope, {
    has: (t, k) => k in t || !(k in globalThis),
    get: (t, k) => (typeof k !== "string" ? undefined : k in t ? t[k] : (...a: unknown[]) => void log.push(`${k} ${JSON.stringify(a)}`)),
  });
  return new Function("scope", `with (scope) { return ${code}; }`)(all) as T;
}
/** KitHost's open, voice command and Today's 10 functions, over a window that knows today's plan. */
function kitHost() {
  const log: string[] = [];
  const said: string[] = [];
  const window = {
    milo: {
      kit: {
        studyToday: async () => (log.push("studyToday"), { ok: true, ...(await today.lookToday()) }),
        startStudyToday: async (classId: string, size?: number) => (log.push(`startStudyToday ${classId} ${size}`), { ok: true, data: { id: "today-1", title: "t", items: [] } }),
        taskClass: async () => (log.push("taskClass"), { ok: true }),
      },
    },
  };
  const req = { current: 0 };
  const scope: Record<string, unknown> = {
    window, req, TODAY_ASK, NO_PLAN, checkWords, dayOf, miloWords, todayWords, parseBrowse,
    clean: (t: string) => t.toLowerCase().replace(/[.!?]+$/, "").trim(),
    app: "study",
    plan: null,
    classes: { classes: [MKT, ART] },
    guideWait: { current: null },
    editClasses: null,
    task: { current: null },
    begin: () => ++req.current,
    fileTo: () => false,
    startTask: async (...a: unknown[]) => (log.push(`startTask ${JSON.stringify([a[0], a[3]])}`), true),
    toldToday: { get: () => "", set: (d: string) => void log.push(`told ${d}`) },
    p: { say: (s: string) => void said.push(s), ask: () => void log.push("ask") },
    portalNow: () => "https://portal.example.test",
  };
  scope.showToday = run("showToday", scope, log);
  scope.today = run("today", scope, log);
  return { log, said, scope, open: run<(a: string, r?: string) => unknown>("open", scope, log), voice: run<(t: string) => boolean>("voice", scope, log, "prop"), direct: run<(t: string) => boolean>("direct", scope, log, "prop"), handleToday: run<(c?: string | null, s?: number) => void>("today", scope, log, "prop") };
}
const STARTS = /^(startStudyToday|startTask|taskClass|told|pickClass|ask|loadStudy|openGrowing)\b/;
const onlyShown = (k: ReturnType<typeof kitHost>, note: string) => {
  expect(k.log.filter((l) => STARTS.test(l)), note).toEqual([]);
  expect(k.log.filter((l) => l === "studyToday"), note).toHaveLength(1);
  expect(k.log.find((l) => l.startsWith("setPlanOn ") && l.includes(`"classId":"${MKT.id}"`)), note).toBeDefined();
  expect(h.writes, `${note}: AI calls`).toEqual([]);
  expect(fs.existsSync(path.join(h.dir, "study-today")) || fs.existsSync(path.join(h.dir, "study-today.json")), `${note}: nothing made or marked`).toBe(false);
  expect(k.said, note).toHaveLength(1);
  expect(k.said[0], note).toContain("Start?");
};

describe("point 1: in KitHost a line only shows today's plan; a press starts it", () => {
  it.each(["today's 10", "start my study", "What should I study today?", "todays ten"])("open(study, %j): the plan, and nothing else", async (line) => {
    const k = kitHost();
    k.open("study", line);
    await settle();
    onlyShown(k, line);
  });
  it("an in-app line with the Study page open: the same, and the voice commands leave it alone", async () => {
    const k = kitHost();
    expect(k.voice("today's 10")).toBe(false);
    expect(k.log.filter((l) => STARTS.test(l) || l === "studyToday")).toEqual([]);
    expect(k.direct("today's 10")).toBe(true);
    await settle();
    onlyShown(k, "direct");
  });
  it("Home base's and Milo's card (the handle's today with a class) start it", async () => {
    const k = kitHost();
    k.handleToday(MKT.id, 12);
    await settle();
    expect(k.log).toContain(`startStudyToday ${MKT.id} 12`);
    expect(k.log).toContain(`told ${dayOf(NOW)}`);
  });
  it("without a class it only shows", async () => {
    const k = kitHost();
    k.handleToday();
    await settle();
    onlyShown(k, "handle.today()");
  });
  it("the card asks Start? with its buttons, and each press says which size", async () => {
    const { plan } = await look();
    const started: unknown[][] = [];
    const props = { plan, check: undefined, classes: [MKT] as never, onStart: (...a: unknown[]) => void started.push(a), onLater: () => {} };
    const html = renderToStaticMarkup(createElement(PlanCard, props));
    expect(started).toEqual([]);
    for (const label of [">Start<", "5 min", "40 min"]) expect(html, label).toContain(label);
    const buttons: { onClick: () => void; children: unknown }[] = [];
    const walk = (n: any) => {
      if (Array.isArray(n)) return void n.forEach(walk);
      if (!n?.props) return;
      if (n.type === "button") buttons.push(n.props);
      walk(n.props.children);
    };
    walk(PlanCard(props));
    for (const b of buttons) if (b.children !== "Not now") b.onClick();
    expect(started).toEqual([[MKT.id, 12], [MKT.id, 5], [MKT.id, 40]]);
  });
});

describe("point 2: a bigger Start that joins a running one grows to the bigger size", () => {
  it("5 minutes, then 12 before the first questions are there: 10, and done only at 10", async () => {
    const open = gate();
    const both = [start(5), start(12)];
    await settle();
    open();
    const [, big] = await Promise.all(both);
    await settle();
    expect(have(big.data)).toBe(10);
    expect(mores(big.data.id).filter((m) => m.done)).toHaveLength(1);
    expect(mores(big.data.id).at(-1).done).toBe(true);
  });
  it("5 minutes, then 12 while it runs", async () => {
    const open = gate();
    const first = start(5);
    await settle();
    const second = start(12);
    open();
    await first;
    const big = (await second).data;
    await settle();
    expect(have(big)).toBe(10);
  });
  it("12 running, then 40: past the first 10 as he goes, to 32", async () => {
    const first = (await start(12)).data;
    expect(first.growing).toBe(true);
    const open = gate();
    const big = (await start(40)).data;
    expect(big.growing).toBe(true);
    open();
    await settle();
    expect(have(big)).toBe(10);
    expect(mores(big.id).some((m) => m.done)).toBe(false);
    for (const want of [20, 30, 32]) {
      await call("kit:study-today-start", MKT.id, undefined, { id: big.id, at: have(big) - 1 });
      await settle();
      expect(have(big)).toBe(want);
    }
  });
});

describe("point 3: Start again with nothing answered is the same set", () => {
  it.each([5, 12])("%i minutes, three times: same questions, same order, no new ones", async (size) => {
    await start(size);
    await settle();
    const writes = h.writes.length;
    const a = (await start(size)).data;
    await settle();
    vi.setSystemTime(NOW + 3 * 3600e3);
    const b = (await start(size)).data;
    await settle();
    expect(ids(b.items)).toEqual(ids(a.items));
    expect(a.items).toHaveLength(size === 5 ? 4 : 10);
    expect(h.writes).toHaveLength(writes);
  });
  it("12, then 5, then 12 again: nothing new is written", async () => {
    await start(12);
    await settle();
    const all = ids((await start(12)).data.items);
    const writes = h.writes.length;
    expect(ids((await start(5)).data.items).every((id) => all.includes(id))).toBe(true);
    expect([...ids((await start(12)).data.items)].sort()).toEqual([...all].sort());
    await settle();
    expect(h.writes).toHaveLength(writes);
  });
});

describe("point 4: a set cut short says so, and its title fits", () => {
  it("the writer stops after the first four", async () => {
    h.failFrom = 2;
    const set = (await start(12)).data;
    await settle();
    const last = mores(set.id).at(-1);
    expect(last).toMatchObject({ done: true, note: "That's 4 for now." });
    expect(last.title).toContain("4 questions");
    expect(last.title).toContain("Marketing");
    // pressed again: still those four, and it still says so
    const again = (await start(12)).data;
    expect(ids(again.items)).toEqual(ids(set.items));
    expect(again.note).toBe("That's 4 for now.");
    expect(again.title).toContain("4 questions");
    expect(again.growing).toBeFalsy();
  });
  it("the open set takes the new title and note", () => {
    const deck = { growing: true, set: { items: [{ id: "a" }], title: "Marketing midterm, 10 questions", say: "", note: "" } };
    const log: string[] = [];
    run<(m: object) => void>("grow", { growing: { current: { x: deck } }, early: { current: [] } }, log)({ id: "x", items: [], done: true, note: "That's 1 for now.", title: "Marketing midterm, 1 question" });
    expect(deck.set).toMatchObject({ title: "Marketing midterm, 1 question", note: "That's 1 for now." });
  });
});

describe("point 5: paused or in quiet hours the calendar is not read", () => {
  const everything = async () => {
    await look(); // (what Home base asks, every five minutes)
    await look();
    await today.prebuild();
    await today.todayFor("");
    await start(5);
    await settle();
  };
  it("paused", async () => {
    h.paused = true;
    await everything();
    expect(h.calendar).toBe(0);
    h.paused = false;
    vi.setSystemTime(NOW + 20 * 60e3);
    await look();
    expect(h.calendar).toBe(1);
  });
  it("quiet hours", async () => {
    const { setPrefs } = await import("../src/main/prefs");
    setPrefs({ quiet: true, quietFrom: 9, quietTo: 11 });
    await everything();
    expect(h.calendar).toBe(0);
    clock(0, 11, 1);
    await look();
    expect(h.calendar).toBe(1);
  });
});

describe("point 6: a D2L item that 'ends 23:59' has no known hour", () => {
  it.each(["calendar", "quiz"])("from the %s: Today until the evening, then over, and asked the next morning", async (dateFrom) => {
    await seedMap(MKT.id, 0);
    await examMap((m) => ({ ...m, exam: { ...m.exam, date: new Date(2027, 1, 22, 23, 59).toISOString(), dateFrom } }));
    clock(0, 17);
    expect((await look()).plan).toMatchObject({ days: 0 });
    clock(0, 19);
    const evening = await look();
    expect(evening.plan).toBeNull();
    expect(evening.ask).toBeUndefined();
    clock(1, 8);
    expect((await look()).ask).toEqual({ classId: MKT.id, exam: "Midterm" });
  });
});

describe("point 10: with no hour, what Milo said is kept as it was at the start of the exam's day", () => {
  it.each(["syllabus", "calendar 23:59"])("%s", async (from) => {
    await seedMap(MKT.id, 2);
    await examMap((m) => ({ ...m, exam: { ...m.exam, date: new Date(2027, 1, 24, from === "syllabus" ? 12 : 23, from === "syllabus" ? 0 : 59).toISOString(), dateFrom: from === "syllabus" ? "syllabus" : "calendar" } }));
    clock(1, 20);
    const before = (await look()).estimate;
    expect(before).not.toBeNull();
    // he does very well on the day itself
    clock(2, 7);
    for (const t of TOPICS) await answered(MKT.id, t, 20, 0, 60e3);
    const after = (await look()).estimate;
    expect(after).not.toEqual(before);
    clock(3, 9);
    await look();
    expect((await call("kit:study-score", MKT.id, "Midterm", 78)).line).toBe(scoreWords(before, 78));
  });
});

describe("point 11: a drifted topic name is taken only when one topic fits", () => {
  const skills = async (topics: string[], skill: string) => {
    await seedMap(MKT.id, 6, topics);
    h.skill = skill;
    const r = await start(5);
    await settle();
    return [...new Set(r.data.items.map((i: { skill: string }) => i.skill))];
  };
  it("one fits", async () => {
    expect(await skills(["Pricing strategy", "Segmentation"], "Pricing")).toEqual(["Pricing strategy"]);
  });
  it("two fit: the writer's own words stay", async () => {
    expect(await skills(["Pricing strategy", "Pricing objectives"], "Pricing")).toEqual(["Pricing"]);
  });
});

describe("point 12: an exam map he has not confirmed", () => {
  // (S3's ExamMap.confirmed; a map without it counts as confirmed)
  const unsure = (classId = MKT.id) => examMap((m) => ({ ...m, confirmed: false }), classId);
  const WORDS = "Your Marketing midterm is in 6 days. Check what's on it and I'll plan it.";
  it("no plan, nothing built, no AI call: the card asks him to check it", async () => {
    await seedMap(MKT.id, 6);
    await unsure();
    const r = await look();
    expect(r.plan).toBeNull();
    expect(r.check).toMatchObject({ classId: MKT.id, className: "Marketing", exam: "Midterm", days: 6 });
    expect(checkWords(r.check)).toBe(WORDS);
    await today.prebuild();
    expect((await start(12)).ok).toBe(false);
    await settle();
    expect(h.writes).toEqual([]);
    const html = renderToStaticMarkup(createElement(TodayCard, { today: { reply: r, score: async () => "" }, classes: [MKT], onStart: () => {} }));
    expect(html).toContain(WORDS.replace(/'/g, "&#x27;"));
    expect(html).toContain(">Check it<");
    expect(html).not.toContain(">Start<");
  });
  it("Check it (size 0) opens Study on that class: no questions", async () => {
    const k = kitHost();
    k.handleToday(MKT.id, 0);
    await settle();
    expect(k.log).toContain(`pickClass ${JSON.stringify([MKT.id])}`);
    expect(k.log.filter((l) => /^(startStudyToday|startTask|told)/.test(l))).toEqual([]);
    expect(h.writes).toEqual([]);
  });
  it("beside a confirmed class: that one is planned, this one asked about", async () => {
    await seedMap(MKT.id, 6);
    await seedMap(ART.id, 9);
    await unsure();
    const r = await look();
    expect(r.plan.classId).toBe(ART.id);
    expect(r.check.classId).toBe(MKT.id);
    await today.prebuild();
    await settle();
    expect(fs.existsSync(path.join(h.dir, "study-today", `${MKT.id}.json`))).toBe(false);
  });
  it("confirmed: true is planned as always", async () => {
    await examMap((m) => ({ ...m, confirmed: true }));
    const r = await look();
    expect(r.plan).toMatchObject({ classId: MKT.id });
    expect(r.check).toBeUndefined();
  });
});

// Point 8, a SOURCE PIN (not behavior): somethingOn() knows the cards App and Sweep draw only by their class names. A
// renamed class would let Milo's once-a-day word cover a card, with no other test failing.
describe("point 8: the card names somethingOn() looks for are the ones App.tsx and Sweep.tsx draw", () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, "../src/renderer", f), "utf8");
  const drawn = read("App.tsx") + read("Sweep.tsx");
  const listed = JSON.parse(/const BY_APP = (\[[^\]]*\])/.exec(read("onScreen.ts"))![1]) as string[];
  it("lists them", () => {
    expect(listed).toEqual(["offer", "got-it", "mc", "ear-ring", "pf", "hud"]);
  });
  it.each(["offer", "got-it", "mc", "ear-ring", "pf", "hud"])("%s is a class there", (name) => {
    expect(drawn).toMatch(new RegExp(`className=(?:"|\\{\`|\\{[^}]*")(?:[^"\`]* )?${name}(?![\\w-])`));
  });
});
