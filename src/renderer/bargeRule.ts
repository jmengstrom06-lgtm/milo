// When does the student count as talking over Milo? By loudness in the mic, against his own voice leaking into
// it ("echo") and how loud the student usually is. (pure)
//
// Three real misses on Jake's Mac, each logged (barge_missed):
//  - Dec 8 a.m.: his voice in the mic 0.101, the student's peak 0.152, the bar 0.223 (2.2 times his voice).
//  - Dec 8 p.m.: the bar was fine (0.062) and the student crossed it on 7 frames, but never 6 IN A ROW: speech
//    has gaps between syllables, and the rule asked for one unbroken stretch. "I couldn't interrupt him on B."
//  - Dec 8 p.m.: "his voice" was measured at 0.143 on a short line, above the student's own usual 0.093: the
//    student was already talking while it was being measured, so their voice was taken for his. Bar 0.230.
// The rule now:
//  1. The bar is 1.6 times his voice in the mic, or 0.7 of the student's usual level, whichever is higher.
//  2. "His voice" is never taken to be louder than 1.2 times the student's usual level (it was the student).
//  3. Talking over him = the bar crossed on 4 of the last 8 frames (about half a second), gaps allowed.
//     Clearly louder (1.6 times the bar): 3 frames in a row is enough, as before.
// What loudness can NOT do: when his voice in the mic really is as loud as the student's, no bar separates them.
// Saying "Milo" over him is the plan for that (docs/engineering/INTERRUPT_BY_NAME.md).
export const ECHO_TIMES = 1.6;
export const ECHO_CAP_TIMES = 1.2;
export const BARGE_WINDOW = 8;
export const BARGE_HITS = 4;
/** `floor` = how loud his own voice has PROVEN to be in this mic: the loudness that set off an interruption which
 *  turned out to be his own words coming back (the echo check). It is never capped: with loud speakers his voice
 *  really is louder than the student's, and after one such false alarm the bar sits above it for the session.
 *  (Review, Dec 8: with the cap alone he could keep interrupting himself.) */
export function bargeBar(echo: number, userLevel: number, floor = 0): { thresh: number; byEcho: boolean } {
  const base = Math.max(0.05, userLevel * 0.7);
  const his = Math.max(floor, userLevel > 0 ? Math.min(echo, userLevel * ECHO_CAP_TIMES) : echo);
  const byEcho = his * ECHO_TIMES > base;
  return { thresh: byEcho ? his * ECHO_TIMES : base, byEcho };
}
/** The last frames, loud or not: is that someone talking over him? (pure) */
export function talkedOver(hits: boolean[]): boolean {
  return hits.slice(-BARGE_WINDOW).filter(Boolean).length >= BARGE_HITS;
}
