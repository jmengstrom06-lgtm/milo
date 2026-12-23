// Is this line an answer to "which class?", and which class is it? Only for the line right after Milo asked, and the WHOLE
// line must be the class: "calc 1", "comp two", "gen chem", "MARK 30153", "geology, no wait, stats". Levels, short
// forms, word order and corrections are read here and nowhere else: a class named inside a request ("open my calc 7.3
// homework") is classResolve.ts, which every other feature uses. Pure, deterministic, no AI call.

import { ABBREV, GENERIC_NAME, MAX_CHARS, meansDept, near, NICK, NOT_INITIALS, NUM_WORD, prepare, words, type ClassLike, type Prepared } from "./classResolve";

/** Words that may sit beside a class name in an answer to "which class?". */
export const FILLER = new Set(["its", "it's", "it", "is", "for", "the", "my", "in", "on", "of", "and", "a", "class", "course", "content", "syllabus", "lab", "lecture", "one", "that", "i", "mean", "meant", "ok", "okay", "yeah", "yes", "um", "uh", "please", "thanks"]);
/** Request words: alone (no other word of the class beside them) they ask for something, they don't name a class. */
export const REQUEST = new Set(["quiz", "review", "study", "test", "exam", "homework", "grades", "notes", "lab"]);
/** More words that change nothing about which class is meant. */
const SMALL_TALK = new Set("milo so well like just think guess probably yep yup sure umm uhh hmm to or but this thats was with im talking about too would be duh lol professor prof".split(" "));
const isFiller = (t: string) => FILLER.has(t) || SMALL_TALK.has(t);
/** Words that ask for something, or start one: never (the start of) a class's name on their own. */
const ASKING = new Set([...REQUEST, ..."quizzes tests exams grade hw midterm final finals assignment assignments essay paper project discussion post professor teacher due today tomorrow now next last first practice problems open play read write show stop drop call check what when where who how why any all new his her him has had can see me real free state states".split(" ")]);
/** Short forms, and the words (or starts of words) of a class name they stand for. */
const SHORT_FOR: Record<string, string[]> = { orgo: ["organic"], mgmt: ["management"], mktg: ["marketing"], acct: ["accounting"], stat: ["statist"], stats: ["statist"], behaviour: ["behavior"], beginner: ["beginning"], us: ["american", "united"], govt: ["government"], biz: ["business"] };
/** Two words for a department. */
const TWO_WORDS: Record<string, string[]> = { polisci: ["posc", "pols"], politicalscience: ["posc", "pols"], compsci: ["cosc", "cs", "csc"], computerscience: ["cosc", "cs", "csc"] };
/** Words for a subject, his or not: with nothing else but these, a line that fits no class was meant as an answer. */
const SUBJECTS = new Set([...Object.keys(NICK), ...ABBREV, ..."french german italian latin greek chinese japanese arabic portuguese russian korean asl literature algebra geometry precalculus arithmetic art music dance theater theatre film drama design architecture nursing nutrition kinesiology engineering robotics programming coding business law government politics political science journalism advertising education humanities ethics logic culture genetics ecology environmental criminal justice health writing composition speech rhetoric ballet painting drawing ceramics pottery photography graphics ranching fashion".split(" ")]);
const SUBJECT_END = /^\w{2,}(ology|onomy|istry|graphy|sophy|nomics|matics|metry)$/;
/** Words that go with a subject: "world history", "gen chem", "intro to french". */
const WITH_SUBJECT = /^(gen|beg|beginning|beginner|inter|intermediate|elementary|elem|introductory|organic|inorganic|linear|discrete|international|sci|european|asian|us|financial|managerial|business)$/;
const NUMERAL: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", won: "1", to: "2", too: "2" };
/** A number, said as a digit, a word or a roman numeral ("2", "two", "ii"); "" when it is not one for sure. */
const numberOf = (t: string) => (/^\d+$/.test(t) ? t : /^i{2,3}$|^iv$/.test(t) ? NUMERAL[t] : NUM_WORD[t] ? String(NUM_WORD[t]) : "");
/** The words of a class's whole name, in order, its numerals as digits; and its own small number (Calculus II: 2). */
function nameWords(c: ClassLike): { words: string[]; level: string } {
  const digits = (n: string) => words(n).map((t) => (t === "one" ? t : numberOf(t) || (t === "i" ? "1" : t)));
  return { words: digits(c.name), level: digits(c.short || c.name).find((t, i) => i > 0 && /^\d$/.test(t)) ?? "" };
}
/** Is the said word this word of a class's name: the word, a plain typo of it, or the start of it (3 letters or more)? */
function partOf(t: string, x: string): boolean {
  if (/^\d/.test(t) || /^\d/.test(x)) return t === x;
  const starts = SHORT_FOR[t] ?? [t.length > 3 ? t.replace(/s$/, "") : t];
  return t === x || starts.some((s) => s.length >= 3 && x.startsWith(s)) || (!SHORT_FOR[t] && near(t, x, GENERIC_NAME.has(x))); // ("stats" is no slip of "states")
}

/** A class with its name read once, its section numbers ("the 055 one"), and what each said word is to it: which
 *  words of the name, and whether it means the department (looked up once per word, however often a line is tried). */
type Named<C> = Prepared<C> & ReturnType<typeof nameWords> & { sections: Set<string>; look: (t: string) => { name: boolean[]; dept: boolean } };
function readName<C extends ClassLike>(c: C): Named<C> {
  const p = { ...prepare(c), ...nameWords(c), sections: new Set(`${c.name} ${c.code ?? ""}`.match(/(?<!\d)\d{3}(?!\d)/g)) };
  const seen = new Map<string, { name: boolean[]; dept: boolean }>();
  const look = (t: string) => {
    const was = seen.get(t) ?? { name: p.words.map((x) => partOf(t, x)), dept: t === p.subject || meansDept(t, p.subject) };
    seen.set(t, was);
    return was;
  };
  return { ...p, look };
}

/** Do all these words name this class, and nothing else? A cut-off word only in the name's own order ("gen chem",
 *  never "chem gen"), with filler between; a word for its department, its initials or its course number may
 *  stand anywhere. "whole": every word of its name was said. `dept` false: a lab that has its lecture beside it, where a word for the
 *  department ("geology") means the lecture. */
function namesOnly<C extends ClassLike>(p: Named<C>, w: string[], dept = true): "no" | "yes" | "whole" {
  const { words: own, level, sections, look } = p;
  const said = new Set<number>();
  let at = 0; // the place in the name reached so far
  let named = false;
  let after = false; // the word before this one was part of the name
  const take = (t: string, k: number) => {
    said.add(k);
    at = k;
    after = true;
    if (!ASKING.has(t) && !isFiller(t) && !/^\d{1,2}$/.test(t)) named = true;
  };
  // (whole words and known short forms may also come out of order: "business calc", never "chem gen")
  const known = (t: string) => !ASKING.has(t) && (ABBREV.has(t) || own.includes(t));
  let turned = false; // the words are out of the name's order
  const find = (t: string) => {
    const k = look(t).name.findIndex((hit, j) => hit && j >= at);
    if (k >= 0 || !at || !known(t)) return k;
    const back = look(t).name.indexOf(true);
    if (back >= 0) turned = true;
    return back;
  };
  for (let i = 0; i < w.length; i++) {
    const t = w[i];
    // "calc one", "calculus I", "comp to": a number only as the last thing said, right after the name
    const last = w.slice(i + 1).every((x) => isFiller(x) && !/^(mean|meant|think|guess|the|its)$/.test(x));
    const soft = after && last && (t === "one" || t === "i" || t === "to" || t === "too" || t === "won") ? NUMERAL[t] ?? "1" : "";
    const n = soft || (t === "one" ? "" : numberOf(t));
    if (n) {
      if (!said.size && /^[a-z]/.test(t) && w[i - 1] === "the") continue; // "the two geology ones"
      if (sections.has(n)) {
        named = after = true;
        continue;
      }
      const k = n === p.num ? -1 : own.indexOf(n, at);
      if (n === p.num) named = after = true;
      else if (k >= 0) take(n, k);
      else if (!soft || !isFiller(t) || (level && !(t === "one" && i === w.length - 1 && w.includes("the")))) return "no"; // ("the calc one" is no number)
      continue;
    }
    // one word heard as two: "pre calc", "in query", "comp sci" for his COSC class
    const pair = t.length > 1 && w[i + 1] && !numberOf(w[i + 1]) ? t + w[i + 1] : "";
    const start = pair.length >= 6 ? own.findIndex((x, j) => j >= at && x.startsWith(pair)) : -1;
    const k = isFiller(t) || start >= 0 ? -1 : find(t);
    if (k >= 0) {
      take(t, k);
      continue;
    }
    const two = start >= 0 || pair.length < 6 ? start : find(pair);
    if (two >= 0 || (dept && TWO_WORDS[pair]?.includes(p.subject))) {
      if (two >= 0) take(pair, two);
      named = after = true;
      i++;
      continue;
    }
    const elsewhere = look(t).name.includes(true);
    const initials = t.length >= 2 && t.length <= 4 && !NOT_INITIALS.has(t) && p.initials.includes(t);
    if (dept && !elsewhere && (look(t).dept || initials)) named = after = true;
    else if (isFiller(t)) after = false;
    else return "no";
  }
  if (turned && !w.every((t) => isFiller(t) || known(t))) return "no";
  return !named ? "no" : p.sig.every((x) => [...said].some((k) => own[k] === x)) ? "whole" : "yes";
}

/** What a line said right after "which class?" is: one of his classes; a miss (an answer, but it fits none of them,
 *  or two: `options`); open (nothing said yet, or taken back); or something else altogether. */
export type ClassAnswer<C> = { kind: "class"; course: C } | { kind: "miss"; options: C[] } | { kind: "open" } | { kind: "other" };
export function classAnswer<C extends ClassLike>(said: string, courses: C[]): ClassAnswer<C> {
  if (/\b\d{1,2}[.:/]\d/.test(said)) return { kind: "other" }; // "calc 7.3", "calc 5/12": a section, a time or a date
  const w = words(said.slice(0, MAX_CHARS).replace(/thank you/gi, "thanks").replace(/\bone oh? one\b(?! (oh?|zero|one|two|three|four|five|six|seven|eight|nine)\b)/gi, "101").replace(/^\W*oh\b(?!\W*(yeah|bee?)\b)/i, " "));
  if (/^(um |uh |well |honestly )*(idk|dunno|no idea|(i |im )?(dont know|do not know|not sure|have no idea))( yet| which one)?$/.test(w.join(" "))) return { kind: "open" };
  const prepared = courses.map(readName);
  const read = (w: string[]): ClassAnswer<C> => {
    if (w.every(isFiller)) return w.length ? { kind: "open" } : { kind: "other" };
    // a class and its lab: the lab only when he says so
    const lab = w.includes("lab");
    const lecture = (p: Named<C>) => prepared.some((q) => !q.isLab && !!q.num && q.num === p.num && q.subject === p.subject);
    let fits = prepared.map((p) => ({ p, how: namesOnly(p, w, lab || !p.isLab || !lecture(p)) })).filter((x) => x.how !== "no");
    if (fits.some((x) => x.p.isLab === lab)) fits = fits.filter((x) => x.p.isLab === lab);
    const whole = fits.filter((x) => x.how === "whole");
    if (whole.length === 1) fits = whole;
    const one = fits[0]?.p;
    // (two sections of one course are one choice)
    if (one && fits.every(({ p }) => p === one || (p.base === one.base && p.subject === one.subject && p.num === one.num))) return { kind: "class", course: one.c };
    if (fits.length) return { kind: "miss", options: fits.map((x) => x.p.c) };
    const two = split(w);
    if (two) return { kind: "miss", options: two };
    // an answer all the same? "french", "calc 3", "MATH 10534", "for robotics", "the pottery class"
    const rest = w.filter((t) => !isFiller(t));
    const subject = (t: string) => SUBJECTS.has(t) || SUBJECT_END.test(t) || /^\d{4,5}$/.test(t) || prepared.some((p) => t === p.subject || p.sig.some((x) => partOf(t, x)));
    if (rest.some((t) => ASKING.has(t))) return { kind: "other" };
    const framed = rest.length <= 2 && (/\bfor( the| my)? \w+( \w+)?$/.test(w.join(" ")) || (/^(the|my)$/.test(w.find((t) => !isFiller(t) || t === "the" || t === "my")!) && /^(class|course)$/.test(w[w.length - 1])));
    return framed || (rest.some(subject) && rest.every((t) => subject(t) || numberOf(t) || GENERIC_NAME.has(t) || WITH_SUBJECT.test(t))) ? { kind: "miss", options: [] } : { kind: "other" };
  };
  /** Two different classes, one after the other ("stats and geology"). */
  const split = (w: string[]): [C, C] | null => {
    for (let k = 1; k < w.length; k++) {
      if (numberOf(w[k])) continue; // a number belongs to the word before it
      const a = prepared.filter((p) => namesOnly(p, w.slice(0, k)) !== "no");
      const b = a.length === 1 ? prepared.filter((p) => namesOnly(p, w.slice(k)) !== "no") : [];
      if (b.length === 1 && a[0] !== b[0]) return [a[0].c, b[0].c];
    }
    return null;
  };
  // the class he ends on: "geology, no wait, stats", "i meant stats", "stats, not geology", "not geology, stats"
  const parts: { w: string[]; not: boolean }[] = [{ w: [], not: false }];
  let back = false; // the last thing said takes it back
  for (let i = 0; i < w.length; i++) {
    const meant = w[i] === "i" && /^(meant|mean)$/.test(w[i + 1] ?? "");
    if (meant || /^(no|nope|nah|wait|actually|sorry|oops|rather)$/.test(w[i])) {
      back = /^(no|nope|nah|wait)$/.test(w[i]) || (back && !parts[parts.length - 1].w.length);
      if (parts[parts.length - 1].w.length) parts.push({ w: [], not: false });
      if (meant) i++;
    } else if (/^(not|isnt)$/.test(w[i])) parts.push({ w: [], not: true });
    else parts[parts.length - 1].w.push(w[i]);
  }
  // "american lit 1, no, 2": the number he ends on, in the class he said before it
  const isNumber = (t: string) => t === "one" || t === "i" || !!numberOf(t);
  parts.forEach(({ w: x, not }, i) => {
    if (i && !not && x.length === 1 && isNumber(x[0]) && !parts[i - 1].not) parts[i].w = [...(isNumber(parts[i - 1].w.at(-1) ?? "") ? parts[i - 1].w.slice(0, -1) : parts[i - 1].w), x[0]];
  });
  const said2 = parts.filter((p) => p.w.length);
  const reads = said2.map((p) => read(p.w));
  if (reads.some((r) => r.kind === "other")) return { kind: "other" };
  if (!parts[parts.length - 1].w.length && back) return { kind: "open" };
  if (parts.some((p) => p.not && p.w.join(" ") === "it")) return { kind: "miss", options: [] }; // "psych isn't it"
  for (let i = said2.length - 1; i >= 0; i--) {
    if (!said2[i].not) {
      if (reads[i].kind !== "open") return reads[i];
    } else if (reads[i].kind === "miss" && i === said2.length - 1) {
      // "not calc 1, comp 2" ends on comp 2; "not psych or chem" turns both down
      const two = said2[i].w.some((t) => /^(or|nor|and)$/.test(t)) ? null : split(said2[i].w);
      if (two) return { kind: "class", course: two[1] };
    }
  }
  return said2.some((p) => p.not) ? { kind: "miss", options: [] } : said2.length || back ? { kind: "open" } : { kind: "other" };
}

/** A reply to Milo's own line. To "Is it A?": a yes, or a no (the question is over). To "Which one: A or B?": the
 *  number alone ("2", "two") or the place ("the second one"). Null: read it as any other answer. */
export function replyTo<C extends ClassLike>(said: string, shown: C[]): ClassAnswer<C> | null {
  const w = words(said.slice(0, MAX_CHARS)).filter((t) => !/^(the|its|it|is|thats|um|uh|ok|okay|please|number)$/.test(t));
  if (shown.length === 1) return w.length !== 1 ? null : /^(yes|yeah|yep|yup|sure|correct|right)$/.test(w[0]) ? { kind: "class", course: shown[0] } : /^(no|nope|nah)$/.test(w[0]) ? { kind: "other" } : null;
  if (w.length === 2 && w[1] === "one") w.pop();
  if (w.length !== 1) return null;
  const n = w[0] === "one" ? "1" : numberOf(w[0]) || (NUMERAL[w[0]] ?? "");
  const place = { first: 0, second: 1, third: 2, fourth: 3, last: shown.length - 1 }[w[0]];
  const hits = place !== undefined ? shown.slice(place, place + 1) : n ? shown.filter((c) => nameWords(c).level === n) : [];
  return hits.length === 1 ? { kind: "class", course: hits[0] } : null;
}
