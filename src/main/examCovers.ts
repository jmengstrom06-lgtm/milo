// What an exam covers. Milo reads a line about it by himself only when he understands every word of it. Pure, no AI.
// Anything else about the exam's content is "unclear": then he asks, and shows the professor's own line (examGuess.ts
// makes the guess that stands in the box). So a new wording can cost a question, never a false fact.
//
//   line   = where and when, the exam, where and when, units, "covers" list, where and when
//   units  = "Chapters 5 (Bonds), 6 (Stocks) and 7", "Sections 3.1-3.5 and 4.1-4.4"
//   list   = topics, only after a word that says so ("covers", "topics:"), and nothing after it
import { coverage, UNIT } from "./classGuide";
import { apart, BULLET, datesIn, linesOf, mentions, MON, sentencesOf, splitTopics, squash, topicOf, type Mention } from "./examText";
import { topicKey } from "./topicKey";

export type Units = { word: string; units: number[] };
/** `name` "": a unit that stands there without a name ("chapters 5 to 7"). */
export type Topic = { name: string; detail: string; units: number[] };
/** One entry for each kind of unit. */
function merged(xs: Units[]): Units[] {
  const out = new Map<string, Set<number>>();
  for (const x of xs) x.units.forEach((u) => out.set(x.word, (out.get(x.word) ?? new Set()).add(u)));
  return [...out].map(([word, u]) => ({ word, units: [...u].sort((a, b) => a - b) }));
}
/** The units a text names, one entry for each kind of unit ("Week 9: Chapter 8" is two). (pure) */
export const unitsIn = (text: string): Units[] => merged([...String(text ?? "").matchAll(UNIT)].flatMap((m) => coverage(m[0]) ?? []));
/** The kind of unit an exam goes by: chapters first, weeks last. */
export const best = (xs: Units[]): Units | null => xs.find((u) => u.word === "chapter") ?? xs.find((u) => u.word !== "week" && u.word !== "lecture") ?? xs[0] ?? null;

export const WORD = String.raw`(?:chapters?|chaps?|chs?|modules?|units?|weeks?|lectures?|sections?|secs?)(?:\b|(?=\d))\.?`;
const KIND: Record<string, string> = { ch: "chapter", chap: "chapter", sec: "section" };
const kindOf = (w: string) => ((k) => KIND[k] ?? k)(w.toLowerCase().replace(/[.\s]/g, "").replace(/s$/, ""));

// ---------- words that carry no content: when, where, how much, how ----------
const DAYS = String.raw`(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:days?)?\b\.?`;
const DAY = String.raw`(?:(?:${MON})\b\.?\s+\d{1,2}(?:st|nd|rd|th)?\b(?:,?\s+20\d\d)?|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:${MON})\b\.?(?:,?\s+20\d\d)?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?!\d)|20\d\d-\d\d-\d\d)`;
const TIME = String.raw`(?:\d{1,2}(?::\d\d)?\s*(?:am|pm|a\.m\.?|p\.m\.?)|\d{1,2}:\d\d|noon)`;
const TO = String.raw`\s*(?:-|–|—|to)\s*`;
const token = (s: string) => new RegExp(String.raw`(?:${s})`, "iuy");
/** (longer ones first: each is tried at the place the reading has come to) */
const TOKENS = [
  token(String.raw`[\s,;:()\[\]|–—.\-]+`),
  token(String.raw`${DAY}(?:${TO}(?:${DAY}|\d{1,2}\b))?|(?:\d{1,2}(?::\d\d)?${TO})?${TIME}(?:${TO}${TIME})?|${DAYS}`),
  token(String.raw`week\s+(?:of\b|#?\d{1,2}\b(?!${TO}\d))|(?:class|session|day|meeting)\s+#?\d{1,2}\b`),
  token(String.raw`\d+(?:\s*-\s*|\s+)?(?:minutes?|mins?|hours?|hrs?)\b`),
  token(String.raw`(?:in[- ])?(?:class|lab|person)\b|online\b|(?:the\s+)?testing center\b|(?:the\s+)?usual room\b|(?:room|rm\.?)\s*[a-z]?\d+[a-z]?\b|(?:respondus\s+)?lock ?down browser\b`),
  token(String.raw`\d+(?:\.\d+)?\s*(?:%|percent\b|points?\b|pts\b\.?)(?:\s*(?:of|toward)\s+(?:(?:the|your|final|course|total|overall)\s+)*(?:grade|course)\b)?`),
  token(String.raw`(?:closed|open)[- ](?:book|notes?)\b|not cumulative\b|non-?cumulative\b|take-?home\b|tba\b|tbd\b`),
  token(String.raw`(?:is|are|will be|will|be|held|given|scheduled|takes place|worth|on|at|in|for|and|the|a|also)\b`),
];
/** "Sample Hall 110", "SCI 204": where it is, when nothing yet says what it covers. */
const PLACE = /(?:(?:the\s+)?(?:\p{Lu}[\p{L}.'’]+\s+){1,3}(?:Hall|Building|Bldg\.?|Center|Auditorium|Library|Theater|Gym)(?:\s+(?:Room\s+)?[A-Z]?\d+[A-Z]?)?|\p{Lu}{2,5}\s?\d{3}[A-Z]?)(?![\p{L}\d])/uy;
const COVER = token(String.raw`(?:(?:which|it)\s+)?(?:will\s+)?(?:covers?|includes?)\b|covering\b|(?:is|will be)\s+(?:on|over)(?=\s+${WORD}\s*\d)|topics?\s+(?:covered\s+)?(?:(?:will\s+)?include\b|are\b)|(?:topics?|coverage|material)(?=\s*(?:[:–—-]|$))`);
const LEAD = token(String.raw`[\s:]*(?:the\s+following(?:\s+(?:topics|chapters|units))?\s*:?\s*|topics\s*:\s*)?(?:the\s+)?`);
const ALL_OF_IT = token(String.raw`(?:cumulative|comprehensive)\b`);

// ---------- a topic ----------
/** Words that turn a line around, or leave open how much of it is meant. */
export const CAUTION = /\b(?:since|after|before|everything|all|any(?:thing)?|instead|rather|except\w*|exclud\w*|not|no|nothing|none|never|nor|neither|cannot|only|just|remov\w*|half|(?:last|first|end|part|parts|most|some|rest) of|portions?|emphas\w*|weight(?:ed)? (?:on|to|toward)|most(?:ly)?|mainly|possibly|probably|perhaps|maybe|might|tentative\w*|up to|appendi\w*|skip\w*|omit\w*|dropp?(?:ed|ing)?|optional|without|minus|unless|until|if|but|however|though|although|too|now|still|later|earlier|comes?|wait|again|longer|leav(?:e|ing)|forget|ignor\w*|out|mov(?:e|es|ed|ing)|add(?:s|ed|ing)?|pull(?:s|ed|ing)?|postpon\w*|chang(?:ed|ing)|shortened|extended|count\w* (?:double|twice)|lightly)\b|\w+n['’]t\b/i;
const MAY = /\b(?:may|can|could|should|would|must)\b/;
/** Words of the course and its rooms, days and papers: what is studied has other names. */
export const COURSE = new RegExp(
  String.raw`\b(?:(?:notes?|book|group|term|paper)(?!\s+(?!from|on|and|in|of|for|work)\p{L}{3})|${WORD.replace(String.raw`(?:\b|(?=\d))\.?`, "")}|${DAYS.replace(String.raw`\b\.?`, "")}|january|february|april|june|july|august|september|october|november|december|today|tomorrow|tonight|morning|afternoon|evening|spring|fall semester|semester|quarter|course|class|class ?work|campus|room|hall|building|auditorium|gym|floor|wing|center|online|remote|canvas|d2l|brightspace|zoom|lab|labs|laboratory|manual|materials?|contents?|topics?|concepts?|vocabulary|terms|readings?|textbooks?|books|notebooks?|slides?|videos?|films?|podcasts?|articles?|handouts?|worksheets?|packets?|homeworks?|hw|assign\w*|problems?|exercises?|questions?|essays?|quiz|quizzes|exams?|midterms?|finals?|practice|review\w*|guides?|sheets?|discuss\w*|speakers?|guests?|lectures?|professors?|prof|instructors?|dr|ta|students?|groups|individual|projects?|papers|presentations?|parts?|portions?|pages?|formats?|calculators?|pencils?|pens?|phones?|camera|scantron|computers?|laptops?|points?|pts|minutes?|hours?|percent|scores?|curves?|bonus|credit|grades?|syllabus|calendar|schedule|posted|announced|tba|tbd|multiple.choice|short.answers?|true.false|open.book|closed.book|written|oral|objective|versions?|details?|info\w*|stuff|things?|etc|more|others?|same|similar|above|below|following|previous\w*|recent\w*|so far|vari\w+|various|several|many|few|certain|selected|key|basic stuff|due|see|bring|know|study|read|please|what\w*|when|where|who|whom|whose|which|why|how|that|this|these|those|there|here|it|you|your|we|our|i|my|they|their|its|he|she|his|her|is|are|was|were|be|been|being|will|do|does|did|has|have|had|like|such|including|especially|briefly|basics|goals?|objectives?|outcomes?|slos?|days?|items?|ground|lots?|remainder|rest|(?:first|second|third|middle|last|final) (?:half|third|quarter)|trips?|visits?|talks?|holidays?|thanksgiving|spelling|neatness|participation|attendance|vols?|using|via|based|either|as|than|from|so|or|because|during|about|through|throughout|also|both|each|every)\b`,
  "iu",
);
/** "five case studies", "the first three presidents": how many, not which. */
const COUNT = /^(?:the\s+)?(?:(?:first|last|next|final)\s+)?(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s|$)/i;
/** The small words a name may have inside. */
const JOINS = new Set("of and the for in to with a an on by into between vs vs. under & +".split(" "));
/** Only when, where and how: "March 9", "take-home, 50 minutes". */
function justWhen(s: string): boolean {
  for (let at = 0; at < s.length; ) {
    const n = Math.max(...TOKENS.map((t) => ((t.lastIndex = at), t.exec(s)?.[0].length ?? 0)));
    if (!n) return false;
    at += n;
  }
  return true;
}
/** Is this the name of something one studies, with no word that says it is something else? */
export function plainTopic(name: string, detail = ""): boolean {
  const words = name.split(/\s+/);
  if (datesIn(name).length || justWhen(name) || COUNT.test(name) || /^(?:a|an|some)\s/i.test(name)) return false;
  if (words.length > 8 || name.length > 70 || /^\d/.test(name) || /["“”?!%=]|\d[:.\/]\d/.test(name)) return false;
  if (JOINS.has(words[words.length - 1].toLowerCase()) || !words.every((w) => /^[\p{L}\p{N}][\p{L}\p{N}'’.+#\/-]*$/u.test(w) || JOINS.has(w.toLowerCase()))) return false;
  if (/^(?:in|on|by|to|for|with|into|between|under|of)\b/i.test(name) || /\p{L}{2}\.$/u.test(name)) return false;
  if (/^pp?\.?\s*\d/i.test(name)) return false;
  // ("the May Fourth Movement", "the business case for IT", "unit economics")
  const plain = name.replace(/\bIT\b|\bMay\b|^[Uu]nit (?=\p{L}{4})(?!three|four|five|seven|eight|nine|tests?\b|exams?\b)/gu, "x ");
  if (CAUTION.test(plain) || MAY.test(plain) || COURSE.test(plain) || mentions(name).length) return false;
  return !detail || !(CAUTION.test(detail.replace(/\bIF\b|\bNOT\b|\bALL\b/g, "x")) || /\b(?:pp?\.|pages?|see|today|week|room|due|optional|briefly|permitting)\b|\d{1,2}[:\/]\d/i.test(detail) || new RegExp(String.raw`\b${WORD}\s*\d`, "i").test(detail));
}

// ---------- units ----------
type Found = { topics: Topic[]; units: Units[]; /** as the professor numbers them, when that is finer than a chapter */ label: string; end: number };
const NUMBER = /(\d{1,2}(?:\.\d{1,2})?)(?:\s*(?:-|–|—|to|through|thru)\s*(WORD\s*)?(\d{1,2}(?:\.\d{1,2})?))?(?![\d%\/]|[.:]\d|\s*(?:st|nd|rd|th|points?|pts|minutes?|hours?|questions?|percent|%|:\d\d|am|pm)\b)/;
const AT = new RegExp(String.raw`(${WORD}\s*)?` + NUMBER.source.replace("WORD", WORD), "iy");
const GAP = /\s*(?:,\s*(?:and|&|plus)?|;\s*(?:and)?|and\b|&|plus\b|\/)\s*/iy;
/** The units that start here, each with its own name when it has one. Null: none, or one that can't be read. */
export function unitsAt(s: string, from: number): Found | null {
  const topics: Topic[] = [];
  const units: Units[] = [];
  const labels: string[] = [];
  let at = from;
  let kind = "";
  for (;;) {
    let start = at;
    if (topics.length) {
      GAP.lastIndex = at;
      const g = GAP.exec(s);
      if (!g) break;
      start = at + g[0].length;
    }
    AT.lastIndex = start;
    const m = AT.exec(s);
    if (!m || (!m[1] && !kind)) break;
    const next = start + m[0].length;
    // a bare number goes on with the list only when it plainly does: "5, 6 and 7", not "chapter 5, 40 questions"
    if (!m[1] && !/^\s*(?:$|[,;.:()&|\/–—-]|(?:and|plus|is|are|on|in|will)\b)/i.test(s.slice(next))) break;
    if (!m[1] && /^\s*(?:-|–|—)/.test(s.slice(next)) && topics.some((t) => t.name)) return null;
    if (m[1]) kind = kindOf(m[1]);
    // ("Ch 5 - Ch 7", "Ch 5-7/8": more than one way to read it)
    if (m[3] || (!m[4] && /^\s*[-–—]\s*\d/.test(s.slice(next))) || /^(?:[-–—]|\s*\/\s*)\d/.test(s.slice(next))) return null;
    const a = Number(m[2]);
    const b = m[4] ? Number(m[4]) : a;
    if (b < a || Math.floor(b) - Math.floor(a) > 14) return null;
    const fine = m[2].includes(".");
    if (m[4] && fine !== m[4].includes(".")) return null;
    if (fine && kind !== "section" && kind !== "chapter") return null;
    const nums = Array.from({ length: Math.floor(b) - Math.floor(a) + 1 }, (_, i) => Math.floor(a) + i);
    at = next;
    if (fine) {
      // "Sections 3.1 to 3.5": kept as it is written, and it belongs to chapter 3
      const label = `${kind === "chapter" ? "Chapter" : "Section"}${m[4] ? "s" : ""} ${m[2]}${m[4] ? ` to ${m[4]}` : ""}`;
      labels.push(label);
      topics.push({ name: label, detail: "", units: nums });
      units.push({ word: "chapter", units: nums });
      continue;
    }
    // ("Chapters 11 & 12 (Mitosis and Meiosis)": no one can say which is which)
    const name = nums.length === 1 && (m[1] || topics.every((t) => t.name)) ? nameAt(s, at, !!m[1] || topics.length > 0) : null;
    const inner = /\s*\(([^()]*)\)/y;
    inner.lastIndex = at;
    const b2 = inner.exec(s);
    if (b2) {
      // "Unit 2 (Chapters 4-6)", "Chapter 3 (sections 3.1-3.5)": what is in the brackets is what is on it
      const u = unitsAt(b2[1], 0);
      const whole = u && u.end === b2[1].length;
      // ("Module 2 (Weeks 4-6)": the weeks are when)
      if (whole && u.units[0].word === "week") {
        at = inner.lastIndex;
      } else if (whole && (kind !== "chapter" || u.label)) {
        topics.push(...u.topics), units.push(...u.units), u.label && labels.push(u.label);
        at = inner.lastIndex;
        continue;
      }
    }
    if (name) {
      topics.push({ ...name.topic, units: nums });
      units.push({ word: kind, units: nums });
      at = name.end;
      continue;
    }
    topics.push(...nums.map((n) => ({ name: "", detail: "", units: [n] })));
    units.push({ word: kind, units: nums });
  }
  if (!topics.length) return null;
  const all = merged(units);
  return all.length === 1 ? { topics, units: all, label: labels.length === topics.length ? labels.join(", ").replace(/, (?:Sections?) /g, ", ").replace(/^Section /, labels.length > 1 ? "Sections " : "Section ") : "", end: at } : null;
}
/** The name of one unit: "(Bonds)", or ": Bonds" up to the next unit. Null: what stands there is no name. */
function nameAt(s: string, at: number, named: boolean): { topic: { name: string; detail: string }; end: number } | null {
  const paren = /\s*\(([^()]{2,80})\)/y;
  paren.lastIndex = at;
  const p = paren.exec(s);
  if (p) {
    const t = topicOf(p[1]);
    // ("(new)", "(hard)": a name of a chapter has a capital)
    return t && /^\s*(?:the\s+)?[\p{Lu}\p{N}]/u.test(p[1]) && plainTopic(t.name) ? { topic: t, end: paren.lastIndex } : null;
  }
  const sep = /\s*[:–—-]\s*/y;
  sep.lastIndex = at;
  const m = named ? sep.exec(s) : null;
  if (!m) return null;
  const from = at + m[0].length;
  const rest = s.slice(from);
  const next = rest.search(new RegExp(String.raw`[,;]?\s*(?:(?:and|&|plus)\s+)?\b${WORD}\s*\d`, "i"));
  const cut = next >= 0 ? next : rest.search(/[;.]\s|[;.]?$/);
  const text = rest.slice(0, cut);
  // one chapter and then commas is the list of that chapter, not its name
  if (next < 0 && /,/.test(text)) return null;
  const t = topicOf(text);
  return t && /^(?:the\s+)?[\p{Lu}\p{N}]/u.test(text) && plainTopic(t.name, t.detail) ? { topic: t, end: from + cut } : null;
}

/** "Chapter 6: Inventory" says that chapter 6 is Inventory. Null: it gives that unit no name of its own. (pure) */
export function unitName(text: string, unit: number, word: string, whole = false): { name: string; detail: string } | null {
  for (const m of text.matchAll(UNIT)) {
    if (whole && text.slice(0, m.index).trim()) return null;
    const u = coverage(m[0]);
    if (!u || u.word !== word || u.units.length !== 1 || u.units[0] !== unit) continue;
    let rest = text.slice(m.index + m[0].length).replace(/^\s*\([^)]*\)/, "");
    if (!/^\s*[:|–—-]\s*(?=\p{L})/u.test(rest)) continue;
    rest = rest.replace(/^\s*[:|–—-]\s*/, "");
    const cut = [rest.search(new RegExp(UNIT.source, "i")), mentions(rest)[0]?.start ?? -1, datesIn(rest)[0]?.start ?? -1].filter((x) => x >= 0);
    if (cut.length) rest = rest.slice(0, Math.min(...cut));
    rest = rest.replace(/\s*[|;].*$|[.!?](?:\s.*)?$|[,\s(–-]+(?:hw|homework|quiz|exam|read(?:ing)?|problems?|assignment|lab|due|pp?\.)\s*(?:#?\s*\d|due\b|$).*$/i, "").replace(/\.(?:pdf|pptx?|docx?|html?)$/i, "");
    const t = topicOf(rest.replace(/[\s,;:–(-]+$/, ""));
    if (t && plainTopic(t.name.replace(/[,;:]/g, ""), t.detail)) return t;
  }
  return null;
}

// ---------- a line ----------
export type Part = { topics: Topic[]; units: Units[]; label: string; cumulative: boolean; /** ends on "topics:" */ open: boolean };
/** A list of topics, every one of them plain. */
function listOf(text: string): Topic[] | null {
  const items = splitTopics(text.replace(/\s[•·▪●]\s?/g, " ; "));
  const raw = text.trim().replace(/[.\s]+$/, "");
  if (!items.length || items.length >= 24 || /[.!?:|]\s|\s[–—-]\s|\.{2}|…/.test(raw)) return null;
  const seen = new Set<string>();
  for (const t of items) if (!t.name.split(/\s*,\s*/).every((n) => plainTopic(n, t.detail)) || seen.has(topicKey(t.name)) || !seen.add(topicKey(t.name))) return null;
  return items.map((t) => ({ ...t, units: [] }));
}
/** "except chapter 7", "(not Chapter 8)": the one exception simple enough to read. */
const BUT = new RegExp(String.raw`[\s,]*\(?\s*(?:except(?:\s+for)?|not|excluding)\s+(?:${WORD}\s*)?(\d{1,2}(?:\s*(?:,|and|or|&)\s*\d{1,2})*)\s*\)?(?=\s*[.,;)]?\s*$)`, "iy");

/** What stands after an exam's name, up to the next one. Null: a word in it isn't understood. */
export function readPart(text: string, final: boolean): Part | null {
  const s = text;
  const out: Part = { topics: [], units: [], label: "", cumulative: false, open: false };
  let at = 0;
  let covers = false;
  const eat = (r: RegExp) => ((r.lastIndex = at), r.exec(s));
  const end = () => /^[\s.,;:)\]]*$/.test(s.slice(at));
  while (!end()) {
    let m = eat(COVER);
    if (m) {
      if (covers || out.topics.length) return null;
      covers = true;
      at += m[0].length;
      const includes = /includ/i.test(m[0]) && !/topic/i.test(m[0]);
      at += eat(LEAD)![0].length;
      if (/^\s*$/.test(s.slice(at))) return { ...out, open: true };
      const u = unitsAt(s, at);
      if (!u) {
        // ("includes" is as often how the exam looks)
        const list = includes ? null : listOf(s.slice(at));
        return list && { ...out, topics: list };
      }
      m = null;
    }
    const u = out.topics.length || (!covers && when(s, at)) ? null : unitsAt(s, at);
    if (u) {
      // without a word that says it is covered: one chapter is as often what comes next, and weeks and sections are when
      // and in which class
      const before = s.slice(0, at).trimEnd();
      if (!covers && ((u.units[0].word === "week" || (u.units[0].word === "section" && !u.label)) || !/[(:|,–—-]$|\b(?:on|over)$|^$/.test(before) || (u.units[0].units.length === 1 && !u.label && !/^\s*[(:|–—-]$/.test(before)))) return null;
      Object.assign(out, { topics: u.topics, units: u.units, label: u.label });
      at = u.end;
      const but = eat(BUT);
      if (but) {
        const off = but[1].match(/\d+/g)!.map(Number);
        out.topics = out.topics.filter((t) => !t.units.some((n) => off.includes(n)));
        out.units = [{ word: out.units[0].word, units: out.units[0].units.filter((n) => !off.includes(n)) }];
        if (!out.topics.length || out.label) return null;
        at += but[0].length;
        continue;
      }
      // "Chapters 5 to 8: the accounting equation, journal entries"; "Chapters 4-6, and the Federalist Papers"
      const colon = covers ? eat(/\s*:\s*/y) : null;
      if (colon && !out.topics.some((t) => t.name)) {
        const list = listOf(s.slice(at + colon[0].length));
        if (list) return { ...out, topics: list };
        return null;
      }
      const more = covers ? eat(/\s*,\s*(?:and\s+|plus\s+)?|\s+(?:and|plus)\s+/iy) : null;
      if (more && !TOKENS.some((t) => ((t.lastIndex = at + more[0].length), t.test(s))) ) {
        const list = listOf(s.slice(at + more[0].length));
        return list && { ...out, topics: [...out.topics, ...list] };
      }
      continue;
    }
    if (final && (m = eat(ALL_OF_IT))) {
      out.cumulative = true;
      at += m[0].length;
      continue;
    }
    const t = [...TOKENS, ...(covers ? [] : [PLACE])].find((r) => eat(r)?.[0]);
    if (!t) return null;
    at += eat(t)![0].length;
  }
  // "is cumulative" is read only as all that is said
  return out.cumulative && out.topics.length ? null : out;
}
/** One week by itself is when it is. */
const when = (s: string, at: number) => {
  const r = token(String.raw`weeks?\s*#?\d{1,2}\b(?!${TO}\d)(?!\s*(?:,|and|&)\s*\d)`);
  r.lastIndex = at;
  return r.test(s);
};
const nothing = (p: Part) => !p.topics.length && !p.units.length && !p.cumulative;

// ---------- everything a text says about one exam ----------
export type Statement = { quote: string; /** null: not understood */ read: Part | null; /** it names no content plainly ("will include 5 questions"): it only counts when nothing else is said */ weak: boolean };
type Near = { said: Statement | null; left: number; /** the sentence just before */ last: string; /** something else has been talked about since */ other: boolean };
const CUE = new RegExp(String.raw`\bcover(?:s|ed|ing|age)?\b|\btopics?\b|\bfocus\w*|\bresponsible\b|\bcumulative\b|\bcomprehensive\b|\bemphas\w*|\b${WORD}\s*(?:\d|[ivx]+\b|one|two|three|four|five|six|seven|eight|nine|ten)|\bpp?\.\s*\d|\bpages\b|\bscope\b|\bsame as\b|\bpicks? up\b|\basks? about\b|\b(?:is|are|be) (?:on|over|about|mostly)\b(?!\s+(?:${DAYS}|${DAY}|the \d))`, "i");
const WEAK = /\b(?:includ\w*|material|contents?|tests?|study)\b/i;
/** What may follow an exam's line about calculators and seats, whatever "no" or "only" it has. */
const RULES = /\b(?:calculators?|phones?|pencils?|pens?|notes?|note ?cards?|make-?ups?|late|laptops?|headphones|questions?|minutes|attempts?|book|seats?|cheat\w*|id|restroom|grade[sd]?|scores?|curve[sd]?|returned|room|browser|allowed|easy|hard|open|due)\b/i;
const CONTENT = new RegExp(String.raw`\b${WORD}\s*\d|\bcover\w*|\binclud\w*|\btest(?:ed|able)\b|\bresponsible\b|\btopics?\b|\bskip\w*|\bon (?:it|the exam|the test|this exam|the midterm|the final)\b|\bfair game\b|\bstudy\b|\bneed to know\b|\b(?:worry|forget) about\b|\bproofs?\b|\b(?:drop|omit|ignore|remove|leave|pull|add|move)\w*\b`, "i");
/** "may also include petty cash", "also has questions on ..." */
const MORE = /\b(?:also|may|might|could|too)\b.*\b(?:includ\w*|cover\w*|ask\w*|test(?:s|ed)?|draw\w*|contain\w*|questions?|problems?|appear\w*|on)\b|\bpostponed\b/i;
const PRONOUN = /^(?:it|this(?: exam| test)?|the (?:exam|test))\b\s*/i;
const OPENS = new RegExp(String.raw`^(?:(?:covers|covering)\b|topics?\s*(?:covered\s*)?(?::|include\b|are\b)|material\s*:|it\s+(?:will\s+)?covers?\b)`, "i");
/** An exam that is not what the sentence is about: "a review for Exam 2", "the week after Exam 2". */
const ASIDE = /\b(?:review|practice|prep\w*|homework|hw|quiz|paper|project|session|office hours|study guide|make-?up|sign[- ]?up|questions?|before|after|until|since|prior to|following|unlike|like|than|returned|results?)\b[^.;]{0,30}$/i;
const NOT_ON = /\b(?:not|no|nothing|none|never|neither|nor|\w+n['’]t|removed|dropped|pull\w*|add\w*|forget)\b/i;
const HEADING = /^\W*(?:topics?|coverage|material)\s+(?:(?:covered|tested)\s+)?(?:for|on|in)\s+(?:the\s+)?$/i;
const THERE = /^\W*there (?:is|are|will be) (?:one|a|an|two|three|four|\d) (?:exams?|tests?|midterms?)\s*[,:;-]\s*(?:the\s+)?$/i;
const COLUMN = /^(?:topics?|covers|coverage|material|content|chapters?|units?|sections?)(?:\s+(?:covered|tested))?$/i;
/** What to do for that day, not what is on its exam. */
const TO_DO = /^(?:readings?|read|homework|hw|assignments?|prep\w*|due|to do|before class|notes)\b/i;

/** Does the sentence before an exam's name only say when and where? */
const isWhen = (s: string) => !s.trim() || THERE.test(s) || ((p) => !!p && nothing(p) && !p.open)(readPart(s, false));
/** The sentence as said of one exam. Null: it is about something else, or says nothing of what is on the exam. */
function sentence(s: string, ms: Mention[], key: string): Statement | null {
  const k = ms.findIndex((m) => m.key === key);
  const m = ms[k];
  const before = s.slice(k ? ms[k - 1].end : 0, m.start);
  const unclear = (): Statement | null => (CUE.test(s) ? { quote: s, read: null, weak: false } : WEAK.test(s) ? { quote: s, read: null, weak: !MORE.test(s) } : null);
  const heading = !k && HEADING.test(before);
  if (!heading) {
    if (/\b(?:on|for|from|of|in|to|into|with|by|at)\s+(?:the\s+)?$/i.test(before) || ASIDE.test(before)) {
      // "Chapter 8 is not on Exam 2", "On the midterm: poetry, drama"
      if (k === 0 && !ASIDE.test(before) && (CONTENT.test(before) || NOT_ON.test(before) || /^\W*on (?:the )?$/i.test(before) || CUE.test(s.slice(m.end)))) return { quote: s, read: null, weak: false };
      return null;
    }
  }
  // every exam of the line has to be read, or none is
  let mine: Part | null = null;
  for (let i = 0; i < ms.length; i++) {
    const tail = s.slice(ms[i].end, ms[i + 1]?.start ?? s.length).replace(/[\s,;]*(?:\b(?:and|while)\s*)?(?:\b(?:the|topics? (?:for|on))\s*)?$/i, "");
    const p = readPart(heading ? tail.replace(/^\s*(?:include\b|are\b|will be\b|:|-|–)/i, " covers ") : tail, ms[i].key === "final");
    if (!p) return unclear();
    if (i === k) mine = p;
  }
  if (!heading && !isWhen(s.slice(0, ms[0].start))) return unclear();
  if (nothing(mine!) && !mine!.open) return null;
  return { quote: s, read: mine, weak: false };
}

const HARMLESS = /\b(?:bring|practice|posted|d2l|canvas|e-?mail|office|arrive|plan|sign|calendar|good luck|reviews?|syllabus|study guide|worth|percent|%|there (?:is|are|will be)|see|ask|let me know|makeups?)\b/i;
/** What a class does besides its exam. */
export const OTHER = /\b(?:homework|hw|assignments?|quiz(?:zes)?|papers?|projects?|labs?|lectures?|readings?|course|class|week)\b/i;
/** Does a sentence name something that was read as being on the exam? (pure) */
export function speaksOf(s: string, read: Part): boolean {
  const said = ` ${topicKey(s)} `;
  return read.topics.some((t) => t.name && said.includes(` ${topicKey(t.name)} `)) || unitsIn(s).some((u) => read.units.some((x) => x.word === u.word && x.units.some((n) => u.units.includes(n))));
}

/** "Homework 6 is due Wednesday.", in an announcement that is about the exam too. */
const TASK = /\b(?:homework|hw|assignments?|quiz|papers?|projects?|labs?|readings?|sessions?|discussions?)\b.*\b(?:is|are|due|will|opens?|closes?)\b/i;

/** Everything a text says about what one exam covers. `about`: the whole text is about it (a quiz's own description, an
 *  announcement with its name in the title). `any`: "the exam" is it (an announcement). (pure) */
export function statementsOf(text: string, key: string, about = false, any = about): Statement[] {
  const out: Statement[] = [];
  const lines = linesOf(text);
  const flat = squash(text);
  /** Two sentences as one quote, when they stand side by side. */
  const beside = (a: string, b: string) => (a !== b && flat.includes(`${a} ${b}`) ? `${a} ${b}` : b);
  let column = -1;
  let todo = -1;
  /** The statement being gone on about: the exam was named, and no other thing since. */
  let near = null as Near | null;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    // ("Group Plan: each group ..." is a new subject)
    if (!about && (!line.next || (/^\p{Lu}[^.:|]{2,50}:\s/u.test(line.text) && !CUE.test(line.text.split(":")[0]) && !CAUTION.test(line.text.split(":")[0])))) near = null;
    const quick = near || about || any || line.text.includes("|") || /exam|test|midterm|final|practical|prelim/i.test(line.text);
    if (!quick) continue;
    const cells = line.text.split("|").map((c) => c.trim());
    if (cells.length > 1) {
      const head = cells.findIndex((c) => COLUMN.test(c));
      const work = cells.findIndex((c) => TO_DO.test(c));
      if ((head >= 0 || work >= 0) && !mentions(line.text).length) (column = head), (todo = work);
      else if (column >= 0 && cells[column] && !mentions(cells[column]).length) {
        const ms = mentions(line.text);
        if (ms.length === 1 && ms[0].key === key) {
          const cell = cells[column];
          const read = readPart(` covers ${cell}`, key === "final") ?? readPart(` ${cell}`, key === "final");
          if (!read || !nothing(read)) out.push({ quote: line.text, read, weak: false });
        }
        near = null;
        continue;
      }
      if (todo >= 0 && new RegExp(`${WORD}\\s*\\d`, "i").test(cells[todo] ?? "") && mentions(line.text).some((m) => m.key === key)) {
        out.push({ quote: line.text, read: null, weak: false });
        continue;
      }
    }
    const all = sentencesOf(line.text);
    for (let si = 0; si < all.length; si++) {
      const s = all[si];
      if (s.length > 1200) {
        if (mentions(s.slice(0, 300)).some((m) => m.key === key)) out.push({ quote: s.slice(0, 1200), read: null, weak: false });
        near = null;
        continue;
      }
      const ms = mentions(s);
      const mine = ms.some((m) => m.key === key);
      let said: Statement | null = null;
      if (mine) {
        said = sentence(s, ms, key);
        // "It covers Chapters 5 to 7. Exam 2 has been postponed.": does it still?
        if (!said && /\bpostponed\b/i.test(s) && out.some((x) => x.read)) said = { quote: beside(near?.last ?? s, s), read: null, weak: false };
      }
      else if (ms.length && !(about && ms.every((m) => /^(?:exam|test)$/.test(m.key)))) {
        // about another exam ("Chapter 8 moves to Exam 3" is news for this one too)
        const was = near?.said?.read;
        near = null;
        if (was && !/\bcover/i.test(s) && (speaksOf(s, was) || /\b(?:also|again|(?:re)?appear|return|come back|come up)\b/i.test(s))) out.push({ quote: s, read: null, weak: false });
        else if (any && CAUTION.test(s) && new RegExp(`\\b${WORD}\\s*\\d`, "i").test(s)) out.push({ quote: s, read: null, weak: false });
        continue;
      } else if ((near && near.left > 0) || about || (any && /\b(?:exam|test|midterm|final)\b/i.test(s))) {
        // it goes on about this one
        const goes = OPENS.test(s) || (about && (PRONOUN.test(s) || !/^\p{L}/u.test(s) || new RegExp(`^${WORD}`, "i").test(s)));
        const next: boolean = !!near && !near.said?.read;
        const plain: Part | null = goes && (about || next) ? readPart(` ${s.replace(PRONOUN, "")}`, key === "final") : null;
        // ("The second exam covers ... The third covers ...")
        if (/^the (?:first|second|third|fourth|last) (?:one )?(?:covers?|will cover)\b/i.test(s)) {
          near = null;
          continue;
        }
        const numbered = new RegExp(`\\b${WORD}\\s*\\d`, "i").test(s);
        // "The take-home part covers Chapter 7."
        const more = (/\bcovers?\b|\b(?:questions?|problems?|something) (?:on|about|from)\b/i.test(s) || (any && numbered)) && !OTHER.test(s);
        // right behind what is on it: a sentence that isn't about pencils and seats says something of that ("You choose two.")
        const behind = (si > 0 || MAY.test(s) || /\b(?:might|next|also|too)\b/i.test(s)) && !!near?.said?.read && !nothing(near.said.read) && (numbered || (!HARMLESS.test(s) && !RULES.test(s))) && !OTHER.test(s) && !((p) => p && nothing(p) && !p.open)(readPart(` ${s.replace(PRONOUN, "")}`, false));
        const caution = more || (PRONOUN.test(s) && MORE.test(s) && (!!near?.said?.read || about)) || behind || (!!near?.said?.read && speaksOf(s, near.said.read) && !OTHER.test(s)) || ((CAUTION.test(s) || MAY.test(s)) && CONTENT.test(s) && (!RULES.test(s) || numbered));
        // "Exam 2 is on March 9. Homework 7 is due that day. It covers Chapter 9.": who knows what does
        const lost = !!near?.other;
        if (plain && (!nothing(plain) || plain.open)) said = { quote: about ? s : beside(near?.last ?? s, s), read: lost ? null : plain, weak: false };
        else if (caution || (goes && !plain && CUE.test(s))) said = { quote: near?.said?.read ? beside(near.said.quote, s) : s, read: null, weak: false };
        if (near) {
          near.left--;
          near.last = s;
          if (!PRONOUN.test(s) && !OPENS.test(s) && !((p) => p && nothing(p))(readPart(` ${s}`, false))) near.other = about ? near.other || TASK.test(s) : true;
        }
      } else continue;
      // "Exam 2 topics:" and the list below it
      if (said?.read?.open) {
        const below: string[] = [];
        for (let b = li + 1; si === all.length - 1 && lines[b]?.next && lines[b].bullet; b++) below.push(lines[b].text);
        const after = si === all.length - 1 && !below.length && lines[li + 1]?.next ? sentencesOf(lines[li + 1].text)[0] : "";
        if (below.length) (said = { quote: [s, ...below].join(" "), read: bullets(below), weak: false }), (li += below.length);
        else if (after && !mentions(after).length && /[,;]|\d/.test(after)) (said = { quote: `${s} ${after}`, read: readPart(` covers ${after}`, false), weak: false }), li++;
        else said = null;
      }
      // (short lines with no commas, or a list that goes on after an empty line: where it ends isn't sure)
      const after = lines[li + 1];
      if (said?.read?.topics.some((t) => t.name) && (line.loose || (si === all.length - 1 && !/[.!?]$/.test(s) && !!after && !after.bullet && /^\p{Ll}/u.test(after.text)))) said = { ...said, read: null };
      if (said) out.push(said);
      if (mine || (any && !near)) near = { said, left: 4, last: s, other: !mine && TASK.test(s) };
      else if (said && near) near.said = said;
    }
  }
  return out;
}
/** One bullet, one topic or its chapters. All of them, or none. */
function bullets(below: string[]): Part | null {
  const topics: Topic[] = [];
  const units: Units[] = [];
  for (const b of below) {
    const text = b.replace(BULLET, "").replace(/[.;,\s]+$/, "");
    const u = unitsAt(text, 0);
    if (u && u.end === text.length && !u.label) {
      topics.push(...u.topics), units.push(...u.units);
      continue;
    }
    const t = apart(text);
    const item = topicOf(text);
    if (u || !item || !plainTopic(t.name.replace(/[,;]/g, ""), t.detail)) return null;
    topics.push({ ...item, units: [] });
  }
  const all = merged(units);
  return all.length > 1 || (all.length && topics.some((t) => !t.units.length)) ? null : { topics, units: all, label: "", cumulative: false, open: false };
}
