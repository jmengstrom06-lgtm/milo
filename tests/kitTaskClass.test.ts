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

const PORTAL = "https://tcu.brightspace.com/d2l/home";
const D2L_TAB = { url: "https://tcu.brightspace.com/d2l/le/content/111111/viewContent/5/View", title: "CH08 Homework" };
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
  courses: async () => [{ id: 111111, name: "Statistical Analysis", short: "Statistical Analysis", code: "INSC-20153-080" }, { id: 222222, name: "Understanding the Earth", short: "Understanding the Earth", code: "GEOL-10113-020" }],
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
    screen.tab = D2L_TAB; // and the homework's D2L page was the tab in front
    const t = await call("kit:task-class", { request: "make flashcards on this", app: "study", portal: PORTAL });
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
    screen.tab = D2L_TAB;
    const t = await call("kit:task-class", { request: "make flashcards on this", app: "study", portal: "https://tcu.brightspace.com/d2l/home" });
    expect([t.classId, t.how]).toEqual([STAT, "screen-course"]);
  });
  it("a named class wins over the screen", async () => {
    screen.tab = D2L_TAB;
    const t = await call("kit:task-class", { request: "make flashcards on the reading for American Writers", app: "study", portal: PORTAL });
    expect([t.classId, t.how]).toEqual([ENGL, "named"]);
  });
  it("only a subject on screen: Milo asks with that class first, he doesn't save on it", async () => {
    screenSeen.note(SEEN);
    const t = await call("kit:task-class", { request: "make flashcards on this", app: "study" });
    expect(t.classId).toBeNull();
    expect(t.ask.options[0].id).toBe(STAT);
  });
  it("a follow-up inside the same lesson keeps that lesson's class (no new decision, no new task)", async () => {
    screen.tab = D2L_TAB; // the guide being taught is open in the stats course
    const LESSON = { followUp: true, soft: true, lesson: 'From the student\'s study guide, the section "Chapter 8":', context: "Chapter 8 notes" };
    const t = await call("kit:task-class", { request: "quiz me on this section", app: "study", portal: PORTAL, ...LESSON });
    expect(t.classId).toBe(STAT);
    screen.tab = { url: "", title: "American Writers - ENGL 20503" }; // the student has since switched tabs
    const f = await call("kit:task-class", { request: "now flashcards on it", app: "study", portal: PORTAL, ...LESSON });
    expect([f.classId, f.task]).toEqual([STAT, t.task]);
    await call("kit:mark", "Margin of error", true);
    expect(lines.at(-1)).toMatchObject({ class: "Statistical Analysis", task: t.task });
  });
  it("re-review 1: a stats Kit task hours ago, then a Bio lesson: 'quiz me on this' is never recorded under Stats", async () => {
    kitTask.start(STAT, "screen-course", Date.now() - 3 * 3600e3); // stats flashcards, hours ago
    const BIO = { followUp: true, soft: true, lesson: 'From the student\'s study guide, the section "Lab 2: The Cell":', context: "Lab 2: The Cell. Organelles, mitosis and meiosis, DNA and RNA, enzymes, photosynthesis." };
    const t = await call("kit:task-class", { request: "quiz me on this", app: "study", ...BIO });
    expect(t.classId).not.toBe(STAT);
    expect(t.classId).toBeNull(); // the lesson's subject is only a hint: unfiled, the science class first on the chip
    expect(t.suggest[0].id).toBe("cmwmii5lb2");
    await call("kit:mark", "Mitosis", true);
    expect(memory()["Mitosis"].classId).toBeNull();
    expect(lines.filter((l) => l.class === "Statistical Analysis")).toEqual([]);
    // even a stats task one minute ago does not leak into the lesson
    kitTask.forget();
    kitTask.start(STAT, "screen-course", Date.now() - 60e3);
    expect((await call("kit:task-class", { request: "quiz me on this", app: "study", ...BIO })).classId).toBeNull();
    // with the Bio guide's own course open, the lesson files under that class
    const GEO_TAB = { url: "https://tcu.brightspace.com/d2l/le/content/222222/viewContent/9/View", title: "Lab Final study guide" };
    screen.tab = GEO_TAB;
    kitTask.forget();
    kitTask.start(STAT, "screen-course", Date.now() - 60e3);
    expect((await call("kit:task-class", { request: "quiz me on this", app: "study", portal: PORTAL, ...BIO })).classId).toBe("cmwmii5lb2");
  });
  it("final check: Milo's screen note or the doc he last talked about never confirm a class; a real tab title does", async () => {
    screenSeen.note("A Statistical Analysis homework (INSC 20153) on confidence intervals.");
    convo.focusDoc("guide", "Statistical Analysis Exam Study Guide", null);
    const t = await call("kit:task-class", { request: "make flashcards on this", app: "study" });
    expect([t.classId, t.ask?.options[0].id]).toEqual([null, STAT]);
    screen.tab = { url: "https://docs.google.com/document/d/x/edit", title: "INSC 20153 notes - Google Docs" };
    expect((await call("kit:task-class", { request: "make flashcards on this", app: "study" })).classId).toBe(STAT);
  });
  it("re-review 5: after a clash, the clashed class is not 'the last task' for the next request", async () => {
    await call("kit:class-active", ENGL);
    await call("kit:file-check", { content: `${SET.title}. ${SET.subject}`, classId: ENGL });
    const t = await call("kit:task-class", { request: "now make a practice test", app: "study" });
    expect(t.classId).toBeNull();
    expect(t.ask).not.toBeNull();
  });
  it("blocker 2: after a clash the task has no class, so the quiz records nothing under the wrong one", async () => {
    await call("kit:class-active", ENGL);
    const r = await call("kit:file-check", { content: `${SET.title}. ${SET.subject}`, classId: ENGL });
    expect(r.ok).toBe(false);
    expect(kitTask.current()?.classId).toBeNull();
    for (const skill of MARKS) await call("kit:mark", skill, true);
    expect(Object.values(memory()).map((s) => s.classId)).toEqual(Array(5).fill(null));
    expect(lines.filter((l) => l.ch === "kit:mark" && l.class === "American Writers")).toEqual([]);
    // the student picks Statistical Analysis on the card: from then on, that class
    await call("kit:task-class", { request: "make flashcards on this", classId: STAT });
    await call("kit:mark", MARKS[0], true);
    expect(memory()[MARKS[0]].classId).toBe(STAT);
  });
  it("a drawing or a table is never held up by 'which class?': unfiled, with classes for the chip", async () => {
    screenSeen.note(SEEN);
    for (const app of ["sketch", "sheet"]) {
      const t = await call("kit:task-class", { request: "draw this", app });
      expect([app, t.ask, t.classId]).toEqual([app, null, null]);
      expect(t.suggest[0].id).toBe(STAT);
    }
    expect((await call("kit:task-class", { request: "make flashcards on this", app: "study" })).ask).not.toBeNull(); // content depends on the class: asked first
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
    screen.tab = D2L_TAB;
    await call("kit:task-class", { request: "make flashcards on this", app: "study", portal: PORTAL });
    screen.tab = { url: "", title: "" };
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
    screen.tab = D2L_TAB;
    await call("kit:task-class", { request: "make notes on this", app: "notes", portal: PORTAL });
    const r = await call("kit:note-make", "make notes on this");
    expect(r.data.course).toBe("Statistical Analysis");
  });
});
