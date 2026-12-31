// "Make me a study guide for my next exam in stats": a guide built from the CLASS's own material, not from memory.
// Pure: D2L, Google and the writer are handed in (kitipc.ts wires the real ones), so tests/classGuide.test.ts runs
// the whole thing against a fake D2L and a fake Google for $0.
//
// Dec 4 2026: that ask ran the plain note writer. In 11 seconds, with no D2L file, syllabus or saved note read, it
// wrote a from-memory guide and kept it only in Milo's notes, as if it were the class's.
//
// The steps:
//   1. find the exam in D2L (calendar, quizzes, syllabus, announcements) and say which. Not found: say so and ask
//      what it covers. Never a made-up date or chapter.
//   2. gather the class's material for that range: content files, syllabus topics, homework titles, saved notes.
//   3. write the guide from it, by exam topic. The "Sources" line is made here from the files really read, never
//      by the writer.
//   4. save to Google Docs in "Milo Study Guides/<Class>", and keep a copy in Milo's notes linked to the Doc.
//   5. nothing found: say so plainly. A from-memory guide is never passed off as the class's.

import { answersIn } from "./homeworkFile";
import { noJob, type AsBig } from "./monthWords";
import { capPdfs, looksLikeText } from "./officeText";

export type GuideClass = { id: string; name: string; code?: string };
export type ExamFound = { name: string; date: string | null; unitWord: string; units: number[]; from: "calendar" | "quiz" | "syllabus" | "announcement" };
export type Topic = { Title: string; Url: string; path: string };
export type GuideMaterial = {
  files: { name: string; text: string }[];
  pdfs: { name: string; b64: string }[];
  syllabus: string;
  homework: string[];
  notes: { title: string; body: string }[];
};
export type GuideSection = { topic: string; points: string[] };
/** One or more problems of the homework that is open: the guide is about these, not about the next exam. */
export type GuideFocus = { /** "problem 16" */ name: string; /** what each part asks */ asks: string[]; /** the homework's own title: it says the chapter */ title: string };
/** "a study guide based on problem sixteen", "for the last question on my homework": about a problem, not an exam. (pure) */
export function aboutProblem(said: string): boolean {
  // ("exam 2, problems 1 to 10", "chapter 4 problems 1 to 10": the exam and the chapter say what it is about)
  if (!/\b(?:homework|assignment|worksheet|hw)\b/i.test(said) && /\b(?:exams?|tests?|midterm|finals?|quiz|review|(?:chapters?|ch|units?|modules?|weeks?)\.?\s*\d)/i.test(said)) return false;
  const n = "(?:\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-][a-z]+)?)";
  return new RegExp(`\\b(?:problems?|questions?|exercises?)\\s*(?:numbers?\\s*|#\\s*)?${n}\\b|\\bnumbers?\\s+${n}\\b(?=.*\\b(?:homework|assignment|worksheet)\\b)|\\b(?:first|second|third|last)\\s+(?:problem|question|exercise)\\b`, "i").test(String(said ?? ""));
}
export type GuideDeps = {
  now: () => number;
  /** The problem he named, from the homework that is open. `ask`: a question back. null: no such homework is open. */
  focus?: () => Promise<GuideFocus | { ask: string } | null>;
  /** false: no D2L course could be matched or reached (signed out, no portal). */
  d2l: boolean;
  calendar: () => Promise<{ title: string; end: string; kind?: string }[]>;
  quizzes: () => Promise<{ name: string; due: string | null; about?: string }[]>;
  syllabus: () => Promise<{ title: string; text: string } | null>;
  announcements: () => Promise<{ title: string; text: string }[]>;
  topics: () => Promise<Topic[]>;
  readTopic: (t: Topic) => Promise<{ text?: string; pdf?: string } | null>;
  /** The student turned this class's files off for studying: then that is why there are none, not D2L. */
  filesOff?: () => boolean;
  homework: () => Promise<string[]>;
  /** Milo's saved notes for this class (never his own earlier guides). */
  notes: () => { title: string; body: string }[];
  /** The writer (an AI call in the app, a recorded answer in tests). `fromClass` false = general textbook topics. */
  write: (q: { className: string; exam: ExamFound | null; covers: string; material: GuideMaterial; fromClass: boolean; focus?: GuideFocus }) => Promise<{ ok: true; title: string; sections: GuideSection[] } | { ok: false; text: string }>;
  saveNote: (n: { title: string; course: string; body: string }) => { id: string } | null; // (null: the disk would not take it)
  linkNote: (id: string, url: string) => void;
  google: { connected: () => boolean; create: (folders: string[], title: string, body: string) => Promise<{ url: string; filed: boolean }> };
  /** Writing it is a big job (bigJob.ts): with the pages of the PDFs that go along. */
  big?: AsBig;
  log: (ev: string, data: Record<string, unknown>) => void;
  progress?: (t: string) => void;
};
/** What the writer is handed. */
export type Parameters0 = Parameters<GuideDeps["write"]>[0];
export type GuideResult =
  | { ok: true; kind: "built"; say: string; noteId: string; docUrl: string | null; connect: boolean; /** in Docs, but this sign-in can't make the folder: one more sign-in files it */ reconnect: boolean; sources: string[]; fromClass: boolean; exam: ExamFound | null; title: string }
  | { ok: true; kind: "ask"; say: string; exam: ExamFound | null }
  | { ok: false; text: string };

export const GUIDE_FOLDER = "Milo Study Guides";
/** All the class text one guide may send (one bounded AI call). */
export const TEXT_BUDGET = 70000;
// An exam, by its own name. "Final Paper due" is a paper and "Lab 9: paired t test" is a lab: neither is an exam.
const EXAM_WORD = /\b(final exam|final examination|midterm|mid-term|exam|examination)\b|\b(?:unit|chapter|module)s?(?:\s*\d{1,2}(?:\s*(?:-|–|to|and|&)\s*\d{1,2})?)?\s+test\b|\btest\s*#?\s*\d{1,2}\b/i;
/** A lab practical is an exam, though a lab is not. */
const PRACTICAL = /\b(?:lab(?:oratory)? (?:practical|exam|final|midterm)|practical exam|practicals?)\b/i;
/** "FINAL", "Midterm": the whole title. */
const BARE = /^\s*(?:the\s+)?(?:final|finals|midterm|mid-term)\s*$/i;
const QUIZ_WORD = /\bquiz\s*#?\s*\d{1,2}\b/i;
const NOT_EXAM = /\b(papers?|projects?|essays?|labs?|homework|hw|discussions?|presentations?|worksheets?|practice|review|study guide|corrections?|t[- ]?tests?|z[- ]?tests?|f[- ]?tests?|test statistics?|hypothesis tests?|significance tests?|chi[- ]?squared? tests?|pre-?tests?|post-?tests?|test bank|reading|reflection|journal|survey|sign[- ]?up)\b/i;
/** "Venture Math Test": a name that ends in "test", when D2L itself files it as a quiz or an exam. Not a try-out of the
 *  computer ("LockDown Browser Test"). */
const NAMED_TEST = /\btest\s*$/i;
const TRYOUT = /\b(?:lock ?down|proctor\w*|browser|tech(?:nology|nical)?|set-?up|sample|demo|syllabus|integrity|honesty|plagiarism|safety|placement|diagnostic|typing|respondus|honorlock|web-?cam|camera|microphone|mic|orientation|mock|check|equipment|connection|internet|upload|zoom|log-?in|access|attendance|audio|canvas|d2l|brightspace|getting started|introduction|trial|submit|submission|ignore|tool)\b/i;
/** Is this title (a calendar item, a quiz, a syllabus line) an exam? `quizOk`: the student asked about a quiz. (pure) */
export function isExam(title: string, quizOk = false, typed = false): boolean {
  const t = String(title ?? "");
  if (PRACTICAL.test(t) && !/\b(practice|review|report|write-?up)\b/i.test(t)) return true;
  if (NOT_EXAM.test(t)) return false;
  // `typed`: D2L itself files it as an exam or a quiz, so "Final" or "Midterm" in its name is enough
  return EXAM_WORD.test(t) || BARE.test(t) || (typed && /\b(final|midterm|mid-term)\b/i.test(t)) || (typed && NAMED_TEST.test(t) && !TRYOUT.test(t)) || (quizOk && QUIZ_WORD.test(t));
}
/** The Drive folder for a class: one spelling everywhere, so a class with "/" in its name can't get two. (pure) */
export const folderName = (className: string) => String(className ?? "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "General";
export const UNIT = /\b(chapter|chapters|ch|chs|module|modules|unit|units|week|weeks|lecture|lectures|section|sections)\.?\s*(\d{1,2})(?:\s*(?:-|–|—|to|through|thru)\s*(\d{1,2}))?((?:\s*(?:\([^()]{0,80}\)\s*)?(?:,\s*(?:and|&)|,|and|&)\s*\d{1,2}(?!\d|[/:.]\d|\s*(?:%|percent\b|points?\b|pts\b|problems?\b|pages?\b|questions?\b|exercises?\b|items?\b|essays?\b|minutes?\b|mins?\b|hours?\b|hrs?\b|days?\b|weeks?\b|multiple\b|short\b)))*)/gi;
const WORD: Record<string, string> = { ch: "chapter", chs: "chapter", chapters: "chapter", modules: "module", units: "unit", weeks: "week", lectures: "lecture", sections: "section" };

/** A request to build a study guide for a class or an exam (not one for what's on screen, a book, or a question
 *  about a guide that exists). (pure) */
export function wantsClassGuide(said: string): boolean {
  const t = String(said ?? "").toLowerCase().replace(/[’‘]/g, "'");
  if (!/\b(?:study|review|exam|test|midterm|final)[- ]?(?:guides?|sheets?)\b|\bcheat ?sheets?\b/.test(t)) return false;
  if (/^(?:what|when|where|which|who|why|did|does|is|are|was|were|open|show|pull up|find|read|fill|finish|answer|teach|quiz)\b/.test(t.trim())) return false;
  if (/\b(?:this|these|that) (?:page|pdf|doc|document|chapter|reading|article|slides?|lecture|file|video|screen)\b|\bon (?:my|the) screen\b|\b(?:from|on|of) (?:this|here)\b/.test(t)) return false;
  if (/\b(?:book|novel|play|poem|memoir)\b/.test(t) || t.includes("(about:")) return false; // a book's guide is the book builder's job (PR #142 tags those asks "(about: Title)")
  return true;
}

/** "chapters 6 to 8", "ch. 6, 7 and 8", "modules 3-4": the unit word and the numbers. (pure) */
export function coverage(text: string): { word: string; units: number[] } | null {
  const out = new Set<number>();
  let word = "";
  for (const m of String(text ?? "").matchAll(UNIT)) {
    const a = Number(m[2]);
    const b = m[3] ? Number(m[3]) : a;
    if (b < a || b - a > 12) continue;
    for (let i = a; i <= b; i++) out.add(i);
    for (const x of (m[4] ?? "").replace(/\([^()]*\)/g, "").match(/\d{1,2}/g) ?? []) out.add(Number(x));
    word ||= WORD[m[1].toLowerCase()] ?? m[1].toLowerCase();
  }
  return out.size ? { word, units: [...out].sort((x, y) => x - y) } : null;
}
/** "chapters 6 to 8", "chapters 6 and 8", "chapter 7". (pure) */
export function unitsLabel(word: string, units: number[]): string {
  if (!units.length) return "";
  const w = word || "chapter";
  if (units.length === 1) return `${w} ${units[0]}`;
  const run = units.every((u, i) => i === 0 || u === units[i - 1] + 1);
  return `${w}s ${run ? `${units[0]} to ${units[units.length - 1]}` : `${units.slice(0, -1).join(", ")} and ${units[units.length - 1]}`}`;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const SLASH = /(?<![\d/.])(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?![\d/%])/g;
const WEEKDAY = "(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?\\.?";
/** Right before a day: "on", "due", "Tue". */
const DAY_AFTER = new RegExp(`\\b(?:on|dates?|due|by|until|before|after|week of|${WEEKDAY}),?\\s*$`, "i");
/** Or a place where a day may stand: the start, a cell, after ":" or a comma or another day. */
const DAY_PLACE = /(?:^|[|:(\[,;–—-]|\b(?:is|was|be|to|from|through|and|&)|\d\/\d{1,2})\s*$/i;
/** The exam's own name, or the next column. */
const EXAM_BEFORE = /(?:\b(?:exam|midterm|test|final|practical)(?:\s+exam)?(?:\s*#?\s*\d{1,2})?\s+|\t\s*)$/i;
const NO_DAY_AFTER = /\b(?:worth|counts?(?:\s+(?:for|as))?|covers?|about|roughly|than|only|the|a|an|answer|takes?(?:\s+\d+)?|first|last|another|other|up to)\s*$/i;
const PART_OF = /^(?:rds?|ths?|nds?)?[\s-]*(?:of|credit|points?|pts?|off|multiple|problems?|questions?|free|objective|subjective|written|essays?|short|true|hours?|page|(?:the|your)\s+(?:grade|points?|weight|score|total)|is\s+(?:multiple|short|essay|from|on|problems?))\b/i;
/** What may come right after a day: nothing, a mark, a time, the exam itself, or a small word. */
const DAY_ENDS = /^\s*(?:$|[)\],.;:|@–—-]|(?:at|in)\b|\d{1,2}(?::\d\d|\s*[ap]\.?m)|(?:to|through|and|&)\s*\d{1,2}\/\d|(?:covers?|covering)\b|(?:exam|midterm|test|final|quiz)\b)/i;
const DAY_GOES_ON = /^\s*(?:\p{Lu}|\d|(?:at|in|from|to|during|and|or|for|by|on|with|we|is|will|was|noon|covers?|covering|chapters?|chs?|units?|exams?|midterm|tests?|final|quiz|no|due|because|instead|room)\b)/u;
/** A text without its fractions, every other letter where it was: "1/2 multiple choice" and "worth 1/4" are no days. A day
 *  is only what stands where a day stands. (pure) */
export function noFractions(s: string): string {
  const all = [...s.matchAll(SLASH)];
  const share = (a: string, b: string, rest = false) => (rest ? 1 - Number(a) / Number(b) : Number(a) / Number(b)).toFixed(6);
  const shares = new Map<string, number>();
  for (const m of all) shares.set(share(m[1], m[2]), (shares.get(share(m[1], m[2])) ?? 0) + 1);
  return s.replace(SLASH, (x, a: string, b: string, at: number) => {
    const before = s.slice(Math.max(0, at - 30), at);
    const after = s.slice(at + x.length, at + x.length + 30);
    // "2/3 objective, 1/3 written"
    const whole = (shares.get(share(a, b, true)) ?? 0) > (share(a, b) === share(a, b, true) ? 1 : 0);
    const day = !whole && !PART_OF.test(after) && !NO_DAY_AFTER.test(before) && (DAY_AFTER.test(before) || EXAM_BEFORE.test(before) || DAY_ENDS.test(after) || (DAY_PLACE.test(before) && DAY_GOES_ON.test(after)));
    return day ? x : x.replace(/\d/g, "_");
  });
}
/** A date written in a syllabus line ("Dec 10", "December 10th", "12/10"), as the next such day on or after
 *  `now` and within five months (at noon, so no time zone moves it). Null when the line has none, or it is past. (pure) */
export function dateIn(line: string, now: number): number | null {
  const t = noFractions(line).toLowerCase();
  let mo = -1;
  let day = 0;
  const a = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  const b = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (a) (mo = MONTHS.indexOf(a[1].slice(0, 3))), (day = Number(a[2]));
  else if (b) (mo = Number(b[1]) - 1), (day = Number(b[2]));
  if (mo < 0 || mo > 11 || day < 1 || day > 31) return null;
  const base = new Date(now);
  for (const y of [base.getFullYear(), base.getFullYear() + 1]) {
    const d = new Date(y, mo, day, 12, 0, 0).getTime();
    if (d >= now - 12 * 3600e3) return d - now < 150 * 86400e3 ? d : null; // this term: "Oct 8" read in December is last October, not next
  }
  return null;
}
const examName = (s: string) => {
  const m = s.match(/\b(lab(?:oratory)? practical(?: exam)?|lab exam|practical exam|final exam|midterm(?: exam)?(?: \d)?|(?:exam|test|quiz)\s*#?\s*\d{1,2}|(?:unit|chapter|module)s?(?:\s*\d{1,2}(?:\s*(?:-|–|to|and|&)\s*\d{1,2})?)?\s+test|exam|final|midterm|practical)\b/i);
  return m ? m[1].toLowerCase().replace(/\s+/g, " ").replace(/#\s*/, "").replace(/\b[a-z]/g, (c) => c.toUpperCase()) : "";
};
const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, "") === b.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The class's next exam, from what D2L has. The date and the chapters each come from a real line; when D2L says
 *  nothing about chapters, `units` is empty (never guessed). Null: no upcoming exam was found. (pure) */
export function findNextExam(src: { calendar: { title: string; end: string; kind?: string }[]; quizzes: { name: string; due: string | null; about?: string }[]; syllabus: string; announcements: { title: string; text: string }[]; now: number; quizOk?: boolean }): ExamFound | null {
  const EXAM = { test: (t: string, typed = false) => isExam(t, !!src.quizOk, typed) };
  type Cand = { name: string; at: number; text: string; from: ExamFound["from"] };
  const cands: Cand[] = [];
  const lines = src.syllabus.split(/\n|(?<=\.)\s{2,}/).map((l) => l.trim()).filter(Boolean);
  for (const e of src.calendar) {
    const at = Date.parse(e.end);
    if (EXAM.test(e.title, e.kind === "exam" || e.kind === "quiz") && at >= src.now) cands.push({ name: examName(e.title) || e.title, at, text: e.title, from: "calendar" });
  }
  for (const qz of src.quizzes) {
    const at = qz.due ? Date.parse(qz.due) : NaN;
    if (EXAM.test(qz.name, true) && at >= src.now) cands.push({ name: examName(qz.name) || qz.name, at, text: `${qz.name} ${qz.about ?? ""}`, from: "quiz" });
  }
  for (const l of lines) {
    if (!EXAM.test(l) || l.length > 300) continue;
    const at = dateIn(l, src.now);
    if (at != null && at >= src.now - 12 * 3600e3) cands.push({ name: examName(l), at, text: l, from: "syllabus" });
  }
  for (const a of src.announcements) {
    const line = `${a.title}. ${a.text}`.split(/(?<=[.!?])\s+/).find((x) => EXAM.test(x) && dateIn(x, src.now) != null);
    if (line) cands.push({ name: examName(line), at: dateIn(line, src.now)!, text: `${a.title}. ${a.text}`.slice(0, 600), from: "announcement" });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => a.at - b.at);
  const first = cands[0];
  // the same exam in the other places (same name, or the same day): one of them may say what it covers
  const twins = cands.filter((c) => (first.name && same(c.name, first.name)) || Math.abs(c.at - first.at) < 36 * 3600e3);
  const named = [...twins.map((t) => t.text), ...lines.filter((l) => first.name && /\d/.test(first.name) && new RegExp(`\\b${first.name.replace(/\s+/g, "\\s*#?\\s*")}\\b`, "i").test(l)), ...src.announcements.filter((a) => first.name && `${a.title} ${a.text}`.toLowerCase().includes(first.name.toLowerCase())).map((a) => `${a.title}. ${a.text}`)];
  const cov = named.map((t) => coverage(t)).find(Boolean) ?? null;
  return { name: first.name || "your next exam", date: new Date(first.at).toISOString(), unitWord: cov?.word ?? "", units: cov?.units ?? [], from: first.from };
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
/** "Your next Statistical Analysis exam is Exam 2 on Dec 10, chapters 6 to 8." Only what was found. (pure) */
export function examLine(className: string, e: ExamFound): string {
  const cov = unitsLabel(e.unitWord, e.units);
  return `Your next ${className} exam is ${e.name}${e.date ? ` on ${dayOf(e.date)}` : ""}${cov ? `, ${cov}` : ""}.`;
}

/** Housekeeping, not reading material. */
export const ADMIN = /syllabus|rubric|schedule|calendar|welcome|course policies|start here|getting started|orientation/i;
/** The course files for those units, in unit order (at most `n`). `all`: everything that isn't housekeeping. (pure) */
export function pickFiles(topics: Topic[], units: number[], all = false, n = 8): Topic[] {
  const real = topics.filter((t) => !ADMIN.test(`${t.path} ${t.Title}`));
  if (all) return real.slice(0, n);
  const scored = real
    .map((t) => {
      const own = coverage(t.Title)?.units ?? [];
      const folder = coverage(t.path)?.units ?? [];
      const hit = own.length ? own.find((u) => units.includes(u)) : folder.find((u) => units.includes(u));
      return { t, hit };
    })
    .filter((x): x is { t: Topic; hit: number } => x.hit !== undefined)
    .sort((a, b) => a.hit - b.hit);
  return scored.slice(0, n).map((x) => x.t);
}
/** The syllabus lines about those units. (pure) */
export function syllabusTopics(text: string, units: number[]): string {
  return text
    .split("\n")
    .filter((l) => l.length < 300 && (coverage(l)?.units ?? []).some((u) => units.includes(u)))
    .join("\n")
    .slice(0, 2000);
}
const clean = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim();
/** The note's (and the Doc's) text: the exam line, the sections, then where it came from. `sources` are the names
 *  of what was really read. With none, the guide says so at the top and has no Sources line. (pure) */
export function guideBody(q: { examLine: string; sections: GuideSection[]; sources: string[]; className: string }): string {
  const out: string[] = [];
  if (q.examLine) out.push(q.examLine, "");
  if (!q.sources.length) out.push(`Not from your ${q.className} class files: this one is general textbook topics.`, "");
  for (const s of q.sections) {
    out.push(`## ${clean(s.topic)}`);
    for (const p of s.points) if (clean(p) && !/^sources?\s*:/i.test(clean(p))) out.push(`- ${clean(p)}`);
    out.push("");
  }
  if (q.sources.length) out.push(`Sources: ${q.sources.join("; ")}`);
  return out.join("\n").trim();
}

/** Build the guide for one class. `ask` is what the student said (it may say what the exam covers). */
export async function buildClassGuide(ask: string, k: GuideClass, d: GuideDeps): Promise<GuideResult> {
  const now = d.now();
  const say = d.progress ?? (() => {});
  const safe = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
  // 0. about one problem of his homework: that, and the material of its chapter (Dec 25: "based on problem sixteen" made a
  //    guide for Exam 2, chapters 4 to 5)
  let focus: GuideFocus | null = null;
  if (d.focus && aboutProblem(ask)) {
    say("Reading that problem…");
    const f = await safe(d.focus(), null);
    d.log("focus", { found: !!f && !("ask" in f), name: f && !("ask" in f) ? f.name : null });
    if (!f || "ask" in f) return { ok: true, kind: "ask", say: f?.ask || `I can't see that ${k.name} homework. Open it in Chrome and ask me again.`, exam: null };
    focus = f;
  }
  // 1. the exam
  say(`Finding your next ${k.name} exam…`);
  const [calendar, quizzes, syl, announcements] = d.d2l && !focus ? await Promise.all([safe(d.calendar(), []), safe(d.quizzes(), []), safe(d.syllabus(), null), safe(d.announcements(), [])]) : [[], [], null, []];
  const exam = focus ? null : findNextExam({ calendar, quizzes, syllabus: syl?.text ?? "", announcements, now, quizOk: /\bquiz/i.test(ask) });
  const told = coverage(ask) ?? (focus ? coverage(focus.title) : null);
  const everything = /\b(everything|all of it|the whole (?:class|course|semester)|all (?:the )?(?:chapters|units|material)|cumulative)\b/i.test(ask);
  const units = told?.units ?? exam?.units ?? [];
  const unitWord = told?.word ?? exam?.unitWord ?? "";
  d.log("exam", { class: k.name, found: !!exam, name: exam?.name ?? null, date: exam?.date ?? null, units: exam?.units ?? [], from: exam?.from ?? null, told: told?.units ?? null });
  if (!units.length && !everything && !focus) {
    // never a made-up date or chapter: say what was found and ask
    const text = exam ? `${examLine(k.name, exam)} I couldn't find what it covers. Which chapters?` : `I couldn't find your next ${k.name} exam in D2L. What does it cover?`;
    return { ok: true, kind: "ask", say: text, exam };
  }
  const chapter = unitsLabel(unitWord, units), covers = focus ? `${focus.name}${chapter ? ` (${chapter})` : ""}` : everything && !units.length ? "everything so far" : chapter;

  // 2. the class's own material
  say(`Getting your ${k.name} files for ${covers}…`);
  const topics = d.d2l ? await safe(d.topics(), []) : [];
  // (about a problem: never somebody's worked answers)
  const picks = pickFiles(focus ? topics.filter((t) => !answersIn(`${t.Title} ${t.Url}`)) : topics, units, everything && !units.length && !focus);
  const material: GuideMaterial = { files: [], pdfs: [], syllabus: "", homework: [], notes: [] };
  // only real words are material: a spreadsheet or a picture read as text is junk, and is never cited. All the
  // text together stays under TEXT_BUDGET; PDFs under a file, size and page cap (one bounded AI call).
  const rawPdfs: { name: string; b64: string }[] = [];
  let budget = TEXT_BUDGET;
  for (const t of picks) {
    const got = await safe(d.readTopic(t), null);
    if (got?.pdf) rawPdfs.push({ name: t.Title, b64: got.pdf });
    else if (got?.text && looksLikeText(got.text) && budget > 2000) {
      const text = got.text.trim().slice(0, Math.min(14000, budget));
      material.files.push({ name: t.Title, text });
      budget -= text.length;
    }
  }
  const capped = await capPdfs(rawPdfs);
  material.pdfs = capped.map((p) => ({ name: p.name, b64: p.b64 }));
  material.syllabus = syl ? (units.length ? syllabusTopics(syl.text, units) : syl.text.slice(0, 2000)) : "";
  const hw = d.d2l && !focus ? await safe(d.homework(), []) : [];
  material.homework = [...new Set(hw.filter((h) => (units.length ? (coverage(h)?.units ?? []).some((u) => units.includes(u)) : true)))].slice(0, 12);
  // the switch may have been turned off while the files were read: then none of them goes to the writer
  if (d.filesOff?.()) (material.files = []), (material.pdfs = []), capped.splice(0);
  const notes = d.notes();
  material.notes = (units.length || focus ? notes.filter((n) => (coverage(`${n.title} ${n.body.slice(0, 400)}`)?.units ?? []).some((u) => units.includes(u))) : notes).slice(0, 6).map((n) => ({ title: n.title, body: n.body.slice(0, 6000) }));
  const sources = [...material.files.map((f) => f.name), ...material.pdfs.map((f) => f.name), ...(material.syllabus && syl ? [syl.title || "Syllabus"] : []), ...material.notes.map((n) => `your note "${n.title}"`)];
  const fromD2l = material.files.length + material.pdfs.length > 0;
  const fromClass = sources.length > 0;
  d.log("material", { class: k.name, covers, files: [...material.files, ...material.pdfs].map((f) => f.name.slice(0, 60)), syllabus: !!material.syllabus, homework: material.homework.map((h) => h.slice(0, 60)), notes: material.notes.map((n) => n.title.slice(0, 60)), topics: topics.length });

  d.log("sent", { textChars: material.files.reduce((n, f) => n + f.text.length, 0), pdfs: capped.length, pdfPages: capped.reduce((n, p) => n + p.pages, 0), pdfBytes: capped.reduce((n, p) => n + p.bytes, 0), pdfsLeftOut: rawPdfs.length - capped.length });

  // 3. write it, and all that follows: that is the big job
  return (d.big ?? noJob)(capped.reduce((n, p) => n + p.pages, 0), async (): Promise<GuideResult> => {
    say("Writing your study guide…");
    const w = await d.write({ className: k.name, exam, covers, material, fromClass, ...(focus ? { focus } : {}) });
    if (!w.ok) return { ok: false, text: w.text };
    const line = focus ? `This one is about ${covers} on your homework.` : exam ? examLine(k.name, told ? { ...exam, units: [], unitWord: "" } : exam) : "";
    const title = focus ? `${k.name}: ${focus.name} study guide` : `${k.name}: ${exam?.name && exam.name !== "your next exam" ? exam.name : "exam"} study guide`;
    const body = guideBody({ examLine: line, sections: w.sections, sources, className: k.name });

    // 4. Milo's own copy always; Google Docs when it's connected
    const note = d.saveNote({ title, course: k.name, body });
    let docUrl: string | null = null;
    let connect = false;
    let filed = false;
    let docFailed = false;
    if (!d.google.connected()) connect = true;
    else {
      try {
        const doc = await d.google.create([GUIDE_FOLDER, folderName(k.name)], title, body);
        docUrl = doc.url;
        filed = doc.filed;
        if (note) d.linkNote(note.id, doc.url);
      } catch (e) {
        if (/connect google/i.test((e as Error).message)) connect = true;
        else docFailed = true;
        d.log("doc_failed", { error: (e as Error).message.slice(0, 120) });
      }
    }
    if (!note && !docUrl) return { ok: false, text: "I wrote it, but I couldn't save it. Your Mac may be out of space." };
    d.log("built", { class: k.name, sections: w.sections.length, sources: sources.length, fromClass, doc: !!docUrl, filed, connect, chars: body.length });

    // 5. say what it is, plainly
    const where = docUrl ? (filed ? `It's in Google Docs, in ${GUIDE_FOLDER}, ${k.name}.` : "It's in Google Docs. Connect Google again and I'll put it in a Milo Study Guides folder.") : connect ? "Google isn't connected, so it's only in Milo's notes. Want to connect?" : docFailed ? "I couldn't save it to Google Docs, so it's in Milo's notes." : "";
    const n = material.files.length + material.pdfs.length;
    const none = d.filesOff?.() ? `Class files are off for ${k.name}` : `I couldn't find your ${k.name} files in D2L`;
    const from = fromD2l
      ? `I built it from ${n} class file${n === 1 ? "" : "s"}.`
      : fromClass
        ? `${none}, so this one is from ${material.notes.length ? "your saved notes" : "your syllabus"}.`
        : `${none}, so this one is from general textbook topics. Want me to use something else?`;
    return { ok: true, kind: "built", say: [line, from, where].filter(Boolean).join(" "), noteId: note?.id ?? "", docUrl, connect, reconnect: !!docUrl && !filed, sources, fromClass, exam, title };
  });
}

// ---------- the Google Doc ----------
/** The guide as plain text plus the Docs requests that style it (title, headings, bullets), last to first so
 *  earlier ranges don't move. (pure) */
export function docRequests(title: string, body: string): { text: string; requests: unknown[] } {
  const lines = [`# ${title}`, ...body.split("\n")];
  let text = "";
  const marks: { start: number; end: number; kind: "h1" | "h2" | "bullet" }[] = [];
  for (const raw of lines) {
    const kind = /^#\s/.test(raw) ? "h1" : /^##\s/.test(raw) ? "h2" : /^\s*[-•*]\s/.test(raw) ? "bullet" : null;
    const l = raw.replace(/^#{1,2}\s*/, "").replace(/^\s*[-•*]\s*/, "");
    const start = 1 + text.length; // a Doc's body starts at index 1
    text += `${l}\n`;
    if (kind && l) marks.push({ start, end: start + l.length + 1, kind });
  }
  const requests: unknown[] = [];
  for (const m of marks) {
    if (m.kind === "bullet") continue;
    requests.push({ updateParagraphStyle: { range: { startIndex: m.start, endIndex: m.end }, paragraphStyle: { namedStyleType: m.kind === "h1" ? "TITLE" : "HEADING_2" }, fields: "namedStyleType" } });
  }
  // bullets: one request per run, from the end (making bullets removes no characters here, but keep it safe)
  const runs: { start: number; end: number }[] = [];
  for (const m of marks.filter((x) => x.kind === "bullet")) {
    const last = runs[runs.length - 1];
    if (last && last.end === m.start) last.end = m.end;
    else runs.push({ start: m.start, end: m.end });
  }
  for (const r of runs.reverse()) requests.push({ createParagraphBullets: { range: { startIndex: r.start, endIndex: r.end }, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } });
  return { text, requests };
}
