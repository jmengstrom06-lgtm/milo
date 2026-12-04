// The Kit's IPC, replaying the owner's Dec 4 session (log 18:07:51 to 18:08:38): one class per task, pinned for
// every step. No AI: the study set is the one the log recorded.
import { describe, it, expect, vi, beforeEach } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({ dir: "", handlers: new Map<string, (...a: any[]) => any>() }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-kit-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
const SET = { title: "CH08 Confidence Intervals: proportions", subject: "Statistics", say: "Here are 10 cards on confidence intervals for a proportion.", lesson: null, items: [{ kind: "card", skill: "Margin of error formula", prompt: "Margin of error for a proportion?", answer: "ME", hint: "", steps: [] }] };
vi.mock("../src/main/kit", async () => ({ ...((await vi.importActual("../src/main/kit")) as object), makeStudySet: async () => ({ ok: true, data: SET }), makeNote: async () => ({ ok: true, data: { title: "Note", course: "American Writers", body: "x", say: "ok" } }) }));

import { kitTask, registerKit } from "../src/main/kitipc";
import { onLog } from "../src/main/blackbox";
import { screenSeen } from "../src/main/taskClass";
import { convo } from "../src/main/convoState";

const ENGL = "cmwmii5lb0";
const STAT = "cmwmii5lb1";
const CLASSES = [
  { id: "cmwmii5lb4", name: "Introduction to Criminal Justice", code: "CRJU 20413", subject: "history", color: "#fbbf24" },
  { id: ENGL, name: "American Writers", code: "ENGL 20503", subject: "english", color: "#a78bfa" },
  { id: "cmwmii5lb2", name: "Understanding the Earth", code: "GEOL 10113", subject: "science", color: "#34d399" },
  { id: STAT, name: "Statistical Analysis", code: "INSC 20153", subject: "stats", color: "#38bdf8" },
  { id: "cmwmii5lb3", name: "Organizational Behavior and Management", code: "MANA 30253", subject: "business", color: "#60a5fa" },
];
const SEEN = "A D2L stats homework: CH08 confidence intervals, problem 37 on voter sentiment.";
// the five marks from the log, in order
const MARKS = ["Point estimate of proportion", "Confidence interval formula", "Margin of error formula", "Standard error of proportion", "Critical z values"];

const lines: { ch: string; class: string; task: number }[] = [];
onLog((src: string, ev: string, l: any) => void (src === "kit" && ev === "class" && lines.push({ ch: l.ch, class: l.class, task: l.task })));
const screen = { front: "Google Chrome", tab: { url: "", title: "" } };
registerKit({
  captureJpeg: async () => null,
  frontApp: async () => screen.front,
  pressKeys: async () => {},
  setOverlayFocusable: () => {},
  activeTab: async () => screen.tab,
  windowTitle: async () => "",
  courses: async () => [{ id: 111111, name: "Statistical Analysis", short: "Statistical Analysis", code: "INSC-20153-080" }],
});
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a));
const memory = () => JSON.parse(fs.readFileSync(path.join(h.dir, "study-memory.json"), "utf8")).skills as Record<string, { classId?: string }>;

beforeEach(() => {
  // the American Writers tab was on, as it was that evening
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: CLASSES, active: ENGL }));
  fs.rmSync(path.join(h.dir, "study-memory.json"), { force: true });
  kitTask.forget();
  screenSeen.clear();
  convo.forget();
  lines.length = 0;
  screen.tab = { url: "", title: "" };
});

describe("a step never works out a class from its own argument (the kit:mark flip)", () => {
  it("marks in an American Writers task stay American Writers, whatever the skill is called", async () => {
    // old code: kit:mark "Confidence interval formula" re-resolved to Statistical Analysis in the middle of the quiz
    for (const skill of MARKS) await call("kit:mark", skill, true);
    await call("kit:mastery");
    expect(lines.map((l) => l.class)).toEqual(Array(6).fill("American Writers"));
  });
  it("kit:class-for names only a class the words name: never the tab that happens to be on", async () => {
    expect(await call("kit:class-for", "make flashcards on this")).toBeNull();
    expect((await call("kit:class-for", "flashcards for my stats class"))?.id).toBe(STAT);
  });
});

describe("the Dec 4 run, replayed", () => {
  it("stats homework on screen + 'make flashcards on this': Statistical Analysis, and a 5-step quiz keeps that one class", async () => {
    screenSeen.note(SEEN); // Milo's "handle this" card had just described the screen
    const t = await call("kit:task-class", { request: "make flashcards on this", app: "study", portal: "" });
    expect(t.ask).toBeNull();
    expect(t.classId).toBe(STAT);
    await call("kit:study", "make flashcards on this", "cards", 10);
    await call("kit:mastery");
    for (const skill of MARKS) await call("kit:mark", skill, true);
    await call("kit:mastery");
    expect(lines).toHaveLength(8);
    expect(new Set(lines.map((l) => l.class))).toEqual(new Set(["Statistical Analysis"]));
    expect(new Set(lines.map((l) => l.task))).toEqual(new Set([t.task]));
    expect(Object.values(memory()).map((s) => s.classId)).toEqual(Array(5).fill(STAT));
    // and what was made does not clash with that class
    expect(await call("kit:file-check", { content: `${SET.title}. ${SET.subject}`, classId: STAT })).toEqual({ ok: true });
  });
  it("the D2L course open in Chrome decides it too", async () => {
    screen.tab = { url: "https://tcu.brightspace.com/d2l/le/content/111111/viewContent/5/View", title: "CH08 Homework" };
    const t = await call("kit:task-class", { request: "make flashcards on this", app: "study", portal: "https://tcu.brightspace.com/d2l/home" });
    expect([t.classId, t.how]).toEqual([STAT, "screen-course"]);
  });
  it("a named class wins over the screen", async () => {
    screenSeen.note(SEEN);
    const t = await call("kit:task-class", { request: "make flashcards on this for American Writers", app: "study" });
    expect([t.classId, t.how]).toEqual([ENGL, "named"]);
  });
  it("nothing on screen, nothing named, no recent task: Milo asks (2 or 3 choices) and pins nothing", async () => {
    const t = await call("kit:task-class", { request: "make flashcards on this", app: "study" });
    expect(t.classId).toBeNull();
    expect(t.ask.options.length).toBeGreaterThanOrEqual(2);
    expect(t.ask.options.length).toBeLessThanOrEqual(3);
    expect(kitTask.current()).toBeNull();
    // the student taps Statistical Analysis on the card: that is the class, for every step
    const picked = await call("kit:task-class", { request: "make flashcards on this", app: "study", classId: STAT });
    expect([picked.classId, picked.how]).toEqual([STAT, "card"]);
    await call("kit:mark", "Margin of error formula", true);
    expect(lines.at(-1)?.class).toBe("Statistical Analysis");
  });
  it("answering the question by voice ('the stats one') pins that class", async () => {
    await call("kit:task-class", { request: "make flashcards on this", app: "study" });
    const { resolveTurn } = await import("../src/main/convoState");
    const r = await resolveTurn(convo, "the stats one", async () => []);
    expect(r.kind).toBe("rewrite");
    const t = await call("kit:task-class", { request: "make flashcards on this", app: "study" });
    expect(t.classId).toBe(STAT);
  });
  it("the last task's class carries to a follow-up task for 20 minutes", async () => {
    screenSeen.note(SEEN);
    await call("kit:task-class", { request: "make flashcards on this", app: "study" });
    screenSeen.clear();
    const t = await call("kit:task-class", { request: "now make a practice test", app: "study" });
    expect([t.classId, t.how]).toEqual([STAT, "recent"]);
  });
  it("a stats set headed for American Writers is not filed silently: Milo asks", async () => {
    await call("kit:class-active", ENGL); // the task's class is the tab the student tapped
    const r = await call("kit:file-check", { content: `${SET.title}. ${SET.subject}`, classId: ENGL });
    expect(r.ok).toBe(false);
    expect(r.options.map((o: { id: string }) => o.id)).toEqual([STAT, ENGL]);
  });
  it("a note goes under the task's class, not one the writer guessed", async () => {
    screenSeen.note(SEEN);
    await call("kit:task-class", { request: "make notes on this", app: "notes" });
    const r = await call("kit:note-make", "make notes on this");
    expect(r.data.course).toBe("Statistical Analysis");
  });
});
