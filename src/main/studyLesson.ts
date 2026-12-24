// Milo teaches: a stored study guide or an exam topic, cut into short sections, each a small lesson with a worked example
// and two questions (makeClassSet, with its receipts and its second check). Pure but for the calls handed in.
import type { ApiErr, ApiOk } from "./brain";
import { LOST, type Course } from "./lessonPlace";
import { pieceById, type ClassIndex, type Piece } from "./materialIndex";
import { makeClassSet, pickMaterial, saysSomething, type ClassItem, type ClassSet, type ItemDeps, type SetAsk } from "./studyItems";
import { topicKey } from "./topicKey";
export { cameLater, fitLesson, isOver, lessonIn, mergeLesson, nextStep, noQuestions, putBack, resumeOf, topicFor, withProgress, wrongs, type Course, type CourseSection, type LessonData, type LessonStep, type Resume } from "./lessonPlace";
export { LOST };

/** What a section is made from. Not kept in the lesson: it is found again when it is needed (planFor). */
export type SectionPlan = { title: string; key: string; pieces: string[]; outline: string[] };
export type LessonFrom = { ix: ClassIndex | null; guide?: { title: string; body: string }; topic?: { name: string; detail: string; pieces: string[] } };
type Plans = { general: boolean; sections: SectionPlan[] };

const MOST_HEADINGS = 12;
const MOST_SECTIONS = 5;
const MOST_PIECES = 6;
/** Questions of a section, with its worked example. */
const COUNT = 3;
const MOST_POINTS = 6;

/** The class's pages about some words, best first. */
const pagesOn = (ix: ClassIndex | null, name: string, detail: string): string[] =>
  ix ? pickMaterial(ix, { request: name, topics: [{ name, detail, pieces: [] }], count: COUNT }).slice(0, MOST_PIECES).map((m) => m.piece.id) : [];
/** The same heading twice is two sections, each with its own name. */
function apart(xs: SectionPlan[]): SectionPlan[] {
  const [titles, keys] = [new Map<string, number>(), new Set<string>()];
  return xs.map((x) => {
    const n = (titles.get(x.title) ?? 0) + 1;
    titles.set(x.title, n);
    let key = x.key;
    for (let k = 2; keys.has(key); k++) key = `${x.key} ${k}`;
    keys.add(key);
    return { ...x, key, title: n > 1 ? `${x.title}, continued${n > 2 ? ` ${n - 1}` : ""}` : x.title };
  });
}

const SOURCES = /^\W*sources?\W*:/i;
/** A guide's "## " headings, each with the points under it. */
function guideSections(body: string): { title: string; outline: string[] }[] {
  const out: { title: string; outline: string[] }[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    const h = /^##(?!#)\s*(.*)$/.exec(line);
    if (h) out.push({ title: h[1].replace(/[#*_`]+/g, "").replace(/\s+/g, " ").trim().slice(0, 120), outline: [] });
    else if (line && out.length && !/^#/.test(line) && !SOURCES.test(line)) {
      const point = line.replace(/^(?:[-•*]|\d{1,2}[.)])\s+/, "").trim();
      if (point) out[out.length - 1].outline.push(point);
    }
  }
  return out.filter((s) => s.title && s.outline.length).slice(0, MOST_HEADINGS);
}

/** The page's own first line, when it works as a title. */
function titleOf(p: Piece): string {
  const line = (p.text.split("\n").find((l) => l.trim()) ?? "").replace(/\s+/g, " ").trim();
  return line.length >= 3 && line.length <= 60 && saysSomething(line) ? line : "";
}
/** A topic's pieces, file by file and in the order they stand there, in even handfuls. The files that hold most of it
 *  first, when there are too many. */
function topicSections(ix: ClassIndex, ids: string[]): Omit<SectionPlan, "outline">[] {
  const pieces = [...new Set(ids)].map((id) => pieceById(ix, id)?.piece).filter((p): p is Piece => !!p);
  const files = [...new Set(pieces.map((p) => p.file))];
  const place = (p: Piece) => ix.files.find((f) => f.key === p.file)!.pieces.findIndex((x) => x.id === p.id);
  const rows = files.flatMap((f) => {
    const mine = pieces.filter((p) => p.file === f).slice(0, MOST_SECTIONS * MOST_PIECES).sort((a, b) => place(a) - place(b));
    const n = Math.ceil(mine.length / MOST_PIECES);
    return Array.from({ length: n }, (_, k) => mine.slice(Math.round((k * mine.length) / n), Math.round(((k + 1) * mine.length) / n)));
  });
  const kept = rows.length > MOST_SECTIONS ? [...rows].sort((a, b) => b.length - a.length).slice(0, MOST_SECTIONS) : rows;
  return rows.filter((r) => kept.includes(r)).map((r, k) => ({ title: titleOf(r[0]) || `Part ${k + 1}`, key: r[0].id, pieces: r.map((p) => p.id) }));
}

/** The sections of a lesson. `general`: there is nothing of the class to teach from, and the lesson says so. (pure) */
export function sectionsFor(q: LessonFrom): Plans {
  if (q.guide) {
    const found = guideSections(q.guide.body).map((s) => ({ ...s, key: topicKey(s.title) || s.title, pieces: pagesOn(q.ix, s.title, s.outline.join(" ").slice(0, 600)) }));
    if (found.length) return { general: false, sections: apart(found) };
  }
  const name = q.topic?.name || q.guide?.title || "This topic";
  const found = q.topic && q.ix ? topicSections(q.ix, q.topic.pieces) : [];
  if (found.length) return { general: false, sections: apart(found.map((s) => ({ ...s, outline: [] }))) };
  return { general: true, sections: [{ title: name, key: topicKey(name) || name, pieces: [], outline: [] }] };
}
/** What section `s` is made from, now. Its guide or its topic may be changed or gone: then the pages about its title. */
export function planFor(c: Course, i: number, q: LessonFrom): SectionPlan {
  const s = c.sections[i];
  const found = sectionsFor(q).sections.find((x) => x.key === s.key || (c.from.kind === "guide" && x.title === s.title));
  if (found) return { ...found, title: s.title };
  const own = q.ix && pieceById(q.ix, s.key) ? [s.key] : [];
  const name = /^Part \d+$/.test(s.title) ? c.from.title : s.title;
  return { title: s.title, key: s.key, pieces: [...new Set([...own, ...pagesOn(q.ix, name, "")])].slice(0, MOST_PIECES), outline: [] };
}

// ---------- one section ----------
export type SectionDeps = ItemDeps & { ix: ClassIndex | null; plan: SectionPlan; /** the exam topic its answers count for; none: its own title */ topic?: string; /** the lesson and its example can be opened; the questions follow */ taught?: (set: ClassSet) => void };
const said = (xs: string[], n: number) => xs.map((x) => `- ${x.replace(/\s+/g, " ").slice(0, 220)}`).join("\n").slice(0, n);
/** Only this section's own pages. */
const only = (ix: ClassIndex, pieces: string[]): ClassIndex | null => {
  const files = ix.files.map((f) => ({ ...f, pieces: f.pieces.filter((p) => pieces.includes(p.id)) })).filter((f) => f.pieces.length);
  return files.length ? { ...ix, files } : null;
};
/** Who is asked for what. With the files off nothing that may hold their words goes along: no outline, no earlier
 *  question, and no title that was a page's first line. */
function askFor(c: Course, i: number, d: SectionDeps) {
  const on = d.allowed();
  const s = c.sections[i];
  const named = c.from.kind === "topic" ? c.from.title : s.title;
  const part = c.from.kind === "topic" && c.sections.length > 1 ? `, part ${i + 1} of ${c.sections.length}` : "";
  const what = !on || s.title === named || /^Part \d+$/.test(s.title) ? `${named}${part}` : `${named}: ${s.title}`;
  const before = on ? c.sections.slice(0, i).map((x) => x.title).filter((t) => !/^Part \d+$/.test(t)) : [];
  return {
    on,
    what,
    outline: on ? d.plan.outline : [],
    before,
    ix: on && d.ix ? only(d.ix, d.plan.pieces) : null,
    topics: [{ name: d.topic ?? named, detail: on && s.title !== (d.topic ?? named) ? s.title : "", pieces: d.plan.pieces }],
    avoid: on ? c.sections.flatMap((x) => (x.set?.items ?? []).map((q) => q.prompt)) : [],
  };
}

/** Section `i`: 3 to 6 points, a worked example and two questions, from its own pages. One that has a set already is told
 *  another way. Points that were called wrong are gone (makeClassSet); none left: it is taught as general. */
export async function makeSection(c: Course, i: number, d: SectionDeps): Promise<ApiOk<ClassSet> | ApiErr> {
  const s = c.sections[i];
  const a = askFor(c, i, d);
  const told = a.on && s.set ? (s.set.lesson?.points ?? []).map((p) => p.say || p.write) : [];
  const request = [
    `teach ${a.what}`,
    s.set ? "The student has heard this once and it did not land. Explain it differently, from another side and in simpler steps, with a different example." : "",
    told.length ? `This is how it was told. Use other words, another comparison and other numbers:\n${said(told, 700)}` : "",
    a.outline.length ? `The points of the student's own study guide to cover:\n${said(a.outline, 900)}` : "",
    a.before.length ? `Already taught just before this, so only build on it: ${a.before.join("; ").slice(0, 250)}.` : "",
  ].filter(Boolean).join("\n");
  const q: SetAsk = { ix: a.ix, request, mode: "learn", count: COUNT, topics: a.topics, weak: [], avoid: a.avoid };
  const finish = (x: ClassSet): ClassSet => ({ ...x, say: openingOf(c, i, !!s.set, !a.ix), lesson: x.lesson && { points: x.lesson.points.slice(0, MOST_POINTS) } });
  const r = await makeClassSet(q, { ...d, grown: undefined, taught: d.taught && ((x) => d.taught!(finish(x))) });
  if (r.ok ? r.data.lesson || !a.ix : !a.ix) return r.ok ? { ok: true, data: finish(r.data) } : r;
  // not one point of the pages held (or no question): the idea is told from what every textbook says
  const plain = await makeClassSet({ ...q, ix: null }, { ...d, grown: undefined, taught: undefined });
  if (!r.ok) return plain.ok ? { ok: true, data: { ...finish(plain.data), say: openingOf(c, i, !!s.set, true) } } : r;
  return { ok: true, data: finish({ ...r.data, lesson: plain.ok && plain.data.lesson ? { points: plain.data.lesson.points.map((p) => ({ ...p, src: null })) } : null }) };
}
/** What he says before the first point. */
function openingOf(c: Course, i: number, again: boolean, general: boolean): string {
  if (again) return "";
  const from = general ? " This one is general, not from your class files." : "";
  const n = c.sections.length;
  const { title } = c.sections[i];
  if (i) return `Now ${/^Part \d+$/.test(title) ? title.toLowerCase() : title}.${from}`;
  return n > 1 ? `${n} short parts. ${/^Part \d+$/.test(title) ? "" : `First, ${title}.`}${from}`.trim() : `Let's go through it, one idea at a time.${from}`;
}

/** More questions for section `i`: another example after a miss (`missed`), or the ones that never came. */
export async function moreQuestions(c: Course, i: number, n: number, d: SectionDeps, missed?: string): Promise<ApiOk<ClassItem[]> | ApiErr> {
  const a = askFor(c, i, d);
  const request = `${n === 1 ? "one practice problem" : `${n} practice problems`} on ${a.what}${missed ? `. The student just missed this one:\n- ${missed.slice(0, 400)}\nWrite a different example on the same idea: another case, other numbers, no more difficult` : ""}`;
  // (a miss is sent along only while it may be: it can hold the files' words)
  const r = await makeClassSet({ ix: a.ix, request: a.on ? request : request.split(". The student")[0], mode: "practice", count: n, topics: a.topics, weak: [], avoid: a.avoid }, { ...d, grown: undefined, taught: undefined });
  return r.ok ? { ok: true, data: r.data.items } : r;
}
