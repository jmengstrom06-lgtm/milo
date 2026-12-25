// Which window a homework run belongs to (Dec 24: the questions were on the left, and he scrolled the chat on the right,
// the last app in front). THE QUESTIONS choose the window, once, and the whole run stays in it.
//
// Pure: no screen, no AI. All boxes and points are SCREEN POINTS. A list of windows is front to back, never Milo's own.

export type Rect = { x: number; y: number; width: number; height: number };
export type Win = { id: number; app: string; title: string; box: Rect };
type Point = { x: number; y: number };

const TINY = { width: 120, height: 90 }; // points: no homework in a window (or in what shows of it) smaller than this
const SLIVER = 0.03; // of the screen: nor in this little of it
const FILLS = 0.85; // of the screen: the front window is all there is to see (areaRules.ts, worthFocusing)
const REAL = 40; // points: a frame has to be bigger than this
const BUBBLE = 0.25; // of a window: a smaller one of the same app inside it is a part of it (a video call bubble, a popup)
const GRID = 20; // points between two places the pointer may go to

export const middle = (b: Rect): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const size = (b: Rect) => b.width * b.height;
/** The part of `a` that is inside `b`. null = nothing. */
export function cut(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x, height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}
/** What is left of `a` when `b` covers a part of it: above, below, left and right of it. */
function minus(a: Rect, b: Rect): Rect[] {
  const c = cut(a, b);
  if (!c) return [a];
  return [
    { ...a, height: c.y - a.y },
    { ...a, y: c.y + c.height, height: a.y + a.height - c.y - c.height },
    { ...c, x: a.x, width: c.x - a.x },
    { ...c, x: c.x + c.width, width: a.x + a.width - c.x - c.width },
  ].filter((r) => r.width > 0 && r.height > 0);
}

/** The windows the student can see. `share` = the visible part, 0 to 1 of the screen. Hidden and tiny ones are left out. */
export function visibleWindows(list: Win[], screen: Rect): { win: Win; share: number }[] {
  return list.flatMap((win, i) => {
    const on = cut(win.box, screen);
    const parts = list.slice(0, i).reduce((left, front) => left.flatMap((p) => minus(p, front.box)), on ? [on] : []);
    const share = parts.reduce((sum, p) => sum + size(p), 0) / size(screen);
    const wide = Math.max(...parts.map((p) => p.x + p.width)) - Math.min(...parts.map((p) => p.x));
    const high = Math.max(...parts.map((p) => p.y + p.height)) - Math.min(...parts.map((p) => p.y));
    return wide >= TINY.width && high >= TINY.height && share >= SLIVER ? [{ win, share }] : [];
  });
}

/** The frontmost window at this point. */
export function ownerOf(at: Point, list: Win[]): Win | null {
  return list.find(({ box: b }) => at.x >= b.x && at.x < b.x + b.width && at.y >= b.y && at.y < b.y + b.height) ?? null;
}

/** The window a question at this point belongs to: the frontmost one, but never a bubble on its own app's window. */
export function questionOwner(at: Point, list: Win[]): Win | null {
  const w = ownerOf(at, list), below = w && questionOwner(at, list.slice(list.indexOf(w) + 1));
  return w && below && isBubble(w, below) ? below : w;
}
/** Is `w` only a part of `of`: the same app, completely inside it, and small? */
export function isBubble(w: Win, of: Win): boolean {
  const on = cut(w.box, of.box);
  return w.app === of.app && size(w.box) < BUBBLE * size(of.box) && !!on && size(on) === size(w.box);
}

/** Is there more than one place the homework could be? (Not when the front window fills the screen, or nobody knows.) */
export function seesTwo(list: Win[] | null, front: Rect | null, screen: Rect): boolean {
  const shown = front && cut(front, screen);
  if (!list || (shown && size(shown) >= FILLS * size(screen))) return false;
  return visibleWindows(list, screen).length > 1;
}

/** Apps whose numbered lines are no homework (the whole name). */
const CHAT = /^(claude|chatgpt|messages|slack|discord|whatsapp|telegram|signal|messenger|microsoft teams|msteams|mail|microsoft outlook|spark|terminal|iterm2)$/i;

/** Is it a place to talk or a terminal, no place for homework? */
export const isChat = (app: string) => CHAT.test(app.trim());
/** The window with most of the questions (by the middle of each box); a chat only when no other window has one. A tie: the one
 *  of the app `front`, then the frontmost. */
export function chooseWindow(questions: Rect[], list: Win[], front: string): Win | null {
  const owners = questions.map((q) => questionOwner(middle(q), list)), votes = (w: Win) => owners.filter((o) => o === w).length;
  const asked = list.filter(votes), work = asked.filter((w) => !CHAT.test(w.app.trim())), from = work.length ? work : asked;
  const most = Math.max(...from.map(votes)), best = from.filter((w) => votes(w) === most);
  return best.find((w) => w.app === front) ?? best[0] ?? null;
}

/** What scrolls in the window `id` (its box is `win`), and where the pointer goes: the middle, or the nearest place where no
 *  other window is on top. null = it can nowhere be reached. */
export function scrollSpot(win: Rect, list: Win[], id: number, frame?: Rect): { area: Rect; at: Point } | null {
  const inside = frame && cut(frame, win), area = inside && inside.width > REAL && inside.height > REAL ? inside : win;
  const { x, y } = middle(area), spots: Point[] = [];
  for (let dx = 0; dx < area.width / 2; dx += GRID)
    for (let dy = 0; dy < area.height / 2; dy += GRID) spots.push({ x: x + dx, y: y + dy }, { x: x - dx, y: y + dy }, { x: x + dx, y: y - dy }, { x: x - dx, y: y - dy });
  const far = (p: Point) => Math.hypot(p.x - x, p.y - y);
  const at = spots.sort((p, q) => far(p) - far(q)).find((p) => ownerOf(p, list)?.id === id);
  return at ? { area, at } : null;
}
