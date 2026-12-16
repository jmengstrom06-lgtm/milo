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
import { isBareTellMe, isDoIt, isResume, isStop } from "./lessonDecider";
import { isQuestion } from "./lessonKeeper";
import { isReexplain, parseLessonNav, wantedPart } from "./lessonParts";

/** Pointing at the lesson: a step, a part, the answer, the number he just gave. */
const POINTS = /\b(?:(?:the|that|this|next|last|first|second|third|which|what|each|every|same|one|a|previous) steps?|steps|step \d|part [a-h1-9]\b|this part|that part|the answer|that number|this number|(?:the|that|this|same) formula|p bar|p hat)\b/;
/** A question that opens the way questions about a step do. */
const OPENS = /^(?:(?:wait|so|ok|okay|but|and|um|uh|hey) )*(?:why|how|where|what|which)\b/;
/** "where did 1.96 come from": a number, asked about. */
const NUMBER_ASKED = /\d/;
const ASKS_ABOUT = /\b(?:come from|where did|why|how)\b/;
/** "why is it only nine months?" / "why three days and not five?" (Dec 9, Jake's recorded lines): whisper writes
 *  small numbers as words. A number word counts like a digit only with a unit of the work next to it, and never
 *  with a person or thing from outside the work ("why is my mom's flight three hours late"). */
const NW = "(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|hundred|thousand)";
const UNITS = "(days?|weeks?|months?|years?|units?|percent|cans?|items?|shares?)"; // (no dollars / cents: every accounting problem has them, and "why is it twenty dollars?" is price talk)
/** Only this narrow shape, the whole line: "(wait) why is it (only) nine months", "why is it three days and not
 *  five". (Dec 9, second review: "why are we leaving in two days" / "why is the lease twelve months" stay here.) */
const NUM_UNIT = new RegExp(`^(?:(?:wait|so|ok|okay|but|um|uh) )*why is it (?:only |just )?${NW} ${UNITS}(?: and not ${NW}(?: \\1)?)?$`);
/** ...and the unit is one the problem itself uses ("five-day week" -> days). */
const unitInAbout = (unit: string, about: string) => new RegExp(`\\b${unit.replace(/s$/, "")}s?\\b`).test(about.toLowerCase());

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
  // a letter outside a-z (a name in another script, "Zoë") can't be checked word by word: it needs his name
  // (Dec 12, third review: "why did 李明 get that number" passed with the name deleted before the check)
  // (and any other character outside plain text, like an emoji: "why did 🍺 get that number". Curly quotes, dashes
  //  and "…" are fine. Dec 12, fourth review)
  if (/[^\x00-\x7f]/.test(raw.replace(/[\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u00a0]/g, " "))) return false;
  // "4,500" stays one number ("why is it 4,500" with $4,500 on the page; whisper writes the comma)
  const t = raw.toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/[^a-z0-9.' ]+/g, " ").replace(/\s+/g, " ").trim();
  const n = t.split(" ").filter(Boolean).length;
  if (n < 1 || n > 30) return false;
  // (isDoIt / isReexplain match a piece of a line, which is right when he was named; here every word must be a word of
  //  asking him to do or explain the work: "do the dishes for me" / "I don't get it, why is my mom so mad" need his
  //  name. Dec 12, fourth review)
  // a control: stop, keep going, a move, explain again, do it, a part by name (a part by name only when every word is
  // a word of moving through the work: "do part b for me", not "why is part b so expensive". Dec 12, third review)
  // (the moves added Dec 9, "skip this one" / "skip ahead" / "go back a step", are made on this Mac or not at all:
  //  they never go on as text. "skip that one" is music talk too. Final review, Dec 9.)
  const macOnly = /\bskip (?:(?:this|that) (?:one|step)|ahead)\b|\b(?:go back a step|go back one step|back a step|previous step|the step before)\b/.test(t);
  // ("just tell me" / "just give me it" with no other word: never let through with no name, as on db3cc83. Said over
  //  him it could be anyone near the mic asking him to give the answer away. W2 round 7)
  if (isBareTellMe(raw)) return false;
  if (isStop(raw) || isResume(raw) || ((isReexplain(raw) || isDoIt(raw)) && onlyAskWords(t)) || (!macOnly && parseLessonNav(raw, {})) || (wantedPart(raw) && n <= 8 && partMove(t))) return true;
  // "explain that again" / "can you go over that part one more time" (the whole line, nothing after it)
  if (/^(?:(?:can|could|would) you |please )?(?:explain|go over) (?:that|this|it)(?: part| step)?(?: again| one more time| differently| a different way| slower)?$/.test(t.replace(/[.']/g, ""))) return true;
  // a question, and it is about the work
  if (!isQuestion(raw) || n < 2) return false;
  // the plain question about the step he just did, the whole line and nothing after it: "how did you get that",
  // "where did that come from", "why did we do that"
  if (/^(?:(?:wait|so|ok|okay|but|and|um|uh) )*(?:how|where|why) (?:did|do|does) (?:you|we|that|it|this) (?:get|do|come from|come up with)(?: (?:that|this|it))?(?: number| answer| part| step)?$/.test(t.replace(/[.']/g, ""))) return true;
  // Dec 11 (Jake): until the sorter (a judge of meaning on this Mac) is ready, a no-name question passes only when it
  // POINTS at the step he is on ("why that step", "where did that number come from", "is that the final answer") or
  // asks about a number printed in the problem, and never when it names something from outside the work. The paths
  // that let a line through for sharing words with the problem or for using a math word are gone: pairing the
  // review's room-talk lines with their closest lesson, they let 18 of 61 through ("how much did my car depreciate
  // this year" in an accounting lesson). Anything else needs his name. Controls above are unchanged.
  if (OUTSIDE.test(t)) return false;
  const lead = "^(?:(?:wait|so|ok|okay|but|and|um|uh|hey) )*";
  const plain = t.replace(/[.']/g, "");
  // whole-line yes/no questions about his answer (nothing after them: "is that the problem with the wifi" is not one)
  if (new RegExp(`${lead}(?:is|was) (?:that|this|it) (?:the |your )?(?:final |right )?answer$`).test(plain)) return true;
  if (new RegExp(`${lead}(?:is|was) (?:that|this|it) the same formula(?: as before)?$`).test(plain)) return true;
  // a why/how/what question pointing at the step, and every main word in it is the problem's own or a word about
  // studying it ("what's the next step with the lease" has "lease"; "which step are you on in the recipe" has "recipe")
  if (OPENS.test(t) && POINTS.test(t) && onlyLessonWords(t, about)) return true;
  const nu = NUM_UNIT.exec(plain);
  if (nu && unitInAbout(nu[1], about)) return true;
  // numbers: read from the line as said, with "4,500" kept whole (t has commas turned into spaces)
  const said = raw.toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
  if (OPENS.test(t) && NUMBER_ASKED.test(t) && ASKS_ABOUT.test(t) && numberInAbout(said, about) && onlyLessonWords(t, about)) return true;
  // "where did 1.96 come from": the whole line, about a number (one he just said may not be printed in the problem)
  if (new RegExp(`${lead}where did (?:the |that )?\\d[\\d.]* (?:come from|come in)$`).test(said.replace(/[^a-z0-9. ]+/g, " ").replace(/\s+/g, " ").trim().replace(/\.$/, ""))) return true;
  return false;
}
/** Words about studying any problem (not about life): allowed in a pointing question besides the problem's own.
 *  (No "work": "what's the next step at work". No "i" / "my" / "me": they name the speaker's own life.)
 *  Dec 12, third review: no word here may also name a place or a thing in everyday talk ("at the bar", "on the
 *  check", "in the show", "on the final", "on the hat"). Those words count only in the pairs in PAIRS. */
const STUDY = new Set("step steps part parts answer answers formula number numbers come came from again same before right mean means plug plugged divide divided multiply multiplied subtract subtracted add added rounded next last first second third explain write down find found figure figured calculate calculated compute computed solve solved use used using apply applied get got over times minus plus per out".split(" "));
/** Study words that only count as a pair: "p bar", "p hat", "square root", "final answer", "round to", "part b". */
const PAIRS = /\bp (?:bar|hat|value)\b|\bsquare roots?\b|\bfinal answers?\b|\bround (?:(?:it|that|this|them) )?(?:to|up|down)\b|\bround (?:it|that|this|them)\b|\bparts? [a-h](?:(?: and| or|,)? [a-h])*\b|\bparts? (?:\d|one|two|three|four|five|six|ii|iii|iv)\b/g;
/** Small words that carry no topic of their own. An explicit list, so short outside words ("IRS", "ex", "job", "cop",
 *  "DUI", "VA") are checked like any other word (Dec 11, second review). */
const GLUE = new Set("wait so ok okay but and um uh hey why how what whats where which is was are were do does did we you it its this that thats these those the a an to of in for on at with by be been just then there here as".split(" "));
/** Words of moving through the work, for a part named as a control ("skip to part c", "no, I said part C"). */
const CONTROL = new Set("do go to skip lets let us me for just only actually no wait i said mean meant start begin teach show explain walk through read now please can could you we the a part next back on onto move jump over with solve answer finish try ok okay so and then one two three four five six ii iii iv vi vii viii".split(" "));
/** The text with every PAIRS pair taken out (lowercase, apostrophes dropped, "p-bar" read as "p bar"). (pure) */
const pairsOut = (x: string) => String(x ?? "").toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/'/g, "").replace(/[^a-z0-9. ]+/g, " ").replace(/\s+/g, " ").replace(PAIRS, " ");
/** ...and the line starts like a move ("do part b", "skip to part c", "no, I said part C"), not like talk between
 *  people ("can i help you with part b", "do you want part b", "i need part a". Dec 12, fourth review). (pure) */
const PART_MOVE = /^(?:(?:no|actually|wait|ok|okay|so|then|and|um|uh|please|just|now) )*(?:do part|do the part|go|skip|jump|move|start|begin|teach|explain|show me|walk me|read|solve|finish|try|lets|let us|part|on to|onto|back to|i said|i mean|can you|could you|next)\b/;
function partMove(t: string): boolean {
  const line = t.replace(/'/g, "").replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
  return PART_MOVE.test(line) && pairsOut(t).split(/[\s.]+/).filter(Boolean).every((w) => CONTROL.has(w) || /^\d$/.test(w));
}
/** Words of asking him to do or explain the work again, for isDoIt / isReexplain without his name. (pure) */
const ASK = new Set([...CONTROL, ..."it this that them again differently different another other way approach explanation example analogy simpler simply more terms words like im five kid ten break down smaller steps make sense doesnt didnt does did not any huh what get understand follow see still really quite lost confused give tell problem question homework my work show say put in some one time slower am dont step number answer formula".split(" ")]);
function onlyAskWords(t: string): boolean {
  return pairsOut(t).split(/[\s.]+/).filter(Boolean).every((w) => ASK.has(w) || /^\d$/.test(w));
}
/** Every word of the line is the problem's own (or a plain form of it), a study word, a glue word, or a number
 *  (numbers are checked against the page separately). (pure) */
function onlyLessonWords(t: string, about: string): boolean {
  const words = (x: string) => String(x ?? "").toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/'/g, "").replace(/[^a-z0-9. ]+/g, " ").split(/\s+/).map((w) => w.replace(/\.+$/, "").replace(/^\.+(?!\d)/, "")).filter(Boolean);
  // (pair words printed on the page count only as the pair there too: "p-bar" on the page doesn't make "bar" a page word)
  const page = new Set(words(pairsOut(about)));
  const forms = (w: string) => [w, w.replace(/(?:es|s|ed|ing)$/, ""), w.replace(/ing$/, "e"), w.replace(/ed$/, "e")];
  const onPage = (w: string) => forms(w).some((f) => f.length >= 3 && (page.has(f) || ["s", "es", "ed", "ing"].some((x) => page.has(f + x))));
  const num = (w: string) => String(Number(w));
  const pageNums = new Set([...page].filter((w) => /^\d*\.?\d+$/.test(w)).map(num));
  // (a number counts only if the problem prints it: "how did 911 get that number" has 911, which isn't there)
  return words(pairsOut(t)).every((w) => (/^\d*\.?\d+$/.test(w) ? pageNums.has(num(w)) : GLUE.has(w) || STUDY.has(w) || onPage(w)));
}
/** A number in the line that is printed in the problem ("where did 4,500 come from" with $4,500 on the page). (pure) */
function numberInAbout(t: string, about: string): boolean {
  // decimals like ".03" read as 0.03; a 1 or 2 digit whole number doesn't count (times, scores, prices, problem numbers)
  const nums = (x: string) => new Set((x.replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").match(/\d*\.\d+|\d+/g) ?? []).filter((n) => n.includes(".") || n.length >= 3).map((n) => String(Number(n))));
  const page = nums(about);
  return [...nums(t)].some((n) => page.has(n));
}
