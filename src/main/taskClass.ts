// Which class a Kit task is for, decided ONCE per task. Pure (no Electron, no D2L, no AI): unit tested in
// tests/taskClass.test.ts.
//
// Dec 4 2026: with a CH08 statistics homework on screen, "make flashcards on this" was filed under American
// Writers, and the quiz that followed flipped between two classes. Two causes: (1) with no class named, the Kit fell
// back to whichever class tab was on, never looking at the screen; (2) every Kit call re-resolved the class from its
// own first argument, so `kit:mark "Confidence interval formula"` named stats while `kit:mark "Margin of error
// formula"` fell back to the open tab.
//
// The order, once per task:
//   1. a class the student named in the request
//   2. what's on screen: the D2L course open, the page / window title against class names and codes, and the
//      topic of the request and the page against each class's subject
//   3. the class of the last task in this session, if it's under 20 minutes old
//   4. otherwise ask, naming two or three
// A guess under SAVE_MIN is never used for saving. Every later step of the task (mark, mastery, save, notes, quiz)
// reads the pinned class: steps never resolve a class themselves.
import { resolveClass } from "./classResolve";

export type TaskSubject = "math" | "stats" | "science" | "english" | "history" | "language" | "cs" | "business" | "arts" | "other";
export type TaskClass = { id: string; name: string; code: string; subject: TaskSubject; color?: string };
export type How = "named" | "card" | "screen-course" | "screen-title" | "topic" | "screen-topic" | "recent" | "only" | "tab" | "none";
/** A note in their own words ("make a note to call the bank"), not one about what is on the screen. (pure) */
const POINTS =
  /\b(?:on|from|about|of|for|out of|with) (?:this|that|these|those)\b(?! (?:week|weekend|month|semester|year|morning|afternoon|evening)\b)|\b(?:save|turn|put|file|keep|copy|write|note|add) (?:this|these|it)\b(?! (?:week|weekend|month|semester|year|morning|afternoon|evening)\b)|\b(?:save|turn|put|file|keep|copy) that\b|\b(?:take|make|write|get|give me)(?: me)?(?: some| good| quick| study| class)* notes\b(?! (?:that|saying|to self)\b)|\bwhat(?:'s| is| i'?m| i am| he| she| they| we)\b|\b(?:my|the|this|these|his|her) (?:page|screen|slides?|lecture|readings?|chapter|article|video|pdf|section|problem)\b|\bstudy guide\b|\bsummar/i;
/** Where the note itself begins: "make a note to ...", "write down that ...", "note to self: ...". What it says is never read. */
const NOTE_HEAD = /^.*?(?:\bnotes?(?: down)?(?: for (?:me|myself))?(?: that says| saying| that| to self| to|:)|\b(?:write|jot)(?: it)? down(?: that|:)?(?! (?:this|that|these|those)\b)|\bremember (?:that|to))[\s:,]/i;
export const plainNote = (said: string) => {
  const head = said.match(NOTE_HEAD)?.[0];
  // ("make notes that cover this page": more than one note is study notes, whatever follows)
  return !POINTS.test(head && !/\bnotes\b/i.test(head) ? head.replace(/\b(?:that|to)[\s:,]*$/i, "") : said);
};
export type ClassAsk = { question: string; options: TaskClass[] };
export type Decision = {
  classId: string | null;
  how: How;
  /** 0..1. Under SAVE_MIN it is never used for saving: `ask` is set instead. */
  confidence: number;
  ask: ClassAsk | null;
  /** A soft task left unfiled: the classes for its one-tap "File it under..." chip, likeliest first. */
  suggest?: TaskClass[];
  /** What decided it, for the log (names only). */
  why: string;
};
export type ScreenHints = {
  /** The class whose D2L course (or assignment) is open, already matched to one of the student's classes. */
  courseClassId?: string | null;
  /** Real titles only: the browser tab's, or the front window's (a PDF or Word file's name). A class's code or
   *  whole name in one of these confirms the class. */
  titles?: string[];
  /** Milo's own words about the screen (his one-line description, the doc he last talked about). Never enough to
   *  save on: they only pick who is first on the card. */
  hints?: string[];
  /** The page's own text, when the app already has it. */
  text?: string;
};

/** The least sure Milo may be and still file something under a class. */
export const SAVE_MIN = 0.6;
export const RECENT_MS = 20 * 60e3;

/** A subject said by name ("a stats homework", "my bio lab"). */
const SUBJECT_NAMES: Record<Exclude<TaskSubject, "other">, RegExp> = {
  stats: /\b(stats?|statistics|statistical|probability|biostat\w*)\b/i,
  math: /\b(math|maths|mathematics|calc|calculus|algebra|trig|trigonometry|geometry|precalc\w*)\b/i,
  science: /\b(bio|biology|chem|chemistry|physics|anatomy|geology|astronomy|neuroscience)\b/i,
  english: /\b(english|composition|literature|rhetoric|poetry)\b/i,
  history: /\b(history|government|poli ?sci|political science|civics|theology|philosophy|criminal justice|sociology)\b/i,
  language: /\b(spanish|french|german|italian|chinese|mandarin|japanese|latin|arabic|portuguese)\b/i,
  cs: /\b(computer science|comp ?sci|programming|python|javascript)\b/i,
  business: /\b(economics|econ|accounting|finance|marketing|supply chain)\b/i,
  arts: /\b(art history|music theory|theat(?:er|re)|film studies)\b/i,
};
/** Topics that belong to one subject ("confidence intervals" is statistics, whatever class tab is on). */
const TOPICS: Record<Exclude<TaskSubject, "other">, RegExp> = {
  stats: /\b(z[- ]?scores?|t[- ]?tests?|p[- ]?values?|standard deviations?|standard errors?|variance|regression|correlation|normal (?:curve|distribution)|confidence intervals?|margin of error|point estimates?|hypothesis test(?:s|ing)?|null hypothes[ie]s|sampling distributions?|sample proportions?|binomial|chi[- ]?square|anova|percentiles?|box ?plots?|histograms?|critical values?)\b/gi,
  math: /\b(derivatives?|integrals?|antiderivatives?|polynomials?|quadratic|logarithms?|matrices|matrix|eigenvalues?|sine|cosine|tangent lines?|chain rule|riemann)\b/gi,
  science: /\b(enzymes?|dna|rna|mitosis|meiosis|photosynthesis|molecules?|stoichiometry|plate tectonics|igneous|sedimentary|metamorphic|minerals?|newton'?s laws?|velocity|acceleration|ecosystems?|organelles?|covalent|periodic table)\b/gi,
  english: /\b(thesis statements?|metaphors?|symbolism|narrators?|poems?|novels?|mla|rhetorical|literary devices?|stanzas?|protagonists?|short stor(?:y|ies)|transcendentalis[mt]s?)\b/gi,
  history: /\b(civil war|constitution|amendments?|treaty|world war|cold war|supreme court|federalism|reconstruction|due process|felon(?:y|ies)|misdemeanors?|corrections system)\b/gi,
  language: /\b(conjugat\w+|preterite|subjunctive|vocabulario)\b/gi,
  cs: /\b(recursion|big[- ]?o|linked lists?|binary search|data structures?|pseudocode)\b/gi,
  business: /\b(supply and demand|elasticity|gdp|inflation|break[- ]even|balance sheets?|marketing mix|opportunity cost|organizational (?:behavior|culture)|leadership styles?)\b/gi,
  arts: /\b(chiaroscuro|impressionis[mt]s?|baroque|counterpoint)\b/gi,
};
const SUBJECTS = Object.keys(TOPICS) as Exclude<TaskSubject, "other">[];
/** Subjects close enough that one's material in the other's class is not a contradiction. */
const KIN: Partial<Record<TaskSubject, TaskSubject[]>> = { math: ["stats"], stats: ["math"] };

/** The one subject a piece of text is clearly about, or null when it names none or more than one. Short text (a
 *  title, a request) needs one hit; long text (a page) needs two, and twice as many as the runner-up. (pure) */
export function subjectIn(text: string, long = false): Exclude<TaskSubject, "other"> | null {
  const t = String(text ?? "").slice(0, 12000);
  if (!t.trim()) return null;
  const scored = SUBJECTS.map((s) => {
    const topics = new Set((t.match(TOPICS[s]) ?? []).map((x) => x.toLowerCase())).size;
    return { s, n: topics + (SUBJECT_NAMES[s].test(t) ? 2 : 0) };
  })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  if (!scored.length) return null;
  const [top, next] = scored;
  if (long ? top.n < 2 || (next && top.n < next.n * 2) : next && top.n === next.n) return null;
  return top.s;
}

const asResolvable = (k: TaskClass) => ({ id: k.id, name: k.name, short: k.name, code: k.code, subject: (k.code.match(/^\s*([A-Za-z]{2,5})\s*-?\s*\d/) ?? [])[1] ?? "", k });
const label = (k: TaskClass) => k.name;
/** "Which class is this for: Stats or American Writers?" (pure) */
export function classQuestion(options: TaskClass[]): string {
  const n = options.slice(0, 3).map(label);
  if (n.length <= 1) return n.length ? `Is this for ${n[0]}?` : "Which class is this for?";
  return `Which class is this for: ${n.slice(0, -1).join(", ")} or ${n[n.length - 1]}?`;
}

/** Decide the class for one task. `recentClassId`: the last task's class, only if it is still fresh. (pure) */
export function decideClass(q: { said: string; classes: TaskClass[]; screen?: ScreenHints; recentClassId?: string | null; soft?: boolean; /** a note they dictate: with no class in its words it is a General one, never a question or a guess */ general?: boolean }): Decision {
  const classes = q.classes;
  const said = String(q.said ?? "");
  const byId = (id: string | null | undefined) => (id ? classes.find((c) => c.id === id) ?? null : null);
  const ofSubject = (s: TaskSubject | null) => (s ? classes.filter((c) => c.subject === s) : []);
  const ask = (options: TaskClass[], why: string, question?: string): Decision => {
    const rest = classes.filter((c) => !options.includes(c));
    const opts = [...options, ...rest].slice(0, 3);
    // a soft task (a drawing, a table, a plan, a follow-up on a lesson) is never held up by a question: it stays
    // unfiled, with the likeliest classes for a one-tap chip
    if (q.soft) return { classId: null, how: "none", confidence: 0, ask: null, suggest: opts, why };
    return { classId: null, how: "none", confidence: 0, ask: { question: question ?? classQuestion(opts), options: opts }, why };
  };
  // a guess under SAVE_MIN is never used for saving: it only puts that class first on the card
  const got = (c: TaskClass, how: How, confidence: number, why: string): Decision => (confidence < SAVE_MIN ? ask([c], `${why} (too weak to save on)`) : { classId: c.id, how, confidence, ask: null, why });
  const s = q.screen ?? {};
  const screenSubject = subjectIn([...(s.titles ?? []), ...(s.hints ?? [])].join(" . ")) ?? subjectIn(s.text ?? "", true);
  if (!classes.length) return { classId: null, how: "none", confidence: 0, ask: null, why: "no classes" };

  // 1. a class the student named
  const named = resolveClass(said, classes.map(asResolvable));
  if (named.course) {
    const k = named.course.k;
    // "make flashcards for English on this" with statistics on screen: confirm once. Only when the words point at
    // the screen and the screen is clearly another subject; otherwise the named class wins, no question.
    const clash = screenSubject && k.subject !== "other" && screenSubject !== k.subject && !KIN[k.subject]?.includes(screenSubject) && /\b(this|that|these|those)\b/i.test(said) && !q.soft;
    if (clash) return ask([k, ...ofSubject(screenSubject)].slice(0, 3), `named ${k.name}, screen is ${screenSubject}`, `This looks like ${screenSubject === "cs" ? "computer science" : screenSubject}. File it under ${label(k)} anyway?`);
    return got(k, "named", named.confidence, `named (${named.match})`);
  }
  if (named.ambiguous) return ask(named.options.map((o) => o.k), "two named");
  const saidSubject = subjectIn(said);
  if (saidSubject && /\b(class|course)\b/i.test(said) && SUBJECT_NAMES[saidSubject].test(said)) {
    const hits = ofSubject(saidSubject);
    if (hits.length === 1) return got(hits[0], "named", 0.85, `named subject ${saidSubject}`);
    if (hits.length > 1) return ask(hits, `two ${saidSubject} classes`);
  }

  // 2. the request's own topic, then what's on screen
  // "quiz me on z-scores" saves by its topic only when exactly one class is that subject AND every class's
  // subject is known (a class Milo can't place might be the one it's for). Otherwise ask, best guess first.
  if (saidSubject) {
    const hits = ofSubject(saidSubject);
    const allKnown = classes.every((c) => !!c.subject && c.subject !== "other");
    if (hits.length === 1 && allKnown) return got(hits[0], "topic", 0.75, `topic ${saidSubject}`);
    if (hits.length && !q.general) return ask(hits, hits.length > 1 ? `two ${saidSubject} classes` : `topic ${saidSubject}, but a class has no known subject`);
  }
  if (q.general) return { classId: null, how: "none", confidence: 0, ask: null, why: "a note with no class" };
  const votes: { c: TaskClass; w: number; how: How; why: string }[] = [];
  const several: TaskClass[] = [];
  const onCourse = byId(s.courseClassId);
  if (onCourse) votes.push({ c: onCourse, w: 0.9, how: "screen-course", why: "course open" });
  for (const title of (s.titles ?? []).filter(Boolean)) {
    const r = resolveClass(title, classes.map(asResolvable));
    // the class's code or whole name saves; one word of it ("statistics" in a psychology chapter's title) is a hint
    if (r.course) votes.push({ c: r.course.k, w: r.strong ? 0.85 : 0.5, how: "screen-title", why: `title names it (${r.match})` });
  }
  // Milo's own description of the screen is not the screen: a class it seems to name is a hint, whatever the words
  for (const hint of (s.hints ?? []).filter(Boolean)) {
    const r = resolveClass(hint, classes.map(asResolvable));
    if (r.course) votes.push({ c: r.course.k, w: 0.5, how: "screen-topic", why: "Milo's description of the screen" });
  }
  // The subject of what's on screen is only a hint: a psychology research-methods PDF is full of statistics words,
  // an English essay can be about inflation. It never saves by itself (0.5 < SAVE_MIN); it picks who is first on
  // the card. A D2L course id, or the class's name or code in the title, is what saves.
  if (screenSubject) {
    const hits = ofSubject(screenSubject);
    if (hits.length === 1) votes.push({ c: hits[0], w: 0.5, how: "screen-topic", why: `screen is ${screenSubject}` });
    else several.push(...hits);
  }
  const voted = [...new Set(votes.sort((a, b) => b.w - a.w).map((v) => v.c))];
  if (voted.length === 1 && !several.some((c) => c !== voted[0])) {
    const best = votes[0];
    return got(best.c, best.how, best.w, best.why);
  }
  if (voted.length > 1) return ask(voted, "screen points at two classes");
  if (several.length) return ask(several, `two ${screenSubject} classes`);

  // 3. the last task's class (the caller only passes it while it is fresh)
  const recent = byId(q.recentClassId);
  if (recent) return got(recent, "recent", SAVE_MIN, "last task");
  if (classes.length === 1) return got(classes[0], "only", SAVE_MIN, "only class");

  // 4. ask
  return ask(named.options.map((o) => o.k), "nothing to go on");
}

/** What Milo made is clearly about another subject than the class it would be filed under (a statistics set into
 *  an English class). Null when there is no clear clash. A class the student named or tapped is their call. (pure) */
export function fileClash(content: string, chosenId: string | null, classes: TaskClass[], how: How = "none"): ClassAsk | null {
  const chosen = chosenId ? classes.find((c) => c.id === chosenId) ?? null : null;
  if (!chosen || chosen.subject === "other" || how === "named" || how === "card") return null;
  const subj = subjectIn(content);
  if (!subj || subj === chosen.subject || KIN[chosen.subject]?.includes(subj)) return null;
  const fits = classes.filter((c) => c.subject === subj && c.id !== chosen.id);
  const options = [...fits, chosen].slice(0, 3);
  const question = fits.length ? `This looks like ${subj === "cs" ? "computer science" : subj}, not ${label(chosen)}. ${classQuestion(options)}` : `This doesn't look like ${label(chosen)}. File it there anyway?`;
  return { question, options };
}

/** The one task in play: its class is pinned when the task starts, and every step reads it from here. */
export function taskPin() {
  let cur: { task: number; classId: string | null; how: How; at: number; lesson?: string } | null = null;
  let n = 0;
  let last: { classId: string; at: number } | null = null;
  return {
    /** `lesson`: the study-guide lesson this task belongs to (a follow-up reuses the pin only inside it). */
    start(classId: string | null, how: How, at = Date.now(), lesson?: string) {
      cur = { task: ++n, classId, how, at, ...(lesson ? { lesson } : {}) };
      if (classId) last = { classId, at };
      return cur;
    },
    current: () => cur,
    /** What Milo made clashed with the pinned class: the task has no class until the student picks, and that
     *  class is not "the last task's class" for the next one either. */
    unpin(at = Date.now()) {
      if (cur?.classId && last?.classId === cur.classId) last = null;
      cur = { task: ++n, classId: null, how: "none", at };
      return cur;
    },
    /** The pin a lesson follow-up may reuse: same lesson, under 20 minutes old. */
    forLesson(lesson: string, at = Date.now(), ttl = RECENT_MS) {
      return cur && !!lesson && cur.lesson === lesson && at - cur.at <= ttl ? cur : null;
    },
    /** The last task's class, while it is under 20 minutes old. */
    recent(at = Date.now(), ttl = RECENT_MS): string | null {
      return last && at - last.at <= ttl ? last.classId : null;
    },
    forget() {
      cur = null;
      last = null;
    },
  };
}
export type TaskPin = ReturnType<typeof taskPin>;

/** Milo's one-line description of the screen (already made for the "handle this" card): kept for a few minutes so
 *  "make flashcards on this" knows it was a stats homework without another look. */
export function seenHolder(ttl = 3 * 60e3) {
  let s: { text: string; at: number } | null = null;
  return {
    note(text: string, at = Date.now()) {
      const t = String(text ?? "").trim().slice(0, 300);
      if (t) s = { text: t, at };
    },
    recent: (at = Date.now()) => (s && at - s.at <= ttl ? s.text : ""),
    clear: () => (s = null),
  };
}
export const screenSeen = seenHolder();
/** What the locate call already read ("look at problem 37", "help me with problem 4": no "handle this" card, so no
 *  suggest() description): the problem's own words, kept as the screen's description for the class hints. No new
 *  AI call. Nothing found = nothing noted. (pure) */
export function seenFromLocate(loc: { found?: boolean; label?: string; problemText?: string } | null | undefined): string {
  if (!loc?.found) return "";
  const text = String(loc.problemText ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const label = String(loc.label ?? "").replace(/^(?:#|no\.?|number|problem|question|q)\s*/i, "").trim();
  return `${label ? `Problem ${label}: ` : "A problem: "}${text}`.slice(0, 300);
}

/** The student's class for a D2L course: by its code ("INSC 20153" in "INSC-20153-080"), else its name. (pure) */
export function classForCourse(course: { name: string; short?: string; code?: string } | null | undefined, classes: TaskClass[]): TaskClass | null {
  if (!course) return null;
  const flat = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const code = flat(course.code ?? "");
  const byCode = classes.filter((k) => k.code && flat(k.code).length >= 5 && (code.includes(flat(k.code)) || flat(course.name).includes(flat(k.code))));
  if (byCode.length === 1) return byCode[0];
  const name = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const names = [course.short, course.name].filter(Boolean).map((x) => name(String(x)));
  const byName = classes.filter((k) => name(k.name).length > 3 && names.some((n) => n === name(k.name) || n.includes(name(k.name))));
  return byName.length === 1 ? byName[0] : null;
}
/** The D2L course for one of the student's classes (the other way round). (pure) */
export function courseForClass<C extends { name: string; short?: string; code?: string }>(k: TaskClass, courses: C[]): C | null {
  const hits = courses.filter((c) => classForCourse(c, [k]));
  return hits.length ? hits.find((c) => !/\blab\b/i.test(c.short ?? c.name)) ?? hits[0] : null;
}
/** The D2L course id in a page address (a course home, its content, an assignment). (pure) */
export const courseIdInUrl = (url: string): number => Number(String(url ?? "").match(/\/d2l\/(?:le|home|lms)\/(?:[a-z]+\/)*(\d{4,})/)?.[1] ?? String(url ?? "").match(/[?&]ou=(\d{4,})/)?.[1] ?? 0);
