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

/** The box around all of these. */
export function around(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
}
