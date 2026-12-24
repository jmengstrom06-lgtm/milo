// Today's 10, the part that knows this Mac: the plan from the saved maps, the answers and the calendar; the set that is
// built ahead once a day, only inside the AI budget; and the start, which gives what is there at once and makes the rest
// while the student answers. No D2L call. The words of a set stay in userData/study-today, one file per class.
import { app, net } from "electron";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import type { ApiErr, ApiOk } from "./brain";
import { classFilesOn, loadIndex, onClassesSwept, onFilesOff } from "./classFiles";
import { classById, loadClasses, type Klass } from "./classes";
import { itemDeps, type More } from "./classSet";
import type { ExamMap } from "./examMap";
import { loadMap } from "./examMapStore";
import { examToAsk, forgetScoresBut, noteExams } from "./examScores";
import { examCalled } from "./examWords";
import { calendarBusy, googleStatus } from "./google";
import { listItems } from "./library";
import { isPaused } from "./pause";
import { tidy } from "./quoteMatch";
import { makeClassSet, type ClassItem, type ClassSet } from "./studyItems";
import { dayPlan, daysTo, examEstimate, freeMinutes, pickBank, tooSoon, topicReady, type BankItem, type DayPlan, type Estimate, type ExamAhead, type Ready } from "./studyPlan";
import { lastAnswers, topicStates } from "./studyStore";
import { topicKey } from "./topicKey";
import { budget } from "./usage";
import { within } from "./verify";

export type DueItem = { title: string; kind?: string; dueAt: number };
/** A set as kit:study gives it. id: which set the `more` questions belong to. */
export type TodaySet = ClassSet & { classId: string; id: string; /** more questions follow */ growing?: true };

const HOUR = 3600e3;
/** The calendar is asked every time, but a slow one never holds the card up. */
const CALENDAR_MS = 5000;
/** Questions asked of the writer at once. */
const AT_ONCE = 10;
const FIRST = 4;
const localDay = (t: number) => new Date(t).toLocaleDateString("en-CA");

// ---------- the plan ----------
const readyOf = (k: Klass, m: ExamMap | null, now: number): Ready[] => (m?.exam ? topicReady(m.topics, topicStates(k.id, now), now) : []);
/** The exam a class studies for. Null: none with a day, or it is over (when D2L gave its hour). */
function ahead(k: Klass, now: number): ExamAhead | null {
  const m = loadMap(k.id);
  const e = m?.exam;
  if (!e?.date || !m!.topics.length || !Number.isFinite(Date.parse(e.date))) return null;
  if ((e.dateFrom === "calendar" || e.dateFrom === "quiz") && Date.parse(e.date) < now) return null;
  return { classId: k.id, className: k.name, exam: e.name, date: e.date, weight: e.weight, ready: readyOf(k, m, now) };
}
export function readyFor(k: Klass): { ready: Ready[]; estimate: Estimate } {
  const ready = readyOf(k, loadMap(k.id), Date.now());
  return { ready, estimate: examEstimate(ready) };
}
/** Minutes left today, or null when the calendar can't be read. */
async function freeToday(now: number, due: DueItem[]): Promise<number | null> {
  try {
    if (!googleStatus().connected) return null;
    const events = await within(calendarBusy(1), CALENDAR_MS, null);
    return events && freeMinutes({ now, events, due });
  } catch {
    return null;
  }
}
export type Look = { plan: DayPlan | null; ready: Ready[]; estimate: Estimate; ask?: { classId: string; exam: string }; building?: true };
/** Everything the card shows. `due`: what the window already knows is due. */
export async function lookToday(due: DueItem[] = []): Promise<Look> {
  const now = Date.now();
  const classes = loadClasses().classes;
  const exams = classes.map((k) => ahead(k, now)).filter((x): x is ExamAhead => !!x);
  const near = exams.filter((e) => daysTo(e.date, now) >= 0 && daysTo(e.date, now) <= 21);
  noteExams(near.map((e) => ({ classId: e.classId, exam: e.exam, date: e.date, said: examEstimate(e.ready) })), now);
  const ask = examToAsk(classes.map((k) => k.id), now);
  const plan = near.length ? dayPlan({ now, exams: near, free: await freeToday(now, due) }) : null;
  const ready = near.find((e) => e.classId === plan?.classId)?.ready ?? [];
  return { plan, ready, estimate: examEstimate(ready), ...(ask ? { ask } : {}), ...(plan && building.has(plan.classId) ? { building: true as const } : {}) };
}
/** Today's plan. (No D2L call: `portal` is who asks.) */
export async function todayFor(_portal: string, due: DueItem[] = []): Promise<DayPlan | null> {
  return (await lookToday(due)).plan;
}

// ---------- the saved sets ----------
type Saved = { day: string; set: ClassSet & { classId: string }; topics: DayPlan["topics"] };
const folder = () => path.join(app.getPath("userData"), "study-today");
const fileName = (id: string) => (/^[a-z0-9_-]{1,80}$/.test(id) ? `${id}.json` : `${id.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40)}-${createHash("sha1").update(id).digest("hex").slice(0, 16)}.json`);
function write(file: string, data: unknown): boolean {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
    fs.renameSync(`${file}.tmp`, file); // never half a set
    return true;
  } catch (e) {
    bb("study_today", "save_failed", { error: (e as Error).message.slice(0, 80) });
    return false;
  }
}
const goodItem = (i: Partial<ClassItem> | null): i is ClassItem => !!i && typeof i.id === "string" && typeof i.prompt === "string" && !!i.prompt && typeof i.answer === "string" && typeof i.skill === "string" && ["math", "source", "second"].includes(i.checked ?? "") && Array.isArray(i.steps);
function loadSaved(classId: string): Saved | null {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(folder(), fileName(classId)), "utf8")) as Saved;
    return s?.set?.classId === classId && Array.isArray(s.set.items) ? { ...s, set: { ...s.set, items: s.set.items.filter(goodItem) } } : null;
  } catch {
    return null;
  }
}
/** Its files were turned off, or the class was removed: what was built from them goes. */
function forget(file: string): void {
  try {
    fs.rmSync(path.join(folder(), file), { force: true });
  } catch (e) {
    bb("study_today", "delete_failed", { error: (e as Error).message.slice(0, 80) });
  }
}
onFilesOff((classId) => forget(fileName(classId)));
/** Only these classes are left. (Told whenever the class list changes, also from another Mac.) */
function forgetTodayBut(classIds: string[]): void {
  const stay = new Set(classIds.map(fileName));
  try {
    for (const f of fs.readdirSync(folder())) if (!stay.has(f)) forget(f);
  } catch {
    /* nothing was ever built */
  }
  forgetScoresBut(classIds);
}
onClassesSwept(forgetTodayBut);

// ---------- the questions ----------
/** Every checked question this class has: its sets in the library, and the set built ahead (also one of another day that
 *  nobody opened: it was paid for). Each with how it went last time. */
function bankOf(classId: string): BankItem[] {
  const last = lastAnswers(classId);
  const lib = listItems({ classId, app: "study" }).flatMap((x) => {
    const d = x.data as { set?: { items?: unknown }; items?: unknown } | null;
    const items = d?.set?.items ?? d?.items;
    return Array.isArray(items) ? (items as Partial<ClassItem>[]) : [];
  });
  const all = [...(loadSaved(classId)?.set.items ?? []), ...lib].filter(goodItem);
  return all.map((i) => {
    const a = last.get(i.id);
    return a ? { ...i, missed: !a.right, answeredAt: a.at } : i;
  });
}
const bare = ({ missed: _m, answeredAt: _a, ...i }: BankItem): ClassItem => i;
/** Topic by topic in turn: the first questions are already a bit of everything the plan has. */
function mixed(items: ClassItem[]): ClassItem[] {
  const rows = [...new Set(items.map((i) => topicKey(i.skill)))].map((s) => items.filter((i) => topicKey(i.skill) === s));
  return Array.from({ length: Math.max(0, ...rows.map((r) => r.length)) }, (_, n) => rows.flatMap((r) => r[n] ?? [])).flat();
}
/** As many as the plan asks, and of its topics as it shares them out; what is missing on one comes from the others. */
function cut(items: ClassItem[], plan: DayPlan): ClassItem[] {
  const own = plan.topics.flatMap((t) => items.filter((i) => topicKey(i.skill) === t.key).slice(0, t.count));
  return mixed([...own, ...items.filter((i) => !own.includes(i))].slice(0, plan.count));
}
const planOf = (k: Klass, size?: number): DayPlan | null => {
  const now = Date.now();
  const e = ahead(k, now);
  return e && dayPlan({ now, exams: [e], free: null, size });
};
/** The plan's own name for what the writer says a question is about, so that its answer moves that topic's bar. */
function topicOf(said: string, plan: DayPlan): string {
  const key = topicKey(said);
  const near = plan.topics.find((t) => t.key === key) ?? plan.topics.find((t) => key && (` ${key} `.includes(` ${t.key} `) || ` ${t.key} `.includes(` ${key} `)));
  return near?.name ?? said;
}
/** New questions for what the plan still lacks, through the class road (its files, a receipt, a second check). */
async function make(k: Klass, plan: DayPlan, count: number, have: ClassItem[]): Promise<ApiOk<ClassItem[]> | ApiErr> {
  const on = classFilesOn(k.id);
  const lack = plan.topics.map((t) => ({ ...t, n: Math.max(0, t.count - have.filter((i) => topicKey(i.skill) === t.key).length) }));
  const want = lack.some((t) => t.n) ? lack.filter((t) => t.n) : lack;
  const map = new Map((loadMap(k.id)?.topics ?? []).map((t) => [t.key, t]));
  const ready = readyOf(k, loadMap(k.id), Date.now());
  const request = `practice problems for ${examCalled(plan.className, plan.exam)}: ${want.map((t) => (want.length > 1 && t.n ? `${t.name} (about ${t.n})` : t.name)).join(", ")}`;
  // (with the files off no saved question goes along either: it may hold their words)
  const known = [...bankOf(k.id), ...have].map((i) => i.prompt);
  const r = await makeClassSet(
    {
      ix: on ? loadIndex(k.id) : null,
      request,
      mode: "practice",
      count,
      topics: want.map((t) => ({ name: t.name, detail: map.get(t.key)?.detail ?? "", pieces: map.get(t.key)?.files.flatMap((f) => f.pieces) ?? [] })),
      weak: want.filter((t) => ready.find((x) => x.key === t.key)?.missed).map((t) => t.name),
      avoid: on ? known : [],
    },
    itemDeps(k),
  );
  if (!r.ok) return r;
  const seen = new Set(known.map(tidy));
  const items = (r.data.items as ClassItem[]).filter((i) => !seen.has(tidy(i.prompt))).map((i) => ({ ...i, skill: topicOf(i.skill, plan) }));
  return items.length ? { ok: true, data: items } : { ok: false, text: "I couldn't make new questions just now. Try again." };
}
const setOf = (k: Klass, plan: DayPlan, items: ClassItem[]): Saved["set"] => ({
  title: `${examCalled(plan.className, plan.exam)}, ${plan.minutes} minutes`,
  subject: k.name,
  say: "",
  lesson: null,
  items,
  note: "",
  fromClass: items.some((i) => i.src),
  topics: plan.topics.map((t) => t.name),
  classId: k.id,
});

// ---------- building ahead ----------
/** One line for the day, whichever class it was: built, or how often it was tried. */
type Day = { day: string; done: boolean; tries: number; at: number };
const dayFile = () => path.join(app.getPath("userData"), "study-today.json");
function dayState(now: number): Day {
  const none: Day = { day: localDay(now), done: false, tries: 0, at: 0 };
  try {
    const d = JSON.parse(fs.readFileSync(dayFile(), "utf8")) as Day;
    return d?.day === none.day ? { ...none, ...d } : none;
  } catch {
    return none;
  }
}
/** Classes whose set is being built ahead right now. */
const building = new Map<string, Promise<void>>();
let turn: Promise<void> | null = null;
/** Today's 12 minutes, built before they are asked for: for one exam, once a day, only with budget left, online and not
 *  paused. What stops it for now doesn't use up the day. Never throws. */
export function prebuild(): Promise<void> {
  turn ??= build()
    .catch((e) => bb("study_today", "build_failed", { error: String((e as Error)?.message ?? e).slice(0, 80) }))
    .finally(() => (turn = null));
  return turn;
}
const mayBuild = () => budget() === "ok" && !isPaused() && net.isOnline();
async function build(): Promise<void> {
  const now = Date.now();
  const day = dayState(now);
  // a second try an hour after the first, and no third
  if (day.done || day.tries > 1 || (day.tries && now - day.at < HOUR) || !mayBuild()) return;
  const today = (await lookToday()).plan;
  const k = classById(today?.classId ?? null);
  if (!today || today.full || !k || !classFilesOn(k.id)) return;
  const plan = planOf(k, 12);
  if (!plan || !mayBuild()) return;
  const run = (async () => {
    const saved = pickBank(bankOf(k.id), plan, now).map(bare);
    const count = plan.count - saved.length;
    write(dayFile(), { ...day, tries: day.tries + 1, at: now }); // before the call: a crash in it counts as a try
    const r = await make(k, plan, count, saved).catch((): ApiErr => ({ ok: false, text: "" }));
    bb("study_today", "built", { class: k.id, ok: r.ok, saved: saved.length, made: r.ok ? r.data.length : 0, asked: count });
    if (!r.ok || !classFilesOn(k.id) || !classById(k.id)) return;
    const items = mixed([...saved, ...r.data]);
    if (write(path.join(folder(), fileName(k.id)), { day: day.day, set: setOf(k, plan, items), topics: plan.topics } satisfies Saved)) write(dayFile(), { ...day, done: true, tries: day.tries + 1, at: now });
  })().finally(() => building.delete(k.id));
  building.set(k.id, run);
  await run;
}

// ---------- the start ----------
let sets = 0;
/** Today's questions for one class, the first ones at once when there are any. `more`: gets the rest as it is made. */
export async function startToday(classId: string, size: number | undefined, more: (m: More) => void): Promise<ApiOk<TodaySet> | ApiErr> {
  const k = classById(classId);
  const plan = k && planOf(k, size);
  if (!k || !plan) return { ok: false, text: "I don't see an exam coming up for that class." };
  const id = `today-${Date.now().toString(36)}-${++sets}`;
  /** What is on this Mac for the plan: today's own set first, then other questions of the class. */
  const stock = (): ClassItem[] => {
    const now = Date.now();
    const bank = bankOf(k.id);
    const s = loadSaved(k.id);
    const own = new Set(s?.day === localDay(now) ? s.set.items.map((i) => i.id) : []);
    const mine = bank.filter((i, n) => own.has(i.id) && !tooSoon(i, now) && bank.findIndex((x) => x.id === i.id) === n);
    if (mine.length >= plan.count) return cut(mine.map(bare), plan);
    const asked = new Set(mine.map((i) => tidy(i.prompt)));
    return cut([...mine, ...pickBank(bank.filter((i) => !asked.has(tidy(i.prompt))), plan, now)].map(bare), plan);
  };
  let items = stock();
  const had = items.length;
  if (!items.length) {
    const r = await make(k, plan, Math.min(FIRST, plan.count), []);
    if (!r.ok) return r;
    items = r.data.slice(0, plan.count);
  }
  bb("study_today", "start", { class: k.id, minutes: plan.minutes, asked: plan.count, saved: had, first: items.length });
  if (items.length < plan.count) void fill(k, plan, items, !had, stock, (xs, done) => more({ id, items: xs, done }));
  return { ok: true, data: { ...setOf(k, plan, items), id, ...(items.length < plan.count ? { growing: true as const } : {}) } };
}
/** The rest of a set the student already has open. It only ever grows. Outside the budget it stays as long as it is. */
async function fill(k: Klass, plan: DayPlan, first: ClassItem[], made: boolean, stock: () => ClassItem[], more: (items: ClassItem[], done: boolean) => void): Promise<void> {
  const have = [...first];
  const add = (xs: ClassItem[]) => {
    const fresh = xs.filter((x) => !have.some((h) => h.id === x.id || tidy(h.prompt) === tidy(x.prompt))).slice(0, plan.count - have.length);
    have.push(...fresh);
    if (fresh.length) more(fresh, have.length >= plan.count);
    return fresh.length;
  };
  try {
    // the set that is being built for today is on its way already: nothing is made twice
    const ahead = building.get(k.id);
    if (ahead) {
      await ahead;
      add(stock());
    }
    while (have.length < plan.count && mayBuild()) {
      const r = await make(k, plan, Math.min(AT_ONCE, plan.count - have.length), have);
      if (!r.ok || !add(r.data)) break;
      made = true;
    }
    if (made) write(dayFile(), { ...dayState(Date.now()), done: true }); // today's questions are made: none are built ahead now
  } catch (e) {
    bb("study_today", "fill_failed", { error: String((e as Error)?.message ?? e).slice(0, 80) });
  }
  if (have.length < plan.count) more([], true);
}
