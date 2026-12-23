// The Exam Map: a class's next exam, what is on it, and which of the student's files hold each topic. Pure: what D2L said
// and the index of the files are handed in (examMapStore.ts gets them). No AI. Every topic is made of words that stand in
// a source and keeps that quote; what no source says is asked, never guessed.
import { findNextExam, isExam } from "./classGuide";
import { best, examDays, examKey, examTitle, linesOf, mentions, readList, saysNoExams, saysOf, sentencesOf, unitName, unitsIn, type Says, type Topic, type Units } from "./examText";
import { findPieces, terms, type ClassIndex, type FileEntry } from "./materialIndex";
import { topicKey } from "./topicKey";
export { examWeight, splitTopics } from "./examText";
import { examWeight } from "./examText";

export type Said = { from: "syllabus" | "quiz" | "calendar" | "announcement" | "file" | "student"; quote: string };
/** pieces: ids, best first, at most 6. None: a file Milo can't read. */
export type MapFile = { key: string; title: string; url: string; pieces: string[] };
export type MapTopic = { key: string; name: string; detail: string; units: number[]; said: Said; files: MapFile[]; covered: boolean };
export type ExamMap = {
  v: 1;
  classId: string;
  at: number;
  exam: { name: string; date: string | null; dateFrom: Said["from"] | null; weight: number | null; units: number[]; unitWord: string; cumulative: boolean } | null;
  topics: MapTopic[];
  ask: "" | "exam" | "date" | "chapters";
  /** Keys of every d2l file and note seen, to tell what is new next time. */
  files: string[];
  news: string[];
  newsAt: number;
  /** The files were not looked at: "off" (the student's switch), "unread" (not read yet). So nothing is a gap. */
  blind?: "off" | "unread";
};
/** skip: topic keys */
export type StudentSaid = { exam?: string; date?: string; covers?: string; skip?: string[] };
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
const ABOUT = /\b(?:prep\w*|practice|review|make-?up|re-?take|wrapper|formula|cheat|note ?card|sheet|sign|reflections?|corrections?|checklist|agreement|pledge|survey|extra credit|bonus|topics|guide|outline|key|solutions?|answers?|polic\w+|re-?grade|conflict|accommodation\w*|demo|sample|mock)\b/i;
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
type Next = { name: string; key: string; at: number | null; from: Said["from"] | null };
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
  let next: Next | null = null;
  if (found?.date) {
    const at = Date.parse(found.date);
    const hit =
      calendar.filter((e) => Date.parse(e.end) === at).map((e) => ({ name: nameOf(e.title), from: "calendar" as const }))[0] ??
      quizzes.filter((q) => q.due && Date.parse(q.due) === at).map((q) => ({ name: nameOf(q.name), from: "quiz" as const }))[0] ??
      days.filter((d) => d.at === at).map((d) => ({ name: d.name, from: d.from }))[0];
    next = { name: hit?.name ?? found.name, key: examKey(hit?.name ?? found.name), at, from: hit?.from ?? found.from };
  } else {
    // named with no day: a midterm or a numbered exam before a final. Never one whose day has been.
    const been = new Set([...written.filter((d) => d.past).map((d) => d.key), ...(i.been ?? []).map(examKey)]);
    const covers = new Set(saysOf(i.syllabus).map((s) => s.key));
    const names = written.filter((d) => !been.has(d.key) && !has.has(d.key) && !graded(d.name, d.key) && !/^(?:exam|test|practical)$/.test(d.key) && (!d.own || covers.has(d.key) || examWeight(i.syllabus, d.name) !== null));
    const first = names.find((d) => d.key !== "final") ?? names[0];
    if (first) next = { name: first.name, key: first.key, at: null, from: null };
  }
  const name = said.exam?.trim();
  const day = dayAt(said.date);
  if (name) {
    const key = examKey(mentions(name)[0]?.name ?? name);
    const same = next?.key === key ? next : null;
    next = { name: examTitle(name).replace(/^./, (c) => c.toUpperCase()), key, at: same?.at ?? days.find((d) => d.key === key)?.at ?? null, from: same?.from ?? days.find((d) => d.key === key)?.from ?? null };
  }
  if (day !== null) next = { ...(next ?? { name: "Exam", key: "exam" }), at: day, from: "student" };
  return next;
}

// ---------- what is on it ----------
type Found = Topic & { units: number[]; said: Said };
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
/** The topics and the units one exam has, from the best place that says them. */
function whatIsOn(e: { name: string; key: string }, i: MapInput, said: StudentSaid, lines: string[], syllabus: Says[]): { topics: Found[]; units: Units | null; cumulative: boolean } {
  const mine = (from: Said["from"], says: Says[]) => says.filter((s) => s.key === e.key).map((s) => ({ ...s, from }));
  const about = { name: e.name, key: e.key };
  const isIt = (title: string) => examKey(nameOf(title)) === e.key;
  const says = [
    ...mine("syllabus", syllabus),
    ...i.quizzes.filter((q) => isIt(q.name) && !ABOUT.test(q.name)).flatMap((q) => [...mine("quiz", saysOf(q.about ?? "", about)), ...mine("quiz", saysOf(q.name))]),
    ...i.announcements.flatMap((a) => (mentions(a.title).length === 1 && mentions(a.title)[0].key === e.key ? mine("announcement", saysOf(a.text, about)) : mine("announcement", saysOf(a.text)))),
    ...i.announcements.flatMap((a) => mine("announcement", saysOf(a.title))),
    ...i.calendar.filter((c) => isIt(c.title) && !ABOUT.test(c.title)).flatMap((c) => mine("calendar", saysOf(c.title))),
  ];
  const cumulative = says.some((s) => s.cumulative);
  // "Unit 3 Test" is on unit 3
  const inName = best(unitsIn(e.name));
  const withUnits = says.find((s) => s.units);
  let units = withUnits?.units ?? inName;
  let unitsSaid: Said | null = withUnits ? { from: withUnits.from, quote: withUnits.quote } : null;
  let topics: Found[] = [];

  if (said.covers && !/^\W*(?:(?:i )?(?:don['’]?t|do not) know|not sure|idk|no idea|none|nothing|n\/?a)\b|^\W*$/i.test(said.covers)) {
    const from: Said = { from: "student", quote: said.covers };
    const l = readList(said.covers);
    topics = [...(l.bare ? unitTopics(l.bare, from, i, lines) : []), ...l.topics.map((t) => ({ ...t, said: from }))];
    if (topics.length) return { topics, units: l.units, cumulative };
  }
  for (const s of says) {
    if (!s.list.length) continue;
    const l = readList(s.list);
    const from: Said = { from: s.from, quote: s.quote };
    if (l.units && !units) (units = l.units), (unitsSaid = from);
    if (!l.topics.length) continue;
    topics = [...(l.bare && !s.units ? unitTopics(l.bare, from, i, lines) : []), ...l.topics.map((t) => ({ ...t, said: from }))];
    break;
  }
  if (!topics.length && units) topics = unitTopics(units, unitsSaid ?? sourceOfName(e.name, i), i, lines);
  if (cumulative) {
    const others = [...new Map(syllabus.filter((s) => s.key !== e.key && s.key !== "final").map((s) => [s.key, s.name]))];
    const before = others.flatMap(([key, name]) => whatIsOn({ key, name }, { ...i, quizzes: [], announcements: [], calendar: [] }, {}, lines, syllabus.map((s) => ({ ...s, cumulative: false }))).topics);
    topics = [...before, ...topics];
  }
  return { topics, units, cumulative };
}
/** Where an exam's own name stands ("Unit 3 Test"), in the source's words. */
function sourceOfName(name: string, i: MapInput): Said {
  const at = (s: string) => mentions(s).some((m) => m.name === name) || s.includes(name);
  const c = i.calendar.find((e) => at(e.title));
  const q = i.quizzes.find((x) => at(x.name));
  const l = c || q ? undefined : linesOf(i.syllabus).find((x) => at(x.text));
  return c ? { from: "calendar", quote: c.title } : q ? { from: "quiz", quote: q.name } : l ? { from: "syllabus", quote: l.text } : { from: "student", quote: name };
}

// ---------- the files of a topic ----------
/** Every word of a file (its name, its folder, its pieces), worked out once. */
const known = new WeakMap<FileEntry, Set<string>>();
function wordsOf(f: FileEntry): Set<string> {
  let w = known.get(f);
  if (!w) known.set(f, (w = new Set(terms([f.title, f.path, ...f.pieces.map((p) => p.text)].join("\n")))));
  return w;
}
function filesOf(t: Found, unitWord: string, ix: ClassIndex): { files: MapFile[]; covered: boolean } {
  const want = [...new Set(terms(t.name))];
  const need = Math.ceil((want.length * 2) / 3);
  const hits = ix.files
    .filter((f) => f.source !== "syllabus")
    .filter((f) => {
      const own = [f.title, f.path].map((s) => unitsIn(s).find((u) => u.word === unitWord)).find(Boolean);
      // a chapter's own files are its material; another chapter's are not, whatever words they share
      if (t.units.length && own) return own.units.some((u) => t.units.includes(u));
      const have = wordsOf(f);
      return want.length > 0 && want.filter((w) => have.has(w)).length >= need;
    });
  const found = findPieces(ix, `${t.name} ${t.detail}`, { n: 100000, files: hits.map((f) => f.key) });
  const ids = new Map<string, string[]>();
  for (const { piece } of found) ids.set(piece.file, [...(ids.get(piece.file) ?? []), piece.id]);
  const rank = [...ids.keys()];
  const files = hits
    .map((f) => ({ f, ok: f.status === "ok" && f.pieces.length > 0, at: rank.includes(f.key) ? rank.indexOf(f.key) : rank.length }))
    .sort((a, b) => Number(b.ok) - Number(a.ok) || a.at - b.at)
    .slice(0, 4);
  return {
    files: files.map(({ f, ok }) => ({ key: f.key, title: f.title, url: f.url, pieces: ok ? (ids.get(f.key) ?? f.pieces.map((p) => p.id)).slice(0, 6) : [] })),
    covered: files.some((x) => x.ok),
  };
}

// ---------- what is new ----------
const monthDay = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
function newsOf(m: ExamMap, i: MapInput): Pick<ExamMap, "news" | "newsAt"> {
  const p = i.prev;
  if (!p?.exam || !m.exam || examKey(p.exam.name) !== examKey(m.exam.name)) return { news: [], newsAt: 0 };
  const lines: string[] = [];
  const were = new Set(p.files);
  const fresh = p.blind || m.blind ? [] : (i.index?.files ?? []).filter((f) => m.files.includes(f.key) && !were.has(f.key));
  if (fresh.length) {
    const days = Math.round((dayStart(i.now) - dayStart(p.at)) / DAY);
    const since = days <= 0 ? "earlier today" : days < 7 ? new Date(p.at).toLocaleDateString("en-US", { weekday: "long" }) : monthDay(p.at);
    const now = m.topics.filter((t) => t.covered && p.topics.some((o) => o.key === t.key && !o.covered) && t.files.some((f) => f.pieces.length && fresh.some((x) => x.key === f.key))).map((t) => t.name);
    const more = fresh.length > 3 ? ` and ${fresh.length - 3} more` : "";
    lines.push(`New since ${since}: ${fresh.slice(0, 3).map((f) => f.title).join(", ")}${more}.${now.length ? ` It covers ${now.length > 1 ? `${now.slice(0, -1).join(", ")} and ${now[now.length - 1]}` : now[0]}.`.replace(/^ It covers/, fresh.length > 1 ? " They cover" : " It covers") : ""}`);
  }
  // (what the student told Milo is no news to the student)
  const { date, dateFrom } = m.exam;
  if (date && p.exam.date && dateFrom !== "student" && p.exam.dateFrom !== "student" && dayStart(Date.parse(date)) !== dayStart(Date.parse(p.exam.date))) lines.push(`The exam moved to ${monthDay(Date.parse(date))}.`);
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

/** The map of a class's next exam. (pure) */
export function examMap(i: MapInput): ExamMap {
  // the student's word about an exam that has been, or has its score, is over
  const day = dayAt(i.said.date);
  const over = (day !== null && day < dayStart(i.now)) || (!!i.said.exam && i.graded.some((g) => flat(examKey(nameOf(g))) === flat(examKey(i.said.exam!))));
  const said: StudentSaid = over ? { skip: i.said.skip } : i.said;
  const ix = i.filesOn ? i.index : null;
  const m: ExamMap = {
    v: 1,
    classId: i.classId,
    at: i.now,
    exam: null,
    topics: [],
    ask: "",
    files: (ix?.files ?? []).filter((f) => f.source === "d2l" || f.source === "note").map((f) => f.key),
    news: [],
    newsAt: 0,
    ...(!i.filesOn ? { blind: "off" as const } : !ix?.at ? { blind: "unread" as const } : {}),
  };
  const next = nextExam(i, said);
  if (!next) return { ...m, ask: saysNoExams(i.syllabus) ? "" : "exam" };
  const lines = linesOf(i.syllabus).flatMap((l) => sentencesOf(l.text));
  const on = whatIsOn(next, i, said, lines, saysOf(i.syllabus));
  m.exam = { name: next.name, date: next.at === null ? null : new Date(next.at).toISOString(), dateFrom: next.from, weight: examWeight(i.syllabus, next.name), units: on.units?.units ?? [], unitWord: on.units?.word ?? "", cumulative: on.cumulative };
  const seen = new Set<string>(said.skip ?? []);
  for (const t of on.topics) {
    const key = topicKey(t.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    m.topics.push({ key, name: t.name, detail: t.detail, units: t.units, said: t.said, ...(ix ? filesOf(t, on.units?.word ?? "", ix) : { files: [], covered: false }) });
  }
  m.ask = next.at === null ? "date" : on.topics.length ? "" : "chapters";
  return { ...m, ...newsOf(m, i) };
}

/** "2 of 4 topics have material." (pure) */
export function mapLine(m: ExamMap): string {
  if (m.blind === "off") return "Class files are off.";
  const n = m.topics.length;
  return n ? `${m.topics.filter((t) => t.covered).length} of ${n} topic${n === 1 ? " has" : "s have"} material.` : "";
}
