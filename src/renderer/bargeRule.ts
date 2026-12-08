// When does the student count as talking over Milo? By loudness in the mic, against his own voice leaking into
// it ("echo") and how loud the student usually is. (pure)
//
// Dec 8, Jake's Mac (the first try that fell short and was logged): his voice in the mic 0.101, the student's
// peak 0.152, the bar 0.223 (2.2 times his voice). A normal voice could not interrupt him.
// Now: 1.6 times his voice. Because that is closer to his own level, a bar set by his voice needs the student
// for longer (6 frames, about 390 ms, instead of 4) so one loud syllable of his own can't trip it. A bar set by
// the student's own usual level is unchanged.
// What loudness can NOT do: when his voice in the mic is as loud as the student's, no bar separates them.
// (Saying "Milo" over him is the plan for that: the on-Mac name detector, not loudness.)
export const ECHO_TIMES = 1.6;
export const BARGE_FRAMES = 4; // ~260 ms of you talking over him (a quick "stop" is ~300 ms)
export const BARGE_FRAMES_ECHO = 6; // ~390 ms when the bar is his own voice
export function bargeBar(echo: number, userLevel: number): { thresh: number; need: number; byEcho: boolean } {
  const base = Math.max(0.05, userLevel * 0.7);
  const byEcho = echo * ECHO_TIMES > base;
  return { thresh: byEcho ? echo * ECHO_TIMES : base, need: byEcho ? BARGE_FRAMES_ECHO : BARGE_FRAMES, byEcho };
}
