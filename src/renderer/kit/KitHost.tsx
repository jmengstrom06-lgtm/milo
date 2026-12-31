// Runs Milo's Kit: opens the right app, loads what you asked for, and handles voice inside each app.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { PanelSize } from "../ResearchPanel";
import { somethingOn } from "../onScreen";
import { eachLine, sizeLine } from "../../main/monthWords";
import { useMonth } from "../useMonth";
import { stripMath } from "../MathText";
import KitPanel, { KitLoading } from "./KitPanel";
import NotesView, { type NotesHandle } from "./NotesView";
import PlannerView from "./PlannerView";
import PocketView from "./PocketView";
import SheetView, { type SheetHandle } from "./SheetView";
import SketchView from "./SketchView";
import ExamMapCard from "./ExamMapCard";
import LessonCard from "./LessonCard";
import LessonDeck from "./LessonDeck";
import { lessonAsk, lessonCalled } from "./lessonText";
import PlanCard from "./PlanCard";
import StudyDeck, { type StudyHandle } from "./StudyDeck";
import { cleanProgress, wholeSet, type StudyProgress } from "./studyProgress";
import { checkWords, dayOf, jobBusy, mayGreet, miloWords, NO_PLAN, quietNow, TODAY_ASK, todayWords } from "./todayText";
import { ClassBar, ClassesEditor } from "./Classes";
import Library, { classLabel, isNewSketch, matchClass, noteInClass, parseBrowse, RecentShelf, SavedPill, type LibFilter } from "./Library";
import { wantsClassGuide } from "../../main/classGuide";
import type { More } from "../../main/classSet";
import type { Look } from "../../main/studyToday";
import type { MapTopic } from "../../main/examMap";
import { cleanSet, isOver, lessonIn, resumeOf, withProgress, type Course, type LessonData } from "../../main/lessonPlace";
import { readGrid, shiftRows, type Grid } from "../../main/sheetMath";
import { topicKey } from "../../main/topicKey";
import { startersFor } from "./subjects";
import { inKit, KIT_APPS, SUBJECT_NAMES, type ClassStore, type GraphSpec, type KitApp, type Plan, type PocketItem, type Sketch, type StudyMode, type StudySet, type Subject, type Table, type LibApp, type LibItem, type Note } from "./types";

/** A spreadsheet with sums, changed in the old window: a cell that wasn't touched keeps its formula, its money and its percents. */
export function keepSums(was: unknown, t: Table): Table {
  const w = was as (Table & Grid) | null;
  if (!w?.f && !w?.fmt) return t;
  if (w.columns.length !== t.columns.length) return { ...t, fmt: t.columns.map((c) => w.fmt?.[w.columns.indexOf(c)] ?? "text") } as Table; // (a column more or less, and every place has moved)
  const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), d = t.rows.length - w.rows.length;
  // one row put in or taken out: the formulas move with their rows. Rows added at the end move nothing.
  let base = w.rows, f = w.f ?? {}, k = 0;
  while (k < Math.min(w.rows.length, t.rows.length) && eq(w.rows[k], t.rows[k])) k++;
  if (d === 1 && k < w.rows.length && eq(w.rows.slice(k), t.rows.slice(k + 1))) ((f = shiftRows(f, k, 1)), (base = t.rows));
  else if (d === -1 && eq(w.rows.slice(k + 1), t.rows.slice(k))) ((f = shiftRows(f, k, -1)), (base = t.rows));
  else if (d < 0) f = {};
  f = Object.fromEntries(Object.entries(f).filter(([key]) => { const [r, c] = key.split(",").map(Number); return eq(t.rows[r]?.[c], base[r]?.[c]); }));
  const g = readGrid({ ...t, f, fmt: w.fmt, ...(d ? {} : { cf: w.cf }) });
  return g ? { ...t, ...g } : t;
}
export type KitHandle = {
  /** context: material to work from (the section of a study guide just taught), kept apart from the request */
  open: (app: KitApp, request?: string, context?: string) => void;
  close: () => void;
  /** Something saved, by its id, in the app it was made with. */
  openSaved: (id: string) => void;
  /** Is this about finding something saved ("open my last sketch"), not making something? */
  browses: (text: string) => boolean;
  current: () => KitApp | null;
  /** Unmistakable speech for the open app (instant). Returns true if handled. */
  voice: (text: string) => boolean;
  /** The router said this is for the open app. */
  direct: (text: string) => boolean;
  /** "go to my math tab" / "open my bio class": open Milo's apps on that class's tab. */
  gotoClass: (text: string) => boolean;
  /** What's open, for the router. */
  describe: () => string;
  /** "hold this" */
  hold: () => Promise<void>;
  /** "drop it" / "drop it in ChatGPT" */
  drop: (target?: string) => Promise<void>;
  /** "save that to my notes" */
  saveToNotes: (body: string, title?: string) => Promise<void>;
  /** "my classes are stats, English comp, ..." (or no text: open the setup) */
  setupClasses: (text?: string) => void;
  /** The student pressed for today's questions of a class. size: 5, 12 or 40 minutes; 0: only its Study page. No class:
   *  the plan is shown. */
  today: (classId?: string | null, size?: number) => void;
  /** The student pressed for a lesson somewhere else: on with this one (`over`: from its start), or a topic of a class's
   *  exam. */
  lesson: (q: { id?: string; over?: boolean; classId?: string; topic?: string }) => void;
};

/** "Uh, okay, can you please…" -> the actual words. */
export const clean = (text: string) =>
  text
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/^(?:(?:hey|ok(?:ay)?|so|uh+|um+|cool|alright|all right|yeah|well|now|and|milo|can you|could you|would you|will you|please|just)\b[,.]?\s*)+/, "")
    .trim();

const NUM: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };
export function studyModeFor(req: string): { mode: StudyMode; count: number } {
  const t = req.toLowerCase();
  const n = t.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\b(?=\s+(?:\w+\s+){0,3}(problems?|questions?|cards?|flashcards?|examples?))/);
  const count = n ? Number(n[1]) || NUM[n[1]] || 0 : 0;
  if (/flash ?cards?|\bcards\b/.test(t)) return { mode: "cards", count: count || 10 };
  if (/practice (test|exam)|mock (test|exam)|test me|exam prep/.test(t)) return { mode: "test", count: count || 8 };
  if (/\b(teach me|help me (understand|learn)|i don'?t (get|understand)|learn (about|how)|explain (how|what|why)|from scratch|go over)\b/.test(t)) return { mode: "learn", count: 3 };
  if (/\b(solve (it|them)|and solve|walk me through|show me how|worked|example|explain)\b/.test(t) && !/for me to (solve|try)|let me (try|solve)|i('ll| will) (try|solve)/.test(t)) return { mode: "worked", count: count || 1 };
  if (/\b(practice|quiz me|let me try|for me to (solve|try)|problems?|questions?)\b/.test(t)) return { mode: "practice", count: count || 5 };
  return { mode: "worked", count: count || 1 };
}

/** A study set on screen. `kept` belongs to THIS set, whatever else is opened, filed or switched meanwhile: where it
 *  is in the library (null until it is filed) and where the student is in it. So progress can't land in another set. */
type OpenSet = { set: StudySet; mode: StudyMode; id: number; /** a lesson: the set is its section `i` */ course?: Course; kept: { libId: string | null; progress: unknown; waiting: boolean }; /** its last questions are still being checked */ growing?: boolean };
let decks = 0;
const openSet = (set: StudySet, mode: StudyMode, libId: string | null = null, progress: unknown = null): OpenSet => ({ set, mode, id: ++decks, kept: { libId, progress, waiting: false } });
/** A study set from the library. (Flashcards from a lecture or a reading are filed as the bare set, with no mode.) */
const reopenSet = (it: LibItem | null): OpenSet | null => {
  const d = it?.data as ({ set?: StudySet; mode?: StudyMode; progress?: unknown } & Partial<StudySet>) | null | undefined;
  const set = d?.set ?? (d as StudySet | null | undefined);
  if (!it || !Array.isArray(set?.items)) return null;
  const lesson = lessonIn(it.data);
  if (lesson) return { ...openSet(lesson.set as StudySet, "learn", it.id, lesson.progress), course: lesson.course };
  if (d && "course" in d) {
    // (a lesson that can't be read as one: the questions of it that can be)
    const left = cleanSet(set) as StudySet | null;
    return left?.items.length ? openSet(wholeSet(left), "learn", it.id, left.items === set.items ? d.progress : null) : null;
  }
  return openSet(wholeSet(set), d?.mode ?? "cards", it.id, d?.progress);
};
const lessonOf = (s: OpenSet): LessonData => withProgress({ set: s.set as LessonData["set"], mode: "learn", progress: null, course: s.course! }, s.kept.progress as StudyProgress | null);
/** Save the student's place into the set's own library item. No class is sent: the set stays filed where it is. */
const keepPlace = (s: OpenSet) => {
  s.kept.waiting = !s.kept.libId; // not filed yet: saved as soon as it is
  if (!s.kept.libId) return;
  // (a lesson is saved whole: its other sections, and which one he is in, are the place too)
  if (s.course) return void window.milo.lib.save({ id: s.kept.libId, app: "study", title: `Lesson: ${s.course.from.title}`, data: lessonOf(s) }).catch(() => {});
  window.milo.lib.save({ id: s.kept.libId, app: "study", title: s.set.title, data: { set: s.set, mode: s.mode, progress: s.kept.progress } }).catch(() => {});
};
/** What Milo is doing, each line up long enough to be read. Gives the way to stop. */
const LINE_MS = 1100;
function stepLines(set: string, show: (t: string) => void): () => void {
  let next = 0;
  const waiting: number[] = [];
  const off = window.milo.kit.onStudyProgress((t, id) => {
    if (id && id !== set) return; // about a set he left
    const at = Math.max(next, Date.now());
    next = at + LINE_MS;
    waiting.push(window.setTimeout(() => show(t), at - Date.now()));
  });
  return () => {
    off();
    waiting.forEach((w) => window.clearTimeout(w));
  };
}
const placeIn = (s: OpenSet): StudyProgress | null => cleanProgress(s.kept.progress, s.set.items.length, s.mode === "learn" && !!s.set.lesson?.points?.length);

/** After the app started, and the once-a-day word about today's plan. (App's own heads-up about the week comes at 4.) */
const GREET_AFTER = 6 * 60e3;
/** The day he said it. */
const toldToday = { get: () => localStorage.getItem("milo.todaySaid") ?? "", set: (day: string) => localStorage.setItem("milo.todaySaid", day) };
const KitHost = forwardRef<KitHandle, {
  style: React.CSSProperties;
  size: PanelSize;
  onSize: (s: PanelSize) => void;
  hover: (on: boolean) => void;
  say: (t: string, opts?: { minMs?: number; /** all of it out loud, however long */ full?: boolean }) => Promise<void>;
  setBubble: (t: string | null) => void;
  runTask: (task: string) => Promise<boolean>;
  onOpenChange: (app: KitApp | null) => void;
  briefItems: () => { title: string; course: string; due: string }[];
  /** Milo's two or three button question ("Which class is this for?"). */
  ask?: (question: string, options: { label: string; run: () => void }[]) => void;
}>(function KitHost(p, ref) {
  const [app, setApp] = useState<KitApp | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [study, setStudy] = useState<OpenSet | null>(null);
  const [sketch, setSketch] = useState<Sketch | null>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [plan, setPlanState] = useState<Plan | null>(() => {
    try {
      return JSON.parse(localStorage.getItem("milo.plan") || "null");
    } catch {
      return null;
    }
  });
  const setPlan = (pl: Plan | null) => {
    setPlanState(pl);
    try {
      localStorage.setItem("milo.plan", JSON.stringify(pl));
    } catch {
      /* ignore */
    }
  };
  const [notesFocus, setNotesFocus] = useState<string | null>(null);
  const [notesAnswer, setNotesAnswer] = useState<string | null>(null);
  const [pocketV, setPocketV] = useState(0);
  const [classes, setClasses] = useState<ClassStore>({ classes: [], active: null });
  const [editClasses, setEditClasses] = useState<{ seed?: string } | null>(null);
  useEffect(() => {
    window.milo.kit.classes().then(setClasses).catch(() => {});
    // classes changed on another Mac: show the new list
    return window.milo.onSyncNow((changed) => {
      if (changed.includes("classes")) window.milo.kit.classes().then(setClasses).catch(() => {});
    });
  }, []);
  const activeClass = classes.classes.find((c) => c.id === classes.active) ?? null;
  const subject: Subject | undefined = activeClass?.subject;
  const starters = startersFor(subject);
  // Each class is its own tab: it remembers what was open in every app. A class you haven't used yet starts clean.
  const activeRef = useRef<string | null>(null);
  activeRef.current = classes.active;
  const tabKey = (id: string | null) => id ?? "all";
  const tabs = useRef<Record<string, Partial<Record<LibApp, string>>>>({});
  const remember = (classId: string | null, a: LibApp, id: string | null) => {
    const k = tabKey(classId);
    tabs.current[k] = { ...tabs.current[k], [a]: id ?? undefined };
  };
  /** Light up a class without touching what's on screen (Milo is already making something for it). */
  const pickClass = (id: string | null) => {
    activeRef.current = id;
    return window.milo.kit.setActiveClass(id).then(setClasses);
  };
  /** Put every app back the way this class left it (or clean, if it's new). */
  const restoreTab = async (classId: string | null, keepLoading: boolean) => {
    const mem = tabs.current[tabKey(classId)] ?? {};
    const ticket = req.current;
    const all: LibItem[] = Object.values(mem).some(Boolean) ? await window.milo.lib.list({ classId: "all" }).catch(() => []) : [];
    if (activeRef.current !== classId) return; // they already clicked somewhere else
    const find = (a: LibApp) => (mem[a] ? all.find((x) => x.id === mem[a]) ?? null : null);
    const busy = keepLoading && req.current !== ticket;
    const s = find("sketch"), t = find("sheet"), st = noLesson(find("study")), pl = find("planner");
    if (!busy || app !== "sketch") setSketch((s?.data as Sketch) ?? null);
    if (!busy || app !== "sheet") {
      setTable((t?.data as Table) ?? null);
      setTableKey((k) => k + 1);
    }
    if (!busy || app !== "study") setStudy(openAgain(st));
    if (!busy || app !== "planner") setPlan((pl?.data as Plan) ?? null);
    const cur = app === "sketch" ? s : app === "sheet" ? t : app === "study" ? st : app === "planner" ? pl : null;
    if (!busy) setItem(cur ? { id: cur.id, app: cur.app, classId: cur.classId, fresh: false } : null);
  };
  /** The student tapped a class (or said "switch to bio"): switch tabs. */
  const switchClass = (id: string | null) => {
    task.current = { classId: id, how: "tab" };
    setPlanOn(null);
    if (id === classes.active) return;
    req.current++;
    setLoading(null);
    setError(null);
    setLib(null);
    void pickClass(id);
    void restoreTab(id, false);
  };
  /** The task in play and its class: decided ONCE when the task starts (main/taskClass.ts: named, then the
   *  screen, then the last task, else Milo asks). Saving and every later step use this, never a new guess. */
  const task = useRef<{ classId: string | null; how: string; suggest?: { id: string; label: string }[] } | null>(null);
  const portalNow = () => {
    try {
      return localStorage.getItem("milo.portal") || "";
    } catch {
      return "";
    }
  };
  /** Decide the class for a new task. False: Milo asked which class, and the task waits for the answer. */
  const startTask = async (a: KitApp, request: string, again: (classId: string | null) => void, o: { soft?: boolean; classId?: string | null; context?: string } = {}): Promise<boolean> => {
    // a follow-up on a study-guide lesson: main reuses the pin only when it was made for this same lesson, under
    // 20 minutes ago. Otherwise the class comes from the lesson itself, never from an older Kit task.
    const lesson = o.context ? o.context.split("\n")[0].slice(0, 200) : undefined;
    const d = await window.milo.kit.taskClass({ request, app: a, portal: portalNow(), soft: o.soft, followUp: !!o.context, lesson, context: o.context?.slice(0, 4000), ...(o.classId !== undefined ? { classId: o.classId } : {}) }).catch(() => null);
    if (!d) return true;
    if (d.ask) {
      p.ask?.(d.ask.question, [...d.ask.options.slice(0, 2).map((c) => ({ label: c.label.slice(0, 32), run: () => again(c.id) })), { label: "No class", run: () => again(null) }]);
      void p.say(d.ask.question);
      return false;
    }
    task.current = { classId: d.classId, how: d.how, suggest: d.suggest };
    if (d.classId && d.classId !== activeRef.current) {
      void pickClass(d.classId);
      void restoreTab(d.classId, true);
    }
    return true;
  };
  // The class library: what's on screen is saved under a class; the library shows every class's folder.
  const [item, setItem] = useState<{ id: string; app: LibApp; classId: string | null; fresh: boolean } | null>(null);
  const [lib, setLib] = useState<{ filter: LibFilter; cls: string | null | "all" } | null>(null);
  const [tableKey, setTableKey] = useState(0);
  const sheetSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Save what Milo just made under the right class: the one named in the request, else the class that's on.
   *  Gives its library id (null: it wasn't saved). */
  const file = async (a: LibApp, title: string, data: unknown, request: string, isEdit = false): Promise<string | null> => {
    if (isEdit && item && item.app === a) {
      await window.milo.lib.save({ id: item.id, app: a, title, data });
      return item.id;
    }
    // the task's class (decided when it started); with no task, the class tab that's on
    let classId = task.current ? task.current.classId : activeRef.current ?? null;
    // what Milo made is clearly another subject (a stats set, an English class): never filed there silently
    const set = (data as { set?: { subject?: string } } | null)?.set;
    const clash = classId ? await window.milo.kit.fileCheck({ content: `${title}. ${set?.subject ?? ""}`, classId }).catch(() => null) : null;
    if (clash && !clash.ok) classId = null;
    const saved = await window.milo.lib.save({ app: a, title, data, classId });
    if (!saved) return null;
    const move = (id: string | null) => {
      void window.milo.lib.move(saved.id, id);
      task.current = { classId: id, how: "card" };
      void window.milo.kit.taskClass({ request, classId: id });
      if (id && id !== activeRef.current) void pickClass(id);
      remember(id, a, saved.id);
      setItem({ id: saved.id, app: a, classId: id, fresh: true });
    };
    // a drawing or a table made with no clear class: saved unfiled, with a one-tap chip (never a question first)
    const chip = !classId && !clash && (a === "sketch" || a === "sheet") ? task.current?.suggest ?? [] : [];
    if (chip.length) {
      remember(null, a, saved.id);
      setItem({ id: saved.id, app: a, classId: null, fresh: true });
      p.ask?.("File it under...", chip.slice(0, 3).map((c) => ({ label: c.label.slice(0, 32), run: () => move(c.id) })));
      return saved.id;
    }
    if (clash && !clash.ok) {
      task.current = { classId: null, how: "none" }; // main unpinned it too: nothing more goes under that class
      remember(null, a, saved.id);
      setItem({ id: saved.id, app: a, classId: null, fresh: true });
      p.ask?.(clash.question, clash.options.map((c) => ({ label: c.label.slice(0, 32), run: () => move(c.id) })));
      void p.say(clash.question);
      return saved.id;
    }
    if (saved.classId !== activeRef.current) void pickClass(saved.classId);
    remember(saved.classId, a, saved.id);
    setItem({ id: saved.id, app: a, classId: saved.classId, fresh: true });
    setTimeout(() => setItem((it) => (it && it.id === saved.id ? { ...it, fresh: false } : it)), 2600);
    return saved.id;
  };
  const moveItem = async (classId: string | null) => {
    if (!item) return;
    await window.milo.lib.move(item.id, classId);
    remember(item.classId, item.app, null);
    remember(classId, item.app, item.id);
    if (classId !== activeRef.current) void pickClass(classId);
    setItem({ ...item, classId, fresh: true });
    setTimeout(() => setItem((it) => (it ? { ...it, fresh: false } : it)), 2600);
  };
  const openLibrary = (filter: LibFilter, cls?: string | null | "all") => {
    req.current++;
    setLoading(null);
    setError(null);
    setEditClasses(null);
    setLib({ filter, cls: cls === undefined ? classes.active ?? "all" : cls });
  };
  /** Reopen something from the library, exactly as it was. `fresh`: this is what is on disk now. (A lesson's list entry
   *  can be older than its place.) `more`: its last questions are still being made. */
  const openItem = (it: LibItem, o: { fresh?: boolean; more?: boolean } = {}) => {
    if (!inKit(it)) return;
    if (!o.fresh && lessonIn(it.data)) return void goLesson(it.id, false, "button");
    setPlanOn(null);
    req.current++;
    setLoading(null);
    setError(null);
    setLib(null);
    if (it.app === "sketch") setSketch(it.data as Sketch);
    else if (it.app === "sheet") {
      setTable(it.data as Table);
      setTableKey((k) => k + 1);
    } else if (it.app === "study") setStudy(openAgain(it, o.more));
    else if (it.app === "planner") setPlan(it.data as Plan);
    show(it.app);
    task.current = { classId: it.classId, how: "tab" }; // marks and saves on a reopened set stay with its class
    remember(it.classId, it.app, it.id);
    setItem({ id: it.id, app: it.app, classId: it.classId, fresh: false });
    if (it.classId !== activeRef.current) {
      // the other apps follow the class too
      const keep = it.app;
      const mem = tabs.current[tabKey(it.classId)] ?? {};
      void pickClass(it.classId);
      void window.milo.lib.list({ classId: "all" }).then((all) => {
        const find = (a: LibApp) => (mem[a] ? all.find((x) => x.id === mem[a]) ?? null : null);
        if (keep !== "sketch") setSketch((find("sketch")?.data as Sketch) ?? null);
        if (keep !== "sheet") setTable((find("sheet")?.data as Table) ?? null);
        if (keep !== "study") setStudy(openAgain(noLesson(find("study"))));
        if (keep !== "planner") setPlan((find("planner")?.data as Plan) ?? null);
      });
    }
  };
  const libFilterFor = (a: KitApp | null): LibFilter => (a === "sketch" || a === "sheet" || a === "study" || a === "planner" ? a : a === "notes" ? "notes" : "all");
  const studyRef = useRef<StudyHandle>(null);
  const notesRef = useRef<NotesHandle>(null);
  const sheetRef = useRef<SheetHandle>(null);
  const req = useRef(0);

  const lastApp = useRef<KitApp>("sketch");
  const show = (a: KitApp | null) => {
    // a lesson that is left is not still open when Study comes back: he teaches only after a press (its card)
    if (app === "study" && a !== "study" && study?.course) {
      setStudy(null);
      remember(activeRef.current, "study", null);
    }
    if (a && a !== "pocket") lastApp.current = a;
    if (a !== app) {
      const id = a && a !== "notes" && a !== "pocket" ? tabs.current[tabKey(activeRef.current)]?.[a as LibApp] : undefined;
      setItem(id ? { id, app: a as LibApp, classId: activeRef.current, fresh: false } : null);
      setLib(null);
    }
    setApp(a);
    p.onOpenChange(a);
  };
  const begin = (a: KitApp, text: string) => {
    show(a);
    setLib(null);
    setError(null);
    setLess(null);
    setPlanOn(null);
    setLoading(text);
    return ++req.current;
  };
  const fail = (id: number, text: string, say = "That didn't work. Try asking a little differently.") => {
    if (id !== req.current) return;
    setLoading(null);
    setError(text);
    p.say(say);
  };

  /** The study set he is waiting for. He goes on to anything else (closes the app, another class, another set): Milo stops
   *  asking for it. A set that is on screen is always finished. */
  const making = useRef<{ req: number; id: string } | null>(null);
  const stopMaking = (id: string) => void window.milo.kit.study("", "practice", 0, undefined, { stop: id }).catch(() => {});
  useEffect(() => {
    if (!making.current || making.current.req === req.current) return;
    stopMaking(making.current.id);
    making.current = null;
  });
  /** Sets that opened early, by their id, and questions that came before their set was open. */
  const growing = useRef<Record<string, OpenSet>>({});
  const early = useRef<More[]>([]);
  const [, setGrown] = useState(0);
  const grow = (m: More) => {
    const deck = growing.current[m.id];
    if (!deck) return void early.current.push(m);
    if (m.done) delete growing.current[m.id];
    deck.growing = !m.done;
    // the same set, only longer: a new one would start the question on screen over
    const at = m.after ? deck.set.items.findIndex((i) => i.id === m.after) + 1 : 0;
    deck.set.items.splice(at || deck.set.items.length, 0, ...m.items.filter((x) => !deck.set.items.some((i) => i.id === x.id)));
    if (m.done) {
      const n = deck.set.items.length;
      deck.set.say = m.say ?? (n === 1 ? "Here's one." : `Here are ${n}.`);
      deck.set.note = m.note ?? (m.items.length ? "" : `That's all I could check. ${n} ${n === 1 ? "question" : "questions"}.`);
    }
    if (m.title) deck.set.title = m.title;
    keepPlace(deck);
    setGrown((n) => n + 1);
  };
  useEffect(() => window.milo.kit.onStudyMore(grow), []);
  useEffect(() => window.milo.kit.onStudyTodayMore(grow), []); // (Today's 10: made in main/studyToday.ts, grown here the same way)
  const growOn = (deck: OpenSet) => {
    deck.growing = true;
    growing.current[deck.set.id!] = deck;
    early.current.splice(0).forEach(grow);
  };
  /** A class tab that comes on never starts a lesson: the Study page has its card. */
  const noLesson = (it: LibItem | null) => (it && lessonIn(it.data) ? null : it);
  /** A set out of the library. One that is still growing is the same one, not a copy that would miss the rest. (Not when
   *  the item holds another set by now: a lesson that went on, or was started over.) `more`: its questions follow. */
  const openAgain = (it: LibItem | null, more = false): OpenSet | null => {
    const deck = reopenSet(it);
    const on = Object.values(growing.current).find((d) => !!it && d.kept.libId === it.id && d.set.id === deck?.set.id);
    if (on) return on;
    if (deck?.set.id && more) growOn(deck);
    return deck;
  };
  /** topics: Exam Map topics (their keys) the request is about, when that is known and not only said. */
  const loadStudy = async (request: string, forced?: StudyMode, context?: string, topics: string[] = [], exactly = 0) => {
    const { mode, count } = studyModeFor(request);
    const m = forced ?? mode;
    const id = begin("study", m === "worked" ? "Writing a problem" : m === "learn" ? "Planning your lesson" : m === "cards" ? "Making flashcards" : m === "test" ? "Building your practice test" : "Writing practice problems");
    const setId = `${Date.now().toString(36)}-${id}`;
    making.current = { req: id, id: setId };
    const off = stepLines(setId, (t) => id === req.current && setLoading(t));
    const r = await window.milo.kit.study(request, m, exactly || (forced && forced !== mode ? (m === "worked" ? 1 : m === "cards" ? 10 : m === "test" ? 8 : 5) : count), context, { id: setId, ...(topics.length ? { topics } : {}) });
    off();
    if (making.current?.id === setId) making.current = null;
    if (id !== req.current) return void stopMaking(setId);
    if (!r.ok && r.fits) setLess({ n: r.fits, go: () => void loadStudy(`${r.fits} ${m === "cards" ? "flashcards" : "practice questions"}: ${request}`, m, context, topics, r.fits) });
    if (!r.ok || !r.data.items.length) return fail(id, r.ok ? "No problems came back." : r.text, r.ok ? undefined : r.text);
    setLoading(null);
    openGrowing(r.data, m, request);
  };
  /** A set on screen, and into the library. `growing`: its last questions are still being made or checked. */
  const openGrowing = ({ growing: more, ...set }: StudySet & { growing?: true }, m: StudyMode, request: string) => {
    const deck = openSet(set, m); // (that it grew is not kept with the set: opened again later it is whole)
    if (more && set.id) growOn(deck);
    setStudy(deck);
    fileSet(deck, request);
  };
  /** Into the library, under the task's class. What the student did in it before that is saved then too. */
  const fileSet = (deck: OpenSet, request: string) =>
    void file("study", deck.set.title, { set: deck.set, mode: deck.mode }, request)
      .then((libId) => {
        deck.kept.libId = libId;
        if (libId && deck.kept.waiting) keepPlace(deck);
      })
      .catch(() => {});
  /** Not enough left this month for the whole set: what fits, one press away. */
  const [less, setLess] = useState<{ n: number; go: () => void } | null>(null);
  /** Today's plan on the Study page. */
  const [planOn, setPlanOn] = useState<Pick<Look, "plan" | "check"> | null>(null);
  /** "Today's 10", said or typed: the plan is SHOWN, with buttons, and nothing else happens: no question made, no class
   *  tab changed, no day marked. A line can come from anyone in the room, so only a press starts (today(), below). */
  const showToday = async () => {
    setEditClasses(null);
    const id = begin("study", "Looking at today");
    const r = await window.milo.kit.studyToday(portalNow()).catch(() => null);
    if (id !== req.current) return;
    setLoading(null);
    if (!r?.ok) return void p.say("I couldn't plan today just now. Try again.");
    const { plan, check } = r;
    setPlanOn(plan || check ? { plan, check } : { plan: null });
    void p.say(plan ? (plan.full ? todayWords(plan) : miloWords(plan)) : check ? checkWords(check) : NO_PLAN);
  };
  /** Today's 10, PRESSED (Home base's card, the plan above, Milo's own card): what is ready opens at once, and the
   *  questions still being made join the set that is open. size 0: only the Study page of that class. */
  const today = async (classId: string, size?: number) => {
    setEditClasses(null);
    setPlanOn(null);
    if (size === 0) {
      req.current++;
      setLoading(null);
      setError(null);
      show("study");
      task.current = { classId, how: "tab" };
      void pickClass(classId);
      setStudy(null); // (the page with its exam, not the set that was open)
      return;
    }
    let id = begin("study", "Getting your questions ready");
    // the class is known: every answer counts for it (and its tab comes on, without the set it had open)
    if (!(await startTask("study", "today's 10", () => {}, { classId })) || id !== req.current) return;
    id = ++req.current;
    const r = await window.milo.kit.startStudyToday(classId, size).catch(() => ({ ok: false as const, text: "I couldn't get your questions ready. Try again." }));
    if (id !== req.current) return;
    setLoading(null);
    if (!r.ok) {
      setError(r.text);
      return void p.say(r.text);
    }
    toldToday.set(dayOf(Date.now())); // (the student came by himself: no word about it later today)
    openGrowing(r.data, "practice", "today's 10");
  };
  // ---- lessons (LessonDeck.tsx; made and moved on in main/studyLessonIpc.ts)
  type Via = "button" | "home";
  /** Labels only. (App alone makes the shared call of the tools.) */
  const teaching = (via: Via, run: () => Promise<void>) => {
    window.milo.log("kit", "teach_lesson", { via });
    void run();
  };
  const NO_LESSON = { ok: false as const, text: "I couldn't open that lesson. Try again." };
  /** Its answers count for its class, whatever tab was on. */
  const openLesson = (it: LibItem, more = false) => {
    if (it.classId) void window.milo.kit.taskClass({ request: it.title, classId: it.classId });
    openItem(it, { fresh: true, more });
  };
  /** "Teach me": from a topic of the exam or a study guide. One that was begun already goes on at its place. */
  const teach = (classId: string, from: Course["from"], via: Via = "button") =>
    teaching(via, async () => {
      setEditClasses(null);
      const id = begin("study", "Planning your lesson");
      const off = stepLines("", (t) => id === req.current && setLoading(t));
      const r = await window.milo.kit.studyLesson({ classId, from }).catch(() => ({ ok: false as const, text: "I couldn't make that lesson just now. Try again." }));
      off();
      if (id !== req.current) return; // (it is kept: the Study page offers it)
      if (!r.ok) return fail(id, r.text, r.text);
      openLesson(r.item, r.growing);
    });
  /** On with a lesson, exactly where it was; `over`: from its first part again. */
  const goLesson = (libId: string, over: boolean, via: Via = "button") =>
    teaching(via, async () => {
      setEditClasses(null);
      const id = begin("study", over ? "Starting over" : "Opening your lesson");
      const r = over ? await window.milo.kit.studyLesson({ id: libId, over }).catch(() => NO_LESSON) : await window.milo.lib.list({ classId: "all", app: "study" }).then((xs) => { const item = xs.find((x) => x.id === libId); return item && reopenSet(item) ? { ok: true as const, item } : NO_LESSON; }).catch(() => NO_LESSON);
      if (id !== req.current) return;
      if (!r.ok) return fail(id, r.text, r.text);
      openLesson(r.item);
    });
  /** "Go on with my lesson", "keep going with receivables": only about a lesson that is there, and then it only opens the
   *  Study page with that lesson's card. No line starts a lesson, asks the AI or makes him talk; the one he is in goes on. */
  const asksLesson = (text: string): boolean => {
    const q = lessonAsk(text);
    if (!q) return false;
    const on = inLesson();
    if (on && lessonCalled(q.topic, on.course!.from.title)) return studyRef.current?.goOn?.(), true;
    const fits = lessons.current.filter((l) => lessonCalled(q.topic, l.title));
    const found = fits.find((l) => l.classId === activeRef.current) ?? fits[0];
    if (!found) return false;
    showLesson(found.id);
    return true;
  };
  /** The Study page with this lesson's card. Nothing else changes, not the class either: the press on the card does that. */
  const showLesson = (id: string) => {
    req.current++;
    setLoading(null);
    setError(null);
    setEditClasses(null);
    setLib(null);
    setPlanOn(null);
    setStudy(null);
    remember(activeRef.current, "study", null);
    setWanted({ id, on: activeRef.current });
    show("study");
    setItem(null);
  };
  const teachNote = (n: Note, picked?: string) => {
    const k = picked ?? classes.classes.find((c) => noteInClass(n, c))?.id ?? activeRef.current;
    if (k) return teach(k, { kind: "guide", id: n.id, title: n.title });
    if (!classes.classes.length) return void p.say("Add your classes first, so I know which files to teach from.");
    p.ask?.("Which class is this for?", classes.classes.slice(0, 3).map((c) => ({ label: classLabel(c).slice(0, 32), run: () => teachNote(n, c.id) })));
    void p.say("Which class is this for?");
  };
  /** The unfinished lessons, known here so that a line can be judged at once: is it about one of them? */
  const lessons = useRef<{ id: string; title: string; classId: string | null }[]>([]);
  const lookLessons = () =>
    void window.milo.lib.list({ classId: "all", app: "study" }).then((xs) => {
      lessons.current = xs.flatMap((x) => { const r = resumeOf([x], Date.now()); return r ? [{ id: r.id, title: r.title, classId: r.classId }] : []; });
    }).catch(() => {});
  useEffect(lookLessons, [app, lib, study]);
  useEffect(() => window.milo.onSyncNow((changed) => changed.includes("library") && lookLessons()), []);
  /** The lesson he is in right now, and not at its end. */
  const inLesson = () => (app === "study" && !covered && study?.course && !isOver(study.course) ? study : null);
  /** The lesson a line asked for, on the class page that was on then. */
  const [wanted, setWanted] = useState<{ id: string; on: string | null } | null>(null);
  const want = wanted && wanted.on === classes.active ? wanted.id : null;
  // Something stands over the lesson (the library, the class list, today's plan, a set being made): it is left, at its place.
  // Else he would begin to teach again when that goes away, and a line can make it go away.
  const covered = !!(lib || editClasses || loading || error || planOn);
  useEffect(() => {
    if (!covered || !study?.course) return;
    setStudy(null);
    remember(activeRef.current, "study", null);
    setItem((it) => (it?.id === study.kept.libId ? null : it));
  }, [covered, study]);
  // Once a day Milo brings it up himself: a card with Start and Later, and he says the line.
  const appOpen = useRef<KitApp | null>(null);
  appOpen.current = app;
  // (jobLast gives an unfinished job before the one that is going now: what the jobs say themselves comes first)
  const jobNow = useRef<MiloJob | null>(null);
  const paper = useRef(false);
  useEffect(() => {
    const offs = [window.milo.onJob((j) => (jobNow.current = j)), window.milo.onPaperProgress((x) => (paper.current = x.stage !== "done" && x.stage !== "error"))];
    return () => offs.forEach((off) => off());
  }, []);
  const greet = useRef(async () => {});
  greet.current = async () => {
    if (toldToday.get() === dayOf(Date.now()) || appOpen.current || somethingOn()) return;
    const [prefs, pause, job, lecture] = await Promise.all([window.milo.prefs.get(), window.milo.pause.get(), window.milo.jobLast(), window.milo.lecture.now()]);
    if (pause.on || quietNow(prefs, Date.now())) return; // (before anything is looked up)
    const r = await window.milo.kit.studyToday(portalNow());
    const working = !!lecture || paper.current || jobBusy(jobNow.current, Date.now()) || jobBusy(job, Date.now());
    const plan = r.ok ? r.plan : null;
    if (!plan || !mayGreet({ now: Date.now(), lastDay: toldToday.get(), prefs, paused: pause.on, busy: working || !!appOpen.current || somethingOn(), plan })) return;
    toldToday.set(dayOf(Date.now())); // (before he says it: never twice, whatever happens next)
    p.ask?.(miloWords(plan), [{ label: "Start", run: () => void today(plan.classId, plan.minutes) }, { label: "Later", run: () => {} }]);
    void p.say(miloWords(plan));
  };
  useEffect(() => {
    const go = () => void greet.current().catch(() => {});
    const first = window.setTimeout(go, GREET_AFTER);
    const again = window.setInterval(go, 10 * 60e3);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(again);
    };
  }, []);
  /** A topic tapped on the Exam Map: practice on it, from its own files when it has any (main finds them). */
  const studyTopic = (classId: string, t: MapTopic) => {
    const request = `practice problems: ${t.name}`;
    task.current = { classId, how: "card" };
    void window.milo.kit.taskClass({ request, classId });
    return loadStudy(request, "practice", undefined, [t.key]);
  };
  /** More from a set made for exam topics stays with them: the ones the request names, else all of the set's. */
  const topicsOf = (set: StudySet, request: string): string[] => {
    const named = (set.topics ?? []).filter((t) => request.includes(t));
    return (named.length ? named : set.topics ?? []).map(topicKey);
  };
  /** "Shade above 80" / "add labels": change what's showing instead of starting over. */
  const editRequest = (r: string) =>
    sketch
      ? sketch.graph
        ? `${r}\n(Change this existing graph "${sketch.title}": ${JSON.stringify(sketch.graph)})`
        : sketch.svg && sketch.svg.length < 30000
          ? `${r}\n(Change this existing drawing "${sketch.title}" and return the full updated SVG: ${sketch.svg})`
          : r
      : r;
  const loadSketch = async (request: string, context?: string) => {
    const id = begin("sketch", "Sketching it");
    const r = await window.milo.kit.sketch(request, context);
    if (id !== req.current) return;
    if (!r.ok) return fail(id, r.text);
    setLoading(null);
    setSketch(r.data);
    p.say(r.data.say);
    void file("sketch", r.data.title, r.data, request, request.includes("(Change this existing"));
  };
  const loadTable = async (request: string) => {
    const id = begin("sheet", "Building the table");
    const r = await window.milo.kit.table(request);
    if (id !== req.current) return;
    if (!r.ok) return fail(id, r.text);
    setLoading(null);
    setTable(r.data);
    setTableKey((k) => k + 1);
    p.say(r.data.say);
    void file("sheet", r.data.title, r.data, request);
  };
  const loadPlan = async (request: string) => {
    const id = begin("planner", "Planning your week");
    const r = await window.milo.kit.plan(request, p.briefItems());
    if (id !== req.current) return;
    if (!r.ok) return fail(id, r.text);
    setLoading(null);
    setPlan(r.data);
    p.say(r.data.say);
    void file("planner", r.data.title, r.data, request);
  };
  const askNotes = async (q: string) => {
    const id = begin("notes", "Looking through your notes");
    const r = await window.milo.kit.askNotes(q);
    if (id !== req.current) return;
    setLoading(null);
    if (!r.ok) return fail(id, r.text);
    setNotesAnswer(r.data.answer);
    if (r.data.note_id) setNotesFocus(r.data.note_id);
    p.say(r.data.answer);
  };
  const studyNote = (n: Note, mode: "practice" | "cards" | "test") => {
    // a set made from a note belongs to the note's class
    const k = classes.classes.find((c) => noteInClass(n, c)) ?? null;
    if (k) {
      task.current = { classId: k.id, how: "card" };
      void window.milo.kit.taskClass({ request: n.title, classId: k.id });
    }
    return loadStudy(`${mode === "cards" ? "flashcards" : mode === "test" ? "a practice test" : "practice problems"} on my note: ${n.title}`, mode, `${n.title}\n\n${n.body}`);
  };
  /** A study guide for a class or an exam: built in main from the class's D2L files, saved to Google Docs with a
   *  copy in Milo's notes (main/classGuide.ts). When the exam can't be found Milo asks what it covers. */
  const guideWait = useRef<{ request: string; at: number } | null>(null);
  const makeGuide = async (request: string) => {
    const id = begin("notes", "Finding your class files");
    const off = window.milo.kit.onGuideProgress((t) => id === req.current && setLoading(t.replace(/…$/, "")));
    const r = await window.milo.kit.guide(request, portalNow()).catch(() => ({ ok: false as const, text: "Something went wrong. Try again." }));
    off();
    if (id !== req.current) return;
    if (!r.ok) return fail(id, r.text);
    setLoading(null);
    if (r.kind === "ask") {
      guideWait.current = { request, at: Date.now() };
      p.ask?.(r.say, [{ label: "Everything so far", run: () => void makeGuide(`${request} covering everything so far`) }]);
      return void p.say(r.say);
    }
    guideWait.current = null;
    setNotesFocus(r.noteId);
    if (r.reconnect) p.ask?.("File it in Milo Study Guides", [{ label: "Connect Google again", run: () => void window.milo.kit.guideToDocs(r.noteId).then((x) => p.say(x.text)) }]);
    if (r.connect) p.ask?.("Google isn't connected", [{ label: "Connect Google", run: () => void window.milo.kit.guideToDocs(r.noteId).then((x) => p.say(x.text)) }]);
    p.say(r.say);
  };
  const makeNote = async (request: string) => {
    const id = begin("notes", "Writing your note");
    const r = await window.milo.kit.makeNote(request);
    if (id !== req.current) return;
    if (!r.ok) return fail(id, r.text);
    setLoading(null);
    const saved = await notesRef.current?.add(r.data);
    if (!saved) {
      const n = await window.milo.kit.saveNote(r.data);
      setNotesFocus(n.id);
    } else setNotesFocus(saved.id);
    p.say(r.data.say || "Saved to your notes.");
  };

  const open = (a: KitApp, request = "", context?: string, opts?: { classId?: string | null }) => {
    const r = request.trim();
    setEditClasses(null);
    const browse = r ? parseBrowse(r) : null;
    if (browse) {
      const named = matchClass(r, classes.classes);
      const filter = browse.filter === "all" && a !== "pocket" ? libFilterFor(a) : browse.filter;
      if (browse.latest) {
        const want = filter === "all" || filter === "notes" ? undefined : filter;
        window.milo.lib.list({ classId: named ? named.id : "all", app: want ?? "all" }).then((all) => {
          const xs = all.filter(inKit);
          if (xs[0] && resumeOf([xs[0]], Date.now())) showLesson(xs[0].id); // (a line starts no lesson)
          else if (xs[0] && !lessonIn(xs[0].data)) openItem(xs[0]);
          else {
            show(a);
            openLibrary(filter, named ? named.id : "all");
          }
        });
        return;
      }
      show(a === "pocket" ? "study" : a);
      openLibrary(filter, named ? named.id : /\b(all|every)\b/.test(r.toLowerCase()) ? "all" : undefined);
      p.say(named ? `Here's your ${classLabel(named)} folder.` : "Here's everything you've saved.");
      return;
    }
    const meaningful = r && !/^(open |show |pull up |bring up )?(up )?(your |my |the )?(notes|study( deck)?|sketch( ?pad)?|sheet|spreadsheet|planner|pocket|kit|tool ?box|tools)( app)?$/i.test(r);
    setError(null);
    if (a === "study" && TODAY_ASK.test(clean(r))) return void showToday();
    if (a === "study" && r && asksLesson(clean(r))) return;
    if (!meaningful) {
      req.current++;
      setLoading(null);
      if (a === "planner" && !plan) return loadPlan("Plan my studying for what's coming up");
      show(a);
      return;
    }
    // A question about your notes gets answered; an instruction ("make notes on this", "write down...") makes a note.
    const isCommand = /^(make|write|take|create|add|summari[sz]e|put|jot|note|save)\b/i.test(r);
    const notesQ = a === "notes" && !isCommand && (/^(what|when|where|who|how|why|did|do|does|which|find|search|look up|is there)\b/i.test(r) || /\?$/.test(r));
    if (notesQ) {
      setNotesAnswer(null);
      return void askNotes(r);
    }
    if (a === "pocket") return show(a);
    // the class is decided once, before anything is made: a plan (every class) or a follow-up on a lesson is
    // never held up by "which class?"
    const go = (classId?: string | null) =>
      void startTask(a, r, (id) => go(id), { soft: !!context, context, classId }).then((ok) => {
        if (!ok) return;
        if (a === "study") loadStudy(r, undefined, context);
        else if (a === "sketch") loadSketch(r, context);
        else if (a === "sheet") loadTable(r);
        else if (a === "planner") loadPlan(r);
        else if (a === "notes") {
          setNotesAnswer(null);
          if (wantsClassGuide(r)) makeGuide(r);
          else makeNote(r);
        }
      });
    go(opts?.classId);
  };

  /** "save this to bio" / "move it to my stats class": file what's on screen under that class. */
  const fileTo = (t: string): boolean => {
    const mv = t.match(/^(?:save|put|move|file|add|keep|stick) (?:this|it|that)(?: (?:drawing|sketch|diagram|graph|sheet|table|chart|set|plan|one))?\s+(?:to|in|into|under|for|with) (.+)$/);
    if (!mv) return false;
    const c = matchClass(mv[1], classes.classes);
    if (!item) p.say("There's nothing to file yet. Make something first.");
    else if (!c) p.say(`Which class? I have ${classes.classes.map((k) => classLabel(k)).join(", ") || "none yet"}.`);
    else void moveItem(c.id).then(() => p.say(`Saved to ${classLabel(c)}.`));
    return true;
  };
  useImperativeHandle(ref, () => ({
    open,
    browses: (text) => !!parseBrowse(text),
    openSaved: (id) =>
      void window.milo.lib.list({ classId: "all" }).then((xs) => {
        const it = xs.find((x) => x.id === id);
        if (it) openItem(it);
        else void p.say("I couldn't find that one.");
      }),
    today: (classId, size) => void (classId ? today(classId, size) : showToday()),
    lesson: (q) => (q.id ? goLesson(q.id, !!q.over, "home") : q.classId && q.topic ? teach(q.classId, { kind: "topic", id: q.topic, title: q.topic }, "home") : undefined),
    close: () => {
      req.current++;
      setLoading(null);
      show(null);
    },
    current: () => app,
    /** Only UNMISTAKABLE in-app commands run instantly. Everything else goes to the router, which knows what's open. */
    voice: (text) => {
      if (!app) return false;
      const t = clean(text);
      // the answer to "what does the exam cover?": "chapters 6 to 8"
      const gw = guideWait.current;
      if (gw && Date.now() - gw.at < 3 * 60e3 && /\b(chapters?|ch|units?|modules?|weeks?|lectures?|sections?)\.?\s*\d|\b(everything|all of it)\b/.test(t) && !/\b(open|close|quiz|flashcards?)\b/.test(t)) {
        guideWait.current = null;
        void makeGuide(`${gw.request} covering ${t}`);
        return true;
      }
      if (editClasses && !/^(close|stop|go|never ?mind|cancel)\b/.test(t) && !/\b(close|open|chrome|move)\b/.test(t)) {
        setEditClasses({ seed: text });
        return true;
      }
      // "save this to bio" / "move it to my stats class"
      if (fileTo(t)) return true;
      if (asksLesson(t)) return true; // "go on with my lesson"
      // "show my math sketches" / "open my bio folder" / "open my last drawing"
      const br = parseBrowse(t);
      if (br) {
        open(app, text);
        return true;
      }
      // "go to the math tab" / "switch to my bio class" / "open English" / "math tab": the class chips are tabs.
      const sw = t.match(/^(?:((?:switch|change|go|flip|jump|move)(?: over)? to|open(?: up)?|i'?m (?:working on|doing|studying)(?: for)?|let'?s do|now)\s+)?(?:my |the )?(.{2,40}?)(?: (tab|class|course))?$/);
      if (sw && !/\b(sketch|sheet|study|notes?|planner|pocket|library|chrome|safari|app|it|that|this)\b/.test(sw[2])) {
        const said = sw[2];
        const explicit = !!sw[3];
        const hasVerb = !!sw[1];
        if (/^(all|all classes|everything)$/.test(said) && (explicit || hasVerb)) {
          switchClass(null);
          p.say("All classes.");
          return true;
        }
        const c = matchClass(said, classes.classes);
        if (c && (explicit || hasVerb)) {
          switchClass(c.id);
          p.say(`${classLabel(c)}. Everything fits it now.`);
          return true;
        }
        if (explicit) {
          p.say(classes.classes.length ? `I don't see a ${said} tab. I have ${classes.classes.map((k) => classLabel(k)).join(", ")}. Tap the pencil to add it.` : "You don't have any class tabs yet. Say: my classes are, then list them.");
          return true;
        }
      }
      if (app === "study" && study && studyRef.current) {
        const s = studyRef.current;
        // in a lesson: on from the line he was stopped at, and "yes" to "want to try a different one?"
        if (inLesson() && s.goOn && /^(keep going|continue|go on|go ahead|carry on|resume)$/.test(t)) return s.goOn(), true;
        if (s.offers?.() && /^(yes|yep|yes please|sure|let'?s do it|try (one|it|another)|(a |another )?different (one|example)|another( (one|example))?)$/.test(t)) return s.more(), true;
        if (/^(next|next one|next problem|keep going|continue|go on)$/.test(t)) return s.next(), true;
        if (/^(hint|give me a hint|i'?m stuck)$/.test(t)) return s.hint(), true;
        if (/^(show me how|walk me through it|show (the )?(answer|steps|solution)|solve it|i give up)$/.test(t)) return s.show(), true;
        if (/^(again|replay|say that again|repeat)$/.test(t)) return s.replay(), true;
        if (/^(flip( it)?|turn it over)$/.test(t)) return s.show(), true;
        if (/^(easier|make it easier|an easier one|too hard)$/.test(t)) return s.easier(), true;
        if (/^(harder|make it harder|a harder one|too easy|challenge me)$/.test(t)) return s.harder(), true;
        // An answer: "the answer is 0.05", "i got 12", or just a number / short math.
        if (s.awaiting()) {
          const m = t.match(/^(?:(?:the )?answer is|i got|i get|my answer is|it equals|equals)\s+(.+)/);
          if (m) return s.answer(m[1]), true;
          if (/^[-+]?[\d.,/ ]+%?$|^[\d\s.+\-*/^()=x%]+$/.test(t)) return s.answer(text), true;
        }
      }
      if (app === "sheet" && table && sheetRef.current && /^((make it|switch to|change it to|turn it into) )?(a |an )?(histogram|box ?plot|bar (chart|graph)|line (chart|graph)|scatter ?plot|pie chart)$|^(more|fewer) bins$|^\d{1,2} bins$/.test(t)) {
        sheetRef.current.ask(text);
        return true;
      }
      return false;
    },
    /** The router decided this is for the open app. */
    gotoClass: (text) => {
      const m = clean(text).match(/^(?:go to|go into|open(?: up)?|switch to|pull up|bring up|show me|take me to)\s+(?:my |the )?(.+?)\s+(?:tab|class|folder)$/);
      const c = m ? matchClass(m[1], classes.classes) : null;
      if (!c) return false;
      if (!app) show(lastApp.current);
      switchClass(c.id);
      p.say(`Here's ${classLabel(c)}.`);
      return true;
    },
    direct: (text) => {
      if (!app) return false;
      const t = clean(text);
      if (app === "study" && TODAY_ASK.test(t)) return void showToday(), true;
      if (fileTo(t)) return true; // "save this to English" moves what's open; it never makes something new
      if (asksLesson(t)) return true;
      if (app === "study") {
        const s = studyRef.current;
        if (study && s) {
          if (s.awaiting() && !/^(make|give|create|another|more|new|teach|flash|quiz|test|practice)\b/.test(t)) return s.answer(text), true;
          if (/^(another|more|one more|give me (another|more))\b/.test(t)) return s.more(), true;
          if (/^(hint|help)\b/.test(t)) return s.hint(), true;
          if (/^(show|explain|how|walk|solve)\b/.test(t)) return s.show(), true;
          if (/^next\b/.test(t)) return s.next(), true;
        }
        loadStudy(text);
        return true;
      }
      if (app === "sheet") {
        if (table && sheetRef.current) sheetRef.current.ask(text);
        else loadTable(text);
        return true;
      }
      if (app === "sketch") {
        loadSketch(sketch && !isNewSketch(text) ? editRequest(text) : text);
        return true;
      }
      if (app === "notes") {
        const n = notesRef.current?.current();
        if (n && /\b(quiz me|test me|flash ?cards|practice)\b/.test(t)) {
          studyNote(n, /flash ?cards/.test(t) ? "cards" : /test/.test(t) ? "test" : "practice");
          return true;
        }
        if (/^(add|put|write|note|append)\b/.test(t) && n) {
          const body = text.replace(/^(add|put|write|note|append)( that)?[:,]?\s*/i, "").replace(/\s*(to|in|into) (my |the |this )?notes?\.?$/i, "");
          notesRef.current?.appendToOpen(body).then((ok) => (ok ? p.say("Added.") : makeNote(text)));
          return true;
        }
        if (/^(what|when|where|who|how|why|did|do|does|which|find|search|is there)\b/.test(t) || /\?$/.test(text.trim())) askNotes(text);
        else makeNote(text);
        return true;
      }
      if (app === "planner") {
        loadPlan(text);
        return true;
      }
      return false;
    },
    describe: () => {
      if (!app) return "";
      if (lib) return `Milo's library of saved work (folder: ${lib.cls === "all" ? "all classes" : classLabel(classes.classes.find((c) => c.id === lib.cls))})`;
      const name = KIT_APPS.find((x) => x.id === app)!.name;
      const cls = activeClass ? ` (class: ${activeClass.name})` : "";
      if (app === "sheet" && table) return `Milo's Sheet${cls}, showing ${sheetRef.current?.describe() ?? `"${table.title}"`}`;
      if (app === "study" && study) return `Milo's Study app${cls}, ${study.course ? "in a lesson" : `${study.mode} mode`} on "${study.course?.from.title ?? study.set.title}"${studyRef.current?.awaiting() ? ", waiting for the student's answer" : ""}`;
      if (app === "sketch" && sketch) return `Milo's Sketch app${cls}, showing "${sketch.title}"`;
      if (app === "notes") return `Milo's Notes app${cls}${notesRef.current?.current() ? `, note "${notesRef.current.current()!.title}" open` : ""}`;
      if (app === "planner" && plan) return `Milo's Planner${cls}, showing "${plan.title}"`;
      return `Milo's ${name} app${cls}`;
    },
    hold: async () => {
      p.setBubble("Holding it…");
      const r = await window.milo.kit.hold();
      if (!r.ok) {
        p.setBubble(null);
        return void p.say(r.text);
      }
      setPocketV((v) => v + 1);
      p.setBubble(null);
      p.say("Got it. I'm holding it.");
    },
    drop: async (target) => {
      const items = await window.milo.kit.pocket();
      const it = items[0];
      if (!it) return void p.say("My pocket's empty. Select something and say hold this.");
      await window.milo.kit.pocketCopy(it.id);
      show(null);
      if (target && target.trim()) await p.runTask(`Paste what's on the clipboard into ${target}: click into its text box or the right spot, then press cmd+v. Don't send it.`);
      else await p.runTask(`switch to ${it.from && !/milo|electron/i.test(it.from) ? it.from : "the app I was just using"} and paste`);
    },
    setupClasses: (text) => {
      req.current++;
      setLoading(null);
      setError(null);
      setEditClasses({ seed: text && text.trim() ? text : undefined });
      if (!app) show("study");
    },
    saveToNotes: async (body, title) => {
      const n = await window.milo.kit.saveNote({ title: title || body.split(/[.\n]/)[0].slice(0, 60) || "Note", course: "General", body });
      setNotesFocus(n.id);
      show("notes");
      p.say("Saved to your notes.");
    },
  }));

  if (!app) return null;
  const meta = KIT_APPS.find((x) => x.id === app)!;
  const title =
    app === "study" && study ? study.course?.from.title ?? study.set.title : app === "sketch" && sketch ? sketch.title : app === "sheet" && table ? table.title : app === "planner" && plan ? plan.title : meta.hint;

  let body: React.ReactNode;
  if (editClasses)
    body = (
      <ClassesEditor
        store={classes}
        seed={editClasses.seed}
        courses={[...new Set(p.briefItems().map((i) => i.course).filter(Boolean))]}
        say={(t) => void p.say(t)}
        onSave={(s2) => {
          setClasses(s2);
          setEditClasses(null);
        }}
      />
    );
  else if (lib)
    body = (
      <Library
        classes={classes}
        initialClass={lib.cls}
        initialFilter={lib.filter}
        onOpen={openItem}
        onOpenNote={(n) => {
          setLib(null);
          setNotesFocus(n.id);
          show("notes");
        }}
        onBack={() => setLib(null)}
      />
    );
  else if (loading) body = <KitLoading text={loading} />;
  else if (error && app !== "study") body = <div className="rp-error">{error}</div>;
  else if (app === "study") {
    body = study?.course && !error && !planOn ? (
      <LessonDeck
        key={study.id}
        ref={studyRef}
        data={lessonOf(study)}
        say={p.say}
        growing={study.growing}
        onProgress={(at) => {
          study.kept.progress = at;
          keepPlace(study);
        }}
        onNext={() => window.milo.kit.studyLesson({ id: study.kept.libId ?? "" })}
        onGo={(it) => openLesson(it)}
        another={(missed, ahead) => window.milo.kit.studyLesson({ id: study.kept.libId ?? "", another: missed.id, ahead }).then((r) => (r.ok ? r.items[0] : null))}
        add={(after, x) => {
          if (study.set.id) growing.current[study.set.id] ??= study;
          grow({ id: study.set.id ?? "", after: after.id, items: [x] as More["items"], done: !study.growing, say: study.set.say, note: study.set.note });
        }}
        planned={() => window.milo.kit.studyLesson({ id: study.kept.libId ?? "", planned: true }).then((r) => r.ok && r.planned)}
        onMore={(r, m) => loadStudy(r, m, undefined, topicsOf(study.set, r))}
        onOver={() => goLesson(study.kept.libId ?? "", true)}
        onClose={() => {
          setStudy(null);
          setItem(null);
          remember(activeRef.current, "study", null);
        }}
      />
    ) : study && !error && !planOn ? (
      <StudyDeck
        key={study.id}
        ref={studyRef}
        set={study.set}
        mode={study.mode}
        say={p.say}
        onMore={(r, m) => loadStudy(r, m, undefined, topicsOf(study.set, r))}
        growing={study.growing}
        progress={placeIn(study)}
        onProgress={(at) => {
          study.kept.progress = at; // also for when the deck closes and opens again (the library, another app)
          keepPlace(study);
          if (study.growing && at && study.set.id && study.set.classId) void window.milo.kit.studyTodayAt(study.set.classId, study.set.id, at.i).catch(() => {});
        }}
      />
    ) : (
      <>
        {/* what went wrong, over the page where the student can say it another way or add a file */}
        {error && <div className="rp-error" role="status">{error}{less && <button className="kit-btn kit-btn--sm" style={{ display: "block", marginTop: 8 }} onClick={less.go}>Make {less.n}</button>}</div>}
        {planOn && !error && <PlanCard {...planOn} classes={classes.classes} onStart={(id, size) => void today(id, size)} onLater={() => setPlanOn(null)} />}
        <LessonCard key={`lesson ${classes.active} ${want}`} classId={classes.active} want={want} onGo={(id, over) => goLesson(id, over)} />
        {activeClass && <ExamMapCard key={activeClass.id} cls={activeClass} portal={portalNow()} onStudy={(t) => void studyTopic(activeClass.id, t)} onTeach={(t) => teach(activeClass.id, { kind: "topic", id: t.key, title: t.name })} />}
        <StudyStart subject={subject} onGo={(r, m) => loadStudy(r, m)} />
        <RecentShelf app="study" cls={activeClass} onOpen={openItem} onAll={() => openLibrary("study")} />
      </>
    );
  } else if (app === "sketch") {
    body = sketch ? (
      <SketchView sketch={sketch} onAsk={(r) => loadSketch(editRequest(r))} />
    ) : (
      <>
        <AskBox placeholder={starters.sketchHint} onGo={loadSketch} />
        <Starters label={activeClass ? `For ${activeClass.code || activeClass.name}` : "Try"} items={starters.sketch} onGo={loadSketch} />
        <RecentShelf app="sketch" cls={activeClass} onOpen={openItem} onAll={() => openLibrary("sketch")} />
      </>
    );
  } else if (app === "sheet") {
    body = table ? (
      <SheetView
        key={tableKey}
        ref={sheetRef}
        table={table}
        onChange={(t: Table) => {
          if (!item || item.app !== "sheet") return;
          if (sheetSave.current) clearTimeout(sheetSave.current);
          sheetSave.current = setTimeout(() => void window.milo.lib.save({ id: item.id, app: "sheet", title: t.title, data: keepSums(table, t) }), 800);
        }}
        say={(t) => p.say(t)}
        needRoom={() => {
          if (p.size === "compact") p.onSize("half");
        }}
        onBig={(spec: GraphSpec, t: string) => {
          setSketch({ title: t, say: "Here's your data.", graph: spec, image_prompt: null });
          show("sketch");
          setItem(null);
          p.onSize("full");
        }}
      />
    ) : (
      <>
        <AskBox placeholder={starters.sheetHint} onGo={loadTable} />
        <Starters label={activeClass ? `For ${activeClass.code || activeClass.name}` : "Try"} items={starters.sheet} onGo={loadTable} />
        <RecentShelf app="sheet" cls={activeClass} onOpen={openItem} onAll={() => openLibrary("sheet")} />
      </>
    );
  } else if (app === "planner") {
    body = plan ? <PlannerView plan={plan} say={(t) => p.say(t)} onPractice={(topic) => loadStudy(`practice problems: ${topic}`, "practice")} onRebuild={() => loadPlan("Rebuild my study plan")} /> : (
      <>
        <AskBox placeholder="Plan my week for Exam 3 on Nov 25…" onGo={loadPlan} />
        <RecentShelf app="planner" cls={activeClass} onOpen={openItem} onAll={() => openLibrary("planner")} />
      </>
    );
  } else if (app === "notes") body = <NotesView ref={notesRef} cls={activeClass} focusId={notesFocus} answer={notesAnswer} say={(t) => p.say(t)} onStudy={studyNote} onTeach={(n) => teachNote(n)} />;
  else body = <PocketView version={pocketV} onDrop={(it: PocketItem) => (async () => { await window.milo.kit.pocketCopy(it.id); show(null); await p.runTask(`switch to ${it.from && !/milo|electron/i.test(it.from) ? it.from : "the app I was just using"} and paste`); })()} />;

  return (
    <KitPanel
      app={app}
      kicker={editClasses ? "Your classes" : lib ? "Library" : `${meta.name}${activeClass ? ` · ${activeClass.code || activeClass.name}` : study && app === "study" ? ` · ${study.set.subject}` : ""}`}
      sub={
        editClasses || lib ? null : (
          <div className="kit-subrow">
            <ClassBar store={classes} onPick={switchClass} onEdit={() => setEditClasses({})} />
            {item && !lib && !loading && <SavedPill classes={classes.classes} classId={item.classId} fresh={item.fresh} onMove={(id) => void moveItem(id)} />}
          </div>
        )
      }
      actions={
        app !== "pocket" && !editClasses ? (
          <button className={`rp-icon ${lib ? "rp-icon--on" : ""}`} onClick={() => (lib ? setLib(null) : openLibrary(libFilterFor(app)))} title="Your saved work, by class">
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden>
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
            </svg>
          </button>
        ) : null
      }
      title={editClasses ? "Every app fits the class you pick" : lib ? "Your saved work" : stripMath(title)}
      working={!!loading}
      size={p.size}
      onSize={p.onSize}
      onClose={() => {
        req.current++;
        setLoading(null);
        setEditClasses(null);
        show(null);
      }}
      style={p.style}
      hover={p.hover}
    >
      {body}
    </KitPanel>
  );
});

function AskBox({ placeholder, onGo }: { placeholder: string; onGo: (q: string) => void }) {
  // ready to type, but without scrolling what stands above it (the Exam Map) out of sight
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  return (
    <form
      className="sd-input kit-ask"
      onSubmit={(e) => {
        e.preventDefault();
        const v = (e.currentTarget.elements.namedItem("q") as HTMLInputElement).value.trim();
        if (v) onGo(v);
      }}
    >
      <input ref={box} name="q" placeholder={placeholder} />
      <button className="kit-btn kit-btn--primary">Go</button>
    </form>
  );
}

function Starters({ label, items, onGo }: { label: string; items: { label: string; request: string }[]; onGo: (r: string) => void }) {
  if (!items.length) return null;
  return (
    <div className="kit-starters">
      <span className="kit-starters__lab">{label}</span>
      {items.map((it) => (
        <button key={it.label} className="kit-btn" onClick={() => onGo(it.request)}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

function StudyStart({ onGo, subject }: { onGo: (q: string, mode?: StudyMode) => void; subject?: Subject }) {
  const st = startersFor(subject), size = eachLine(sizeLine(useMonth(), "study_set"));
  return (
    <div className="sd-start">
      <AskBox placeholder={st.studyHint} onGo={(q) => onGo(q)} />
      <Starters label={subject ? SUBJECT_NAMES[subject] : "Try"} items={st.study} onGo={(r) => onGo(r)} />
      <div className="sd-quick">
        <button className="kit-btn" onClick={() => onGo("practice problems on what's on my screen", "practice")}>Problems from my screen</button>
        <button className="kit-btn" onClick={() => onGo("flashcards on what's on my screen", "cards")}>Flashcards from my screen</button>
        <button className="kit-btn" onClick={() => onGo("a practice test on what's on my screen", "test")}>Practice test</button>
        <button className="kit-btn" onClick={async () => {
          const weak = await window.milo.kit.weak();
          onGo(weak.length ? `practice: ${weak.slice(0, 4).map((w) => w.skill).join(", ")}` : "a mix of practice problems for my classes", "practice");
        }}>My weak spots</button>
      </div>
      {size && <small className="sd-size">{size}</small>}
    </div>
  );
}

export default KitHost;
