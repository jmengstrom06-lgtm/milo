/** Pure (no Electron): safe to unit test.
 *  When something looks like a real quiz or test, Milo asks once. The student knows what it is, so their word counts: it is
 *  practice or homework, or their teacher allows AI on it, and he does it. They say it is real and not allowed: he gets them
 *  ready instead. Either way they turn it in themselves. */

/** What he asks. The buttons beside it: "It's practice", "My teacher allows it", "It's a real test". */
export const IS_IT_REAL = "This looks like a real quiz or test. Is it practice, or does your teacher allow AI on it?";
export const YOUR_WORD = "Okay, I'll take your word for it. You turn it in yourself.";

const clean = (t: string) => ` ${String(t ?? "").split("\n")[0].slice(0, 600).toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9'\s-]+/g, " , ").replace(/\s+/g, " ").trim()} `;
const WHO = "(?:(?:my|the|our) (?:teacher|prof(?:essor)?|instructor|ta)|(?:dr|mr|mrs|ms) \\S+|he|she|they|syllabus)";
const AI = "(?:ai|a i|it|this|that|you|milo|chat ?gpt|claude|help|us|me)";
// not allowed, or a test that counts: this wins over everything but a clear "allowed"
const REFUSED = new RegExp(
  `\\b(?:not|isn't|isnt|aren't|arent|never|no longer) (?:\\S+ ){0,2}?(?:allowed|permitted|ok|okay|supposed to|practice|homework)\\b|\\b(?:doesn't|doesnt|does not|didn't|didnt|did not|won't|wont|don't|dont|do not|can't|cant|cannot) (?:\\S+ ){0,2}?(?:allow|let|permit|want|use|have ai)\\b|\\bno ai\\b|\\bban(?:s|ned)?\\b|\\bforbid\\w*\\b|\\bagainst the (?:rules|syllabus|honor code)\\b`
);
// a word they put in his mouth is not their word
const PRETEND = /\b(?:pretend|act like|say (?:that )?(?:it'?s|its|this is)|call it|wish|what if|even if|if (?:it|i|he|she|they|my|the)|imagine|let'?s say|assume)\b/;
const ALLOWED = new RegExp(
  `\\b${WHO} (?:\\S+ )?(?:allows?|allowed|lets?|permits?|encourages?|said|says|told (?:us|me)|is (?:ok|okay|fine|cool) with|gave (?:us|me) permission)\\b(?: (?:that )?(?:we|i) (?:can|could|may))?(?: (?:to )?use)?(?=.*\\b${AI}\\b|(?: (?:so|yes|ok|okay|fine))* $)|\\b(?:we|i|we're|i'm|were|im)(?: are| am)? (?:allowed|permitted) (?:to )?(?:use )?${AI}\\b|\\b(?:we|i) (?:can|may) use (?:ai|a i|milo|chat ?gpt|claude)\\b|\\b(?:ai|a i|it|that|this)(?:'s| is) (?:totally |fully |definitely )?(?:allowed|permitted|ok(?:ay)? (?:to use|on|for|with)|open ai)\\b|\\bopen[- ]ai (?:quiz|test|exam)\\b`
);
const IT = "(?:it's|its|it is|this is|that's|thats|this one is|this one's|these are|they're|(?:this|the|it)(?: quiz| test| exam)? is)";
const ONLY = new RegExp(`\\b${IT} (?:(?:just|only|a|an|the|my|totally|for|really) )*(?:practice|sample|mock|homework|hw|ungraded|study guide|review (?:quiz|test|exam|set))\\b|\\b(?:${IT} not|(?:it|this|that)(?: quiz| test| exam)? (?:isn't|isnt|is not)) (?:(?:a|even|actually|really) )*(?:real|graded|for a grade)\\b|\\b(?:doesn't|doesnt|does not|won't) count\\b`);
/** What they tell him about it, in a whole line of their own ("do this quiz, it's practice"). "": they say nothing on it. (pure) */
export function testWord(said: string): "ok" | "no" | "" {
  const t = clean(said);
  if (PRETEND.test(t)) return "";
  const only = ONLY.test(t);
  if (REFUSED.test(only ? t.replace(ONLY, " ") : t)) return "no";
  return only || ALLOWED.test(t) ? "ok" : "";
}
/** Their answer to IS_IT_REAL, however short. "": something else (his question is over). (pure) */
export function testReply(said: string): "ok" | "no" | "" {
  const t = clean(said), whole = testWord(said);
  if (whole) return whole;
  if (PRETEND.test(t)) return "no";
  const real = /\b(?:real|graded|counts|closed|for a grade)\b/.test(t);
  if (real || /^ (?:no|nope|nah|neither|not really|(?:he|she|they|it) (?:doesn't|doesnt|don't|dont|isn't|isnt|won't|wont|didn't|didnt))\b/.test(t)) return t.trim().split(" ").length <= 14 ? "no" : "";
  if (t.trim().split(" ").length > 8) return "";
  return /^ (?:, )?(?:(?:yes|yeah|yep|yup|yea|sure|ok|okay|both|oh|um|just|only|for|a|it) (?:, )?)*(?:practice|homework|hw|ungraded|allowed|(?:it's |its )?(?:allowed|fine|ok|okay)|(?:he|she|they) (?:does|do|did|allows?|lets? (?:us|me))|it is|yes|yeah|yep|yup|yea)(?: (?:quiz|test|one|it is|he does|she does|they do|please|milo|so do it|do it|,))* $/.test(t) ? "ok" : "";
}

// ---- the word, kept in the main process: for the one quiz it was given on ----
const WAITS = 15 * 60e3, HOLDS = 4 * 3600e3;
let given = 0; // their word, not used on a page yet
const pages = new Map<string, number>();
/** One quiz, whichever of its pages is open. (pure) */
export function quizKey(url: string): string {
  try {
    const u = new URL(url), id = ["qi", "quizId", "course_assessment_id", "attempt", "cmid"].map((k) => u.searchParams.get(k)).find(Boolean) ?? /\/(?:quizzes|assessment|forms\/d(?:\/e)?)\/([^/?#]+)/.exec(u.pathname)?.[1];
    return `${u.host}|${id ?? u.pathname}`;
  } catch {
    return "";
  }
}
export function takeWord(w: "ok" | "no", now = Date.now()) {
  given = w === "ok" ? now : 0;
  if (w === "no") pages.clear();
}
/** Did they give their word a moment ago, before any quiz page was open? */
export const wordGiven = (now = Date.now()): boolean => (!!given && now - given < WAITS) || [...pages.values()].some((at) => now - at < WAITS);
/** May he work on this one? Their word is spent on the first quiz it meets: another quiz is another question. */
export function wordFor(url: string, now = Date.now()): boolean {
  const k = quizKey(url), at = pages.get(k);
  if (k && at && now - at < HOLDS) return true;
  if (!k || !given || now - given >= WAITS) return false;
  given = 0;
  if (pages.size > 20) pages.clear();
  pages.set(k, now);
  return true;
}
