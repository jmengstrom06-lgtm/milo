// The lesson decider: the ONE door for anything said, typed or clicked while a homework lesson is open.
// (claude/milo-master-brain-spec.md, part 3. Dec 8 overnight.)
//
// Before this file the decision was spread over App.tsx: the on-Mac parsers, the keyword guess, the AI router's
// answer and a fallback for a router that did not answer each took their own road. The independent review found
// roads that broke the standard:
//   - the router slow or down: the keyword guess ran, so "why do we divide in part a?" became a move to part A,
//     and a question that guessed "look" threw the lesson away for a new one;
//   - the router calling a question a move (or a look): nothing in code said no;
//   - a move the lesson could not make (no such part) fell through and was answered as a question;
//   - "do it for me" from a line that might be anyone near the mic started do mode (a new picture of the screen);
//   - "stop" threw the place away, so "keep going" answered "There's nothing to pick back up".
// Now: what was said + the lesson's state + the router's answer (or none) go in, ONE action comes out.
// The AI reads the wording. Code holds the rules:
//   1. A question is never a move. A move is never a question.
//   2. Nothing said about the lesson leaves it, replaces it or restarts it.
//   3. "Stop" always stops, and keeps the place for "keep going".
//   4. Do mode starts only from a line that is surely the student's.
// Pure: no screen, no AI, no clock. The fake student (tests/fakeStudent.test.ts) plays against it.

import { isQuestion, numberWords, samePart, sameProblemAgain } from "./lessonKeeper";
import { isReexplain, navMove, parseLessonNav, partIndex, type LessonPlan, type Nav } from "./lessonParts";
import { isBareSpeed, talkSpeedAsked } from "./talkSpeed";

/** What the decider needs to know about the lesson that is open. */
export type LessonState = {
  plan: LessonPlan;
  /** the part he is on (index into plan.parts) */
  cur: number;
  /** he asked "Ready for part B?" and is waiting */
  waiting: boolean;
  /** there is a place to pick up from (he was stopped or interrupted) */
  canResume: boolean;
  /** the problem as printed (W2): a number printed in it is a value in the problem, never another problem */
  problemText?: string;
  /** he asked his check question ("Your turn. What do you get?") and is waiting for the student's answer */
  awaitingAnswer?: boolean;
  /** his check question and the lesson's answer (W2 round 2): with it, an answer needs a real signal (a number, a
   *  letter, true/false, a word from this or the problem, "I got ..."). Without it, as before. */
  answerKey?: string;
  /** every line he said or wrote in this lesson, and the parts' answers: a value he worked out ("what about 670") is
   *  a question about this problem, never another problem */
  workedText?: string;
};
/** How the line reached Milo. trusted = surely the student's: "Milo" heard on this Mac, push-to-talk, typed, a
 *  click. Not trusted = a line in a window he opened (it could be anyone near the mic). */
export type How = {
  trusted: boolean;
  /** He already has this problem's printed text, so a part can be done from it with NO new picture of the screen
   *  (Dec 8). Then "do it" needs no sure line: it shows work on a problem already on his notebook, and it is
   *  undone with "go back". A new picture of the screen still needs a sure line. */
  fromText?: boolean;
};
/** The router's answer as the decider sees it. null = it did not answer (slow, offline, failed). */
export type RouteSeen = { kind: string; lesson_action?: string; part?: string; mode?: string } | null;

export type LessonDo =
  | { do: "stop" }
  | { do: "resume" }
  | { do: "nav"; nav: Nav }
  | { do: "explain_again" }
  | { do: "question" }
  | { do: "do_it"; part: string } // part = the label to do ("" = the part he is on)
  | { do: "say"; say: string } // he says one line and the lesson stays as it is
  | { do: "answer"; text: string } // the student's answer to his check question: graded
  | { do: "none" } // thinking talk while he waits on the answer ("let me think", "hmm", "one sec"): nothing at all
  | { do: "leave" }; // not about this lesson: the usual road (another problem, research, close...; otherProblem says which problem was named)

/** His line when "do it" came from a line that may not be the student's. */
export const DO_NEEDS_NAME = "To have me do it, tap Do it for me, or press the mic and say do it for me.";
/** His line when the router did not answer and the Mac can't be sure what was meant. */
export const MISSED = "Sorry, I missed that. Say it one more time?";
/** His line when someone talked over him in hands-free and the line was not for him (no "Milo" in it). Nothing
 *  was sent anywhere; he only says how to reach him, so a lesson never just goes quiet. */
export const BARGE_HINT = "I stopped. Say Milo, then your question, or Milo, keep going.";
/** His line when there is nothing to pick back up. */
export const NOTHING_TO_RESUME = "We're at a stopping point. Say next, or ask me anything about it.";
/** His line when a yes / no answer with a reason came with no name while he waits, and its words are not the
 *  problem's (W2 round 9): it may be room talk, so it is not graded, but it is never dropped in silence either. */
export const ANSWER_NEEDS_NAME = "If that's your answer, say Milo, then your answer.";

const norm = (t: string) =>
  String(t ?? "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|ok|okay|yo) )?(?:milo|mylo) /, "")
    .replace(/^(?:(?:ok|okay|alright|all right|um|uh|so|and|now|please|no|oh) )+/, "")
    .replace(/ (?:please|now|milo|for a second|a second|a sec|for a sec)$/, "")
    .trim();

/** "Stop" / "wait" / "hold on" / "be quiet": a whole short line and nothing else. (pure) */
export function isStop(text: string): boolean {
  const t = norm(text);
  return /^(?:stop|stop it|stop talking|stop stop|stop there|pause|pause it|quiet|be quiet|hold on|hold up|wait|wait wait|one sec|one second|hang on|shh+|shush|that's enough|enough)$/.test(t);
}
/** "Keep going" / "continue" / "go on": pick up where he stopped. (pure) */
export function isResume(text: string): boolean {
  const t = norm(text);
  return /^(?:keep going|keep on going|keep it going|continue|go on|go ahead|carry on|resume|keep going from there|pick (?:it )?back up|where were we|you can (?:keep going|continue|go on)|back to (?:the |my )?(?:homework|lesson|problem)|back to it|let'?s keep going|let'?s continue)$/.test(t);
}
/** "Do it for me" / "just give me the answer" / "solve part b for me" / "just tell me" (W2 round 6): he should DO
 *  it. (pure) */
export function isDoIt(text: string): boolean {
  const t = norm(text);
  if (isQuestion(text)) return false;
  return /\b(?:do|solve|finish|answer|complete|work out)\b.*\bfor me\b|\b(?:just )?(?:give|tell) me the answer\b|^(?:just )?(?:do|solve) (?:it|this|that|this one|the problem)$|\bdo it and show my work\b|^just (?:tell|give) me(?: it| that| already)?$|^tell me already$/.test(t);
}
/** Another problem or page is named ("problem 39", "the next problem"): not this lesson. (pure) */
export function namesOther(text: string, plan: LessonPlan, problemText?: string): boolean {
  return otherProblem(text, plan, problemText) !== null;
}
/** The numbers printed in the problem ("$6,000" = 6000, "0.94", "Route 6", and in words: "nineteen years" = 19,
 *  W2 round 3). (pure) */
function printedNumbers(text: string): Set<string> {
  const out = new Set<string>();
  const raw = String(text ?? "").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
  const words = wordsToDigits(raw.toLowerCase().replace(/[^a-z0-9.' ]+/g, " ").replace(/\s+/g, " ").trim());
  for (const m of `${raw} ${words}`.matchAll(/\d+(?:\.\d+)?/g)) out.add(String(Number(m[0])));
  return out;
}
const NUMS = String.raw`\d{1,3}(?:,? (?:and|&) \d{1,3}| \d{1,3})*`;
const TAIL = String.raw`(?: (?:now|next|instead|then|too|please))*`;
/** A bare number asked for as a problem: "what about 17", "can we do 39", "do 22 next", "let's go to 77", "77 next",
 *  "now 77", "and 77?". "Or" is never a jump ("2 or 3" is a choice), and a bare list with no ask ("3 and 5") is not a
 *  request. (W2 round 2) */
const BARE_ASK = [
  new RegExp(`^(?:what|how) about (?:number )?(${NUMS})${TAIL}$`),
  new RegExp(`^(?:can|could|should|shall) (?:we|you|i) (?:do|try|go to|go on to|move to|move on to|look at|work on|start|start on) (?:number )?(${NUMS})${TAIL}$`),
  new RegExp(`^(?:(?:let'?s|lets) )?(?:do|try) (?:number )?(${NUMS})${TAIL}$`),
  new RegExp(`^(?:let'?s|lets) (?:go to|go on to|move to|move on to|skip to|jump to|look at|work on|start on) (?:number )?(${NUMS})${TAIL}$`),
  new RegExp(`^(?:go to|go on to|move to|move on to|skip to|jump to|skip ahead to) (?:number )?(${NUMS})${TAIL}$`), // (W2 round 3: "go to 19")
  new RegExp(`^(?:number )?(${NUMS}) next$`),
  new RegExp(`^(?:now|and) (?:number )?(${NUMS})${TAIL}$`),
];
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** "seventy seven" -> "77", "two and three" -> "2 and 3" (0 to 99). (pure) */
function wordsToDigits(t: string): string {
  const w = t.split(" ");
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    const tens = TENS.indexOf(w[i]);
    if (tens >= 0) {
      const o = ONES.indexOf(w[i + 1] ?? "");
      if (o >= 1 && o <= 9) (out.push(String((tens + 2) * 10 + o)), i++);
      else out.push(String((tens + 2) * 10));
      continue;
    }
    const o = ONES.indexOf(w[i]);
    out.push(o >= 0 ? String(o) : w[i]);
  }
  return out.join(" ");
}
/** A line cleaned for the ask forms: like norm, but "now" and "and" at the start are kept ("now 77", "and 77?"). */
const askNorm = (t: string) =>
  String(t ?? "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/(?<=\d)\.(?=\d)/g, "\u0000") // (a decimal, "0.69", is a value: never a problem's number)
    .replace(/[^a-z0-9'\u0000 ]+/g, " ")
    .replace(/\u0000/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|ok|okay|yo) )?(?:milo|mylo) /, "")
    .replace(/^(?:(?:ok|okay|alright|all right|um|uh|so|please|oh|well|yeah) )+/, "")
    .replace(/ (?:please|milo)$/, "")
    .trim();
/** Numbers in words may be read as digits here (not "do one"). */
const numberWordsOk = (c: string) => !/^(?:(?:let'?s|lets) )?(?:do|try) (?:number )?one$/.test(c);
/** The numbers a line asks for as a problem ("what about seventy seven" -> ["77"]), each sentence on its own, with
 *  no check against the problem; null = no such ask. (pure) */
export function askedNumbers(text: string): string[] | null {
  const said = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
  for (const part of said.split(/[.!?;]+(?!\d)/)) {
    const c = askNorm(part);
    if (!c) continue;
    const cw = wordsToDigits(c.replace(/-/g, " "));
    // (numbers in words for "what about seventy seven" and "let's do twenty two", W2 round 3; a bare "do one" is
    // never problem 1: "let's do one" is about doing one)
    const words = numberWordsOk(c) ? cw : c;
    for (const [i, re] of BARE_ASK.entries()) {
      const m = (i === 0 || i === 2 ? words : c).match(re);
      if (m) return m[1].match(/\d{1,3}/g) ?? [];
    }
  }
  return null;
}
/** A line that only talks numbers, with no request in it: "3 and 5", "2 or 3", "what about 670". About the lesson
 *  (a value in it, or a choice), unless otherProblem says another problem is asked for. (pure) */
function numberTalk(text: string): boolean {
  const c = wordsToDigits(askNorm(String(text ?? "").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")).replace(/'/g, " ").replace(/\s+/g, " ").trim());
  return /^(?:(?:what|how) about )?(?:number )?\d+(?:\.\d+)?(?: (?:and|or|&)? ?\d+(?:\.\d+)?)*$/.test(c) || askedNumbers(text) !== null;
}
/** Which other problem the line names, or null when it names none. "" = another one with no number ("the next
 *  problem"). A bare number counts only when it has 1 or 2 digits and is not a value printed in the problem, the
 *  problem's own number, a part's name, or a value he worked out in this lesson (`workedText`): "what about 12" in a
 *  problem about a 12-month policy asks about the 12, and "what about 670" after he worked out 670 asks about that. (pure) */
export function otherProblem(text: string, plan: LessonPlan, problemText?: string, workedText?: string): string | null {
  // ("problem thirty nine" is another problem; "problem thirty eight" is this one; "problem 3.5" is never problem 3)
  const t = numberWords(norm(String(text ?? "").replace(/(?<=\d)\.(?=\d)/g, "point")));
  if (/\b(?:next|other|another|previous|different) (?:problem|question|exercise|page|one)\b/.test(t)) return "";
  for (const m of t.matchAll(/(?:\b(?:number|problem|question|exercise)|#)\s*(\d+[a-z]?)\b/g)) if (m[1] !== plan.problem.toLowerCase()) return m[1];
  if (!String(problemText ?? "").trim()) return null; // (without the printed text a bare number can't be told from a value in it)
  const nums = askedNumbers(text);
  if (!nums) return null;
  const own = new Set([plan.problem.toLowerCase(), ...plan.parts.map((p) => p.label.toLowerCase())].filter(Boolean));
  const printed = printedNumbers(problemText ?? "");
  const worked = printedNumbers(workedText ?? "");
  const other = (n: string) => n.length <= 2 && !own.has(String(Number(n))) && !printed.has(String(Number(n))) && !worked.has(String(Number(n)));
  return nums.some(other) ? nums.join(" and ") : null;
}
/** "Start over" / "from the top": the lesson again from its first part. A whole short line and nothing else. (pure) */
export function isStartOver(text: string): boolean {
  if (isQuestion(text)) return false;
  return /^(?:(?:let'?s|lets|i want to|i wanna) )?(?:start (?:it |this |this one |that )?over|start again|start (?:it |this )?from the (?:top|beginning|start)|start at the (?:top|beginning)|restart|take it from the top|from the top|back to the (?:top|beginning|start)|go back to the (?:top|beginning|start))(?: again)?(?: from the (?:top|beginning|start))?$/.test(norm(text));
}
/** "Skip it" / "skip that": on to the next part. Said by anyone it is music talk, so only a sure line. (pure) */
export function isSkip(text: string): boolean {
  return /^(?:(?:just|let'?s|lets) )?skip(?: it| that| this| past it| that part)?$/.test(norm(text));
}
const named = (text: string) => /^\s*(?:(?:hey|ok|okay|yo)[\s,]+)?(?:milo|mylo)\b/i.test(String(text ?? ""));

/** Short replies that are not an answer (a nod, a filler, "I don't know"). */
const NOT_AN_ANSWER = /^(?:ok|okay|k|yes|yeah|yep|yup|ya|no|nope|nah|sure|cool|alright|all right|right|so|hmm+|mm+|um+|uh+|huh|oh|ah|what|wait|thanks|thank you|got it|i see|nice|great|sounds good|i don'?t know|idk|no idea|not sure|i'?m not sure|hold on|one sec|never ?mind|good|perfect|awesome)$/;
/** Words that start a request or a question rather than an answer. */
const ASKS = /^(?:do|teach|explain|show|tell|give|go|move|skip|jump|open|look|let'?s|lets|please|can|could|would|will|help|hint|stop|start|repeat|say|read|type|fill|write|close|check|try|make|find|use|put|take|walk|break|why|how|what|where|when|which|who|is|are|was|were|does|did|should|shall|am|isn'?t|aren'?t)\b/;
/** A line cleaned for givesUp: like norm, but a leading "no" is kept ("no idea" is not "idea"). */
const giveUpNorm = (t: string) =>
  String(t ?? "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|ok|okay|yo) )?(?:milo|mylo) /, "")
    .replace(/^(?:(?:ok|okay|alright|all right|um|uh|so|oh|well) )+/, "")
    .replace(/ (?:milo)$/, "")
    .trim();
/** He gives up or can't answer yet ("I don't know", "I give up", "no clue", "not sure", "pass"): help, never a
 *  grade. (pure) */
export function givesUp(text: string): boolean {
  const t = giveUpNorm(text);
  return /^(?:(?:um|uh|honestly|sorry|man|ugh) )*(?:i (?:really |honestly |just )?(?:don'?t|do not) know(?: how(?: to do (?:it|this|that|this one))?)?|(?:i'?m |i am )?(?:really |honestly )?not (?:really |too |totally )?sure|(?:i'?ll |i )?pass|i don'?t know (?:it|that|this|the answer)|idk|dunno|no idea|i (?:have|got) no idea|no clue|i (?:have|got) no clue|i (?:have|got) nothing|i give up|i quit|give up|i'?m stuck|i am stuck|stuck|i'?m lost on this one|i (?:really )?(?:don'?t|do not) remember|i forgot|i forget|i can'?t remember|i'?m blanking|blanking|beats me|search me|no idea honestly|no clue honestly)(?: (?:honestly|really|tbh|to be honest|man|dude))?$/.test(t);
}
/** Number words a spoken answer is made of ("negative three", "two thousand eight hundred fifty", "point five"). */
const NUM_WORD = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|point|and|a|half|quarter|percent|negative|minus|dollars?|cents?)$/;
/** A stop or hush word anywhere in the line ("stop", "shh", "be quiet", "hush", "no wait", "pause"). While he waits
 *  on the answer such a line is a hush on this Mac, never an answer (W2 round 7). A word that is the lesson's own
 *  answer ("loud or quiet? Quiet") does not count. (pure) */
const STOP_WORD = /\b(?:stop|stop it|stop talking|shh+|shush|hush|quiet|be quiet|pause|shut up)\b|\bno,? wait\b/g;
/** "No wait" as a correction ("2200, no wait, 2400", "no wait, it's 2400"): what follows the LAST one, or null when
 *  there is none (W2 round 8). (pure) */
function afterNoWait(lower: string): string | null {
  let end = -1;
  for (const m of lower.matchAll(/\bno,? wait\b/g)) end = (m.index ?? 0) + m[0].length;
  return end < 0 ? null : lower.slice(end).trim();
}
/** A stop or hush word in the line that counts (W2 round 7). Not one that is the lesson's own answer, and (W2 round
 *  8) not "no wait" when an answer follows it: "no wait, it's 2400" corrects the answer, it does not stop him. Any
 *  other stop word still counts ("no wait, stop", "shh, no wait, 2400"). Exported for parse(). (pure) */
export function hasStopWord(text: string, answerKey = ""): boolean {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  const hits = t.match(STOP_WORD);
  if (!hits) return false;
  const k = String(answerKey ?? "");
  const ans = keyWords(k.includes("?") ? k.slice(k.lastIndexOf("?") + 1) : "");
  const real = hits.filter((h) => !h.split(" ").every((w) => ans.has(w)));
  if (!real.length) return false;
  if (real.every((h) => /^no,? wait$/.test(h))) {
    // (one call on the words after the last "no wait": they hold no "no wait", so this never recurses further)
    const tail = afterNoWait(String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9.' ]+/g, " ").replace(/\s+/g, " ").trim());
    if (tail && answerAfterLead(tail, answerKey)) return false;
  }
  return true;
}
/** The line asks HIM to stop ("can you be quiet?", "could you stop?") or starts with a stop word: never a question
 *  about the work. (pure) */
function asksToStop(text: string): boolean {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  return /\b(?:can|could|would|will) you (?:please |just )*(?:stop|be quiet|quiet down|hush|shush|shh+|pause|shut up)\b/.test(t) || /^(?:(?:oh|um|uh|ok|okay|so|hey|yo|please|just|milo) )*(?:stop|shh+|shush|hush|quiet|be quiet|pause|shut up)\b/.test(t);
}
/** A question about the work that has a stop word in it ("why does depreciation stop in December?", "wait, when do
 *  we stop counting days?"), not a request to him to stop. From a trusted line (typed, or "Milo, ...") it is answered
 *  as a question, while he waits too (W2 round 8). Takes the line as said, with its "?". (pure) */
export function workQuestion(text: string): boolean {
  return isQuestion(text) && !asksToStop(text);
}
/** Small words a number may be said with ("about 12", "12 i think"). */
const NUM_GLUE = /^(?:about|around|roughly|approximately|exactly|like|maybe|probably|bucks|usd)$/;
/** Filler said with a number after a lead (W2 round 8): "2400 right", "2400 or so", "4 of them", "1.71 each", "45
 *  daily", "down 6550", "a decrease of 6550", "it drops 6550", "yeah 2400", "2400 total". ("per X" / "for X" are read
 *  apart: any one word may follow them.) */
const NUM_FILLER = /^(?:yeah|yep|yup|yes|right|total|each|daily|k|up|down|drops?|dropped|decrease|decreases|increase|increases|less|of|them|or|so|far|it|an|even)$/;
/** Units an answer may carry even when his question does not use them ("12 months" to a $ question, W2 round 8).
 *  Never clock time ("two minutes", "a minute", "5 o'clock" are room talk), unless his question uses it. */
const ANSWER_UNIT = /^(?:days?|weeks?|months?|years?|quarters?|units?|items?)$/;
/** What follows a thinking lead ("hold on, ___", "wait, ___", "hmm, ___"), when it is an answer (W2 round 6; strict
 *  since round 7): the WHOLE remainder must be answer-shaped. A number in digits or words (negatives too), with only
 *  a unit his check question uses ("12 months" to "how many months...?"); a lone letter option; yes / no (or "sure")
 *  for a yes / no check question only; or a short word of the lesson's answer ("price", "SAM"). "please" is trimmed
 *  at either end, and "it's X" / "I think it's X" is X. Anything else ("door", "two minutes", "yes I'm coming", a
 *  stop word) keeps the line on this Mac. (pure) */
function answerAfterLead(rest: string, answerKey = ""): boolean {
  // ("hmm no wait it's 2400": the answer is what follows the last "no wait", W2 round 8)
  const corrected = afterNoWait(String(rest ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9.' ]+/g, " ").replace(/\s+/g, " ").trim());
  if (corrected !== null) rest = corrected;
  if (hasStopWord(rest, answerKey)) return false;
  // (a decimal, "1.71" / "2.4k", stays one number: W2 round 8)
  let r = String(rest ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/(?<=\d),(?=\d)/g, "").replace(/(?<=\d)\.(?=\d)/g, "\u0000").replace(/[^a-z0-9'\u0000 ]+/g, " ").replace(/\u0000/g, ".").replace(/\s+/g, " ").trim();
  r = r.replace(/^(?:please )+|(?: please)+$/g, "").replace(/^please$/, "").trim();
  r = r.replace(/^(?:(?:um|uh|hmm+|ok|okay|so|oh|well|please) )+/, "").replace(/^(?:the answer is |answer is |my answer is |i got |i get |i think |i guess |maybe |probably |i'?d say |i would say |i believe |my guess is )?(?:it'?s |it is |that'?s |that is |equals )?/, "").trim();
  r = r.replace(/(?: (?:i think|i guess|maybe|probably|i believe|please))+$/, "").trim();
  if (!r || isThinkingTalk(r)) return false;
  const w = r.split(" ");
  const k = String(answerKey ?? "");
  const ansPart = k.includes("?") ? k.slice(k.lastIndexOf("?") + 1) : "";
  // a number: digits or number words, with only glue and a unit his question or the lesson's answer uses
  const unit = keyWords(k);
  const isNum = (x: string) => /^\d+(?:\.\d+)?k?$/.test(x) || (NUM_WORD.test(x) && !/^(?:and|a|point|percent|negative|minus|dollars?|cents?)$/.test(x));
  // (W2 round 8: filler with the number, "2400 right", "4 of them", "a decrease of 6550", "1040 per customer", and an
  // answer's unit, "12 months")
  const okWord = (x: string, i: number) => isNum(x) || NUM_WORD.test(x) || NUM_GLUE.test(x) || NUM_FILLER.test(x) || ANSWER_UNIT.test(x) || /^(?:per|for)$/.test(x) || (i > 0 && /^(?:per|for)$/.test(w[i - 1])) || (x.length >= 3 && unit.has(x));
  if (w.some(isNum) && w.every(okWord)) return true;
  // a lone letter option ("b", "option b")
  if (/^(?:(?:option|letter|choice) )?[a-h]$/.test(r)) return true;
  // yes / no, only to a yes / no check question
  if (yesNoCheck(k) && /^(?:yes|yeah|yep|yup|sure|no|nope|nah)$/.test(r)) return true;
  // a short word of the lesson's answer ("hold on, price" to "...? Price"): every word is the answer's own
  if (w.length <= 3 && ansPart.trim()) {
    const kw = keyWords(ansPart);
    if (w.some((x) => x.length >= 2 && kw.has(x)) && w.every((x) => kw.has(x) || /^(?:the|a|an)$/.test(x))) return true;
  }
  return false;
}
/** A line that starts with a thinking lead ("wait", "hold on", "hang on", "hold up", "hmm", "oh wait", "hold on
 *  please"), read while he waits on the answer (W2 round 7):
 *  "stop"   = a stop or hush word anywhere in it ("wait, shh", "hold on, be quiet", "oh wait, no stop"): a hush.
 *  "answer" = the rest is strictly answer-shaped (answerAfterLead): it may go to the grader.
 *  "hush"   = "wait" / "hold on" + 3 words at most that are not an answer ("wait, door", "wait, two minutes"), or a
 *             few words of plain room talk after any lead ("hmm, pizza's here", "hold on, yes I'm coming"): a hush on
 *             this Mac (as a short "wait ..." line always was).
 *  null     = no lead, a bare lead, or anything else (a question, a request, talk about the work): the usual checks.
 *  (pure) */
export function afterLead(text: string, answerKey = ""): "stop" | "answer" | "hush" | null {
  const raw = String(text ?? "").trim();
  const t = raw.toLowerCase().replace(/[’‘]/g, "'").replace(/(?<=\d),(?=\d)/g, "").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  const m = t.match(/^(?:(?:oh|um+|uh+|ok|okay|so|well|please) )*(?:(?:wait|hold on|hang on|hold up|hm+|let me think|let me see|one sec|one second|give me a sec|give me a second|just a sec|just a second|not yet)(?: please)*(?: |$))+/);
  if (!m) return null;
  const rest = t.slice(m[0].length).trim();
  if (hasStopWord(t, answerKey)) return "stop";
  if (!rest) return null;
  if (answerAfterLead(rest, answerKey)) return "answer";
  const pause = /\b(?:wait|hold on|hang on|hold up)\b/.test(m[0]);
  if (pause && raw.split(/\s+/).length <= 3) return "hush";
  // (a few words of plain room talk after any lead, "wait, yes I'm coming", "hold on, my mom is calling", "hmm, door":
  // a hush too. Never a question, a request, a control, giving up, or talk about the work: those go the usual way)
  const work = /\b(?:part|step|answer|problem|question|explain|hint|help|formula|number|times|divided|plus|minus|multiply|divide|subtract|add|percent|dollars?|wrong|correct|mean|get it|understand|confused|lost|again)\b/;
  const digits = /\d/.test(rest.replace(/\d+ (?:more )?(?:minutes?|mins?|seconds?|secs?|hours?|o'?clock)\b/g, ""));
  const plain = rest.split(" ").length <= 5 && !digits && !work.test(rest) && !ASKS.test(rest) && !isQuestion(raw) && !isQuestion(rest) && !isReexplain(rest) && !isDoIt(rest) && !asksForAnswer(rest) && !isResume(rest) && !givesUp(rest) && !parseLessonNav(rest, {});
  return plain ? "hush" : null;
}
/** "just tell me" / "ok just tell me" / "just give me it" / "please just tell me" / "tell me already": asking for the
 *  answer with no other word (W2 round 6). Said over him with no name it never leaves this Mac and never does the
 *  part (W2 round 7): only typed or "Milo, ..." does. (pure) */
export function isBareTellMe(text: string): boolean {
  return /^(?:just )?(?:tell|give) me(?: it| that| already)?$|^tell me already$/.test(norm(text));
}
/** A line that asks for the answer itself ("just give me the answer", "just tell me", "what's the answer"): with no
 *  name it never reveals it (W2 round 7). (pure) */
export function asksForAnswer(text: string): boolean {
  return isBareTellMe(text) || /\b(?:give|tell|show) me the answer\b|\bjust the answer\b|\bwhat'?s the answer\b/.test(norm(text));
}
/** "can I get a hint", "could I have a hint", "give me a hint", "I need a clue": asks for a hint (W2 round 9). (pure) */
export function asksForHint(text: string): boolean {
  const t = norm(text);
  return /\b(?:hints?|clues?)\b/.test(t) && /\b(?:can|could|may|might|give|get|have|need|want|got|any|another|one more|a little)\b/.test(t);
}
/** Talk that is never an answer, whatever was asked: thinking, stalling, giving up, sorry, thanks, room talk. (pure) */
function neverAnswer(lower: string, answerKey = ""): boolean {
  const t = lower.replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (givesUp(t)) return true;
  // (a thinking lead with an answer after it is the answer: "hold on, 2850", W2 round 5; "hold on, twelve", "let me
  // think, price", "hold on, b", W2 round 6)
  // (W2 round 7: a bare "wait" / "hold up" / "hmm" is a lead too, so "wait, door" / "hmm, shh" get the same strict
  // check on what follows)
  const think = t.match(/^(?:(?:hold on|hang on|hold up|wait|uh|um|hm+|ok|okay|so|oh) )*(?:let me (?:think|see|check|look|figure|work|try|do)|let me think about it|i'?m (?:still )?(?:thinking|working|figuring|trying|not ready|not done|getting there)|i am (?:still )?(?:thinking|working)|(?:still )?(?:thinking|working on it|working it out|figuring it out)|give me (?:a )?(?:sec|second|minute|moment|bit)|just a (?:sec|second|minute|moment)|one (?:sec|second|moment|minute)|not yet|almost|hold on|hang on|hold up|wait|hm+)\b/);
  if (think && !answerAfterLead(t.slice(think[0].length), answerKey)) return true;
  if (/^(?:sorry|pardon|excuse me|my bad)\b|\b(?:thanks|thank you|thx|ty)\b|\bmakes sense\b|^i think so$|^i guess so$|^brb$|^be right back\b/.test(t)) return true;
  // (asks about his voice: "louder", "speak up")
  if (/^(?:louder|quieter|softer|speak up|talk louder|turn (?:it )?(?:up|down)|volume (?:up|down)|i can'?t hear you|can'?t hear you)$/.test(t)) return true;
  return false;
}
/** Room talk (W2 round 3): a name called across the room ("Jessica"), or the time and plans ("it's 5 o'clock",
 *  "pizza tonight"). Never a candidate answer, with a digit or without. (pure) */
const NAME_CALLS = new Set("jessica jess sarah emily emma olivia ava sophia mia abigail ashley hannah lauren megan rachel samantha alexis kayla brianna chloe natalie zoe ella anna isabella amanda nicole stephanie jennifer michelle kelly brittany tyler jacob michael matthew joshua christopher andrew daniel ethan joseph ryan nicholas anthony david james john robert william logan noah liam mason jayden aiden lucas caleb nathan brandon justin kevin jason eric adam alex sam ben jake josh chris matt mike nick dan tom tim zach kyle sean cody evan connor luke owen hunter mom mommy mama dad daddy papa bro dude sis grandma grandpa babe".split(" "));
function roomTalk(lower: string, keyText = ""): boolean {
  const t = lower.replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (roomReply(t, keyText)) return true;
  if (/\b(?:o'?clock|tonight|tomorrow|yesterday|this weekend|later today|for dinner|for lunch)\b/.test(t)) return true;
  const w = t.replace(/^(?:hey|yo|hi|oh|um|uh) /, "").replace(/ (?:stop|wait|hold on|come here|one sec|one second|hi|hey)$/, "").split(" ");
  if (w.length !== 1) return false;
  const name = w[0].replace(/'s$/, "");
  // (W2 round 4: a word in his check question, the lesson's answer or the problem is never a name: "SAM" answers
  // "TAM, SAM, or SOM?")
  return NAME_CALLS.has(name) && !keyWords(keyText).has(name);
}
/** Everyday words said across a room (W2 round 8): "door", "pizza", "hello", "my phone". */
const ROOM_WORDS = new Set("door doorbell pizza food dinner lunch breakfast snack snacks coffee water hello hi hey hiya bye goodbye coming phone charger dog cat keys car uber ride package delivery mail roommate shower bathroom laundry upstairs downstairs outside busy later".split(" "));
/** Words that carry nothing in a room line ("the door", "my phone", "pizza's here"). */
const ROOM_GLUE = /^(?:the|a|an|my|our|your|oh|um|uh|hey|yo|ok|okay|so|is|are|here|there|at|it's|its|that's|please|lol|haha|lmao)$/;
/** Whole room phrases ("turn that down", "copy that", "come in", "I'm coming"). */
const ROOM_PHRASE = /^(?:turn (?:that|it|this|the (?:music|tv|volume|sound)) (?:down|up|off)|shut the door|close the door|come in|come on in|come here|on my way|be right there|be there soon|in a minute|ten four|roger that|who is it|who'?s there|what'?s for dinner|i'?m coming|leave me alone|not now|i'?m busy|hey|yo|hi|hiya|sup|what'?s up|hey there|(?:i'?m |i am |(?:she|he|mom|dad)'?s )?on the phone|feed the (?:cat|dog|fish)|(?:dinner|lunch|breakfast|food|pizza)(?:'s| is) (?:ready|here)|where'?s my (?:charger|phone|keys|wallet|bag|backpack|headphones|airpods)|where are my (?:keys|headphones|airpods)|(?:go |can you )?(?:check|get) the (?:mail|door))$/;
/** A whole room phrase, with a filler or a yes / no around it ("so, dinner's ready", "oh, hey?", "yeah, on the phone
 *  lol", "ok feed the cat please": W2 round 9). (pure) */
function roomPhrase(t: string): boolean {
  if (ROOM_PHRASE.test(t)) return true;
  const core = t.replace(/^(?:(?:so|ok|okay|um+|uh+|oh|well|hey|yo|hm+|actually|honestly|dude|bro|yes|yeah|yep|yup|no|nope|nah) )+/, "").replace(/(?: (?:please|now|lol|haha|again))+$/, "");
  return !!core && ROOM_PHRASE.test(core);
}
/** The words after "yes" / "no" that still leave it a plain yes or no ("yes I think", "yes it does", "yes please"). */
const YES_HEDGE = /^(?:i|i'?m|it|it'?s|is|does|do|did|think|guess|believe|so|please|sure|definitely|totally|probably|maybe|that|that'?s|right|correct|the|a|an|you|bet|yes|yeah)$/;
/** A short reply that is room talk, never an answer (W2 round 8): only everyday room words ("door", "pizza",
 *  "hello", "um, pizza"), a room phrase ("turn that down"), "copy" ("copy that"), or "yes" / "no" + words that are
 *  not his question's, the lesson's answer's or the problem's ("yes I'm coming", "no I'm good"). A word of his
 *  question, the lesson's answer or the problem is never room talk ("coffee" to the coffee cart problem). (pure) */
export function roomReply(text: string, keyText = ""): boolean {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || /\d/.test(t) || givesUp(t)) return false; // ("no idea", "no clue": he gives up, help comes)
  const key = keyWords(keyText);
  // ("copy that", "copy my notes", "I'll copy it later": room talk. When the lesson's answer is "copy", only a line of
  // the answer's own words is not: "copy", "the copy", "ad copy". W2 round 9)
  if (/\bcopy\b/.test(t) && (!key.has("copy") || t.split(" ").some((w) => w !== "copy" && !ROOM_GLUE.test(w) && !key.has(w)))) return true;
  if (roomPhrase(t)) return true;
  const words = t.split(" ").map((w) => w.replace(/'s$/, ""));
  const content = words.filter((w) => !ROOM_GLUE.test(w));
  if (content.length && content.every((w) => ROOM_WORDS.has(w) || NAME_CALLS.has(w)) && !content.some((w) => key.has(w))) return true;
  const yx = t.match(/^(?:yes|yeah|yep|yup|no|nope|nah),? (.+)$/);
  if (yx) {
    const rest = yx[1].split(" ").map((w) => w.replace(/'s$/, "")).filter((w) => !YES_HEDGE.test(w));
    if (rest.length && !rest.some((w) => key.has(w) || NUM_WORD.test(w))) return true;
  }
  return false;
}
/** "no, it loses money" / "yes the margin drops" to his yes / no check question: a yes or no and then a reason that is
 *  not plain room talk about the speaker or someone called ("yes I'm coming", "no I'm good", "yes mom", "no, the
 *  door"). (pure) */
function yesNoWithReason(text: string, answerKey: string): boolean {
  if (!yesNoCheck(answerKey)) return false;
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  const yx = t.match(/^(?:yes|yeah|yep|yup|no|nope|nah) (.+)$/);
  if (!yx) return false;
  const rest = yx[1];
  if (/^(?:i|i'm|im|i am|i'll|i've|i'd|me|my|we|we're|we'll|our|ok|okay|thanks|thank you|please|sorry|not now|in a)\b/.test(rest) || roomPhrase(rest)) return false;
  const content = rest.split(" ").map((w) => w.replace(/'s$/, "")).filter((w) => !ROOM_GLUE.test(w));
  return content.length > 0 && !content.every((w) => ROOM_WORDS.has(w) || NAME_CALLS.has(w));
}
/** The words of his check question, the lesson's answer and the problem, lower case. */
function keyWords(keyText: string): Set<string> {
  return new Set(String(keyText ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z' ]+/g, " ").split(" ").filter(Boolean));
}
/** Is his check question a yes / no one ("does a lower churn rate raise CLV? Yes")? Its answer is yes or no, or it
 *  starts like one ("does", "is", "can"...). (pure) */
export function yesNoCheck(answerKey: string): boolean {
  const k = String(answerKey ?? "").trim();
  if (!k) return false;
  const q = k.includes("?") ? k.slice(0, k.lastIndexOf("?")) : k;
  const ans = k.includes("?") ? k.slice(k.lastIndexOf("?") + 1) : "";
  if (/^\s*(?:yes|no)\b/i.test(ans)) return true;
  const last = q.split(/[.!:;]\s+/).pop() ?? q;
  return /^\s*(?:so,? |and |now,? |then,? )?(?:does|do|did|is|are|was|were|can|could|will|would|should|has|have|had)\b/i.test(last);
}
/** The lesson's answer is a word the line names ("WHERE", "where clause", "it's WHERE" to "which SQL clause...?
 *  WHERE"): the word is the lesson's answer (after his question) or printed in capitals in his question or the
 *  problem. Then a word that would start a question ("where") is the answer itself. (pure) */
function keywordAnswer(lower: string, key: { answerKey?: string; problemText?: string }): string | null {
  const t = lower.replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
  const m = t.match(/^(?:(?:it'?s|it is|that'?s|i think it'?s|the)\s+)?(?:the\s+)?([a-z]+)(?:\s+(?:clause|keyword|statement|command|one))?$/);
  if (!m) return null;
  const w = m[1];
  // (only a word that would otherwise start a question or a request: anything else takes the usual road)
  if (!ASKS.test(w) || isStop(w) || isResume(w) || parseLessonNav(w, {})) return null;
  const k = String(key.answerKey ?? "");
  const ans = k.includes("?") ? k.slice(k.lastIndexOf("?") + 1) : "";
  const inAnswer = keyWords(ans).has(w);
  const caps = new RegExp(`\\b${w.toUpperCase()}\\b`).test(`${k} ${key.problemText ?? ""}`) && w.length >= 2;
  return inAnswer || caps ? w : null;
}
/** A real signal that a line answers his check question (W2 round 2): a number (digits or words), a letter or
 *  option, "the second one", true / false, or a word from his question, the lesson's answer or the problem. */
function hasSignal(ans: string, key: string): boolean {
  const a = ans.toLowerCase();
  if (/\d/.test(a)) return true;
  const words = a.replace(/[^a-z' ]+/g, " ").split(" ").filter(Boolean);
  const NUMW = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|point|half|quarter|percent|negative|minus)$/;
  if (words.some((w) => NUMW.test(w))) return true;
  if (/^(?:(?:option|letter|choice|answer) )?[a-h]$/.test(a.trim())) return true;
  if (/^(?:the )?(?:first|second|third|fourth|fifth|last|top|bottom|middle)(?: one| option| choice| answer)?$/.test(a.trim())) return true;
  if (/^(?:true|false)$/.test(a.trim())) return true;
  const known = new Set(key.toLowerCase().replace(/[^a-z' ]+/g, " ").split(" ").filter((w) => w.length >= 3));
  const STOP = /^(?:the|and|for|but|not|you|your|this|that|with|what|was|are|its|it's|from|have|has|had|his|her|they|them|then|than|there|their|just|like|get|got|out|all|any|can|now|one|how|why|who|did|does|much|many|more|most|less|some|each|every|should|would|could|will|been|into|over|about|after|before|when|where|which|while|make|made|give|take|use)$/;
  return words.some((w) => w.length >= 3 && !STOP.test(w) && known.has(w));
}
/** The student's answer to his check question, as said ("mafic", "point six nine", "the second one", "C",
 *  "I got 0.69"), or null when the line is not one: a question ("is it mafic?"), a control ("part c", "next",
 *  "explain it differently"), a nod, a request, another problem, or talk that is never an answer ("let me think",
 *  "sorry", "I give up", "thanks") or room talk ("Jessica", "pizza tonight", "it's 5 o'clock"). Only asked while he
 *  waits on that question. With `key` (his check question and the lesson's answer, plus the problem's text): a real
 *  signal (hasSignal), or any other short reply of 4 words at most ("SUMIF", "slippery slope", "yes"), is a
 *  candidate for the grader, which decides what is an answer (W2 round 3). "2850?" is an answer; "is it 2850?" asks.
 *  Without a key, any short reply as before. (pure) */
export function spokenAnswer(raw: string, key: { answerKey?: string; problemText?: string; trusted?: boolean } = {}): string | null {
  let said = String(raw ?? "").trim();
  if (!said) return null;
  // ("2200, no wait, 2400" / "no wait, it's 2400": a correction, the answer is what follows the last "no wait", W2
  // round 8. Only an answer-shaped one; anything else after it keeps the stop word, below.)
  {
    let end = -1;
    for (const m of said.matchAll(/\bno[\s,]*wait\b[\s,.!:;-]*/gi)) end = (m.index ?? 0) + m[0].length;
    const tail = end < 0 ? "" : said.slice(end).trim();
    if (tail && !hasStopWord(said, key.answerKey) && answerAfterLead(tail, key.answerKey)) return spokenAnswer(tail, key);
  }
  if (/\?\s*$/.test(said)) {
    // "2850?" is an answer said unsure; "is it 2850?" asks (W2 round 3). Only a short line, never one that asks.
    said = said.replace(/[?\s]+$/, "");
    if (!said || isQuestion(said) || said.split(/\s+/).length > 4) return null;
  }
  const text = said.replace(/[.!]+$/, "").trim();
  const lower = text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  // (W2 round 4: "WHERE" / "where clause" / "it's WHERE" when WHERE is the lesson's answer word: the answer, not a
  // question. "where is that?" still asks.)
  if (lower && String(key.answerKey ?? "").trim() && keywordAnswer(lower, key) !== null) return text;
  if (!lower || isQuestion(text) || isStop(text) || isResume(text) || isReexplain(text) || isDoIt(text) || parseLessonNav(text, {})) return null;
  // (W2 round 7: a stop or hush word anywhere, "hmm, shh" / "oh wait, no stop", is a hush, never an answer; and a
  // request for the answer, "just tell me bro", is never one either)
  if (hasStopWord(lower, key.answerKey)) return null;
  if (/^(?:(?:just|please|ok|okay|so|now|come on|bro|dude) )*(?:tell|give|show) me\b(?! (?:a |one )?(?:sec|second|minute|moment|bit)\b)/.test(lower.replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim())) return null;
  // ("can I get a hint", "could I get a hint": asks for a hint, never an answer, W2 round 9)
  if (asksForHint(lower)) return null;
  // ("lol", "that's crazy", "wow": a reaction, never an answer, W2 round 5)
  if (reactionTalk(lower, `${key.answerKey ?? ""} ${key.problemText ?? ""}`, yesNoCheck(key.answerKey ?? ""))) return null;
  if (/\b(?:problem|question|exercise|next|previous|another)\b/.test(lower) || askedNumbers(text)) return null; // ("now 77", "and 77": another problem asked for)
  const keyed = !!String(key.answerKey ?? "").trim();
  // ("sure" answers a yes / no check question, W2 round 4; to any other it is a nod)
  const YES_NO = yesNoCheck(key.answerKey ?? "") ? /^(?:yes|yeah|yep|yup|sure|no|nope|nah)$/ : /^(?:yes|yeah|yep|yup|no|nope|nah)$/;
  const keyText = `${key.answerKey ?? ""} ${key.problemText ?? ""}`;
  // "slower" may BE the answer ("faster or slower?"): with a key, only when his question or the problem has the word
  if (talkSpeedAsked(lower) !== null && !(isBareSpeed(lower) && (!keyed || hasSignal(lower.replace(/^too /, ""), keyText)))) return null;
  // "the answer is 42 because…" / "I got 0.69": what comes after it, whatever the length (as before)
  const strong = lower.match(/(?:the answer is|answer is|my answer is|i got|i get)\s+(.+)/);
  if (strong && !neverAnswer(strong[1], key.answerKey)) return text.slice(text.length - strong[1].length).trim();
  // (W2 round 9: a trusted line, typed or "Milo, ...", never goes through the room-talk check: it is the student's)
  const room = (x: string) => !key.trusted && roomTalk(x, keyText);
  if (neverAnswer(lower, key.answerKey) || room(lower)) return null;
  if (/\bpart\b/.test(lower)) return null; // ("part c" moves; "I got 4500 for part d" above still answers)
  // (W2 round 5: "I'd say 2850", "I believe it's 2,850", "hold on, 2850": the answer after the lead; round 6: "let me
  // think, price", "one sec, twelve", "not yet, twelve")
  const body = lower.replace(/^(?:(?:so|ok|okay|um|uh|well|yeah|hmm|alright|oh|milo|i think|i guess|maybe|probably|i'?d say|i would say|i believe|i reckon|i'?m guessing|i'?d guess|my guess is|i'?m thinking|(?:wait|hold on|hang on|hold up)(?:,? please)?|let me (?:think|see)|one (?:sec|second)|give me (?:a )?(?:sec|second)|just a (?:sec|second)|not yet),? )*/, "");
  const weak = body.match(/^(?:it'?s|it is|that'?s|that is|equals)\s+(.+)/);
  const ans = weak ? weak[1] : body;
  // (a reaction after a lead is still a reaction: "wait, lol", "hmm, that's crazy", W2 round 6)
  if (ans !== lower && reactionTalk(ans, keyText, yesNoCheck(key.answerKey ?? ""))) return null;
  // (with his question known, a bare yes or no goes to the grader: "does a lower churn rate raise CLV?")
  if (!ans || (NOT_AN_ANSWER.test(ans) && !(keyed && YES_NO.test(ans))) || ASKS.test(ans) || neverAnswer(ans, key.answerKey) || room(ans)) return null;
  // room talk about himself or someone else ("I hate accounting", "my mom's calling", "we're getting pizza")
  if (!weak && /^(?:i|i'm|im|i've|i'll|i'd|me|my|mine|we|we're|you|you're|he|she|they|mom|mom's|dad|dad's|bro|dude)\b/.test(ans)) return null;
  // (a longer line is talk, not an answer; but a number said in words is one answer however long it is: "three
  // hundred thirty one thousand nine hundred seventy seven", W2 round 9)
  if (ans.split(" ").length > 7 && !ans.split(" ").every((x) => NUM_WORD.test(x))) return null;
  // With his question known: a real signal, or a short reply (4 words at most) that is not never-answer talk or room
  // talk. It goes to the grader, and the AI judge decides; it may say it was not an answer (not_an_answer), and then
  // nothing is graded (W2 round 3: "SUMIF", "slippery slope", "felsic" are real wrong answers in words).
  if (keyed && !hasSignal(ans, keyText) && ans.split(" ").length > 4) return null;
  return text.slice(text.length - ans.length).trim();
}

const multi = (st: LessonState) => st.plan.parts.length > 1;
/** A move, checked against the lesson: one that can't be made is said, never guessed and never a question. */
function move(st: LessonState, nav: Nav): LessonDo {
  const mv = navMove(st.plan, st.cur, nav);
  return "go" in mv ? { do: "nav", nav } : { do: "say", say: mv.say };
}

/** Thinking talk while he waits on the answer: "let me think", "hmm", "okay", "one sec", "hmm, let me think", and
 *  "wait" / "hold on" (W2 round 5: while he waits on the answer they are the student thinking, never a stop). A whole
 *  line of it and nothing else (W2 round 4). A line with a digit in it ("Um, 2850", "okay 2,850") is never thinking
 *  talk: it is the answer (W2 round 5); a number in words is not a piece of thinking talk either ("hmm, twelve"). (pure) */
export function isThinkingTalk(text: string): boolean {
  if (/\d/.test(String(text ?? ""))) return false;
  // ("please" at either end is trimmed, as isStop and the Mac's command check do: "hold on please", W2 round 6)
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:please )+/, "").replace(/(?: please)+$/, "");
  if (!t || t === "please") return false;
  const BIT = String.raw`(?:hm+|mm+|um+|uh+|er+|okay|ok|alright|all right|so|well|oh|let me think|let me see|let me think about it|let me figure it out|let me work it out|one sec|one second|one moment|a sec|a second|just a sec|just a second|give me a sec|give me a second|give me a minute|thinking|i'?m thinking|still thinking|i'?m still thinking|i'?m working on it|working on it|wait|hold on|hang on|hold up|let me check|let me check that|let me do the math|let me do the maths|let me calculate|let me calculate it|let me count|let me try|let me look|let me figure this out|let me work this out|let me think about that|let me see here|one minute|just a minute|give me a moment|give me one sec|give me one second|not yet|not ready yet|i'?m not ready)`;
  return new RegExp(`^${BIT}(?: ${BIT})*$`).test(t);
}
/** Reaction phrases that could, in some lesson, be the answer itself ("a little or a lot? A lot", W2 round 6). */
const REACTION_PHRASES = ["a lot of money", "a lot of work", "a lot", "so much", "messed up"];
/** Words a reaction is made of that could, in some lesson, be the answer itself ("wild" type, "cool" slowly). */
const REACTION_ADJ = "crazy wild cool insane nuts funny weird interesting awesome amazing neat sick dope hilarious great nice lit fire wack whack cursed dumb hard difficult confusing annoying boring tough".split(" ");
/** A reaction or small talk, never an answer (W2 round 5): "lol", "haha", "wow", "that's crazy", "that's so cool",
 *  "omg", "bruh", "this is hard". A whole line of it. An adjective his check question, the lesson's answer or the
 *  problem uses is never taken for one ("wild" can answer a question about wild type). yesNo: his check question is a
 *  yes / no one, so "no way" and "for real" may answer it. (pure) */
export function reactionTalk(text: string, keyText = "", yesNo = false): boolean {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || /\d/.test(String(text ?? ""))) return false;
  const LEAD = String.raw`(?:oh|ah|aw|aww+|man|dude|bro|yo|ok|okay|um|uh|wow|omg|haha+|lol|ugh+|wait|hm+|hold on|hang on|well|so)`; // ("wait, lol", W2 round 6; "so, that's a lot", round 7)
  const ADJ = String.raw`(?:crazy|wild|cool|insane|nuts|funny|weird|interesting|awesome|amazing|neat|sick|dope|hilarious|great|nice|lit|fire|wack|whack|cursed|messed up|dumb|wild man|crazy man)`;
  const MOOD = String.raw`(?:hard|difficult|confusing|annoying|boring|tough|a lot|so much)`;
  const SUBJ = String.raw`(?:this|that|it|math|accounting|marketing|finance|economics|stats|statistics|this class|this problem|this one|homework|school)`;
  const VERY = String.raw`(?:so |really |pretty |kinda |kind of |super |actually |lowkey |honestly |too )*`;
  const ODD = yesNo ? "" : String.raw`|no way|for real|fr|seriously|no shot`;
  const CORE = String.raw`(?:lo+l+|lmf?ao+|rofl|ha(?:ha)+h?|hah|ha(?: ha)+|he(?:he)+|wo+w+|whoa+|woah+|o+h+|omg|oh my god|oh my gosh|oh my|omfg|bru+h+|bro+|dude|damn|dang|geez|jeez|yikes|oo+f|ugh+|ew+|sheesh|holy (?:cow|crap|moly|smokes)|what the heck|wtf|cringe${ODD}|that'?s ${VERY}${ADJ}|that is ${VERY}${ADJ}|(?:so|really|pretty|super|kinda) ${ADJ}|${ADJ}|that'?s (?:a lot|so much|a lot of money|a lot of work)|${SUBJ} (?:is|was|'s) ${VERY}${MOOD}|${SUBJ}'s ${VERY}${MOOD}|ugh+ ${SUBJ})`;
  const TAIL = String.raw`(?:lol|haha+|man|dude|bro|tho|though|honestly|ngl|okay|ok|what)`;
  if (!new RegExp(`^(?:${LEAD} )*${CORE}(?: ${TAIL})*$`).test(t)) return false;
  // (an adjective of his question, the lesson's answer or the problem: it may be the answer)
  const keyLine = String(keyText ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
  const key = new Set(keyLine.split(" ").filter(Boolean));
  if (t.split(" ").some((w) => REACTION_ADJ.includes(w) && key.has(w))) return false;
  // (a whole reaction phrase the key uses, W2 round 6: "that's a lot" when the answer is "a lot")
  return !REACTION_PHRASES.some((p) => ` ${t} `.includes(` ${p} `) && ` ${keyLine} `.includes(` ${p} `));
}

/** What a line surely means, decided on this Mac with no AI. null = the wording needs the router.
 *  (The same parsers the app has always used for exact controls; this is only the one place they are asked.) */
export function decideOnMac(text: string, st: LessonState, trusted = false): LessonDo | null {
  // thinking talk while his check question waits: nothing at all, no router (W2 round 4: "one sec" here is the
  // student thinking, not a stop; not waiting, it still stops)
  if (st.awaitingAnswer && isThinkingTalk(text)) return { do: "none" };
  // a reaction while he waits ("lol", "that's crazy", "wow"): nothing at all either, never the checking flow and never
  // the router (W2 round 5)
  if (st.awaitingAnswer && reactionTalk(text, `${st.answerKey ?? ""} ${st.problemText ?? ""}`, yesNoCheck(st.answerKey ?? ""))) return { do: "none" };
  if (isStop(text)) return { do: "stop" };
  // (W2 round 7: a lead and then a stop or hush word, "hold on, stop" / "wait, be quiet" / "hmm, shh", is a stop; and
  // while he waits on the answer, "wait" / "hold on" + a few words that are not an answer, "wait, door", is nothing)
  const lead = afterLead(text, st.answerKey ?? "");
  // (W2 round 8: a question about the work from a TRUSTED line, "Milo, wait, why does depreciation stop in
  // December?", is answered, waiting or not. Checked before any stop.)
  const askedSure = trusted && workQuestion(text);
  // (not waiting, a question with a stop word in it, "wait, why do we stop at part b?", still goes the usual way)
  if (lead === "stop" && !askedSure && (st.awaitingAnswer || !isQuestion(text))) return { do: "stop" };
  if (st.awaitingAnswer && lead === "hush") return { do: "none" };
  // (W2 round 8: while he waits, a stop or hush word with NO lead stops him here too, with no router call: "can you
  // be quiet", "shh I'm on the phone", "just stop", and a no-name question with one in it, "why does depreciation stop
  // in December?". Only a trusted question about the work goes on.)
  if (st.awaitingAnswer && !askedSure && hasStopWord(text, st.answerKey ?? "")) return { do: "stop" };
  // (W2 round 8: room talk with no name while he waits, "door", "hello", "turn that down", "yes I'm coming": nothing
  // at all, on this Mac. Never graded, never the router)
  // (W2 round 9: but a yes or no with a reason to his yes / no question, "no, it loses money", may be the answer: it is
  // never dropped in silence. He asks for it with his name, on this Mac.)
  if (st.awaitingAnswer && !trusted && roomReply(text, `${st.answerKey ?? ""} ${st.problemText ?? ""}`)) return yesNoWithReason(text, st.answerKey ?? "") ? { do: "say", say: ANSWER_NEEDS_NAME } : { do: "none" };
  if (isReexplain(text)) return { do: "explain_again" };
  // "I don't know" / "I give up" while his check question waits: help (a new explanation), never a grade (W2 round 2)
  if (st.awaitingAnswer && givesUp(text)) return { do: "explain_again" };
  // (only whole-line controls: "next", "go back to a". A line that merely mentions a part is not one.)
  const nav = multi(st) ? parseLessonNav(text, { waiting: st.waiting }) : null;
  if (nav) return move(st, nav);
  if (isResume(text)) return st.canResume ? { do: "resume" } : st.waiting ? move(st, { kind: "next" }) : { do: "say", say: NOTHING_TO_RESUME };
  // (W2, Dec 12: these needed the router; with it slow or down he said "Sorry, I missed that". Only from a sure line:
  // "start over" and "skip it" are everyday talk near a mic.)
  if ((trusted || named(text)) && isStartOver(text)) return move(st, multi(st) ? { kind: "part", label: st.plan.parts[0].label, only: false } : { kind: "repeat" });
  if (trusted && multi(st) && !st.waiting && isSkip(text)) return move(st, { kind: "next" });
  return null;
}

/** The one decision. `route` = the router's answer for this line (null = none came). */
export function decideLesson(text: string, st: LessonState, route: RouteSeen, how: How): LessonDo {
  const local = decideOnMac(text, st, how.trusted);
  if (local) return local;
  const question = isQuestion(text);
  // his check question is pending: a short reply with a real signal is the answer (W2, Dec 12: "mafic", "point six
  // nine", "C" went to chat as questions; the router has no "answer"). Checked before the jump check, as parse()
  // does: "3 and 5" said back to his question is the answer, never another problem. ("what about problem 39" is
  // never an answer: it names a problem.)
  if (st.awaitingAnswer) {
    const ans = spokenAnswer(text, { answerKey: st.answerKey, problemText: st.problemText, trusted: how.trusted });
    if (ans !== null) return { do: "answer", text: ans };
  }
  const other = otherProblem(text, st.plan, st.problemText, st.workedText) !== null;
  // numbers with no request ("3 and 5", "2 or 3", "what about 670" after he worked out 670): about this lesson
  const nums = !other && numberTalk(text);
  const doIt = (label: string): LessonDo => {
    if (!how.trusted && !how.fromText) return { do: "say", say: DO_NEEDS_NAME };
    // (W2 round 7: with no name, a line that asks for the answer itself, "just tell me" / "just give me the answer",
    // never does the part, even from text he already has: doing it shows the answer. Nor does any no-name "do it"
    // while he waits on the answer to his check question. Typed or "Milo, ..." still does.)
    if (!how.trusted && (asksForAnswer(text) || st.awaitingAnswer)) return { do: "say", say: DO_NEEDS_NAME };
    const at = label ? partIndex(st.plan, label.toUpperCase()) : -1;
    if (label && at < 0) return move(st, { kind: "part", label: label.toUpperCase(), only: false }); // (no such part: he says which parts there are)
    return { do: "do_it", part: at >= 0 ? st.plan.parts[at].label : "" };
  };
  const partOf = (raw: string | undefined) => {
    const nav = raw ? parseLessonNav(`part ${String(raw).trim().replace(/^part\s+/i, "")}`, {}) : null;
    return nav?.kind === "part" ? nav.label : "";
  };

  // ---- the router did not answer: decide here, safely. Never a move from a guess, never a new look. ----
  if (!route) {
    if (other) return { do: "leave" };
    if (question || nums) return { do: "question" };
    if (isDoIt(text)) return doIt(samePart(text, st.plan)?.label ?? "");
    const p = samePart(text, st.plan); // ("teach me part a": exact, read on the Mac)
    if (p) return move(st, { kind: "part", label: p.label, only: p.only });
    if (sameProblemAgain(text, st.plan)) return move(st, multi(st) ? { kind: "part", label: st.plan.parts[0].label, only: false } : { kind: "repeat" });
    return { do: "say", say: MISSED }; // (not a guess: he asks, and the lesson stays as it is)
  }

  // ---- the router says it is about the lesson: its pick, held to the rules ----
  if (route.kind === "lesson") {
    // another problem named ("what about problem 39?", "what about 2 and 3"): not this lesson, whatever the router
    // called it (W2, Dec 12: it was answered as a question about the open problem)
    if (other) return { do: "leave" };
    const a = String(route.lesson_action ?? "question");
    if (a === "stop") return isQuestion(text) ? { do: "question" } : { do: "stop" };
    if (a === "explain_again") return { do: "explain_again" };
    // ("do part b for me" is never a move to part B that keeps teaching: Dec 7, said twice)
    if (!question && isDoIt(text) && a !== "explain_again") return doIt(partOf(route.part) || (samePart(text, st.plan)?.label ?? ""));
    if (a === "do_it") return question ? { do: "question" } : doIt(partOf(route.part) || (samePart(text, st.plan)?.label ?? ""));
    if (a === "next" || a === "back" || a === "repeat" || a === "part" || a === "restart") {
      if (question) return { do: "question" }; // RULE 1: the AI may not turn a question into a move
      if (a === "part") {
        const label = partOf(route.part);
        return label ? move(st, { kind: "part", label, only: /\b(?:just|only)\b/.test(norm(text)) }) : { do: "question" };
      }
      if (a === "restart") return move(st, multi(st) ? { kind: "part", label: st.plan.parts[0].label, only: false } : { kind: "repeat" });
      return move(st, { kind: a });
    }
    return { do: "question" };
  }

  // ---- the router says it is something else ----
  // (only the roads that could swallow a line about the lesson are second-guessed; research, a task, classes,
  // close, move... are the student's own business and go their usual way)
  const soft = ["chat", "look", "screen_question", "in_app", "kit", "ask"].includes(route.kind);
  if (other || !soft) return { do: "leave" };
  // RULE 2: a question about the lesson never leaves it (a new look, the chat log, another app)
  if (question || nums) return { do: "question" };
  const p = samePart(text, st.plan);
  const again = sameProblemAgain(text, st.plan);
  if (isDoIt(text) || (route.kind === "look" && route.mode === "do" && (p || again))) return doIt(p?.label ?? "");
  // a look at THIS problem is the lesson that is open, never a new one
  if (p) return move(st, { kind: "part", label: p.label, only: p.only });
  if (again) return move(st, multi(st) ? { kind: "part", label: st.plan.parts[0].label, only: false } : { kind: "repeat" });
  return { do: "leave" };
}

/** (round 2, kept for its tests; the app uses answerWait) What changes whether his check question is waiting on
 *  the student's answer: a line he said, an answer graded, or a new lesson started. */
export type AwaitEvent = { kind: "said"; text: string } | { kind: "graded" } | { kind: "start" };
/** Is he waiting on the student's answer after this? (W2 round 2) The wait starts ONLY with "Your turn..." (said or
 *  shown), and ends after one graded answer or when a lesson starts. A section's wrap-up, a queue's next line, a
 *  do-mode finish or a plain "That's the move!" never start it; other lines (an aside, an answer to a question)
 *  leave it as it was. (pure) */
export function awaitingAfter(prev: boolean, ev: AwaitEvent): boolean {
  if (ev.kind === "graded" || ev.kind === "start") return false;
  if (/^\s*your turn\b/i.test(String(ev.text ?? ""))) return true;
  return prev;
}

/** Is he waiting on the student's answer to his check question, and how many wrong grades so far? (W2 round 3) */
export type AnswerWait = { readonly on: boolean; readonly wrong: number };
/** What changes the wait. Driven by the app's own events, never by a said line. */
export type WaitEvent =
  | { kind: "start" } // a new lesson
  | { kind: "finish"; mode: "teach" | "help" | "do"; check: boolean; section?: boolean } // the lesson's finish() or skip ahead
  | { kind: "graded"; correct: boolean } // the grader judged an answer
  | { kind: "gave_up" } // "I don't know": a new explanation instead
  | { kind: "move" } // nav, replay, resume, start over
  | { kind: "said"; text: string }; // anything he said ("Your turn." from the Study deck too): never changes it
export const NO_WAIT: AnswerWait = Object.freeze({ on: false, wrong: 0 });
/** How many spoken tries the student gets at his check question. */
export const ANSWER_TRIES = 2;
/** The wait after an event (W2 round 3). It starts ONLY with the lesson's finish (or skip ahead) in teach or help
 *  with a check question (never a section's wrap-up). A right grade ends it; a wrong grade leaves one more try, the
 *  second ends it. Giving up, a lesson move or a new lesson end it. A said line never starts or ends it. (pure) */
export function answerWait(prev: AnswerWait, ev: WaitEvent): AnswerWait {
  switch (ev.kind) {
    case "start":
    case "gave_up":
    case "move":
      return NO_WAIT;
    case "finish":
      return (ev.mode === "teach" || ev.mode === "help") && ev.check && !ev.section ? { on: true, wrong: 0 } : NO_WAIT;
    case "graded": {
      if (!prev.on || ev.correct) return NO_WAIT;
      const wrong = prev.wrong + 1;
      return wrong < ANSWER_TRIES ? { on: true, wrong } : NO_WAIT;
    }
    default:
      return prev;
  }
}
/** The lesson's finish event, worked out at finish() / skip ahead time from the LIVE lesson (W2 round 4: the fast
 *  look fills check_question late, on the same object, so it is never saved when the lesson starts). (pure) */
export function finishEvent(lesson: { check_question?: string | null } | null | undefined, mode: "teach" | "help" | "do", opts: { outro?: string } = {}): WaitEvent {
  return { kind: "finish", mode, check: !!String(lesson?.check_question ?? "").trim(), section: !!opts.outro };
}
/** The skips ahead in a row (W2 round 6): the runs each one ended, and the run the last one started. Any other run
 *  change between two skips (a new look, a close) breaks the chain: the next skip starts a new one. */
export type SkipChain = { readonly runs: readonly number[]; readonly end: number };
export const NO_SKIPS: SkipChain = Object.freeze({ runs: Object.freeze([]) as readonly number[], end: -1 });
/** A skip ahead ended run `from` and started run `to`. It joins the chain when the chain's last skip started `from`
 *  (nothing else changed the run in between); otherwise it starts a new chain. (pure) */
export function skipChain(prev: SkipChain, from: number, to: number): SkipChain {
  const runs = prev && prev.end === from ? [...prev.runs, from] : [from];
  return Object.freeze({ runs: Object.freeze(runs), end: to });
}
/** Is run `id` one the lesson up now (`now`) only skipped ahead from? True when id !== now and every run change from
 *  id to now was a skip ahead: the fast look's merge may still fill in that lesson's check question and answer. (pure) */
export function onlySkips(chain: SkipChain, id: number, now: number): boolean {
  return id !== now && !!chain && chain.end === now && chain.runs.includes(id);
}
/** "Your turn" and the wait for his check question (W2 round 5). The lesson is finished by finish() (the run ended),
 *  and its check question can be known before that or only after it: the fast look's run can end on its "done"
 *  event before the whole lesson (with check_question) is merged in. Whichever comes first, "Your turn..." is said
 *  exactly once, when BOTH hold: the lesson is finished and it has a check question (teach or help, never a section's
 *  wrap-up, never do mode). A move or a new lesson in between cancels it. */
export type TurnState = {
  /** finish() ran for this lesson (and no move since) */
  readonly finished: boolean;
  /** "Your turn" was asked (or, quiet, the wait started) for this finish */
  readonly asked: boolean;
  /** the plain wrap-up ("That's the move!") was said for this finish */
  readonly wrapped: boolean;
  /** the lesson is a live one (the fast look) whose whole lesson has not been merged in yet */
  readonly pending: boolean;
  readonly mode: "teach" | "help" | "do";
  readonly section: boolean;
  readonly byVoice: boolean;
  /** skip ahead: the wait starts, nothing is said */
  readonly quiet: boolean;
};
export const NO_TURN: TurnState = Object.freeze({ finished: false, asked: false, wrapped: false, pending: false, mode: "teach", section: false, byVoice: false, quiet: false });
type TurnLesson = { check_question?: string | null } | null | undefined;
export type TurnEvent =
  | { kind: "start"; live?: boolean } // a new lesson (live: the fast look, its whole lesson still to come)
  | { kind: "finish"; lesson: TurnLesson; mode: "teach" | "help" | "do"; outro?: string; byVoice: boolean; quiet?: boolean } // finish() or skip ahead
  | { kind: "lesson_in"; lesson: TurnLesson; mode: "teach" | "help" | "do"; outro?: string; byVoice: boolean } // the fast look merged the whole lesson in
  | { kind: "move" }; // nav, replay, resume, start over
/** "Your turn." as he says it. */
export const yourTurnLine = (byVoice: boolean) => (byVoice ? "Your turn. What do you get?" : "Your turn. Give the last part a shot.");
/** His wrap-up when a finished teach / help lesson has no check question. */
export const THATS_THE_MOVE = "That's the move!";
/** The one place "Your turn" is decided (W2 round 5). say: the line to say now (null = nothing); wait: the event for
 *  answerWait / walkOffer now (null = leave them). (pure) */
export function yourTurn(prev: TurnState, ev: TurnEvent): { state: TurnState; say: string | null; wait: WaitEvent | null } {
  const hasCheck = (l: TurnLesson) => !!String(l?.check_question ?? "").trim();
  switch (ev.kind) {
    case "start":
      return { state: { ...NO_TURN, pending: !!ev.live }, say: null, wait: null };
    case "move":
      return { state: { ...prev, finished: false, asked: false, wrapped: false, quiet: false }, say: null, wait: null };
    case "finish": {
      if (prev.finished && prev.asked) return { state: prev, say: null, wait: null }; // (never twice)
      const section = !!ev.outro;
      const base: TurnState = { ...prev, finished: true, asked: false, wrapped: false, mode: ev.mode, section, byVoice: ev.byVoice, quiet: !!ev.quiet };
      const fe = finishEvent(ev.lesson, ev.mode, { outro: ev.outro });
      if (ev.mode === "do" || section) return { state: base, say: null, wait: fe };
      if (hasCheck(ev.lesson)) return { state: { ...base, asked: true }, say: ev.quiet ? null : yourTurnLine(ev.byVoice), wait: fe };
      // no check question yet: the fast look may still bring one (then lesson_in asks); else the plain wrap-up
      if (prev.pending || ev.quiet) return { state: base, say: null, wait: fe };
      return { state: { ...base, wrapped: true }, say: THATS_THE_MOVE, wait: fe };
    }
    case "lesson_in": {
      const state: TurnState = { ...prev, pending: false };
      // not finished yet (still teaching), asked already, or moved on: nothing now (finish() asks, once)
      if (!prev.finished || prev.asked || prev.mode === "do" || prev.section) return { state, say: null, wait: null };
      if (hasCheck(ev.lesson)) {
        const fe = finishEvent(ev.lesson, prev.mode, {});
        return { state: { ...state, asked: true }, say: prev.quiet ? null : yourTurnLine(prev.byVoice), wait: fe };
      }
      // the whole lesson came in with no check question: the wrap-up he held back at finish()
      if (prev.wrapped || prev.quiet) return { state, say: null, wait: null };
      return { state: { ...state, wrapped: true }, say: THATS_THE_MOVE, wait: null };
    }
  }
}
/** finish() said nothing because the fast look's whole lesson (and its check question) is still to come. (pure) */
export const turnPending = (s: TurnState) => s.finished && s.pending && !s.asked && !s.wrapped && !s.quiet && s.mode !== "do" && !s.section;
/** His line after a second wrong answer. */
export const OFFER_WALKTHROUGH = "Want me to walk through it?";
/** "Want me to walk through it?": open from the offer until any lesson move (W2 round 4). */
export type WalkOffer = { readonly open: boolean; readonly at: number };
export const NO_OFFER: WalkOffer = Object.freeze({ open: false, at: 0 });
/** The offer after an event: { kind: "offer" } opens it; a move, a new lesson, giving up or a finish closes it; a
 *  said line (or a grade) never changes it. (pure) */
export function walkOffer(prev: WalkOffer, ev: WaitEvent | { kind: "offer"; at: number }): WalkOffer {
  switch (ev.kind) {
    case "offer":
      return { open: true, at: ev.at };
    case "move":
    case "start":
    case "gave_up":
    case "finish":
      return NO_OFFER;
    default:
      return prev;
  }
}
/** A yes or a no to "Want me to walk through it?" (or to the worked-example offer): only a short reply (4 words at
 *  most, never a question) while the offer is open. "Yeah, walk me through it" is a yes; "yes but why is it three
 *  days" is not a reply to it. (pure) */
export function walkReply(text: string, offerOpen: boolean): "yes" | "no" | null {
  if (!offerOpen) return null;
  const raw = String(text ?? "").trim();
  if (!raw || /\?\s*$/.test(raw)) return null;
  const t = raw.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:hey|ok|okay) )?(?:milo|mylo) /, "").replace(/ (?:milo|mylo)$/, "");
  if (!t || isQuestion(t)) return null;
  const YES_WORD = String.raw`(?:yes|yeah|yep|yup|ya|sure|ok|okay|alright|all right|please)`;
  const YES_PHRASE = String.raw`(?:walk me through it|walk me through|walk through it|go through it|show me|show me how|go ahead|do it|go for it|let'?s do it|lets do it|yes please|please do|sounds good|worked example|show me a worked example|show a worked example|show me the worked example)`;
  const NO = /^(?:no|nope|nah|no thanks|no thank you|nah thanks|never ?mind|i'?m good|i'?m okay|i'?m ok|not now|that'?s okay|that'?s ok|it'?s okay|i got it|i'?m fine)$/;
  const yes = new RegExp(`^(?:${YES_WORD}(?: ${YES_WORD})?|(?:${YES_WORD} )?${YES_PHRASE}(?: please)?)$`);
  const words = t.split(" ").length;
  // ("yeah walk me through it": a yes word and the offer's own words; anything else must be 4 words at most)
  if (yes.test(t) && (words <= 4 || new RegExp(`^${YES_WORD} ${YES_PHRASE}$`).test(t))) return "yes";
  if (words <= 4 && NO.test(t)) return "no";
  return null;
}
/** His line when a TYPED answer was not an answer (W2 round 4): a short line, never silence. */
export const NOT_HEARD_ANSWER = "I didn't catch an answer there. What do you get?";
/** What the app does with the grader's reply (W2 round 3). "That wasn't an answer" (not_an_answer): nothing is
 *  graded and the wait (and the retry) stays; said, nothing is said (it may have been room talk), typed, he says
 *  NOT_HEARD_ANSWER (W2 round 4). Otherwise the grade moves the wait, he says the feedback, and after the second
 *  wrong answer he offers to walk through it. (pure) */
export function afterCheck(prev: AnswerWait, r: { correct: boolean; feedback: string; not_an_answer?: boolean }, how: { typed?: boolean } = {}): { wait: AnswerWait; graded: boolean; say: string; offerHelp: boolean } {
  if (r.not_an_answer) return { wait: prev, graded: false, say: how.typed ? NOT_HEARD_ANSWER : "", offerHelp: false };
  const wait = answerWait(prev, { kind: "graded", correct: !!r.correct });
  const offerHelp = !r.correct && prev.on && !wait.on;
  const feedback = String(r.feedback ?? "").trim();
  return { wait, graded: true, say: offerHelp ? `${feedback} ${OFFER_WALKTHROUGH}`.trim() : feedback, offerHelp };
}

/** Where "keep going" picks up after a "stop". He was saying line `step` (an index into the lesson's lines, -1 =
 *  none yet): that line is said again from its start, because they asked him to go on and half a line means
 *  nothing. He was waiting on "Ready for part B?": part B. Nothing was running: no place. (pure) */
export function resumeSpot(plan: LessonPlan, s: { running: boolean; step: number; waiting: number | null }): { part: number; fromStep?: number } | null {
  if (s.waiting !== null && s.waiting >= 0 && s.waiting < plan.parts.length) return { part: s.waiting };
  if (!s.running || s.step < 0) return null;
  const part = plan.parts.findIndex((p) => p.steps.includes(s.step));
  return part >= 0 ? { part, fromStep: s.step } : null;
}

/** After a question is answered: what he says next so the lesson is never left hanging. (pure) */
export function afterQuestion(st: { canResume: boolean; waiting: boolean; nextLabel: string }): string {
  if (st.canResume) return "Say keep going when you're ready.";
  if (st.waiting) return st.nextLabel ? `Ready for part ${st.nextLabel}?` : "Ready to go on?";
  return "";
}

/** Is the router's answer for a lesson line harmless enough to run with no OK? Everything inside the lesson is,
 *  except do mode (it shows answers). (pure) */
export function lessonActionHarmless(action: string | undefined): boolean {
  return action !== "do_it";
}
