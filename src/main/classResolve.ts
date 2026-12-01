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
};

const SURE = 40; // a score this high names a class on its own

// ---------- words ----------
const STOP = new Set("a an and the of to in on at for as is it its i im me my mine we us our you your he she they them this that these those with from by be am are was were do does did done can could would should will just so or not no yes ok okay pls please u ur rn lol hey hi milo what whats when where which who why how about into up out get got need want help like one ones thing stuff some any all".split(" "));
/** Words in course names that people also say for other reasons: weak on their own. */
const GENERIC_NAME = new Set("understanding general introduction intro principles fundamentals foundations topics survey analysis writing reading world life modern elementary advanced honors seminar special studies".split(" "));
/** Words in assignment titles that don't say which one (they only break ties). */
const GENERIC_ITEM = new Set("lab labs report reports quiz quizzes homework hw written assignment assignments discussion discussions post posts essay essays project projects worksheet notes week weeks chapter ch module unit exam test review practice draft final reading readings paper part entries entry journal reflection reflections research participation credits handout data sheet due today tomorrow".split(" "));
// Plural or not, these two still say which ("the reflection one"): keep them as tie-breakers AND identifiers.
const ITEM_IDENT_TOO = new Set(["reflection", "reflections", "journal"]);
/** Subjects a student may name that aren't one of their classes: matched exactly, never "fixed" into one that is. */
const OTHER_SUBJECTS = new Set("biology bio chemistry chem physics history economics econ sociology philosophy physiology anatomy astronomy spanish french german theology religion music art marketing finance accounting nursing nutrition kinesiology government".split(" "));
/** Common words that start like a department code ("manage" is not MANA). */
const NOT_SUBJECT = new Set("manage manages managed manager managers managing manageable".split(" "));
/** 2 to 4 letter words that are never initials. */
const NOT_INITIALS = new Set("is it in on at as an am be by do go he if me my no of oh ok or so to up us we hi ya yo im id rn lol pls idk tho the and but for you can".split(" "));
/** Department nicknames -> the code they mean. */
const NICK: Record<string, string[]> = {
  geo: ["GEOL"], geology: ["GEOL"], geol: ["GEOL"],
  psych: ["PSYC", "PSY"], psychology: ["PSYC", "PSY"], psy: ["PSYC", "PSY"],
  english: ["ENGL"], eng: ["ENGL"], engl: ["ENGL"],
  math: ["MATH"], maths: ["MATH"], mathematics: ["MATH"],
  management: ["MANA", "MGMT"],
  bio: ["BIOL"], biology: ["BIOL"], chem: ["CHEM"], chemistry: ["CHEM"], physics: ["PHYS"],
  econ: ["ECON"], economics: ["ECON"], history: ["HIST"], stats: ["STAT"], statistics: ["STAT"],
  crim: ["CRJU"], philosophy: ["PHIL"], religion: ["RELI"], spanish: ["SPAN"], accounting: ["ACCT"], marketing: ["MARK"], finance: ["FINA"],
};
/** What voice-to-text writes for a class word. */
const VOICE: [RegExp, string][] = [
  [/\b(sike|syke|sych|psyche|psychs)\b/g, "psych"],
  [/\b(calk|kalk|calque)\b/g, "calc"],
  [/\boh bee\b/g, "ob"],
  [/\binglish\b/g, "english"],
];
const NUM_WORD: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
const DIGIT_WORD: Record<string, string> = { zero: "0", oh: "0", o: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9" };
const KIND_WORDS = "week|lab|quiz|chapter|ch|essay|homework|hw|module|unit|exam|test|journal|entry|entries|case|analysis|project|reflection|assignment|part";
const SYN: Record<string, string> = { hw: "homework", ch: "chapter", entry: "entries" };

/** Lowercase words, with voice fixes, numbers spoken as words turned into digits, and "engl10803" split. */
export function words(said: string): string[] {
  let t = ` ${said.toLowerCase().replace(/[’']/g, "")} `;
  t = t.replace(/[^a-z0-9]+/g, " ");
  t = t.replace(/([a-z])(\d)/g, "$1 $2").replace(/(\d)([a-z])/g, "$1 $2");
  for (const [re, to] of VOICE) t = t.replace(re, to);
  // "lab four", "week thirteen" -> "lab 4", "week 13"
  t = t.replace(new RegExp(`\\b(${KIND_WORDS}) (${Object.keys(NUM_WORD).join("|")})\\b`, "g"), (_m, k: string, n: string) => `${k} ${NUM_WORD[n]}`);
  let w = t.trim().split(/\s+/).filter(Boolean);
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
/** A typo or mishearing of `target`? Short words must be exact; generic ones get one slip, real names two. */
function near(tok: string, target: string, generic: boolean): boolean {
  if (tok === target || singular(tok) === singular(target)) return true;
  if (OTHER_SUBJECTS.has(tok) || tok.length < 5 || target.length < 5) return false;
  const allow = !generic && target.length >= 7 ? 2 : 1;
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

const CUE_BEFORE = new Set(["my", "the", "for", "in", "of"]);
const CUE_AFTER = new Set(["class", "course", "one", "lab", "homework", "hw", "grade", "quiz", "discussion", "post", "assignment", "stuff"]);

/** How strongly the words name this class (0 = not at all). */
function scoreClass<C extends ClassLike>(p: Prepared<C>, w: string[]): { score: number; how: How } {
  let best = 0;
  let how: How = "named";
  const bump = (s: number, h: How = "named") => {
    if (s > best) (best = s), (how = h);
  };
  // codes: "engl 10803", "10803", "engl"
  for (let i = 0; i < w.length; i++) {
    if (p.num && w[i] === p.num) bump(p.subject && w[i - 1] === p.subject ? 100 : 95, "code");
    if (p.subject && w[i] === p.subject) bump(60, "code");
  }
  // department nicknames and words: "geology", "psych", "management", "englsh"
  for (const t of w) {
    const nick = NICK[t] ?? Object.entries(NICK).find(([k]) => !OTHER_SUBJECTS.has(t) && k.length >= 6 && near(t, k, false))?.[1];
    if (nick && p.subject && nick.some((s) => s.toLowerCase() === p.subject)) bump(60);
    else if (p.subject.length >= 3 && t.length > p.subject.length && t.startsWith(p.subject) && !NOT_SUBJECT.has(t) && !OTHER_SUBJECTS.has(t)) bump(60);
    // "stats" -> STAT
    else if (p.subject.length >= 3 && singular(t) === p.subject) bump(60);
  }
  // the name: every word, some words, one word (with typos, short forms like "calc", and "in query" -> inquiry)
  const hit = new Set<string>();
  let cue = false;
  for (const name of p.sig) {
    const generic = GENERIC_NAME.has(name);
    for (let i = 0; i < w.length; i++) {
      const t = w[i];
      const pair = i + 1 < w.length ? t + w[i + 1] : "";
      if (STOP.has(t)) {
        // "in query" -> inquiry: a stop word can still start a misheard word
        if (pair.length >= 6 && !generic && near(pair, name, true)) {
          hit.add(name);
          break;
        }
        continue;
      }
      const prefix = !generic && singular(t).length >= 4 && name.startsWith(singular(t)); // "calc", "psych", "stat"
      const shortPrefix = !generic && t.length === 3 && name.startsWith(t) && !NICK[t]; // "org" (only with another word of the name)
      const nickPrefix = !generic && t.length === 3 && !!NICK[t] && name.startsWith(t); // "bio" -> Biology, "geo" -> Geology
      if (near(t, name, generic) || prefix || nickPrefix || (pair.length >= 6 && near(pair, name, generic)) || (shortPrefix && p.sig.length > 1)) {
        if (shortPrefix && !prefix && !near(t, name, generic)) hit.add(`~${name}`);
        else hit.add(name);
        if (CUE_BEFORE.has(w[i - 1] ?? "") || CUE_AFTER.has(w[i + 1] ?? "")) cue = true;
        break;
      }
    }
  }
  const real = [...hit].filter((h) => !h.startsWith("~"));
  const all = new Set([...hit].map((h) => h.replace(/^~/, "")));
  if (p.sig.length && all.size === p.sig.length && real.length >= 1) bump(p.sig.length >= 2 ? 100 : 60);
  else if (all.size >= 2 && real.length >= 1) bump(80);
  else if (real.length === 1) bump(GENERIC_NAME.has(real[0]) ? 25 + (cue ? 20 : 0) : 50);
  // initials: "OB" -> Organizational Behavior
  if (p.sig.length >= 2)
    for (const t of w) if (t.length >= 2 && t.length <= 4 && !NOT_INITIALS.has(t) && (t === p.initials || (p.sig.length >= 3 && p.initials.startsWith(t)))) bump(60);
  return { score: best, how };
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
    return { p, score, how: named.score >= fromItem ? named.how : ("item" as How), item: bestItem?.it ?? null };
  });
  rows.sort((a, b) => b.score - a.score);
  // a class and its own lab (same department and number, or the same name) are one choice, not two
  const twins = (a: (typeof rows)[number], b: (typeof rows)[number]) => a.p.base === b.p.base || (!!a.p.num && a.p.subject === b.p.subject && a.p.num === b.p.num);
  const top = rows[0];
  const rivals = top ? rows.slice(1).filter((r) => r.score >= SURE && r.score >= top.score * 0.7 && !twins(top, r)) : [];
  const ctxItem = (id: ClassId, title: string | null | undefined): ItemLike | null => (title ? items.find((x) => x.title === title && sameId(x.courseId, id)) ?? { title, courseId: id } : null);
  const result = (course: C | null, how: How, confidence: number, item: ItemLike | null, options: C[], ambiguous = false): ClassResolution<C> => ({
    course,
    how,
    confidence,
    item,
    ambiguous,
    options: options.slice(0, 3),
    ask: course ? null : askFor(options.slice(0, 3)),
  });

  if (top && top.score >= SURE && rivals.length) {
    return result(null, "none", 0, null, [top, ...rivals].map((r) => r.p.c), true);
  }
  if (top && top.score >= SURE) {
    const conf = top.how === "item" ? 0.8 : top.score >= 90 ? 0.95 : top.score >= 60 ? 0.9 : 0.75;
    // a draft or recent item in the same class counts when nothing else was named
    const item = top.item ?? (sameId(ctx.draftCourseId, top.p.c.id) ? ctxItem(top.p.c.id, ctx.draftItem) : sameId(ctx.recentCourseId, top.p.c.id) ? ctxItem(top.p.c.id, ctx.recentItem) : null);
    return result(top.p.c, top.how, conf, item, [top.p.c]);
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
  const ranked = [...pool].sort((a, b) => soon(a.id) - soon(b.id));
  return result(null, "none", 0, null, [...weak, ...ranked.filter((c) => !weak.includes(c))], false);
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

// ---------- follow-ups on an open draft ----------
const EDIT = /\b(shorter|longer|shorten|lengthen|expand|trim|change|rewrite|re-?write|redo|reword|fix|add|finish|complete|continue|keep going|cut ?off|got cut|fill(?: in)?|brackets?|replies|reply to|respond to|more|less|casual|formal|simpler|tone|sound|like me|again)\b/i;
/** A change to the draft that's open ("make it shorter", "finish the last part", "add the replies"), not a new
 *  request. Posting, submitting or sending is never an edit: the student presses Post themselves. */
export function followsUpDraft(text: string): boolean {
  return EDIT.test(text) && !ASKS_TO_POST.test(text);
}
/** A request to post/submit/send (a verb), not "the main post" (a noun). */
const ASKS_TO_POST = /^\s*(post|submit|send)\b|\b(post|submit|send|turn)\s+(it|this|that|the|them|my|mine|for me|in)\b|\b(can you|can u|could you|just|go ahead and|please|pls|and)\s+(post|submit|send|turn in)\b/i;

/** A question that can lean on the class just talked about ("when is it due", "whats my grade"), not one about
 *  every class ("whats due this week", "my worst class"). */
export function leansOnContext(ask: string): boolean {
  const t = ask.toLowerCase();
  if (/\b(all|every|each|classes|courses|other class|worst|best|lowest|highest|gpa|average across)\b/.test(t)) return false;
  if (/\b(what'?s|whats|what is|anything|everything|what do i have|what have i got)\b.*\b(due|coming up|left)\b/.test(t) && !/\b(it|that|this)\b/.test(t)) return false;
  if (/\b(this week|next week|today|tonight|tomorrow)\b/.test(t) && !/\b(it|that|this one)\b/.test(t)) return false;
  return true;
}
