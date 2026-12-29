/** Pure (no Electron): safe to unit test.
 *  A quiz or an exam is the student's alone: Milo gets them ready for it and never takes one. Two ways to know: the page in
 *  front is an attempt that is going on, or their own words ask him to take it. Practice, sample, mock and review ones are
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
const NOUN = /\b(?:quiz(?:zes)?|exams?|midterms?|tests?|finals?|assessments?)\b/i;
const FOR_PRACTICE = /\b(?:practice|sample|mock|review)\b/i;
/** "Practice Quiz 2", "Exam 1 Review", "Chapter 5 Review". Not "Quiz 3 - Nursing Practice" (the class is called that). (pure) */
export function onlyPractice(title: string): boolean {
  const name = String(title ?? "").split(/\s+[-–—|]\s+/)[0];
  if (/\b(?:practice|sample|mock|review|study)\s+(?:\w+\s+){0,2}?(?:quiz(?:zes)?|tests?|exams?|midterms?|finals?|questions?|problems?|set|attempt|assessments?)\b/i.test(name)) return true;
  if (/\b(?:quiz|test|exam|midterm|final)(?:\s+\w*\d\w*)?\s+(?:review|practice)\b/i.test(name)) return true;
  return FOR_PRACTICE.test(name) && !NOUN.test(name);
}
/** Is this page a quiz or test they are taking right now? (pure) */
export const liveAttempt = (url: string, title = ""): boolean => ATTEMPT.some((x) => x.test(String(url ?? ""))) && !onlyPractice(title);

// ---- in their words: "do this quiz", "take my bio exam for me", "answer all the questions on this test" ----
const DO = "(?:do|take|finish|complete|answer|solve|start|ace|fill (?:in|out))";
const SOME = "(?:(?:just |only )?(?:all |each |every |any |everything )?(?:of )?(?:the |these |this |those |my )?(?:rest|questions?|problems?|answers?|everything|(?:number|question|problem|#) ?\\d+\\w*)? ?(?:on|in|from|of|for(?= th(?:is|at)\\b)) )";
const WHOSE = "(?:this|that|the|my|our|these|today'?s|tonight'?s|tomorrow'?s)";
// what may stand before the noun: the class, a number, "online"... never a word that makes it something else
const NOT_BEFORE = "(?!(?:practice|sample|mock|review|study|prep|homework|hw|assignment|worksheet|essay|paper|guide|notes?|flash ?cards?|slides|reading|project|report|lab|for|before|after|about|and|or|on|in|to|from|with|of|until|t|z|f|chi|squared?|hypothesis|significance|anova|ratio|root|comparison|integral|derivative|series|line|blood|normality|independence|fit|rank|sign|signed|wilcoxon|whitney|divergence|convergence|limit|term|stress|litmus|flame|hearing|covid|drug|driving|regression|paired|tailed|usability|personality|unit(?= tests?))\\b)";
const NOT_AFTER = "(?!['’]?s?[ -]+(?:review|reviews|prep\\w*|corrections?|study|guide|reflections?|papers?|projects?|essays?|drafts?|presentations?|portfolio|reports?|statistics?|data|cases?|plan|off|notes|strip|drive|of|for (?:independence|normality|homogeneity|significance|convergence|equality|goodness)|problems? (?:for|from) (?:practice|homework))\\b)";
const TAKES = new RegExp(`\\b(${DO}) (?:me )?${SOME}?(?:(?:${WHOSE}|whole|entire) ){0,3}((?:${NOT_BEFORE}[\\w&'.-]+ ){0,4}?)(quiz|exams?|midterms?|tests?|finals?)\\b(?=( ?#?\\d+)?)${NOT_AFTER}`, "gi");
/** Do they ask him to take a quiz or a test for them? "Do the practice quiz", "finish my final paper", "do the t-test on this data",
 *  "when do I take my exam" and "I have to take my test tomorrow" are not that. (pure) */
export function asksToTake(text: string): boolean {
  const t = String(text ?? "").split("\n")[0].slice(0, 600).toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9'&#.\s-]+/g, " , ").replace(/\s+/g, " ").trim();
  if (/^(?:(?:hey |ok(?:ay)? |so |and )*(?:milo ,? ?)?)(?:how|when|what|where|why|did|have|has|should|which|who|is|are|was|will|do i|does|am|remind|make|create|write|teach|explain|help me (?:study|prepare|get ready))\b/.test(t)) return false;
  for (const m of t.matchAll(TAKES)) {
    const before = t.slice(0, m.index).trimEnd(), noun = m[3], after = t.slice(m.index + m[0].length);
    // they do it themselves, or say not to
    if (/\b(?:i|we|i'll|we'll|i'm|to|gotta|i can|i should|before|after|until|while|don't|not|never|didn't)$/.test(before) && !/\b(?:you|u|milo) to$/.test(before)) continue;
    // with nothing that points at one ("take a quiz on chapter 4", "do test prep") it is not one of theirs
    if (!new RegExp(`\\b(?:${WHOSE}|whole|entire)\\b`).test(m[0]) && !/^ ?#?\d/.test(after) && !/^,? ?for me\b/.test(after)) continue;
    if (/\b(?:a|an)\b/.test(m[0]) && !/for me\b/.test(after)) continue;
    // "final" alone: the exam, not "the final step"
    if (/^finals?$/.test(noun) && after && !/^ ?(?:[,.]|exam|for|on|in|now|please|tonight|today|online)/.test(after)) continue;
    // "the exam" after "for" etc. never gets here; a plain word after "test" makes it something else ("the test question bank")
    return true;
  }
  return false;
}
