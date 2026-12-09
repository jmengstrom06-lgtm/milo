// When is the student done talking? After "Milo" was heard on this Mac (or in the go-ahead window it opened),
// Flux's end-of-turn decides, and the mic's own backstop steps in after 700 ms of quiet. If the words so far stop
// mid-thought ("... and", "so", "um"), it waits up to 1.5 s more. Before a wake, the longer rules of
// src/renderer/ears.ts stay (room talk must never be cut into pieces that look like requests). (pure)

export const BACKSTOP_MS = 700;
export const MID_THOUGHT_MS = 1500;

const MID = /(?:^|[\s,])(?:and|so|the|of|to|um+|uh+|uhm+|erm*|like)[\s,.…-]*$/i;
/** The words so far end in the middle of a thought. (pure) */
export const midThought = (words: string) => MID.test(words.trim().replace(/[.…]+$/, "")) || /,\s*$/.test(words);

/** How long a quiet stretch ends the line (ms), after a wake. (pure) */
export function afterWakeQuietMs(words: string): number {
  return BACKSTOP_MS + (midThought(words) ? MID_THOUGHT_MS : 0);
}
