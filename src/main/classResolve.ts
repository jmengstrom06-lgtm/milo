// Which class (and which assignment) the student means. ONE resolver for every feature: discussions, grades,
// quiz prep, "open my ...", the Kit, lectures, readings. Pure (no Electron, no D2L calls), so it is unit tested
// (tests/classResolve.test.ts) and the renderer can use it too.
//
// It reads a whole sentence, not just a course name: "its writing as inquiry, the week 13 one", "engl 10803",
// "calc", "OB", "sike" (psych, by voice), "pyschology", "the rock cycle lab" (an assignment that says which
// class). When nothing is named it leans on what's already in play: the open draft, the class open in Chrome,
// the class just talked about. It only asks "which class?" when two or more really fit, and then names them.
// Deterministic: no AI call.

export type ClassId = string | number;
export type ClassLike = { id: ClassId; name: string; short?: string; code?: string; subject?: string };
export type ItemLike = { title: string; courseId: ClassId; kind?: string; due?: string | null };
/** What's already in play. Priority: the open draft, then the class open on screen, then the one just talked about. */
export type ClassContext = { draftCourseId?: ClassId | null; draftItem?: string | null; pageCourseId?: ClassId | null; recentCourseId?: ClassId | null; recentItem?: string | null };
export type How = "named" | "code" | "item" | "draft" | "page" | "recent" | "only" | "none";
export type ClassResolution<C> = {
  course: C | null;
  item: ItemLike | null;
  /** 0..1: named or coded ~0.9, an assignment ~0.8, the open draft 0.8, the page 0.7, recent 0.6. */
  confidence: number;
  how: How;
  /** Two or more classes really fit what was said. */
  ambiguous: boolean;
  /** The best guesses, best first (at most 3). */
  options: C[];
  /** "Which class: A or B?" when there's no answer, naming the top choices. */
  ask: string | null;
  /** What named it: a code, the full name, the department, one word of the name, initials... */
  match: MatchKind;
  /** Named by its code or its whole name: enough to switch away from an open draft. */
  strong: boolean;
};

const SURE = 40; // a score this high names a class on its own
const RIVAL = 15; // two classes within this many points of each other: ask
/** Only the start of a message is read: a pasted essay must not stall Milo or name a class by accident. */
const MAX_CHARS = 300;
const MAX_WORDS = 60;

// ---------- words ----------
const STOP = new Set("a an and the of to in on at for as is it its i im me my mine we us our you your he she they them this that these those with from by be am are was were do does did done can could would should will just so or not no yes ok okay pls please u ur rn lol hey hi milo what whats when where which who why how about into up out get got need want help like one ones thing stuff some any all".split(" "));
/** Words in course names that people also say for other reasons ("fix the introduction", "in my life", "history
 *  paper"): never name a class on their own, only with another word of the same name or "<word> class". */
const GENERIC_NAME = new Set(
  "understanding general introduction intro principles principle fundamentals foundations topics topic survey analysis writing reading world life modern elementary advanced honors seminar special studies study history art arts music social society behavior behaviour physical health human culture media science sciences computer business law theory design data systems people power nature earth environment energy body mind language public family global contemporary american applied issues methods practice research problems ideas thought".split(" ")
);
/** Words in assignment titles that don't say which one (they only break ties). */
const GENERIC_ITEM = new Set("lab labs report reports quiz quizzes homework hw written assignment assignments discussion discussions post posts essay essays project projects worksheet notes week weeks chapter ch module unit exam test review practice draft final reading readings paper part entries entry journal reflection reflections research participation credits handout data sheet due today tomorrow".split(" "));
// Plural or not, these two still say which ("the reflection one"): keep them as tie-breakers AND identifiers.
const ITEM_IDENT_TOO = new Set(["reflection", "reflections", "journal"]);
/** Subjects a student may name that aren't one of their classes: matched exactly, never "fixed" into one that is. */
const OTHER_SUBJECTS = new Set("biology bio chemistry chem physics history economics econ sociology philosophy physiology anatomy astronomy spanish french german theology religion music art marketing finance accounting nursing nutrition kinesiology government theory state status statement reliable relief".split(" "));
/** Department codes that are everyday words: only with a course number or "class" right after ("mark 30023"). */
const CODE_WORDS = new Set("mark art arts film life data play read will game form busy span come".split(" "));
/** Short forms students use for a word of a class name ("calc" for calculus). Only these count as the start of a
 *  name word: "mark" is not marketing, "market" is not marketing, "gene" is not general. */
const ABBREV = new Set("calc precalc trig alg stat stats psych crim geo geol bio chem orgo ochem econ phys physio anat anthro poli philo hist astro micro macro kines acct mktg mgmt comp gov govt lit soc socio org intro".split(" "));
/** 2 to 4 letter words that are never initials. */
const NOT_INITIALS = new Set("is it in on at as an am be by do go he if me my no of oh ok or so to up us we hi ya yo im id rn lol pls idk tho the and but for you can".split(" "));
/** Department words a student says -> the codes they mean. Exact words only (plus plain typos of the long ones):
 *  never a prefix, so "final" is not FINA, "marked" not MARK, "comments" not COMM, "status" not STAT. */
const NICK: Record<string, string[]> = {
  geo: ["GEOL"], geology: ["GEOL"], geol: ["GEOL"],
  psych: ["PSYC", "PSY"], psychology: ["PSYC", "PSY"], psy: ["PSYC", "PSY"],
  english: ["ENGL"], eng: ["ENGL"], engl: ["ENGL"],
  math: ["MATH"], maths: ["MATH"], mathematics: ["MATH"],
  management: ["MANA", "MGMT"],
  finance: ["FINA", "FIN"], marketing: ["MARK", "MKTG"],
  comm: ["COMM"], comms: ["COMM"], communication: ["COMM"], communications: ["COMM"],
  theology: ["THEO"], religion: ["RELI"], sociology: ["SOCI", "SOC"], soc: ["SOCI", "SOC"],
  cs: ["COSC", "CS", "CSC"], compsci: ["COSC", "CS", "CSC"],
  bio: ["BIOL"], biology: ["BIOL"], chem: ["CHEM"], chemistry: ["CHEM"], physics: ["PHYS"],
  econ: ["ECON"], economics: ["ECON"], history: ["HIST"], stats: ["STAT"], statistics: ["STAT"],
  crim: ["CRJU"], philosophy: ["PHIL"], spanish: ["SPAN"], accounting: ["ACCT"],
};
/** The department codes a class's name stands for, by the words in it ("Fundamentals of Accounting" -> ACCT,
 *  "Marketing Management" -> MARK, MKTG, MANA, MGMT; "Business Information Systems" -> none). Exact words only, as
 *  NICK. (pure) */
export function deptCodesOf(name: string): string[] {
  return [...new Set(words(name).flatMap((w) => NICK[w] ?? []))];
}
/** What voice-to-text writes for a class word. */
const VOICE: [RegExp, string][] = [
  [/\b(sike|syke|sych|psyche|psychs)\b/g, "psych"],
  [/\b(calk|kalk|calque)\b/g, "calc"],
  [/\b(jiology|geolagy|geologie)\b/g, "geology"],
  [/\boh bee\b/g, "ob"],
  [/\binglish\b/g, "english"],
];
const NUM_WORD: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
const DIGIT_WORD: Record<string, string> = { zero: "0", oh: "0", o: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9" };
const KIND_WORDS = "week|lab|quiz|chapter|ch|essay|homework|hw|module|unit|exam|test|journal|entry|entries|case|analysis|project|reflection|assignment|part";
const SYN: Record<string, string> = { hw: "homework", ch: "chapter", entry: "entries" };

/** Lowercase words, with accents and wide letters folded, voice fixes, numbers spoken as words turned into
 *  digits, and "engl10803" split. Only the first 300 characters / 60 words. */
export function words(said: string): string[] {
  let t = ` ${said.slice(0, MAX_CHARS).normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[’']/g, "")} `;
  t = t.replace(/[^a-z0-9]+/g, " ");
  t = t.replace(/([a-z])(\d)/g, "$1 $2").replace(/(\d)([a-z])/g, "$1 $2");
  for (const [re, to] of VOICE) t = t.replace(re, to);
  // "lab four", "week thirteen" -> "lab 4", "week 13"
  t = t.replace(new RegExp(`\\b(${KIND_WORDS}) (${Object.keys(NUM_WORD).join("|")})\\b`, "g"), (_m, k: string, n: string) => `${k} ${NUM_WORD[n]}`);
  let w = t.trim().split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
  // a course number read out digit by digit: "one oh five two four" -> "10524"
  const out: string[] = [];
  for (let i = 0; i < w.length; ) {
    let j = i;
    while (j < w.length && DIGIT_WORD[w[j]] !== undefined) j++;
    const run = w.slice(i, j);
    if (run.length >= 4 && run.filter((x) => x !== "oh" && x !== "o").length >= 2) {
      out.push(run.map((x) => DIGIT_WORD[x]).join(""));
      i = j;
    } else {
      out.push(w[i]);
      i++;
    }
  }
  w = out;
  // "o b" -> "ob" (letters spelled out)
  const joined: string[] = [];
  for (let i = 0; i < w.length; ) {
    let j = i;
    while (j < w.length && /^[a-z]$/.test(w[j]) && w[j] !== "a" && w[j] !== "i") j++;
    if (j - i >= 2) {
      joined.push(w.slice(i, j).join(""));
      i = j;
    } else {
      joined.push(w[i]);
      i++;
    }
  }
  return joined;
}

/** Damerau-Levenshtein distance, capped (cheap early exit). */
export function dist(a: string, b: string, cap = 3): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > cap) return cap + 1;
  }
  return d[a.length][b.length];
}
const singular = (w: string) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
/** A typo or mishearing of `target`? Generic words and short words must be exact; real names allow one slip
 *  (two for long ones like "statistical"). Words that are other subjects or everyday look-alikes never stretch. */
function near(tok: string, target: string, generic: boolean): boolean {
  if (tok === target || singular(tok) === singular(target)) return true;
  if (/^m[ai]cro/.test(tok) && /^m[ai]cro/.test(target) && tok[1] !== target[1]) return false; // macro is not a slip of micro
  if (generic || OTHER_SUBJECTS.has(tok) || tok.length < 5 || target.length < 6) return false;
  const allow = target.length >= 10 ? 2 : 1;
  return dist(tok, target, allow) <= allow;
}

// ---------- one class ----------
type Prepared<C> = { c: C; sig: string[]; subject: string; num: string; isLab: boolean; base: string; initials: string };
function prepare<C extends ClassLike>(c: C): Prepared<C> {
  const label = (c.short || c.name).replace(/\s*\([^)]*\)\s*$/, "");
  const isLab = /\blab\b/i.test(label) || /\blab\b/i.test(c.name);
  const base = words(label.replace(/\blab\b/gi, " ")).join(" ");
  const sig = base.split(" ").filter((w) => w && !STOP.has(w) && !/^(i|ii|iii|iv)$/.test(w) && !/^\d+$/.test(w));
  // the code, or one written into the name ("Composition: Intro to Writing ENGL 10803")
  const m = (c.code ?? "").toUpperCase().match(/\b([A-Z]{2,5})\s*-?\s*(\d{3,5})/) ?? c.name.match(/\b([A-Z]{3,5})\s?(\d{4,5})\b/);
  const subject = (c.subject || m?.[1] || "").toLowerCase();
  const num = m?.[2] ?? "";
  return { c, sig, subject, num, isLab, base, initials: sig.map((w) => w[0]).join("") };
}

/** How a class was named. "code" and "full" are strong enough to switch away from an open draft. */
export type MatchKind = "code" | "full" | "dept" | "name" | "initials" | "weak" | "none";
const NUMBER_CUE = new Set(["in", "for", "of", "class", "course", "my", "the"]);

/** Is this word a word for that department ("psych", "geology", "geolgy")? */
function meansDept(t: string, subject: string): boolean {
  const nick = NICK[t] ?? NICK[singular(t)] ?? (t.length >= 6 ? Object.entries(NICK).find(([k]) => k.length >= 7 && near(t, k, false))?.[1] : undefined);
  return !!subject && !!nick && nick.some((x) => x.toLowerCase() === subject);
}

/** How strongly the words name this class (0 = not at all), and how. */
function scoreClass<C extends ClassLike>(p: Prepared<C>, w: string[]): { score: number; kind: MatchKind } {
  let best = 0;
  let kind: MatchKind = "none";
  const bump = (sc: number, k: MatchKind) => {
    if (sc > best) (best = sc), (kind = k);
  };
  const content = w.filter((t) => !STOP.has(t));
  // the course number: right after the department ("engl 10803"), after "in/for" ("due in 10524"), or all that
  // was said. Never "problem 10524" or "30653 steps".
  for (let i = 0; i < w.length; i++) {
    if (!p.num || w[i] !== p.num) continue;
    if (p.subject && w[i - 1] === p.subject) bump(100, "code");
    else if (NUMBER_CUE.has(w[i - 1] ?? "") || content.length === 1) bump(90, "code");
  }
  // the department: its code as a whole word ("psyc", "comm"), or a word for it ("psych", "marketing", "geology")
  let dept = false;
  const deptAt = new Set<number>();
  for (let i = 0; i < w.length; i++) {
    const t = w[i];
    const next = w[i + 1] ?? "";
    const codeWord = p.subject.length >= 3 && t === p.subject && (!CODE_WORDS.has(t) || /^\d+$/.test(next) || /^(class|course)$/.test(next));
    if (codeWord || meansDept(t, p.subject)) (dept = true), deptAt.add(i);
  }
  if (dept) bump(60, "dept");
  // the name: every word ("writing as inquiry"), two or more ("org behavior"), or one word that only this kind of
  // class uses ("calculus", "abnormal", "stats"). A generic word alone ("introduction", "history", "life") is only
  // a hint, unless it's "<word> class".
  const hit = new Set<string>();
  let classCue = false;
  let ownWord = false; // a word of the name that isn't the department word itself
  for (const name of p.sig) {
    const generic = GENERIC_NAME.has(name);
    for (let i = 0; i < w.length; i++) {
      const t = w[i];
      const pair = i + 1 < w.length ? t + w[i + 1] : "";
      if (STOP.has(t)) {
        // "in query" -> inquiry: a stop word can still start a misheard word
        if (pair.length >= 6 && !generic && near(pair, name, false)) {
          hit.add(name);
          break;
        }
        continue;
      }
      const prefix = !generic && ABBREV.has(t) && t.length >= 4 && name.startsWith(singular(t)); // "calc", "psych", "stats"
      const nickPrefix = !generic && t.length === 3 && !!NICK[t] && name.startsWith(t); // "bio" -> Biology
      const shortPrefix = t.length === 3 && ABBREV.has(t) && name.startsWith(t) && !NICK[t]; // "org", "lit": only with another word of the name
      if (near(t, name, generic) || prefix || nickPrefix || (pair.length >= 6 && !generic && near(pair, name, false))) {
        hit.add(name);
        if (!deptAt.has(i)) ownWord = true;
        if (/^(class|course)$/.test(w[i + 1] ?? "")) classCue = true;
        break;
      }
      if (shortPrefix && p.sig.length > 1) {
        hit.add(`~${name}`);
        break;
      }
    }
  }
  const real = [...hit].filter((h) => !h.startsWith("~"));
  const all = new Set([...hit].map((h) => h.replace(/^~/, "")));
  const distinct = real.filter((h) => !GENERIC_NAME.has(h));
  if (p.sig.length >= 2 && all.size === p.sig.length && real.length >= 1) bump(100, "full");
  else if (all.size >= 2 && real.length >= 1) bump(80, "full");
  else if (p.sig.length === 1 && distinct.length === 1) bump(60, "name"); // "calculus" for Calculus I
  else if (distinct.length === 1) bump(50, "name");
  else if (real.length === 1) bump(classCue ? 45 : 20, classCue ? "name" : "weak");
  // a department word plus a word of this class's own name ("general psych", "abnormal psych")
  if (dept && ownWord && real.length >= 1 && (kind as MatchKind) === "dept") best += RIVAL;
  // initials: "OB" -> Organizational Behavior
  if (p.sig.length >= 2)
    for (const t of w) if (t.length >= 2 && t.length <= 4 && !NOT_INITIALS.has(t) && (t === p.initials || (p.sig.length >= 3 && p.initials.startsWith(t)))) bump(60, "initials");
  return { score: best, kind };
}

// ---------- assignments ----------
const pairs = (w: string[]) => {
  const out: string[] = [];
  for (let i = 0; i + 1 < w.length; i++) if (/^\d+$/.test(w[i + 1]) && !/^\d+$/.test(w[i])) out.push(`${SYN[w[i]] ?? w[i]} ${Number(w[i + 1])}`);
  return out;
};
/** How strongly the words point at this assignment/quiz/discussion (0 = not at all). */
function scoreItem(item: ItemLike, w: string[]): number {
  const tw = words(item.title);
  let s = 0;
  // "week 13", "lab 4", "quiz 9", "chapter 12"
  const mine = new Set(pairs(tw));
  if (pairs(w).some((x) => mine.has(x))) s += 70;
  // the title's own words: "rock cycle", "source credibility", "fake widgets"
  const ident = [...new Set(tw.filter((x) => x.length >= 4 && !STOP.has(x) && !/^\d+$/.test(x) && (!GENERIC_ITEM.has(x) || ITEM_IDENT_TOO.has(x))))];
  const said = w.filter((x) => !STOP.has(x));
  const got = ident.filter((x) => said.some((t) => near(t, x, true))); // one slip at most: assignment words are everyday words
  if (got.length) s += 45 + 25 * (got.length - 1);
  // tie-breakers: the kind of thing ("report", "quiz") said too
  if (s) for (const g of tw) if (GENERIC_ITEM.has(g) && !ITEM_IDENT_TOO.has(g) && said.includes(g)) s += 5;
  return s;
}

// ---------- the resolver ----------
const KIND_CUE: [RegExp, string][] = [
  [/\b(discussion|discussions|post|forum|board)\b/, "discussion"],
  [/\b(quiz|quizzes|test)\b/, "quiz"],
  [/\b(assignment|homework|hw|essay|paper|report|lab)\b/, "assignment"],
];
const sameId = (a: ClassId | null | undefined, b: ClassId | null | undefined) => a != null && b != null && String(a) === String(b);
const nameOf = (c: ClassLike) => c.short || c.name;
export function askFor(options: ClassLike[]): string {
  const n = options.map(nameOf);
  if (!n.length) return "Which class?";
  if (n.length === 1) return `Is this for ${n[0]}?`;
  return `Which class: ${n.slice(0, -1).join(", ")} or ${n[n.length - 1]}?`;
}

/** Which class (and assignment) does `said` mean? `items`: their assignments, quizzes and discussions (optional,
 *  lets "the rock cycle lab" find geology). `ctx`: what's already in play. `onlyFallback`: with one class, use it. */
export function resolveClass<C extends ClassLike>(said: string, courses: C[], opts: { items?: ItemLike[]; ctx?: ClassContext; onlyFallback?: boolean; now?: number } = {}): ClassResolution<C> {
  const w = words(said);
  const items = opts.items ?? [];
  const ctx = opts.ctx ?? {};
  const now = opts.now ?? Date.now();
  const prepared = courses.map(prepare);
  const wantLab = w.includes("lab") || w.includes("labs");
  // score each class by what names it, and by the assignments that point at it
  const itemHits = items.map((it) => ({ it, s: scoreItem(it, w) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const rows = prepared.map((p) => {
    const named = scoreClass(p, w);
    const bestItem = itemHits.find((x) => sameId(x.it.courseId, p.c.id));
    const fromItem = bestItem ? Math.min(85, bestItem.s) : 0;
    let score = Math.max(named.score, fromItem);
    if (named.score >= SURE && fromItem) score += 5; // the class and one of its assignments
    if (score > 0) score += p.isLab === wantLab ? 0 : -5;
    const how: How = named.score >= fromItem ? (named.kind === "code" ? "code" : "named") : "item";
    return { p, score, how, kind: named.score >= fromItem ? named.kind : ("none" as MatchKind), item: bestItem?.it ?? null };
  });
  rows.sort((a, b) => b.score - a.score);
  // a class and its own lab (same department and number, or the same name) are one choice, not two
  const twins = (a: (typeof rows)[number], b: (typeof rows)[number]) => a.p.base === b.p.base || (!!a.p.num && a.p.subject === b.p.subject && a.p.num === b.p.num);
  const top = rows[0];
  const rivals = top ? rows.slice(1).filter((r) => r.score >= SURE && top.score - r.score < RIVAL && !twins(top, r)) : [];
  const ctxItem = (id: ClassId, title: string | null | undefined): ItemLike | null => (title ? items.find((x) => x.title === title && sameId(x.courseId, id)) ?? { title, courseId: id } : null);
  const result = (course: C | null, how: How, confidence: number, item: ItemLike | null, options: C[], ambiguous = false, match: MatchKind = "none"): ClassResolution<C> => ({
    course,
    how,
    match,
    strong: !!course && (match === "code" || match === "full"),
    confidence,
    item,
    ambiguous,
    options: options.slice(0, 3),
    ask: course ? null : askFor(options.slice(0, 3)),
  });

  if (top && top.score >= SURE && rivals.length) {
    return result(null, "none", 0, null, [top, ...rivals].map((r) => r.p.c), true);
  }
  if (top && top.score >= SURE && top.how === "named" && otherNumber(top.p, w)) return result(null, "none", 0, null, [top.p.c]);
  if (top && top.score >= SURE) {
    const conf = top.how === "item" ? 0.8 : top.score >= 90 ? 0.95 : top.score >= 60 ? 0.9 : 0.75;
    // a draft or recent item in the same class counts when nothing else was named
    const item = top.item ?? (sameId(ctx.draftCourseId, top.p.c.id) ? ctxItem(top.p.c.id, ctx.draftItem) : sameId(ctx.recentCourseId, top.p.c.id) ? ctxItem(top.p.c.id, ctx.recentItem) : null);
    return result(top.p.c, top.how, conf, item, [top.p.c], false, top.kind);
  }
  // nothing named outright: what's already in play
  const byId = (id: ClassId | null | undefined) => (id == null ? null : courses.find((c) => sameId(c.id, id)) ?? null);
  const draft = byId(ctx.draftCourseId);
  if (draft) return result(draft, "draft", 0.8, ctxItem(draft.id, ctx.draftItem), [draft]);
  const page = byId(ctx.pageCourseId);
  if (page) return result(page, "page", 0.7, null, [page]);
  const recent = byId(ctx.recentCourseId);
  if (recent) return result(recent, "recent", 0.6, ctxItem(recent.id, ctx.recentItem), [recent]);
  if (opts.onlyFallback && courses.length === 1) return result(courses[0], "only", 0.5, null, [courses[0]]);
  // ask, naming the likeliest: the ones with a weak hint first, else the ones with that kind of thing coming up soonest
  const weak = rows.filter((r) => r.score > 0).map((r) => r.p.c);
  if (weak.length >= 2) return result(null, "none", 0, null, weak, false);
  // (only when the items say their kind: D2L's calendar calls a discussion topic an "assignment")
  const cue = KIND_CUE.find(([re]) => re.test(w.join(" ")))?.[1];
  const kind = cue && items.some((x) => x.kind === cue) ? cue : undefined;
  const soon = (id: ClassId) => {
    const ts = items.filter((x) => sameId(x.courseId, id) && (!kind || x.kind === kind) && x.due && Date.parse(x.due) >= now - 3600e3).map((x) => Date.parse(x.due!));
    return ts.length ? Math.min(...ts) : Infinity;
  };
  const pool = kind ? courses.filter((c) => items.some((x) => sameId(x.courseId, c.id) && x.kind === kind)) : courses;
  const isLab = (c: C) => prepared.find((x) => x.c === c)?.isLab ?? false;
  const ranked = [...pool].sort((a, b) => (wantLab ? Number(isLab(b)) - Number(isLab(a)) : 0) || soon(a.id) - soon(b.id)); // "the lab": the labs first
  return result(null, "none", 0, null, [...weak, ...ranked.filter((c) => !weak.includes(c))], false);
}

/** "SPAN 10213" when his Spanish class is 10203, "calc 3" when his calculus is Calculus I: the number right after
 *  the word that names the class is not this class's, so it is not the class he means. */
function otherNumber<C extends ClassLike>(p: Prepared<C>, w: string[]): boolean {
  const { words: own, level } = nameWords(p.c);
  return w.some((t, i) => {
    const n = numberOf(t);
    const prev = w[i - 1] ?? "";
    if (STOP.has(prev) || GENERIC_ITEM.has(prev)) return false; // "the 3", "geology lab 3"
    if (!n || t === "one" || n === p.num || own.includes(n) || /^(pages?|words?|points?|percent|problems?|questions?|minutes?|hours?|days?|weeks?|times?)$/.test(w[i + 1] ?? "")) return false;
    if (n.length < 4 ? !(level && n.length === 1) : n.length !== p.num.length) return false;
    return prev === p.subject || meansDept(prev, p.subject) || own.some((x) => partOf(prev, x));
  });
}

// ---------- a short answer to "which class?" ----------
/** Words that may sit beside a class name in an answer to "which class?". */
export const FILLER = new Set(["its", "it's", "it", "is", "for", "the", "my", "in", "on", "of", "and", "a", "class", "course", "content", "syllabus", "lab", "lecture", "one", "that", "i", "mean", "meant", "ok", "okay", "yeah", "yes", "um", "uh", "please", "thanks"]);
/** Request words: alone (no other word of the class beside them) they ask for something, they don't name a class. */
export const REQUEST = new Set(["quiz", "review", "study", "test", "exam", "homework", "grades", "notes", "lab"]);
/** More words that change nothing about which class is meant. */
const SMALL_TALK = new Set("hey milo so well like just think guess probably yep yup sure umm uhh hmm to or but this thats was with im talking about too would be duh lol professor prof".split(" "));
const isFiller = (t: string) => FILLER.has(t) || SMALL_TALK.has(t);
/** Words that ask for something, or start one: never (the start of) a class's name on their own. */
const ASKING = new Set([...REQUEST, ..."quizzes tests exams grade hw midterm final finals assignment assignments essay paper project discussion post professor teacher due today tomorrow now next last first practice problems open play read write show stop drop call check what when where who how why any all new his her him has had can see me real free".split(" ")]);
/** Short forms that are not the start of the word they stand for. */
const SHORT_FOR: Record<string, string> = { orgo: "organic", mgmt: "management", mktg: "marketing", acct: "accounting", behaviour: "behavior", beginner: "beginning", us: "american", govt: "government", biz: "business", pysch: "psychology" };
/** Words for a subject, his or not: with nothing else but these, a line that fits no class was meant as an answer. */
const SUBJECTS = new Set([...Object.keys(NICK), ...ABBREV, ..."french german italian latin greek chinese japanese arabic portuguese russian korean asl literature algebra geometry precalculus arithmetic art music dance theater theatre film drama design architecture nursing nutrition kinesiology engineering robotics programming coding business law government politics political science journalism advertising education humanities ethics logic culture genetics ecology environmental criminal justice health writing composition speech rhetoric ballet painting drawing ceramics pottery photography graphics ranching fashion".split(" ")]);
const SUBJECT_END = /^\w{2,}(ology|onomy|istry|graphy|sophy|nomics|matics|metry)$/;
/** Words that go with a subject: "world history", "gen chem", "intro to french". */
const WITH_SUBJECT = /^(gen|beg|beginning|beginner|inter|intermediate|elementary|elem|introductory|organic|inorganic|linear|discrete|international|sci|european|asian|us|financial|managerial|business)$/;
/** What voice-to-text may write for a short form. Too everyday to trust in a sentence: only tried when a whole answer
 *  to "which class?" names nothing as heard. */
const HEARD: Record<string, string> = { kem: "chem", kim: "chem", cam: "chem", kemistry: "chemistry", jen: "gen", gin: "gen", cream: "crim", grim: "crim", krim: "crim", justus: "justice", stacks: "stats", stets: "stats", icon: "econ", argo: "orgo", ergo: "orgo", camp: "comp", cow: "calc", cack: "calc", marco: "macro" };
const NUMERAL: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", won: "1", to: "2", too: "2" };
/** A number, said as a digit, a word or a roman numeral ("2", "two", "ii"); "" when it is not one for sure. */
const numberOf = (t: string) => (/^\d+$/.test(t) ? t : /^i{2,3}$|^iv$/.test(t) ? NUMERAL[t] : NUM_WORD[t] ? String(NUM_WORD[t]) : "");
/** The words of a class's whole name, in order, its numerals as digits; and its own small number (Calculus II: 2). */
function nameWords(c: ClassLike): { words: string[]; level: string } {
  const digits = (n: string) => words(n).map((t) => (t === "one" ? t : numberOf(t) || (t === "i" ? "1" : t)));
  return { words: digits(c.name), level: digits(c.short || c.name).find((t, i) => i > 0 && /^\d$/.test(t)) ?? "" };
}
/** Is the said word this word of a class's name: the word, a plain typo of it, or the start of it (3 letters or more)? */
function partOf(t: string, x: string): boolean {
  if (/^\d/.test(t) || /^\d/.test(x)) return t === x;
  const stem = SHORT_FOR[t] ?? (t.length > 3 ? t.replace(/s$/, "") : t);
  return t === x || (stem.length >= 3 && x.startsWith(stem)) || near(t, x, GENERIC_NAME.has(x));
}

/** A class with the words of its name read once, and its section numbers ("the 055 one"). */
type Named<C> = Prepared<C> & ReturnType<typeof nameWords> & { sections: Set<string> };
const readName = <C extends ClassLike>(c: C): Named<C> => ({ ...prepare(c), ...nameWords(c), sections: new Set(`${c.name} ${c.code ?? ""}`.match(/(?<!\d)\d{3}(?!\d)/g)) });

/** Do all these words name this class, and nothing else? In the name's own order ("gen chem", never "chem gen"),
 *  with filler between; a word for its department, its initials or its course number may stand anywhere. "whole":
 *  every word of its name was said. `dept` false: a lab that has its lecture beside it, where a word for the
 *  department ("geology") means the lecture. */
function namesOnly<C extends ClassLike>(p: Named<C>, w: string[], dept = true): "no" | "yes" | "whole" {
  const { words: own, level, sections } = p;
  const said = new Set<number>();
  let at = 0; // the place in the name reached so far
  let named = false;
  let after = false; // the word before this one was part of the name
  const take = (t: string, k: number) => {
    said.add(k);
    at = k;
    after = true;
    if (!ASKING.has(t) && !isFiller(t) && !/^\d{1,2}$/.test(t)) named = true;
  };
  const find = (t: string) => own.findIndex((x, k) => k >= at && partOf(t, x));
  for (let i = 0; i < w.length; i++) {
    const t = w[i];
    // "calc one", "calculus I", "comp to": a number only as the last thing said, right after the name
    const last = w.slice(i + 1).every((x) => isFiller(x) && !/^(mean|meant|think|guess|the|its)$/.test(x));
    const soft = after && last && (t === "one" || t === "i" || t === "to" || t === "too" || t === "won") ? NUMERAL[t] ?? "1" : "";
    const n = soft || (t === "one" ? "" : numberOf(t));
    if (n) {
      if (!said.size && /^[a-z]/.test(t) && w[i - 1] === "the") continue; // "the two geology ones"
      if (sections.has(n)) {
        named = after = true;
        continue;
      }
      const k = n === p.num ? -1 : own.indexOf(n, at);
      if (n === p.num) named = after = true;
      else if (k >= 0) take(n, k);
      else if (!soft || !isFiller(t) || (level && !(t === "one" && i === w.length - 1 && w.includes("the")))) return "no"; // ("the calc one" is no number)
      continue;
    }
    // one word heard as two: "pre calc", "in query", "comp sci" for his COSC class
    const pair = t.length > 1 && w[i + 1] && !numberOf(w[i + 1]) ? t + w[i + 1] : "";
    const start = pair.length >= 6 ? own.findIndex((x, j) => j >= at && x.startsWith(pair)) : -1;
    const k = isFiller(t) || start >= 0 ? -1 : find(t);
    if (k >= 0) {
      take(t, k);
      continue;
    }
    const two = start >= 0 || pair.length < 6 ? start : find(pair);
    if (two >= 0 || (dept && NICK[pair]?.includes(p.subject.toUpperCase()))) {
      if (two >= 0) take(pair, two);
      named = after = true;
      i++;
      continue;
    }
    const elsewhere = own.some((x) => partOf(t, x));
    const initials = t.length >= 2 && t.length <= 4 && !NOT_INITIALS.has(t) && p.initials.includes(t);
    if (dept && !elsewhere && (t === p.subject || meansDept(t, p.subject) || initials)) named = after = true;
    else if (isFiller(t)) after = false;
    else return "no";
  }
  return !named ? "no" : p.sig.every((x) => [...said].some((k) => own[k] === x)) ? "whole" : "yes";
}

/** What a line said right after "which class?" is: one of his classes; a miss (an answer, but it fits none of them,
 *  or two: `options`); open (nothing said yet, or taken back); or something else altogether. */
export type ClassAnswer<C> = { kind: "class"; course: C } | { kind: "miss"; options: C[] } | { kind: "open" } | { kind: "other" };
export function classAnswer<C extends ClassLike>(said: string, courses: C[]): ClassAnswer<C> {
  const w = words(said.slice(0, MAX_CHARS).replace(/thank you/gi, "thanks").replace(/\bone oh? one\b(?! (oh?|zero|one|two|three|four|five|six|seven|eight|nine)\b)/gi, "101").replace(/^\W*oh\b(?!\W*(yeah|bee?)\b)/i, " "));
  const as = readAnswer(w, courses);
  if (as.kind === "class" || as.kind === "open" || (as.kind === "miss" && as.options.length) || !w.some((t) => HEARD[t])) return as;
  const heard = readAnswer(w.map((t) => HEARD[t] ?? t), courses);
  return heard.kind === "class" || heard.kind === "miss" ? heard : as;
}
function readAnswer<C extends ClassLike>(w: string[], courses: C[]): ClassAnswer<C> {
  const prepared = courses.map(readName);
  const read = (w: string[]): ClassAnswer<C> => {
    if (w.every(isFiller)) return w.length ? { kind: "open" } : { kind: "other" };
    // a class and its lab: the lab only when he says so
    const lab = w.includes("lab");
    const lecture = (p: Named<C>) => prepared.some((q) => !q.isLab && !!q.num && q.num === p.num && q.subject === p.subject);
    let fits = prepared.map((p) => ({ p, how: namesOnly(p, w, lab || !p.isLab || !lecture(p)) })).filter((x) => x.how !== "no");
    if (fits.some((x) => x.p.isLab === lab)) fits = fits.filter((x) => x.p.isLab === lab);
    const whole = fits.filter((x) => x.how === "whole");
    if (whole.length === 1) fits = whole;
    const one = fits[0]?.p;
    // (two sections of one course are one choice)
    if (one && fits.every(({ p }) => p === one || (p.base === one.base && p.subject === one.subject && p.num === one.num))) return { kind: "class", course: one.c };
    if (fits.length) return { kind: "miss", options: fits.map((x) => x.p.c) };
    const two = split(w);
    if (two) return { kind: "miss", options: two };
    // an answer all the same? "french", "calc 3", "MATH 10534", "for robotics", "the pottery class"
    const rest = w.filter((t) => !isFiller(t));
    const subject = (t: string) => SUBJECTS.has(t) || SUBJECT_END.test(t) || /^\d{4,5}$/.test(t) || prepared.some((p) => t === p.subject || p.sig.some((x) => partOf(t, x)));
    if (rest.some((t) => ASKING.has(t))) return { kind: "other" };
    const framed = rest.length <= 2 && (/\bfor( the| my)? \w+( \w+)?$/.test(w.join(" ")) || (/^(the|my)$/.test(w.find((t) => !isFiller(t) || t === "the" || t === "my")!) && /^(class|course)$/.test(w[w.length - 1])));
    return framed || (rest.some(subject) && rest.every((t) => subject(t) || numberOf(t) || GENERIC_NAME.has(t) || WITH_SUBJECT.test(t))) ? { kind: "miss", options: [] } : { kind: "other" };
  };
  /** Two different classes, one after the other ("stats and geology"). */
  const split = (w: string[]): [C, C] | null => {
    for (let k = 1; k < w.length; k++) {
      if (numberOf(w[k])) continue; // a number belongs to the word before it
      const a = prepared.filter((p) => namesOnly(p, w.slice(0, k)) !== "no");
      const b = a.length === 1 ? prepared.filter((p) => namesOnly(p, w.slice(k)) !== "no") : [];
      if (b.length === 1 && a[0] !== b[0]) return [a[0].c, b[0].c];
    }
    return null;
  };
  // the class he ends on: "geology, no wait, stats", "i meant stats", "stats, not geology", "not geology, stats"
  const parts: { w: string[]; not: boolean }[] = [{ w: [], not: false }];
  let back = false; // the last thing said takes it back
  for (let i = 0; i < w.length; i++) {
    const meant = w[i] === "i" && /^(meant|mean)$/.test(w[i + 1] ?? "");
    if (meant || /^(no|nope|nah|wait|actually|sorry|oops|rather)$/.test(w[i])) {
      back = /^(no|nope|nah|wait)$/.test(w[i]) || (back && !parts[parts.length - 1].w.length);
      if (parts[parts.length - 1].w.length) parts.push({ w: [], not: false });
      if (meant) i++;
    } else if (/^(not|isnt)$/.test(w[i])) parts.push({ w: [], not: true });
    else parts[parts.length - 1].w.push(w[i]);
  }
  const said2 = parts.filter((p) => p.w.length);
  const reads = said2.map((p) => read(p.w));
  if (reads.some((r) => r.kind === "other")) return { kind: "other" };
  if (!parts[parts.length - 1].w.length && back) return { kind: "open" };
  if (parts.some((p) => p.not && p.w.join(" ") === "it")) return { kind: "miss", options: [] }; // "psych isn't it"
  for (let i = said2.length - 1; i >= 0; i--) {
    if (!said2[i].not) {
      if (reads[i].kind !== "open") return reads[i];
    } else if (reads[i].kind === "miss" && i === said2.length - 1) {
      // "not calc 1, comp 2" ends on comp 2; "not psych or chem" turns both down
      const two = said2[i].w.some((t) => /^(or|nor|and)$/.test(t)) ? null : split(said2[i].w);
      if (two) return { kind: "class", course: two[1] };
    }
  }
  return said2.some((p) => p.not) ? { kind: "miss", options: [] } : said2.length || back ? { kind: "open" } : { kind: "other" };
}

// ---------- conversation memory ----------
/** The class (and assignment) just talked about, kept for 20 minutes. One per Milo (main process), so typed and
 *  spoken follow-ups both keep it. */
export function classMemory(ttl = 20 * 60e3) {
  let last: { id: ClassId; item: string | null; at: number } | null = null;
  return {
    note(id: ClassId | null | undefined, item: string | null = null, at = Date.now()) {
      if (id == null) return;
      last = { id, item, at };
    },
    context(at = Date.now()): ClassContext {
      if (!last || at - last.at > ttl) return {};
      return last.item ? { recentCourseId: last.id, recentItem: last.item } : { recentCourseId: last.id };
    },
    forget() {
      last = null;
    },
  };
}

// ---------- an open draft ----------
export type OpenDraft = { courseId: ClassId; topicId: number; topicName: string };
/** The discussion draft on screen: forgotten 20 minutes after it was made, when it's posted, or when the card
 *  closes. Only a real follow-up ("make it shorter") leans on it; a fresh ask goes by the page and recent class. */
export function draftHolder<T extends OpenDraft = OpenDraft>(ttl = 20 * 60e3) {
  let d: (T & { at: number }) | null = null;
  return {
    set(x: T, at = Date.now()) {
      d = { ...x, at };
    },
    get(at = Date.now()): T | null {
      return d && at - d.at <= ttl ? d : null;
    },
    clear() {
      d = null;
    },
    /** The context for resolving a class: the draft only for a follow-up, plus whatever else is in play. */
    context(followUp: boolean, at = Date.now(), extra: ClassContext = {}): ClassContext {
      const live = d && at - d.at <= ttl ? d : null;
      return followUp && live ? { ...extra, draftCourseId: live.courseId, draftItem: live.topicName } : extra;
    },
  };
}

/** Does a follow-up on an open draft switch to another class? Only by its code or its whole name ("do it for
 *  writing as inquiry instead"): a word like "math" or "the writing" in an edit is about the draft. */
export function namesOtherClassIn(said: string, courses: ClassLike[], draftCourseId: ClassId): boolean {
  const r = resolveClass(said, courses);
  return r.strong && !sameId(r.course!.id, draftCourseId);
}

// ---------- follow-ups on an open draft ----------
const DRAFT_OBJ = String.raw`(?:it|this|that|the (?:draft|post|reply|replies|response|responses|ending|end|intro|opening|conclusion|last part|first part|wording|grammar|tone|writing|brackets?|blanks?|\w+ (?:part|section|paragraph|sentence|example))|my (?:draft|post|reply|replies|response|writing))`;
/** Things that act on the draft on screen. */
const EDIT: RegExp[] = [
  new RegExp(String.raw`\b(?:shorten|lengthen|expand|trim|tighten|rewrite|re-?write|redo|reword|fix|finish|complete|change|edit|tweak|polish|clean up|tone down|cut)\s+${DRAFT_OBJ}\b`),
  /\bwrite (?:it|this|that) (?:out|again|over|like|as if|without)\b/, // "write it out like i actually picked a source"
  /\bmy (?:source|article|example) (?:is|was|would be)\b/, // details to fill the draft's [brackets] with
  new RegExp(String.raw`\bmake\s+${DRAFT_OBJ}\b.*\b(?:shorter|longer|simpler|clearer|better|casual|formal|friendlier|wordy|stiff|personal|detailed|sound)\b`),
  /\b(?:add|include|write|put in|fill in|fill)\s+(?:the |my |a |an |some |more )?(?:replies|reply|responses?|brackets?|blanks?|sources?|citations?|quotes?|(?:\w+ )?examples?)\b/,
  /\b(?:sound(?:s)?(?: more)? like me|in my (?:own )?voice|too (?:long|short|formal|stiff|wordy|casual|robotic)|less wordy|got cut(?: off)?|cut off|is cut off)\b/,
  /^(?:shorter|longer|simpler|more casual|less formal|more formal|less wordy|make it (?:shorter|longer|simpler|better|more casual|less formal))\b/,
];
/** Not about the draft: a paper/doc/homework, the calendar, a new week or topic, a question to Milo. */
const NOT_DRAFT = /\b(?:essay|paper|doc|document|homework|hw|calendar|reminder|remind|wifi|profile|settings|voice|tell me|explain|what'?s|what is)\b|\b(?:week|module|unit|chapter)\s*\d+/;
/** A change to the draft that's open ("make it shorter", "finish the last part", "add the replies"), not a new
 *  request. Posting, submitting or sending is never an edit: the student presses Post themselves. */
export function followsUpDraft(text: string): boolean {
  const t = text.toLowerCase().replace(/[’']/g, "'").slice(0, MAX_CHARS);
  if (ASKS_TO_POST.test(t) || NOT_DRAFT.test(t)) return false;
  return EDIT.some((re) => re.test(t));
}
/** A request to post/submit/send (a verb), not "the main post" (a noun). */
const ASKS_TO_POST = /^\s*(post|submit|send)\b|\b(post|submit|send|turn)\s+(it|this|that|the|them|my|mine|for me|in)\b|\b(can you|can u|could you|just|go ahead and|please|pls|and)\s+(post|submit|send|turn in)\b/i;

/** A question that leans on the class just talked about: it points at one thing ("when is it due", "whats my
 *  grade", "and the quiz?"). Anything else ("how am I doing", "any quizzes?", "what's missing") is about every class. */
export function leansOnContext(ask: string): boolean {
  const t = ask.toLowerCase().replace(/[’']/g, "'");
  if (/\b(all|every|each|everything|anything|classes|courses|other class|worst|best|lowest|highest|gpa|missing)\b/.test(t)) return false;
  return /\b(it|that|this(?! (?:week|weekend|month|semester|term|year))|the (?:quiz|test|exam|midterm|final|grade|assignment|essay|lab|discussion|post|homework|paper|project|reading|syllabus|class|course|professor|teacher|due date|rubric)|my (?:grade|score|average))\b/.test(t);
}
