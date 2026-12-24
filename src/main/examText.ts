// What a syllabus, a quiz description or an announcement says about an exam: its name, its day, its weight. (What is on
// it: examCovers.ts.) Pure, plain rules, no AI. The bar is "never invent": every rule here would rather find nothing
// (then Milo asks the student) than read something that isn't said. A quote is always the source's own words, in a row.
import { dateIn, noFractions, UNIT } from "./classGuide";
import { topicKey } from "./topicKey";

const DAY = 86400e3;
export const squash = (s: string) => s.replace(/\s+/g, " ").trim();
export const up = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

// ---------- brackets and lists ----------
/** Where the brackets of a text are: true for every character inside one (the brackets too). One that is never closed
 *  runs to the end. */
export function inBrackets(s: string): boolean[] {
  const out: boolean[] = [];
  let deep = 0;
  for (const c of s) {
    if (c === "(" || c === "[") deep++;
    for (let i = 0; i < c.length; i++) out.push(deep > 0);
    if ((c === ")" || c === "]") && deep) deep--;
  }
  return out;
}
/** Cut at every `re` that is outside brackets. */
export function cutAt(s: string, re: RegExp): string[] {
  const inside = inBrackets(s);
  const out: string[] = [];
  let at = 0;
  for (const m of s.matchAll(re)) {
    if (inside[m.index]) continue;
    out.push(s.slice(at, m.index));
    at = m.index + m[0].length;
  }
  return [...out, s.slice(at)];
}
const wordsIn = (s: string) => s.replace(/^\s*the\s+/i, "").split(/\s+/).filter(Boolean).length;
/** A text without what stands in its brackets, and that. */
export function apart(s: string): { name: string; detail: string } {
  const inside = inBrackets(s);
  let name = "";
  let detail = "";
  for (let i = 0; i < s.length; i++) {
    if (!inside[i]) name += s[i];
    else if (/[([]/.test(s[i])) (name += " "), (detail += detail ? "; " : "");
    else if (!/[)\]]/.test(s[i])) detail += s[i];
  }
  return { name: squash(name), detail: squash(detail) };
}
/** One item of a list as a topic: "the inventory cost flow (FIFO, LIFO)". Null when it is none. */
export function topicOf(item: string): { name: string; detail: string } | null {
  const t = apart(item);
  const name = up(t.name.replace(/^[\s\-–—:.,•*]+|[\s\-–—:.,;]+$/g, "").replace(/^the\s+/i, ""));
  return /\p{L}/u.test(name) && name.length <= 80 ? { name, detail: t.detail } : null;
}
/** A list as a professor writes it, in topics: "inventory cost flow (FIFO, LIFO), cash and bank reconciliations". (pure) */
export function splitTopics(list: string): { name: string; detail: string }[] {
  const s = squash(String(list ?? "").slice(0, 6000)).replace(/[\s.;,]+$/, "");
  let items = cutAt(s, /;/g);
  if (items.length === 1) {
    items = cutAt(s, /,(?!\d{3}(?!\d))/g);
    const last = items.length - 1;
    if (last > 0) {
      // "price, place and promotion" is three; "x reconciliations, receivables and the allowance method" stays two, and
      // so does a pair that shares a word ("file input and output", "consumer and producer surplus"): one side is longer
      const ends = cutAt(items[last], /\s+(?:and|&)\s+/gi);
      const and = items.slice(0, last).some((x) => cutAt(x, /\b(?:and|&)\b/gi).length > 1);
      if (!and && ends.length === 2 && ends.every((x) => x.trim()) && wordsIn(apart(ends[0]).name) === wordsIn(apart(ends[1]).name) && [...items.slice(0, last), ...ends].every((x) => wordsIn(apart(x).name) <= 3)) items.splice(last, 1, ...ends);
    } else {
      const two = cutAt(s, /\s+and\s+/gi);
      if (two.length === 2 && two.every((x) => x.trim() && wordsIn(apart(x).name) <= 4)) items = two;
    }
  }
  if (items.length > 1) items = items.map((x) => x.replace(/^\s*(?:and|&)\s+/i, ""));
  return items.map(topicOf).filter((t) => t !== null).slice(0, 24);
}

// ---------- lines and sentences ----------
export const BULLET = /^(?:[-–—•·▪●◦*]|o(?= )|\(?\d{1,2}[.)]|\(?[a-z][.)])\s+(?=\S)/;
const VERB = /\b(?:is|are|was|were|will|be|been|has|have|must|should|may|can|cannot|you|your|we|our|please|due|no|not)\b/i;
export type Line = { text: string; bullet: boolean; /** follows the line before with no empty line between */ next: boolean; /** put together from short lines with no comma between them: who knows where one thing ends */ loose?: true };

/** Does the next printed line go on with this one? (A PDF breaks its lines anywhere.) */
function goesOn(a: string, b: string, width: number): boolean {
  if (a.length > 1500 || a.length + b.length > LONG || BULLET.test(b) || /\|/.test(a + b) || /[.!?]["”')\]]*$/.test(a)) return false;
  const inside = inBrackets(a);
  if (inside[a.length - 1] && !/[)\]]$/.test(a)) return true;
  if (/[,;&]$/.test(a) || /\b(?:and|or|of|the|in|for|with|to|a|an|on|by|from|plus|covers?|covering)$/i.test(a)) return true;
  if (/^\p{Ll}/u.test(b)) return !/:$/.test(a);
  if (/^(?:covers?|topics?|the following)/i.test(b)) return false;
  // a full line whose next word had no room, and what follows still reads as the same list
  if (!width || a.length + 1 + b.split(" ")[0].length <= width) return false;
  const rest = b.split(/[.!?](?:\s|$)/)[0];
  return !VERB.test(rest) && !/[:%|]/.test(rest) && !mentions(b).some((m) => m.start === 0) && /[,;]/.test(rest);
}
/** A Word table comes as one cell a line ("Feb 15", "| Exam 1", "| Ch 7"), with nothing where a row ends. The width that
 *  puts every day in one column and every exam in one other gives the rows back; none does: the cells stay apart. */
function tableRows(cells: string[]): string[] {
  const days = cells.map((c, i) => (c.length < 40 && datesIn(c).length ? i : -1)).filter((i) => i >= 0);
  const exams = cells.map((c, i) => (c.length < 60 && mentions(c).length ? i : -1)).filter((i) => i >= 0);
  const fits = (n: number) => {
    const col = (xs: number[]) => new Set(xs.map((i) => i % n));
    return cells.length % n < 2 && col(exams).size === 1 && col(days).size <= 1 && !col(days).has(exams[0] % n);
  };
  if (exams.length >= 2) {
    const n = [3, 4, 5, 2, 6, 7, 8].find(fits);
    if (n) return Array.from({ length: Math.ceil(cells.length / n) }, (_, r) => cells.slice(r * n, r * n + n).join(" | "));
  }
  return cells;
}
/** The most one text gets: a syllabus is a few pages, and anything can be behind that name. */
const READ = 300000;
const LINES = 4000;
const LONG = 2000;
/** A page that is one endless line, sentence by sentence; a sentence that is itself endless is cut. */
const shorter = (l: string) => (l.length > LONG ? sentencesOf(l).map((s) => s.slice(0, LONG)) : [l]);
/** A text in lines as they are meant: broken lines joined, the rows of a Word table put together. (pure) */
export function linesOf(text: string): Line[] {
  const raw = String(text ?? "")
    .slice(0, READ)
    .replace(/\r\n?/g, "\n")
    .split("\n", LINES)
    .flatMap((l) => (l.length > LONG ? shorter(squash(l)) : [squash(l)]))
    .slice(0, LINES);
  const long = Math.max(0, ...raw.map((l) => (l.length < 160 ? l.length : 0)));
  const width = long >= 60 && raw.filter((l) => l.length >= long * 0.85 && l.length <= long).length >= 4 ? long : 0;
  const out: Line[] = [];
  let gap = true;
  for (let i = 0; i < raw.length; i++) {
    let l = raw[i];
    if (!l) {
      gap = true;
      continue;
    }
    if (raw[i + 1]?.startsWith("|") && !l.includes("|")) {
      const cells = [l];
      for (; raw[i + 1]?.startsWith("|"); i++) cells.push(squash(raw[i + 1].slice(1)));
      for (const r of tableRows(cells)) if (/[^\s|]/.test(r)) out.push({ text: r, bullet: false, next: false });
      gap = true;
      continue;
    }
    const bullet = BULLET.test(l);
    let loose = false;
    while (raw[i + 1] && goesOn(l, raw[i + 1], width)) {
      loose ||= raw[i].length < 45 && /[\p{L}\p{N}]$/u.test(l) && !/^(?:and|or|of|in|for|with|to|on|by|from|plus)\b/.test(raw[i + 1]) && !/\b(?:and|or|of|the|in|for|with|to|a|an|on|by|from|plus|covers?|covering)$/i.test(l);
      l = `${l} ${raw[++i]}`;
    }
    out.push({ text: l, bullet, next: !gap, ...(loose ? { loose } : {}) });
    gap = false;
  }
  return out;
}
const SHORT = /\b(?:chs?|vols?|dr|prof|mr|mrs|ms|vs|no|nos|secs?|pp?|st|fig|approx|e\.g|i\.e|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun|u\.s|a\.m|p\.m)\.$/i;
/** The sentences of a line ("Ch. 5" and "........" end none). (pure) */
export function sentencesOf(line: string): string[] {
  const out: string[] = [];
  let at = 0;
  for (const m of line.matchAll(/(?<!\.)[.!?]["”')\]]*\s+(?=["“'([]?[\p{Lu}\p{N}•])/gu)) {
    if (SHORT.test(line.slice(Math.max(at, m.index - 12), m.index + 1))) continue;
    out.push(line.slice(at, m.index + m[0].length).trim());
    at = m.index + m[0].length;
  }
  return [...out, line.slice(at).trim()].filter(Boolean);
}

// ---------- exams by name ----------
const N = String.raw`(?:\s*#?\s*(?:[1-9]\d?(?!\d|\s*(?:%|percent|points?|pts|min)|[/:.]\d|-\d)|I{2,3}\b|IV\b))`;
const EXAM = new RegExp(
  String.raw`\b(?:lab(?:oratory)?\s+(?:practical|exam|midterm|final)(?:\s+exam)?${N}?|practical(?:\s+exam)?${N}?` +
    String.raw`|(?:unit|chapter|module|ch\.?)s?\s*\d{1,2}(?:\s*(?:-|–|to|and|&)\s*\d{1,2})?\s+(?:exam|test)|(?:unit|chapter|module)\s+(?:exam|test)${N}` +
    String.raw`|(?:first|second|third|fourth|1st|2nd|3rd|4th)\s+(?:mid-?term|exam|test)(?:\s+exam)?` +
    String.raw`|mid-?term(?:\s+(?:exam(?:ination)?|test))?${N}?|final(?:\s+(?:exam(?:ination)?|test))?|(?:exam|test|prelim)${N})(?![\w-])`,
  "gi",
);
/** "the Venture Math Test": only as a proper name. */
const NAMED = /\b(?:[A-Z][\w'&-]*\s+){1,4}(?:Test|Exam)\b(?!\s*#?\s*\d)/g;
const NO_NAME = /\b(?:makeup|make-up|practice|review|prep\w*|sample|mock|each|every|all|any|no|if|on|in|for|during|after|before|closed|open|online|written|common|optional|course|pre|post|placement|proctor\w*|lockdown|browser|syllabus|setup|tech\w*|demo|drug|paired|hypothesis|significance|t|z|f|chi)\b/i;
/** What follows a name and makes it something else: "final paper", "Exam 1 review", "midterm grades". */
const ELSE = /^[\s:–-]*(?:papers?|projects?|essays?|portfolios?|presentations?|pitch\w*|reports?|drafts?|grades?|scores?|break|recess|eval\w*|reviews?|prep\w*|practice|study|corrections?|re-?takes?|make-?ups?|wrapper|reflections?|periods?|weeks?\b(?!\s*\d)|schedules?|polic\w+|rules|formats?|submissions?|plan\w*|performance|concert|exhibit\w*|products?|versions?|average|curve|standings?|deficien\w*|progress|surveys?|feedback|formula|cheat|sign|regist\w*|conflicts?|accommodat\w*|applications?|knowledge|skills|assessment\s+plan)\b/i;
/** A bare "final" is the exam only in these places. */
const FINAL_NEXT = /^\s*(?:$|[:;,.)(|=–-]|\d|(?:topics?|covers?|covering|coverage|will|is|on|material|content|and|or|replaces|counts?|worth|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat)\w*\b)/i;
export type Mention = { name: string; key: string; start: number; end: number; /** a proper name ("Venture Math Test") */ own: boolean };
const ORDER: Record<string, string> = { first: "1", second: "2", third: "3", fourth: "4", ii: "2", iii: "3", iv: "4" };
/** One key for one exam: "Midterm" and "Midterm Exam", "EXAM #2" and "Exam 2", "Final" and "Final Examination". (pure) */
export function examKey(name: string): string {
  const t = topicKey(String(name ?? "").replace(/mid-term/gi, "midterm")).replace(/#/g, " ").replace(/^the /, "");
  const n = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/)?.[1] ?? ORDER[t.match(/\b(first|second|third|fourth|ii|iii|iv)\b/)?.[1] ?? ""] ?? "";
  if (/^(?:cumulative |comprehensive )?final(?: exam| examination| test)?$/.test(t)) return "final";
  if (/\bpractical\b|^lab(?:oratory)? exam/.test(t)) return `practical${n}`;
  if (/\bmidterm\b/.test(t)) return `midterm${n}`;
  if (/^(?:unit|chapter|module|ch)s?\b/.test(t)) return t.replace(/\b(?:exam|test)\b/, "").replace(/ /g, "");
  if (/^(?:exam|test|prelim) ?\d*$/.test(t) || /^\w+ (?:exam|test)$/.test(t) && ORDER[t.split(" ")[0]] || /^(?:exam|test) (?:ii|iii|iv)$/.test(t)) return `${t.includes("test") ? "test" : t.includes("prelim") ? "prelim" : "exam"}${n}`;
  return t.replace(/ /g, "");
}
/** The name as Milo shows it: "Exam 2", "Midterm Exam". (pure) */
export const examTitle = (s: string) =>
  squash(s.replace(/#\s*/, " ").replace(/^the\s+/i, "")).slice(0, 60).replace(/\b\p{L}[\p{L}'’]*/gu, (w) => (/^(?:ii|iii|iv)$/i.test(w) ? w.toUpperCase() : /^\p{Lu}[\p{Ll}'’]*$/u.test(w) || !/^(?:exam|examination|midterm|mid|term|final|test|prelim|unit|chapters?|modules?|lab|laboratory|practical|first|second|third|fourth)$/i.test(w) ? w : up(w.toLowerCase())));
/** A class with one exam just calls it that: "Exam: March 9". */
const ONE = /\b(?:Exam|EXAM|Test|TEST|(?<=\b[Tt]he )(?:exam|test))\b(?!\s*#?\s*\d)/g;
/** Every exam a sentence names, in order. `one`: "Exam" alone counts when there is no other. (pure) */
export function mentions(s: string, one = false): Mention[] {
  const out: Mention[] = [];
  for (const m of s.matchAll(EXAM)) {
    const start = m.index;
    const end = start + m[0].length;
    const after = s.slice(end);
    if (ELSE.test(after)) continue;
    const before = s.slice(0, start);
    if (/(?:make-?up|practice|review|mock|sample|pre-?|post-?|\b(?:no|not have an?|without an?))[\s-]*$/i.test(before)) continue;
    if (/^(?:final|practical)$/i.test(m[0]) && (!FINAL_NEXT.test(after) || (/^\p{Ll}/u.test(m[0]) && !/\b(?:the|your|a|and|cumulative|comprehensive)\s+$/i.test(before)))) continue;
    out.push({ name: examTitle(m[0]), key: examKey(m[0]), start, end, own: false });
  }
  for (const m of s.matchAll(NAMED)) {
    const name = m[0].replace(/^(?:(?:The|A|An|This|Our|Your|Grading|One)\s+)+/, "");
    const start = m.index + m[0].length - name.length;
    if (!/\s/.test(name) || NO_NAME.test(name) || ELSE.test(s.slice(m.index + m[0].length)) || out.some((o) => o.start < m.index + m[0].length && o.end > m.index)) continue;
    out.push({ name: examTitle(name), key: examKey(name), start, end: start + name.length, own: true });
  }
  if (one && !out.length)
    for (const m of s.matchAll(ONE)) {
      const end = m.index + m[0].length;
      if (ELSE.test(s.slice(end)) || /(?:make-?up|practice|review|mock|sample|pre-?|post-?|browser|no|[a-z]-)\s*$/i.test(s.slice(0, m.index))) continue;
      return [{ name: examTitle(m[0].toLowerCase()), key: m[0].toLowerCase(), start: m.index, end, own: false }];
    }
  return out.sort((a, b) => a.start - b.start);
}

// ---------- days ----------
export const MON = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DATE = new RegExp(String.raw`\b(?:(${MON})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d\d))?|(?<!\b(?:exam|test|midterm|practical|week|chapter|unit|module|quiz)\s*#?\s*)(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${MON})\b\.?(?!\s*\d{1,2}\b)(?:,?\s+(20\d\d))?|(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?|(20\d\d)-(\d\d)-(\d\d))(?![\d%])`, "gi");
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type Written = { start: number; end: number; /** "Mar 11" */ day: string; year: number | null; /** "Mar 22-26", "Oct 20 & 22", "Oct 22 or 27": no one day */ span: boolean };
/** "Oct 20 & 22", "Oct 20, 22 |", "Oct 22 or Oct 27": two days, not "Mar 9 and 10 questions". */
const PAIR = new RegExp(String.raw`^\s*(?:(?:&|and|or)\s*(?:[a-z]+day,?\s*)?(?:(?:${MON})\.?\s*)?\d{1,2}(?:\/\d{1,2})?(?:st|nd|rd|th)?|,\s*\d{1,2}(?=\s*(?:$|[|:;)])))(?!\d|\s*(?:%|:\d|am\b|pm\b|a\.m|p\.m|points?|pts|questions?|problems?|chapters?|minutes?|hours?|pages?))`, "i");
/** The days written in a text. (pure) */
export function datesIn(s: string): Written[] {
  const out: Written[] = [];
  for (const m of noFractions(s).matchAll(DATE)) {
    const word = (m[1] ?? m[5])?.slice(0, 3).toLowerCase();
    const mo = word ? SHORT_MONTHS.findIndex((x) => x.toLowerCase() === word) + 1 : Number(m[7] ?? m[11]);
    const d = Number(m[2] ?? m[4] ?? m[8] ?? m[12]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    const y = m[3] ?? m[6] ?? m[9] ?? m[10];
    const end = m.index + m[0].length;
    const span = new RegExp(String.raw`^\s*(?:-|–|—|to|through)\s*(?:(?:${MON})\.?\s*)?\d{1,2}(?!\d|\s*(?::|%|am|pm|a\.m|p\.m))`, "i").test(s.slice(end));
    const two = PAIR.test(s.slice(end, end + 40));
    // the other end of it: "Oct 19 - Oct 23", "Oct 22 or Oct 27"
    const last = out[out.length - 1];
    const other = !!last?.span && /^\s*(?:-|–|—|to|through|&|and|or)\s*(?:[a-z]+day,?\s*)?$/i.test(s.slice(last.end, m.index));
    // (the "week of March 8" is no one day either)
    out.push({ start: m.index, end, day: `${SHORT_MONTHS[mo - 1]} ${d}`, year: y ? Number(y.length === 2 ? `20${y}` : y) : null, span: span || two || other || /\bweek of\s+$/i.test(s.slice(Math.max(0, m.index - 12), m.index)) });
  }
  return out;
}
/** That day at noon: this term's, past or to come. Null: some other year. */
function when(w: Written, now: number): number | null {
  if (w.year) {
    const [m, d] = w.day.split(" ");
    const t = new Date(w.year, SHORT_MONTHS.indexOf(m), Number(d), 12).getTime();
    return Math.abs(t - now) < 300 * DAY ? t : null;
  }
  return dateIn(w.day, now) ?? dateIn(w.day, now - 149 * DAY);
}
/** Words that may stand between an exam and its day, its percent or what it covers. */
const FILL = new RegExp(
  String.raw`\b(?:is|are|will|be|held|given|scheduled|set|for|on|in|at|the|a|an|and|which|it|that|this|class|exam|test|tentative(?:ly)?|worth|of|your|our|course|total|final|grade|points?|pts|minutes|mins?|online|(?:not\s+)?(?:cumulative|comprehensive)|week|date|day|weight|value|from|to|next|counts?|also|due|has|been|was|back|moved|rescheduled|postponed|pushed|shifted|changed|now|new|am|pm|noon|take|takes|place|we|have|\d+(?:st|nd|rd|th)?|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun|th|tu|tr|(?:mon|tues|wednes|thurs|fri|satur|sun)day|${MON})\b|[^\p{L}]`,
  "giu",
);
export const filler = (s: string) => !s.replace(UNIT, " ").replace(FILL, "").trim();
/** A sentence that names an exam and a day, but not the exam's day. */
const NOT_ITS_DAY = /\b(?:make-?up|re-?grad\w*|returned|graded|posted|review|practice|prep\w*|sign[- ]?up|regist\w+|request\w*|conflicts?|accommodat\w+|deadline|submit\w*|turn(?:ed)? in|before|prior|after|missed)\b/i;
export type ExamDay = { name: string; key: string; own: boolean; at: number | null; past: boolean; quote: string; /** it says something of the day, but no single one */ vague: boolean };
/** The exams a text names, each with the day it gives it (null: none, or no single day). (pure) */
export function examDays(text: string, now: number): ExamDay[] {
  const out: ExamDay[] = [];
  for (const line of linesOf(text)) {
    for (const s of sentencesOf(line.text)) {
      const ms = mentions(s, true);
      if (!ms.length || s.length > 1500) continue;
      const written = datesIn(s);
      const cells = s.includes("|") ? s.split("|") : [];
      ms.forEach((m, i) => {
        // "Homework 6 is due March 5, Exam 2 ..." is not the exam's day; "the take-home midterm is due March 5" is
        const days = /\bdue\b/i.test(s.slice(0, m.start)) ? [] : written.filter((d) => !NOT_ITS_DAY.test(s.slice(0, Math.max(d.end, m.start)) + (s.slice(d.end).match(/^[^,;.()|]{0,40}/)?.[0] ?? "")));
        const first = days[0] && days[0].start < ms[0].start;
        const to = ms[i + 1]?.start ?? s.length;
        const from = i ? ms[i - 1].end : 0;
        // "moved from March 10 to March 12": the last one
        const after = days.filter((d) => d.start >= m.end && d.start < to);
        const next = after.find((d) => filler(s.slice(m.end, d.start)));
        const moved = next && after.length === 2 && /\bto\s+\D*$/i.test(s.slice(after[0].end, after[1].start)) && /\b(?:moved?|rescheduled|postponed|pushed|shifted|changed)\b/i.test(s) ? { ...after[1], span: false } : next;
        const before = days.filter((d) => d.start >= from && d.end <= m.start).pop();
        // a row of a schedule starts with its day; else only filler stands between them
        const row = before && ms.length === 1 && days.length === 1 && filler(s.slice(0, before.start)) && s.length < 200;
        // (or it is a row of a table, with its day alone in one cell)
        const cell = cells.length > 2 && ms.length === 1 && days.length === 1 && cells.some((c) => c.includes(s.slice(days[0].start, days[0].end)) && filler(c)) ? days[0] : undefined;
        // two different days beside its name, and no "moved from ... to ...": no one day, however it is said
        const near = (first ? days.filter((d) => d.start >= from && d.end <= m.start && filler(s.slice(d.end, m.start))) : []).concat(after);
        const several = new Set(near.map((d) => d.day)).size > 1 && moved === next;
        const mine = cell ?? (first ? (before && (row || filler(s.slice(before.end, m.start))) ? before : ms.length === 1 ? moved : undefined) : moved);
        const t = mine ? when(mine, now) : null;
        const lastDay = t !== null && (mine!.span || several) ? t + 6 * DAY : t;
        out.push({ name: m.name, key: m.key, own: m.own, at: mine?.span || several ? null : t, past: lastDay !== null && lastDay < now - DAY / 2, quote: s, vague: (t === null || mine!.span || several) && days.length > 0 });
      });
    }
  }
  return out;
}
/** Does the text say the class has no exams at all? (pure) */
export function saysNoExams(text: string): boolean {
  const kinds = String.raw`(?:(?:mid-?terms?|finals?|exams?|examinations?|tests?|quizzes)(?:\s*(?:,|or|and|nor|&)\s*)?)+`;
  return new RegExp(String.raw`\b(?:no|not have|(?:doesn|don|aren)['’]?t (?:have|give|any)|without|zero)\s+(?:any\s+)?(?:(?:traditional|formal|written|in-class|scheduled)\s+)*(?:[\w-]+\s+or\s+)?(?:exams|tests|exam|final|midterm)\b(?!\s+(?:grade|score|will be|may be|is|are|can|during|on|question))|\bexams?\s*:\s*none\b|\b(?:has|have|there (?:are|is|will be)) no ${kinds}(?=\s*(?:[.,;:!]|in this|for this|$))`, "i").test(text);
}

// ---------- the percent ----------
/** The percent written next to the exam's own name in a grading line. Two different ones, or none: null. (pure) */
export function examWeight(syllabus: string, name: string): number | null {
  const key = examKey(name);
  const found = new Set<number>();
  // what may follow the number: the end of the item, "of your grade", the next name or day. Not "75% multiple choice".
  const END = String.raw`\s*(?:%|percent\b)(?=\s*(?:$|[),;|.\]/–-]|each\b|of\s+(?:(?:the|your|total|final|overall|course|semester)\s+)*(?:grade|course|mark|total|class|points)\b|and\b|\(|\d|\p{Lu}))`;
  for (const line of linesOf(syllabus)) {
    for (const part of line.text.split(/[,;\n]|(?<!\.)\.\s/)) {
      const text = part.replace(/^\s*(?:grading|grades?|breakdown|weights?|assessment|evaluation)[^:%\d]{0,40}:\s*/i, "");
      const numberFirst = /^[\s|•*·(-]*\d/.test(text);
      for (const m of mentions(text)) {
        if (m.key !== key) continue;
        const after = text.slice(m.end).match(new RegExp(String.raw`^(.{0,60}?)(?<![\d.])(\d{1,3}(?:\.\d+)?)${END}`, "u"));
        const before = text.slice(0, m.start).match(/(?<![\d.])(\d{1,3}(?:\.\d+)?)\s*(?:%|percent\b)[\s:–|-]*(?:for\s+(?:the\s+)?|the\s+)?$/i);
        const a = after && !/%/.test(after[1]) && filler(after[1]) ? Number(after[2]) : null;
        const n = numberFirst && before ? Number(before[1]) : a ?? (before && numberFirst ? Number(before[1]) : null);
        if (n !== null && n > 0 && n <= 100) found.add(n);
      }
    }
  }
  return found.size === 1 ? [...found][0] : null;
}
