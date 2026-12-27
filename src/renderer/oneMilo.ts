// One Milo: he is drawn in Home base or on the student's screen, never in both. Home owns the truth about its own
// window (can it be seen, has he walked off yet) and tells the screen; the screen tells home when it needs him.
//   home   -> screen: { here, front, reads, rec, open }   screen -> home: { out }
// The screen draws him exactly when home doesn't. Only his body: cards, answers and the mic sign always stay.

export type HomeWhere = {
  /** he is drawn in Home base, and that window can be seen */
  here: boolean;
  /** Home base is the window the student is using */
  front: boolean;
  /** what he says is already readable there (an open chat, the voice screen) */
  reads: boolean;
  /** what home believes the screen last asked for (so a message that got lost is sent again) */
  out: boolean;
  /** Home base is recording an answer (Write Like Me): the wake listener looks away until it ends */
  rec: boolean;
  /** Home base is open and can be seen, whether he is in it or out working */
  open: boolean;
};
export const NOT_HOME: HomeWhere = { open: false, here: false, front: false, reads: false, out: false, rec: false };

/** A message from home, or nothing: anything malformed means he is not there, so he can never vanish from both. */
export function readWhere(a: unknown): HomeWhere | null {
  const m = a as { kind?: unknown } & Partial<Record<keyof HomeWhere, unknown>>;
  if (!m || m.kind !== "where") return null;
  return { here: m.here === true, front: m.front === true, reads: m.reads === true, out: m.out === true, rec: m.rec === true, open: m.open === true };
}

export type ScreenState = {
  /** needs him wherever the student is: his work, or a card that hangs on him */
  work: boolean;
  /** talk: a line, a listening mic. With Home base in front, he stays home for it */
  talk: boolean;
};
export const screenNeeds = (s: ScreenState, home: HomeWhere): boolean => s.work || (s.talk && !home.front);
export const drawnOnScreen = (home: HomeWhere): boolean => !home.here;
/** His words on the screen: hidden only when this very line was sent home and can be read there, in front of the student.
 *  A line home never got ("I stopped listening") always shows here. */
export const bubbleOnScreen = (home: HomeWhere, sentHome: boolean): boolean => !(sentHome && home.here && home.front && home.reads);
/** Where the window catches the mouse for him. In home he has no spot here: clicks belong to the app underneath. */
export const spotFor = (home: HomeWhere, r: { x: number; y: number; width: number; height: number }) => (drawnOnScreen(home) ? r : { x: -99999, y: -99999, width: 0, height: 0 });
