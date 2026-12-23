// What a syllabus, a quiz description or an announcement says about an exam: its name, its day, its weight, and the
// list of what is on it. Pure, plain rules, no AI. The bar is "never invent": every rule here would rather find nothing
// (then Milo asks the student) than read something that isn't said. A quote is always the source's own words, in a row.
import { coverage, dateIn, UNIT } from "./classGuide";
import { topicKey } from "./topicKey";

export type Units = { word: string; units: number[] };
const DAY = 86400e3;
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const up = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

// ---------- brackets and lists ----------
/** Where the brackets of a text are: true for every character inside one (the brackets too). One that is never closed
 *  runs to the end. */
function inBrackets(s: string): boolean[] {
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
function cutAt(s: string, re: RegExp): string[] {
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
function apart(s: string): { name: string; detail: string } {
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
function topicOf(item: string): { name: string; detail: string } | null {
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
      // "price, place and promotion" is three; "x reconciliations, receivables and the allowance method" stays two
      const ends = cutAt(items[last], /\s+(?:and|&)\s+/gi);
      const and = items.slice(0, last).some((x) => cutAt(x, /\b(?:and|&)\b/gi).length > 1);
      if (!and && ends.length === 2 && ends.every((x) => x.trim()) && [...items.slice(0, last), ...ends].every((x) => wordsIn(apart(x).name) <= 3)) items.splice(last, 1, ...ends);
    } else {
      const two = cutAt(s, /\s+and\s+/gi);
      if (two.length === 2 && two.every((x) => x.trim() && wordsIn(apart(x).name) <= 4)) items = two;
    }
  }
  const last = items.length - 1;
  if (last > 0) items[last] = items[last].replace(/^\s*(?:and|&)\s+/i, "");
  return items.map(topicOf).filter((t) => t !== null).slice(0, 24);
}

// ---------- lines and sentences ----------
const BULLET = /^(?:[-–—•·▪●◦*]|o(?= )|\(?\d{1,2}[.)]|\(?[a-z][.)])\s+(?=\S)/;
const VERB = /\b(?:is|are|was|were|will|be|been|has|have|must|should|may|can|cannot|you|your|we|our|please|due|no|not)\b/i;
export type Line = { text: string; bullet: boolean; /** follows the line before with no empty line between */ next: boolean };

/** Does the next printed line go on with this one? (A PDF breaks its lines anywhere.) */
function goesOn(a: string, b: string, width: number): boolean {
  if (a.length > 1500 || BULLET.test(b) || /\|/.test(a + b) || /[.!?]["”')\]]*$/.test(a)) return false;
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
/** A text in lines as they are meant: broken lines joined, the rows of a Word table put together. (pure) */
export function linesOf(text: string): Line[] {
  const raw = String(text ?? "").slice(0, 300000).replace(/\r\n?/g, "\n").split("\n").map(squash);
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
    while (raw[i + 1] && goesOn(l, raw[i + 1], width)) l = `${l} ${raw[++i]}`;
    out.push({ text: l, bullet, next: !gap });
    gap = false;
  }
  return out;
}
const SHORT = /\b(?:chs?|dr|prof|mr|mrs|ms|vs|no|nos|secs?|pp?|st|fig|approx|e\.g|i\.e|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun|u\.s|a\.m|p\.m)\.$/i;
/** The sentences of a line ("Ch. 5" and "........" end none). (pure) */
export function sentencesOf(line: string): string[] {
  const out: string[] = [];
  let at = 0;
  for (const m of line.matchAll(/(?<!\.)[.!?]["”')\]]*\s+(?=["“'([]?[\p{Lu}\p{N}•])/gu)) {
    if (SHORT.test(line.slice(at, m.index + 1))) continue;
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
    if (/(?:make-?up|practice|review|mock|sample|pre-?|post-?|take-?home|\b(?:no|not have an?|without an?))[\s-]*$/i.test(before)) continue;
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
const MON = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DATE = new RegExp(String.raw`\b(?:(${MON})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d\d))?|(?<!\b(?:exam|test|midterm|practical|week|chapter|unit|module|quiz)\s*#?\s*)(\d{1,2})(?:st|nd|rd|th)?\s+(${MON})\b\.?(?!\s*\d{1,2}\b)(?:,?\s+(20\d\d))?|(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?|(20\d\d)-(\d\d)-(\d\d))(?![\d%])`, "gi");
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type Written = { start: number; end: number; /** "Mar 11" */ day: string; year: number | null; /** "Mar 22-26": no one day */ span: boolean };
/** The days written in a text. (pure) */
export function datesIn(s: string): Written[] {
  const out: Written[] = [];
  for (const m of s.matchAll(DATE)) {
    const word = (m[1] ?? m[5])?.slice(0, 3).toLowerCase();
    const mo = word ? SHORT_MONTHS.findIndex((x) => x.toLowerCase() === word) + 1 : Number(m[7] ?? m[11]);
    const d = Number(m[2] ?? m[4] ?? m[8] ?? m[12]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    const y = m[3] ?? m[6] ?? m[9] ?? m[10];
    const end = m.index + m[0].length;
    const span = new RegExp(String.raw`^\s*(?:-|–|—|to|through)\s*(?:(?:${MON})\.?\s*)?\d{1,2}(?!\d|\s*(?::|%|am|pm|a\.m|p\.m))`, "i").test(s.slice(end));
    out.push({ start: m.index, end, day: `${SHORT_MONTHS[mo - 1]} ${d}`, year: y ? Number(y.length === 2 ? `20${y}` : y) : null, span });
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
  String.raw`\b(?:is|are|will|be|held|given|scheduled|set|for|on|in|at|the|a|an|and|which|it|that|this|class|exam|test|tentative(?:ly)?|worth|of|your|our|course|total|final|grade|points?|pts|minutes|mins?|online|not|cumulative|comprehensive|week|date|day|weight|value|from|to|next|counts?|also|has|been|was|back|moved|rescheduled|changed|now|new|am|pm|noon|take|takes|place|we|have|\d+(?:st|nd|rd|th)?|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun|(?:mon|tues|wednes|thurs|fri|satur|sun)day|${MON})\b|[^\p{L}]`,
  "giu",
);
const filler = (s: string) => !s.replace(UNIT, " ").replace(FILL, "").trim();
/** A sentence that names an exam and a day, but not the exam's day. */
const NOT_ITS_DAY = /\b(?:make-?up|re-?grad\w*|returned|graded|posted|review|practice|prep\w*|sign[- ]?up|regist\w+|request\w*|conflicts?|accommodat\w+|deadline|submit\w*|turn(?:ed)? in|due|before|prior|after|missed)\b/i;
export type ExamDay = { name: string; key: string; own: boolean; at: number | null; past: boolean; quote: string };
/** The exams a text names, each with the day it gives it (null: none, or no single day). (pure) */
export function examDays(text: string, now: number): ExamDay[] {
  const out: ExamDay[] = [];
  for (const line of linesOf(text)) {
    for (const s of sentencesOf(line.text)) {
      const ms = mentions(s, true);
      if (!ms.length || s.length > 1500) continue;
      const days = datesIn(s).filter((d) => !NOT_ITS_DAY.test(s.slice(0, d.end) + (s.slice(d.end).match(/^[^,;.()|]{0,40}/)?.[0] ?? "")));
      const first = days[0] && days[0].start < ms[0].start;
      ms.forEach((m, i) => {
        const to = ms[i + 1]?.start ?? s.length;
        const from = i ? ms[i - 1].end : 0;
        // "moved from March 10 to March 12": the last one
        const after = days.filter((d) => d.start >= m.end && d.start < to);
        const next = after.find((d) => filler(s.slice(m.end, d.start)));
        const moved = next && after.length === 2 && /\bto\s+\D*$/i.test(s.slice(after[0].end, after[1].start)) && /\b(?:moved?|rescheduled|changed)\b/i.test(s) ? after[1] : next;
        const before = days.filter((d) => d.start >= from && d.end <= m.start).pop();
        // a row of a schedule starts with its day; else only filler stands between them
        const row = before && ms.length === 1 && days.length === 1 && filler(s.slice(0, before.start)) && s.length < 200;
        const mine = first ? (before && (row || filler(s.slice(before.end, m.start))) ? before : ms.length === 1 ? moved : undefined) : moved;
        const t = mine ? when(mine, now) : null;
        const lastDay = t !== null && mine!.span ? t + 6 * DAY : t;
        out.push({ name: m.name, key: m.key, own: m.own, at: mine?.span ? null : t, past: lastDay !== null && lastDay < now - DAY / 2, quote: s });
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
  const END = String.raw`\s*(?:%|percent\b)(?=\s*(?:$|[),;|.\]/–-]|each\b|of\s+(?:(?:the|your|total|final|overall|course|semester)\s+)*(?:grade|course|mark|total|class|points)\b|\d|\p{Lu}))`;
  for (const line of linesOf(syllabus)) {
    for (const part of line.text.split(/[,;\n]|\.\s/)) {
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

// ---------- units ----------
/** The units a text names, one entry for each kind of unit ("Week 9: Chapter 8" is two). (pure) */
export function unitsIn(text: string): Units[] {
  return merged([...String(text ?? "").matchAll(UNIT)].flatMap((m) => coverage(m[0]) ?? []));
}
/** One entry for each kind of unit. */
function merged(xs: Units[]): Units[] {
  const out = new Map<string, Set<number>>();
  for (const x of xs) x.units.forEach((u) => out.set(x.word, (out.get(x.word) ?? new Set()).add(u)));
  return [...out].map(([word, u]) => ({ word, units: [...u].sort((a, b) => a - b) }));
}
/** The kind of unit an exam goes by: chapters before weeks. */
export const best = (xs: Units[]) => xs.find((u) => u.word !== "week" && u.word !== "lecture") ?? xs[0] ?? null;
/** The units of an exam in its own words: "(Chapters 4 to 6)". One week alone is when it is, not what is on it. */
const examUnits = (text: string, covers: boolean) => best(unitsIn(text).filter((u) => covers || u.word !== "week" || u.units.length > 1));

// ---------- what an exam covers ----------
/** Words of the course, not of its subject: "all lecture material", "the first half of the class". */
const GENERIC = /^(?:(?:all|any|the|some|other|related|assigned|required|key|main|major|course|class|lectures?|readings?|textbook|text|book|in|on|from|of|and|&|to|or|plus|homeworks?|labs?|first|second|third|last|half|part|everything|anything|materials?|contents?|topics?|concepts?|information|items?|notes?|slides?|assignments?|problems?|problem sets?|discussions?|discussed|chapters?|units?|modules?|weeks?|sections?|activities|videos?|handouts?|quizzes|quiz|etc|more|so far|date|semester|term|since|through|up|exams?|tests?|midterms?|finals?|covered|work|previous|prior|earlier|new|old|spring|fall|break|learned|taught|studied|review|sheet|guide|following|cumulative|comprehensive|[\d\s.,:'’/()-]+)(?=\W|$)\W*)+$/i;
/** Words that show it is no topic but how the exam works. */
const JUNK = new RegExp(String.raw`\b(?:is|are|was|were|will|be|been|you|your|we|our|my|they|he|she|must|should|cannot|please|bring|due|email|calculators?|phones?|closed|open)\b(?!\s*(?:economy|economies|system|systems|market|markets|set|sets))|\b(?:multiple[- ]choice|short[- ]answers?|essay questions?|true.?false|scantron|minutes|points|percent|office hours?|tba|tbd|announced|posted|registrar|in[- ]class|in[- ]person|online|lock ?down|browser|instructor|email|syllabus|attendance|participation|homework|grading)\b|%|\d{1,2}[:/]\d|\b(?:${MON})\.?\s+\d`, "i");
const NOT_YET = /^(?:(?:no|to be|not|see|as|what(?:ever)?|when|where|who|how it|tba|tbd|announced|posted|given|provided|listed|determined|discussed|available|distributed)\b)/i;
const IT = /\b(?:it|may|can)\b/; // not "the business case for IT", "the May Fourth Movement"
/** The list ends where the sentence turns to something else: "... and agency, and is closed book". */
const TURNS = new RegExp(String.raw`\s*(?:,\s*)?(?:\b(?:and|but|which|so|because|although|while)\s+)?\b(?:(?:it|you|there|this|we|the (?:exam|test))\s+)?(?:is|are|will|has|have|takes?|counts?|must|should|can|were|was)\b.*$|\s*,?\s*\b(?:on|at|in)\s+(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|(?:${MON})\.?\s+\d|\d{1,2}[:/]\d|class\b|person\b|the testing center).*$|\s*\|.*$|[.!?]\s.*$`, "i");
export type Topic = { name: string; detail: string };
/** The topics of a list, and the units in it that have no name. A list that is mostly no topics gives none: then Milo
 *  asks. (pure) */
export function readList(list: string | string[]): { topics: (Topic & { units: number[] })[]; units: Units | null; /** units that stand there without a name */ bare: Units | null } {
  const named: Units[] = [];
  const alone: Units[] = [];
  /** "Chapter 6: Inventory" is Inventory; "chapters 5 to 7" alone are units; "Chapter 11 bankruptcy" is a topic. */
  const read = (s: string) =>
    s.replace(UNIT, (all, ...g) => {
      const rest = s.slice((g[4] as number) + all.length);
      if (!/^\s*(?:$|[:;,.)\]•–—-]|and\b|&|plus\b|as well\b)/i.test(rest)) return all;
      const u = unitsIn(all);
      const name = /^\s*[:–—-]\s*\p{L}/u.test(rest) && u.length === 1 && u[0].units.length === 1;
      (name ? named : alone).push(...u);
      return name ? `\u0002${u[0].units[0]}\u0002 ` : " ";
    });
  const items = Array.isArray(list) ? list.map((x) => topicOf(read(x))) : splitTopics(read(list.replace(/\s[•·▪●]\s?/g, " ; ")));
  const all = items
    .filter((t) => t !== null)
    .map((t) => {
      const unit = t.name.match(/^\u0002(\d+)\u0002/);
      const name = t.name.replace(/\u0002\d*\u0002?/g, "").replace(/^[\s:–—-]+(?:the\s+)?/i, "").replace(/(\p{L})-\s+(?!and\b|or\b|to\b)(?=\p{Ll})/gu, "$1-");
      return { name: up(name), detail: t.detail.replace(/\u0002/g, ""), units: unit ? [Number(unit[1])] : [] };
    });
  const real = all.filter((t) => /\p{L}/u.test(t.name) && !GENERIC.test(t.name));
  const good = real.filter((t) => !JUNK.test(t.name) && !IT.test(t.name) && !NOT_YET.test(t.name) && t.name.split(" ").length <= 12);
  const seen = new Set<string>();
  const topics = good.length * 3 < real.length * 2 ? [] : good.filter((t) => topicKey(t.name) && !seen.has(topicKey(t.name)) && seen.add(topicKey(t.name)));
  return { topics, units: best(merged([...alone, ...named])), bare: best(merged(alone)) };
}

const COVERS = /\b(?:covers?|covering|covered|focus(?:es|ed|ing)?\s+on)\b|\b(?:topics?|coverage|materials?|content|concepts)\b(?:\s+(?:covered|tested|on it|list))*(?:\s+(?:includes?|are|is|will be|will include|will cover)\b|\s*(?=[:–-]))|\btopics?\b/i;
const OVER = /\b(?:is|are|will be)?\s*(?:over|on|from)\s+(?=(?:the\s+)?(?:chapters?|chs?\.?|modules?|units?|weeks?|lectures?|sections?)\s*\d)/i;
const ALL = /\b(?:cumulative|comprehensive)\b|\b(?:everything|all (?:of )?the (?:topics|material|content))\s+(?:on|from|in|since|covered)\b/i;
const NOT_ALL = /\b(?:not|non|isn['’]t)[\s-]*(?:be\s+)?(?:cumulative|comprehensive)\b/i;
export type Says = { key: string; name: string; own: boolean; quote: string; list: string | string[]; units: Units | null; cumulative: boolean };

/** What stands after an exam's name: its units and the list of what it covers ("" when it gives none). */
function reads(tail: string): { list: string; units: Units | null; open: boolean } {
  let rest = tail;
  let own = "";
  for (let m = rest.match(/^[\s,]*\(([^()]*)\)/); m; m = rest.match(/^[\s,]*\(([^()]*)\)/)) (own += ` ${m[1]}`), (rest = rest.slice(m[0].length));
  let units = examUnits(own, false);
  const c = rest.match(COVERS);
  const between = c && rest.slice(0, c.index).replace(UNIT, " ");
  let body: string | null = null;
  if (c && filler(between!)) {
    units ??= examUnits(rest.slice(0, c.index), false);
    body = rest.slice(c.index! + c[0].length);
  } else if (units && /^\s*:/.test(rest)) body = rest.replace(/^\s*:/, ""); // "Exam 2 (Chapters 5-8): loops, arrays"
  if (body === null) {
    const at = rest.search(new RegExp(UNIT.source, "i"));
    const over = rest.match(OVER);
    const here = rest.slice(at).match(new RegExp(String.raw`^(?:${UNIT.source}[\s,&]*(?:and\s+)?)+`, "i"))?.[0] ?? "";
    if (at >= 0 && (filler(rest.slice(0, at)) || (over && filler(rest.slice(0, over.index))))) units ??= examUnits(here, !!over);
    return { list: "", units, open: false };
  }
  body = body.replace(/^[\s:–—,-]+/, "").replace(/^(?:(?:the\s+)?following(?:\s+(?:topics|chapters|material|areas))?|topics?\s+(?:such as|from|like))\s*[:,–-]?\s*/i, "");
  // "Chapters 1 to 4: the accounting equation, ..."
  const inside = inBrackets(body);
  const colon = [...body.matchAll(/:(?!\d)/g)].find((m) => !inside[m.index])?.index ?? -1;
  if (colon >= 0 && !/[,;]/.test([...body.slice(0, colon)].filter((_x, i) => !inside[i]).join("").replace(UNIT, ""))) {
    const head = body.slice(0, colon);
    const u = examUnits(head, true);
    // "Chapter 5: Merchandising, Chapter 6: Inventory" is a list of names already
    if (!u || (body.slice(colon).match(UNIT) ?? []).length === 0) {
      units ??= u;
      body = body.slice(colon + 1);
    }
  }
  return { list: body.replace(TURNS, "").trim(), units, open: !body.trim() };
}

/** Everything a text says about what its exams cover, sentence by sentence. `about`: the exam the whole text belongs to (a
 *  quiz's own description, an announcement with its name in the title). (pure) */
export function saysOf(text: string, about?: { name: string; key: string }): Says[] {
  const out: Says[] = [];
  const lines = linesOf(text);
  /** The column of a table that says what an exam covers ("Exam | Date | Topics"). */
  let column = -1;
  let last: { name: string; key: string; own: boolean } | null = null;
  lines.forEach((line, li) => {
    if (!line.next) last = null;
    const cells = line.text.split("|").map((c) => c.trim());
    if (cells.length > 2) {
      const head = cells.findIndex((c) => /^(?:topics?|covers|coverage|materials?|content|chapters?)(?:\s+(?:covered|tested))?$/i.test(c));
      if (head >= 0) column = head;
      const ms = head < 0 && column >= 0 && cells[column] ? mentions(line.text) : [];
      if (ms.length === 1 && !mentions(cells[column]).length) {
        const units = examUnits(cells[column], true);
        out.push({ key: ms[0].key, name: ms[0].name, own: ms[0].own, quote: line.text, list: cells[column], units, cumulative: ALL.test(cells[column]) && !NOT_ALL.test(cells[column]) });
        return;
      }
    }
    for (const s of sentencesOf(line.text)) {
      if (s.length > 2000) continue;
      const it = about ?? last;
      let ms = mentions(s, !it);
      // "It covers ...", "Covers Chapters 19 to 21.", "The exam will cover ...": the one just named
      const said = s.match(/^(?:(?:it|this|(?:the|this) (?:exam|test))\s+(?:will\s+(?:also\s+)?)?(?=cover|focus|is\s+(?:over|on|cumul|compre)|be\s+(?:cumul|compre))|(?=(?:covers?|covering|topics?)\b))/i);
      if (it && (said || (about && !ms.length))) ms = [{ name: it.name, key: it.key, own: "own" in it ? !!it.own : false, start: 0, end: said?.[0].length ?? 0 }, ...ms.filter((m) => m.start > (said?.[0].length ?? 0))];
      ms.forEach((m, i) => {
        // "a review before Exam 2, covering old problems": that is about the review
        if (/\b(?:before|after|until|since|prior to)\s+(?:the\s+)?$|\b(?:review|practice|prep\w*|session|help)\b[^.;]{0,24}$/i.test(s.slice(0, m.start))) return;
        // the next exam ends it only when something is said about that one ("everything on the midterm plus ..." goes on)
        const next = ms.slice(i + 1).find((x, j) => {
          const r = reads(s.slice(x.end, ms[i + 2 + j]?.start ?? s.length));
          return r.list || r.units || /^[\s:–|(-]*\d/.test(s.slice(x.end));
        });
        const tail = s.slice(m.end, next?.start ?? s.length);
        const r = reads(tail);
        // "Topics for Exam 2: a, b, c"
        if (!r.list && /\b(?:topics?|material|content|concepts|coverage)\s+(?:(?:covered|tested|included)\s+)?(?:for|on|in|of|by)\s+(?:the\s+)?$/i.test(s.slice(0, m.start))) {
          const t = tail.replace(/^[^:]{0,20}?\b(?:will\s+)?(?:include|are|is|be)\b\s*:?|^\s*[:–-]/i, "\u0001");
          if (t.startsWith("\u0001")) Object.assign(r, reads(` covers ${t.slice(1)}`));
        }
        let quote = s;
        let list: string | string[] = r.list.replace(/[\s,;]*\b(?:and|while|but)?\s*$/i, "");
        // "Exam 2 topics:" and the list below it
        if (r.open && s === sentencesOf(line.text).pop() && lines[li + 1]?.next) {
          const below: Line[] = [];
          for (let k = li + 1; lines[k]?.bullet && lines[k].next; k++) below.push(lines[k]);
          if (below.length > 1) (list = below.map((b) => b.text.replace(BULLET, ""))), (quote = [s, ...below.map((b) => b.text)].join(" "));
          else if (!below.length && /[,;]/.test(lines[li + 1].text) && !mentions(lines[li + 1].text).length) {
            const more = sentencesOf(lines[li + 1].text)[0];
            (list = more.replace(TURNS, "")), (quote = `${s} ${more}`);
          }
        }
        const cumulative = !NOT_ALL.test(s) && ALL.test(`${ms.length === 1 ? s.slice(0, m.start) : s.slice(Math.max(0, m.start - 14), m.start)} ${tail}`);
        if (typeof list === "string" && ALL.test(list)) {
          // "everything on the midterm plus systems development and the business case"
          const plus = list.match(/\b(?:plus|as well as|along with|in addition to)\s+(.+)$/i) ?? list.match(/^(?:everything|all)\b[^,;]*?,?\s+and\s+(.+)$/i);
          list = plus ? plus[1] : "";
        }
        if (list.length || r.units || cumulative) out.push({ key: m.key, name: m.name, own: m.own, quote, list, units: r.units, cumulative });
      });
      if (ms.length) last = ms.length === 1 || about ? { name: ms[0].name, key: ms[0].key, own: ms[0].own } : null;
    }
  });
  return out;
}

// ---------- the name of a unit ----------
/** "Chapter 6: Inventory" says that chapter 6 is Inventory. Null: it gives that unit no name of its own. (pure) */
export function unitName(text: string, unit: number, word: string, whole = false): Topic | null {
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
    const t = apart(rest);
    const name = up(t.name.replace(/[\s,;:–(-]+$/, ""));
    if (name && name.length <= 80 && /\p{L}{2}/u.test(name) && !GENERIC.test(name) && !JUNK.test(name) && !NOT_YET.test(name)) return { name, detail: t.detail };
  }
  return null;
}
