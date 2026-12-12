// L3 (Dec 12, 2:41 pm, Jake's decision, option B): right after Milo asks "Your turn. What do you get?", a SHORT
// answer said within 5 seconds counts with no "Milo". Short answers only, only right after he asks.
//
// The mic (src/renderer/ears.ts) decides WHEN: only a line that began inside those 5 s, not said over him, with none
// of his voice in it, is read with the check question and the lesson's answer. This file decides WHAT: is the line,
// already read on this Mac, answer-shaped? Only then do its words go on (into the lesson, like any lesson line).
// Anything else (room talk, a name, a question to anyone, more than 5 words, his own words) is dropped here, on the
// Mac, exactly as it is today. A false pass sends room talk off the Mac, so every rule here is narrow on purpose.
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
    "kids parents friends family people person guy man woman water coffee pizza dinner lunch breakfast week weekend month year day days"
  ).split(" "),
);
const ONES = new Set("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" "));
const DIGIT_WORDS = new Set("zero oh one two three four five six seven eight nine".split(" "));
const TENS = new Set("twenty thirty forty fifty sixty seventy eighty ninety".split(" "));
const BIG = new Set("hundred thousand million billion".split(" "));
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

/** "point six nine", "twenty eight fifty", "negative 6,550", "130.2 million", "$2,850", then at most two unit words:
 *  dollars / cents / percent, or a word the problem uses ("16.67 months", "1,165 cups"). (pure) */
function numberAnswer(w: string[], words: Set<string>): boolean {
  let i = 0;
  if (w[i] === "negative" || w[i] === "minus") i++;
  const start = i;
  if (i < w.length && isDigits(w[i])) {
    i++;
    while (i < w.length && BIG.has(w[i])) i++; // "130.2 million"
  } else {
    // number words: the first is a number (or "point"), "point" is followed by digits said one by one, "and" only
    // between number words ("one hundred and five")
    let afterPoint = false;
    let digitsAfterPoint = 0;
    while (i < w.length) {
      const x = w[i];
      if (afterPoint) {
        if (!DIGIT_WORDS.has(x)) break;
        digitsAfterPoint++;
      } else if (x === "point") {
        afterPoint = true;
      } else if (x === "and") {
        if (i === start || !(ONES.has(w[i - 1]) || TENS.has(w[i - 1]) || BIG.has(w[i - 1])) || !(ONES.has(w[i + 1] ?? "") || TENS.has(w[i + 1] ?? ""))) return false;
      } else if (ONES.has(x) || TENS.has(x) || (BIG.has(x) && i > start)) {
        /* a number word */
      } else break;
      i++;
    }
    if (i === start || (afterPoint && digitsAfterPoint === 0)) return false;
  }
  if (i === start) return false;
  const units = w.slice(i);
  if (units.length > 2) return false;
  return units.every((u) => MONEY.has(u) || (content(u) && forms(u).some((f) => words.has(f))));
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

/** Terms printed in capitals in the problem: "NSF", "SUMIFS", "CustomerID" (two capitals at least). (pure) */
function capsTerms(about: string): Set<string> {
  const out = new Set<string>();
  for (const t of String(about ?? "").split(/[^A-Za-z0-9]+/)) if ((t.match(/[A-Z]/g) ?? []).length >= 2 && /[A-Z]/.test(t[0] ?? "")) out.add(t.toLowerCase());
  return out;
}

/** Is this line (already read on this Mac) a short answer to his check question? `ask` = his check question and the
 *  lesson's answer; `about` = the problem's printed text. Only asked for a line that began inside the 5 s after he
 *  asked. (pure) */
export function answerLine(text: string, ask: AnswerAsk, about: string): boolean {
  const raw = String(text ?? "").trim();
  // a letter outside plain text (a name in another script, an emoji): never (as in lessonLine.ts)
  if (/[^\x00-\x7f]/.test(raw.replace(/[‘’“”–—… ]/g, " "))) return false;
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
  const all = new Set([...q, ...a, ...p]);
  const line = w.join(" ");
  // a number
  if (numberAnswer(w, all)) return true;
  // a letter or an option: "B", "option B", "the second one" (a bare letter as whisper writes one: a capital, so
  // "it's a" cut short is not "A")
  if (/^(?:option|letter|choice) [a-h]$/.test(line) || (/^[a-h]$/.test(line) && /(?:^|[^A-Za-z'])[A-H][^A-Za-z']*$/.test(raw))) return true;
  if (/^the (?:first|second|third|fourth|last) one$/.test(line)) return true;
  if (got) return false;
  // yes / no only when he asked a yes/no question; true / false only for a true-or-false question
  if (line === "yes" || line === "no") return yesNoQuestion(ask?.question ?? "");
  if (line === "true" || line === "false") return trueFalseQuestion(ask?.question ?? "", about);
  // a word or a short phrase, as written: from his question or the answer, or from the problem as a phrase of 2+
  // words or a term printed in capitals ("suburban parents", "the NSF check", "CustomerID"). Two may be joined by
  // "and" / "or" ("demographic and geographic").
  const chunks: string[][] = [[]];
  for (const x of w) if (x === "and" || x === "or") chunks.push([]);
  else chunks[chunks.length - 1].push(x);
  if (chunks.length > 3) return false;
  const caps = capsTerms(about);
  return chunks.every((c0) => {
    const article = ["the", "a", "an"].includes(c0[0]);
    const c = article ? c0.slice(1) : c0;
    if (!c.length || !content(c[0]) || !content(c[c.length - 1])) return false;
    if (c.some((x) => /\d/.test(x))) return false; // (numbers are answered above, or not at all)
    if (c.length === 1) {
      // one word: as printed (no plural), never an everyday word, never after "the" / "a" ("the bank", "the car")
      if (article || EVERYDAY.has(c[0]) || /^(?:true|false)$/.test(c[0])) return false;
      if (q.includes(c[0]) || a.includes(c[0])) return true;
      return caps.has(c[0]) && p.includes(c[0]);
    }
    if (runIn(c, q) || runIn(c, a)) return true;
    // from the problem: a phrase of 2+ words, every word a word of its own (a phrase like "this year" is everyday talk)
    return c.every((x, k) => content(x) || (x === "of" && k > 0 && k < c.length - 1)) && runIn(c, p);
  });
}
