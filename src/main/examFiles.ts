// Which of a class's files are material for a topic. Pure. Milo never decides that from what a page says: a file is
// material when it is named after the topic, or when the student chose it (added it, or tapped "Use it"). Every other file
// that names the topic is only somewhere it is mentioned.
import { unitsIn } from "./examCovers";
import { terms, type ClassIndex, type FileEntry, type Piece } from "./materialIndex";

type Name = { key: string; title: string; url: string };
/** pieces: ids, best first, at most 6. None: a file Milo can't read. used: the student tapped "Use it". */
export type MapFile = Name & { pieces: string[]; used?: true };
type Topic = { key?: string; name: string; detail: string; units: number[] };

/** Course work, or a file about the course: whatever its name says, it isn't what one studies the topic from. */
const NOT_IT = /\b(?:quiz(?:zes)?|home ?works?|hw|assignments?|problem sets?|worksheets?|pre-?labs?|labs?|laboratory|recitations?|discussions?|projects?|guidelines|rubrics?|checklists?|reflections?|tips|to[- ]?dos?|reminders?|schedule|calendar|syllabus|syllabi|at a glance|by week|welcome|office hours|important dates|information|info|about (?:this|the) (?:course|class)|agenda|reading list|readings|outline|plan|overview|objectives?|goals)\b/i;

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

type Want = { stems: string[]; need: number; /** what each word's text must have in it */ marks: string[] };
/** All the words of its name, or all but one when there are four or more. */
function wantOf(name: string): Want {
  const all = [...new Set(terms(name))];
  // (a stem and its words are the same up to the last letter or two: "strategy", "strategies")
  return { stems: all, need: all.length >= 4 ? all.length - 1 : all.length, marks: all.map((s) => s.slice(0, Math.max(2, s.length - 1))) };
}
const has = (words: string[], w: Want) => w.need > 0 && w.stems.filter((s) => words.includes(s)).length >= w.need;
/** The words of a topic stand together when they are this near, in one sentence. */
const NEAR = 90;
const ENDS = /[.!?]\s|\n\s*\n/;
/** How often a text names the topic, up to 5. (Only the places around its words are looked at: a class is megabytes of text.) */
function names(low: string, w: Want): number {
  let left = w.need;
  for (const m of w.marks) if (low.includes(m)) left--;
  if (!w.need || left > 0) return 0;
  // (one word may be missing: then the second one leads to it)
  const starts = w.marks.slice(0, w.stems.length - w.need + 1);
  let n = 0;
  for (let from = 0; n < 5; ) {
    const at = Math.min(...starts.map((m) => low.indexOf(m, from)).filter((x) => x >= 0));
    if (at === Infinity) break;
    // (one word needs no neighbours)
    const near = w.stems.length > 1 ? NEAR : 24;
    const cut = w.stems.length > 1 ? ENDS : /[^\p{L}\p{N}'’]/u;
    const before = low.slice(Math.max(0, at - near), at).split(cut).pop()!;
    const after = low.slice(at, at + near).split(cut)[0];
    const hit = has(stemsOf(before + after), w);
    if (hit) n++;
    from = at + (hit ? Math.max(after.length, 1) : 1);
  }
  return n;
}
/** ...worked out once for each page and topic. */
const counted = new WeakMap<Piece, Map<string, number>>();
function count(p: Piece, name: string, w: Want): number {
  let of = counted.get(p);
  if (!of) counted.set(p, (of = new Map()));
  let n = of.get(name);
  if (n === undefined) of.set(name, (n = names(p.text.toLowerCase(), w)));
  return n;
}

export type FilesOf = { files: MapFile[]; covered: boolean; mentioned: Name[] };
/** The files of every topic of an exam, best first, at most 4 each, and up to 3 that only name it. `uses`: the files the
 *  student chose for a topic. `covered`: at least one of the files is material and Milo can read it. (pure) */
export function filesOf(topics: Topic[], unitWord: string, ix: ClassIndex, uses: Record<string, string[]> = {}): FilesOf[] {
  // ("Chapter 5" by itself has no words to look for: only its own files are its)
  const want = topics.map((t) => wantOf(t.units.length && unitsIn(t.name).length ? "" : t.name));
  const hits: { f: FileEntry; ok: boolean; score: number; pieces: string[]; used: boolean }[][] = topics.map(() => []);
  const only: { f: FileEntry; score: number }[][] = topics.map(() => []);
  for (const f of ix.files) {
    if (f.source === "syllabus") continue;
    const work = NOT_IT.test(f.title);
    const title = [...stemsOf(f.title), ...stemsOf(f.path)];
    const own = unitWord ? [f.title, f.path].map((s) => unitsIn(s).find((u) => u.word === unitWord)).find(Boolean) : undefined;
    topics.forEach((t, k) => {
      const at = f.pieces.map((p) => ({ id: p.id, n: count(p, t.name, want[k]) })).filter((p) => p.n);
      const times = at.reduce((n, p) => n + p.n, 0);
      const used = !!t.key && Object.hasOwn(uses, t.key) && uses[t.key].includes(f.key);
      // a chapter's own files are its material; another chapter's are not, whatever words they share
      const named = !work && (t.units.length && own ? own.units.some((u) => t.units.includes(u)) : has(title, want[k]));
      if (!used && !named && !(f.source === "mine" && (times || has(title, want[k])))) return void (times && only[k].push({ f, score: work ? times - 1e6 : times }));
      const ids = at.sort((a, b) => b.n - a.n).map((p) => p.id);
      hits[k].push({ f, used, ok: f.status === "ok" && f.pieces.length > 0, score: (used ? 1e6 : named ? 1e5 : 0) + times, pieces: (ids.length ? ids : f.pieces.map((p) => p.id)).slice(0, 6) });
    });
  }
  const name = ({ key, title, url }: FileEntry): Name => ({ key, title, url });
  return hits.map((h, k) => {
    const top = h.sort((a, b) => Number(b.ok) - Number(a.ok) || b.score - a.score).slice(0, 4);
    return { files: top.map(({ f, ok, pieces, used }) => ({ ...name(f), pieces: ok ? pieces : [], ...(used ? { used } : {}) }) as MapFile), covered: top.some((x) => x.ok), mentioned: only[k].sort((a, b) => b.score - a.score).slice(0, 3).map((x) => name(x.f)) };
  });
}
