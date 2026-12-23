// One trip of Milo's hand on the page: scroll, let it settle, take the picture, and say what the scroll did (pageEnd.ts).
// The picture that proves the move is the one that is read. Everything of the Mac comes in through `MoveDeps`.

import { PageEnd, pageStep, stirs } from "./pageEnd";
import type { Box, Gray } from "./samePlace";

/** A picture of the screen: `scale` = its pixels per point, `mask` = around the mouse pointer (pixels). */
export type Picture<S> = { shot: S; gray: Gray; scale: number; mask: Box | null };
type Fail = { ok: false; text: string };
export type MoveDeps<S> = {
  look: () => Promise<{ ok: true; pic: Picture<S> } | Fail>;
  /** scroll by points (down is positive); false = it had to be a Page Down, nobody knows how far */
  scroll: (dy: number) => Promise<boolean>;
  /** he scrolled: how far he asked for, in points (absent = not known) */
  told: (by?: number) => void;
  wait: (ms: number) => Promise<unknown>;
  stopped?: () => boolean;
};
export type Moved<S> = {
  ok: true;
  pic: Picture<S>;
  /** the page is at its end in this direction */
  ended: boolean;
  /** it went somewhere, or another page came */
  moved: boolean;
  /** points, down is positive; a flip counts as a whole screen */
  travelled: number;
  /** another page came in one go: there is no distance */
  flip: boolean;
  /** pixels the page went, when one scroll did it and the distance was measured */
  dy: number | null;
  nothingNew: boolean;
};

export const STEP = 0.55; // of the area
const LONG = 0.9; // ... only to be sure that the page has ended
const TICK = 1100; // ms: a clock with seconds has gone on by then
const BLINK = 250; // ... and a text cursor has come or gone in one of the pictures in between
const FIRST_LOOK = 250, SETTLED = 900, AT_MOST = 1500; // ms after the scroll

/** The area in the pixels of a picture. `offset` = where the picture's corner is on the screen (points). */
export const areaPixels = (a: Box, offset: { x: number; y: number }, scale: number): Box => ({ x: (a.x - offset.x) * scale, y: (a.y - offset.y) * scale, width: a.width * scale, height: a.height * scale });

/** Wait until the page stands still, and take that picture. What goes on by itself (a video) comes back as boxes. */
export async function settle<S>(d: Pick<MoveDeps<S>, "look" | "wait">, area: (p: Picture<S>) => Box): Promise<{ ok: true; pic: Picture<S>; busy: Box[] } | Fail> {
  const start = Date.now();
  await d.wait(FIRST_LOOK);
  let one = await d.look();
  if (!one.ok) return one;
  for (;;) {
    const two = await d.look();
    if (!two.ok) return two;
    const { gray, scale } = two.pic, box = area(two.pic);
    const stands = pageStep(one.pic.gray, gray, box, scale, { masks: [one.pic.mask, two.pic.mask] }).kind !== "moved";
    const busy = stirs(one.pic.gray, gray, box, scale), late = Date.now() - start;
    if (stands || (late >= SETTLED && busy) || late >= AT_MOST) return { ok: true, pic: two.pic, busy: busy ?? [] };
    one = two;
  }
}

/** A few small words changed and nothing else. Look on for a moment, without a scroll: what changes again is a clock or a
 *  text cursor (it goes on the list and never counts again), what does not was changed by the scroll: another slide with
 *  other numbers. `explained`: with that list, is nothing left that changed? */
export async function ticking<S>(d: Pick<MoveDeps<S>, "look" | "wait">, pic: Picture<S>, box: Box, clocks: Box[], explained: () => boolean): Promise<boolean | Fail> {
  const start = Date.now();
  for (let n = 1; ; n++) {
    await d.wait(BLINK);
    const again = await d.look();
    if (!again.ok) return again;
    const busy = stirs(pic.gray, again.pic.gray, box, pic.scale) ?? [];
    clocks.push(...busy);
    if (busy.length && explained()) return true;
    if (n * BLINK >= TICK || Date.now() - start >= TICK) return false;
  }
}

/** Scroll the page up or down by one screen or so. A scroll that did not move it is tried once more, longer: then it has
 *  ended. `once`: one scroll whatever it did (the student's own problem is being looked for, not the end of the page). */
export async function moveOn<S>(d: MoveDeps<S>, before: Picture<S>, height: number, area: (p: Picture<S>) => Box, o: { up: boolean; once?: boolean; clocks?: Box[] }): Promise<Moved<S> | Fail> {
  const end = new PageEnd();
  let was = before, travelled = 0, known = true, flip = false, tries = 0;
  const sign = o.up ? -1 : 1, clocks = o.clocks ?? [];
  for (;;) {
    if (d.stopped?.()) return { ok: false, text: "Stopped." };
    const asked = Math.max(150, height * (tries++ ? LONG : STEP));
    const wheel = await d.scroll(sign * asked);
    d.told(wheel ? Math.round(asked) : undefined);
    const got = await settle(d, area);
    if (!got.ok) return got;
    const { pic, busy } = got;
    const judge = () => pageStep(was.gray, pic.gray, area(pic), pic.scale, { up: o.up, ...(wheel ? { asked } : {}), masks: [was.mask, pic.mask, ...busy, ...clocks] });
    let s = judge();
    if (s.kind !== "moved" && s.newInk && !o.once) {
      const ticks = await ticking(d, pic, area(pic), clocks, () => !judge().newInk);
      if (typeof ticks === "object") return ticks;
      s = ticks ? judge() : { kind: "moved", dy: null, newInk: true };
    }
    const ended = end.add(s);
    travelled += s.kind === "blank" ? sign * asked : s.dy === null ? sign * height : s.dy / pic.scale;
    known &&= s.kind !== "blank" && s.dy !== null;
    flip ||= s.dy === null;
    if (s.kind === "moved" || ended || o.once) return { ok: true, pic, ended, moved: s.kind === "moved", travelled, flip, dy: tries === 1 ? s.dy : null, nothingNew: known && !s.newInk };
    was = pic;
  }
}
