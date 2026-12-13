// Did Milo just hear HIMSELF? Right after you talk over him, his own voice can leak from the speakers into the
// mic and come back as "words". Those are thrown away and he finishes his line.
//
// Dec 7, Jake's Mac: a short request said over him ("do part b") shared two words with the line he was saying
// ("Part b. Determine the margin...") and was judged an echo by the old rule (60% of its words anywhere in his
// line). He threw it away and started the same line again: "I couldn't interrupt him".
// An echo is a PIECE OF HIS SENTENCE: words in the same order, next to each other. A request that happens to
// share a word or two is the student. (pure)
import { decideOnMac, isStop, type LessonState } from "../main/lessonDecider";

const words = (t: string) => String(t ?? "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);

/** The longest run of words that appears, in order and unbroken, in both. */
export function sharedRun(a: string[], b: string[]): number {
  let best = 0;
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) {
      let k = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
      if (k > best) best = k;
    }
  return best;
}
export function isEcho(heard: string, said: string): boolean {
  const h = words(heard), s = words(said);
  if (h.length < 2 || !s.length) return false; // one word is never enough to call it his own voice
  // short lines must be nearly all his words in a row; a longer one may have a misheard word at an end
  return sharedRun(h, s) >= (h.length <= 4 ? Math.max(2, Math.ceil(h.length * 0.7)) : Math.ceil(h.length * 0.6));
}

/** His own words coming back, checked against the last few lines he said (a line he finished a moment ago can
 *  come back as easily as the one he is on). For a line that arrives with no name during a lesson: that road has
 *  no other echo check (review, Dec 8: his own "Ready for part B? Why do we divide?" could have been taken for
 *  the student's). Also an echo: five of his words in a row, whatever else is around them. (pure) */
export function isEchoOfAny(heard: string, lines: string[]): boolean {
  const h = words(heard);
  // A question that quotes a few of his words ("wait, why the margin of error?") is the student asking about
  // them. It is his own voice only when nearly all of it is his words in a row (his own "Ready for part B?").
  const asks = /^(?:(?:wait|so|ok|okay|but|and|um|uh|hey) )*(?:why|what|how|where|which|when|is|are|does|do|did|can|could|should)\b/.test(h.join(" "));
  return lines.some((l) => {
    const run = sharedRun(h, words(l));
    return asks ? h.length >= 2 && run >= Math.ceil(h.length * 0.8) : isEcho(heard, l) || run >= 5;
  });
}

// ---- L1 (Dec 12, Jake: "I want Milo to be accurate and more private"): one echo rule for a no-name lesson line ----
// Day 1 (job 1a, F2 path d): a real reply begun under 1.5 s after he stopped that quoted a few of his words ("wait
// cost minus salvage", "yes, the margin of error") was thrown away as his echo, in silence. The rule now lives here
// (App.tsx lessonLineIn calls it). It can only keep more of the student's real replies: a line said over him, or
// one he spoke during, keeps the old rule exactly, and his own voice coming back is still dropped.
// (Round 2, PR #178 review: a fast reply that is only a PIECE of one of his recent lines, "how did we get" or "um
// what's the next step", is his voice coming back too, whatever his last line was. Only these few replies quote
// him and are still the student's: a yes to his ready line, one of the two things he offered ("..., A or B?"), and
// a piece of his line after a word of the student's own that he never leads with ("yes", "wait", "so it's").)
/** What whisper writes for a breath or a hum in front of a line: never a word of anyone's. */
const FILLER = new Set("um uh uhm umm hmm hm mm er erm ah".split(" "));
/** Words in front that are the student's own, never his: he never starts a line with these (he does start with
 *  "so", "and", "okay", "no", "right", "but", "the", "i", so a piece of his line led by one of those is still his).
 *  "so" counts only with another of these after it ("so it's ..."). */
const STUDENT_LEAD = new Set("yes yeah yep yup yea wait it's its oh nope".split(" "));
/** Lead words taken off when checking for his whole sentence said back (dropping more there is always safe). */
const ANY_LEAD = new Set("yes yeah yep yup ok okay sure alright so wait um uh oh well but and no nope right it's its it is the a i i'm hmm".split(" "));
/** Small words whisper hangs on the end of a clip of his ("the margin of error the"): never an answer's own word. */
const SMALL = new Set("the a an or and of to is it".split(" "));
const AFFIRM = new Set("yes yeah yep yup ok okay sure alright".split(" "));
const sentences = (line: string) => String(line ?? "").split(/(?<=[.?!])\s+/).map((x) => x.trim()).filter(Boolean);
/** All of a sentence of his, nearly word for word (a misheard word allowed on a long one). */
const isWholeSentence = (h: string[], sent: string) => {
  const s = words(sent);
  if (h.length < 2 || s.length < 2) return false;
  return sharedRun(h, s) >= Math.max(2, Math.ceil(0.8 * Math.max(h.length, s.length)));
};
const stripLead = (h: string[], lead: Set<string>) => {
  let i = 0;
  while (i < h.length - 1 && lead.has(h[i])) i++;
  return h.slice(i);
};
/** Every word of `h`, in order and unbroken, somewhere in one line of his (at least `min` words). */
const wholePiece = (h: string[], his: string[], min: number) => h.length >= min && his.some((l) => sharedRun(h, words(l)) === h.length);
/** His last line's last question, if it is one. */
const lastQuestion = (his: string[]) => sentences(his.at(-1) ?? "").filter((x) => x.endsWith("?")).at(-1) ?? "";
/** The two things he offered in his last question, "..., A or B?" (the choice comes after a comma: "Do you want to
 *  do part b or part c next?" offers no list of its own, and a piece of it said back is his echo). */
function offered(his: string[]): string[][] {
  const q = lastQuestion(his).replace(/\?$/, "");
  const list = q.includes(",") ? q.slice(q.lastIndexOf(",") + 1) : "";
  const parts = words(list).join(" ").split(/ or /);
  return parts.length === 2 && parts.every((x) => x.trim()) ? parts.map((x) => x.trim().split(" ")) : [];
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
type Heard = { over: boolean; sinceHim: number; hisVoice?: boolean } | undefined;
/** While he waits on his ready line ("Ready for part C?"): "ok ready for part c" / "yes, ready for part c" is a
 *  yes said back with his words, not his echo. Only that line: after any other question of his ("What's the next
 *  step?") "okay so what's the next step" is not a yes. (pure) */
export function affirmsHisQuestion(text: string, his: string[], st: LessonState): boolean {
  if (!st.waiting) return false;
  const h = words(text);
  if (h.length < 2 || !AFFIRM.has(h[0])) return false;
  const q = lastQuestion(his);
  if (!/^ready for part [a-z0-9]{1,4}$/.test(words(q).join(" "))) return false;
  return isWholeSentence(stripLead(h, AFFIRM), q);
}
/** Throw a no-name lesson line away as his own echo? (true = his voice came back; never move the lesson on it.)
 *  `his`: his last few lines. `heard`: how the mic heard it. (pure)
 *  - Said over him, or he spoke during it: the old rule (only a plain "stop" is theirs; else isEchoOfAny).
 *  - A reply begun 1.5 s or more after he stopped: the student's.
 *  - A reply in the first 1.5 s: a stop or a lesson control is theirs; a yes to his ready line is theirs; his whole
 *    sentence, five of his words in a row, or a reply that is only a piece (3+ words) of one of his last lines
 *    (a hum in front aside) is his echo, except exactly one of the two things he offered; a piece of his line
 *    after a word of the student's own, or one thing he offered with a word or two after it, is theirs; anything
 *    else, the old rule. */
export function lessonLineEcho(text: string, his: string[], heard: Heard, st: LessonState): boolean {
  const over = heard ? heard.over || !!heard.hisVoice : true;
  const stopWord = isStop(text);
  if (over) return !stopWord && isEchoOfAny(text, his);
  if ((heard?.sinceHim ?? 0) >= 1500 || stopWord || decideOnMac(text, st)) return false;
  if (affirmsHisQuestion(text, his, st)) return false;
  const h = words(text);
  const c = stripLead(h, FILLER); // (a hum in front is no word of anyone's)
  const core = stripLead(h, ANY_LEAD);
  for (const l of his) {
    if (sharedRun(h, words(l)) >= 5) return true;
    for (const s of sentences(l)) if (isWholeSentence(h, s) || isWholeSentence(core, s)) return true;
  }
  const opts = offered(his);
  if (c.length >= 1 && opts.some((o) => same(c, o))) return false; // (exactly one of the two he offered)
  if (wholePiece(c, his, 3)) return true; // (only a piece of one of his lines: his voice coming back)
  // a word of the student's own in front ("wait", "yes", "so it's"), then only a piece of his line
  // (a lead word that runs on into the piece in his own line is his: "so it's the sample" after his "It's the
  // sample proportion" is all his but the "so")
  let i = c[0] === "so" && STUDENT_LEAD.has(c[1] ?? "") ? 1 : 0;
  while (i < c.length && STUDENT_LEAD.has(c[i])) i++;
  if (i > 0 && wholePiece(c.slice(i), his, 2) && !wholePiece(c.slice(i - 1), his, 2)) return false;
  // one of the two he offered, then a word or two that are not his line going on ("the margin of error first", not
  // "90 or"), and not the other one
  const lead = opts.find((o) => same(c.slice(0, o.length), o));
  const tail = lead ? c.slice(lead.length) : [];
  if (lead && tail.length <= 2 && !tail.some((x) => FILLER.has(x) || SMALL.has(x)) && !wholePiece(c, his, 1) && !opts.some((o) => o !== lead && sharedRun(c, o) === o.length)) return false;
  return isEchoOfAny(text, his) || (c.length < h.length && isEchoOfAny(c.join(" "), his));
}
