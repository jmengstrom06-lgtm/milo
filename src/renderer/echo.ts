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
/** A word of the student's own in front of a reply: his own voice coming back never adds one. */
const OWN_LEAD = new Set("yes yeah yep yup ok okay sure alright so wait um uh oh well but and no nope right it's its it is the a i i'm hmm".split(" "));
const AFFIRM = new Set("yes yeah yep yup ok okay sure alright".split(" "));
const sentences = (line: string) => String(line ?? "").split(/(?<=[.?!])\s+/).map((x) => x.trim()).filter(Boolean);
/** All of a sentence of his, nearly word for word (a misheard word allowed on a long one). */
const isWholeSentence = (h: string[], sent: string) => {
  const s = words(sent);
  if (h.length < 2 || s.length < 2) return false;
  return sharedRun(h, s) >= Math.max(2, Math.ceil(0.8 * Math.max(h.length, s.length)));
};
const stripLead = (h: string[]) => {
  let i = 0;
  while (i < h.length - 1 && OWN_LEAD.has(h[i])) i++;
  return h.slice(i);
};
type Heard = { over: boolean; sinceHim: number; hisVoice?: boolean } | undefined;
/** While he waits on his own question ("Ready for part C?"): "ok ready for part c" / "yes, ready for part c" is a
 *  yes said back with his words, not his echo. (pure) */
export function affirmsHisQuestion(text: string, his: string[], st: LessonState): boolean {
  if (!st.waiting) return false;
  const h = words(text);
  if (h.length < 2 || !AFFIRM.has(h[0])) return false;
  let i = 0;
  while (i < h.length - 1 && AFFIRM.has(h[i])) i++;
  const rest = h.slice(i);
  const last = his.at(-1) ?? "";
  const q = sentences(last).filter((x) => x.endsWith("?")).at(-1);
  return !!q && isWholeSentence(rest, q);
}
/** Throw a no-name lesson line away as his own echo? (true = his voice came back; never move the lesson on it.)
 *  `his`: his last few lines. `heard`: how the mic heard it. (pure)
 *  - Said over him, or he spoke during it: the old rule (only a plain "stop" is theirs; else isEchoOfAny).
 *  - A reply begun 1.5 s or more after he stopped: the student's.
 *  - A reply in the first 1.5 s: a stop or a lesson control is theirs; a yes to his question is theirs; his whole
 *    sentence, or five of his words in a row, is his echo; a reply with a word of its own in front, or one that
 *    answers his question, is theirs; anything else, the old rule. */
export function lessonLineEcho(text: string, his: string[], heard: Heard, st: LessonState): boolean {
  const over = heard ? heard.over || !!heard.hisVoice : true;
  const stopWord = isStop(text);
  if (over) return !stopWord && isEchoOfAny(text, his);
  if ((heard?.sinceHim ?? 0) >= 1500 || stopWord || decideOnMac(text, st)) return false;
  if (affirmsHisQuestion(text, his, st)) return false;
  const h = words(text);
  if (h.length < 2) return false; // (one word is never enough to call it his own voice)
  const core = stripLead(h);
  for (const l of his) {
    if (sharedRun(h, words(l)) >= 5) return true;
    for (const s of sentences(l)) if (isWholeSentence(h, s) || isWholeSentence(core, s)) return true;
  }
  const asked = /\?\s*$/.test(String(his.at(-1) ?? "").trim());
  if (OWN_LEAD.has(h[0]) || asked) return false;
  return isEchoOfAny(text, his);
}
