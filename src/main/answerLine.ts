// L3 (Dec 12, 2:41 pm, Jake's decision, option B): right after Milo asks "Your turn. What do you get?", a SHORT
// answer said within 5 seconds counts with no "Milo". Short answers only, only right after he asks.
//
// The mic (src/renderer/ears.ts) decides WHEN: only a line that began inside those 5 s, not said over him, with none
// of his voice in it, is read with the check question and the lesson's answer. This file decides WHAT: is the line,
// already read on this Mac, answer-shaped? Only then do its words go on (into the lesson, like any lesson line).
// Anything else (room talk, a name, a question to anyone, more than 5 words, his own words) is dropped here, on the
// Mac, exactly as it is today. A false pass sends room talk off the Mac, so every rule here is narrow on purpose.
// (Round 2, Dec 12: tightened to the lesson's ANSWER. A number counts only near a number in the answer, a word only
// from the answer or a choice his question offers, a letter only when lettered options are printed, a capitals term
// from the problem only when heard in capitals.)
// Pure.

export type AnswerAsk = { question: string; answer: string };

/** Fillers before the answer ("um, 0.69"). */
const FILLER = /^(?:um+|uh+|uhm+|erm?)$/;
/** The leads Jake's rule allows before the answer: "it's", "I got", "I think (it's)". Longest first. */
const LEADS: string[][] = [["i", "think", "its"], ["i", "think", "it", "is"], ["i", "think"], ["i", "got"], ["its"], ["it", "is"]];
/** A line that starts like a question (to anyone) or talks to someone is never an answer. */
const ASKING = new Set("what whats who whos whose where wheres when whens why how hows which is isnt are arent was wasnt were werent do does doesnt did didnt dont can cant could couldnt would wouldnt will wont should shouldnt shall have havent has hasnt had am want wanna you your youre ready hey".split(" "));
/** People: an answer never has them in it ("it's me", "I got you", "my bad"). */
const PEOPLE = new Set("i im ive id me my mine myself you youre youve your yours u we were weve us our ours he hes him his she shes her hers they theyre them their theirs".split(" "));
/** Words that are never an answer on their own, and can't start or end a phrase that is one: the small words of any
 *  sentence, and the everyday words of a room ("fine", "later", "home", "open", "cold"). */
const STOP = new Set(
  (
    "a an the and or but nor so if then than as at by for from in into of off on onto out over to up down with without about after before again also just only even still very too really " +
    "this that these those there here it its itself thing things stuff something nothing anything everything one ones " +
    "be been being get gets got getting go goes going gone went make makes made say says said take took come comes came see saw know knew think thought want need like have has had do does did done " +
    "not no yes yeah yep yup nope nah ok okay sure fine cool nice good great bad awesome alright right wrong maybe " +
    "hi hey hello bye thanks thank sorry please lol omg wow oh ah huh hmm mhm um uh " +
    "later today tonight tomorrow yesterday morning night now soon sec second minute time " +
    "open closed dark cold hot warm free full done ready mine home same other more less most least much many some any all each every few lot lots " +
    "give gave either neither through above below last first next care " +
    "answer answers part parts step steps problem problems question questions number numbers formula"
  ).split(" "),
);
/** Everyday words of a room that a long question or answer can happen to print ("late" in "late-night", "keys" in
 *  "foreign keys", "car" in "car trips"): never an answer ON THEIR OWN (in a phrase as printed they still count:
 *  "the foreign key"). From the L3 probe, Dec 12. */
const EVERYDAY = new Set(
  (
    "late early old new big small little long short gross weird funny cute busy tired sick hungry sleepy fast slow easy hard high low " +
    "work job car cars bus keys key phone money cash bank book books food home house room door class school game games show movie music party " +
    "kids parents friends family people person guy man woman water coffee pizza dinner lunch breakfast week weekend month year day days " +
    "turn" // (his own "Your turn" coming back, round 2)
  ).split(" "),
);
const ONE_LIST = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TEN_LIST = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const ONES = new Set(ONE_LIST);
const DIGIT_WORDS = new Set("zero oh one two three four five six seven eight nine".split(" "));
const TENS = new Set(TEN_LIST);
const BIG = new Set("hundred thousand million billion".split(" "));
const BIG_VAL: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
/** A number word's value: "seven" 7, "seventy" 70, "oh" 0 (only after "point"). */
const wordVal = (x: string) => (x === "oh" ? 0 : ONES.has(x) ? ONE_LIST.indexOf(x) : TENS.has(x) ? 20 + 10 * TEN_LIST.indexOf(x) : -1);
const MONEY = new Set("dollar dollars cent cents percent".split(" "));
const isDigits = (w: string) => /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(w);

/** Lower case words: apostrophes dropped ("it's" -> its), "4,500" kept whole, "$" dropped, "%" -> percent, a minus
 *  sign before a number -> minus, hyphens and any other mark split words ("peer-reviewed" -> peer reviewed). */
export function answerWords(x: string): string[] {
  return String(x ?? "")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/'/g, "")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    .replace(/%/g, " percent ")
    .replace(/(?<![a-z0-9.])-(?=\.?\d)/g, " minus ")
    .replace(/[^a-z0-9.]+/g, " ")
    .split(" ")
    .map((w) => w.replace(/\.+$/, "").replace(/^\.+(?!\d)/, ""))
    .filter(Boolean);
}

/** A word of its own: not a small word, not a person, not a word of asking, not a number word. */
const content = (w: string) => /[a-z]/.test(w) && w.length >= 3 && !STOP.has(w) && !PEOPLE.has(w) && !ASKING.has(w) && !ONES.has(w) && !TENS.has(w) && !BIG.has(w) && !/^(?:point|minus|negative)$/.test(w);
const forms = (w: string) => [w, w.replace(/(?:es|s)$/, ""), `${w}s`, `${w}es`];

/** The number that starts at w[i], read the way a student means it: its possible values and where it ends. Digits
 *  ("4500", ".69", "130.2 million"), or number words: "twenty four hundred" 2,400, "point six nine" 0.69,
 *  "sixteen point six seven" 16.67, and two groups said like a price or a count, which can be either: "one seventy
 *  one" 1.71 or 171, "twenty eight fifty" 28.50 or 2,850. A sign is read and dropped (sizes are compared). (pure) */
function readNumber(w: string[], i0: number): { end: number; values: number[] } | null {
  let i = i0;
  if (w[i] === "negative" || w[i] === "minus") i++;
  if (i < w.length && isDigits(w[i])) {
    let v = parseFloat(w[i++]);
    while (i < w.length && BIG.has(w[i])) v *= BIG_VAL[w[i++]]; // "130.2 million"
    return { end: i, values: [v] };
  }
  // number words: groups under 100 ("twenty eight"), "hundred" / "thousand" / ..., "and" only between number words
  // ("one hundred and five"), then "point" and digits said one by one
  const parts: (number | string)[] = [];
  for (; i < w.length; i++) {
    const x = w[i];
    const v = x === "oh" ? -1 : wordVal(x);
    const last = parts[parts.length - 1];
    if (v >= 0) {
      if (typeof last === "number" && last % 10 === 0 && last >= 20 && last < 100 && v > 0 && v < 10 && w[i - 1] !== "and") parts[parts.length - 1] = last + v; // "twenty" "eight"
      else parts.push(v);
    } else if (BIG.has(x) && typeof last === "number") parts.push(x);
    else if (x === "and" && parts.length && (ONES.has(w[i + 1] ?? "") || TENS.has(w[i + 1] ?? ""))) continue;
    else break;
  }
  let decimals = "";
  if (w[i] === "point") {
    let k = i + 1;
    while (k < w.length && DIGIT_WORDS.has(w[k])) decimals += String(Math.max(0, wordVal(w[k++])));
    if (!decimals) return null;
    i = k;
  }
  if (!parts.length && !decimals) return null;
  const smalls = parts.filter((x): x is number => typeof x === "number");
  // two groups side by side, the second two digits: said like a price or a count (either)
  if (!decimals && parts.length === 2 && smalls.length === 2 && smalls[1] >= 10) return { end: i, values: [smalls[0] * 100 + smalls[1], smalls[0] + smalls[1] / 100] };
  // otherwise as written out: "two thousand eight hundred fifty", "forty five hundred"
  let total = 0;
  let cur = 0;
  let prevSmall = false;
  for (const x of parts) {
    if (typeof x === "number") {
      if (prevSmall) return null; // "one two three": not a number anyone says
      cur += x;
      prevSmall = true;
    } else {
      if (x === "hundred") cur *= 100;
      else (total += cur * BIG_VAL[x]), (cur = 0);
      prevSmall = false;
    }
  }
  return { end: i, values: [total + cur + (decimals ? parseFloat(`0.${decimals}`) : 0)] };
}

/** With a unit after it: "percent" also reads as a decimal (35 percent = 0.35), "cents" as dollars (56 cents = 0.56). */
const withUnit = (values: number[], unit: string | undefined) => (unit === "cents" || unit === "cent" ? values.map((v) => v / 100) : unit === "percent" ? [...values, ...values.map((v) => v / 100)] : values);

/** Every number in the lesson's answer, as sizes: digits and number words ("$2,850", "0.08", "nineteen years"),
 *  a percent also as a decimal ("35%" = 0.35). A lone "one" is a word there ("the one that"), not a number. (pure) */
function answerNumbers(a: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; ) {
    const r = readNumber(a, i);
    if (!r || r.end === i) {
      i++;
      continue;
    }
    if (!(r.end === i + 1 && a[i] === "one")) out.push(...withUnit(r.values, a[r.end]).map(Math.abs));
    i = r.end;
  }
  return out;
}
/** The words right after a number in the answer ("16.67 months", "nineteen years"): its units, never an answer on
 *  their own ("Months." is not 16.67). (pure) */
function answerUnits(a: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < a.length; i++) {
    const r = readNumber(a, i);
    if (r && r.end > i && !(r.end === i + 1 && a[i] === "one") && r.end < a.length) out.add(a[r.end]); // (a lone "one" is a word)
  }
  return out;
}
/** Within 10x of each other (both sizes). */
const near = (h: number, a: number) => (h === 0 || a === 0 ? h === a : Math.max(h, a) / Math.min(h, a) <= 10);

/** The whole line is a number ("point six nine", "twenty eight fifty", "negative 6,550", "$2,850"), then at most two
 *  unit words: dollars / cents / percent, or a word the problem uses ("16.67 months", "1,165 cups"); and it is
 *  within 10x of a number in the lesson's answer (a wrong answer of the right size counts; "it's 5" for $2,850, or
 *  any number when the answer has none, does not). (pure) */
function numberAnswer(w: string[], words: Set<string>, answer: number[]): boolean {
  const r = readNumber(w, 0);
  if (!r) return false;
  const units = w.slice(r.end);
  if (units.length > 2 || !units.every((u) => MONEY.has(u) || (content(u) && forms(u).some((f) => words.has(f))))) return false;
  return withUnit(r.values, units[0]).some((h) => answer.some((x) => near(Math.abs(h), x)));
}

/** His check question asks for a yes or a no ("So is this argument a false dilemma?", "Is that a good idea?"), not
 *  for one of two things ("is basalt mafic or felsic?") and not true or false. (pure) */
export function yesNoQuestion(q: string): boolean {
  const s = String(q ?? "");
  if (/\btrue\s*(?:or|\/)\s*false\b/i.test(s)) return false;
  return s.split(/(?<=[.?!:;])\s+/).some((x) => {
    const t = x.trim();
    return /\?$/.test(t) && !/\bor\b/i.test(t) && /^(?:(?:so|and|then|now|ok|okay|well)[,]? )*(?:is|isn't|are|aren't|was|were|do|does|did|can|could|should|would|will|has|have)\b/i.test(t);
  });
}
const trueFalseQuestion = (q: string, about: string) => /\btrue\s*(?:or|\/)\s*false\b/i.test(`${q} ${about}`);

/** `words` appears, word for word, in `src` (the last word may differ by a plural "s"). (pure) */
function runIn(words: string[], src: string[]): boolean {
  const n = words.length;
  for (let i = 0; i + n <= src.length; i++) {
    let ok = true;
    for (let k = 0; k < n && ok; k++) ok = src[i + k] === words[k] || (k === n - 1 && forms(words[k]).includes(src[i + k]));
    if (ok) return true;
  }
  return false;
}

/** Terms printed in capitals: "NSF", "SUMIFS", "CustomerID" (two capitals at least). Also used on the heard line:
 *  whisper writes "SAM" for S-A-M and "Sam" for the name. (pure) */
function capsTerms(about: string): Set<string> {
  const out = new Set<string>();
  for (const t of String(about ?? "").split(/[^A-Za-z0-9]+/)) if ((t.match(/[A-Z]/g) ?? []).length >= 2 && /[A-Z]/.test(t[0] ?? "")) out.add(t.toLowerCase());
  return out;
}

/** Lettered options printed in the problem or his question: "A. granite B. basalt", "A) Cash B) Unearned Revenue".
 *  Empty unless A and B are both there (a column letter in a sentence, "Column A is Date", is not an option). (pure) */
function printedOptions(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of String(text ?? "").matchAll(/(?:^|[\s(])([A-H])[.)](?=\s+["'$A-Za-z0-9])/g)) out.add(m[1].toLowerCase());
  return out.has("a") && out.has("b") ? out : new Set();
}

/** The two things his question offers to pick from: "mafic or felsic?", "a debit or a credit?". (pure) */
function choices(q: string[]): Set<string> {
  const out = new Set<string>();
  q.forEach((x, i) => {
    if (x !== "or") return;
    const left = q[i - 1] ?? "";
    let k = i + 1;
    while (k < q.length && (["a", "an", "the"].includes(q[k]) || /^[a-h]$/.test(q[k]))) k++; // ("or C. intermediate")
    for (const c of [left, q[k] ?? ""]) if (content(c)) out.add(c);
  });
  return out;
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];

/** Is this line (already read on this Mac) a short answer to his check question? `ask` = his check question and the
 *  lesson's answer; `about` = the problem's printed text. Only asked for a line that began inside the 5 s after he
 *  asked. (pure) */
export function answerLine(text: string, ask: AnswerAsk, about: string): boolean {
  const raw = String(text ?? "").trim();
  // a letter outside plain text (a name in another script, an emoji): never (as in lessonLine.ts)
  if (/[^\x00-\x7f]/.test(raw.replace(/[‘’“”–—… ]/g, " "))) return false;
  if (/[:;@#&*=<>/\\|]/.test(raw)) return false; // a time ("7:30"), an address, a handle: not an answer said aloud
  let w = answerWords(raw);
  while (w.length && FILLER.test(w[0])) w = w.slice(1);
  if (!w.length || ASKING.has(w[0])) return false;
  const lead = LEADS.find((l) => l.length < w.length && l.every((x, k) => w[k] === x));
  const got = lead?.[0] === "i" && lead[1] === "got"; // ("I got" leads only a number or a letter: "I got the keys" is the room's)
  if (lead) w = w.slice(lead.length);
  if (w.length < 1 || w.length > 5) return false;
  if (w.some((x) => PEOPLE.has(x))) return false;
  const q = answerWords(ask?.question ?? "");
  const a = answerWords(ask?.answer ?? "");
  const p = answerWords(about);
  const line = w.join(" ");
  // a number, near a number in the answer (its unit may be any word of the lesson: "1,165 cups")
  if (numberAnswer(w, new Set([...q, ...a, ...p]), answerNumbers(a))) return true;
  // a letter or an option: "B", "option B", "the second one", only when lettered options are printed, and only one of
  // them (a bare letter as whisper writes one: a capital, so "it's a" cut short is not "A")
  const options = printedOptions(`${about}\n${ask?.question ?? ""}`);
  const letter = /^(?:option|letter|choice) ([a-h])$/.exec(line)?.[1] ?? (/^[a-h]$/.test(line) && /(?:^|[^A-Za-z'])[A-H][^A-Za-z']*$/.test(raw) ? line : "");
  if (letter) return options.has(letter);
  const nth = /^the (\w+) one$/.exec(line)?.[1] ?? "";
  if (nth === "last" || ORDINALS.includes(nth)) return options.size > 0 && (nth === "last" || ORDINALS.indexOf(nth) < options.size);
  if (got) return false;
  // yes / no only when he asked a yes/no question; true / false only for a true-or-false question
  if (line === "yes" || line === "no") return yesNoQuestion(ask?.question ?? "");
  if (line === "true" || line === "false") return trueFalseQuestion(ask?.question ?? "", about);
  // a word or a short phrase, as written in the ANSWER ("suburban parents", "the NSF check", "CustomerID"), or one of
  // the two things his question offers ("felsic"), or a term printed in capitals in the problem or his question when
  // it is heard in capitals too ("SAM", not "Sam"). Two may be joined by "and" / "or" ("demographic and geographic").
  // (Round 2: a word only in his question, or a phrase only in the problem, no longer counts: "December", "Price".)
  const chunks: string[][] = [[]];
  for (const x of w) if (x === "and" || x === "or") chunks.push([]);
  else chunks[chunks.length - 1].push(x);
  if (chunks.length > 3) return false;
  const caps = capsTerms(`${about}\n${ask?.question ?? ""}`);
  const heardCaps = capsTerms(raw);
  const picks = choices(q);
  const units = answerUnits(a);
  return chunks.every((c0) => {
    const article = ["the", "a", "an"].includes(c0[0]);
    const c = article ? c0.slice(1) : c0;
    if (!c.length || !content(c[0]) || !content(c[c.length - 1])) return false;
    if (c.some((x) => /\d/.test(x))) return false; // (numbers are answered above, or not at all)
    if (c.length === 1) {
      // one word: as printed (no plural), never an everyday word, never after "the" / "a" ("the bank", "the car")
      if (article || EVERYDAY.has(c[0]) || /^(?:true|false)$/.test(c[0])) return false;
      return (a.includes(c[0]) && !units.has(c[0])) || picks.has(c[0]) || (heardCaps.has(c[0]) && caps.has(c[0]));
    }
    return runIn(c, a);
  });
}
