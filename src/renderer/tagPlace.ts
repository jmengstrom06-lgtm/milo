// Where does an answer tag go? Right beside its own question, inside that page's window, or nowhere (the card has the
// answer). Pure: tests/tagPlace.test.ts.
type Box = { x: number; y: number; width: number; height: number };

const GAP = 8; // points between the question and its tag
const EDGE = 4; // points a tag stays away from the window's edge
const hits = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The tag's corner: right of the question; no room there: inside the question's own top right corner. null = neither
 *  without leaving the window or covering another question. */
export function tagSpot(box: Box, size: { width: number; height: number }, win: Box, others: Box[]): { left: number; top: number } | null {
  if (!hits(box, win)) return null;
  const top = Math.max(box.y + 2, win.y + EDGE), right = win.x + win.width - EDGE;
  const fits = (left: number) => {
    const t = { x: left, y: top, ...size };
    return left >= Math.max(box.x, win.x) && left + size.width <= right && top + size.height <= win.y + win.height && top <= box.y + box.height && !others.some((o) => hits(t, o));
  };
  const beside = box.x + box.width + GAP, corner = Math.min(box.x + box.width, right) - size.width - EDGE;
  const left = [beside, corner].find(fits);
  return left === undefined ? null : { left, top };
}

/** The first of these places that covers nothing that is taken; if there is none, the one that covers least. */
export function clearPlace(places: Box[], taken: Box[]): Box {
  const over = (a: Box) => taken.reduce((n, b) => n + Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)), 0);
  return places.find((p) => !over(p)) ?? [...places].sort((p, q) => over(p) - over(q))[0];
}
/** A question and the room its tag may need beside it. */
export const withTag = (b: Box): Box => ({ ...b, width: b.width + 150 });
/** Where the card with the answers may stand (W x H = the screen, `milo` = his corner): the edge above him, the other edge,
 *  the lower corners; each also as a short one. */
export function cardPlaces(W: number, H: number, milo: Box, margin: number): Box[] {
  const width = 400, right = W - margin - width, onRight = milo.x > W / 2, top = 70;
  const above = Math.max(300, milo.y - top - 72); // (the bar at the top; his bubble)
  const beside = onRight ? milo.x - 12 - width : milo.x + milo.width + 12, tall = Math.min(580, H - margin - top);
  const [near, far] = onRight ? [right, margin] : [margin, right];
  return [above, 300].flatMap((h) => [
    { x: near, y: top, width, height: h },
    { x: far, y: top, width, height: h },
    { x: beside, y: H - margin - Math.min(h, tall), width, height: Math.min(h, tall) },
    { x: far, y: H - margin - Math.min(h, tall), width, height: Math.min(h, tall) },
  ]);
}
