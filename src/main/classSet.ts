// The class road of the Study app: does this request go to the class's own files, for which exam topics, and with the
// real AI, calculator and switch behind studyItems.ts. The words of the files are read from this Mac's index and sent
// only while the class's switch is on.
import { callTool, persona, type ApiErr, type ApiOk } from "./brain";
import { log as bb } from "./blackbox";
import { classFilesOn, loadIndex } from "./classFiles";
import { classById, classLine, type Klass } from "./classes";
import type { ExamMap, MapTopic } from "./examMap";
import { loadMap } from "./examMapStore";
import { examKey } from "./examText";
import { terms } from "./materialIndex";
import { checkMath } from "./mathcheck";
import { asksOnly, makeClassSet, pickMaterial, saysSomething, type ClassItem, type ClassSet, type ItemDeps, type Mode, type RawSet, type SetTopic, type WriteAsk } from "./studyItems";
import { readAsk, sameAsk, writeAsk, type Ask } from "./studyPrompts";
import { topicKey } from "./topicKey";
import { within } from "./verify";

/** The longest the student waits for one step of the AI. A check that takes longer did not come: the item says it was
 *  not double-checked. */
const STEP_MS = 30_000;
/** Practice: two writers from 4 questions up, so the first two are there soon. A set that opens whole: from 7 up. Past 12,
 *  one for every 8. (Each is a call that carries the pages.) */
const writersFor = (count: number, mode: Mode) => (count < (mode === "practice" ? 4 : 7) ? 1 : count <= 12 ? 2 : Math.ceil(count / 8));
/** A writer of many questions needs longer than one step gets. */
const writeMs = (count: number) => Math.max(STEP_MS, 5000 * count);

/** One set, several writers at once when it is big. In a practice set the first one makes only a few, so the student can
 *  start long before the last question is there. Each gets pages of its own when there are enough. (pure) */
export function shares(q: WriteAsk): (WriteAsk & { share?: { n: number; of: number } })[] {
  const of = q.early && q.count > 1 ? 2 : writersFor(q.count, q.mode); // (a lesson's first section: he teaches while its questions are written)
  if (of === 1) return [q];
  const lead = q.early ? 1 : q.mode === "practice" ? Math.max(2, q.count - 8 * (of - 1)) : Math.ceil(q.count / of);
  const rest = q.count - lead;
  const counts = [lead, ...Array.from({ length: of - 1 }, (_, i) => Math.floor(rest / (of - 1)) + (i < rest % (of - 1) ? 1 : 0))];
  const own = !q.early && q.material.length >= 2 * of; // (a lesson that opens early is told from all of its pages)
  return counts.map((count, i) => ({
    ...q,
    count,
    ...(q.mode === "learn" && i ? { lesson: false, worked: false } : {}),
    material: own ? q.material.filter((_, k) => k % of === i) : q.material,
    ...(own ? {} : { share: { n: i + 1, of } }),
  }));
}

/** The real calls behind makeClassSet for one class. (studyToday.ts makes its sets with them too.) `left`: the
 *  student went on to something else. */
export function itemDeps(k: Klass, left: () => boolean = () => false): ItemDeps {
  const allowed = () => classFilesOn(k.id) && !!classById(k.id);
  const late: ApiErr = { ok: false, text: "That took too long. Try again." };
  /** `still`: these words may not go out a second time once the switch is off. */
  const send = <T>(a: Ask, still: () => boolean, ms = STEP_MS): Promise<ApiOk<T> | ApiErr> => within(callTool<T>(a.body, a.tool, still), ms, late);
  const slow = new Set<string>(); // one that ran out of time may still be running, and billing: it is not asked again
  /** The list in the tool's answer. (It came back cut off or empty: no line for anyone, so it is asked again.) */
  const rows = async <T>(a: Ask, prompts: string[], still: () => boolean): Promise<ApiOk<T[]> | ApiErr> => {
    if (slow.has(`${a.tool} ${prompts[0]}`)) return late;
    const r = await send<Record<string, T[]>>(a, still);
    if (r === late) for (const p of prompts) slow.add(`${a.tool} ${p}`);
    return r.ok ? { ok: true, data: Array.isArray(r.data[a.tool]) ? r.data[a.tool] : [] } : r;
  };
  let material = false; // a general set carries no class words: the switch has no say in it
  const still = () => !left() && (!material || allowed());
  return {
    write: async (q, part) => {
      material = q.material.length > 0;
      const who = `${persona()}${classLine(k)}`;
      const all = await Promise.all(
        shares(q).map(async (x, i, xs): Promise<ApiOk<RawSet> | ApiErr> => {
          const r = await send<RawSet>(writeAsk(x, who), still, writeMs(x.count));
          if (!r.ok) return r;
          if (!Array.isArray(r.data.items)) return { ok: false, text: "I got my wires crossed. Try again?" };
          part?.({ ...r.data, lead: xs.length === 1 || i === 0 });
          return r;
        }),
      );
      const came = all.flatMap((r) => (r.ok ? [r.data] : []));
      const bad = all.find((r): r is ApiErr => !r.ok);
      if (!came.length && bad) return bad;
      return { ok: true, data: { ...came[0], lesson: came.find((c) => c.lesson)?.lesson, items: came.flatMap((c) => c.items), short: !!bad, lead: false } };
    },
    read: (q) => rows(readAsk(q.items), q.items.map((i) => i.prompt), still),
    same: (q) => rows(sameAsk(q.items), q.items.map((i) => i.prompt), still),
    math: (problem, answer, steps) => checkMath(problem, answer, undefined, undefined, problem, { steps, still }),
    allowed,
    left,
    log: (ev, data) => bb("study", ev, { class: k.id, ...data }),
  };
}

// ---------- what the request is about ----------
const SMALL = new Set(["the", "a", "an", "and", "or", "of", "in", "to", "for", "on", "with"]);
/** Its words, plural or not. A number and a lone letter count ("chapter 8", "vitamin C"). */
const wordsOf = (s: string) => topicKey(s).split(" ").filter((w) => w && !SMALL.has(w)).map((w) => terms(w)[0] ?? w);
/** The student's exam, not a test that is a subject (the t test, a blood test) and not a final paper. */
const DAYS = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const THEN = `(?=\\s*(?:$|[.,!?;:]|(?:prep|review|tomorrow|tonight|today|next|this|on (?:the|${DAYS})|in \\w+ (?:days?|weeks?|hours?)|and|is|covers?|please)\\b))`;
const EXAM = new RegExp(
  [
    `\\b(?:my|the|our|this|next|upcoming|that)\\b(?:\\s+[\\w-]+){0,2}?\\s+(?:(?:exam|midterm)s?\\b(?! (?:paper|project|essay)s?\\b)|final(?: exam\\b|${THEN}))`,
    `\\b(?:my|the|our|this|next|upcoming|that)\\s+(?:(?:next|upcoming|practice)\\s+)?tests?${THEN}`,
    `\\b(?:exam|midterm|final|(?<=^\\s*|\\b(?:an?|practice|my|the)\\s+)test) (?:prep|review|tomorrow|tonight|on ${DAYS})\\b`,
    `\\btests? on (?:the \\d|${DAYS}\\b)`,
    `\\b(?:exam|midterm|test)\\s*#?\\s*\\d{1,2}\\b`,
  ].join("|"),
  "gi",
);
/** "My accounting test" is the test of the accounting class: read as "my test". */
function ownTest(request: string, k: Klass): string {
  const own = topicKey(`${k.name} ${k.code} ${k.subject}`).split(" ").filter((w) => w.length > 2 && !SMALL.has(w));
  const is = (w: string) => own.includes(w) || (w.replace(/s$/, "").length > 2 && own.some((o) => o.startsWith(w.replace(/s$/, ""))));
  return request.replace(/\bmy((?:\s+[\w-]+){1,3})\s+(tests?)\b/gi, (m, between: string, test: string) => (topicKey(between).split(" ").every((w) => is(w) || SMALL.has(w) || /^(?:\d+|class|next|practice)$/.test(w)) ? `my ${test}` : m));
}
const saysExam = (s: string) => s.search(EXAM) >= 0;
const COUNT: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5" };
/** The exams a request calls by name: "Exam 3", "the final". */
function examsNamed(request: string): string[] {
  const said = request.toLowerCase().replace(/\b(exam|midterm|test) (one|two|three|four|five)\b/g, (_m, e: string, n: string) => `${e} ${COUNT[n]}`);
  const up = (s: string) => s.replace(/#/g, " ").replace(/\s+/g, " ").trim().replace(/^\w/, (c) => c.toUpperCase());
  const out = [...said.matchAll(/\b(?:(?:first|second|third|fourth) (?:exam|midterm|test)|(?:exam|midterm|test)\s*#?\s*\d{1,2})\b/g)].map((m) => up(m[0].replace(/(\d+)$/, " $1")));
  const rest = said.replace(/\b(?:exam|midterm|test)\s*#?\s*\d{1,2}\b/g, " ");
  if (/\bfinals? exams?\b/.test(rest) || new RegExp(`\\b(?:my|the|our|this|next|upcoming|that)(?:\\s+[\\w-]+){0,2}?\\s+finals?${THEN}|\\bfinal (?:prep|review)\\b`).test(rest)) out.push("the final");
  if (/\b(?:my|the|our|this|next|upcoming|that)(?:\s+[\w-]+){0,2}?\s+midterm\b|\bmidterm (?:exam|prep|review)\b/.test(rest) && !/\b(?:first|second|third|fourth) midterm\b/.test(rest)) out.push("the midterm");
  return out;
}
/** Is that the map's exam? "Test 2" is Exam 2, "the midterm" is Midterm 1 when that is the one there is. */
function sameExam(name: string, map: string): boolean {
  const key = (s: string) => examKey(s).replace(/^test(?=\d)/, "exam");
  const [a, b] = [key(name), key(map)];
  return a === b || (a === "midterm" && b.startsWith("midterm"));
}
/** The exam a request names when the map holds another one, else "". */
const otherExam = (m: ExamMap | null, request: string): string => {
  const named = m?.exam ? examsNamed(request) : [];
  return named.length && !named.some((n) => sameExam(n, m!.exam!.name)) ? named[0] : "";
};

/** Are all the words of this name in the request? */
const allIn = (name: string, request: string) => {
  const said = new Set(wordsOf(request));
  const w = wordsOf(name);
  return w.length > 0 && w.every((x) => said.has(x));
};
const namesTopic = (request: string, t: MapTopic) => t.key === topicKey(request) || allIn(t.name, request);

/** The exam map's topics a request is about: the ones the card named, the ones whose words are all in it, or all of
 *  them for "my exam", the exam's name, or a request that names nothing ("a practice test"). (pure) */
export function topicsAsked(m: ExamMap | null, request: string, keys: string[]): MapTopic[] {
  if (!m?.exam || !m.topics.length) return [];
  const picked = m.topics.filter((t) => keys.includes(t.key));
  if (picked.length) return picked;
  if (otherExam(m, request)) return []; // "my final" and "exam 3" are not Exam 2, whatever else they name
  const named = m.topics.filter((t) => namesTopic(request, t));
  if (named.length) return named;
  if (wordsOf(m.exam.name).length > 1 && allIn(m.exam.name, request)) return m.topics;
  return saysExam(request) || asksOnly(request) ? m.topics : [];
}

/** "This" and "that" with what they may stand before and still not mean the screen: the exam, the class, the week, and a
 *  chapter with its number. */
const NOT_HERE = /\b(?:this|that|these|those)\s+(?:(?:next|coming|past|last|whole|upcoming)\s+)?(?:(?:[\w-]+\s+)?(?:exam|midterm|final)s?(?!\w)|(?:practice\s+)?tests?(?!\w)|(?:(?:class|course|week|weekend|month|semester|year)(?:'?s)?|term(?:'s)?)(?!\w)|(?:chapter|ch|unit|module|week|lecture|section)\.?\s*\d+)/gi;
/** "problems that cover FIFO", "make sure that I ...": this "that" points at nothing. */
const JOINS = /\b(?:problems?|questions?|cards?|flashcards?|examples?|things?|stuff|ones?|topics?|parts?|terms?|ideas?|concepts?|formulas?|costs?|methods?|words?|sets?|tests?|quiz(?:zes)?|exams?|everything|anything|something|all|so|sure|know|think|guess|[a-z]+s)\s+that\s+(?=\w)|\bthat\s+(?=(?:is|are|was|were|will|would|can|could|should|might|may|must|has|have|had|do|does|did|the|an?|i|you|we|he|she|it|they|my|your|our|there)\b)|\b(?:those|these)\s+(?=(?:who|that|which|of)\b)/gi;
const POINTS = /\b(?:this|that|these|those)\b/i;
/** What is open in front of the student, said in other words. */
const OPEN_NOW = /\b(?:screen(?:shot)?|on here|what'?s open|(?:have|got|is) open|(?:looking at|watching)|clipboard|copied|pasted?|picture|photo|d2l|canvas|(?:the|from) page)\b/i;
/** Words of a subject that only sound like a window. */
const NO_WINDOW = /\b(?:big(?:ger)? picture|open[- ](?:market|source|economy|interval|set)s?|page ?rank|canvas paintings?)\b/gi;
/** Without the words that point at nothing on the screen. */
const pointing = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").replace(NO_WINDOW, " ").replace(NOT_HERE, " ").replace(JOINS, " ");
/** Is this about what is in front of the student right now, whatever his class's files hold? ("that video", "this one",
 *  "my screen"; not "this exam", "this week", "problems that cover FIFO".) `topics`: the exam map's names, said in full. (pure) */
export function meansScreen(request: string, topics: string[] = []): boolean {
  const said = request.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").replace(NO_WINDOW, " ");
  if (OPEN_NOW.test(said)) return true;
  const key = ` ${topicKey(said)} `;
  if (topics.some((t) => topicKey(t) && key.includes(` ${topicKey(t)} `))) return false;
  return POINTS.test(pointing(said));
}
/** Words that may mean the screen: they do when the class's files have nothing on it. */
export const REFERS_TO_SCREEN = /\b(this|these|that|screen|page|on here|my notes|the notes|lecture|slides?|chapter|reading|pdf|from (my|the) (screen|page|class)|what'?s open|d2l|canvas)\b/i;
/** "More like: <a question>": that question is Milo's, only what stands before it is the student's. */
const ownWords = (request: string) => request.replace(/\blike:.*$/s, "");
const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

/** What the open set gets later under its `id`: more items, and with the last ones its line and its note. */
export type More = { id: string; items: ClassItem[]; done: boolean; say?: string; note?: string; /** when it ends shorter than it was named */ title?: string; /** right after this one, not at the end */ after?: string };
export type ClassRoad =
  /** `left`: the student went on to something else. `opened`: the set went out early. `step`: what he is doing. `more`: a practice set that opened early gets the rest there. */
  | { road: "class"; go: (o?: { left?: () => boolean; opened?: () => void; step?: (line: string, id: string) => void; more?: (m: More) => void }) => Promise<ApiOk<ClassSet & { classId: string; id: string; /** more is coming */ growing?: true }> | ApiErr> }
  /** Not from the class's files. `tried`: they were what it should have come from, so the set says it is general.
   *  `about`: the exam topics it is for. `screen`: it may be about the screen; "sure": it is. */
  | { road: "today"; tried: boolean; screen: boolean | "sure"; about?: string }
  | { road: "none"; text: string };

/** Which way a study request goes. Nothing is sent before `go`. */
export function classRoad(q: { k: Klass | null; request: string; mode: Mode; count: number; weak: string[]; keys: string[]; /** the window's name for this set */ id?: string }): ClassRoad {
  const { k, keys } = q;
  const request = k ? ownTest(q.request, k) : q.request;
  const said = ownWords(request);
  const map = k ? loadMap(k.id) : null;
  if (!keys.length && meansScreen(said, map?.topics.map((t) => t.name))) return { road: "today", tried: false, screen: "sure" };
  if (!k) return { road: "today", tried: false, screen: true };
  const asked = topicsAsked(map, request, keys);
  // What Milo read off a syllabus by himself is a question until the student said yes. A topic the student taps or names is
  // his own choice; "my exam" is all of them, so he looks at them first.
  if (asked.length && map?.confirmed !== true && !keys.length && !asked.some((t) => namesTopic(request, t))) return { road: "none", text: "Check what's on your exam first." };
  const saved = classFilesOn(k.id) ? loadIndex(k.id) : null;
  const ix = saved?.files.some((f) => f.source !== "syllabus" && f.pieces.length) ? saved : null;
  const setTopic = (t: MapTopic): SetTopic => ({ name: t.name, detail: t.detail, pieces: t.files.flatMap((f) => f.pieces) });
  const pages = (topics: SetTopic[]) => !!ix && pickMaterial(ix, { request, topics, count: q.count }).length > 0;
  // "Chapter 8", and nothing anywhere says what that is: nothing is made up about it
  const known = asked.filter((t) => t.detail || saysSomething(t.name) || pages([setTopic(t)]));
  if (asked.length && !known.length) return { road: "none", text: `I don't know what ${listed(asked.slice(0, 3).map((t) => t.name))} ${asked.length > 1 ? "are" : "is"} about yet. Add a file, or tell me the topic.` };
  // another exam than the map's: from its own pages (a file named after it, or what else the request names), or he asks
  const other = keys.length ? "" : otherExam(map, said);
  const its = (ix?.files ?? []).filter((f) => other && f.source !== "syllabus" && examsNamed(`the ${f.title}`).some((n) => sameExam(n, other))).flatMap((f) => f.pieces.map((p) => p.id));
  if (other && !its.length && !pages([])) return { road: "none", text: `I only have ${map!.exam!.name} mapped. What's on ${other}?` };
  const topics = its.length ? [{ name: other.replace(/^the /, "").replace(/^\w/, (c) => c.toUpperCase()), detail: "", pieces: its }] : known.map(setTopic);
  const exam = other || (topics.length ? map?.exam?.name : undefined);
  // the words that name a topic or the exam don't mean the screen ("chapter 8", "that exam")
  const rest = topicKey(pointing(topics.length ? said.replace(EXAM, " ") : said));
  const screen = !keys.length && REFERS_TO_SCREEN.test(topics.reduce((s, t) => s.replaceAll(topicKey(t.name), " "), rest));
  if (!ix || (screen && !pages(topics))) {
    const about = topics.length && !screen ? `The exam topics it is for${exam ? `, on ${exam}` : ""}:\n${topics.map((t) => (t.detail ? `${t.name}: ${t.detail}` : t.name)).join("\n")}` : undefined;
    return { road: "today", tried: !screen, screen, about };
  }
  return {
    road: "class",
    go: (o = {}) =>
      new Promise((resolve) => {
        const id = q.id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        const mine = (s: ClassSet) => ({ ok: true as const, data: { ...s, classId: k.id, id } });
        let shown = 0;
        const grown = (s: ClassSet) => {
          if (!shown) (o.opened?.(), resolve({ ok: true, data: { ...mine(s).data, growing: true } }));
          else if (s.items.length > shown) o.more?.({ id, items: s.items.slice(shown), done: false });
          shown = s.items.length;
        };
        void makeClassSet({ ix, request: q.request, mode: q.mode, count: q.count, topics, exam, weak: q.weak }, { ...itemDeps(k, o.left), step: (line) => o.step?.(line, id), ...(o.more ? { grown } : {}) }).then((r) => {
          if (!shown) return resolve(r.ok ? mine(r.data) : r);
          // it is open already: what is there stays, whatever became of the rest
          const n = r.ok ? r.data.items.length : shown;
          const all = `That's all I could check. ${n} ${n === 1 ? "question" : "questions"}.`;
          o.more?.(r.ok ? { id, items: r.data.items.slice(shown), done: true, say: r.data.say, note: n < q.count ? all : "" } : { id, items: [], done: true, say: `Here are ${n}.`, note: all });
        });
      }),
  };
}
