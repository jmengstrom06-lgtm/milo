import { asksToTake } from "./theirTest";
/** Pure (no Electron): safe to unit test.
 *  When something looks like a real quiz or test, Milo asks once. The student knows what it is, so their word counts: it is
 *  practice or homework, or their teacher allows AI on it, and he does it. They say it is real and not allowed: he gets them
 *  ready instead. Either way they turn it in themselves. */

/** What he asks. The buttons beside it: "It's practice", "My teacher allows it", "It's a real test". */
export const IS_IT_REAL = "This looks like a real quiz or test. Is it practice, or does your teacher allow AI on it?";
export const YOUR_WORD = "Okay, I'll take your word for it. You turn it in yourself.";

const clean = (t: string) => ` ${String(t ?? "").split("\n")[0].slice(0, 600).toLowerCase().replace(/[’‘]/g, "'").replace(/\ba\.? ?i\b\.?/g, "ai").replace(/\bchat ?gpt\b/g, "ai").replace(/[^a-z0-9'\s-]+/g, " , ").replace(/\s+/g, " ").trim()} `;
const WHO = "(?:(?:my|the|our) (?:\\S+ )?(?:teacher|prof(?:essor)?|instructor|ta)|(?:dr|mr|mrs|ms|professor)(?: ,)? \\S+|he|she|they|(?:the |our )?syllabus)";
const AI = "(?:ai|milo|claude|gemini|copilot)";
const END = "(?= (?:,|on|for|here|so|and|but|with|in|because|cause|as|if|to do)\\b| ,| $)";
// what is allowed has to be said: AI, or "it" with nothing after it that makes it something else ("lets us use it", never "lets us use notes")
const USE = `(?:(?:us|me|you) )?(?:to )?(?:(?:use|using|do) )?(?:${AI}\\b|(?:it|this|that)${END}|(?:help from |working with )${AI}\\b)`;
const FINE = "(?:totally |fully |completely |definitely |perfectly )?(?:allowed|permitted|ok|okay|fine|cool|good|encouraged)";
const ALLOWED = [
  `\\b${WHO} (?:\\S+ )?(?:allows?|allowed|permits?|encourages?|is (?:totally )?(?:ok|okay|fine|cool|good) with) (?:${USE}|(?:us|me)${END})`,
  `\\b${WHO} (?:\\S+ )?(?:lets?|let) (?:us|me|you)(?: (?:use|do it with|have) (?:${AI}\\b|(?:it|this)${END})|(?= ,| $))`,
  `\\b${WHO} (?:\\S+ )?(?:allows?|said (?:yes|yeah|sure|ok|okay|go ahead|so)|gave (?:us|me) (?:the ok|the okay|permission))(?= ,| so\\b| $| to use ${AI}\\b)`,
  `\\b${WHO} (?:\\S+ )?(?:said|says|told (?:us|me)) (?:that )?(?:(?:we|i|you)(?: (?:can|could|may)|(?:'re| are|'m| am| were) allowed to)(?: use ${AI}\\b| use it${END}|(?= ,| $))|(?:it|this|that|ai|using ai)(?:'s| is| was)? ${FINE}(?= in this\\b| ,| $| to use\\b| on\\b| for\\b| with (?:him|her|them)\\b| if (?:we|i) use\\b)|to use ${AI}\\b)`,
  `\\b(?:doesn't|doesnt|does not|don't|dont) (?:care|mind) (?:if (?:we|i|you) use|us using|about) ${AI}\\b`,
  `\\b(?:we|i|we're|i'm|were|im)(?: are| am)? (?:\\S+ )?(?:allowed|permitted)(?: to| to use)?(?: ${AI}\\b| it${END}|(?= ,| on (?:this|it)\\b| $))`,
  `\\b(?:we|i) (?:can|may|get to) use ${AI}\\b`,
  `\\b(?:we|i) (?:have|got|have got) permission(?= ,| $| to use ${AI}\\b)`,
  `\\b(?:ai|using ai)(?: is|'s)? (?:totally |fully |definitely )?(?:allowed|permitted|encouraged)\\b`,
  `\\b(?:ai|using ai)(?: is|'s) (?:totally )?(?:ok|okay|fine|cool|good)(?= ,| $| on (?:this|it)\\b| for (?:this|it)\\b)`,
  `\\b(?:it's|its|it is|this is|that's) (?:totally |fully |definitely )?(?:allowed|permitted)(?= ,| $| on\\b| for\\b| in\\b| by\\b)`,
  `\\b(?:it's|its|it is) (?:ok|okay|fine) to use ${AI}\\b`,
  `\\bopen[- ]ai (?:quiz|test|exam|final|midterm)\\b`,
].map((x) => new RegExp(x));
const NOT = "(?:not|isn't|isnt|aren't|arent|wasn't|ain't|never|no longer|hardly|rarely)";
const WONT = "(?:doesn't|doesnt|does not|didn't|didnt|did not|won't|wont|will not|wouldn't|would never|never|don't|dont|do not|can't|cant|cannot|can not|not supposed to|shouldn't)";
// not allowed: this wins over everything
const REFUSED = [
  `\\b${NOT} (?:\\S+ ){0,3}?(?:allowed|permitted|ok|okay|practice|homework)\\b`,
  `\\b${WONT} (?:\\S+ ){0,2}?(?:allows?|permit|be allowed)\\b`,
  `\\b${WONT} (?:\\S+ )?let (?:us|me)(?= ,| $| (?:use|do|have) (?:ai|it|this)\\b)`,
  `\\b${WONT} (?:\\S+ ){0,3}?(?:use|using|have|want) (?:any )?${AI}\\b`,
  `\\b(?:don't|dont|do not) think (?:\\S+ ){0,5}(?:allow\\w*|ok|okay|fine|practice)\\b`,
  `\\b(?:no|not|without|zero|anti) (?:any )?${AI}\\b`, `\\b(?:nobody|no one|none of them) (?:allows?|lets?)\\b`,
  "\\bban(?:s|ned)?\\b", "\\b(?:forbid|prohibit|disallow)\\w*\\b", "\\bcheat(?:ing|s)?\\b(?! sheet)", "\\b(?:illegal|academic (?:dishonesty|misconduct))\\b",
  "\\bagainst (?:the|my|our|school|class|his|her) (?:\\S+ )?(?:rules?|syllabus|code|policy)\\b",
  "\\bnot (?:the (?:tests?|quiz(?:zes)?|exams?)|this (?:time|one|quiz|test|exam)|on (?:this|tests|quizzes|exams)|for (?:this|tests|quizzes|exams)|tests|quizzes|exams)\\b",
].map((x) => new RegExp(x));
// a word they put in his mouth, or a rule that isn't about this one, is not their word
const PRETEND = /\b(?:pretend|act like|say (?:that )?(?:it'?s|its|this is)|call it|wish|what if|even if|if (?:it'?s|it is|it was|this|he|she|they|my|the|i (?:say|said|told|tell))|imagine|let'?s say|assume|as if|unless)\b/;
const UNSURE = /\b(?:doubt|idk|not sure|unsure|don'?t know|dont know|no idea|no clue|maybe|might|hope|hoping|probably|wonder\w*|whether|supposedly|used to|sometimes|usually|rarely|seldom|only (?:allows?|lets?|if|when)|last (?:time|year|semester)|other (?:schools?|class\w*|teachers?|sections?|profs?)|friend'?s|(?:get|gets|getting) caught|catch(?:es)? (?:us|me)|finds? out|detect\w*|if (?:ai|we|i can|using|it)|ai (?:said|says|told)|friends? (?:said|says)|(?:write|email|text|ask|check|explain|summari[sz]e|debate|define|translate)(?! (?:it|this) ,))\b| (?:right|is it|isn't it|or not|or no)(?: ,)* $/;
const ASKING = /\b(?:does|do|did|is|are|am|was|were|has|have|would|could|will|can|may|should) (?:(?:my|the|our) (?:\S+ )?(?:teacher|prof(?:essor)?|instructor|ta|syllabus)|he|she|they|we|i|ai) |\b(?:does|did|is|was|would|could|will) it /;
const OTHER = /\bai (?:on|for|in|with) (?:(?:my|our|the|this|these|his|her|all|any|some|other|your) )*(?:\S+ )?(?:essays?|papers?|projects?|labs?|discussions?|posts?|drafts?|presentations?|homework|hw|assignments?|outlines?|notes|studying|brainstorming|grammar|research)\b/;
const IT = "(?:it's|its|it is|this is|that's|thats|this one is|this one's|these are|they're|(?:this|the|it)(?: quiz| test| exam)? is)";
const ONLY = new RegExp(`\\b${IT} (?:(?:just|only|a|an|the|my|totally|for|really) )*(?:practice(?! of\\b)|sample|mock|homework(?! (?:page|folder|tab|site|link|portal))|hw|ungraded|study guide|review (?:quiz|test|exam|set))\\b|\\b(?:${IT} not|(?:it|this|that)(?: quiz| test| exam)? (?:isn't|isnt|is not)) (?:(?:a|even|actually|really) )*(?:real|graded|for a grade)\\b|\\b(?:it|this|that)(?: quiz| test| exam| one)? (?:doesn't|doesnt|does not|won't) (?:even |really )?count(?= ,| $| for (?:a grade|anything)\\b| so\\b)`);
const REAL = /\b(?:is|it's|its|one's|this|a) (?:(?:a|the|actually|really) )*(?:real|graded)\b|\bcounts\b/;
/** What they tell him about it, in a whole line of their own ("do this quiz, it's practice"). "": they say nothing on it, or
 *  nothing sure: he asks. A yes he only thinks he heard is the worst mistake here, so permission has to be about AI. (pure) */
export function testWord(said: string): "ok" | "no" | "" {
  const t = clean(said);
  if (PRETEND.test(t)) return "";
  const only = ONLY.test(t), rest = only ? t.replace(ONLY, " ") : t;
  // ("he doesn't mind if we use AI" has a "doesn't" in it and is a yes)
  const refused = rest.replace(new RegExp(ALLOWED[4].source, "g"), " ");
  if (REFUSED.some((x) => x.test(refused)) && !(only && /\bnot (?:tests|quizzes|exams)\b/.test(rest))) return ASKING.test(rest) && !only ? "" : "no";
  if (only && !REAL.test(rest) && !/ (?:right|is it|or not)(?: ,)* $/.test(rest)) return "ok";
  return ALLOWED.some((x) => x.test(rest)) && !UNSURE.test(refused) && !ASKING.test(rest) && !OTHER.test(rest) ? "ok" : "";
}
/** Their answer to IS_IT_REAL, however short. "": something else (his question is over). (pure) */
export function testReply(said: string): "ok" | "no" | "" {
  const t = clean(said), whole = testWord(said), n = t.trim().split(" ").length;
  if (whole) return whole;
  if (PRETEND.test(t)) return "no";
  if (n > 14) return "";
  if (/\b(?:real(?! quick| fast)|graded|counts|closed|for a grade|(?:not sure|don't know|dont know|doubt|no idea)|ourselves|on (?:my|our) own|alone|own work)\b/.test(t) || /^ (?:no|nope|nah|neither|not really|(?:he|she|they|it) (?:doesn't|doesnt|don't|dont|isn't|isnt|won't|wont|didn't|didnt))\b/.test(t)) return "no";
  if (n > 8) return "";
  return /^ (?:, )?(?:(?:yes|yeah|yep|yup|yea|sure|ok|okay|both|oh|um|just|only|for|a|it|totally) (?:, )?)*(?:practice|homework|hw|ungraded|allowed|both|(?:it's |its )?(?:allowed|fine|ok|okay)|(?:he|she|they) (?:does|do|did|allows?|lets? (?:us|me))|it is|yes|yeah|yep|yup|yea)(?: (?:quiz|test|one|it is|he does|she does|they do|please|milo|so do it|do it|,))* $/.test(t) ? "ok" : "";
}

// ---- the word, kept in the main process: for the one quiz it was given on ----
const WAITS = 15 * 60e3, HOLDS = 4 * 3600e3;
let given = 0; // their word, not used on a page yet
const pages = new Map<string, number>();
let held = { key: "", at: 0 }; // the quiz page he stopped at and asked about: their word goes to that one, not to the next that opens
/** Their word inside something they ask him to do. A stray line about AI rules ("my professor allows AI, explain why") is no
 *  word, and "don't use AI for this" about anything else takes none back. (pure) */
export function wordIn(said: string): "ok" | "no" | "" {
  const w = testWord(said);
  return w && (asksToTake(said) || (w === "ok" && /\b(?:fill|answer|solve|finish|complete|do (?:it|this|these|them|the|all|my|number|questions?))\b/i.test(said.split("\n")[0]))) ? w : "";
}
/** One quiz, whichever of its pages is open. (pure) */
export function quizKey(url: string): string {
  try {
    const u = new URL(url), id = ["qi", "quizId", "course_assessment_id", "attempt", "cmid"].map((k) => u.searchParams.get(k)).find(Boolean) ?? /\/(?:quizzes|assessment|forms\/d(?:\/e)?)\/([^/?#]+)/.exec(u.pathname)?.[1];
    return `${u.host}|${id ?? u.pathname}`;
  } catch {
    return "";
  }
}
/** "over": they moved on to something else, or he is asking about another one. A word no quiz has used yet is gone. */
export function takeWord(w: "ok" | "no" | "over", now = Date.now()) {
  const here = held.key && now - held.at < 3 * 60e3 ? held.key : "";
  held = { key: "", at: 0 };
  given = w === "ok" && !here ? now : 0;
  if (w === "ok" && here) pages.set(here, now);
  if (w === "no") pages.clear();
}
/** Did they give their word a moment ago, before any quiz page was open? */
export const wordGiven = (now = Date.now()): boolean => (!!given && now - given < WAITS) || [...pages.values()].some((at) => now - at < WAITS);
/** May he work on this one? Their word is spent on the first quiz it meets: another quiz is another question. (`quiet`: he only
 *  looks on by himself, "watch": that never spends their word and is not a question.) */
export function wordFor(url: string, now = Date.now(), quiet = false): boolean {
  const k = quizKey(url), at = pages.get(k);
  if (k && at && now - at < HOLDS) return true;
  if (!k || quiet) return false;
  if (!given || now - given >= WAITS) return (held = { key: k, at: now }), false;
  given = 0;
  if (pages.size > 20) pages.clear();
  pages.set(k, now);
  return true;
}
