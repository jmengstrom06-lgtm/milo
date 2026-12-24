// The Exam Map: a class's next exam, what is on it, and which of the student's files hold each topic. Pure: what D2L said
// and the index of the files are handed in (examMapStore.ts gets them). No AI. Every topic is made of words that stand in
// a source and keeps that quote; what no source says is asked, never guessed.
import { findNextExam, isExam } from "./classGuide";
import { best, CAUTION, OTHER, speaksOf, statementsOf, unitName, unitsIn, type Part, type Statement, type Topic, type Units } from "./examCovers";
import { changed, guess, readWords } from "./examGuess";
import { filesOf, type Chosen, type MapFile } from "./examFiles";
import { examDays, examKey, examTitle, linesOf, mentions, saysNoExams, sentencesOf } from "./examText";
import type { ClassIndex } from "./materialIndex";
import { topicKey } from "./topicKey";
export { examWeight, splitTopics } from "./examText";
import { examWeight } from "./examText";

export type Said = { from: "syllabus" | "quiz" | "calendar" | "announcement" | "file" | "student"; quote: string };
export type { MapFile } from "./examFiles";
export type MapTopic = { key: string; name: string; detail: string; units: number[]; said: Said; files: MapFile[]; covered: boolean; /** files that only name it: not something to study it from */ mentioned?: { key: string; title: string; url: string }[]; /** keys of files the student took off */ not?: string[] };
export type ExamMap = {
  v: 1;
  classId: string;
  at: number;
  exam: { name: string; date: string | null; dateFrom: Said["from"] | null; weight: number | null; units: number[]; unitWord: string; cumulative: boolean; /** "Sections 3.1 to 3.5, 4.1 to 4.4": finer than the units */ label?: string; /** the student gave the day: the one D2L has beside it, if any */ d2l?: string | null } | null;
  topics: MapTopic[];
  /** Something is said about what is on it, but not so plainly that Milo reads it by himself: the line, and what it may
   *  mean ("" when there is no good guess). Never a fact until the student says so. */
  hint: { quote: string; from: Said["from"]; guess: string } | null;
  /** The words that say what is on it (null: nothing was read). */
  source?: Said | null;
  /** The student said that what Milo read is right (or said it himself). Until then it is shown with a question. */
  confirmed: boolean;
  /** The day needs no question: it is D2L's own or the student's, or the student said yes to it. */
  dayOk: boolean;
  /** The words a day outside D2L's calendar was read from, or that say something of it but no single day. */
  day?: Said | null;
  /** What a yes to this map is a yes to. */
  stands?: Stands;
  ask: "" | "exam" | "date" | "chapters";
  /** Keys of every d2l file and note seen, to tell what is new next time. */
  files: string[];
  news: string[];
  newsAt: number;
  /** The files were not looked at: "off" (the student's switch), "unread" (not read yet). So nothing is a gap. */
  blind?: "off" | "unread";
};
/** What was read: its content, the line it came from, every line about the exam that was there, the day. (No name that the
 *  files gave a chapter.) */
export type Stands = { read: string; line: string; heard: string[]; day: string };
/** skip: topic keys. ok, dayOk: "Yes, that is right" about what Milo read, and which reading that was (since, day). uses, not: the files he
 *  chose for a topic, and those he took off. All of it is about one exam and ends with it. */
export type StudentSaid = { exam?: string; date?: string; covers?: string; skip?: string[]; ok?: true; dayOk?: true; since?: Stands; day?: string; uses?: Chosen; not?: Chosen };
export type MapInput = {
  classId: string;
  now: number;
  index: ClassIndex | null;
  filesOn: boolean;
  calendar: { title: string; end: string; kind?: string }[];
  quizzes: { name: string; due: string | null; about?: string }[];
  announcements: { title: string; text: string }[];
  /** whole text, "" when none */
  syllabus: string;
  /** names of exams that already have a score */
  graded: string[];
  /** names of exams whose day Milo knew and that is over: one the syllabus names without a day is not "next" again */
  been?: string[];
  said: StudentSaid;
  prev: ExamMap | null;
};

const DAY = 86400e3;
const flat = (s: string) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** "Exam Prep", "Makeup Exam", "Exam 2 Formula Sheet": about an exam, never the exam. */
const ABOUT = /\b(?:prep\w*|practice|review|make-?up|re-?take|wrapper|formula|cheat|note ?card|sheet|sign|reflections?|corrections?|checklist|agreement|pledge|survey|extra credit|bonus|topics|guide|outline|key|solutions?|answers?|polic\w+|re-?grade|conflict|accommodation\w*|demo|sample|mock|availab\w+|opens?|starts?)\b/i;
const examItem = (title: string, typed: boolean) => !ABOUT.test(title) && isExam(title, false, typed);
/** "Exam 2 (Respondus LockDown Browser)" is Exam 2; "Venture Math Test" is itself. */
const nameOf = (title: string) => mentions(title)[0]?.name ?? examTitle(title.replace(/\s*[([].*$/, "").replace(/\s+[-–—|]\s.*$/, "") || title);
/** YYYY-MM-DD at noon on this computer's clock; null when it is no day. */
export function dayAt(date: string | undefined): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date ?? "");
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d.getTime() : null;
}
const dayStart = (t: number) => new Date(t).setHours(0, 0, 0, 0);

// ---------- which exam ----------
type Next = { name: string; key: string; at: number | null; from: Said["from"] | null; d2l?: number | null; /** the day an announcement moved it to, when D2L's calendar still has another */ moved?: number; day?: Said };
/** The next exam: the student's word, else what D2L has with a day, else one the syllabus names without one. */
function nextExam(i: MapInput, said: StudentSaid): Next | null {
  const done = new Set(i.graded.filter((g) => examItem(g, true)).flatMap((g) => [flat(g), flat(examKey(nameOf(g)))]));
  const graded = (name: string, key = examKey(name)) => done.has(flat(name)) || done.has(flat(key));
  const calendar = i.calendar.filter((e) => examItem(e.title, e.kind === "exam" || e.kind === "quiz") && !graded(nameOf(e.title)) && !graded(e.title));
  const quizzes = i.quizzes.filter((q) => examItem(q.name, true) && !graded(nameOf(q.name)) && !graded(q.name));
  // D2L's own day beats one a professor wrote down in August, and an announcement beats the syllabus
  const has = new Set([...calendar.map((e) => e.title), ...quizzes.filter((q) => q.due).map((q) => q.name)].map((t) => examKey(nameOf(t))));
  const told = i.announcements.flatMap((a) => examDays(`${a.title}\n\n${a.text}`, i.now));
  const written = examDays(i.syllabus, i.now);
  const open = (from: "announcement" | "syllabus", days: typeof told) => {
    const now = days.filter((d) => d.at !== null && d.at >= i.now - DAY / 2 && !has.has(d.key) && !graded(d.name, d.key)).map((d) => ({ ...d, at: d.at!, from }));
    days.forEach((d) => d.at !== null && has.add(d.key));
    return now;
  };
  const days = [...open("announcement", told), ...open("syllabus", written)];
  const line = (d: { name: string; at: number }) => `${d.name}: ${new Date(d.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  // (a test known only by its proper name is an exam because the syllabus gives it a day: D2L's rule for names is enough)
  const own = days.filter((d) => d.own && !isExam(d.name));
  const found = findNextExam({
    now: i.now,
    calendar,
    quizzes: [...quizzes, ...own.map((d) => ({ name: d.name, due: new Date(d.at).toISOString() }))],
    syllabus: days.filter((d) => d.from === "syllabus" && !own.includes(d)).map(line).join("\n"),
    announcements: days.filter((d) => d.from === "announcement" && !own.includes(d)).map((d) => ({ title: "", text: line(d) })),
  });
  // named with no day: a midterm or a numbered exam before a final. Never one that has been: its day is over, or it or a
  // later one of its kind has a score.
  const over = [...written.filter((d) => d.past).map((d) => d.key), ...(i.been ?? []).map(examKey), ...i.graded.filter((g) => examItem(g, true)).map((g) => examKey(nameOf(g))), ...i.calendar.filter((e) => examItem(e.title, true) && Date.parse(e.end) < i.now).map((e) => examKey(nameOf(e.title)))];
  const order = (key: string) => key.match(/^([a-z]+?)(\d+)$/);
  const been = (key: string) => over.some((o) => o === key || (order(o) && order(key) && order(o)![1] === order(key)![1] && Number(order(o)![2]) > Number(order(key)![2])));
  const undated = written.filter((d) => !been(d.key) && !has.has(d.key) && !graded(d.name, d.key) && !/^(?:exam|test|practical)$/.test(d.key) && (!d.own || statementsOf(i.syllabus, d.key).length > 0 || examWeight(i.syllabus, d.name) !== null));
  const early = undated.find((d) => d.key !== "final");
  let next: Next | null = null;
  if (found?.date) {
    const at = Date.parse(found.date);
    const hit =
      calendar.filter((e) => Date.parse(e.end) === at).map((e) => ({ name: nameOf(e.title), from: "calendar" as const }))[0] ??
      quizzes.filter((q) => q.due && Date.parse(q.due) === at).map((q) => ({ name: nameOf(q.name), from: "quiz" as const }))[0] ??
      days.filter((d) => d.at === at).map((d) => ({ name: d.name, from: d.from }))[0];
    next = { name: hit?.name ?? found.name, key: examKey(hit?.name ?? found.name), at, from: hit?.from ?? found.from };
  }
  // (a final that is weeks away, and an exam before it with no score where the others have one: he asks for its day)
  const scored = i.graded.some((g) => examItem(g, true));
  const first = next ? (next.key === "final" && scored && next.at! - i.now > 21 * DAY ? early : undefined) : early ?? undated[0];
  if (first) next = { name: first.name, key: first.key, at: null, from: null };
  if (next && (next.from === "calendar" || next.from === "quiz")) {
    const moved = told.find((d) => d.key === next!.key && d.at !== null && d.at >= i.now - DAY / 2 && dayStart(d.at) !== dayStart(next!.at!) && /\b(?:moved?|moving|reschedul\w+|postponed?|pushed|shifted|changed?|now|new date|instead)\b/i.test(d.quote));
    if (moved) next.moved = moved.at!;
  }
  const name = said.exam?.trim();
  const day = dayAt(said.date);
  if (name) {
    const key = examKey(mentions(name)[0]?.name ?? name);
    const same = next?.key === key ? next : null;
    next = { name: examTitle(name).replace(/^./, (c) => c.toUpperCase()), key, at: same?.at ?? days.find((d) => d.key === key)?.at ?? null, from: same?.from ?? days.find((d) => d.key === key)?.from ?? null };
  }
  if (day !== null) {
    // typed while D2L had no day, and now it has one: D2L's. Typed over D2L's: it stays the student's.
    const p = i.prev?.exam;
    const late = !!next && next.at !== null && p?.dateFrom === "student" && p.d2l === null && examKey(p.name) === next.key && !!p.date && dayStart(Date.parse(p.date)) === dayStart(day);
    if (!late) next = { ...(next ?? { name: "Exam", key: "exam", at: null }), d2l: next?.at ?? null, at: day, from: "student", moved: undefined };
  }
  if (next && (next.from === "syllabus" || next.from === "announcement" || next.at === null)) {
    const all = [...told.map((d) => ({ ...d, from: "announcement" as const })), ...written.map((d) => ({ ...d, from: "syllabus" as const }))].filter((d) => d.key === next!.key);
    const d = all.find((x) => (next!.at === null ? x.vague : x.at === next!.at));
    if (d) next.day = { from: d.from, quote: d.quote.slice(0, 600) };
  }
  return next;
}

// ---------- what is on it ----------
type Found = Topic & { said: Said };
/** One topic for each unit, named by the class itself, else "Chapter 8". */
function unitTopics(u: Units, said: Said, i: MapInput, lines: string[]): Found[] {
  const files = i.filesOn ? i.index?.files.filter((f) => f.source === "d2l") ?? [] : [];
  const folders = [...new Set(files.flatMap((f) => f.path.split(" > ")))];
  return u.units.map((n) => {
    const look = (texts: string[], from: Said["from"], whole: boolean): Found | null => {
      for (const t of texts) {
        const name = unitName(t, n, u.word, whole);
        if (name) return { ...name, units: [n], said: { from, quote: t } };
      }
      return null;
    };
    return look(folders, "file", true) ?? look(lines, "syllabus", false) ?? look(files.map((f) => f.title), "file", true) ?? { name: `${u.word[0].toUpperCase()}${u.word.slice(1)} ${n}`, detail: "", units: [n], said };
  });
}
/** What was said, with every unit that has no name in it named by the class. */
const resolved = (topics: Topic[], u: Units | null, said: Said, i: MapInput, lines: string[]): Found[] =>
  topics.flatMap((t) => (t.name || !u ? [{ ...t, said }] : unitTopics({ word: u.word, units: t.units }, said, i, lines))).filter((t) => t.name);

type OnIt = { /** every line about it */ heard: From[]; said: Said | null; topics: Found[]; units: Units | null; label: string; cumulative: boolean; hint: ExamMap["hint"] };
const GONE = /\b(?:dropp?ed|removed|omitt?ed|skipp?ed|skip|omit|cut|no|not|no longer|\w+n['’]t)\b/i;
const AWAY = /\b(?:postponed|moved?|moves|pushed|shifted)\s+(?:to|until|back)\b/i;
type From = Statement & { from: Said["from"] };
/** What is on an exam: the student's word, else what is said so plainly that every word is understood. Something else said
 *  about it, or two places that disagree: nothing, and the line to ask about. */
function whatIsOn(e: { name: string; key: string }, i: MapInput, said: StudentSaid, lines: string[]): OnIt {
  let typed: OnIt | null = null;
  const none: OnIt = { heard: [], said: null, topics: [], units: null, label: "", cumulative: false, hint: null };
  if (said.covers && !/^\W*(?:(?:i )?(?:don['’]?t|do not) know|not sure|idk|no idea|none|nothing|n\/?a)\b|^\W*$/i.test(said.covers)) {
    const o = readWords(said.covers);
    const own: Said = { from: "student", quote: said.covers };
    const topics = resolved(o.topics, o.units, own, i, lines);
    if (topics.length) typed = { ...none, said: own, topics, units: o.units, label: o.label };
  }
  const isIt = (title: string) => examKey(nameOf(title)) === e.key;
  const mine = (from: Said["from"], xs: Statement[]): From[] => xs.map((s) => ({ ...s, from }));
  // the newest word first: it is the one to ask about
  const each: From[] = [
    ...i.announcements.flatMap((a) => {
      const about = mentions(a.title).some((m) => m.key === e.key) || (examItem(a.title, true) && isIt(a.title));
      return [...mine("announcement", statementsOf(a.text, e.key, about, !mentions(a.title).length || about)), ...mine("announcement", statementsOf(a.title, e.key))];
    }),
    ...i.quizzes.filter((q) => isIt(q.name) && !ABOUT.test(q.name)).flatMap((q) => [...mine("quiz", statementsOf(q.about ?? "", e.key, true)), ...mine("quiz", statementsOf(q.name, e.key))]),
    ...i.calendar.filter((c) => isIt(c.title) && !ABOUT.test(c.title)).flatMap((c) => mine("calendar", statementsOf(c.title, e.key))),
    ...mine("syllabus", statementsOf(i.syllabus, e.key)),
  ];
  const all = [...new Map(each.map((s) => [`${s.from} ${s.quote}`, s])).values()];
  const read = all.filter((s) => s.read);
  const known: Part[] = [...new Map(read.map((s) => [JSON.stringify([s.read!.topics, s.read!.units]), s.read!])).values(), ...(typed ? [{ topics: typed.topics, units: typed.units ? [typed.units] : [], label: "", cumulative: false, open: false }] : [])];
  // "Note: geometry is dropped this year", wherever the syllabus says it
  const late = known.length ? lines.find((x) => x.length < 300 && ((GONE.test(x) && mentions(x).every((m) => m.key === e.key)) || (AWAY.test(x) && !/\bcover/i.test(x))) && !OTHER.test(x) && !all.some((y) => y.quote.includes(x)) && known.some((y) => speaksOf(x, y))) : undefined;
  if (late) all.push({ quote: late, read: null, weak: false, from: "syllabus" });
  // an announcement about this exam that says something of what is on it: "Chaucer is off the table"
  for (const a of i.announcements) {
    const about = mentions(a.title).some((m) => m.key === e.key);
    const said = (x: string) => about || ((/\b(?:exam|test|midterm|final)\b/i.test(x) || CAUTION.test(x)) && !OTHER.test(x));
    const more = (x: string) => about && /\b(?:also|too|as well|add(?:ed|ing)?|fair game)\b/i.test(x) && /\b(?:on|in) (?:it|there|the (?:exam|test))\b/i.test(x);
    const s = linesOf(a.text).flatMap((l) => sentencesOf(l.text)).find((x) => said(x) && !all.some((y) => y.quote.includes(x)) && (more(x) || known.some((y) => speaksOf(x, y))));
    if (s) all.unshift({ quote: s, read: null, weak: false, from: "announcement" });
  }
  none.heard = all.filter((s) => s.read || !s.weak);
  if (typed) return { ...typed, heard: none.heard };
  const cumulative = read.some((s) => s.read!.cumulative);
  const unclear = all.find((s) => !s.read && (!s.weak || !read.length));
  const words = (s: From) => s.read!.topics.filter((t) => t.name).map((t) => topicKey(t.name)).sort().join("|");
  const numbers = (s: From) => s.read!.units.map((u) => `${u.word} ${u.units.join()}`).join();
  const differ = (f: (s: From) => string) => new Set(read.map(f).filter(Boolean)).size > 1;
  const clash = differ(words) || differ(numbers) ? read[0] : undefined;
  const first = read[0]?.read;
  const ask = (s: From, no = false): OnIt => {
    // the sentence itself, when it is shown together with the one before it
    const line = s.read ? "" : read.reduce((t, r) => t.replace(r.quote, " "), s.quote);
    const g = no ? "" : first && !cumulative ? changed({ topics: first.topics, units: first.units[0] ?? null, label: first.label }, line) : guess(s.quote, e.key);
    return { ...none, cumulative: cumulative && !unclear, hint: { quote: s.quote.slice(0, 600), from: s.from, guess: g } };
  };
  if (unclear || clash) return ask(unclear ?? clash!);
  const named = read.find((s) => s.read!.topics.some((t) => t.name)) ?? read.find((s) => s.read!.topics.length);
  const counted = read.find((s) => s.read!.units.length);
  const from = (s: From): Said => ({ from: s.from, quote: s.quote });
  const units = counted?.read!.units[0] ?? best(unitsIn(e.name));
  const own = cumulative ? read.find((s) => s.read!.cumulative)! : named;
  let topics = named ? resolved(named.read!.topics, named.read!.units[0] ?? null, from(named), i, lines) : units ? unitTopics(units, sourceOfName(e.name, i), i, lines) : [];
  if (cumulative) {
    // all that the exams before it cover, when every one of them says so plainly
    const others = [...new Map(lines.flatMap((l) => mentions(l)).filter((m) => m.key !== e.key && /^(?:exam|test|midterm|prelim)\d*$/.test(m.key)).map((m) => [m.key, m.name]))];
    const parts = others.map(([key, name]) => whatIsOn({ key, name }, { ...i, quizzes: [], announcements: [], calendar: [] }, {}, lines));
    // (one that only the grades know was on something too)
    const graded = i.graded.filter((g) => examItem(g, true)).map((g) => examKey(nameOf(g)));
    if (!parts.length || graded.some((k) => k !== e.key && !others.some(([key]) => key === k)) || parts.some((p) => !p.topics.length)) return ask(read.find((s) => s.read!.cumulative)!, true);
    topics = [...parts.flatMap((p) => p.topics), ...topics];
  }
  return { ...none, said: own ? from(own) : topics.length ? sourceOfName(e.name, i) : null, topics, units, label: counted?.read!.label ?? "", cumulative, hint: null };
}
/** Where an exam's own name stands ("Unit 3 Test"), in the source's words. */
function sourceOfName(name: string, i: MapInput): Said {
  const at = (s: string) => mentions(s).some((m) => m.name === name) || s.includes(name);
  const c = i.calendar.find((e) => at(e.title));
  const q = i.quizzes.find((x) => at(x.name));
  const l = c || q ? undefined : linesOf(i.syllabus).find((x) => at(x.text));
  return c ? { from: "calendar", quote: c.title } : q ? { from: "quiz", quote: q.name } : l ? { from: "syllabus", quote: l.text } : { from: "student", quote: name };
}

// ---------- what is new ----------
const monthDay = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
function newsOf(m: ExamMap, i: MapInput, moved?: number): Pick<ExamMap, "news" | "newsAt"> {
  // (this one is true for as long as the two disagree, so it stays, also on the first map)
  const check = moved === undefined ? [] : [`An announcement says it moved to ${monthDay(moved)}. Check the date.`];
  const rest = changes(m, i);
  const kept = rest.news.filter((n) => !n.startsWith("An announcement says it moved"));
  return check.length ? { news: [...check, ...kept].slice(0, 3), newsAt: rest.newsAt || i.now } : { news: kept, newsAt: kept.length ? rest.newsAt : 0 };
}
function changes(m: ExamMap, i: MapInput): Pick<ExamMap, "news" | "newsAt"> {
  const p = i.prev;
  if (!p?.exam || !m.exam || examKey(p.exam.name) !== examKey(m.exam.name)) return { news: [], newsAt: 0 };
  const lines: string[] = [];
  // (what the student told Milo is no news to the student)
  const { date, dateFrom } = m.exam;
  if (date && p.exam.date && dateFrom !== "student" && p.exam.dateFrom !== "student" && dayStart(Date.parse(date)) !== dayStart(Date.parse(p.exam.date))) lines.push(`The exam moved to ${monthDay(Date.parse(date))}.`);
  const says = (iso: string) => `D2L now says ${monthDay(Date.parse(iso))}.`;
  const other = (a: string, b: string) => dayStart(Date.parse(a)) !== dayStart(Date.parse(b));
  if (p.exam.dateFrom === "student" && date && p.exam.date) {
    if (dateFrom !== "student" && other(date, p.exam.date)) lines.push(says(date));
    else if (dateFrom === "student" && m.exam.d2l && p.exam.d2l && other(m.exam.d2l, p.exam.d2l)) lines.push(`${says(m.exam.d2l)} You said ${monthDay(Date.parse(date))}.`);
  }
  const were = new Set(p.files);
  const fresh = p.blind || m.blind ? [] : (i.index?.files ?? []).filter((f) => m.files.includes(f.key) && !were.has(f.key));
  if (fresh.length) {
    const days = Math.round((dayStart(i.now) - dayStart(p.at)) / DAY);
    const since = days <= 0 ? "earlier today" : days < 7 ? new Date(p.at).toLocaleDateString("en-US", { weekday: "long" }) : monthDay(p.at);
    const now = m.topics.filter((t) => t.covered && p.topics.some((o) => o.key === t.key && !o.covered) && t.files.some((f) => f.pieces.length && fresh.some((x) => x.key === f.key))).map((t) => t.name);
    const more = fresh.length > 3 ? ` and ${fresh.length - 3} more` : "";
    lines.push(`New since ${since}: ${fresh.slice(0, 3).map((f) => f.title).join(", ")}${more}.${now.length ? ` It covers ${now.length > 1 ? `${now.slice(0, -1).join(", ")} and ${now[now.length - 1]}` : now[0]}.`.replace(/^ It covers/, fresh.length > 1 ? " They cover" : " It covers") : ""}`);
  }
  const same = p.blind === m.blind; // files read now and not then: a chapter may only have got its name
  const added = p.topics.length && same ? m.topics.filter((t) => t.said.from !== "student" && !p.topics.some((o) => o.key === t.key) && !p.topics.some((o) => o.said.from === "student")) : [];
  if (added.length && !i.said.skip?.some((k) => added.some((t) => t.key === k))) lines.push(`Now on it: ${added.slice(0, 3).map((t) => t.name).join(", ")}.`);
  if (!p.blind && !m.blind && !i.index?.more) {
    const gone = new Map(p.topics.flatMap((t) => t.files).filter((f) => f.key.startsWith("/") && !m.files.includes(f.key)).map((f) => [f.key, f.title]));
    if (gone.size) lines.push(gone.size === 1 ? `${[...gone.values()][0]} is gone from D2L.` : `${[...gone.values()].slice(0, 3).join(", ")} are gone from D2L.`);
  }
  if (lines.length) return { news: lines.slice(0, 3), newsAt: i.now };
  return p.news.length && i.now - p.newsAt < 3 * DAY ? { news: p.news, newsAt: p.newsAt } : { news: [], newsAt: 0 };
}

/** The most of one announcement or quiz text that is read. */
const TEXT = 20000;
/** The map of a class's next exam. (pure) */
export function examMap(all: MapInput): ExamMap {
  const i: MapInput = { ...all, announcements: all.announcements.map((a) => ({ ...a, text: a.text.slice(0, TEXT) })), quizzes: all.quizzes.map((q) => ({ ...q, ...(q.about ? { about: q.about.slice(0, TEXT) } : {}) })) };
  // the student's word about an exam that has been, or has its score, is over
  const day = dayAt(i.said.date);
  const over = (day !== null && day < dayStart(i.now)) || (!!i.said.exam && i.graded.some((g) => flat(examKey(nameOf(g))) === flat(examKey(i.said.exam!))));
  const said: StudentSaid = over ? {} : i.said;
  const ix = i.filesOn ? i.index : null;
  const m: ExamMap = {
    v: 1,
    classId: i.classId,
    at: i.now,
    exam: null,
    topics: [],
    hint: null,
    confirmed: false,
    dayOk: false,
    ask: "",
    files: (ix?.files ?? []).filter((f) => f.source === "d2l" || f.source === "note").map((f) => f.key),
    news: [],
    newsAt: 0,
    ...(!i.filesOn ? { blind: "off" as const } : !ix?.at ? { blind: "unread" as const } : {}),
  };
  const next = nextExam(i, said);
  if (!next) return { ...m, ask: saysNoExams(i.syllabus) ? "" : "exam" };
  const lines = linesOf(i.syllabus).flatMap((l) => sentencesOf(l.text));
  const on = whatIsOn(next, i, said, lines);
  m.exam = { name: next.name, date: next.at === null ? null : new Date(next.at).toISOString(), dateFrom: next.from, weight: examWeight(i.syllabus, next.name), units: on.units?.units ?? [], unitWord: on.units?.word ?? "", cumulative: on.cumulative, ...(on.label ? { label: on.label } : {}), ...(next.from === "student" ? { d2l: next.d2l ? new Date(next.d2l).toISOString() : null } : {}) };
  const seen = new Set<string>(said.skip ?? []);
  for (const t of on.topics) {
    const key = topicKey(t.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    m.topics.push({ key, name: t.name, detail: t.detail, units: t.units, said: t.said, files: [], covered: false });
  }
  if (ix) filesOf(m.topics, on.units?.word ?? "", ix, said.uses, said.not).forEach((f, k) => Object.assign(m.topics[k], f, said.not && Object.hasOwn(said.not, m.topics[k].key) ? { not: said.not[m.topics[k].key] } : {}));
  m.hint = on.hint;
  m.source = on.said;
  m.ask = next.at === null ? "date" : on.topics.length ? "" : "chapters";
  m.day = next.day ?? null;
  return settled(m, on, said, i, newsOf(m, i, next.moved));
}

const NEW_IN = { announcement: "your announcements", quiz: "the quiz in D2L", calendar: "your D2L calendar", syllabus: "your syllabus", file: "your class files", student: "your words" };
const ASKS = /(?:Look again|Still right\?)\.?$/;
/** Is what Milo shows a question or not? A yes is about one reading: its content, as long as its line is there and no new
 *  line says something else. What the student typed is the student's, but a new line is said there too. */
function settled(m: ExamMap, on: OnIt, said: StudentSaid, i: MapInput, old: Pick<ExamMap, "news" | "newsAt">): ExamMap {
  const units = (u: Units | null | undefined) => (u ? `${u.word} ${u.units.join()}` : "");
  const names = (ts: Topic[]) => ts.filter((t) => t.name && !t.units.length).map((t) => topicKey(t.name)).sort().join("|");
  const key = (q: string) => flat(q).slice(0, 200);
  const exam = m.exam!;
  const written = exam.date && (exam.dateFrom === "syllabus" || exam.dateFrom === "announcement") ? monthDay(Date.parse(exam.date)) : "";
  const now: Stands = { read: on.topics.length ? [units(on.units), on.label, on.cumulative, ...on.topics.map((t) => t.units.join() || topicKey(t.name))].join("|") : "", line: on.said ? key(on.said.quote) : "", heard: [...new Set(on.heard.map((s) => key(s.quote)))].slice(0, 60), day: written };
  const prev = i.prev?.exam && examKey(i.prev.exam.name) === examKey(exam.name) ? i.prev.stands : undefined;
  const typed = on.said?.from === "student";
  const base = said.since ?? prev ?? (typed ? now : undefined);
  /** A line that says the same as what is shown is no news. */
  const agrees = (p: Part) => (!p.units.length || units(p.units[0]) === units(on.units)) && (!names(p.topics) || names(p.topics) === names(on.topics)) && (!p.cumulative || on.cumulative);
  const fresh = base ? on.heard.find((s) => !base.heard.includes(key(s.quote)) && !(s.read && on.topics.length && agrees(s.read))) : undefined;
  m.confirmed = on.topics.length > 0 && !!base && !fresh && (typed || (!!said.ok && base.read === now.read && (base.line === now.line || now.heard.includes(base.line))));
  const day = said.day ?? prev?.day;
  m.dayOk = exam.date !== null && (!written || (!!said.dayOk && day === written));
  const lines: string[] = [];
  const say = (from: Said["from"] | undefined, quote: string | undefined) => {
    const line = !from || from === "syllabus" ? "Your syllabus changed. Look again." : quote ? `New in ${NEW_IN[from]}: "${quote.length > 140 ? `${quote.slice(0, 138).replace(/[\s,;:(]*\s\S*$/, "")}...` : quote}" Still right?` : "What's on it changed. Look again.";
    if (!lines.includes(line)) lines.push(line);
  };
  if ((typed || said.ok) && base?.read && !m.confirmed) say(fresh?.from ?? on.said?.from, fresh?.quote);
  if (said.dayOk && day && !m.dayOk) say(m.day?.from, m.day?.quote);
  const kept = lines.length || (m.confirmed && m.dayOk) ? old.news.filter((n) => !ASKS.test(n)) : old.news;
  return { ...m, stands: now, news: [...lines, ...kept].slice(0, 3), newsAt: lines.length ? i.now : kept.length ? old.newsAt : 0 };
}

/** "2 of 4 topics have material." (pure) */
export function mapLine(m: ExamMap): string {
  if (m.blind === "off") return "Class files are off.";
  const n = m.topics.length;
  return n ? `${m.topics.filter((t) => t.covered).length} of ${n} topic${n === 1 ? " has" : "s have"} material.` : "";
}
