// Which of a class's files are material for a topic. Pure. A file is material when it is named after the topic, or when a
// sentence in it defines or explains the topic ("Price elasticity measures ...", a heading with its text). Every other file
// that names it (a schedule, "linear regression homework is due") is only somewhere it is mentioned.
// One the student added himself counts when it names the topic.
import { unitsIn } from "./examCovers";
import { terms, type ClassIndex, type FileEntry, type Piece } from "./materialIndex";

/** pieces: ids, best first, at most 6. None: a file Milo can't read. */
export type MapFile = { key: string; title: string; url: string; pieces: string[] };
type Topic = { name: string; detail: string; units: number[] };

/** A file about the course, not about what it teaches. */
const LISTS = /\b(?:schedule|calendar|syllabus|syllabi|at a glance|by week|welcome|reminders?|office hours|important dates|information|info|about (?:this|the) (?:course|class)|rubric|agenda|reading list|readings)\b/i;
/** (a student's own "Ch 5 Outline" or "Exam 2 Plan" is what they study from) */
const LISTS_TOO = /\b(?:outline|plan|overview|objectives?|goals)\b/i;
/** What a class does, not what it teaches: a sentence with one of these explains nothing. */
const WORK = /\b(?:due|home ?works?|hw|quiz(?:zes)?|assign\w*|submit\w*|posts?|posted|watch|videos?|read (?:chapters?|ch|pp|pages?|section)|pp|pages?|office hours|this week|next week|last week|week \d+|today|tomorrow|reminders?|allowed|bring|worth|\d+ ?(?:points?|pts|percent)|exams?|midterm|final exam|review session|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b|\d ?%/i;
/** Right after a topic, what makes the sentence a definition of it ("Break-even units = ..." too)... */
const DEFINES = /^\s*(?:\([^()]{1,40}\)\s*)?(?:(?:is|are|means|refers? to|uses?|measures?|gives?)\b|:|(?:[\p{L}-]+\s+)?=)\s*/iu;
/** ...and what doesn't: "is on Monday", "are covered in", "is hard". */
const NOT_SO = /^(?:on|in|at|not|no|next|from|for|also|covered|discussed|introduced|reviewed|required|optional|tested|included|important|hard|easy|difficult|fun|key|one of (?:the|our|your)|(?:the|a|an|our|your|this|another|one) (?:topic|focus|subject|theme|goal|chapter|unit|section|lecture|module|main|next|last|first|key|big)|up|coming|where we|what we|see|due|ready|available)\b/i;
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

/** Does this sentence say what the topic is? */
function defines(text: string, w: Want): boolean {
  if (WORK.test(text)) return false;
  const seen = new Set<string>();
  for (const [k, m] of [...text.matchAll(/[\p{L}\p{N}]+(?:['’-]\p{L}+)*/gu)].entries()) {
    const own = m[0].toLowerCase().split("-").map(stem);
    if (!own.some((s) => w.stems.includes(s))) {
      if (own.some(Boolean) || k > w.stems.length + 3) return false; // another word before the topic is whole
      continue;
    }
    own.forEach((s) => w.stems.includes(s) && seen.add(s));
    if (seen.size < w.stems.length) continue;
    const rest = text.slice(m.index + m[0].length);
    const verb = DEFINES.exec(rest);
    const after = verb ? rest.slice(verb[0].length) : "";
    return !!verb && !NOT_SO.test(after) && (after.match(/\p{L}{2,}/gu) ?? []).length >= 3;
  }
  return false;
}
/** Is the line the topic itself, with at least two sentences of explanation under it? */
function heads(all: Sentence[], i: number, w: Want): boolean {
  const own = all[i].text.replace(/^\s*(?:\d+(?:\.\d+)*[.):]?|[•·–-])\s+/, "");
  const words = stemsOf(own).filter(Boolean);
  if (/[?]\s*$/.test(own) || words.length !== new Set(words).size || words.length !== w.stems.length || !words.every((s) => w.stems.includes(s))) return false;
  const under = all.slice(i + 1, i + 3);
  return under.length === 2 && under.every((s) => !WORK.test(s.text) && s.text.trim().split(/\s+/).length >= 5 && /\p{Ll}{2}/u.test(s.text));
}

/** How a file's text speaks of a topic: the pieces that name it, and those that explain it. */
type Speaks = { named: Map<string, number>; tells: string[] };
const NOTHING: Speaks = { named: new Map(), tells: [] };
function speaks(f: FileEntry, w: Want): Speaks {
  const out: Speaks = { named: new Map(), tells: [] };
  for (const p of f.pieces) {
    let k = kept.get(p);
    if (!k) kept.set(p, (k = { low: p.text.toLowerCase(), sentences: null }));
    if (!enough(k.low, w)) continue;
    const all = (k.sentences ??= sentencesOf(p.text));
    all.forEach((s, i) => {
      s.stems ??= stemsOf(s.text);
      if (!together(s.stems, w)) return;
      out.named.set(p.id, (out.named.get(p.id) ?? 0) + 1);
      if (out.tells[out.tells.length - 1] !== p.id && (defines(s.text, w) || heads(all, i, w))) out.tells.push(p.id);
    });
  }
  return out;
}

export type FilesOf = { files: MapFile[]; covered: boolean; mentioned: { key: string; title: string; url: string }[] };
/** The files of every topic of an exam, best first, at most 4 each, and up to 3 that only name it. `covered`: at least one
 *  of the files is material and Milo can read it. (pure) */
export function filesOf(topics: Topic[], unitWord: string, ix: ClassIndex): FilesOf[] {
  // ("Chapter 5" by itself has no words to look for: only its own files are its)
  const want = topics.map((t) => wantOf(t.units.length && unitsIn(t.name).length ? "" : t.name));
  const hits: { f: FileEntry; ok: boolean; score: number; pieces: string[] }[][] = topics.map(() => []);
  const only: { f: FileEntry; score: number }[][] = topics.map(() => []);
  for (const f of ix.files) {
    if (f.source === "syllabus") continue;
    // (the student chose his own file for this exam: that it names the topic is enough)
    const chosen = f.source === "mine";
    const list = !chosen && (LISTS.test(f.title) || (f.source === "d2l" && LISTS_TOO.test(f.title)));
    const title = [...stemsOf(f.title), ...stemsOf(f.path)];
    const own = unitWord ? [f.title, f.path].map((s) => unitsIn(s).find((u) => u.word === unitWord)).find(Boolean) : undefined;
    topics.forEach((t, k) => {
      const w = want[k];
      const said = w.stems.length ? speaks(f, w) : NOTHING;
      const named = w.stems.length > 0 && w.stems.filter((s) => title.includes(s)).length >= w.need;
      // a chapter's own files are its material; another chapter's are not, whatever words they share
      const its = (chosen && said.named.size > 0) || (t.units.length && own ? own.units.some((u) => t.units.includes(u)) : named || said.tells.length > 0);
      const byCount = [...said.named].sort((a, b) => b[1] - a[1]).map(([id]) => id);
      if (list || !its) return void (byCount.length && only[k].push({ f, score: list ? 0 : 1 }));
      const ids = [...new Set([...said.tells, ...byCount])];
      hits[k].push({ f, ok: f.status === "ok" && f.pieces.length > 0, score: (named ? 100 : 0) + said.tells.length * 10 + Math.min(byCount.length, 9), pieces: (ids.length ? ids : f.pieces.map((p) => p.id)).slice(0, 6) });
    });
  }
  return hits.map((h, k) => {
    const top = h.sort((a, b) => Number(b.ok) - Number(a.ok) || b.score - a.score).slice(0, 4);
    const name = ({ key, title, url }: FileEntry) => ({ key, title, url });
    return { files: top.map(({ f, ok, pieces }) => ({ ...name(f), pieces: ok ? pieces : [] })), covered: top.some((x) => x.ok), mentioned: only[k].sort((a, b) => b.score - a.score).slice(0, 3).map((x) => name(x.f)) };
  });
}
