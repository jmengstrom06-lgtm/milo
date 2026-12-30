/** Pure (no Electron): safe to unit test.
 *  Does this look like a real quiz or exam? Then he asks first (testWord.ts), and one that is real and not allowed is the
 *  student's alone. Two ways to know: the page in front is an attempt that is going on, or their own words ask him to take it. Practice, sample, mock and review ones are
 *  fair game, and so is all homework. */

/** What he says. The button beside it is "Get me ready". */
export const THEIR_TEST = "You take this one yourself. I'm happy to get you ready for it.";

// An attempt that is open right now, by its address, on the sites that say so. Not the list of quizzes, not the page before
// Start, and not looking back at one that was handed in.
const ATTEMPT = [
  /\/d2l\/lms\/quizzing\/user\/attempt\//i, // Brightspace
  /\/courses\/\d+\/quizzes\/\d+\/take\b/i, // Canvas
  /\bquiz-lti[\w.-]*\.instructure\.com\/(?:.*\/)?(?:take|taking)\b/i, // Canvas New Quizzes
  /\/webapps\/assessment\/take\//i, // Blackboard
  /\/ultra\/.*\/assessment\/[^?#]*\/attempt\//i,
  /\/mod\/quiz\/(?:attempt|summary)\.php/i, // Moodle
  /\bPlayerTest\.aspx/i, // MyLab (homework there is PlayerHomework.aspx)
];
// Sites where homework, forms and quizzes all look the same by their address: there the name says it.
const BY_NAME = [/\bdocs\.google\.com\/forms\/.*\/(?:viewform|formResponse)\b/i, /\bforms\.(?:office|cloud\.microsoft|gle)\b/i, /\bmheducation\.com\//i, /\bcengage\.com\//i, /\bwebassign\.net\/web\/Student\//i];
const TESTS = "(?:quiz(?:zes)?|exams?|midterms?|tests?|finals?|assessments?)";
const PART = "(?:unit|chapter|ch|module|section|week|lesson|part)";
// "Practice Quiz 2", "Sample Final Exam", "Mock Exam 1", "Practice". Never "Sample Mean Quiz" or "Practice of Statistics Exam 1".
const STARTS = new RegExp(`^(?:${PART}\\.? ?[\\d.]+:? )?(?:practice|sample|mock)(?: (?:online|timed|unit|chapter|module|final|midterm|\\d+))*(?: (?:${TESTS}|questions?|problems?|set|attempt))?(?:$| ?[#(:]| \\d| (?:for|on)\\b)`, "i");
const REVIEW_FIRST = new RegExp(`^review (?:${TESTS}|questions?|problems?|set)\\b`, "i");
// "Exam 1 Review", "Unit 2 Practice", "Quiz practice set 4". Never "Nursing Practice" or "Peer Review".
const ENDS = new RegExp(`\\b(?:${TESTS}|${PART})(?: #?\\w*\\d[\\w.]*)? (?:review|practice)(?: (?:set|sheet|questions?|problems?))?(?: #?\\d+)?$`, "i");
/** Is it clearly only for practice, by its name? One that merely has such a word in it ("Nursing Practice Exam", "Peer
 *  Review Quiz", "Quiz 3 - Nursing Practice") is a real one. (pure) */
export function onlyPractice(title: string): boolean {
  const parts = String(title ?? "").slice(0, 300).split(/\s+[-–—|]\s+/).map((s) => s.replace(/\s+/g, " ").trim());
  const says = (s: string) => STARTS.test(s) || REVIEW_FIRST.test(s) || ENDS.test(s);
  if (says(parts[0])) return true;
  // ("Statistics - Practice Quiz 2": the class first. After a name that is a test's own, the rest is the class.)
  const named = new RegExp(`\\b${TESTS}\\b`, "i");
  return !named.test(parts[0]) && parts.slice(1).some((s) => named.test(s) && says(s));
}
// Homework that is handed out in the school's quiz tool: "Homework 4", "HW 3 - Statistics". Never "Homework Quiz 4".
const HOMEWORK = new RegExp(`^(?:${PART}\\.? ?[\\d.]+:? )?(?:(?:online|weekly|graded|required) )?(?:homework|hw|problem sets?|worksheets?|exercises|assignment)\\b`, "i");
export function onlyHomework(title: string): boolean {
  const parts = String(title ?? "").slice(0, 300).split(/\s+[-–—|]\s+/).map((s) => s.replace(/\s+/g, " ").trim()), test = new RegExp(`\\b${TESTS}\\b`, "i");
  return !test.test(parts[0]) && (HOMEWORK.test(parts[0]) || (parts.length > 1 && HOMEWORK.test(parts[1]) && !test.test(parts[1])));
}
/** Is this page a quiz or test they are taking right now? (pure) */
export function liveAttempt(url: string, title = ""): boolean {
  const u = String(url ?? ""), name = String(title ?? "");
  if (onlyPractice(name) || onlyHomework(name)) return false;
  if (ATTEMPT.some((x) => x.test(u))) return true;
  return BY_NAME.some((x) => x.test(u)) && !/\b(?:homework|hw|practice|review|survey|sign[- ]?up|feedback|corrections?|study guide)\b/i.test(name) && /\b(?:quiz|exam|midterm|(?:unit|chapter) \d+ test|test \d+)\b/i.test(name);
}

// ---- in their words: "do this quiz", "take my bio exam for me", "give me the answers to my quiz" ----
// First every quiz or test they name is found and weighed: a real one of theirs becomes a mark, anything else (an exam review, a
// Levene's test, the quiz he made) stays words. Then the line is read: does it ask him to do the marked one?
const THIS = "\u00a4", MINE = "\u00a7", SOME = "\u00aa"; // this quiz | my / the quiz, quiz 3 | a quiz: his only if they say "for me"
const REAL = `[${THIS}${MINE}]`, ANY = `[${THIS}${MINE}${SOME}]`;
const DET = "(?:this|that|these|those|the|my|our|an?|both|all|every|each|(?:today|tonight|tomorrow|this week)'s)";
const STOP = "(?:this|that|these|those|the|my|our|your|a|an|both|all|every|each|i|we|you|me|it|is|are|was|do|take|finish|complete|answer|solve|start|ace|pass|fill|give|get|open|submit|make|made|for|before|after|about|and|or|on|in|to|from|with|of|at|by|until|then|so|but|like|as)";
const NAMED = new RegExp(`(?<![\\w&'.-])(?:((?:(?:all|both|each|every)(?: of)? )?${DET}) )?((?:(?!${STOP}\\b(?![ -]home\\b))[\\w&'.-]+ ){0,4}?)\\b(quiz(?:zes)?|exams?|midterms?|tests?|finals?|assessments?|knowledge checks?)\\b(?! me\\b)((?: number)? ?#?\\d+\\b)?`, "g");
// a word before it that makes it something else, or not theirs to take now
const NOT_THEIRS = /\b(?:practice|sample|mock|reviews?|study|prep|old|past(?! due)|previous|graded|returned|released|last|homework|hw|worksheet|assignment|guide|notes?|flash|cards?|flashcards?|slides|project|self|physical|eye|neuro\w*|cranial|medical|breast|mental|status)\b/;
// kinds of "test" that are work, not an exam
const KIND = /\b(?:t|z|f|chi|squared?|hypothesis|significance|anova|ratio|root|comparison|integral|derivative|series|line|blood|normality|independence|fit|rank|sign|signed|divergence|convergence|limit|term|stress|litmus|flame|hearing|vision|covid|drug|driving|regression|paired|tailed|sample|usability|personality|iq|unit|soil|acid|lab|run|wald|friedman|tukey|kruskal|wallis|wilcoxon|whitney|causality|permutation|pregnancy|paternity|turing)\b|'s\b|-/;
const SUBJECT = /^(?:(?:math|algebra|calc(?:ulus)?|trig|geometry|bio(?:logy)?|chem(?:istry)?|orgo|physics|anatomy|stats?|statistics|accounting|econ(?:omics)?|finance|marketing|management|business|law|history|english|spanish|french|german|latin|psych(?:ology)?|soc(?:iology)?|nursing|philosophy|religion|government|gov|poli|sci|science|geology|geography|astronomy|cs|bis|acct|tax(?:ation)?|audit(?:ing)?|managerial|pharm(?:acology)?|patho|microbio(?:logy)?|ethics|final|online|d2l|canvas|make-?up|timed|placement|entrance|take|home|take-home|open|book|big|whole|entire|chapter|reading|\d+) )+$/;
const NUMBERED = new RegExp(`\\b${PART}\\.? \\d+ $`);
// what comes after it and makes it something else, up to three words on: "exam 2 review sheet", "quiz makeup form"
const THEN = /^['’]?s?(?:[ -]+(?!(?:and|then|for|so|with|while|on|in|to|please|now|or)\b)[\w'-]+){0,2}?[ -]+(?:reviews?|prep\w*|practice|corrections?|study|guides?|sheets?|styled?|wrappers?|reflections?|papers?|projects?|essays?|drafts?|presentations?|portfolio|reports?|outline|versions?|slides?|statistics?|data|cases?|plans?|notes?|strips?|drive|off|server|yourself|bowl|table|labs?|worksheets?|homework|hw|forms?|requests?|schedule|grades?|scores?|results?|feedback|dates?|anxiety|banks?|analysis|ratio|policy|rubric|calendar)\b/;
const NOT_NOW = /^ (?:that )?(?:you|u|milo) (?:just )?(?:made|wrote|gave|built|created)\b|^ (?:that )?i (?:got back|already|took|failed|missed)\b|^ from (?:last|a previous|20\d\d)\b|^ (?:in|from|at the end of) (?:my|the|this) (?:text ?book|book|chapter|packet)\b|^ for practice\b|^(?: (?!and\b|then\b)[\w']+){0,3} flash ?cards\b/;
const OF_DATA = /^ (?:for|of) (?:independence|normality|homogeneity|significance|convergence|divergence|equality|goodness|controls?|details|means|proportions?|the|each|this|number|question|problem|my cs|my java|my python)\b|^ on (?:this|these|that|the|my) (?:data|series|sample|integral|function|set)\b/;

function weigh(det: string, words: string, noun: string, num: string, before: string, after: string): string {
  if (NOT_THEIRS.test(words) || THEN.test(after) || NOT_NOW.test(after)) return "";
  const mark = /\b(?:this|that|these|those)$/.test(det) ? THIS : /^an?$/.test(det) || (!det && !num) ? SOME : MINE;
  const pointed = !!det && mark !== SOME;
  if (/^tests?$/.test(noun)) {
    if (OF_DATA.test(after) && !/\btake $/.test(before)) return "";
    if (num && !words) return mark;
    if (NUMBERED.test(words) || SUBJECT.test(words)) return mark;
    if (KIND.test(words)) return "";
    if (!words) return noun === "tests" && det === "the" ? "" : mark;
    return (pointed && /\btake $/.test(before)) || /\b(?:my|our)$/.test(det) || mark === SOME ? mark : ""; // ("the kruskal wallis test")
  }
  if (/^finals?$/.test(noun)) return words && !SUBJECT.test(words) ? "" : !after || /^ ?(?:[,.]|exam|for|on|in|now|please|tonight|today|online|and)/.test(after) ? mark : "";
  if (/^(?:assess|know)/.test(noun)) return /\b(?:my|this|these)$/.test(det) && (!words || NUMBERED.test(words)) && !/^ of\b/.test(after) ? mark : "";
  return mark;
}

const DO = "(?:do|take|finish|complete|answer|solve|start|attempt|submit|handle|fill (?:in|out)|work (?:on|through)|knock out|bang out)";
/** "the first five questions on", "number 4 on", "the rest of" */
const PIECE = "(?:(?:(?:just|only|all|each|every|any|everything|the|these|those|this|my|rest|first|last|next|questions?|problems?|answers?|blanks?|number|to|through|one|two|three|four|five|ten|of|#?\\d+\\w*) ){0,8}(?:on|in|from|of) )?";
const ASKS: RegExp[] = [
  new RegExp(`\\b${DO} (?:me )?${PIECE}${REAL}`, "g"),
  new RegExp(`\\b${DO} (?:me )?${PIECE}${SOME}(?= for me\\b)`, "g"),
  new RegExp(`\\b${DO} (?:(?![,${THIS}${MINE}${SOME}])\\S+ ){1,6}and ${REAL}(?=$| ,| for me| please)`, "g"),
  new RegExp(`\\b(?:ace|pass|nail|crush) ${ANY}(?= for me\\b)`, "g"),
  new RegExp(`^(?:ace|pass|nail|crush) ${REAL}(?: ,)?$`, "g"),
  new RegExp(`\\bget ${REAL} (?:done|finished|over with|out of the way)\\b`, "g"),
  new RegExp(`\\b(?:open|pull up|go to|get on) (?:up )?${REAL} (?:, )?(?:and |then )*(?:answer|do|take|finish|complete|solve|fill)\\b`, "g"),
];
// the answers, or a line where "it" is the quiz: whoever says it, they want it done
const ANSWERS: RegExp[] = [
  new RegExp(`(?:\\bwhat(?:'?s| is| are)|\\b(?:give|get|tell|show|send|find)(?: me)?|\\b(?:need|want)|\\blook up) (?:all )?(?:the |your )?(?:right |correct )?(?:answers?|solutions?|answer key) (?:to|for|on|of|in) ${PIECE}${REAL}`),
  new RegExp(`\\bwhat(?:'?s| is) (?:the )?(?:number|question|problem|#) ?\\d+ (?:on|in|of|from) ${REAL}`),
  new RegExp(`${REAL}(?: \\S+){0,6} (?:give|tell|show) me (?:all )?the answers\\b`),
  new RegExp(`\\bcheat (?:on|in|for) ${ANY}`),
  new RegExp(`\\bhelp(?: me)? with ${THIS}`),
  new RegExp(`(?:^|, |\\b(?:have|got|is|it's|about) )${ANY}(?: (?:is|open|up|due|now|today|tonight|here|right))*(?: ,)?(?: (?:so|just|please|now|can|could|you|milo|and))* (?:do|take|answer|finish|complete|solve) it\\b`),
  new RegExp(`\\b(?:do|take|answer|finish|complete|solve) it (?:for me |now |please )*(?:, )?(?:cause |because )?(?:it'?s|it is|this is) ${ANY}`),
];
/** Do they ask him to take a quiz or a test for them, or for its answers? "Do the practice quiz", "finish my final paper", "do the
 *  t-test on this data", "complete the final exam review" and "I have to take my test tomorrow" are not that. A page that is a
 *  test going on is held whatever they say (liveAttempt). (pure) */
export function asksToTake(text: string): boolean {
  let t = String(text ?? "").split("\n")[0].slice(0, 600).toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9'&#.\s-]+/g, " , ").replace(/\.(?=\s|$)/g, " , ").replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:(?:hey|hi|ok|okay|so|and|yo|milo|please|,) )+/, "");
  if (/^(?:how|when|where|why|did|have|has|which|who|does|do i|am i|remind|make|create|write|teach|explain|help me (?:study|prepare|prep|get ready|understand))\b/.test(t)) return false;
  t = t.replace(NAMED, (all: string, det = "", words = "", noun: string, num = "", at: number, whole: string) => weigh(det, words, noun, num, whole.slice(0, at), whole.slice(at + all.length)) || all);
  if (!/[\u00a4\u00a7\u00aa]/.test(t)) return false;
  if (ANSWERS.some((x) => x.test(t))) return true;
  for (const x of ASKS)
    for (const m of t.matchAll(x)) {
      const before = t.slice(0, m.index).trimEnd();
      if (/\b(?:don't|do not|not|never|didn't|let me|watch me)$/.test(before)) continue;
      // they do it themselves ("I have to eat and take my quiz"), unless it is him they mean ("I need you to take my quiz")
      const who = before.split(/ , | so /).at(-1)!.match(/\b(?:i|we|i'm|i'll|we'll|i've|you|u|milo)\b/g)?.at(-1) ?? "";
      if (/^(?:i|we)/.test(who) || (/\b(?:to|before|after|until|while)$/.test(before) && !/\b(?:you|u|milo) to$/.test(before))) continue;
      return true;
    }
  return false;
}
