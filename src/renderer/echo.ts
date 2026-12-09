// Did Milo just hear HIMSELF? Right after you talk over him, his own voice can leak from the speakers into the
// mic and come back as "words". Those are thrown away and he finishes his line.
//
// Dec 7, Jake's Mac: a short request said over him ("do part b") shared two words with the line he was saying
// ("Part b. Determine the margin...") and was judged an echo by the old rule (60% of its words anywhere in his
// line). He threw it away and started the same line again: "I couldn't interrupt him".
// An echo is a PIECE OF HIS SENTENCE: words in the same order, next to each other. A request that happens to
// share a word or two is the student. (pure)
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
