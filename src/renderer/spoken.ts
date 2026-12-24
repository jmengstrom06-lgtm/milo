// Was Milo stopped in the middle of a line? voice.ts tells every stop of his voice here ("Milo, stop", Esc, being talked
// over, another line that takes over), so a lesson can wait where he was instead of going on to the next point. Nothing
// is spoken from here. (On its own: voice.ts needs a window as soon as it loads.)
const waiting = new Set<() => void>();
let stop: (() => void) | null = null;
export const noteStop = () => {
  const now = [...waiting];
  waiting.clear();
  now.forEach((f) => f());
};
/** voice.ts says how his voice is stopped; the Pause button of a lesson uses that same stop. */
export const setStopper = (fn: () => void) => void (stop = fn);
export const stopTalking = () => stop?.();
/** Asked right after a line began: true when it was said to its end, false as soon as it is stopped. (With his voice off a
 *  line only stands on screen for a while: a stop ends that wait too.) */
export function saidWhole(line: Promise<unknown>): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const cut = () => resolve(false);
    waiting.add(cut);
    line.then(() => resolve(true), reject).finally(() => waiting.delete(cut));
  });
}
