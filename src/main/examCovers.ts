// What an exam covers, in the professor's words. Pure, no AI, one small grammar:
//
//   statement = exam, then predicates              "Exam 2 (Mar 9) covers chapters 5-7 but will not cover leases"
//   predicate = [not] cover | topics: , object     "not" gives nothing, and takes away what it names
//   object    = units, items, exceptions           "Chapter 5 (Bonds), Chapter 6 (Stocks), and taxes, except VAT"
//
// An object with something in it that is no topic ("a written part", "your notes", "possibly options") gives no topics at
// all: Milo then asks the student. Nothing is ever read from a sentence that is not about the exam.
import { coverage, UNIT } from "./classGuide";
import { apart, BULLET, cutAt, datesIn, filler, inBrackets, linesOf, mentions, MON, sentencesOf, splitTopics, squash, topicOf, up, type Line } from "./examText";
import { topicKey } from "./topicKey";

export type Units = { word: string; units: number[] };
/** `name` "": a unit that stands there without a name ("chapters 5 to 7"). */
export type Topic = { name: string; detail: string; units: number[] };

// ---------- units ----------
/** One entry for each kind of unit. */
function merged(xs: Units[]): Units[] {
  const out = new Map<string, Set<number>>();
  for (const x of xs) x.units.forEach((u) => out.set(x.word, (out.get(x.word) ?? new Set()).add(u)));
  return [...out].map(([word, u]) => ({ word, units: [...u].sort((a, b) => a - b) }));
}
/** The units a text names, one entry for each kind of unit ("Week 9: Chapter 8" is two). (pure) */
export const unitsIn = (text: string): Units[] => merged([...String(text ?? "").matchAll(UNIT)].flatMap((m) => coverage(m[0]) ?? []));
/** The kind of unit an exam goes by: chapters before weeks. */
export const best = (xs: Units[]) => xs.find((u) => u.word !== "week" && u.word !== "lecture") ?? xs[0] ?? null;
/** One week alone is when the exam is, not what is on it. */
const notWhen = (xs: Units[]) => xs.filter((u) => u.word !== "week" || u.units.length > 1);

const WORDS = String.raw`chapters?|chs?|modules?|units?|weeks?|lectures?|sections?`;

// ---------- what is no topic ----------
const COUNT = "a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|many|\\d+";
/** Words of the course, not of its subject: "all lecture material", "the first half of the class", "four chapters". */
const GENERIC = new RegExp(String.raw`^(?:(?:${COUNT}|all|any|the|some|other|related|assigned|required|key|main|major|course|class|classes|lectures?|readings?|textbook|text|book|in|on|from|of|and|&|to|or|plus|homeworks?|labs?|first|second|third|last|half|part|materials?|contents?|topics?|concepts?|information|items?|notes?|slides?|articles?|assignments?|discussions?|discussed|chapters?|units?|modules?|weeks?|sections?|activities|videos?|handouts?|etc|more|so (?:far|on|forth)|through|thru|date|semester|term|since|up|covered|work|previous|prior|earlier|new|old|recent|spring|fall|break|learned|taught|studied|guide|following|cumulative|comprehensive|wide|range|variety|lots?|mix|only|also|both|[\d\s.,:'’/()-]+)(?=\W|$)\W*)+$`, "i");
/** How the exam works, what to bring, when it is, what is not sure: an object with one of these is not a list of topics. */
const JUNK = [
  new RegExp(String.raw`\b(?:is|are|was|were|will|be|been|has|have|had|you|your|we|our|my|they|he|she|must|should|cannot|please|bring|due|email|calculators?|phones?|announced|posted|registrar|instructor|syllabus|attendance|participation|homework|grading|extra credit|bonus|curve|quiz|quizzes|exams?|midterms?|finals?|tba|tbd|possibly|tentative\w*|briefly|lightly|in (?:depth|detail)|maybe|perhaps|probably|if time|time permitting|office hours?|scantron|browser|lock ?down|today|tomorrow|this (?:week|unit|course|month|semester)|(?:next|last) (?:week|class|month|unit)|in[- ]class|in[- ]person|online)\b`, "i"),
  /\b(?:closed|open)[- ](?:book|notes?)\b|\b(?:multiple[- ]choice|short[- ]answers?|true.?false|fill.in)\b|%|\d{1,2}[:/]\d/i,
  new RegExp(String.raw`\b(?:${MON})\.?\s+\d`, "i"),
  /\b(?:it|may|can|might|through|that|this|these|those)\b/, // (not "the business case for IT", "the May Fourth Movement")
  // the last word says what kind of thing it is: "a written part", "50 questions", "two essays"
  /\b(?:parts?|portions?|components?|sections?|questions?|problems?|essays?|exercises|points|pts|minutes|mins|hours?|pages?|formats?|shown|assigned|presented|handed out)$/i,
  // it starts as no name does: a preposition, a verb, a pronoun
  /^(?:of|from|in|on|at|by|with|without|through|up to|to|for|about|between|during|after|before|until|since|than|as|no|not|nor|neither|none|see|what(?:ever)?|when|where|who|how (?:it|many|much)|among|includ\w*|such|like|everything|anything|nothing|all|any|given|provided|listed|determined|discussed|available|distributed|cover\w*|includ\w*|exclud\w*|expect|know|study|read|review|focus\w*|emphasi\w*|there|that|which|these|those|this)\b/i,
];
const isJunk = (name: string) => new RegExp(String.raw`^(?:${WORDS})\.?\s*\d+\s+(?:on|about|which|titled|called|from|by|with)\b`, "i").test(name) || (name.match(/["“”]/g)?.length ?? 0) % 2 === 1 || JUNK.some((r) => r.test(name)) || mentions(name).length > 0 || name.split(" ").length > 12;

// ---------- exceptions ----------
const EXCEPT = String.raw`(?:except(?:ing|ion)?|excluding|excludes?|but (?:not|no|never)|[Nn]ot|neither|nor|without|other than|apart from|aside from|with the exception of|rather than|instead of|leaving out|omitting|minus|(?:no|omit|skip|ignore|leave out)(?=\s+(?:(?:${WORDS})\.?\s*)?\d))\b`;
/** "chapter 5 is not on the exam", "leases are not included": a clause of its own, about what is not on it. */
const IS_NOT = /\b(?:is|are|was|were|will|has|have|does|do)(?:\s+(?:not|no longer|never)|n['’]t)\b|\bwon['’]?t\b/i;
/** What comes after "except", "but not", "without" is not on it: to the end of its bracket, or of the sentence. ("with and
 *  without replacement" is a name.) */
function cutOut(text: string): { kept: string; out: string } {
  let out = "";
  const take = (s: string) => ((out += ` ; ${s.replace(new RegExp(String.raw`^[\s,;]*${EXCEPT}`), "")}`), "");
  // a clause of its own after ";" (or in brackets) that has a verb is no part of the list
  const clause = (c: string) => (IS_NOT.test(c) ? (take(c.split(IS_NOT)[0]), "") : null);
  const kept = cutAt(text, /;/g)
    .filter((c, i) => i === 0 || (clause(c) === null && !new RegExp(String.raw`^\s*(?:\S+\s+){0,6}?(?:is|are|will|has|have|must|should)\b`, "i").test(c)))
    .join(";")
    .replace(/\(([^()]*)\)/g, (all, c: string) => clause(c) ?? all)
    .replace(new RegExp(String.raw`([(\[][^()\[\]]*?)[\s,;]*\b${EXCEPT}[^()\[\]]*(?=[)\]])`, "g"), (all, before: string) => (/\bwithout replacement\b/i.test(all) ? all : (take(all.slice(before.length)), before)))
    .replace(/\(\s*\)/g, " ");
  const inside = inBrackets(kept);
  for (const m of kept.matchAll(new RegExp(String.raw`[\s,;–—-]*(?:\band\s+)?\b${EXCEPT}`, "g"))) {
    const at = m.index + m[0].length;
    if (inside[at - 1] || (/without$/.test(m[0]) && /^\s+replacement\b/i.test(kept.slice(at)))) continue;
    take(kept.slice(at));
    return { kept: kept.slice(0, m.index).replace(/[\s,;]*\b(?:and|but|or|though|although|yet|while)\s*$/i, ""), out };
  }
  return { kept, out };
}

/** "The last section of chapter 6" is not chapter 6. */
const PIECE = /\b(?:sections?|parts?|pages?|half|end|start|beginning|appendix|problems?)\b[^;,]{0,30}?\b(?:of|in|from)\s+(?:the\s+)?(?:chapters?|chs?\.?|modules?|units?|weeks?|lectures?)\s*\d{1,2}/gi;
/** The units an exception names: "except chapter 5", "except 5 and 7" (then of the kind that was being listed). */
function outUnits(whole: string, word: string): Units[] {
  const out = whole.replace(PIECE, " ").replace(/(\d)\s*,?\s*(?:or|nor)\s+(?=(?:chapter\s*)?\d)/gi, "$1 and ");
  return unitsIn(word ? out.replace(/(^|;)\s*(?=\d{1,2}(?!\d|[%/]|[.:]\d))/g, `$1 ${word} `) : out);
}

// ---------- the object ----------
const ENTRY = new RegExp(String.raw`^(?:(${WORDS})\.?\s*)?(\d{1,2}(?:\s*(?:-|–|—|to|through|thru)\s*(?:(?:${WORDS})\.?\s*)?\d{1,2})?)(?![\d%/]|[.:]\d|\s*(?:st|nd|rd|th|points?|pts|minutes|questions|percent)\b)`, "i");
const NEXT_UNIT = new RegExp(String.raw`[\s,;]*(?:\b(?:and|plus)\s+|&\s*)?\b(?:${WORDS})\.?\s*\d|[,;]\s*(?:and\s+|&\s*)?\d{1,2}\s*[:–—-]\s*(?=\p{L})`, "iu");
/** The units an object starts with, each with its own name when it has one: "Chapters 5 (Bonds), 6 (Stocks) and 7". The
 *  rest is what stands after them. */
function unitList(text: string): { all: Units[]; topics: Topic[]; rest: string } {
  const all: Units[] = [];
  const topics: Topic[] = [];
  let word = "";
  let group = 0; // where the entries under one "Chapters" begin
  let rest = text;
  for (;;) {
    const gap = topics.length ? rest.match(/^[\s,;&•–—-]*(?:(?:and|plus)\s+)?/i)![0] : rest.match(/^\s*(?:the\s+)?/i)![0];
    const at = rest.slice(gap.length);
    const m = at.match(ENTRY);
    if (!m || !(m[1] || word)) break;
    let after = at.slice(m[0].length);
    // "Chapters 4 (Trusts) - 6 (Estates)" runs over what it doesn't name
    if (!m[1] && /[–—-]/.test(gap)) return { all: merged(all), topics, rest: `through ${at}` };
    // "Chapter 11 bankruptcy" is a topic, "6 sigma" too; "chapters 5-7 of the book" is still the chapters
    if (!/^\s*(?:$|[,;.:()[\]&•|"“–—-]|(?:and|plus|as well|of|in|from)\b)/i.test(after)) break;
    const u = coverage(`${m[1] || word} ${m[2].replace(new RegExp(`(?:${WORDS})\\.?`, "gi"), "")}`);
    if (!u) break;
    word = m[1] || word;
    all.push(u);
    let named: { name: string; detail: string } | null = null;
    // "Chapter 5 (Bonds)", "Chapter 5, “Bonds,”"
    const bracket = after.match(/^\s*[([]([^()[\]]*)[)\]]/) ?? after.match(/^\s*,?\s*["“]([^"“”]*)["”]/);
    // "Chapters 11 & 12 (Mitosis and Meiosis)": the two of them, and no one can say which is which
    if (m[1]) group = topics.length;
    const shared = topics.length > group && topics.slice(group).every((t) => !t.name);
    if (bracket) {
      after = after.slice(bracket[0].length);
      // "Unit 2 (Chapters 4-6)" is those chapters
      const inner = u.word === "chapter" ? undefined : unitsIn(bracket[1]).find((x) => x.word === "chapter");
      if (inner) {
        all[all.length - 1] = inner;
        topics.push(...inner.units.map((n) => ({ name: "", detail: "", units: [n] })));
        rest = after;
        continue;
      }
      if (u.units.length === 1 && !shared && !unitsIn(bracket[1]).length && !datesIn(bracket[1]).length && !/^(?:cont|optional|skim|all\b|pp?\b|pages?|entire|whole|only|\W*\d)/i.test(bracket[1].trim())) named = topicOf(bracket[1]);
    } else if (u.units.length === 1 && /^\s*[:–—-]\s*(?=\p{L})/u.test(after)) {
      const body = after.replace(/^\s*[:–—-]\s*/, "");
      const next = body.search(NEXT_UNIT);
      const commas = cutAt(body, /[,;]/g);
      if (next < 0 && (shared || (!topics.length && commas.length > 1))) {
        rest = `: ${body}`; // "Chapter 5: torts, contracts, agency", "chapters 5 & 6: torts, contracts": the list of all of them
        topics.push({ name: "", detail: "", units: u.units });
        return { all: merged(all), topics, rest };
      }
      const name = next >= 0 ? body.slice(0, next) : commas[0];
      named = topicOf(name);
      after = body.slice(name.length);
    }
    if (named && (GENERIC.test(named.name) || isJunk(named.name))) named = null;
    topics.push(...u.units.map((n) => ({ name: named?.name ?? "", detail: named?.detail ?? "", units: [n] })));
    rest = after;
  }
  return { all: merged(all), topics, rest };
}

const STARTS_UNIT = new RegExp(String.raw`^(?:${WORDS})\.?\s*\d`, "i");
/** The other marks people put between the items of a list. */
const marks = (s: string) => s.replace(/\s(?:[•·▪●]\s?|\/\s)/g, " ; ").replace(/\s\+\s/g, ", ");
/** The object ends where the sentence turns to something else: "... and agency, and is closed book", "... on March 9". */
const TURNS = new RegExp(
  String.raw`\s*(?:,\s*)?(?:\b(?:and|but|which|so|because|although|while|though|however)\s+)?\b(?:(?:it|you|there|this|we|the (?:exam|test|midterm|final))\s+)?(?:is|are|will|has|have|takes?|counts?|must|should|can|were|was|does|do)\b.*$` +
    String.raw`|\s*[,–—-]?\s*\b(?:on|at|in)\s+(?:(?:that|this) order\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|(?:${MON})\.?\s+\d|\d{1,2}[:/]\d|class\b|person\b|the testing center).*$` +
    String.raw`|\s*[,–—-]\s*(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|(?:${MON})\.?\s+\d|\d{1,2}\/\d).*$|\s*\|.*$|(?:[!?]|(?<!\b(?:pp?|chs?|secs?|nos?|vs|u\.s|e\.g|i\.e))\.)\s.*$`,
  "i",
);
const LEAD = /^[\s:–—,-]*(?:(?:(?:only|just|mainly|mostly|primarily|also|both|all of|roughly)\s+)*(?:(?:the\s+)?following(?:\s+(?:topics|chapters|materials?|areas|units))?\s*[:,–-]?|topics?\s*(?:such as|from|like|:|include:?)|(?:all\s+)?(?:the\s+)?(?:materials?|contents?|topics?|concepts|readings?|everything)\s+(?:from|in|of|covered in)\s+(?=(?:the\s+)?(?:chapters?|chs?\.?|modules?|units?|weeks?|lectures?|sections?)\s*\d))\s*)?(?:(?:only|just|mainly|mostly|primarily|also|both|all of|roughly)\s+)*/i;
type Listed = { topics: Topic[]; units: Units[]; /** taken out by name */ not: { units: Units[]; names: string[] } };
const names = (s: string) => s.split(/[,;()]|\b(?:and|or|nor|any|the|on|sections?|chapters?)\b/i).map((x) => topicKey(x)).filter(Boolean);

/** The object of "covers": its units and its topics. No topics and no units: there was something in it that is no topic,
 *  or nothing at all. `loose`: the student's own words, where one odd item doesn't spoil the rest. (pure) */
export function readObject(text: string, loose = false): Listed {
  const { kept, out } = cutOut(text);
  // "..., bonds and the format is ...": the verb belongs to a word of the list, so where the list ends is not known
  const turn = kept.match(TURNS);
  const unsure = /\.{3}|…/.test(kept) || /\(\s*(?:tentative\w*|probably|subject to change)[^)]*\)|\b(?:excluded|excepted|omitted|skipped|left out|aside)\s*(?:$|[,;.)])/i.test(kept) || !!turn && /^\s*(?:is|are|will|has|have|takes?|counts?|must|should|can|were|was|does|do)\b/i.test(turn[0]);
  const plain = kept.replace(TURNS, "").replace(/[\s,;]*\b(?:however|but|and|though|although|yet|also|now)[\s,;]*$/i, "");
  const lead = plain.match(LEAD)?.[0] ?? "";
  // "the following chapters: 7 (Sonnets), 8 (Odes)"
  const kind = /^\d/.test(plain.slice(lead.length)) ? lead.match(/\b(?:chapter|module|unit|lecture|section|week)/i)?.[0] ?? "" : "";
  let body = marks(squash(`${kind} ${plain.slice(lead.length)}`.replace(/\bonly\b/gi, " "))).replace(/,?\s+(?:as well as|along with|in addition to)\s+|,\s*plus\s+/gi, ", ");
  const head = unitList(body);
  let units = head.all;
  const not = { units: outUnits(out, best(units)?.word ?? ""), names: names(out) };
  let topics = head.topics;
  // "Chapter 4 (Glaciers) through Chapter 6 (Deserts)": what is between them isn't said
  let vague = unsure || (head.topics.length > 0 && /^\s*(?:(?:through|thru|to)\b|[/\\+~])/i.test(head.rest));
  body = head.rest.replace(/^[\s,;.]*(?:(?:and|plus|as well as|along with|&)\s+)?/i, "");
  // "Chapters 1 to 4: the accounting equation, ..." and "contract law: offer, acceptance, consideration"
  const listed = /^\s*:/.test(body);
  body = body.replace(/^\s*[:–—-]\s*/, "");
  if (!units.length && !listed) {
    const inside = inBrackets(body);
    const colon = [...body.matchAll(/:(?!\d)/g)].find((m) => !inside[m.index])?.index ?? -1;
    const before = body.slice(0, colon);
    if (colon > 0 && !/[,;]/.test(apart(before).name) && !JUNK.slice(0, 5).some((r) => r.test(before.trim()))) body = body.slice(colon + 1);
    else if (colon > 0 && !loose) return { topics: [], units: [], not };
  }
  // what stands loosely after the units ("of the textbook") adds nothing; a real item does
  if (units.length && !listed && GENERIC.test(body)) body = "";
  const items = splitTopics(body).filter((t) => !GENERIC.test(t.name) || unitsIn(t.name).length);
  const more: Topic[] = [];
  let bad = vague;
  for (const t of items) {
    const from = t.name.match(/^(.+?)\s+(?:from|(?:(?:covered|discussed)\s+)?in|since)\s+(.+)$/i); // "fiction from the first half of the course"
    const name = (from && GENERIC.test(from[2]) ? from[1] : t.name).replace(/(\p{L})-\s+(?!and\b|or\b|to\b)(?=\p{Ll})/gu, "$1-");
    // a unit in the middle of a list: "limits, Chapter 6: series"
    const u = unitList(name + (t.detail ? ` (${t.detail})` : ""));
    if (u.topics.length && !/\p{L}{3}/u.test(u.rest)) more.push(...u.topics), (units = merged([...units, ...u.all]));
    // ("part of Chapter 8": the chapters aren't all of it either)
    else if (isJunk(name) || (unitsIn(name).length && (!STARTS_UNIT.test(name) || unitsIn(name).flatMap((x) => x.units).length > 1))) (bad = true), (vague ||= unitsIn(name).length > 0);
    else more.push({ name: up(name), detail: t.detail, units: [] });
  }
  if (bad && !loose) (more.length = 0), vague && ((topics = []), (units = []));
  if (listed && more.some((t) => t.name)) topics = []; // the list says what is on those chapters
  const seen = new Set<string>();
  const off = new Set(not.units.flatMap((u) => u.units.map((n) => `${u.word} ${n}`)));
  const word = best(units)?.word ?? "";
  topics = [...topics, ...more]
    .filter((t) => !t.units.some((n) => off.has(`${word} ${n}`)) && !(t.name && not.names.includes(topicKey(t.name))))
    .filter((t) => !t.name || (topicKey(t.name) && !seen.has(topicKey(t.name)) && seen.add(topicKey(t.name))));
  return { topics, units: units.map((u) => ({ ...u, units: u.units.filter((n) => !off.has(`${u.word} ${n}`)) })).filter((u) => u.units.length), not };
}

// ---------- predicates ----------
const AUX = String.raw`(?:(?:will|would|shall|does|do|did|is|are|be|has|have|also|now|only|mainly|mostly|primarily)\s+)*`;
const NOT = String.raw`(?:(?:will|would|shall|does|do|did|is|are|can|could|should)\s*)?(?:not|never|no longer|won['’]?t|\w+n['’]t|cannot)\s+(?:\w+\s+){0,2}?`;
/** A verb with its "not", or a heading: "covers", "will not include", "topics:", "topics not covered:". */
const PRED = new RegExp(
  String.raw`(?:[,;]\s*)?(?:\b(?:and|but|although|though|while|which|that|so|yet)\s+)*(?:\b(?:it|this|the (?:exam|test|midterm|final))\s+)?` +
    String.raw`(?:(?<not>\b${NOT}(?:cover|includ|test|contain|have|ask|be on|focus|emphasi)\w*|\b${NOT}(?:over|on|about|from)\b|\b${AUX}(?:exclud|omit|skip)\w*|\btopics?\s+(?:that\s+(?:are|will be)\s+)?not\s+(?:covered|included|on it|tested)\b)` +
    String.raw`|(?<yes>\b${AUX}(?:cover(?:s|ing|ed)?|focus(?:es|ed|ing)?\s+on)\b|\b(?:topics?|coverage|material|content|concepts)\b(?:\s+(?:covered|tested|on it|list))*(?:\s+(?:includes?|are|will be|will include|will cover)\b|\s*(?=[:–-]))|\btopics\b)` +
    String.raw`|(?<has>\b${AUX}includ(?:es?|ing)\b)|(?<over>\b(?:is|are|be)?\s*(?:over|on|from)(?=\s+(?:only\s+)?(?:the\s+)?(?:${WORDS})\.?\s*\d)))\s*:?`,
  "gi",
);
const ALL = /\b(?:cumulative|comprehensive)\b|\b(?:everything|all (?:of )?the (?:topics|material|content))\s+(?:on|from|in|since|covered)\b(?!\s+(?:the\s+)?(?:chapters?|chs?|modules?|units?|weeks?|lectures?|sections?)\b)/i;
const NOT_ALL = /\b(?:not|non|\w+n['’]t|never)[\s-]*(?:(?:be|an?|really|fully|strictly)\s+)*(?:cumulative|comprehensive)\b/gi;
/** "Ch 4 Glaciers; Ch 5, Rivers": twice the same form is a list of names. (Once, "Chapter 11 bankruptcy" is a topic.) */
const NAMED_UNIT = new RegExp(String.raw`(\b(?:[Cc]h(?:apter)?s?|[Mm]odule|[Uu]nit|[Ww]eek|[Ll]ecture|[Ss]ection)\.?\s*\d{1,2}),?\s+(?=\p{Lu}\p{Ll}+\b(?<!\b(?:Chapters?|Chs?|Modules?|Units?|Weeks?|Lectures?|Sections?|Exam|Test|Quiz|Midterm|Final|And|To|Through|${MON})))`, "gu");
const withColons = (s: string) => ((s.match(NAMED_UNIT) ?? []).length > 1 ? s.replace(NAMED_UNIT, "$1: ") : s);
type Read = { topics: Topic[]; units: Units[]; not: { units: Units[]; names: string[] }; /** it ends on ":" with nothing after */ open: boolean };

/** What stands after an exam's name, up to the next exam. */
function reads(tail: string, word = ""): Read {
  const out: Read = { topics: [], units: [], not: { units: [], names: [] }, open: false };
  const no = (n: Read["not"]) => (out.not.units.push(...n.units), out.not.names.push(...n.names));
  let rest = withColons(marks(tail)).replace(NOT_ALL, (x) => " ".repeat(x.length)).replace(/\b(?:only|just)\b/gi, "    ");
  let own = "";
  for (let m = rest.match(/^[\s,]*\(([^()]*)\)/); m; m = rest.match(/^[\s,]*\(([^()]*)\)/)) {
    rest = rest.slice(m[0].length);
    // "Exam 2 (covers poetry, drama)" says it in brackets
    if (/^\s*(?:(?:will\s+)?cover|topics?\b)/i.test(m[1])) rest = ` ${m[1]} | ${rest}`;
    else own += ` ${m[1]} ;`;
  }
  const mine = cutOut(own);
  const inside = inBrackets(rest);
  // (a heading or an "on chapters 5-7" only opens; in the middle of an object it is part of it)
  const preds = [...rest.matchAll(PRED)].filter((m) => !inside[m.index]).filter((m, i) => i === 0 || (m.groups!.not && !/(?:includ|cover|test|exclud|omitt)ed\W*$/i.test(m[0])) || m.groups!.has || /cover|focus/i.test(m.groups!.yes ?? ""));
  // each verb has what stands up to the next one; the first must stand right after the exam
  if (!preds.length || !filler(rest.slice(0, preds[0].index).replace(/^\s*[,;]\s*(?=\w)/, " "))) preds.length = 0;
  out.units = notWhen(unitsIn(mine.kept));
  no({ units: outUnits(mine.out, best(out.units)?.word ?? word), names: [] });
  // "(Chapter 4: Glaciers; Chapter 5: Rivers)": named right there
  const inOwn = readObject(mine.kept.replace(/^[^;]*(?=;)/, (x) => (unitsIn(x).length ? x : "")).replace(/[\s;]+$/, "")).topics;
  if (inOwn.some((t) => t.name && (t.units.length || /\d\s*:/.test(mine.kept)))) out.topics = inOwn;
  if (preds.length) {
    out.units = merged([...out.units, ...notWhen(unitsIn(rest.slice(0, preds[0].index)))]);
    preds.forEach((m, i) => {
      const object = rest.slice(m.index + m[0].length, preds[i + 1]?.index ?? rest.length);
      // "covers no new material", "covers neither chapter 9 nor chapter 10"
      if (m.groups!.not || /^\s*(?:no|none|nothing|neither|not)\b/i.test(object)) return no({ units: outUnits(object, best(out.units)?.word ?? word), names: names(object) });
      if (!object.trim()) return void (out.open ||= i === preds.length - 1);
      const o = readObject(object);
      no(o.not);
      // "includes" is as often a format ("two essays") as a list: only when it says so itself
      if (m.groups!.has && !unitsIn(object.slice(0, 40)).length && !/^\s*(?:the\s+)?(?:following\s+)?(?:topics?|chapters?|units?)\b/i.test(object)) return;
      if (m.groups!.has && /^\s*(?:the\s+)?(?:following\s+)?(?:topics?|chapters?)\s*:?\s*$/i.test(object)) return void (out.open = true);
      if (!out.topics.length) out.topics = o.topics;
      out.units = merged([...out.units, ...o.units]);
    });
    return out;
  }
  // no verb: "Exam 2 (Chapters 5-8): loops, arrays", "Exam 2: Ch. 4-6 (Mar 5)", "Exam 2 | Mar 9 | Chapters 5-7"
  if (out.units.length && /^\s*:/.test(rest)) {
    const o = readObject(rest.replace(/^\s*:/, ""));
    no(o.not);
    out.topics = o.topics;
    if (!rest.replace(/^\s*:/, "").trim()) out.open = true;
    return out;
  }
  const at = rest.search(new RegExp(String.raw`\b(?:${WORDS})\.?\s*\d`, "i"));
  if (at >= 0 && filler(rest.slice(0, at)) && !out.units.length) {
    const cut = cutOut(rest.slice(at));
    const u = unitList(cut.kept);
    out.units = notWhen(u.all);
    no({ units: outUnits(cut.out, best(u.all)?.word ?? ""), names: names(cut.out) });
    if (out.units.length) {
      const o = /^\s*:/.test(u.rest) ? readObject(cut.kept) : null;
      out.topics = o ? o.topics : u.topics;
    }
  }
  return out;
}

// ---------- statements ----------
export type Says = Omit<Read, "open"> & { key: string; name: string; own: boolean; quote: string; cumulative: boolean };
/** A sentence that goes on about the exam named right before it. */
const OPENS = /^(?:(?:topics?(?:\s+covered)?\s*(?=[:–-])|topics?\s+(?=(?:covered\s+)?(?:include|are|will be)\b)|material\s*(?=:)|(?=cover(?:s|ing)\b))|it\s+(?=(?:will\s+|does\s+|won['’]?t\s+|doesn['’]t\s+)?(?:not\s+|also\s+|only\s+)*(?:cover|focus|includ|exclud)|(?:is|will be)\s+(?:over|on|cumulative|comprehensive)\b))/i;
/** In a text that is about one exam ("Exam 2" in its title) "the exam" is that one, and a line of chapters is its chapters. */
const THE_EXAM = /^(?:this|the)\s+(?:exam|test|midterm|final)\s+/i;
const JUST_UNITS = (s: string) => unitsIn(s).length > 0 && filler(s.replace(/\bonly\b|[.()]/gi, " "));
/** The sentence after it that takes something away: "Chapter 5 is not included.", "(Chapter 9 excluded.)", "Skip chapter 6." */
const TAKES = new RegExp(String.raw`^\W*(?:the\s+)?(?<what>[^.;:]{2,120}?)\s+(?:(?:is|are|was|were|will be|will|has been|have been)\s*)?(?:(?:not|n['’]t|no longer)\s+(?:be\s+)?(?:included|covered|tested|required|needed|on (?:it|this|the (?:exam|test)))|excluded|omitted|skipped|removed|dropped)\b|^\W*(?:(?:please|you (?:can|may|should)|we(?: will| are)?)\s+)?(?:skip\w*|omit\w*|ignore|leave out|(?:you(?:['’]re| are) )?not responsible for|(?:you )?(?:do not|don['’]t|need not|no) (?:need(?: to)?|have to|worry about)?\s*(?:study|know|read|review|learn)?)\s+(?<that>(?:the\s+)?(?:${WORDS})\.?\s*\d.*)$`, "i");
/** Not the exam but this week's class. */
const NOT_IT = /\b(?:this|next|last)\s+(?:week|unit|course|class|semester|month)\b|\btoday\b|\btomorrow\b|\bin class\b|\bin this\b/i;
const COLUMN = /^(?:topics?|covers|coverage|material|content|chapters?)(?:\s+(?:covered|tested))?$/i;

/** Everything a text says about what its exams cover, sentence by sentence. `about`: the exam the whole text belongs to (a
 *  quiz's own description, an announcement with its name in the title). (pure) */
export function saysOf(text: string, about?: { name: string; key: string }): Says[] {
  const out: Says[] = [];
  const lines = linesOf(text);
  /** The column of a table that says what an exam covers ("Exam | Date | Topics"). */
  let column = -1;
  /** The one exam of the sentence just before. Once something was listed for it, the next one can only take away. */
  let last: { name: string; key: string; own: boolean; listed: boolean; word: string } | null = null;
  const add = (m: { name: string; key: string; own: boolean }, r: Omit<Read, "open">, quote: string, cumulative: boolean) => {
    if (r.topics.length || r.units.length || r.not.units.length || r.not.names.length || cumulative) out.push({ key: m.key, name: m.name, own: m.own, topics: r.topics, units: r.units, not: r.not, quote, cumulative });
  };
  lines.forEach((line, li) => {
    if (!line.next) last = null;
    const cells = line.text.split("|").map((c) => c.trim());
    if (cells.length > 2) {
      const head = cells.findIndex((c) => COLUMN.test(c));
      if (head >= 0) column = head;
      const ms = head < 0 && column >= 0 && cells[column] ? mentions(line.text) : [];
      if (ms.length === 1 && !mentions(cells[column]).length) {
        const o = readObject(cells[column]);
        return add(ms[0], { ...o, not: o.not }, line.text, ALL.test(cells[column].replace(NOT_ALL, " ")));
      }
    }
    const all = sentencesOf(line.text);
    all.forEach((s, si) => {
      if (s.length > 2000) return void (last = null);
      let ms = mentions(s, !about);
      const it = about ? { ...about, own: false, listed: false, word: "" } : last;
      const near = it;
      const opens = s.match(OPENS) ?? (about && s.match(THE_EXAM));
      if (it && !NOT_IT.test(s) && (opens || (about && !ms.length && JUST_UNITS(s)))) {
        const end = opens && !/^topics?|^material/i.test(opens[0]) ? opens[0].length : 0;
        ms = [{ name: it.name, key: it.key, own: it.own, start: 0, end }, ...ms.filter((m) => m.start > end)];
      }
      const gone = it && ms.every((m) => /^(?:exam|test)$/.test(m.key)) ? s.match(TAKES) : null;
      if (gone) {
        const what = gone.groups!.what ?? gone.groups!.that;
        add(it!, { topics: [], units: [], not: { units: outUnits(what, it!.word), names: names(what) } }, s, false);
        return;
      }
      let word = it?.word ?? "";
      let listed = !!it?.listed && ms[0]?.key === it.key;
      ms.forEach((m, i) => {
        const before = s.slice(0, m.start);
        // "Chapter 8 is not on Exam 2"
        const off = before.match(/^(.*?)\s*\b(?:(?:is|are|will)\s+)?(?:not|never|won['’]?t|\w+n['’]t)\s+(?:be\s+)?(?:covered\s+|included\s+|tested\s+)?(?:on|in|for|by)\s+(?:the\s+)?$/i);
        if (off) return add(m.key === "exam" && near ? near : m, { topics: [], units: [], not: { units: unitsIn(off[1]), names: names(off[1]) } }, s, false);
        // "With the exception of Chapter 5, Exam 2 covers ..."
        const but = before.match(/\b(?:with the exception of|except(?: for)?|excluding|other than|apart from|aside from)\s+(.*)$/i);
        // "a review before Exam 2, covering old problems": that is about the review
        if (/\b(?:before|after|until|since|prior to|unlike|like|than|as)\s+(?:the\s+|on\s+|for\s+)?$|\b(?:review|practice|prep\w*|session|help)\b[^.;]{0,24}$/i.test(before)) return;
        // the next exam ends it only when something is said about that one ("everything on the midterm plus ..." goes on)
        const next = ms.slice(i + 1).find((x, j) => {
          const tail = s.slice(x.end, ms[i + 2 + j]?.start ?? s.length);
          const r = reads(tail);
          return r.topics.length || r.units.length || r.not.names.length || r.open || /^[\s:–|(-]*\d/.test(tail) || /^\s*(?:and\s+|which\s+)?(?:will\s+|does\s+)?(?:cover|includ)/i.test(tail);
        });
        const tail = s.slice(m.end, next?.start ?? s.length).replace(/[\s,;]*\b(?:and|while|but|whereas)?\s*(?:the\s+)?$/i, "");
        // "Homework for Exam 2 covers ...": what covers is the homework
        const other = /\b(?:for|of|on|in|to|from|with|by|about|at)\s+(?:the\s+)?$/i.test(before) && /^\W*(?:(?:will|does|do|also|only)\s+)*(?:not\s+)?(?:cover|includ|focus)/i.test(tail);
        let r = other ? reads("") : reads(tail, it?.word);
        // "Topics for Exam 2: a, b, c"
        const heading = before.match(/\b(?:topics?|materials?|content|concepts|coverage)\s+(?:(not)\s+)?(?:(?:covered|tested|included)\s+)?(?:for|on|in|of|by)\s+(?:the\s+)?$/i);
        if (heading && !r.topics.length) {
          const t = tail.match(/^[^:]{0,20}?\b(?:will\s+)?(?:include|are|is|be)\b\s*:?|^\s*[:–-]/i);
          if (t) r = reads(` ${heading[1] ? "will not cover" : "covers"} ${tail.slice(t[0].length)}`);
        }
        let quote = s;
        const whole = tail.replace(NOT_ALL, " ");
        const cumulative = ALL.test(`${ms.length === 1 ? before.replace(NOT_ALL, " ") : before.slice(-14)} ${whole}`);
        if (cumulative) {
          // "everything on the midterm plus systems development and the business case"
          const plus = tail.match(/\b(?:plus|as well as|along with|in addition to)\s+(.+)$/i) ?? tail.match(/\b(?:everything|all)\b[^,;]*?,?\s+and\s+(.+)$/i);
          if (/\b(?:everything|all)\b/i.test(whole)) r = { ...r, ...(plus ? readObject(plus[1]) : { topics: [], units: [] }) };
        }
        // "Exam 2 topics:" and the list below it
        if (r.open && si === all.length - 1 && lines[li + 1]?.next && !NOT_IT.test(s)) {
          const below: Line[] = [];
          for (let k = li + 1; lines[k]?.bullet && lines[k].next; k++) below.push(lines[k]);
          if (below.length > 1) {
            const read = below.map((b) => bullet(b.text.replace(BULLET, "")));
            const good = read.filter((t) => t.length);
            if (good.length * 3 >= read.length * 2) (r = { ...r, topics: good.flat(), units: merged([...r.units, ...below.flatMap((b, k) => (read[k].some((t) => t.units.length) ? unitsIn(b.text) : []))]) }), (quote = [s, ...below.map((b) => b.text)].join(" "));
          } else if (!below.length && /[,;]/.test(lines[li + 1].text) && !mentions(lines[li + 1].text).length) {
            const more = sentencesOf(lines[li + 1].text)[0];
            const o = readObject(more);
            (r = { ...r, ...o }), (quote = `${s} ${more}`);
          }
        }
        if (but) r = { ...r, not: { units: [...r.not.units, ...outUnits(but[1], "")], names: [...r.not.names, ...names(but[1])] } };
        if (m.end <= (opens?.[0].length ?? -1) && m.start === 0 && it?.listed) r = { ...r, topics: [], units: [] };
        // "The exam does not cover chapter 14.", right after Exam 2: what it takes away is taken from that one
        if (near && near.key !== m.key && /^(?:exam|test)$/.test(m.key)) return r.topics.length || r.units.length ? undefined : add(near, r, s, false);
        word = best(r.units)?.word ?? word;
        listed ||= r.topics.length > 0 || r.units.length > 0;
        add(m, r, quote, cumulative);
      });
      // (a sentence of its own in between, and "it" is something else)
      if (!about) last = ms.length === 1 ? { name: ms[0].name, key: ms[0].key, own: ms[0].own, listed, word } : null;
    });
  });
  return out;
}
/** One bullet of a list is one topic, whatever commas it has, or the chapters it names. Nothing: it is neither. */
function bullet(text: string): Topic[] {
  const { kept } = cutOut(text);
  const u = unitList(kept);
  if (u.topics.length && !/\p{L}{3}/u.test(u.rest.replace(/^\s*:.*/, ""))) {
    const named = u.topics.length === 1 && /^\s*:/.test(u.rest) ? topicOf(u.rest) : null;
    return named && !GENERIC.test(named.name) && !isJunk(named.name) ? [{ ...named, units: u.topics[0].units }] : u.topics;
  }
  const t = topicOf(kept);
  return t && !GENERIC.test(t.name) && !isJunk(t.name) ? [{ ...t, units: [] }] : [];
}

// ---------- the name of a unit ----------
/** "Chapter 6: Inventory" says that chapter 6 is Inventory. Null: it gives that unit no name of its own. (pure) */
export function unitName(text: string, unit: number, word: string, whole = false): { name: string; detail: string } | null {
  for (const m of text.matchAll(UNIT)) {
    if (whole && text.slice(0, m.index).trim()) return null;
    const u = coverage(m[0]);
    if (!u || u.word !== word || u.units.length !== 1 || u.units[0] !== unit) continue;
    let rest = text.slice(m.index + m[0].length).replace(/^\s*\([^)]*\)/, "");
    if (!/^\s*[:|–—-]\s*(?=\p{L})/u.test(rest)) continue;
    rest = rest.replace(/^\s*[:|–—-]\s*/, "");
    const other = rest.search(new RegExp(UNIT.source, "i"));
    if (other >= 0) rest = rest.slice(0, other);
    const cut = [mentions(rest)[0]?.start, datesIn(rest)[0]?.start].filter((x): x is number => x !== undefined);
    if (cut.length) rest = rest.slice(0, Math.min(...cut));
    rest = rest.replace(/\s*[|;].*$|[.!?](?:\s.*)?$|[,\s(–-]+(?:hw|homework|quiz|exam|read(?:ing)?|problems?|assignment|lab|due|pp?\.)\s*(?:#?\s*\d|due\b|$).*$/i, "").replace(/\.(?:pdf|pptx?|docx?|html?)$/i, "");
    const t = topicOf(rest.replace(/[\s,;:–(-]+$/, ""));
    if (t && /\p{L}{2}/u.test(t.name) && !GENERIC.test(t.name) && !isJunk(t.name)) return t;
  }
  return null;
}
