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
  | { do: "leave" }; // not about this lesson: the usual road (another problem, research, close...; otherProblem says which problem was named)

/** His line when "do it" came from a line that may not be the student's. */
export const DO_NEEDS_NAME = "To have me do it, say “Milo, do it”, or tap Do it.";
/** His line when the router did not answer and the Mac can't be sure what was meant. */
export const MISSED = "Sorry, I missed that. Say it one more time?";
/** His line when someone talked over him in hands-free and the line was not for him (no "Milo" in it). Nothing
 *  was sent anywhere; he only says how to reach him, so a lesson never just goes quiet. */
export const BARGE_HINT = "I stopped. Say Milo, then your question, or Milo, keep going.";
/** His line when there is nothing to pick back up. */
export const NOTHING_TO_RESUME = "We're at a stopping point. Say next, or ask me anything about it.";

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
/** "Do it for me" / "just give me the answer" / "solve part b for me": he should DO it. (pure) */
export function isDoIt(text: string): boolean {
  const t = norm(text);
  if (isQuestion(text)) return false;
  return /\b(?:do|solve|finish|answer|complete|work out)\b.*\bfor me\b|\b(?:just )?(?:give|tell) me the answer\b|^(?:just )?(?:do|solve) (?:it|this|that|this one|the problem)$|\bdo it and show my work\b/.test(t);
}
/** Another problem or page is named ("problem 39", "the next problem"): not this lesson. (pure) */
export function namesOther(text: string, plan: LessonPlan, problemText?: string): boolean {
  return otherProblem(text, plan, problemText) !== null;
}
/** The numbers printed in the problem ("$6,000" = 6000, "0.94", "Route 6"). (pure) */
function printedNumbers(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of String(text ?? "").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").matchAll(/\d+(?:\.\d+)?/g)) out.add(String(Number(m[0])));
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
/** The numbers a line asks for as a problem ("what about seventy seven" -> ["77"]), each sentence on its own, with
 *  no check against the problem; null = no such ask. (pure) */
export function askedNumbers(text: string): string[] | null {
  const said = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
  for (const part of said.split(/[.!?;]+(?!\d)/)) {
    const c = askNorm(part);
    if (!c) continue;
    const cw = wordsToDigits(c.replace(/-/g, " "));
    for (const [i, re] of BARE_ASK.entries()) {
      const m = (i === 0 ? cw : c).match(re); // (numbers in words only for "what about seventy seven")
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
  const t = numberWords(norm(text)); // ("problem thirty nine" is another problem; "problem thirty eight" is this one)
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
/** He gives up or can't answer yet ("I don't know", "I give up", "no clue"): help, never a grade. (pure) */
export function givesUp(text: string): boolean {
  const t = norm(text);
  return /^(?:(?:um|uh|honestly|sorry|man|ugh) )*(?:i (?:really |honestly |just )?(?:don'?t|do not) know|i don'?t know (?:it|that|this|the answer)|idk|dunno|no idea|i (?:have|got) no idea|no clue|i (?:have|got) no clue|i (?:have|got) nothing|i give up|i quit|give up|i'?m stuck|i am stuck|stuck|i'?m lost on this one|i (?:really )?(?:don'?t|do not) remember|i forgot|i forget|i can'?t remember|i'?m blanking|blanking)$/.test(t);
}
/** Talk that is never an answer, whatever was asked: thinking, stalling, giving up, sorry, thanks, room talk. (pure) */
function neverAnswer(lower: string): boolean {
  const t = lower.replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (givesUp(t)) return true;
  if (/^(?:(?:hold on|hang on|wait|uh|um|hmm|ok|okay|so|oh)\s*)*(?:let me (?:think|see|check|look|figure|work|try|do)|let me think about it|i'?m (?:still )?(?:thinking|working|figuring|trying|not ready|not done|getting there)|i am (?:still )?(?:thinking|working)|(?:still )?(?:thinking|working on it|working it out|figuring it out)|give me (?:a )?(?:sec|second|minute|moment|bit)|just a (?:sec|second|minute|moment)|one (?:sec|second|moment|minute)|not yet|almost|hold on|hang on)\b/.test(t)) return true;
  if (/^(?:sorry|pardon|excuse me|my bad)\b|\b(?:thanks|thank you|thx|ty)\b|\bmakes sense\b|^i think so$|^i guess so$|^brb$|^be right back\b/.test(t)) return true;
  return false;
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
 *  "sorry", "I give up", "thanks"). Only asked while he waits on that question. With `key` (his check question and
 *  the lesson's answer, plus the problem's text) the answer needs a real signal (hasSignal), so "Jessica" or
 *  "pizza tonight" is not graded; without one, any short reply as before. (pure) */
export function spokenAnswer(raw: string, key: { answerKey?: string; problemText?: string } = {}): string | null {
  const said = String(raw ?? "").trim();
  if (!said || /\?\s*$/.test(said)) return null;
  const text = said.replace(/[.!]+$/, "").trim();
  const lower = text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  if (!lower || isQuestion(text) || isStop(text) || isResume(text) || isReexplain(text) || isDoIt(text) || parseLessonNav(text, {})) return null;
  if (/\b(?:problem|question|exercise|next|previous|another)\b/.test(lower) || askedNumbers(text)) return null; // ("now 77", "and 77": another problem asked for)
  const keyed = !!String(key.answerKey ?? "").trim();
  const keyText = `${key.answerKey ?? ""} ${key.problemText ?? ""}`;
  // "slower" may BE the answer ("faster or slower?"): with a key, only when his question or the problem has the word
  if (talkSpeedAsked(lower) !== null && !(isBareSpeed(lower) && (!keyed || hasSignal(lower.replace(/^too /, ""), keyText)))) return null;
  // "the answer is 42 because…" / "I got 0.69": what comes after it, whatever the length (as before)
  const strong = lower.match(/(?:the answer is|answer is|my answer is|i got|i get)\s+(.+)/);
  if (strong && !neverAnswer(strong[1])) return text.slice(text.length - strong[1].length).trim();
  if (neverAnswer(lower)) return null;
  if (/\bpart\b/.test(lower)) return null; // ("part c" moves; "I got 4500 for part d" above still answers)
  const body = lower.replace(/^(?:(?:so|ok|okay|um|uh|well|yeah|hmm|alright|oh|milo|i think|i guess|maybe|probably),? )*/, "");
  const weak = body.match(/^(?:it'?s|it is|that'?s|that is|equals)\s+(.+)/);
  const ans = weak ? weak[1] : body;
  if (!ans || NOT_AN_ANSWER.test(ans) || ASKS.test(ans) || neverAnswer(ans)) return null;
  // room talk about himself or someone else ("I hate accounting", "my mom's calling", "we're getting pizza")
  if (!weak && /^(?:i|i'm|im|i've|i'll|i'd|me|my|mine|we|we're|you|you're|he|she|they|mom|mom's|dad|dad's|bro|dude)\b/.test(ans)) return null;
  if (ans.split(" ").length > 7) return null; // (a longer line is talk, not an answer)
  if (keyed && !hasSignal(ans, keyText)) return null;
  return text.slice(text.length - ans.length).trim();
}

const multi = (st: LessonState) => st.plan.parts.length > 1;
/** A move, checked against the lesson: one that can't be made is said, never guessed and never a question. */
function move(st: LessonState, nav: Nav): LessonDo {
  const mv = navMove(st.plan, st.cur, nav);
  return "go" in mv ? { do: "nav", nav } : { do: "say", say: mv.say };
}

/** What a line surely means, decided on this Mac with no AI. null = the wording needs the router.
 *  (The same parsers the app has always used for exact controls; this is only the one place they are asked.) */
export function decideOnMac(text: string, st: LessonState, trusted = false): LessonDo | null {
  if (isStop(text)) return { do: "stop" };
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
    const ans = spokenAnswer(text, { answerKey: st.answerKey, problemText: st.problemText });
    if (ans !== null) return { do: "answer", text: ans };
  }
  const other = otherProblem(text, st.plan, st.problemText, st.workedText) !== null;
  // numbers with no request ("3 and 5", "2 or 3", "what about 670" after he worked out 670): about this lesson
  const nums = !other && numberTalk(text);
  const doIt = (label: string): LessonDo => {
    if (!how.trusted && !how.fromText) return { do: "say", say: DO_NEEDS_NAME };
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

/** What changes whether his check question is waiting on the student's answer: a line he said, an answer graded,
 *  or a new lesson started. */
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
