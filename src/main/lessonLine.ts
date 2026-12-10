// A line said OVER Milo during a lesson, with no "Milo" in it: is it for him?  (Dec 8, Jake's decision.)
//
// Before: he stopped at once, and the line was thrown away unless it had his name in it, so the student had to say
// everything twice ("I stopped. Say Milo, then your question"). Jake's Mac, Dec 8: three interruptions, three
// repeats, one of them an 11-word sentence.
// Now, the way the large voice products do it (a follow-up or an interruption during a live exchange needs no
// wake word, IF the device judges the speech is directed at it): this Mac reads the line itself (the same
// on-device check that listens for "Milo"; nothing is sent to do it) and lets it through as TEXT only when it is
// plainly about the lesson. Four guards:
//   1. Here: it must be a lesson control, or a question that is about the work (its words, the lesson's own words).
//      Talk about anything else is dropped on the Mac and never leaves it.
//   2. In the lesson door: a line that came this way can only do something INSIDE the lesson (answer, move, stop,
//      repeat). Never a new task, a new picture of the screen, or leaving the lesson.
//   3. In the mic: a voice much quieter than the student's usual level is not checked at all.
//   4. Everything it can do is undone with "go back" or "keep going".
// Unchanged: with no lesson open, or when nobody talked over him, a line with no "Milo" goes nowhere.
// Pure.
import { isDoIt, isResume, isStop } from "./lessonDecider";
import { isQuestion } from "./lessonKeeper";
import { isReexplain, parseLessonNav, wantedPart } from "./lessonParts";

const STOP = new Set(
  "the a an and or but so of to in on at for with from by is are was were be been it its this that these those i you we he she they me my your our do does did have has had not no yes can could would should will just like about what why how when where which who there here then than them him her his as if up out into over very really some any all one two also get got go going want know think mean say said tell make made let see look need use time thing things".split(" ")
);
const content = (t: string) =>
  String(t ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP.has(w));

/** Words of the work itself, whatever the subject (Dec 9: and the words of spring classes, accounting and marketing). (Not "again", "mean", "example", or any digit: the review
 *  found "what does that mean for the game" and "is the game at 7 or 8?" passing on those.) */
const MATH =
  /\b(?:fifo|lifo|adjusting entr\w*|cost of goods sold|divid\w*|multipl\w*|add(?:ed|ing)?|subtract\w*|plug\w*|formula|equation|square root|percent\w*|decimals?|rounded|rounding|estimate|solv\w*|calculat\w*|proportion|interval|margin|z value|z score|standard|deviation|variance|probabilit\w*|fraction|exponent|slope|derivative|integral|equals?|numerator|denominator|coefficient|variable)\b/;
/** Pointing at the lesson: a step, a part, the answer, the number he just gave. */
const POINTS = /\b(?:step|part [a-h1-9]\b|this part|that part|the answer|that number|this number|(?:the|that|this|same) formula|the problem|this problem|p bar|p hat)\b/;
/** A question that opens the way questions about a step do. */
const OPENS = /^(?:(?:wait|so|ok|okay|but|and|um|uh|hey) )*(?:why|how|where|what|which)\b/;
/** "where did 1.96 come from": a number, asked about. */
const NUMBER_ASKED = /\d/;
const ASKS_ABOUT = /\b(?:come from|where did|why|how)\b/;
/** "why is it only nine months?" / "why three days and not five?" (Dec 9, Jake's recorded lines): whisper writes
 *  small numbers as words. A number word counts like a digit only with a unit of the work next to it, and never
 *  with a person or thing from outside the work ("why is my mom's flight three hours late"). */
const NW = "(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|hundred|thousand)";
const UNITS = "(days?|weeks?|months?|years?|units?|percent|dollars?|cents?|cans?|items?|shares?)";
/** Only this narrow shape, the whole line: "(wait) why is it (only) nine months", "why is it three days and not
 *  five". (Dec 9, second review: "why are we leaving in two days" / "why is the lease twelve months" stay here.) */
const NUM_UNIT = new RegExp(`^(?:(?:wait|so|ok|okay|but|um|uh) )*why is it (?:only |just )?${NW} ${UNITS}(?: and not ${NW}(?: \\1)?)?$`);
/** ...and the unit is one the problem itself uses ("five-day week" -> days). */
const unitInAbout = (unit: string, about: string) => new RegExp(`\\b${unit.replace(/s$/, "")}s?\\b`).test(about.toLowerCase());
/** Business words people also use outside class ("how much are your expenses", "what's the markup on those
 *  shoes"): they count only with a word shared with the problem, or pointing at a step. (Dec 9 review.) */
/** Class words that also come up about a debit card, a car loan or a phone post ("where's my debit card", "how
 *  does my loan amortize"): they count with ONE word shared with the problem, or a step pointed at. (Dec 9, third
 *  review.) */
const SEMI = /\b(?:debit(?:s|ed)?|depreciat\w*|accru\w*|amortiz\w*|journal entr\w*|salvage value|straight line|unearned)\b/;
const WEAK = /\b(?:inventory|revenues?|expenses?|liabilit\w*|equity|ledger|balance sheet|income statement|gross profit|net income|break ?even|markup|margins?|prepaid)\b/;

/** People and things from outside the work. It only bites when the line has a math word and NOTHING else ties it
 *  to the lesson (no word shared with the problem, no pointing at a step). A word problem about Maria's net income
 *  shares its words with a question about her net income, so that question still passes. (he / she / him / her
 *  stay in: without them "what's the probability she's pregnant" left the Mac. Third review, Dec 9.) */
const OUTSIDE = /\b(?:he|she|him|her|mom|dad|mother|father|brother|sister|friend|roommates?|card|bank|loan|car|truck|insta|phone|snapchat|instagram|tiktok|chat|rent|relationship|girlfriend|boyfriend|doctor|add you|game|dinner)\b/;

/** Is this line (already read on this Mac) plainly said to him about the lesson? `about` = the lesson's own words
 *  (its topic and the problem's printed text), which never leave the Mac for this. (pure)
 *  Tightened after the Dec 8 review: every sentence it found passing wrongly is a test now. */
export function lessonLine(text: string, about: string): boolean {
  const raw = String(text ?? "").trim();
  const t = raw.toLowerCase().replace(/[^a-z0-9.' ]+/g, " ").replace(/\s+/g, " ").trim();
  const n = t.split(" ").filter(Boolean).length;
  if (n < 1 || n > 30) return false;
  // a control: stop, keep going, a move, explain again, do it, a part by name
  if (isStop(raw) || isResume(raw) || isReexplain(raw) || isDoIt(raw) || parseLessonNav(raw, {}) || (wantedPart(raw) && n <= 8)) return true;
  // "explain that again" / "can you go over that part one more time" (the whole line, nothing after it)
  if (/^(?:(?:can|could|would) you |please )?(?:explain|go over) (?:that|this|it)(?: part| step)?(?: again| one more time| differently| a different way| slower)?$/.test(t.replace(/[.']/g, ""))) return true;
  // a question, and it is about the work
  if (!isQuestion(raw) || n < 2) return false;
  // the plain question about the step he just did, the whole line and nothing after it: "how did you get that",
  // "where did that come from", "why did we do that"
  if (/^(?:(?:wait|so|ok|okay|but|and|um|uh) )*(?:how|where|why) (?:did|do|does) (?:you|we|that|it|this) (?:get|do|come from|come up with)(?: (?:that|this|it))?(?: number| answer| part| step)?$/.test(t.replace(/[.']/g, ""))) return true;
  const theirs = new Set(content(about));
  const shared = new Set(content(raw).filter((w) => theirs.has(w))).size;
  const points = POINTS.test(t);
  const nu = NUM_UNIT.exec(t.replace(/[.']/g, ""));
  const numUnit = !!nu && !OUTSIDE.test(t) && unitInAbout(nu[1], about);
  // (a weak word needs TWO other words shared with the problem, or a step pointed at: "inventory" alone is shared
  //  with an inventory lesson, and "store" or "year" with most problems. Dec 9, second review.)
  const sharedOther = new Set(content(raw).filter((w) => theirs.has(w) && !WEAK.test(w))).size;
  const semiOther = new Set(content(raw).filter((w) => theirs.has(w) && !WEAK.test(w) && !SEMI.test(w))).size;
  const math = MATH.test(t) || (SEMI.test(t) && (points || semiOther >= 1)) || (WEAK.test(t) && (points || sharedOther >= 2));
  // (Review, Dec 8, second pass: one math word alone let "how do I add you on snapchat" and "what percent is your
  // phone at" through. A math word with nothing else tying the line to the lesson does not count when the line
  // names a person or a thing from outside the work.)
  const mathAlone = math && !points && shared < 1 && OUTSIDE.test(t);
  if (OPENS.test(t) && ((math && !mathAlone) || points || shared >= 2 || ((NUMBER_ASKED.test(t) || numUnit) && ASKS_ABOUT.test(t)))) return true;
  return math && (points || shared >= 1);
}
