// Which of a class's files are material for a topic. Pure. The files are read sentence by sentence: a file is material when
// it is named after the topic, or goes on about it. One that only lists it (a schedule, what is on the exam, "later we will
// meet ...") is not something to study from.
import { best, unitsIn } from "./examCovers";
import { terms, type ClassIndex, type FileEntry, type Piece } from "./materialIndex";

/** pieces: ids, best first, at most 6. None: a file Milo can't read. */
export type MapFile = { key: string; title: string; url: string; pieces: string[] };
type Topic = { name: string; detail: string; units: number[] };

/** A file about the course, not about what it teaches. */
const LISTS = /\b(?:schedule|calendar|syllabus|syllabi|at a glance|by week|welcome|reminders?|office hours|important dates|information|info|about (?:this|the) (?:course|class)|rubric|agenda|reading list|readings)\b/i;
/** (a student's own "Ch 5 Outline" or "Exam 2 Plan" is what they study from) */
const LISTS_TOO = /\b(?:outline|plan|overview|objectives?|goals)\b/i;
/** A mention in passing: the topic is somewhere else. */
const PASSING = /\b(?:later|next|upcoming|coming weeks?|previously|preview|not on|in this (?:course|class)|on (?:the )?(?:exam|test|midterm|final|quiz)|exam \d|\d+ (?:points?|pts)|\d ?%|will (?:also )?(?:meet|cover|see|learn|discuss|study|return|look at|talk about|turn to)|last (?:week|time|class|lecture|unit|chapter))\b/i;
const ELSEWHERE = /\b(?:in|from|see|of)\s+((?:chapter|ch\.?|unit|module|week|lecture|section)s?\s*\d{1,2})/gi;
/** The words of a topic stand together when they are inside this many words of each other. */
const NEAR = 12;

type Sentence = { text: string; stems: string[] | null };
/** The sentences of each piece, worked out once. */
const kept = new WeakMap<Piece, { low: string; sentences: Sentence[] | null }>();
const stems = new Map<string, string>();
const stem = (w: string) => {
  let s = stems.get(w);
  if (s === undefined) {
    if (stems.size > 50000) stems.clear();
    stems.set(w, (s = terms(w)[0] ?? ""));
  }
  return s;
};
const stemsOf = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’]\p{L}+)*/gu) ?? []).map(stem);
/** (a line that goes on in small letters is one sentence with the line before it) */
const sentencesOf = (text: string): Sentence[] => text.split(/[.!?]["”')\]]*\s+|\n(?!\s*\p{Ll})/u).filter((s) => /\p{L}/u.test(s)).map((s) => ({ text: s, stems: null }));

type Want = { stems: string[]; need: number; /** what each word's text must have in it */ marks: string[] };
/** All the words of its name, or all but one when there are four or more. */
function wantOf(name: string): Want {
  const all = [...new Set(terms(name))];
  // (a stem and its words are the same up to the last letter or two: "strategy", "strategies")
  return { stems: all, need: all.length >= 4 ? all.length - 1 : all.length, marks: all.map((s) => s.slice(0, Math.max(2, s.length - 1))) };
}
const enough = (low: string, w: Want) => {
  let left = w.need;
  for (let i = 0; i < w.marks.length && left > 0 && left <= w.marks.length - i; i++) if (low.includes(w.marks[i])) left--;
  return left <= 0;
};
/** Where the words stand together in a sentence: from its first word on, and to which. Null: they don't. */
function together(s: string[], w: Want): { from: number; to: number } | null {
  for (let i = 0; i < s.length; i++) {
    if (!w.stems.includes(s[i])) continue;
    const near = new Set<string>();
    for (let k = i; k < Math.min(s.length, i + NEAR); k++) {
      if (w.stems.includes(s[k])) near.add(s[k]);
      if (near.size >= w.need) return { from: i, to: k };
    }
  }
  return null;
}

type Said = { /** in how many different sentences */ all: number; /** of those that are about it */ real: number; /** one opens with it, as a heading or a definition does */ opens: boolean; pieces: Map<string, number> };
/** How a file's text speaks of a topic. */
function saidIn(f: FileEntry, w: Want, own: ReturnType<typeof best>): Said {
  const out: Said = { all: 0, real: 0, opens: false, pieces: new Map() };
  const seen = new Set<string>();
  for (const p of f.pieces) {
    let k = kept.get(p);
    if (!k) kept.set(p, (k = { low: p.text.toLowerCase(), sentences: null }));
    if (!enough(k.low, w)) continue;
    k.sentences ??= sentencesOf(p.text);
    k.sentences.forEach((s, i) => {
      s.stems ??= stemsOf(s.text);
      const at = together(s.stems, w);
      if (!at) return;
      out.pieces.set(p.id, (out.pieces.get(p.id) ?? 0) + 1);
      const same = s.stems.join(" ");
      if (seen.has(same)) return;
      seen.add(same);
      out.all++;
      const other = [...s.text.matchAll(ELSEWHERE)].flatMap((m) => unitsIn(m[1])).some((u) => !own || own.word !== u.word || !u.units.some((n) => own.units.includes(n)));
      if (PASSING.test(s.text) || other) return;
      out.real++;
      // a heading needs words under it, and more than the next heading
      const first = at.from === 0 || (at.from === 1 && /^\W*(?:the|an?)\s/i.test(s.text));
      const rest = s.stems.length - 1 - at.to;
      const under = k!.sentences![i + 1]?.text.trim().split(/\s+/).length ?? 0;
      if (first && at.to - at.from <= w.stems.length + 1 && !/^\s*\(/.test(s.text.split(/\s+/).slice(at.to + 1).join(" ")) && (rest >= 2 || under >= 5 || k!.sentences!.length === 1)) out.opens = true;
    });
  }
  return out;
}

/** The files of every topic of an exam, best first, at most 4 each. `covered`: at least one Milo can read. (pure) */
export function filesOf(topics: Topic[], unitWord: string, ix: ClassIndex): { files: MapFile[]; covered: boolean }[] {
  const want = topics.map((t) => wantOf(t.name));
  const files = ix.files.filter((f) => f.source !== "syllabus" && !LISTS.test(f.title) && !(f.source === "d2l" && LISTS_TOO.test(f.title)));
  const hits: { f: FileEntry; ok: boolean; score: number; pieces: string[] }[][] = topics.map(() => []);
  for (const f of files) {
    const title = [...stemsOf(f.title), ...stemsOf(f.path)];
    const unit = [f.title, f.path].map((s) => best(unitsIn(s))).find((u) => u) ?? null;
    const own = unitWord ? [f.title, f.path].map((s) => unitsIn(s).find((u) => u.word === unitWord)).find(Boolean) : undefined;
    const said = want.map((w) => (w.stems.length ? saidIn(f, w, unit) : null));
    // three of the exam's topics, and none of them gone into: a list of what is on it
    const list = said.filter((m) => m?.all).length >= 3 && said.every((m) => !m || m.all <= 1);
    topics.forEach((t, k) => {
      const w = want[k];
      const m = said[k];
      if (!m) return;
      const named = w.stems.filter((s) => title.includes(s)).length >= w.need;
      const one = w.stems.length === 1;
      // (one word by itself is easily said of something else: "learning goals")
      const real = !list && (m.real >= (one ? 3 : 2) || (m.opens && (!one || f.source !== "d2l")));
      // a chapter's own files are its material; another chapter's are not, whatever words they share
      if (!(t.units.length && own ? own.units.some((u) => t.units.includes(u)) : named || real)) return;
      const ids = [...m.pieces].sort((a, b) => b[1] - a[1]).map(([id]) => id);
      hits[k].push({ f, ok: f.status === "ok" && f.pieces.length > 0, score: (named ? 100 : 0) + Math.min(m.real, 50), pieces: (ids.length ? ids : f.pieces.map((p) => p.id)).slice(0, 6) });
    });
  }
  return hits.map((h) => {
    const top = h.sort((a, b) => Number(b.ok) - Number(a.ok) || b.score - a.score).slice(0, 4);
    return { files: top.map(({ f, ok, pieces }) => ({ key: f.key, title: f.title, url: f.url, pieces: ok ? pieces : [] })), covered: top.some((x) => x.ok) };
  });
}
