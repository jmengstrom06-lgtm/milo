// Turn an assignment's instructions (D2L + attached prompt + syllabus) into an exact spec Milo writes to:
// every required part, its length and structure, the source rules, the voice and format, what the student must
// choose (topics), and what only the student knows (their own experiences), asked in a short form first.
// Nothing personal is ever made up. Normalizing and the compliance check are pure (tested).

import { callTool, persona } from "./brain";
import { log as bb } from "./blackbox";
import { models } from "./gateway";

export type SpecPart = { heading: string; goal: string; words: number; components: string[]; sources: number; experience: boolean };
export type Spec = {
  title: string;
  style: "APA" | "MLA" | "Chicago";
  voice: string;
  totalWords: number;
  parts: SpecPart[];
  sourceRule: { minTotal: number; perPart: number; scholarly: boolean; notCounted: string };
  choices: { id: string; question: string; options: string[]; pick: number }[];
  questions: { id: string; question: string; hint: string; part: string }[];
  checks: string[];
  aiPolicy: string;
  /** The course's own textbooks/readings the student may cite (not counted toward a source minimum). */
  textbooks: { reference: string; names: string[]; year?: number }[];
};
export type Answers = Record<string, string | string[]>;

const SPEC_TOOL = {
  name: "assignment_spec",
  description: "Exactly what this assignment requires.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "A specific working title." },
      style: { type: "string", enum: ["APA", "MLA", "Chicago", "unspecified"] },
      voice: { type: "string", description: "e.g. 'first person, reflective, professional'." },
      total_words: { type: "number", description: "Total target words (pages x 275 for double-spaced pages)." },
      part_headings: { type: "array", items: { type: "string" }, description: "EVERY required part in order, matching the instructions exactly (e.g. six topic entries + a synthesis). If parts depend on topics the student chooses, name them generically ('Topic entry 1 (OB)')." },
      source_rule: {
        type: "object",
        properties: {
          min_total: { type: "number" },
          per_part: { type: "number" },
          scholarly: { type: "boolean", description: "Peer-reviewed / scholarly sources required?" },
          not_counted: { type: "string", description: "What doesn't count toward the minimum (e.g. 'the assigned textbooks')." },
        },
        required: ["min_total", "per_part", "scholarly", "not_counted"],
      },
      choices: {
        type: "array",
        description: "ONLY when the instructions explicitly tell the student to choose something (e.g. 'select 3 OB topics from the assigned reading'), with the real options listed in the material. Empty otherwise: a topic Milo can decide, or one already given, is not a choice.",
        items: { type: "object", properties: { id: { type: "string" }, question: { type: "string" }, options: { type: "array", items: { type: "string" } }, pick: { type: "number" } }, required: ["id", "question", "options", "pick"] },
      },
      questions: {
        type: "array",
        description: "ONLY when the instructions require the student's own experiences, reflection, situation or opinions (journals, reflections, application sections): what only they know, plain friendly wording, one per needed situation, at most 6. Empty for research papers, briefs, reports, analyses and problem sets that don't ask about the student.",
        items: { type: "object", properties: { id: { type: "string" }, question: { type: "string" }, hint: { type: "string", description: "What a good answer includes, e.g. 'what happened, who was involved, what you did'." }, part: { type: "string", description: "Which part it's for, or 'all'." } }, required: ["id", "question", "hint", "part"] },
      },
      checks: { type: "array", items: { type: "string" }, description: "Each requirement as a short checklist line (to verify the finished work)." },
      ai_policy: { type: "string", description: "What the material says about AI use, quoted briefly. Empty if nothing." },
      textbooks: {
        type: "array",
        description: "The course's required textbooks or assigned readings named in the material, so they can be cited. Empty if none are named. Never invent details that aren't given.",
        items: {
          type: "object",
          properties: {
            reference: { type: "string", description: "The full reference-list entry in the assignment's style, using only details in the material (authors, year, title, edition, publisher)." },
            author_last_names: { type: "array", items: { type: "string" } },
            year: { type: "number" },
          },
          required: ["reference", "author_last_names"],
        },
      },
    },
    required: ["title", "style", "voice", "total_words", "part_headings", "source_rule", "choices", "questions", "checks", "ai_policy", "textbooks"],
  },
};

const num = (x: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(x));
  return isFinite(n) && n >= lo ? Math.min(hi, n) : d;
};
/** Lists sometimes come back as JSON text instead of a list: accept both. (pure) */
export function arr(x: unknown): Record<string, unknown>[] {
  if (Array.isArray(x)) return x as Record<string, unknown>[];
  if (typeof x === "string") {
    try {
      const v = JSON.parse(x);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}
const str = (x: unknown, n = 400) => (typeof x === "string" ? x.trim().slice(0, n) : "");
/** Textbook surnames and year, read from the printed APA reference (pure). Names in the AI's own fields can come back
 *  as "Hitt, M. A." or one joined string, which made every textbook citation "not in the reference list". */
const INITIALS = /\s*(?:\p{Lu}\.\s*-?\s*)+/gu;
export function surnamesFromReference(reference: string): string[] | null {
  const m = /\((\d{4})[a-z]?\)/.exec(reference);
  const block = (m ? reference.slice(0, m.index) : "").trim();
  if (!block) return null;
  const names: string[] = [];
  const re = /(\p{L}[\p{L}'\u2019\- ]*?),\s*(?:\p{Lu}\.\s*-?\s*)+/gu;
  let hit: RegExpExecArray | null;
  while ((hit = re.exec(block))) {
    if (!names.length && hit.index !== 0) return null; // the block must start with an author, not a title
    names.push(hit[1].replace(/^(?:and|&)\s+/i, "").trim());
  }
  return names.filter(Boolean).length ? names : null;
}
/** Plain surnames from the AI's list: drop initials, split joined strings on "&", "and", ";" and commas. (pure) */
export function cleanSurnames(list: unknown[]): string[] {
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    for (const piece of item.split(/\s*(?:&|;|\band\b)\s*/i))
      for (const n of piece.replace(INITIALS, " ").split(",")) {
        const name = n.trim().replace(/\s+et al\.?$/i, "");
        if (name) out.push(name);
      }
  }
  return out;
}
const validYear = (x: unknown) => {
  const n = Math.round(Number(x));
  return isFinite(n) && n >= 1900 && n <= 2100 ? n : undefined;
};
/** The 4-digit year of the reference's first "(YYYY)"; "(6th ed.)" is not a year. */
const yearFromReference = (reference: string) => {
  const m = /\((\d{4})[a-z]?\)/.exec(reference);
  return m ? validYear(m[1]) : undefined;
};
// ---------- the textbooks printed in the brief, read by code (the AI sometimes leaves them out of the spec) ----------
// An entry is returned only when its end is SURE: the end of the line, the next reference, a link or ISBN, or a clear new
// sentence. Anything else leaves the whole entry out: a missing book is better than a cut one.
// Every repeat below is bounded and runs on text whose blank space is already single spaces, so it stays fast on any brief.
const BOOK_CUE = /(?<![\p{L}-])(?:(?:required|course|assigned|recommended) (?:textbook|text|book|reading)s?(?!\p{L})|(?:textbook|text)s? ?:)/iu;
const PARTICLE = "(?:(?:de|del|della|der|den|di|da|du|dos|das|la|le|van|von|ter|ten) ){0,3}";
const SURNAME = `${PARTICLE}\\p{Lu}[\\p{L}'\u2019-]{1,40}(?: ${PARTICLE}\\p{Lu}[\\p{L}'\u2019-]{1,40}){0,2}`;
const AUTHOR = `(?!(?:And|See|Read|Use|Buy|In|Also) )${SURNAME}, \\p{Lu}\\.(?: ?-?\\p{Lu}\\.){0,4}(?:, (?:Jr\\.|Sr\\.|III?|IV))?`;
/** "Surname, I. I., & Surname, I. (YYYY). ", at one exact place. */
const REF_START = new RegExp(`${AUTHOR}(?:(?:,? (?:&|and) |, )${AUTHOR}){0,20} \\((\\d{4})[a-z]?\\)\\. `, "uy");
/** Where a reference can start: after a sentence, a colon, a bullet, or "is", "see" and the like. Never after a name. */
const REF_PLACE = /(?:[.;:!?)\]*\u2022\u2013\u2014-]| (?:is|are|includes?|see|read|use|buy)) (?:and )?/giu;
const BULLET = /^ ?(?:(?:[-*\u2022\u00b7\u25aa\u25e6\u2013\u2014]|\(?\d{1,2}[.)]) ?){0,2}/u;
/** Words that say the reference after them only shows the format; the second kind only beside a style word. */
const SAMPLE =
  /\b(?:examples?|samples?|exemplars?|template|to illustrate|as an illustration|look(?:s|ing)? (?:\p{L}+ ){0,2}like|like (?:this|so|the following)|this format|formatted|model(?:led|ed) (?:on|after)|models? (?:\p{L}+ ){0,3}(?:references?|citations?|entry|entries|format|listing))(?![\p{L}'\u2019-])|(?:^|[.:;!?(] ?)model:|\be\.g\.|\bex[.:]/iu;
/** "Example textbook: ...", "Sample entry for a course book: ...": the word stands right in front of the cue. */
const SAMPLE_CUE = /\b(?:examples?|samples?|model)(?: (?:of|for|an?|the|your|APA|MLA|references?|citations?|entry|entries|listing))*:? ?$/i;
const MAYBE_SAMPLE = /\b(?:such as|as follows|in the form|for instance)\b/i;
const STYLE_WORD = /\b(?:APA|MLA|cit(?:e[ds]?|ing|ations?)|references?|format(?:s|ting)?)\b/i;
/** The period of these never ends a sentence ("D.", "U.S.", "St."); a company's "Inc." may, or may not. */
const SHORT_WORD = /(?:^|[(/&-])(?:(?:\p{Lu}\.-?){1,5}|(?:St|Ste|Mt|Ft|Wm|Chas|Geo|Jas|Thos|Dr|Mr|Mrs|Ms|Vol|No|vs|Univ)\.)$/u;
const COMPANY_WORD = /^(?:Co|Cos|Corp|Inc|Ltd|Pty|Bros|Pubs?|Publ|Assoc)\.$/;
const PUBLISHER_WORD = /^(?:\p{Lu}[\p{L}'\u2019&./-]*|&|of|and|the|for|in|de|du|la|et|und)$/u;
/** An edition as its own sentence: "Eighteenth Edition.", "18th ed.", "(6th ed.).". */
const EDITION = /^(?:\([^()]{1,60}\)|(?:Rev\. )?(?:[\p{L}\d][\p{L}\d'\u2019-]{0,20} ){0,5}(?:[Ee]d(?:ition|n)?|ED(?:ITION)?))(?:\. |\.?$)/u;
/** A chapter, an article, or a second reference inside: never a course book. */
const NOT_A_BOOK = /\((?:[^()\d]{1,80}, )?Eds?\.[,)]|\bpp?\. ?\d|\d ?\(\d[\d\u2013-]{0,8}\)|\b[Ii]n (?:\p{Lu}\. ){1,3}\p{Lu}|\(\d{4}[a-z]?\)|\b(?:Journal|Quarterly|Magazine)\b[^.]{0,60}\.?$|\bReview\.?$/u;
const LINK = /^[([\u2013\u2014-]? ?(?:https?:|www\.|doi\b|e?-?ISBN|(?:Retrieved|Available) from )/i;
/** Words that begin a sentence about the book; none of them is part of a publisher's name. */
const OPENERS = new Set(
  ("additional all also any available be both bring buy chapter chapters check complete copies do don't each earlier either every get have if it make must no note older optional " +
    "order our please purchase read recommended rent required reserve see students submit supplemental supplementary there these they this used use we will write you your").split(" "),
);
const HEADINGS = new Set("in office due week exam class professor instructor grading thanks thank questions".split(" "));
/** Behind a publisher's first word these begin the next thing on the line: "Pearson Instructor: Dr. Jane Smith". */
const LABELS = new Set("instructor instructors professor prof dr prerequisite prerequisites corequisite corequisites hours exam midterm syllabus semester room email phone monday tuesday wednesday thursday friday".split(" "));
/** "New York: ", "Upper Saddle River, NJ: ", "London, England: " before a publisher; any other word with a colon is a label. */
const PLACE =
  /^(?:[^:]{2,40}, (?:[A-Z]{2}|D\.C\.|England|UK|U\.K\.|Canada|Ontario)|New York(?: City)?|Boston|Chicago|London|Cambridge|Oxford|Philadelphia|San Francisco|San Diego|Los Angeles|Thousand Oaks|Englewood Cliffs|Upper Saddle River|Hoboken|Washington|Princeton|Toronto|Paris|Berlin|Amsterdam|Belmont|Mason|Cincinnati|Burr Ridge|Homewood|Reading|Berkeley|Stanford|Dallas|Austin|Fort Worth|New Haven|Indianapolis|Westport|Mahwah|Hillsdale|Dordrecht|Heidelberg|Sydney|Melbourne|Los Altos|Menlo Park):$/;
const plainWord = (w: string) => w.replace(/[^\p{L}'\u2019]/gu, "").replace(/\u2019/g, "'").toLowerCase();
const refAt = (s: string, at: number) => {
  REF_START.lastIndex = at;
  return REF_START.exec(s);
};
const PRINTED_AUTHOR = new RegExp(`^(?:and )?${AUTHOR}(?=[ ,;])[^\\d]{0,200}\\(\\d{4}`, "u");
const isName = (s: string) => /^\p{Lu}/u.test(s) && s.split(" ").every((w) => PUBLISHER_WORD.test(w.replace(/[,:]$/, "")));
/** "Bring it to class.", "(Required)": a sentence about the book. */
function talksAbout(rest: string): boolean {
  const m = /^([([\u2013\u2014-]?) ?(\p{L}[\p{L}'\u2019]{0,20})(?:[.:!?)\]]|,? [\p{Ll}\d]|$)/u.exec(rest);
  return !!m && OPENERS.has(plainWord(m[2])) && (!!m[1] || /^\p{Lu}/u.test(m[2]));
}
/** Is what begins at `at` surely not a part of the reference before it? */
function newStart(s: string, at: number): boolean {
  const rest = s.slice(at, at + 700);
  if (!rest || LINK.test(rest) || PRINTED_AUTHOR.test(rest.slice(BULLET.exec(rest)?.[0].length ?? 0))) return true;
  const year = rest.search(/ \(\d{4}/); // "Pearson. Example reference: Smith, J. (2018)": a sample is shown
  if (year > 0 && /^[\p{Lu}(]|^e\.g\./u.test(rest) && SAMPLE.test(rest.slice(0, year))) return true;
  if (!talksAbout(rest)) return false;
  // "Make it stick. Wiley.": a name behind it may be the real publisher
  return !rest.split(/[.?!)] /).slice(1).some((x) => isName(x.replace(/\.$/, "")) && !OPENERS.has(plainWord(x.split(" ")[0])));
}
/** A line that may be the rest of the one above: "Pocket Books.", "[E-book]." */
const goesOn = (line: string) => (/^[([]/.test(line) && !newStart(line, 0)) || (line.endsWith(".") && isName(line.slice(0, -1)));
/** The end of the book whose title begins at `at`, or 0 when it is not sure. `below`: the text the next line may go on with. */
function endOfBook(s: string, at: number, below: string): number {
  let depth = 0;
  let unclear = false;
  let p = 0;
  let word = at;
  const stop = Math.min(s.length, at + 400);
  for (let i = at; i < stop && !p; i++) {
    const c = s[i];
    if (c === " ") word = i + 1;
    else if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    if (depth || !/[.?!)]/.test(c) || s[i + 1] !== " ") continue;
    const short = c === "." && SHORT_WORD.test(s.slice(Math.max(word, i - 12), i + 1));
    if (c !== ")" && !short) p = i + 2;
    else if (talksAbout(s.slice(i + 2, i + 40))) return 0;
    else if (/[\p{Lu}\d]/u.test(s[i + 2] ?? "")) {
      if (c === ")") return 0; // "ORGB (6th ed.) Cengage.": no period between title and publisher
      unclear ||= s[i - 2] === " " || s[i - 2] === "."; // "Plan B. Wiley.", "the U.S. Wiley.": is the title over?
    }
  }
  if (unclear && !/ ed(?:\.|ition)[^()]{0,30}\)\. $/i.test(s.slice(Math.max(at, p - 60), p))) return 0; // sure only behind "(3rd ed.)."
  if (!p) return 0;
  for (let n = 0, m; n < 3 && (m = EDITION.exec(s.slice(p, p + 160))); n++) p += m[0].length;
  const first = p;
  let end = 0;
  for (let n = 0; n < 14 && p < s.length; n++) {
    if (refAt(s, p)) return 0; // no publisher, or no period behind it ("Cengage Hitt, M. A."): where it ends is a guess
    const gap = s.indexOf(" ", p);
    const next = gap < 0 ? s.length : gap + 1;
    const raw = s.slice(p, next).trim();
    if (/^[([\u2013\u2014-]/.test(raw) || LINK.test(raw)) return end && newStart(s, p) ? end : 0;
    const w = raw.replace(/[,:;]$/, "");
    if (!PUBLISHER_WORD.test(w) || OPENERS.has(plainWord(w)) || w === "In") return 0;
    if (p === first && (!/^\p{Lu}/u.test(w) || HEADINGS.has(plainWord(w)))) return 0;
    if (p !== first && LABELS.has(plainWord(w))) return 0;
    end = p + w.length;
    if (raw.endsWith(":") && !PLACE.test(s.slice(first, end + 1))) return 0;
    if (raw.endsWith(";")) return (next === s.length && !below) || PRINTED_AUTHOR.test(s.slice(next, next + 700)) ? end : 0;
    if (w === raw) {
      const short = SHORT_WORD.test(w);
      if (next === s.length) return !short && (!below || (w.endsWith(".") && !COMPANY_WORD.test(w) && !goesOn(below))) ? end : 0;
      if (w.endsWith(".") && !short) {
        if (newStart(s, next)) return end;
        if (!COMPANY_WORD.test(w) || !/^(?:&|(?:Co|Inc|Ltd|Corp)\b)/.test(s.slice(next, next + 5))) return 0; // "& Co. Ltd."
      }
      if (p !== first && /^\p{Lu}\.\p{Lu}\./u.test(w)) return 0; // "Elsevier B.V. Thanks."
    }
    p = next;
  }
  return 0;
}
/** May a reference begin here? `before` is the text since the last entry. Not behind another author ("Nelson, D. L.; Quick,
 *  J. C. (2019)"), and not when the first surname may hold the end of the text before it ("Cengage Hitt, M. A."). */
function mayStart(before: string, last: "" | "read" | "left out", ref: string, lead: string): boolean {
  const text = before.replace(/(?:^| )and $/i, "").trim();
  const next = text === "" || text === "." || text === ";";
  const surname = ref.split(",")[0];
  const sureName = !surname.includes(" ") || new RegExp(`^${PARTICLE}\\p{Lu}[^ ]*$`, "u").test(surname.replace(/^\p{Lu}(?=\p{Ll}{1,4} )/u, (c) => c.toLowerCase()));
  const lineStart = !last && /^(?:|.*:)$/.test(lead.trim()) && BULLET.exec(before)?.[0] === before;
  if (!sureName && !lineStart && !(last === "read" ? next : text.endsWith(":"))) return false;
  if (last === "read" && next) return true;
  if (text.endsWith(";") || SHORT_WORD.test(text.split(" ").pop()!.replace(/[.:,]+$/, "."))) return false;
  if (last === "left out") return true;
  if (isName(/(?:^|[:.] )([^:.]+)[:.]$/.exec(text)?.[1] ?? "")) return false; // "Debra Nelson. Quick, J. C. (2019)"
  return !/(?<!\p{L})\p{Lu}\.|, \p{Lu}\p{Ll}|\p{Ll} (?!I[IVX]|V)\p{Lu}{1,2}[:.,]/u.test(text);
}
/** The books on one line; `lead` is the text before its cue. ok = false: the lines after it are not its list. */
function booksOnLine(s: string, lead: string, below: string): { books: Spec["textbooks"]; ok: boolean } {
  const books: Spec["textbooks"] = [];
  let last: Parameters<typeof mayStart>[1] = "";
  const isSample = (text: string, after: string) => {
    // (the title of a book that was left out says nothing: "Statistics by example. Wiley ...")
    const before = last === "left out" ? text.replace(/^[^.?!]*(?:[.?!](?! )[^.?!]*)*[.?!] /, "") : text;
    return SAMPLE.test(before) || SAMPLE_CUE.test(lead.replace(BOOK_CUE, "")) || (MAYBE_SAMPLE.test(before) && STYLE_WORD.test(`${lead} ${before} ${after}`));
  };
  let from = 0;
  let at = BULLET.exec(s)?.[0].length ?? 0;
  for (;;) {
    const before = s.slice(from, at);
    const m = refAt(s, at);
    if (m) {
      const title = at + m[0].length;
      const end: number = mayStart(before, last, m[0], lead) ? endOfBook(s, title, below) : 0;
      if (isSample(before, s.slice(end || title))) return { books, ok: false };
      const reference = s.slice(at, end);
      const names: string[] | null = end && !NOT_A_BOOK.test(s.slice(title, end)) ? surnamesFromReference(reference) : null;
      const year = validYear(m[1]);
      last = names && year ? "read" : "left out";
      if (names && year) books.push({ reference, names, year });
      from = last === "read" ? end : title;
    }
    REF_PLACE.lastIndex = m ? from - 1 : Math.max(0, at - 1);
    const place = REF_PLACE.exec(s);
    if (!place) break;
    at = place.index + place[0].length;
  }
  // a line that stops inside a row of authors: the next line begins with the second one
  const tail = s.slice(from).trim();
  const open = /(?:[,&/|+]| and| with)$/i.test(tail) || (tail.length > 1 && tail.endsWith(";")) || SHORT_WORD.test(tail.split(" ").pop()!);
  return { books, ok: !open && !isSample(tail, "") };
}
/** The course books printed in the brief as APA references after a cue ("Required texts: ..."), word for word. Unsure =
 *  left out; nothing is completed. (pure) */
export function textbooksInBrief(brief: string): Spec["textbooks"] {
  const out: Spec["textbooks"] = [];
  const lines = brief.split(/\r?\n/).map((l) => l.normalize("NFC").replace(/\s+/g, " ").trim());
  const beginsRef = (l: string) => !!refAt(l, BULLET.exec(l)?.[0].length ?? 0);
  let list = false; // the lines right after a cue, while they begin with a reference
  lines.forEach((line, i) => {
    if (!line && list && lines[i - 1].endsWith(":")) return; // one blank line between "Required texts:" and its list
    const listed = list && beginsRef(line);
    const cue = listed ? null : BOOK_CUE.exec(line);
    list = false;
    if (!listed && !cue) return;
    const below = lines[i + 1] ?? "";
    const closed = !below || beginsRef(below) || /^(?:[-*\u2022\u00b7\u25aa\u25e6]|\(?\d{1,2}[.)]) /u.test(below);
    const from = cue ? cue.index + cue[0].length : 0;
    const got = booksOnLine(line.slice(from), line.slice(0, from), closed ? "" : below);
    out.push(...got.books);
    list = got.ok;
  });
  return out;
}
/** The same surname? The spec's list may hold the whole name: "Stephen P. Robbins", "Robbins, S. P.", printed "Robbins". */
const sameName = (a = "", b = "") => {
  const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u2019/g, "'").toLowerCase();
  const surname = (s: string) => plain(s).split(",")[0].replace(/ (?:jr|sr|ii|iii|iv)\.?$/, "").trim();
  return !!surname(b) && ` ${surname(a)}`.endsWith(` ${surname(b)}`);
};
/** The spec's textbooks plus each one printed in the brief that is not among them, listed ones first, at most 6. (pure) */
export function withBriefTextbooks(list: Spec["textbooks"], brief: string): Spec["textbooks"] {
  const out = [...list];
  for (const b of textbooksInBrief(brief)) {
    const same = (x: Spec["textbooks"][number]) => sameName(x.names[0], b.names[0]);
    if (out.some((x) => same(x) && x.year === b.year)) continue;
    const noYear = out.findIndex((x) => same(x) && !x.year);
    if (noYear >= 0) out[noYear] = b;
    else if (out.length < 6) out.push(b);
  }
  return out;
}
/** The model's source_rule (an object, or JSON text) as a clean rule; anything unreadable is the empty rule. (pure) */
function readSourceRule(x: unknown): Spec["sourceRule"] {
  const sr = ((typeof x === "string" ? (() => { try { return JSON.parse(x); } catch { return {}; } })() : x) || {}) as Record<string, unknown>;
  return { minTotal: num(sr.min_total, 0, 60, 0), perPart: num(sr.per_part, 0, 10, 0), scholarly: !!sr.scholarly, notCounted: str(sr.not_counted, 200) };
}
/** True only for the all-empty rule: nothing was read from the brief. (pure) */
export function sourceRuleUnread(sr: Spec["sourceRule"]): boolean {
  return sr.minTotal === 0 && sr.perPart === 0 && !sr.scholarly && sr.notCounted === "";
}
const SRC_NOUN = "(?:sources?|references?|articles?|citations?|(?:peer[- ]reviewed|scholarly)(?:\\s+works?)?)";
const SRC_NUM = "(?<![\\d,.])(?:\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?![\\d,])";
const SRC_CUE = "(?:at\\s+least|(?:not|no)\\s+fewer\\s+than|minimum(?:\\s+of)?|min\\.?|must\\s+(?:include|cite|use|have)|required?)";
const SRC_UNIT = /\b(?:pages?|words?|paragraphs?|points?|minutes?|hours?|days?|slides?|lines?|sentences?)\b/i;
const SRC_MOD = "(?:qualifying|distinct|scholarly|peer[- ]reviewed|academic|outside|credible|different|separate|unique|additional|external|primary|secondary)";
const SRC_PATTERNS = [
  new RegExp(`${SRC_CUE}\\s+(${SRC_NUM})\\b([^.;\\n]{0,60}?)\\b${SRC_NOUN}\\b`, "gi"), // at least 5 ... sources
  new RegExp(`\\b${SRC_NOUN}\\b([^.;\\n]{0,60}?)${SRC_CUE}\\s+(${SRC_NUM})\\b(?!\\s*${SRC_UNIT.source})`, "gi"), // sources (minimum 5)
  new RegExp(`(${SRC_NUM})\\b((?:[\\s-]+${SRC_MOD})*)\\s+${SRC_NOUN}\\b`, "i"), // 5 scholarly sources (no g flag: it is used with .test(), which would keep state between calls)
];
/** Does the brief itself state a source COUNT (a minimum or required number tied to sources)? A count of pages,
 *  words and the like, or "a source or two", is not one. (pure) */
export function statesSourceMinimum(brief: string): boolean {
  if (!brief) return false;
  const [a, b, c] = SRC_PATTERNS;
  for (const m of brief.matchAll(a)) if (!SRC_UNIT.test(m[2])) return true;
  for (const m of brief.matchAll(b)) if (!SRC_UNIT.test(m[1])) return true;
  return c.test(brief);
}

/** Clean what the model returned into a usable spec. Parts' words add up to the total. (pure) */
export function cleanSpec(raw: Record<string, unknown>): Spec {
  const parts = arr(raw.parts).slice(0, 14).map((p: Record<string, unknown>) => ({
    heading: str(p.heading, 120) || "Section",
    goal: str(p.goal, 500),
    words: num(p.words, 50, 4000, 300),
    components: (Array.isArray(p.components) ? p.components : arr(p.components)).map((c) => str(c, 400)).filter(Boolean).slice(0, 8),
    sources: num(p.sources, 0, 10, 0),
    experience: !!p.experience,
  }))
    // the reference list (and a title page) are made by Milo, not written as parts
    // ("References (APA)" too: a part made of the list once failed the bench as "needs more sources", JAK-12)
    .filter((p) => !/^(references?|works cited|bibliography|reference list|references? (?:list|page)|works cited (?:list|page)|citations|title page|cover page)$/i.test(p.heading.replace(/^(part|section)\s*\d+\s*[:.-]\s*/i, "").replace(/\s*\([^)]*\)\s*/g, " ").trim()));
  const sum = parts.reduce((n, p) => n + p.words, 0);
  const total = num(raw.total_words, 100, 15000, sum || 800);
  // the parts' own lengths (worked out from "three pages each") win; a stated total only ever stretches short parts
  if (parts.length && sum && sum < total * 0.85) for (const p of parts) p.words = Math.max(60, Math.round((p.words / sum) * total));
  const style = (["APA", "MLA", "Chicago"] as const).includes(raw.style as never) ? (raw.style as Spec["style"]) : "APA";
  return {
    title: str(raw.title, 160) || "Assignment",
    style,
    voice: str(raw.voice, 200),
    totalWords: parts.length ? parts.reduce((n, p) => n + p.words, 0) : total,
    parts,
    sourceRule: readSourceRule(raw.source_rule),
    choices: arr(raw.choices)
      .map((c: Record<string, unknown>, i) => ({ id: str(c.id, 40) || `c${i}`, question: str(c.question, 200), options: (Array.isArray(c.options) ? c.options : []).map((o) => str(o, 120)).filter(Boolean).slice(0, 24), pick: num(c.pick, 1, 12, 1) }))
      .filter((c) => c.question && c.options.length)
      .slice(0, 4),
    questions: arr(raw.questions)
      .map((q: Record<string, unknown>, i) => ({ id: str(q.id, 40) || `q${i}`, question: str(q.question, 300), hint: str(q.hint, 200), part: str(q.part, 120) || "all" }))
      .filter((q) => q.question)
      .slice(0, 8),
    checks: (Array.isArray(raw.checks) ? raw.checks : arr(raw.checks)).map((c) => str(c, 200)).filter(Boolean).slice(0, 14),
    aiPolicy: str(raw.ai_policy, 400),
    textbooks: arr(raw.textbooks)
      .map((b: Record<string, unknown>) => {
        const reference = str(b.reference, 300);
        const aiNames = cleanSurnames(Array.isArray(b.author_last_names) ? b.author_last_names : arr(b.author_last_names));
        // the printed reference is the truth; the AI's fields are only a fallback (an entry with no AI names is dropped as before)
        const names = aiNames.length ? (surnamesFromReference(reference) ?? aiNames) : [];
        return { reference, names: names.map((n) => str(n, 60)).filter(Boolean).slice(0, 6), year: yearFromReference(reference) ?? validYear(b.year) };
      })
      .filter((b) => b.reference && b.names.length)
      .slice(0, 6),
  };
}

const PARTS_TOOL = {
  name: "assignment_parts",
  description: "Each required part in detail.",
  input_schema: {
    type: "object",
    properties: {
      parts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            heading: { type: "string" },
            goal: { type: "string", description: "What this part must do, one sentence." },
            words: { type: "number" },
            structure: { type: "string", description: "The required structure inside this part with any weights, separated by ' | ', e.g. 'Frame and explain (about 25%): define, theory, distinguish, management question | Synthesize research (about 35%): ... | Apply and test (about 40%): ...'. Empty if none." },
            sources: { type: "number", description: "Minimum sources this part must cite." },
            experience: { type: "boolean", description: "Needs the student's own real experience/situation?" },
          },
          required: ["heading", "goal", "words", "structure", "sources", "experience"],
        },
      },
    },
    required: ["parts"],
  },
};
export let lastSpecError = "";
export async function buildSpec(brief: string): Promise<Spec | null> {
  const askSpec = () => callTool<Record<string, unknown>>(
    {
      model: models.smart(),
      max_tokens: 16000,
      system: `${persona()}\nYou read a college assignment's full instructions (from the course site, attached prompt and syllabus) and write down EXACTLY what it requires. Follow the instructions literally: every part, count, length, structure, percentage, source rule and format detail they state. Never shrink or simplify the work. When they say to choose from the assigned reading/topics, list the real options from the material. Ask the student only for what only they know.`,
      tools: [SPEC_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: brief.slice(0, 40000) }],
    },
    SPEC_TOOL.name
  ).catch((e) => ({ ok: false as const, text: (e as Error).message }));
  const r = await askSpec();
  if (!r.ok) {
    lastSpecError = r.text.slice(0, 300);
    bb("assignment", "spec_failed", { error: lastSpecError });
    return null;
  }
  // the source rule sometimes comes back empty though the brief states a count: ask once more, take only its source_rule
  if (sourceRuleUnread(readSourceRule(r.data.source_rule)) && statesSourceMinimum(brief)) {
    const retry = await askSpec();
    const sr = retry.ok ? readSourceRule(retry.data.source_rule) : null;
    const fixed = !!sr && (sr.minTotal > 0 || sr.perPart > 0);
    if (fixed && retry.ok) r.data.source_rule = retry.data.source_rule;
    bb("assignment", "spec_source_rule_retry", { fixed });
  }
  // the parts in detail, as their own smaller step (one big nested answer came back garbled on long assignments)
  const heads = (Array.isArray(r.data.part_headings) ? r.data.part_headings : arr(r.data.part_headings)).map((h) => String(h)).filter(Boolean);
  const pr = await callTool<Record<string, unknown>>(
    {
      model: models.smart(),
      max_tokens: 12000,
      system: `${persona()}\nDetail each required part of a college assignment exactly as its instructions say: same parts, same order, every structure element and weight, real lengths (pages x 275 words).`,
      tools: [PARTS_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `${brief.slice(0, 40000)}\n\nThe required parts, in order:\n${heads.map((h, i) => `${i + 1}. ${h}`).join("\n")}\nTotal length: about ${r.data.total_words} words.` }],
    },
    PARTS_TOOL.name
  ).catch((e) => ({ ok: false as const, text: (e as Error).message }));
  if (!pr.ok) {
    lastSpecError = `parts: ${pr.text.slice(0, 280)}`;
    bb("assignment", "spec_failed", { error: lastSpecError });
    return null;
  }
  const parts = arr(pr.data.parts).map((p) => ({ ...p, components: typeof p.structure === "string" ? (p.structure as string).split(/\s*\|\s*/).filter(Boolean) : p.components }));
  const s = cleanSpec({ ...r.data, parts });
  if (!s.parts.length) lastSpecError = `no parts in the answer (headings: ${heads.length}, parts: ${typeof pr.data.parts})`;
  bb("assignment", "spec", { parts: s.parts.length, words: s.totalWords, minSources: s.sourceRule.minTotal, choices: s.choices.length, questions: s.questions.length, style: s.style });
  return s.parts.length ? s : null;
}

export type Written = { heading: string; words: number; sources: number; placeholders: number; steps?: number };
/** Did the finished work meet the spec? One line per requirement, true when met. (pure) */
export function complianceOf(spec: Spec, done: Written[], distinctSources: number): { ok: boolean; label: string }[] {
  const out: { ok: boolean; label: string }[] = [];
  out.push({ ok: done.length >= spec.parts.length, label: `${done.length} of ${spec.parts.length} parts` });
  const total = done.reduce((n, d) => n + d.words, 0);
  out.push({ ok: total >= spec.totalWords * 0.9, label: `${total.toLocaleString()} words (needs about ${spec.totalWords.toLocaleString()})` });
  const short = done.filter((d, i) => spec.parts[i] && d.words < spec.parts[i].words * 0.85);
  if (short.length) out.push({ ok: false, label: `Short: ${short.map((d) => d.heading).join(", ")}` });
  if (spec.sourceRule.minTotal) out.push({ ok: distinctSources >= spec.sourceRule.minTotal, label: `${distinctSources} ${spec.sourceRule.scholarly ? "peer-reviewed " : ""}sources (needs ${spec.sourceRule.minTotal}+)` });
  const thin = done.filter((d, i) => spec.parts[i] && d.sources < spec.parts[i].sources);
  if (thin.length) out.push({ ok: false, label: `Needs more sources: ${thin.map((d) => d.heading).join(", ")}` });
  const holes = done.reduce((n, d) => n + d.placeholders, 0);
  if (holes) out.push({ ok: false, label: `${holes} spot${holes > 1 ? "s" : ""} marked for your own example` });
  const steps = done.reduce((n, d) => n + (d.steps ?? 0), 0);
  if (steps) out.push({ ok: false, label: `${steps} research step${steps > 1 ? "s" : ""} highlighted: keep each only if it's true` });
  return out;
}
