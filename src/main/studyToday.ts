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
import { inQuiet, prefs } from "./prefs";
import { tidy } from "./quoteMatch";
import { makeClassSet, type ClassItem, type ClassSet } from "./studyItems";
import { dayPlan, daysTo, examEstimate, freeGaps, freeMinutes, pickBank, tooSoon, topicReady, type BankItem, type DayPlan, type Estimate, type ExamAhead, type Ready, type ToCheck } from "./studyPlan";
import { lastAnswers, onStudyChange, topicStates } from "./studyStore";
import { topicKey } from "./topicKey";
import { budget } from "./usage";
import { within } from "./verify";

export type DueItem = { title: string; kind?: string; dueAt: number };
/** A set as kit:study gives it. id: which set the `more` questions belong to. */
export type TodaySet = ClassSet & { classId: string; id: string; /** more questions follow */ growing?: true };

const HOUR = 3600e3;
/** A slow calendar never holds the card up. */
const CALENDAR_MS = 5000;
/** Questions asked of the writer at once. */
const AT_ONCE = 10;
const FIRST = 4;
const localDay = (t: number) => new Date(t).toLocaleDateString("en-CA");

// ---------- the plan ----------
const readyOf = (k: Klass, m: ExamMap | null, now: number): Ready[] => (m?.exam ? topicReady(m.topics, topicStates(k.id, now), now) : []);
/** An exam with no hour of its own is over by this hour of its day. */
const EVENING = 18;
/** Is its hour known? D2L gives one, but "ends 23:59" only says which day. */
function isTimed(e: { date: string | null; dateFrom: string | null }): boolean {
  if (!e.date || (e.dateFrom !== "calendar" && e.dateFrom !== "quiz")) return false;
  const d = new Date(e.date);
  return !(d.getHours() === 23 && d.getMinutes() === 59);
}
/** Is it over? By its own hour when that is known. */
function isOver(e: NonNullable<ExamMap["exam"]>, now: number): boolean {
  if (!e.date) return false;
  if (isTimed(e)) return Date.parse(e.date) < now;
  const days = daysTo(e.date, now);
  return days < 0 || (days === 0 && new Date(now).getHours() >= EVENING);
}
/** Did the student say yes to what Milo read is on the exam? Nothing is planned before that. */
const sureOf = (m: ExamMap): boolean => m.confirmed === true;
type Ahead = ExamAhead & { timed: boolean; sure: boolean };
/** The exam a class has ahead. Null: none with a day, or it is over. */
function ahead(k: Klass, now: number): Ahead | null {
  const m = loadMap(k.id);
  const e = m?.exam;
  if (!e?.date || !m!.topics.length || !Number.isFinite(Date.parse(e.date))) return null;
  if (isOver(e, now)) return null;
  return { classId: k.id, className: k.name, exam: e.name, date: e.date, weight: e.weight, ready: readyOf(k, m, now), timed: isTimed(e), sure: sureOf(m!) };
}
/** The bars and the estimate of a class's next exam: none for one that is over. */
export function readyFor(k: Klass): { ready: Ready[]; estimate: Estimate } {
  const now = Date.now();
  const m = loadMap(k.id);
  const ready = m?.exam && !isOver(m.exam, now) ? readyOf(k, m, now) : [];
  return { ready, estimate: examEstimate(ready) };
}
/** Will the day's plan really have this topic again on the day it is due? Only one of an exam that is planned for, and
 *  not over by then. (`sure`: the student said yes to what is on it.) */
export function bringsBack(k: Klass, key: string, due: number): boolean {
  const e = ahead(k, Date.now()) as (ExamAhead & { sure?: boolean }) | null;
  const days = e && e.sure !== false && e.ready.some((r) => r.key === key) ? daysTo(e.date, Math.max(due, Date.now())) : -1;
  return days >= 0 && days <= 21;
}
/** Google is asked once in ten minutes at most, whoever looks: the card, the build, and Milo's own word. */
const CALENDAR_AGAIN = 10 * 60e3;
let read: { at: number; who: string; events: Promise<{ start: number; end: number }[] | null> } | null = null;
/** Paused, or in the student's quiet hours, Milo asks Google nothing. */
function leaveGoogle(now: number): boolean {
  const p = prefs();
  return isPaused() || (p.quiet && inQuiet(new Date(now).getHours(), p.quietFrom, p.quietTo));
}
/** What is left of today, or null when the calendar can't be read. */
async function freeToday(now: number, due: DueItem[]): Promise<{ free: number; gaps: number[] } | null> {
  try {
    const g = googleStatus();
    if (!g.connected) return null;
    const who = String(g.email ?? "");
    if (!read || read.who !== who || Math.abs(now - read.at) >= CALENDAR_AGAIN) {
      if (leaveGoogle(now)) return null;
      read = { at: now, who, events: calendarBusy(1).catch(() => null) };
    }
    const events = await within(read.events, CALENDAR_MS, null);
    return events && { free: freeMinutes({ now, events, due }), gaps: freeGaps({ now, events }) };
  } catch {
    return null;
  }
}
export type Look = { plan: DayPlan | null; ready: Ready[]; estimate: Estimate; ask?: { classId: string; exam: string }; /** the nearest exam whose topics wait for the student's yes */ check?: ToCheck; building?: true };
/** Everything the card shows. `due`: what the window already knows is due. */
export async function lookToday(due: DueItem[] = []): Promise<Look> {
  const now = Date.now();
  const classes = loadClasses().classes;
  const exams = classes.map((k) => ahead(k, now)).filter((x): x is Ahead => !!x && daysTo(x.date, now) >= 0 && daysTo(x.date, now) <= 21);
  const near = exams.filter((e) => e.sure);
  const wait = exams.filter((e) => !e.sure).sort((a, b) => Date.parse(a.date) - Date.parse(b.date))[0];
  const check = wait && { classId: wait.classId, className: wait.className, exam: wait.exam, days: daysTo(wait.date, now) };
  noteExams(near.map((e) => ({ classId: e.classId, exam: e.exam, date: e.date, said: examEstimate(e.ready), timed: e.timed })), now);
  const ask = examToAsk(classes.map((k) => k.id), now);
  const room = near.length ? await freeToday(now, due) : null;
  const plan = near.length ? dayPlan({ now, exams: near, free: room?.free ?? null, gaps: room?.gaps }) : null;
  const ready = near.find((e) => e.classId === plan?.classId)?.ready ?? [];
  return { plan, ready, estimate: examEstimate(ready), ...(ask ? { ask } : {}), ...(check ? { check } : {}), ...(plan && building.has(plan.classId) ? { building: true as const } : {}) };
}
/** Today's plan. (No D2L call: `portal` is who asks.) */
export async function todayFor(_portal: string, due: DueItem[] = []): Promise<DayPlan | null> {
  return (await lookToday(due)).plan;
}

// ---------- the saved sets ----------
/** exam: which exam and topics it was built for. opened: the student has started on it. */
type Saved = { day: string; set: ClassSet & { classId: string }; topics: DayPlan["topics"]; exam: string; opened?: true };
const examOf = (classId: string): string => {
  const m = loadMap(classId);
  return m?.exam ? JSON.stringify([m.exam.name, ...m.topics.map((t) => t.key).sort()]) : "";
};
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
onFilesOff((classId) => (forget(fileName(classId)), openSets.delete(classId)));
/** Only these classes are left. (Told whenever the class list changes, also from another Mac.) */
function forgetTodayBut(classIds: string[]): void {
  const stay = new Set(classIds.map(fileName));
  try {
    for (const f of fs.readdirSync(folder())) if (!stay.has(f)) forget(f);
  } catch {
    /* nothing was ever built */
  }
  for (const id of openSets.keys()) if (!classIds.includes(id)) openSets.delete(id);
  forgetScoresBut(classIds);
}
onClassesSwept(forgetTodayBut);

// ---------- the questions ----------
/** Every checked question this class has: its sets in the library, and the set built ahead. Each with how it went last time. */
function bankOf(classId: string): BankItem[] {
  const last = lastAnswers(classId);
  const lib = listItems({ classId, app: "study" }).flatMap((x) => {
    const d = x.data as { set?: { items?: unknown }; items?: unknown } | null;
    const items = d?.set?.items ?? d?.items;
    return Array.isArray(items) ? (items as Partial<ClassItem>[]) : [];
  });
  const saved = loadSaved(classId);
  const all = [...(saved?.exam === examOf(classId) ? saved.set.items : []), ...lib].filter(goodItem);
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
  return e?.sure ? dayPlan({ now, exams: [e], free: null, size }) : null;
};
/** The plan's own name for what the writer says a question is about, so that its answer moves that topic's bar. */
function topicOf(said: string, plan: DayPlan): string {
  const key = topicKey(said);
  const same = plan.topics.find((t) => t.key === key);
  // a name that drifted: only when it can mean just one of them
  const near = same ? [same] : plan.topics.filter((t) => key && (` ${key} `.includes(` ${t.key} `) || ` ${t.key} `.includes(` ${key} `)));
  return near.length === 1 ? near[0].name : said;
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
/** What the day file says. Anything odd in it counts as a day that had its try: a broken file must never cost money. */
function dayState(now: number): Day {
  const none: Day = { day: localDay(now), done: false, tries: 0, at: 0 };
  let text: string;
  try {
    text = fs.readFileSync(dayFile(), "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? none : { ...none, done: true };
  }
  try {
    const d = JSON.parse(text) as Day;
    if (typeof d.day === "string" && /^\d{4}-\d\d-\d\d$/.test(d.day) && d.day !== none.day) return none;
    if (d.day === none.day && typeof d.done === "boolean" && Number.isFinite(d.tries) && d.tries >= 0 && Number.isFinite(d.at)) return { day: d.day, done: d.done, tries: d.tries, at: d.at };
  } catch {
    /* not JSON */
  }
  write(dayFile(), { ...none, done: true }); // (so that tomorrow is a new day)
  return { ...none, done: true };
}
/** Classes whose set is being built ahead right now. */
const building = new Map<string, Promise<void>>();
let turn: Promise<void> | null = null;
/** Today's 12 minutes, built before they are asked for: for one exam, once a day, only with budget left, online and not
 *  paused. What stops it for now doesn't use up the day. A set nobody opened yet is kept, not built again. Never throws. */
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
  if (day.done || day.tries > 1 || (day.tries && Math.abs(now - day.at) < HOUR) || !mayBuild()) return;
  const today = (await lookToday()).plan;
  const k = classById(today?.classId ?? null);
  if (!today || today.full || !k || !classFilesOn(k.id)) return;
  const file = path.join(folder(), fileName(k.id));
  const had = loadSaved(k.id);
  const exam = examOf(k.id);
  if (had && had.exam === exam && !had.opened && had.set.items.length) {
    // it waits for the student still, whole: only its day is new
    if (write(file, { ...had, day: day.day } satisfies Saved)) write(dayFile(), { ...day, done: true });
    return;
  }
  if (had && had.exam !== exam) forget(fileName(k.id));
  const plan = planOf(k, 12);
  if (!plan || !mayBuild()) return;
  const saved = pickBank(bankOf(k.id), plan, now).map(bare);
  const count = plan.count - saved.length;
  const tried: Day = { ...day, tries: day.tries + 1, at: now };
  // before the call, and only if it can be kept: else every look would build again
  if (!write(dayFile(), tried)) return;
  const run = (async () => {
    const r = await make(k, plan, count, saved).catch((): ApiErr => ({ ok: false, text: "" }));
    bb("study_today", "built", { class: k.id, ok: r.ok, saved: saved.length, made: r.ok ? r.data.length : 0, asked: count });
    if (!r.ok || !classFilesOn(k.id) || !classById(k.id)) return;
    if (write(file, { day: day.day, set: setOf(k, plan, mixed([...saved, ...r.data])), topics: plan.topics, exam } satisfies Saved)) write(dayFile(), { ...tried, done: true });
  })().finally(() => building.delete(k.id));
  building.set(k.id, run);
  await run;
}

// ---------- the start ----------
/** A set the student has open. items: as the window has them. all: every question it ever had, also those left out when
 *  it was started again shorter. */
type Open = { id: string; k: Klass; exam: string; plan: DayPlan; items: ClassItem[]; all: ClassItem[]; more: (m: More) => void; made: boolean; /** questions on their way */ making: Promise<void> | null; /** the plan that got no more */ ended?: DayPlan };
/** The newest one of each class. */
const openSets = new Map<string, Open>();
/** The questions answered lately. (A set never starts with one of them, so in an open set: answered in it.) */
function answeredNow(classId: string): Set<string> {
  const now = Date.now();
  return new Set([...lastAnswers(classId)].filter(([, a]) => tooSoon({ answeredAt: a.at }, now)).map(([id]) => id));
}
/** The next questions are made when this many are left after the one the student is on. */
const LEFT = 4;
let sets = 0;
const newId = () => `today-${Date.now().toString(36)}-${++sets}`;

/** What is on this Mac for a plan: `left` over from the set that was open, the set built for it, then other questions of
 *  the class. */
function stock(k: Klass, plan: DayPlan, left: ClassItem[] = []): ClassItem[] {
  if (left.length === plan.count) return [...left]; // (the very same set, in its order)
  if (left.length > plan.count) return cut(left, plan);
  const now = Date.now();
  const bank = bankOf(k.id);
  const s = loadSaved(k.id);
  const own = new Set(s && s.exam === examOf(k.id) && (s.day === localDay(now) || !s.opened) ? s.set.items.map((i) => i.id) : []);
  const mine: BankItem[] = [...left];
  for (const i of bank) if (own.has(i.id) && !tooSoon(i, now) && !mine.some((x) => x.id === i.id)) mine.push(i);
  if (own.size && !s!.opened) write(path.join(folder(), fileName(k.id)), { ...s!, opened: true } satisfies Saved);
  if (mine.length >= plan.count) return cut(mine.map(bare), plan);
  const asked = new Set(mine.map((i) => tidy(i.prompt)));
  return cut([...mine, ...pickBank(bank.filter((i) => !asked.has(tidy(i.prompt))), plan, now)].map(bare), plan);
}
const growing = (o: Open) => o.items.length < o.plan.count && o.ended !== o.plan && openSets.get(o.k.id) === o;
/** What a set that got no more is called, and says. */
const cutShort = (o: Open) => ({ note: `That's ${o.items.length} for now.`, title: `${examCalled(o.plan.className, o.plan.exam)}, ${o.items.length} ${o.items.length === 1 ? "question" : "questions"}` });
const given = (o: Open): ApiOk<TodaySet> => ({ ok: true, data: { ...setOf(o.k, o.plan, [...o.items]), ...(o.ended === o.plan ? cutShort(o) : {}), id: o.id, ...(growing(o) ? { growing: true as const } : {}) } });

/** Starts that are still waiting for their first questions. */
const starting = new Map<string, Promise<ApiOk<TodaySet> | ApiErr>>();
/** Today's questions for one class, the first ones at once when there are any. `more`: gets the rest as it is made. Asked
 *  again it is the same set, less what was answered: nothing is made twice. */
export async function startToday(classId: string, size: number | undefined, more: (m: More) => void): Promise<ApiOk<TodaySet> | ApiErr> {
  const k = classById(classId);
  if (!k) return { ok: false, text: "I don't know that class." };
  const plan = planOf(k, size);
  if (!plan) return { ok: false, text: ahead(k, Date.now()) ? "Check what's on that exam first, then I'll plan it." : "I don't see an exam coming up for that class." };
  const first = starting.get(k.id);
  if (first) {
    const r = await first;
    if (!r.ok) return r;
  }
  const was = openSets.get(k.id);
  const again = was && was.exam === examOf(k.id) ? startAgain(was, plan, more) : null;
  if (again) return again;
  const run = begin(k, plan, more).finally(() => starting.delete(k.id));
  starting.set(k.id, run);
  return run;
}
/** The set that is open, for this plan. Under a new name: what was still on its way to the old one is in it already.
 *  Null: every question in it is answered. */
function startAgain(o: Open, plan: DayPlan, more: Open["more"]): ApiOk<TodaySet> | null {
  const done = answeredNow(o.k.id);
  const left = o.all.filter((i) => !done.has(i.id));
  if (!left.length && !o.making) return null;
  // cut short before, and not one answered since: still that set
  if (o.ended && o.ended.minutes === plan.minutes && left.length === o.all.length) o.ended = plan;
  Object.assign(o, { id: newId(), plan, more, items: left.length ? stock(o.k, plan, left) : [...o.items] });
  for (const i of o.items) if (!o.all.some((x) => x.id === i.id)) o.all.push(i);
  if (growing(o) && o.items.length < AT_ONCE) grow(o, AT_ONCE);
  return given(o);
}
async function begin(k: Klass, plan: DayPlan, more: Open["more"]): Promise<ApiOk<TodaySet> | ApiErr> {
  const exam = examOf(k.id);
  let items = stock(k, plan);
  const had = items.length;
  if (!had) {
    const r = await make(k, plan, Math.min(FIRST, plan.count), []);
    if (!r.ok) return r;
    items = r.data.slice(0, plan.count);
  }
  const o: Open = { id: newId(), k, exam, plan, items, all: [...items], more, made: !had, making: null };
  bb("study_today", "start", { class: k.id, minutes: plan.minutes, asked: plan.count, saved: had, first: items.length });
  openSets.set(k.id, o);
  if (items.length < Math.min(AT_ONCE, plan.count)) grow(o, AT_ONCE);
  return given(o);
}
/** The student is on question `at` (from 0) of the set `id`: near the end the next ten are made. */
export function goOn(id: string, at: number): void {
  const o = [...openSets.values()].find((x) => x.id === id);
  if (o && growing(o) && at >= o.items.length - 1 - LEFT) grow(o, o.items.length + AT_ONCE);
}
// (an answer says where the student is, too)
onStudyChange(() => {
  for (const o of openSets.values()) {
    if (!growing(o) || o.making) continue;
    const done = answeredNow(o.k.id);
    goOn(o.id, o.items.reduce((at, i, n) => (done.has(i.id) ? n : at), -1));
  }
});

/** Questions added to an open set until it has `upTo`. It only ever grows. Outside the budget, or when none come, it stays
 *  as long as it is, and says so. */
function grow(o: Open, upTo: number): void {
  o.making ??= fill(o, upTo).finally(() => {
    o.making = null;
    // (started again for longer while the last ones came in)
    if (o.ended !== o.plan && growing(o) && o.items.length < Math.min(AT_ONCE, o.plan.count)) grow(o, AT_ONCE);
  });
}
async function fill(o: Open, upTo: number): Promise<void> {
  const target = () => Math.min(upTo, o.plan.count);
  const add = (xs: ClassItem[]) => {
    const news = xs.filter((x) => !o.items.some((h) => h.id === x.id || tidy(h.prompt) === tidy(x.prompt)));
    const fresh = news.slice(0, Math.max(0, o.plan.count - o.items.length));
    o.items.push(...fresh);
    o.all.push(...news.filter((x) => !o.all.some((h) => h.id === x.id))); // (one there is no room for now is kept for the next start)
    if (fresh.length) o.more({ id: o.id, items: fresh, done: o.items.length >= o.plan.count, say: "" });
    return fresh.length;
  };
  let short = false;
  try {
    // the set that is being built for today is on its way already: nothing is made twice
    const ahead = building.get(o.k.id);
    if (ahead) {
      await ahead;
      add(stock(o.k, o.plan));
    }
    while (o.items.length < target() && !short && openSets.get(o.k.id) === o) {
      if (!mayBuild()) short = true;
      else {
        const r = await make(o.k, o.plan, Math.min(AT_ONCE, target() - o.items.length), o.items);
        if (r.ok && add(r.data)) o.made = true;
        else short = true;
      }
    }
    if (o.made) write(dayFile(), { ...dayState(Date.now()), done: true }); // today's questions are made: none are built ahead now
  } catch (e) {
    short = true;
    bb("study_today", "fill_failed", { error: String((e as Error)?.message ?? e).slice(0, 80) });
  }
  if (o.items.length >= o.plan.count) return;
  if (short || openSets.get(o.k.id) !== o) {
    o.ended = o.plan;
    o.more({ id: o.id, items: [], done: true, say: "", ...cutShort(o) });
  }
}
