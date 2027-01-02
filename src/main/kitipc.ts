// IPC for Milo's Kit + its storage (notes, pocket, study memory) in the app's data folder.

import { app, clipboard, ClipboardItem, ipcMain, nativeImage } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { asJob, openJob, refusedText, type How as JobEnd } from "./bigJob";
import { log as bb } from "./blackbox";
import { andSay, fitWords, setKind, setOf } from "./monthWords";
import { bridgeConnected, call as ext } from "./bridge";
import { classById, classLine, classNamed, loadClasses, onClassesSaved, parseClasses, saveClasses, type Klass } from "./classes";
import { unfileClasses } from "./library";
import { work } from "./work";
import { askedWhichClass, convo } from "./convoState";
import { classForCourse, courseIdInUrl, decideClass, fileClash, plainNote, screenSeen, taskPin, type How, type ScreenHints } from "./taskClass";
import { aboutProblem, buildClassGuide, type GuideFocus, type GuideResult, wantsClassGuide, docRequests, folderName, GUIDE_FOLDER } from "./classGuide";
import { guideDeps } from "./classGuideWire";
import { putBack, saveClipboard } from "./clip";
import { classRoad, REFERS_TO_SCREEN } from "./classSet";
import { classFilesOn, firstUse, indexClass, loadIndex, neverUsed, noteOfClass, setClassFiles, sweepRemovedClasses } from "./classFiles";
import { docsCreateIn, docsFile, googleConnect } from "./google";
import { registerStudyMap } from "./studyIpc";
import { registerStudyLesson } from "./studyLessonIpc";
import { registerStudyToday } from "./studyTodayIpc";
import { readSafe, writeSafe } from "./safeFile";
import { dueTopics, recordAnswer, topicStates, weakTopics } from "./studyStore";
import { askNotes, tableOps, checkStudy, generateImage, makeNote, makePlan, makeSketch, makeStudySet, makeTable, setClassCtx } from "./kit";

type Deps = {
  /** what Milo knows about a class, as lines for the prompt (src/main/classMemory.ts) */
  about?: (classId: string) => string;
  /** The address of the homework tab, also when the student types to Milo in front of it. */
  homeworkTab?: () => Promise<string>;
  /** The problem he names, read from the homework that is open. */
  homeworkProblem?: (said: string) => Promise<(GuideFocus & { course: number }) | { ask: string } | null>;
  captureJpeg: () => Promise<string | null>;
  frontApp: () => Promise<string>;
  /** The front browser tab (address and title), "" when the front app isn't a browser. */
  activeTab?: (app: string) => Promise<{ url: string; title: string }>;
  /** The front window's title (a PDF or Word file's name). */
  windowTitle?: () => Promise<string>;
  /** The student's D2L courses (cached when warm). */
  courses?: (portal: string) => Promise<{ id: number; name: string; short: string; code: string }[]>;
  pressKeys: (k: string) => Promise<void>;
  setOverlayFocusable: (on: boolean) => void;
};

/** The steps that make something for the student (their boxes read { ok: false, text }). */
const MAKES = new Set(["kit:study", "kit:sketch", "kit:table", "kit:table-ops", "kit:note-make", "kit:notes-ask", "kit:plan", "kit:guide"]);
const dataFile = (name: string) => path.join(app.getPath("userData"), name);
function load<T>(name: string, fallback: T): T {
  return readSafe<T>(() => dataFile(name), (v) => !!v && typeof v === "object" && Array.isArray(v) === Array.isArray(fallback)) ?? fallback;
}
/** false: it could not be saved (a full disk), and the file is as it was. */
function save(name: string, v: unknown): boolean {
  try {
    writeSafe(dataFile(name), JSON.stringify(v, null, 1));
    return true;
  } catch (e) {
    bb("kit", "save_failed", { name, error: (e as Error).message });
    return false;
  }
}

export type Note = { id: string; title: string; course: string; body: string; created: number; updated: number; /** its Google Doc */ doc?: string; /** a study guide Milo built (never counted as class material) */ kind?: "guide" };
/** Add a note from elsewhere in Milo (lecture notes). Returns it, or null when it could not be saved. */
export const allNotes = () => load<Note[]>("notes.json", []);
let noteChange: (gone?: string) => void = () => {};
/** A note was written, changed or deleted here (`gone`: its id). sync.ts tells the account. */
export const onNotesChange = (fn: (gone?: string) => void) => void (noteChange = fn);
const saveNotes = (l: Note[], gone?: string): boolean => { const ok = save("notes.json", l); if (ok) noteChange(gone); return ok; };
/** From the account: notes as another device has them, and ids that were deleted there. */
export function takeNotes(put: Note[], drop: string[]): boolean {
  const had = load<Note[]>("notes.json", []), by = new Map(put.map((n) => [n.id, n]));
  const l = had.filter((n) => !drop.includes(n.id)).map((n) => { const x = by.get(n.id); return by.delete(n.id), x ?? n; });
  return save("notes.json", [...[...by.values()].sort((a, b) => b.created - a.created), ...l]);
}
export function addNote(n: { title: string; course: string; body: string }): Note | null {
  const notes = load<Note[]>("notes.json", []);
  const note: Note = { id: Date.now().toString(36), title: n.title.slice(0, 200), course: n.course.slice(0, 80) || "General", body: n.body.slice(0, 100000), created: Date.now(), updated: Date.now() };
  notes.unshift(note);
  return saveNotes(notes) ? note : null;
}
export function setNoteCourse(id: string, course: string) {
  const notes = load<Note[]>("notes.json", []);
  const n = notes.find((x) => x.id === id);
  if (!n) return;
  n.course = course.slice(0, 80);
  n.updated = Date.now();
  saveNotes(notes);
}
export function removeNote(id: string) {
  saveNotes(load<Note[]>("notes.json", []).filter((x) => x.id !== id), id);
}
export type PocketItem = { id: string; text: string; from: string; at: number };
type Memory = { skills: Record<string, { right: number; wrong: number; last: number; classId?: string | null }> };

/** A drawing, a table or a plan is the same whatever the class: never held up by "which class?". Made first, saved
 *  unfiled when the class isn't clear, with a one-tap "File it under..." chip. */
const SOFT_APPS = new Set(["sketch", "sheet", "planner"]);
/** The Kit task in play and its class (taskClass.ts). One per Milo. */
export const kitTask = taskPin();
const within = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

const EMPTY = { ok: false as const, text: "It came back empty. Ask me again." };
export function registerKit(d: Deps) {
  // a removed class's kept files and its exam map go with it
  sweepRemovedClasses();
  onClassesSaved(sweepRemovedClasses);
  /** Every Kit step is tailored to the class of the task in play. The class was decided once, when the task started
   *  (kit:task-class): a step never works out a class from its own arguments. (Dec 4: it did, from the first
   *  argument, so `kit:mark "Confidence interval formula"` was stats and `kit:mark "Margin of error formula"`
   *  was whatever tab was on.) */
  const stepClass = (): Klass | null => {
    const t = kitTask.current();
    return t ? classById(t.classId) : classById(loadClasses().active);
  };
  const handle = (ch: string, fn: (e: Electron.IpcMainInvokeEvent, ...a: any[]) => unknown) =>
    ipcMain.handle(ch, async (e, ...a) => {
      const c = stepClass();
      setClassCtx(classLine(c) + (c ? d.about?.(c.id) ?? "" : ""));
      if (c) bb("kit", "class", { ch, class: c.name, task: kitTask.current()?.task ?? 0 });
      if (!MAKES.has(ch)) return fn(e, ...a);
      // a crash while making something is an answer too: the box stops spinning and says so
      try {
        return await fn(e, ...a);
      } catch (err) {
        bb("kit", "crashed", { ch, error: (err as Error).message.slice(0, 160) });
        return { ok: false, text: "Something broke on my side. Try that again." };
      }
    });

  /** What the app already knows about the screen, cheaply (no AI): the D2L course open in the browser, the tab or
   *  window title, Milo's last one-line description of the screen, and the page text when the extension has it. */
  async function screenHints(portal: string, said = ""): Promise<ScreenHints> {
    const classes = loadClasses().classes;
    const front = await within(d.frontApp(), 1200, "");
    const tab = d.activeTab ? await within(d.activeTab(front), 1500, { url: "", title: "" }) : { url: "", title: "" };
    const win = !tab.title && d.windowTitle && !/milo|electron/i.test(front) ? await within(d.windowTitle(), 1500, "") : "";
    // (a guide about a problem of the homework: the class is the one of the homework, also with Milo's chat in front of it)
    const ou = courseIdInUrl(tab.url) || (d.homeworkTab && wantsClassGuide(said) && aboutProblem(said) ? courseIdInUrl(await within(d.homeworkTab(), 2500, "")) : 0);
    let courseClassId: string | null = null;
    if (ou && portal && d.courses) {
      const list = await within(d.courses(portal), 1500, []);
      courseClassId = classForCourse(list.find((c) => c.id === ou), classes)?.id ?? null;
    }
    let text = "";
    if (bridgeConnected() && /Google Chrome/i.test(front)) {
      const snap = await ext<{ text?: string; canvasHeavy?: boolean }>("snapshot", { max: 4 }, 1500).catch(() => null);
      if (snap?.text && !snap.canvasHeavy) text = snap.text.slice(0, 6000);
    }
    const doc = convo.snapshot().doc;
    // real titles (the browser tab, the front window) can confirm a class; Milo's own words about the screen
    // (his description, the doc he last talked about) only pre-select the card
    return { courseClassId, titles: [tab.title, win].filter(Boolean), hints: [screenSeen.recent(), doc && Date.now() - doc.at < 5 * 60e3 ? doc.title : ""].filter(Boolean), text };
  }
  /** The class the student just picked by voice for Milo's "which class?" ("the stats one"). */
  let asked = 0;
  const answered = (): string | null => {
    const c = convo.snapshot().course;
    return asked && c && c.at >= asked && Date.now() - asked < 3 * 60e3 && classById(String(c.id)) ? String(c.id) : null;
  };

  /** Page text (via the Chrome extension) + a screenshot, when the request is about what's on screen. */
  async function screen(request: string, force = false) {
    if (!force && !REFERS_TO_SCREEN.test(request)) return {};
    const front = await d.frontApp().catch(() => "");
    let pageText: string | undefined;
    if (bridgeConnected() && /Google Chrome|Electron|Milo/i.test(front)) {
      const snap = await ext<{ text?: string; canvasHeavy?: boolean }>("snapshot", { max: 10 }, 8000).catch(() => null);
      if (snap?.text && !snap.canvasHeavy) pageText = snap.text;
    }
    const jpeg = (await d.captureJpeg()) ?? undefined;
    return { pageText, jpeg };
  }

  // ---- Study Deck
  /** The set being made for the window, until it is there: the student can leave it. */
  let making: { id: string; left: boolean; open: boolean } | null = null;
  const growingSets = new Map<string, { left: boolean }>();
  handle("kit:study", async (e, request: string, mode: "worked" | "practice" | "cards" | "test" | "learn", count: number, context?: string, extra?: { topics?: string[]; id?: string; stop?: string }) => {
    // the student left this request before its set was on screen: nothing more is asked for it
    if (typeof extra?.stop === "string") {
      if (making?.id === extra.stop) making.left = true;
      const set = growingSets.get(extra.stop);
      if (set) set.left = true;
      return { ok: false as const, text: "" };
    }
    if (making && !making.open) making.left = true; // another set is wanted now
    const id = typeof extra?.id === "string" && /^[\w-]{1,40}$/.test(extra.id) ? extra.id : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const mine = { id, left: false, open: false };
    making = mine;
    // this class's weak spots only: a stats miss never shapes a marketing set
    const k = stepClass();
    const weak = weakTopics(topicStates(k?.id ?? null)).map((s) => s.name);
    const n = Math.max(1, Math.min(20, Number(count) || (mode === "worked" ? 1 : mode === "test" ? 8 : mode === "learn" ? 3 : 5)));
    const ask = String(request ?? "");
    const keys = Array.isArray(extra?.topics) ? extra.topics.filter((t): t is string => typeof t === "string").slice(0, 60) : [];
    // from the class's own files, with a receipt on every item, unless it is about something else in front of him
    const way = context ? null : classRoad({ k, request: ask, mode, count: n, weak, keys, id });
    if (way?.road === "none") return { ok: false as const, text: way.text };
    const tell = (ch: string, ...x: unknown[]) => {
      try {
        e.sender.send(ch, ...x);
      } catch {
        /* the window is gone */
      }
    };
    const kind = setKind(mode, n);
    if (way?.road === "class") {
      const o = kind ? await openJob(kind, n, 0) : null; // (their files go along as words)
      if (o && !o.ok) return { ok: false as const, text: refusedText(kind!, o.refused, setOf(mode)), ...(fitWords(kind!, o.refused.fits) ? { fits: o.refused.fits } : {}) };
      const left = () => mine.left || !!e.sender.isDestroyed?.(), over = async (how: JobEnd) => (o ? o.job.end(left() && how === "failed" ? "stopped" : how) : "");
      if (left()) return void over("stopped"), { ok: false as const, text: "" }; // (they left while room was asked for)
      growingSets.set(id, mine);
      const go = () => way.go({
        left,
        opened: () => (mine.open = true),
        step: (line, set) => tell("kit:study-progress", line, set),
        // (it opened early: the job is over with its last question. What is there can be used, however few came)
        more: (m) => (m.done && (growingSets.delete(id), void over("done")), tell("kit:study-more", m)),
      });
      return (o ? o.job.in(go) : go()).then(async (r) => {
        if (mine.open) return r;
        growingSets.delete(id);
        const made = r.ok && !r.data.items.length ? EMPTY : r, back = await over(made.ok ? "done" : "failed");
        return made.ok || !back ? made : { ...made, text: andSay(made.text, back) };
      }, (err) => (void over("failed"), Promise.reject(err)));
    }
    const src = way?.screen ? await screen(ask, way.screen === "sure") : {};
    const make = () => makeStudySet(ask, { mode, count: n, weak, ...src, context: typeof context === "string" && context ? context : way?.about });
    // (with nothing in it there is nothing to use: that failed)
    const full = async () => { const r = mine.left ? { ok: false as const, text: "" } : await make(); return r.ok && !r.data.items.length ? EMPTY : r; };
    const r = await (kind ? asJob(kind, n, full, () => mine.left, { pages: src.jpeg ? 1 : 0, called: setOf(mode) }) : make());
    if (r.ok && way?.tried) r.data.items = r.data.items.map((i) => ({ ...i, src: null, checked: "none" }));
    return r;
  });
  handle("kit:check", async (_e, item: { id?: string; prompt: string; answer: string; skill?: string }, student: string) => {
    const classId = stepClass()?.id ?? null; // before the check: the student may tap another class while it runs
    const r = await checkStudy(item, String(student ?? ""));
    if (r.ok && item.skill) {
      // first, so the one time move of the old file (studyStore.ts) never sees the answer written below
      recordAnswer({ classId, topic: item.skill, right: r.data.correct, item: item.id });
      const mem = load<Memory>("study-memory.json", { skills: {} });
      const s = (mem.skills[item.skill] ??= { right: 0, wrong: 0, last: 0 });
      if (r.data.correct) s.right++;
      else s.wrong++;
      s.last = Date.now();
      save("study-memory.json", mem);
    }
    return r;
  });
  handle("kit:mark", (_e, skill: string, correct: boolean, item?: string) => {
    recordAnswer({ classId: stepClass()?.id ?? null, topic: String(skill), right: !!correct, item });
    const mem = load<Memory>("study-memory.json", { skills: {} });
    const s = (mem.skills[String(skill)] ??= { right: 0, wrong: 0, last: 0 });
    if (correct) s.right++;
    else s.wrong++;
    s.last = Date.now();
    s.classId = stepClass()?.id ?? null; // the task's class, never one guessed from the skill's name
    save("study-memory.json", mem);
    return true;
  });
  /** How well the student knows each topic of this class, by topic key (topicKey.ts). */
  handle("kit:mastery", () =>
    Object.fromEntries(topicStates(stepClass()?.id ?? null).map((s) => [s.key, { name: s.name, right: s.right, wrong: s.wrong, mastery: s.mastery, due: s.due, missed: s.missed }]))
  );
  /** "My weak spots": what they get wrong in this class, then what is due to come back. */
  handle("kit:weak", () => {
    const now = Date.now();
    const states = topicStates(stepClass()?.id ?? null, now);
    const weak = weakTopics(states, 8);
    const due = dueTopics(states, now).filter((s) => !weak.includes(s));
    return [...weak, ...due].slice(0, 8).map((s) => ({ skill: s.name, right: s.right, wrong: s.wrong, mastery: s.mastery, due: s.due }));
  });

  // ---- Sketch
  handle("kit:sketch", async (_e, request: string, context?: string) => {
    // a section of the study guide just taught: sketch from that, not from whatever's on screen now
    if (typeof context === "string" && context.trim()) return makeSketch(String(request ?? ""), context.slice(0, 6000));
    const src = await screen(String(request ?? ""));
    return makeSketch(String(request ?? ""), src.pageText ?? "");
  });
  handle("kit:image", (_e, prompt: string) => generateImage(String(prompt ?? "")));
  handle("kit:has-images", () => !!process.env.OPENAI_API_KEY);

  // ---- Sheet
  const COPIED_T = /\b(copied|clipboard|what i copied|pasted?)\b/i;
  handle("kit:table", async (_e, request: string) => {
    const q = String(request ?? "");
    if (COPIED_T.test(q)) return makeTable(q, (await clipboard.readText()).slice(0, 8000));
    const src = await screen(q);
    return makeTable(q, src.pageText ?? "");
  });

  const COPIED = /\b(copied|clipboard|i copied|what i copied|pasted?)\b/i;
  handle("kit:table-ops", async (_e, request: string, t: { columns: string[]; rows: (string | number)[][] }, stats: string) => {
    const q = String(request ?? "");
    let extra = COPIED.test(q) ? (await clipboard.readText()).slice(0, 8000) : "";
    if (!extra && /\b(screen|this page|on here|from (the|my) (page|screen))\b/i.test(q)) extra = (await screen(q, true)).pageText ?? "";
    return tableOps(q, { columns: Array.isArray(t?.columns) ? t.columns.slice(0, 30) : [], rows: Array.isArray(t?.rows) ? t.rows.slice(0, 500) : [] }, String(stats ?? "").slice(0, 3000), extra);
  });

  // ---- Charts out of Milo: copy as an image (paste into Docs, Word, Slides) or save a PNG.
  handle("kit:copy-image", async (_e, dataUrl: string) => {
    const img = nativeImage.createFromDataURL(String(dataUrl ?? ""));
    if (img.isEmpty()) return false;
    try {
      await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(img.toPNG())], { type: "image/png" }) })]);
      return true;
    } catch {
      return false;
    }
  });
  handle("kit:save-image", (_e, dataUrl: string, name: string) => {
    const img = nativeImage.createFromDataURL(String(dataUrl ?? ""));
    if (img.isEmpty()) return null;
    const safe = String(name || "Milo chart").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "Milo chart";
    const file = path.join(app.getPath("downloads"), `${safe}.png`);
    fs.writeFileSync(file, img.toPNG());
    execFile("open", ["-R", file]);
    return file;
  });
  // Open the table in Excel / Numbers (CSV in Downloads, opened with the default app).
  handle("kit:open-csv", (_e, title: string, columns: string[], rows: (string | number)[][]) => {
    const cell = (v: unknown) => {
      const t = String(v ?? "");
      return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const csv = [columns, ...rows].map((r) => (r ?? []).map(cell).join(",")).join("\n");
    const safe = String(title || "Milo sheet").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "Milo sheet";
    const file = path.join(app.getPath("downloads"), `${safe}.csv`);
    fs.writeFileSync(file, csv);
    return new Promise((resolve) => execFile("open", [file], (err) => resolve(!err)));
  });

  // ---- Your classes
  ipcMain.handle("kit:classes", () => loadClasses());
  ipcMain.handle("kit:classes-save", (_e, classes: Klass[], active: string | null) => {
    const before = loadClasses().classes, saved = saveClasses({ classes: Array.isArray(classes) ? classes : [], active: active ?? null });
    // a removed class's work stays, just unfiled. (Only that one's: what came from another device can be ahead of its class)
    const off = before.filter((c) => !saved.classes.some((x) => x.id === c.id)).map((c) => c.id);
    unfileClasses(off), work.unfile(off);
    return saved;
  });
  ipcMain.handle("kit:class-active", (_e, id: string | null) => {
    const s = loadClasses();
    // the student tapped a class tab (or reopened something saved under it): that is the task's class now
    if ((kitTask.current()?.classId ?? null) !== (id || null)) kitTask.start(id || null, "tab");
    return saveClasses({ ...s, active: id || null });
  });
  // Only a class the words name. It used to fall back to whichever class tab was on.
  ipcMain.handle("kit:class-for", (_e, text: string) => classNamed(String(text ?? "")));
  /** A Kit task starts: decide its class ONCE (taskClass.ts) and pin it for every step that follows. `classId`:
   *  the student tapped it on Milo's "which class?" card. `soft`: never hold this one up with a question. */
  ipcMain.handle("kit:task-class", async (_e, q: { request?: string; app?: string; portal?: string; classId?: string | null; soft?: boolean; followUp?: boolean; lesson?: string; context?: string }) => {
    const s = loadClasses();
    const request = String(q?.request ?? "").slice(0, 400);
    const done = (classId: string | null, how: How, confidence: number, why: string) => {
      const t = kitTask.start(classId, how, Date.now(), lesson || undefined);
      asked = 0;
      const c = classById(classId);
      bb("kit", "task_class", { task: t.task, app: q?.app ?? "", class: c?.name ?? null, how, confidence, why });
      return { task: t.task, classId: c?.id ?? null, how, class: c, ask: null, suggest };
    };
    let suggest: { id: string; label: string }[] = [];
    // A follow-up on a study-guide lesson ("quiz me on this section"). The lesson is not a Kit task, so the pin
    // is reused only when it was made for this same lesson, under 20 minutes ago. A pin from some other task
    // (stats flashcards hours ago, then a Bio lesson) is never reused: the class is worked out from the lesson.
    const lesson = q?.followUp ? String(q.lesson ?? "").slice(0, 200) : "";
    const picked = !!q && "classId" in q && q.classId !== undefined;
    const mine = lesson && !picked ? kitTask.forLesson(lesson) : null;
    if (mine) {
      const c = classById(mine.classId);
      return { task: mine.task, classId: c?.id ?? null, how: mine.how, class: c, ask: null, suggest: [] };
    }
    if (q && "classId" in q && q.classId !== undefined) return done(q.classId && classById(q.classId) ? q.classId : null, "card", 1, "picked on the card");
    const said = answered();
    if (said) return done(said, "named", 0.9, "answered which class");
    const general = q?.app === "notes" && !q?.followUp && !wantsClassGuide(request) && plainNote(request);
    const screen = general ? ({} as ScreenHints) : await screenHints(String(q?.portal ?? ""), request).catch((): ScreenHints => ({}));
    // a lesson is about its own guide: the section's words count as what's on screen, and the class of whatever
    // Kit task came before it does not count at all
    if (q?.followUp) screen.text = `${String(q.context ?? "").slice(0, 4000)}\n${screen.text ?? ""}`;
    const dec = decideClass({ said: request, classes: s.classes, screen, recentClassId: q?.followUp ? null : kitTask.recent(), general, soft: !!q?.soft || SOFT_APPS.has(String(q?.app ?? "")) });
    suggest = (dec.suggest ?? []).map((c) => ({ id: c.id, label: c.name }));
    if (dec.ask) {
      asked = Date.now();
      // "the stats one" answers it by voice (any of their classes, not only the ones on the card)
      askedWhichClass(convo, dec.ask.question, [...dec.ask.options, ...s.classes.filter((c) => !dec.ask!.options.includes(c))], `${request} for my {ref} class`, true);
      bb("kit", "task_class_ask", { app: q?.app ?? "", why: dec.why, options: dec.ask.options.map((c) => c.name) });
      return { task: 0, classId: null, how: dec.how, class: null, suggest: [], ask: { question: dec.ask.question, options: dec.ask.options.map((c) => ({ id: c.id, label: c.name })) } };
    }
    return done(dec.classId, dec.how, dec.confidence, dec.why);
  });
  /** Before filing what Milo made: does its own subject clearly clash with the task's class? Then Milo asks. */
  ipcMain.handle("kit:file-check", (_e, q: { content?: string; classId?: string | null }) => {
    const t = kitTask.current();
    const clash = fileClash(String(q?.content ?? "").slice(0, 600), q?.classId ?? null, loadClasses().classes, t && t.classId === (q?.classId ?? null) ? t.how : "none");
    if (!clash) return { ok: true as const };
    // the set is saved unfiled until the student picks: the task has no class either, so the quiz that follows
    // records nothing under the class it clashed with
    kitTask.unpin();
    bb("kit", "file_clash", { class: classById(q?.classId ?? null)?.name ?? null, options: clash.options.map((c) => c.name) });
    askedWhichClass(convo, clash.question, clash.options, "save this to {ref}", true);
    return { ok: false as const, question: clash.question, options: clash.options.map((c) => ({ id: c.id, label: c.name })) };
  });
  ipcMain.handle("kit:classes-parse", async (_e, text: string, useScreen: boolean) => {
    let t = String(text ?? "");
    if (useScreen) {
      const src = await screen(t, true);
      if (src.pageText) t += `\n\nOn their screen (course list):\n${src.pageText.slice(0, 6000)}`;
    }
    return parseClasses(t);
  });

  // ---- Notes (saved in the app's data folder)
  handle("kit:notes", () => load<Note[]>("notes.json", []));
  handle("kit:note-save", (_e, n: Note) => {
    const notes = load<Note[]>("notes.json", []);
    const clean: Note = {
      id: String(n.id || Date.now().toString(36)),
      title: String(n.title ?? "Untitled").slice(0, 200),
      course: String(n.course ?? "General").slice(0, 80),
      body: String(n.body ?? "").slice(0, 100000),
      created: Number(n.created) || Date.now(),
      updated: Date.now(),
    };
    const i = notes.findIndex((x) => x.id === clean.id);
    const doc = /^https:\/\/docs\.google\.com\//.test(String(n.doc ?? "")) ? String(n.doc) : i >= 0 ? notes[i].doc : undefined;
    if (doc) clean.doc = doc;
    if (n.kind === "guide" || (i >= 0 && notes[i].kind === "guide")) clean.kind = "guide";
    if (i >= 0) notes[i] = clean;
    else notes.unshift(clean);
    if (!saveNotes(notes)) throw new Error("the note was not saved"); // (never "Saved" when it isn't)
    return clean;
  });
  handle("kit:note-delete", (_e, id: string) => {
    saveNotes(load<Note[]>("notes.json", []).filter((x) => x.id !== id), String(id));
    return true;
  });
  handle("kit:note-make", async (_e, request: string) => {
    const notes = load<Note[]>("notes.json", []);
    const src = await screen(String(request ?? ""), /\b(summar|notes? (on|from|about) (this|my screen|the page))/i.test(String(request)));
    const classes = loadClasses().classes.map((c) => c.name);
    const r = await makeNote(String(request ?? ""), { ...src, existingCourses: [...new Set([...classes, ...notes.map((n) => n.course)])] });
    // the note goes under the task's class, not one the writer guessed (General when the task has none)
    if (r.ok && classes.length && kitTask.current()) r.data.course = stepClass()?.name ?? "General";
    return r;
  });
  /** "Make me a study guide for my next stats exam": from the class's own D2L files, into Google Docs
   *  (classGuide.ts). The class is the task's (decided before this runs); without one Milo asks, he doesn't guess. */
  const linkNote = (id: string, url: string) => {
    const notes = load<Note[]>("notes.json", []);
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    n.doc = url;
    n.updated = Date.now();
    saveNotes(notes);
  };
  /** Pressed twice: one guide, and both presses get it. */
  const guides = new Map<string, Promise<GuideResult>>();
  handle("kit:guide", async (e, request: string, portal?: string) => {
    const k = kitTask.current() ? classById(kitTask.current()!.classId) : null;
    if (!k) return { ok: true as const, kind: "ask" as const, say: "Which class is this study guide for?", exam: null };
    const progress = (t: string) => e.sender.send("kit:guide-progress", t), same = `${k.id}|${String(request ?? "").trim().toLowerCase()}`;
    const make = async (): Promise<GuideResult> => {
      try {
        const deps = await guideDeps(String(portal ?? ""), k, {
          notes: () => load<Note[]>("notes.json", []).filter((n) => n.kind !== "guide" && noteOfClass(n, k)).map((n) => ({ title: n.title, body: n.body })),
          saveNote: (n) => {
            const note = addNote(n);
            const notes = load<Note[]>("notes.json", []);
            const mine = note && notes.find((x) => x.id === note.id);
            if (mine) (mine.kind = "guide"), (mine.updated = Date.now()), saveNotes(notes);
            return note;
          },
          linkNote,
        }, progress);
        // (only a homework of this class)
        if (d.homeworkProblem) deps.focus = async () => {
          const f = await d.homeworkProblem!(String(request ?? "").slice(0, 600));
          return f && "course" in f && deps.course && f.course !== deps.course ? null : f;
        };
        deps.big = (pages, run) => asJob("study_guide", undefined, run, undefined, { pages });
        return await buildClassGuide(String(request ?? "").slice(0, 600), k, deps);
      } catch (err) {
        bb("guide", "failed", { error: (err as Error).message.slice(0, 120) });
        return { ok: false as const, text: "I couldn't build that study guide. Try again." };
      }
    };
    const on = guides.get(same) ?? make().finally(() => guides.delete(same));
    guides.set(same, on);
    return on;
  });
  /** The student tapped Connect Google after a guide was kept only in Milo's notes: sign in, then put it in Docs. */
  handle("kit:guide-docs", async (_e, noteId: string) => {
    const n = load<Note[]>("notes.json", []).find((x) => x.id === String(noteId));
    if (!n) return { ok: false as const, text: "I couldn't find that study guide." };
    const signed = await googleConnect();
    if (!signed.ok) return { ok: false as const, text: signed.text };
    try {
      // already in Docs, just not in its folder (an older sign-in): move that Doc, don't make a second one
      const docId = n.doc?.match(/\/document\/d\/([^/]+)/)?.[1];
      if (docId && (await docsFile(docId, [GUIDE_FOLDER, folderName(n.course)]).catch(() => false))) return { ok: true as const, url: n.doc!, text: `Done. It's in ${GUIDE_FOLDER}, ${n.course}.` };
      if (docId) return { ok: false as const, text: "I couldn't move it. It's still in your Google Docs." };
      const d = docRequests(n.title, n.body);
      const made = await docsCreateIn([GUIDE_FOLDER, folderName(n.course)], n.title, d.text, d.requests);
      linkNote(n.id, made.url);
      return { ok: true as const, url: made.url, text: `Done. It's in Google Docs, in ${GUIDE_FOLDER}, ${n.course}.` };
    } catch (err) {
      bb("guide", "doc_failed", { error: (err as Error).message.slice(0, 120) });
      return { ok: false as const, text: "I couldn't save it to Google Docs. It's still in Milo's notes." };
    }
  });
  // ---- "Use my class files for studying" (classFiles.ts). The class is the one asked about, never the open tab, and
  // only one of the student's own: an id that isn't is refused before anything is read.
  const ownClass = (id: unknown): Klass | null => (typeof id === "string" ? classById(id) : null);
  const NOT_YOURS = { ok: false as const, text: "I don't know that class." };
  ipcMain.handle("kit:study-files", (_e, classId: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    const ix = loadIndex(k.id);
    const files = ix?.files.filter((f) => f.source === "d2l") ?? [];
    return { ok: true as const, on: classFilesOn(k.id), first: neverUsed(k.id), files: files.length, unreadable: files.filter((f) => f.status !== "ok").map((f) => ({ title: f.title, why: f.why })), cut: files.filter((f) => f.cut).map((f) => ({ title: f.title, ...f.cut!, text: f.cut!.read ? `only the first ${f.cut!.read} of ${f.cut!.of} pages` : `only part of its ${f.cut!.of} pages` })), at: ix?.at ?? 0 };
  });
  ipcMain.handle("kit:study-files-set", (_e, classId: unknown, on: unknown) => {
    const k = ownClass(classId);
    if (!k || typeof on !== "boolean") return NOT_YOURS;
    setClassFiles(k.id, on);
    return { ok: true as const, on: classFilesOn(k.id) };
  });
  ipcMain.handle("kit:study-index", async (e, classId: unknown, portal: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    const progress = (done: number, total: number) => {
      try {
        e.sender.send("kit:study-index-progress", { classId: k.id, done, total });
      } catch {
        /* the window is gone: the reading goes on */
      }
    };
    try {
      const r = await indexClass(typeof portal === "string" ? portal : "", k, { progress });
      if (!("index" in r)) return { ok: true as const, ...r };
      if (!r.reached) return { ok: true as const, offline: true as const };
      firstUse(k.id);
      const files = r.index.files.filter((f) => f.source === "d2l");
      return { ok: true as const, files: files.length, unreadable: files.filter((f) => f.status !== "ok").length, more: r.index.more, added: r.added, changed: r.changed, removed: r.removed, at: r.index.at };
    } catch (err) {
      bb("study", "index_failed", { class: k.id, error: (err as Error).message.slice(0, 120) });
      return { ok: false as const, text: "I couldn't read your class files just now. Try again." };
    }
  });
  registerStudyMap(); // the Exam Map (studyIpc.ts)
  registerStudyToday(); // Today's 10 (studyTodayIpc.ts)
  registerStudyLesson(); // lessons from a guide or a topic (studyLessonIpc.ts)
  handle("kit:notes-ask", (_e, q: string) => askNotes(String(q ?? ""), load<Note[]>("notes.json", [])));
  handle("kit:note-export", (_e, n: Note) => {
    // Copy into Apple Notes (a real note the student keeps).
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/\\/g, "\\\\");
    const html = `<h1>${esc(n.title)}</h1>` + esc(n.body).split("\n").map((l) => `<div>${l || "<br>"}</div>`).join("");
    return new Promise((resolve) =>
      execFile("osascript", ["-e", `tell application "Notes" to make new note with properties {body:"${html}"}`], (err) => resolve(!err))
    );
  });

  // ---- Pocket: "hold this" / "drop it"
  handle("kit:pocket", () => load<PocketItem[]>("pocket.json", []));
  handle("kit:hold", async (_e, text?: string) => {
    let t = typeof text === "string" ? text : "";
    let from = "Milo";
    if (!t) {
      // Copy whatever is selected in the app you're using.
      from = await d.frontApp().catch(() => "");
      const before = await saveClipboard();
      try {
        await clipboard.writeText("");
        d.setOverlayFocusable(false);
        await d.pressKeys("cmd+c");
        await new Promise((r) => setTimeout(r, 250));
        t = await clipboard.readText();
      } finally {
        d.setOverlayFocusable(true);
        if (!t) await putBack(before); // nothing was selected, or the keys didn't work: leave the clipboard as it was
      }
    }
    if (!t.trim()) return { ok: false, text: "Select something first, then tell me to hold it." };
    const items = load<PocketItem[]>("pocket.json", []);
    const item: PocketItem = { id: Date.now().toString(36), text: t.slice(0, 20000), from, at: Date.now() };
    save("pocket.json", [item, ...items].slice(0, 12));
    return { ok: true, item };
  });
  handle("kit:pocket-copy", async (_e, id: string) => {
    const it = load<PocketItem[]>("pocket.json", []).find((x) => x.id === id);
    if (!it) return false;
    await clipboard.writeText(it.text);
    return true;
  });
  handle("kit:pocket-remove", (_e, id: string) => {
    save("pocket.json", load<PocketItem[]>("pocket.json", []).filter((x) => x.id !== id));
    return true;
  });

  // ---- Planner
  handle("kit:plan", async (_e, request: string, items: { title: string; course: string; due: string }[]) => {
    const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    const src = await screen(String(request ?? ""));
    return makePlan(String(request ?? ""), today, Array.isArray(items) ? items.slice(0, 40) : [], src.pageText ?? "");
  });

  // Study plan -> Apple Calendar: write an .ics file and open it (Calendar asks which calendar to add to).
  handle("kit:plan-ics", async (_e, plan: { title: string; days: { date: string; tasks: { text: string; kind: string; minutes?: number }[] }[] }) => {
    const esc = (t: string) => String(t).replace(/\\/g, "\\\\").replace(/[,;]/g, (m) => "\\" + m).replace(/\n/g, "\\n");
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Milo//Study Plan//EN", "CALSCALE:GREGORIAN"];
    let n = 0;
    for (const d of Array.isArray(plan?.days) ? plan.days : []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) continue;
      const day = d.date.replace(/-/g, "");
      let startMin = 19 * 60; // study blocks start at 7 PM, back to back
      for (const t of d.tasks ?? []) {
        lines.push("BEGIN:VEVENT", `UID:milo-${day}-${n++}@milo.app`, `DTSTAMP:${stamp}`);
        if (t.kind === "exam" || t.kind === "due") {
          const next = new Date(d.date + "T12:00:00Z");
          next.setUTCDate(next.getUTCDate() + 1);
          lines.push(`DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, "")}`, `SUMMARY:${esc((t.kind === "exam" ? "EXAM: " : "Due: ") + t.text)}`);
        } else {
          const len = Math.max(15, Math.min(180, Number(t.minutes) || 30));
          const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}${String(m % 60).padStart(2, "0")}00`;
          lines.push(`DTSTART:${day}T${hm(startMin)}`, `DTEND:${day}T${hm(startMin + len)}`, `SUMMARY:${esc("Study: " + t.text)}`, "BEGIN:VALARM", "TRIGGER:-PT10M", "ACTION:DISPLAY", "DESCRIPTION:Study time with Milo", "END:VALARM");
          startMin += len + 10;
        }
        lines.push("END:VEVENT");
      }
    }
    lines.push("END:VCALENDAR");
    const file = path.join(app.getPath("downloads"), "Milo Study Plan.ics");
    fs.writeFileSync(file, lines.join("\r\n"));
    return new Promise((resolve) => execFile("open", [file], (err) => resolve(!err)));
  });

  // ---- copy any text (tables as TSV paste straight into Excel / Google Sheets)
  handle("kit:copy", async (_e, text: string) => {
    await clipboard.writeText(String(text ?? ""));
    return true;
  });
}
