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
/** Questions one writer makes at most, so that he is done well inside that time, and writers at the same time. */
const EACH = 4;
const WRITERS = 5;

/** One set, several writers at once: the first makes the two questions the student starts with (or the lesson and its
 *  example), so those are there long before the last one is. Each gets pages of its own when there are enough. (pure) */
export function shares(q: WriteAsk): (WriteAsk & { share?: { n: number; of: number } })[] {
  const lead = q.mode === "learn" ? 1 : 2;
  if (q.count <= (q.mode === "learn" ? 1 : 3)) return [q];
  const rest = q.count - lead;
  const more = Math.min(WRITERS - 1, Math.ceil(rest / EACH));
  const counts = [lead, ...Array.from({ length: more }, (_, i) => Math.floor(rest / more) + (i < rest % more ? 1 : 0))];
  // (a lesson is told from all of its pages)
  const own = q.mode !== "learn" && q.material.length >= 2 * counts.length;
  return counts.map((count, i) => ({
    ...q,
    count,
    ...(q.mode === "learn" && i ? { lesson: false, worked: false } : {}),
    material: own ? q.material.filter((_, k) => k % counts.length === i) : q.material,
    ...(own ? {} : { share: { n: i + 1, of: counts.length } }),
  }));
}

/** The real calls behind makeClassSet for one class. (studyToday.ts makes its sets with them too.) */
export function itemDeps(k: Klass): ItemDeps {
  const allowed = () => classFilesOn(k.id) && !!classById(k.id);
  const late: ApiErr = { ok: false, text: "That took too long. Try again." };
  /** `still`: these words may not go out a second time once the switch is off. */
  const send = <T>(a: Ask, still: () => boolean): Promise<ApiOk<T> | ApiErr> => within(callTool<T>(a.body, a.tool, still), STEP_MS, late);
  const slow = new Set<string>(); // one that ran out of time may still be running, and billing: it is not asked again
  /** The list in the tool's answer. (It came back cut off or empty: no line for anyone, so it is asked again.) */
  const rows = async <T>(a: Ask, prompts: string[], still: () => boolean): Promise<ApiOk<T[]> | ApiErr> => {
    if (slow.has(`${a.tool} ${prompts[0]}`)) return late;
    const r = await send<Record<string, T[]>>(a, still);
    if (r === late) for (const p of prompts) slow.add(`${a.tool} ${p}`);
    return r.ok ? { ok: true, data: Array.isArray(r.data[a.tool]) ? r.data[a.tool] : [] } : r;
  };
  let material = false; // a general set carries no class words: the switch has no say in it
  const still = () => !material || allowed();
  return {
    write: async (q, part) => {
      material = q.material.length > 0;
      const who = `${persona()}${classLine(k)}`;
      const all = await Promise.all(
        shares(q).map(async (x): Promise<ApiOk<RawSet> | ApiErr> => {
          const r = await send<RawSet>(writeAsk(x, who), still);
          if (!r.ok) return r;
          if (!Array.isArray(r.data.items)) return { ok: false, text: "I got my wires crossed. Try again?" };
          part?.(r.data);
          return r;
        }),
      );
      const came = all.flatMap((r) => (r.ok ? [r.data] : []));
      const bad = all.find((r): r is ApiErr => !r.ok);
      if (!came.length && bad) return bad;
      return { ok: true, data: { ...came[0], lesson: came.find((c) => c.lesson)?.lesson, items: came.flatMap((c) => c.items), short: !!bad } };
    },
    read: (q) => rows(readAsk(q.items), q.items.map((i) => i.prompt), still),
    same: (q) => rows(sameAsk(q.items), q.items.map((i) => i.prompt), still),
    math: (problem, answer, steps) => checkMath(problem, answer, undefined, undefined, problem, { steps, still }),
    allowed,
    log: (ev, data) => bb("study", ev, { class: k.id, ...data }),
  };
}

// ---------- what the request is about ----------
const SMALL = new Set(["the", "a", "an", "and", "or", "of", "in", "to", "for", "on", "with"]);
/** Its words, plural or not. A number and a lone letter count ("chapter 8", "vitamin C"). */
const wordsOf = (s: string) => topicKey(s).split(" ").filter((w) => w && !SMALL.has(w)).map((w) => terms(w)[0] ?? w);
const EXAM = /\b(?:my|the|our|this|next|upcoming|that)\b(?:\s+[\w-]+){0,2}?\s+(?:exam|midterm|final|test)s?\b(?! (?:statistic|paper|project|essay|draft|value|goods|inventory|cost)s?\b)|\b(?:exam|midterm|final|test) (?:prep|review|tomorrow|tonight|on (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;

/** The exam map's topics a request is about: the ones the card named, the ones whose words are all in it, or all of
 *  them for "my exam", the exam's name, or a request that names nothing ("a practice test"). (pure) */
export function topicsAsked(m: ExamMap | null, request: string, keys: string[]): MapTopic[] {
  if (!m?.exam || !m.topics.length) return [];
  const picked = m.topics.filter((t) => keys.includes(t.key));
  if (picked.length) return picked;
  const said = new Set(wordsOf(request));
  const all = (s: string) => {
    const w = wordsOf(s);
    return w.length > 0 && w.every((x) => said.has(x));
  };
  const named = m.topics.filter((t) => t.key === topicKey(request) || all(t.name));
  if (named.length) return named;
  if (wordsOf(m.exam.name).length > 1 && all(m.exam.name)) return m.topics;
  if (!EXAM.test(request)) return asksOnly(request) ? m.topics : [];
  // "my final" and "my exam 3" are not Exam 2
  const other = request.match(/\b(?:exam|midterm|test)\s*#?\s*\d+\b|\bmidterm\b|\bfinal\b/i)?.[0];
  return other && examKey(other) !== examKey(m.exam.name) ? [] : m.topics;
}

/** Words that mean what is in front of the student right now. ("Chapter 6", "the slides" and "my notes" are looked for in
 *  the class's files first.) */
const RIGHT_HERE =
  /\b(?:screen(?:shot)?|on here|what'?s open|(?:have|got) open|looking at|clipboard|copied|pasted?|picture|photo|this|these|those|d2l|canvas)\b(?! (?:exam|midterm|final|test|quiz|week|weekend|class|course|chapter|unit|module|semester|term)s?\b)|\bthat\b(?=\s*(?:$|[.?!,]|page|slide|problem|question|one|section|pdf|doc|reading|article|chapter))|\b(?:the|from) page\b/i;
/** Words that may mean the screen: they do when the class's files have nothing on it. */
export const REFERS_TO_SCREEN = /\b(this|these|that|screen|page|on here|my notes|the notes|lecture|slides?|chapter|reading|pdf|from (my|the) (screen|page|class)|what'?s open|d2l|canvas)\b/i;
/** Said about a window that is open, in words the rule above doesn't know. */
export const OPEN_NOW = /\b(?:looking at|(?:have|got) open)\b/i;
/** "More like: <a question>": that question is Milo's, only what stands before it is the student's. */
const ownWords = (request: string) => request.replace(/\blike:.*$/s, "");
const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

/** What the open set gets later under its `id`: more items, and with the last ones its line and its note. */
export type More = { id: string; items: ClassItem[]; done: boolean; say?: string; note?: string; /** right after this one, not at the end */ after?: string };
export type ClassRoad =
  /** `step`: what he is doing. `more`: a practice set that opened early gets the rest there. */
  | { road: "class"; go: (o?: { step?: (line: string) => void; more?: (m: More) => void }) => Promise<ApiOk<ClassSet & { classId: string; id: string; /** more is coming */ growing?: true }> | ApiErr> }
  /** Not from the class's files. `tried`: they were what it should have come from, so the set says it is general.
   *  `about`: the exam topics it is for. `screen`: it may be about the screen. */
  | { road: "today"; tried: boolean; screen: boolean; about?: string }
  | { road: "none"; text: string };

/** Which way a study request goes. Nothing is sent before `go`. */
export function classRoad(q: { k: Klass | null; request: string; mode: Mode; count: number; weak: string[]; keys: string[] }): ClassRoad {
  const { k, request, keys } = q;
  const said = ownWords(request);
  if (!k || (!keys.length && RIGHT_HERE.test(said))) return { road: "today", tried: false, screen: true };
  const map = loadMap(k.id);
  const asked = topicsAsked(map, request, keys);
  const saved = classFilesOn(k.id) ? loadIndex(k.id) : null;
  const ix = saved?.files.some((f) => f.source !== "syllabus" && f.pieces.length) ? saved : null;
  const setTopic = (t: MapTopic): SetTopic => ({ name: t.name, detail: t.detail, pieces: t.files.flatMap((f) => f.pieces) });
  const pages = (topics: SetTopic[]) => !!ix && pickMaterial(ix, { request, topics, count: q.count }).length > 0;
  // "Chapter 8", and nothing anywhere says what that is: nothing is made up about it
  const known = asked.filter((t) => t.detail || saysSomething(t.name) || pages([setTopic(t)]));
  if (asked.length && !known.length) return { road: "none", text: `I don't know what ${listed(asked.slice(0, 3).map((t) => t.name))} ${asked.length > 1 ? "are" : "is"} about yet. Add a file, or tell me the topic.` };
  const topics = known.map(setTopic);
  const exam = topics.length ? map?.exam?.name : undefined;
  // the words that name a topic or the exam don't mean the screen ("chapter 8", "that exam")
  const rest = topicKey(topics.length ? said.replace(EXAM, " ") : said);
  const screen = !keys.length && REFERS_TO_SCREEN.test(topics.reduce((s, t) => s.replaceAll(topicKey(t.name), " "), rest));
  if (!ix || (screen && !pages(topics))) {
    const about = topics.length && !screen ? `The exam topics it is for${exam ? `, on ${exam}` : ""}:\n${topics.map((t) => (t.detail ? `${t.name}: ${t.detail}` : t.name)).join("\n")}` : undefined;
    return { road: "today", tried: !screen, screen, about };
  }
  return {
    road: "class",
    go: (o = {}) =>
      new Promise((resolve) => {
        const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        const mine = (s: ClassSet) => ({ ok: true as const, data: { ...s, classId: k.id, id } });
        let shown = 0;
        const grown = (s: ClassSet) => {
          if (!shown) resolve({ ok: true, data: { ...mine(s).data, growing: true } });
          else if (s.items.length > shown) o.more?.({ id, items: s.items.slice(shown), done: false });
          shown = s.items.length;
        };
        void makeClassSet({ ix, request, mode: q.mode, count: q.count, topics, exam, weak: q.weak }, { ...itemDeps(k), step: o.step, ...(o.more ? { grown } : {}) }).then((r) => {
          if (!shown) return resolve(r.ok ? mine(r.data) : r);
          // it is open already: what is there stays, whatever became of the rest
          o.more?.(r.ok ? { id, items: r.data.items.slice(shown), done: true, say: r.data.say, note: r.data.note } : { id, items: [], done: true });
        });
      }),
  };
}
