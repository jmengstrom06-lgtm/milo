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
  if (dir === 0) return to === from ? "This is already my usual speed." : "Okay, my usual speed.";
  if (to === from) return dir < 0 ? "That's as slow as I go." : "That's as fast as I go.";
  // (not "Okay, slower.": that is itself a speed command, and an echo of it could step again. Dec 9 review.)
  return dir < 0 ? "Sure, I'll slow down." : "Sure, I'll pick it up a little.";
}

/** Clean a line the way people say it: lead-ins ("Milo, can you please", "whoa", "wait"), tails ("please", "I
 *  can't keep up"), and "a little" / "a bit" in the middle. (pure) */
function cleanAsk(text: string): string {
  return text.toLowerCase().replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:hey )?milo|ok|okay|um|uh|can you|could you|would you|please|yo|hey|wait|whoa|woah|dude)(?: (?:(?:hey )?milo|ok|okay|um|uh|can you|could you|would you|please|yo|hey|wait|whoa|woah|dude))* /, "")
    .replace(/(?: (?:please|for me|milo|thanks|thank you|i can'?t keep up|i'?m lost|a little(?: bit)?|a bit))+$/, "")
    .replace(/\b(?:a little(?: bit)?|a bit) /g, "");
}
/** "slow down" / "talk slower" (-1), "talk faster" (+1), "normal speed" (0), or null. The whole ask, with or
 *  without "Milo"; never "slow down the video" or "we talked faster than her". (pure) */
export function talkSpeedAsked(text: string): -1 | 0 | 1 | null {
  const t = cleanAsk(text);
  if (/^(?:slow down|slow it down|talk slower|speak slower|go slower|talk more slowly|speak more slowly|slower|not so fast|you'?re (?:talking |going )?too fast|you talk too fast|that'?s too fast|too fast)$/.test(t)) return -1;
  if (/^(?:talk faster|speak faster|talk quicker|speak quicker|you can talk faster|you'?re (?:talking )?too slow|you talk too slow|that'?s too slow|too slow)$/.test(t)) return 1;
  if (/^(?:(?:talk|speak) (?:at )?(?:your )?normal(?: speed)?|(?:talk|speak) normally|normal speed|regular speed|(?:go )?back to (?:your )?normal(?: speed)?)$/.test(t)) return 0;
  return null;
}
/** A one-word kind of ask ("slower", "too fast") that could just as well be an ANSWER ("faster or slower?"). (pure) */
export const isBareSpeed = (text: string) => /^(?:slower|faster|too fast|too slow)$/.test(cleanAsk(text));
