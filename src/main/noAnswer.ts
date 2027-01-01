// "Answered" means answered (Jan 1: four of ten answers were the letter "x"). Pure, no imports: the AI's side
// (homeworkAsk.ts) and the page's side (sweepCore.ts, in the window) judge by the same words.

// quotes, punctuation, blanks and math marks around the words. ("+", "<", "*", "=" are answers themselves)
const EDGE = /^[\s"'`\u2018\u2019\u201c\u201d.,;:!?\u2026()[\]{}$\\_\-\u2013\u2014\u2212]+|[\s"'`\u2018\u2019\u201c\u201d.,;:!?\u2026()[\]{}$\\_\-\u2013\u2014\u2212]+$/g;
const core = (text: string) => String(text ?? "").replace(EDGE, "");
const STAND_IN = /^(?:x+|n\/?a|n\.a|tbd|to-?do|none given|(?:your )?answer(?: here)?|placeholder|pending|null|undefined)$/i;
/** Is there nothing in it, or only a stand-in for an answer? ("Na" as written is sodium.) (pure) */
export function noAnswer(text: string): boolean {
  const s = core(text);
  return !s || (STAND_IN.test(s) && s !== "Na");
}
// it asks for a mark, or names x on its own ("solve for x in terms of y"), not x inside a formula ("x + 3", "f(x)")
const ASKS_FOR_X = /\b(?:mark|tick|check(?: ?mark)?)\b(?!-)|(?<![\w^(]|[\d+\-*/=<>]\s*)x(?!\w|\s*[+\-*/=^<>)])/i;
/** Is it an answer, with what stands beside it? A bare "x" is one only with real work behind it, or when the question
 *  asks for it. (pure) */
export function isAnswer(text: string, work = "", asks = ""): boolean {
  if (!noAnswer(text)) return true;
  return /^x$/i.test(core(text)) && ((work.trim().length > 3 && !noAnswer(work)) || ASKS_FOR_X.test(asks));
}
/** What stands on the card where there is no answer. */
export const COULD_NOT = "I couldn't work this one out.";
/** A question as it was read, with a stand-in told as what it is. (A choice is the page's own words: "N/A" can be one.) (pure) */
export const honest = <T extends { kind: string; answer: string; work?: string }>(it: T): T => (it.kind === "choose" || it.kind === "select" || isAnswer(it.answer, it.work) ? it : { ...it, answer: COULD_NOT });
