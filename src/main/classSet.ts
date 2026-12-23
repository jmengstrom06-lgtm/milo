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
import { asksOnly, makeClassSet, pickMaterial, type ClassSet, type ItemDeps, type Mode, type RawSet, type SetTopic } from "./studyItems";
import { readAsk, sameAsk, writeAsk, type Ask } from "./studyPrompts";
import { topicKey } from "./topicKey";
import { within } from "./verify";

/** A second reading that takes longer than this did not come: the set is shown, and says it was not double-checked. */
const CHECK_MS = 45_000;

/** The real calls behind makeClassSet for one class. (studyToday.ts makes its sets with them too.) */
export function itemDeps(k: Klass): ItemDeps {
  const allowed = () => classFilesOn(k.id) && !!classById(k.id);
  /** `still`: these words may not go out a second time once the switch is off. */
  const send = <T>(a: Ask, still: () => boolean) => callTool<T>(a.body, a.tool, still);
  const late: ApiErr = { ok: false, text: "timed out" };
  let slow = false; // one that ran out of time may still be running, and billing: no other is started after it
  /** The list in the tool's answer. (It came back cut off or empty: no line for anyone, so it is asked again.) */
  const list = async <T>(a: Ask, still: () => boolean): Promise<ApiOk<T[]> | ApiErr> => {
    const r = slow ? late : await within(send<Record<string, T[]>>(a, still), CHECK_MS, late);
    slow ||= r === late;
    return r.ok ? { ok: true, data: Array.isArray(r.data[a.tool]) ? r.data[a.tool] : [] } : r;
  };
  let material = false; // a general set carries no class words: the switch has no say in it
  const still = () => !material || allowed();
  return {
    write: async (q) => {
      material = q.material.length > 0;
      const r = await send<RawSet>(writeAsk(q, `${persona()}${classLine(k)}`), still);
      return r.ok && !Array.isArray(r.data.items) ? { ok: false, text: "I got my wires crossed. Try again?" } : r;
    },
    read: (q) => list(readAsk(q.items), still),
    same: (q) => list(sameAsk(q.items), still),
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

/** Words that mean what is in front of the student right now. ("Chapter 6", "the slides" and "my notes" are in the
 *  class's files.) */
const RIGHT_HERE =
  /\b(?:screen(?:shot)?|on here|what'?s open|clipboard|copied|pasted?|picture|photo|this|these|those|d2l|canvas)\b(?! (?:exam|midterm|final|test|quiz|week|weekend|class|course|chapter|unit|module|semester|term)s?\b)|\bthat\b(?=\s*(?:$|[.?!,]|page|slide|problem|question|one|section|pdf|doc|reading|article|chapter))|\b(?:the|from) page\b/i;
/** Words that may mean the screen: only once the files have nothing on it. */
const MAYBE_HERE = /\b(?:page|my notes|the notes|lecture|slides?|chapter|reading|pdf)\b/i;

export type ClassRoad =
  | { road: "class"; go: () => Promise<ApiOk<ClassSet & { classId: string }> | ApiErr> }
  /** Not from the class's files. `tried`: they were what it should have come from, so the set says it is general. */
  | { road: "today"; tried: boolean };

/** "More like: <a question>": that question is Milo's, only what stands before it is the student's. */
const ownWords = (request: string) => request.replace(/\blike:.*$/s, "");

/** Which way a study request goes. Nothing is sent before `go`. */
export function classRoad(q: { k: Klass | null; request: string; mode: Mode; count: number; weak: string[]; keys: string[] }): ClassRoad {
  const { k, request } = q;
  const said = ownWords(request);
  if (!k || (!q.keys.length && RIGHT_HERE.test(said))) return { road: "today", tried: false };
  const ix = classFilesOn(k.id) ? loadIndex(k.id) : null;
  if (!ix?.files.some((f) => f.source !== "syllabus" && f.pieces.length)) return { road: "today", tried: q.keys.length > 0 || !MAYBE_HERE.test(said) };
  const topics: SetTopic[] = topicsAsked(loadMap(k.id), request, q.keys).map((t) => ({ name: t.name, detail: t.detail, pieces: t.files.flatMap((f) => f.pieces) }));
  const ask = { ix, request, mode: q.mode, count: q.count, topics, weak: q.weak };
  if (!q.keys.length && MAYBE_HERE.test(said) && !pickMaterial(ix, ask).length) return { road: "today", tried: false };
  return {
    road: "class",
    go: async () => {
      const r = await makeClassSet(ask, itemDeps(k));
      return r.ok ? { ok: true, data: { ...r.data, classId: k.id } } : r;
    },
  };
}
