// Which of a class's files are material for a topic. Pure. A file is never called material because it only names the topic:
// a schedule, a list of what is on the exam, or a "later we will meet ..." is not something to study from.
import { best, unitsIn } from "./examCovers";
import { findPieces, terms, type ClassIndex, type FileEntry, type Piece } from "./materialIndex";

/** pieces: ids, best first, at most 6. None: a file Milo can't read. */
export type MapFile = { key: string; title: string; url: string; pieces: string[] };
type Topic = { name: string; detail: string; units: number[] };

/** A file that lists what the class does. */
const LISTS = /\b(?:schedule|calendar|syllabus|syllabi|at a glance|welcome)\b/i;
/** (a student's own "Ch 5 Outline" is what they study from) */
const LISTS_TOO = /\b(?:outline|overview|objectives?)\b/i;
/** The words of a topic stand together when they are inside this many words of each other. */
const NEAR = 12;
/** A mention in passing: the topic is somewhere else. */
const PASSING = /\b(?:later|next|upcoming|coming weeks?|previously|preview|will (?:also )?(?:meet|cover|see|learn|discuss|study|return|look at|talk about|turn to)|last (?:week|time|class|lecture|unit|chapter))\b/i;
const ELSEWHERE = /\b(?:in|from|see|of)\s+((?:chapter|ch\.?|unit|module|week|lecture|section)s?\s*\d{1,2})/gi;

type Word = { stem: string; at: number };
type Seen = { stems: Set<string>; words: Word[] | null };
const seen = new WeakMap<Piece, Seen>();
const wordsOf = (text: string): Word[] => [...text.matchAll(/[\p{L}\p{N}]+(?:['’]\p{L}+)*/gu)].map((m) => ({ stem: terms(m[0])[0] ?? "", at: m.index }));
/** Where at least `need` of these words stand together: the place of each such mention. */
function together(words: Word[], want: string[], need: number): number[] {
  const out: number[] = [];
  let free = 0;
  words.forEach((w, i) => {
    if (i < free || !want.includes(w.stem)) return;
    const near = new Set<string>();
    for (let k = i; k < Math.min(words.length, i + NEAR); k++) {
      if (!want.includes(words[k].stem)) continue;
      near.add(words[k].stem);
      if (near.size < need) continue;
      out.push(w.at);
      free = k + 1;
      return;
    }
  });
  return out;
}
/** The sentence around a place in a text. */
function sentenceAt(text: string, at: number): string {
  const from = Math.max(0, at - 300);
  const before = text.slice(from, at).split(/[.!?]\s|\n\n/).pop() ?? "";
  return before + text.slice(at, at + 300).split(/[.!?](?:\s|$)|\n\n/)[0];
}

/** How a file speaks of a topic: in its title or folder, and in how many places of its text. */
type Mentions = { named: boolean; real: number; all: number; piece: string };
function mentionsIn(f: FileEntry, want: string[]): Mentions {
  const need = Math.ceil((want.length * 2) / 3);
  const out: Mentions = { named: false, real: 0, all: 0, piece: "" };
  if (!want.length) return out;
  out.named = [f.title, ...f.path.split(" > ")].some((s) => together(wordsOf(s), want, need).length > 0);
  const own = [f.title, f.path].map((s) => best(unitsIn(s))).find((u) => u);
  for (const p of f.pieces) {
    let s = seen.get(p);
    if (!s) seen.set(p, (s = { stems: new Set(terms(p.text)), words: null }));
    if (want.filter((w) => s.stems.has(w)).length < need) continue;
    for (const at of together((s.words ??= wordsOf(p.text)), want, need)) {
      out.all++;
      out.piece ||= p.id;
      if (out.piece !== p.id) out.piece = "many";
      const said = sentenceAt(p.text, at);
      const other = [...said.matchAll(ELSEWHERE)].flatMap((m) => unitsIn(m[1])).some((u) => !own || own.word !== u.word || !u.units.some((n) => own.units.includes(n)));
      if (!PASSING.test(said) && !other) out.real++;
    }
  }
  return out;
}

/** The files of every topic of an exam, best first, at most 4 each. `covered`: at least one Milo can read. (pure) */
export function filesOf(topics: Topic[], unitWord: string, ix: ClassIndex): { files: MapFile[]; covered: boolean }[] {
  const want = topics.map((t) => [...new Set(terms(t.name))]);
  const files = ix.files.filter((f) => f.source !== "syllabus" && !LISTS.test(f.title) && !(f.source === "d2l" && LISTS_TOO.test(f.title)));
  const hits: FileEntry[][] = topics.map(() => []);
  for (const f of files) {
    const said = want.map((w) => mentionsIn(f, w));
    // three of the exam's topics, each named once and all in one place: a list of what is on it
    const once = said.filter((m) => !m.named && m.all === 1);
    const list = once.length >= 3 && once.some((m) => once.filter((x) => x.piece === m.piece).length >= 3);
    const own = unitWord ? [f.title, f.path].map((s) => unitsIn(s).find((u) => u.word === unitWord)).find(Boolean) : undefined;
    topics.forEach((t, k) => {
      // a chapter's own files are its material; another chapter's are not, whatever words they share
      if (t.units.length && own ? own.units.some((u) => t.units.includes(u)) : said[k].named || (said[k].real > 0 && !(list && said[k].all === 1))) hits[k].push(f);
    });
  }
  return topics.map((t, k) => {
    const ids = new Map<string, string[]>();
    for (const { piece } of hits[k].length ? findPieces(ix, `${t.name} ${t.detail}`, { n: 100000, files: hits[k].map((f) => f.key) }) : []) ids.set(piece.file, [...(ids.get(piece.file) ?? []), piece.id]);
    const rank = [...ids.keys()];
    const sorted = hits[k]
      .map((f) => ({ f, ok: f.status === "ok" && f.pieces.length > 0, at: rank.includes(f.key) ? rank.indexOf(f.key) : rank.length }))
      .sort((a, b) => Number(b.ok) - Number(a.ok) || a.at - b.at)
      .slice(0, 4);
    return {
      files: sorted.map(({ f, ok }) => ({ key: f.key, title: f.title, url: f.url, pieces: ok ? (ids.get(f.key) ?? f.pieces.map((p) => p.id)).slice(0, 6) : [] })),
      covered: sorted.some((x) => x.ok),
    };
  });
}
