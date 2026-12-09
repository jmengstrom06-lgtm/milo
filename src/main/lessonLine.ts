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

/** Words people use when they ask about a step of a worked problem, whatever the subject. */
const WORK_TALK =
  /\b(?:divid\w*|multipl\w*|add(?:ed|ing)?|subtract\w*|plug\w*|formula|equation|answer|step|part|number|value|square|root|percent\w*|decimal|round\w*|estimate|sample|solve\w*|calculat\w*|explain\w*|understand|confus\w*|lost|again|slower|example)\b|\b(?:why|how|where) (?:did|do|does|would|are|is) (?:you|we|that|this|it|the)\b|\bcome from\b|\bget that\b|\bwhat (?:does|is|did) (?:that|this|it)\b|\bwhat do you mean\b|\bwhat's that\b|\bmeans?\b|\d/;

/** Is this line (already read on this Mac) plainly said to him about the lesson? `about` = the lesson's own recent
 *  words (its topic and the lines he just said), which never leave the Mac for this. (pure) */
export function lessonLine(text: string, about: string): boolean {
  const raw = String(text ?? "").trim();
  const n = raw.split(/\s+/).filter(Boolean).length;
  if (n < 1 || n > 30) return false;
  // a control: stop, keep going, a move, explain again, do it, a part by name
  if (isStop(raw) || isResume(raw) || isReexplain(raw) || isDoIt(raw) || parseLessonNav(raw, {}) || (wantedPart(raw) && n <= 8)) return true;
  // "explain that again" / "say that slower" / "can you repeat it"
  if (n <= 10 && /^(?:(?:can|could|would) you |please )?(?:explain|repeat|say|show|tell me|go over)\b.*\b(?:again|that|it|this|slower|differently|different way|one more time)\b/.test(raw.toLowerCase().replace(/[^a-z' ]+/g, " ").trim())) return true;
  // a question, and it is about the work
  if (!isQuestion(raw) || n < 2) return false;
  if (WORK_TALK.test(raw.toLowerCase())) return true;
  const theirs = new Set(content(about));
  return content(raw).some((w) => theirs.has(w));
}
