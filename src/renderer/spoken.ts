// Was Milo stopped in the middle of a line? voice.ts counts every stop of his voice here ("Milo, stop", Esc, being talked
// over, another line that takes over), so a lesson can wait where he was instead of going on to the next point. Nothing
// is spoken from here. (On its own: voice.ts needs a window as soon as it loads.)
let stops = 0;
let stop: (() => void) | null = null;
export const noteStop = () => void stops++;
export const stopCount = () => stops;
/** voice.ts says how his voice is stopped; the Pause button of a lesson uses that same stop. */
export const setStopper = (fn: () => void) => void (stop = fn);
export const stopTalking = () => stop?.();
