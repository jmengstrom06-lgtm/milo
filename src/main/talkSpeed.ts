// How fast Milo talks: "slow down" / "talk faster" (Dec 9, Jake: match the big voice assistants). One setting for
// all three voices (on-Mac Kokoro, ElevenLabs, the Mac's own voice), saved with the other prefs. (pure, no electron)

/** The steps, slowest to fastest. 1 is how he always talked. */
export const TALK_SPEEDS = [0.8, 0.9, 1, 1.1, 1.2] as const;
let current = 1;
export const talkSpeed = () => current;
export const validSpeed = (x: unknown): x is number => typeof x === "number" && (TALK_SPEEDS as readonly number[]).includes(x);
export function setTalkSpeed(x: unknown) {
  if (validSpeed(x)) current = x;
}
/** One step slower (-1), faster (+1), or back to normal (0). Stays at the ends. (pure) */
export function stepSpeed(from: number, dir: -1 | 0 | 1): number {
  if (dir === 0) return 1;
  const i = Math.max(0, (TALK_SPEEDS as readonly number[]).indexOf(validSpeed(from) ? from : 1));
  return TALK_SPEEDS[Math.min(TALK_SPEEDS.length - 1, Math.max(0, i + dir))];
}
/** ElevenLabs' speed (its own range is 0.7 to 1.2; he was set to 1.05). (pure) */
export const elevenSpeed = (s: number) => Math.round(Math.min(1.2, Math.max(0.7, 1.05 * s)) * 100) / 100;
/** The Mac voice's words a minute (he was set to 185). (pure) */
export const sayRate = (s: number) => Math.round(185 * s);
/** What he says when the speed changes. (pure) */
export function speedLine(from: number, to: number, dir: -1 | 0 | 1): string {
  if (dir === 0) return to === from ? "This is my normal speed." : "Okay, back to normal speed.";
  if (to === from) return dir < 0 ? "That's as slow as I go." : "That's as fast as I go.";
  return dir < 0 ? "Okay, slower." : "Okay, a little faster.";
}
