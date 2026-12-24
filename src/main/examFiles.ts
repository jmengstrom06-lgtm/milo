// Which of a class's files are material for a topic. Pure. Milo never decides that from what a page says: a file is
// material when it is named after the topic with nothing in its title that Milo doesn't understand ("Inventory Slides", not
// "Inventory Essay"), or when the student chose it (added it, or tapped "Use it"). The student's no takes any of them off.
// Every other file that names the topic is only somewhere it is mentioned.
import { unitName, unitsIn } from "./examCovers";
import { terms, type ClassIndex, type FileEntry, type Piece } from "./materialIndex";

type Name = { key: string; title: string; url: string };
/** pieces: ids, best first, at most 6. None: a file Milo can't read. used: the student tapped "Use it". */
export type MapFile = Name & { pieces: string[]; used?: true };
type Topic = { key?: string; name: string; detail: string; units: number[] };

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
  // (the longest first: "cycle" leads to fewer places than "cell"; a stem and its words are the same up to the last letter or two: "strategy", "strategies")
  return { stems: all, need: all.length >= 4 ? all.length - 1 : all.length, marks: all.map((s) => s.slice(0, Math.max(2, s.length - 1))).sort((a, b) => b.length - a.length) };
}
const has = (words: string[], w: Want) => w.need > 0 && w.stems.filter((s) => words.includes(s)).length >= w.need;
/** What a file to study from is called, beside its topic. */
const KIND = /^(?:slides?|decks?|powerpoints?|pptx?|pdf|docx?|html?|notes?|lectures?|handouts?|readings?|study|review|references?|formulas?|sheets?|cheat|summary|summaries|introduction|intro|basics|examples?|worked|explained)$/;
/** Which one, and when: "Chapter 6", "Part II", "Oct 12". */
const PLACE = /^(?:chapters?|chs?|units?|modules?|weeks?|parts?|sections?|[ivx]{1,4}|\d+|st|nd|rd|th|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|(?:mon|tues|wednes|thurs|fri|satur|sun)day)$/;
const SMALL = /^(?:and|or|the|an?|of|to|for|in|on|with|by|from|at|my|your|our)$/;
/** "Pricing Guide" teaches, "Textbook Pricing for Fall" sells: only beside a teaching word, or with nothing but the topic. */
const GUIDE = /^(?:guides?|textbooks?)$/;
const STORE = /\b(?:book ?)?(?:stores?|shops?|orders?|admin\w*)\b/i;
/** What a class does, or how it is run: a subtitle or a folder with one of these is not what one studies from. */
const WORK = /\b(?:quiz(?:zes)?|home ?works?|hw|assignments?|problem sets?|worksheets?|pre-?labs?|labs?|laboratory|recitations?|discussions?|projects?|guidelines|rubrics?|checklists?|reflections?|tips|to[- ]?dos?|reminders?|schedule|calendar|syllabus|syllabi|at a glance|by week|welcome|office hours|important dates|information|info|about (?:this|the) (?:course|class)|agenda|reading list|outline|plan|overview|objectives?|goals|zoom|links?|answers?|keys?|solutions?|credit|kahoot|surveys?|posts?|prompts?|due|cancell?ed|sign(?:[- ]?ups?)?|games?|exams?|tests?|essays?|papers?|cases?|simulations?|submissions?|dropbox|attendance|grades?|recordings?|announcements?|part(?:y|ies)|tournaments?|contests?|activit(?:y|ies)|assessments?|(?:knowledge|self|reading)[- ]checks?|check-?ins?|participation|peer reviews?|(?:group|class) ?work|study groups?|exit (?:tickets?|slips?)|forums?|polls?|journals?|reports?|tasks?|drafts?|responses?|feedback|templates?|forms?|bonus|challenges?|presentations?|make-?ups?)\b/giu;
/** (a name is a line, not a page) */
const LINE = 300;
const wordsOf = (text: string) => text.toLowerCase().match(/\p{L}+(?:['’]\p{L}+)*|\p{N}+/gu) ?? [];
const works = (text: string, known: string[]) => (text.match(WORK) ?? []).some((x) => !stemsOf(x).every((s) => known.includes(s)));
/** Is every word of it a teaching word, a number, a small word, or one of these? */
function understood(text: string, known: string[]): boolean {
  if (/\bfor \p{L}+day\b/iu.test(text)) return false;
  const words = wordsOf(text.replace(/\bclass notes\b/gi, "notes"));
  const own = words.filter((w) => !known.includes(stem(w)));
  if (!own.every((w) => KIND.test(w) || PLACE.test(w) || SMALL.test(w) || GUIDE.test(w))) return false;
  return !own.some((w) => GUIDE.test(w)) || own.some((w) => KIND.test(w) || PLACE.test(w)) || (own.length === 1 && words.length > 1);
}
/** The one rule for a title and for a folder: its first part is understood, and so is every part after ":", "-" or a comma,
 *  or that part goes on about the topic and is no course work, after a first part that says what the file is
 *  ("Ch 6 Slides: Cost Flow Assumptions"; not "Week 6: Inventory Bingo"), or as one of a list ("Week 6: Pricing and Channels").
 *  `own`: the words that are no course work here, the topic's; without the name a folder gives its chapter. */
function teaches(name: string, known: string[], own = known): boolean {
  const [head, ...rest] = name.split(/:|–|—|\s-\s|,/).filter((x) => /[\p{L}\p{N}]/u.test(x));
  const about = (x: string) => stemsOf(x).some((s) => s && known.includes(s));
  const kind = !!head && wordsOf(head).some((w) => KIND.test(w));
  return !!head && understood(head, known) && rest.every((x) => understood(x, known) || (!works(x, own) && (kind ? about(x) : /&|\band\b/i.test(x) && x.split(/&|\band\b/i).some((y) => about(y) && understood(y, known)))));
}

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
/** The student's own yes and no: { topic key: [file keys] }. */
export type Chosen = Record<string, string[]>;
/** The files of every topic of an exam, best first, at most 4 each, and up to 3 that only name it. `uses`: the files the
 *  student chose for a topic, `not`: those he took off. `covered`: one of the files is material and Milo can read it. (pure) */
export function filesOf(topics: Topic[], unitWord: string, ix: ClassIndex, uses: Chosen = {}, not: Chosen = {}): FilesOf[] {
  // ("Chapter 5" by itself has no words to look for: only its own files are its)
  const want = topics.map((t) => wantOf(t.units.length && unitsIn(t.name).length ? "" : t.name));
  const parts = topics.map((t) => t.detail.split(/[,;]/).map(wantOf).filter((w) => w.need));
  const hits: { f: FileEntry; ok: boolean; score: number; pieces: string[]; used: boolean }[][] = topics.map(() => []);
  const only: { f: FileEntry; score: number }[][] = topics.map(() => []);
  const says = (of: Chosen, t: Topic, f: FileEntry) => !!t.key && Object.hasOwn(of, t.key) && of[t.key].includes(f.key);
  for (const f of ix.files) {
    if (f.source === "syllabus") continue;
    const name = f.title.slice(0, LINE);
    const folders = f.path.slice(-LINE).split(" > ");
    const title = stemsOf(name);
    // (other topics of the exam in a title are no strange words)
    const others = want.flatMap((w) => (has(title, w) ? w.stems : []));
    const plain = teaches(name, others);
    const unit = (s: string) => (unitWord ? unitsIn(s).find((u) => u.word === unitWord) : undefined);
    const own = unit(name) ?? folders.map(unit).filter(Boolean).pop();
    const kind = wordsOf(name).some((w) => KIND.test(w) || GUIDE.test(w));
    const sold = wordsOf(name).some((w) => GUIDE.test(w)) && STORE.test(f.path);
    topics.forEach((t, k) => {
      const w = want[k];
      const at = f.pieces.map((p) => ({ id: p.id, n: count(p, t.name, w) })).filter((p) => p.n);
      const times = at.reduce((n, p) => n + p.n, 0);
      const named = has(title, w);
      const mine = (u: ReturnType<typeof unit>) => !!t.units.length && !!u && u.units.some((n) => t.units.includes(n));
      // the topic's words, its details, and what the class's own folder calls its chapter
      const called = t.units.flatMap((n) => folders.flatMap((x) => stemsOf(unitName(x, n, unitWord, true)?.name ?? "")));
      const topical = [...others, ...w.stems, ...parts[k].flatMap((d) => d.stems)].filter(Boolean);
      const known = [...topical, ...called].filter(Boolean);
      // a folder says what a file is about only when it passes the rule itself, and none around it is course work
      const good = folders.filter((x) => teaches(x, known, topical));
      const clean = !folders.some((x) => works(x, topical));
      const inFolder = clean && has([...title, ...good.flatMap(stemsOf)], w);
      const listed = inFolder && !works(name, topical) && parts[k].some((d) => name.split(/,|&|\band\b/i).some((x) => has(stemsOf(x), d) && understood(x, known)));
      const byName =
        !sold &&
        (t.units.length && own // a chapter's own files are its material; another chapter's are not, whatever words they share
          ? mine(own) && teaches(name, known, topical) && (unit(name) ? kind || clean : clean && good.some((x) => mine(unit(x))))
          : (teaches(name, known, topical) && (named ? kind || clean : inFolder)) || listed);
      const used = says(uses, t, f);
      const its = used || (!says(not, t, f) && (byName || (f.source === "mine" && (times > 0 || named))));
      if (!its) {
        const near = times + (named || byName || mine(unit(name)) ? 1 : 0);
        // (a title that names it and still isn't its material is most often course work)
        return void (near && only[k].push({ f, score: near + (plain ? 1e6 : named ? -1e6 : 0) }));
      }
      const ids = at.sort((a, b) => b.n - a.n).map((p) => p.id);
      hits[k].push({ f, used, ok: f.status === "ok" && f.pieces.length > 0, score: (used ? 1e6 : byName ? 1e5 : 0) + times, pieces: (ids.length ? ids : f.pieces.map((p) => p.id)).slice(0, 6) });
    });
  }
  const plainly = ({ key, title, url }: FileEntry): Name => ({ key, title, url });
  return hits.map((h, k) => {
    const top = h.sort((a, b) => Number(b.ok) - Number(a.ok) || b.score - a.score).slice(0, 4);
    return { files: top.map(({ f, ok, pieces, used }) => ({ ...plainly(f), pieces: ok ? pieces : [], ...(used ? { used } : {}) }) as MapFile), covered: top.some((x) => x.ok), mentioned: only[k].sort((a, b) => b.score - a.score).slice(0, 3).map((x) => plainly(x.f)) };
  });
}
