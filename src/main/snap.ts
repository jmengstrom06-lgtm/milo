// Snap and Solve, fast (Dec 27: from the box to the first line took 17 s). The student drew the box, so nothing has to be
// found: the box goes up at once, only what is inside it is sent, and the lines show as they are written.
// Pure: tests/snap.test.ts.

type Rect = { x: number; y: number; width: number; height: number };
const PAD = 10; // points around the box: a hand-drawn edge often cuts a sign or a line

/** The piece of the screenshot (its pixels) to send for a picked box (screen points), kept on the picture. Null = too small to read. */
export function snapCrop(box: Rect, bounds: Rect, pxPerPt: number, img: { width: number; height: number }): Rect | null {
  const x0 = Math.max(0, Math.floor((box.x - PAD - bounds.x) * pxPerPt)), y0 = Math.max(0, Math.floor((box.y - PAD - bounds.y) * pxPerPt));
  const x1 = Math.min(img.width, Math.ceil((box.x + box.width + PAD - bounds.x) * pxPerPt)), y1 = Math.min(img.height, Math.ceil((box.y + box.height + PAD - bounds.y) * pxPerPt));
  return x1 - x0 < 20 || y1 - y0 < 20 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
/** From the sent picture's pixels (made k times as big) back to points on Milo's own window. */
export function snapToPt(b: Rect, crop: Rect, k: number, pxPerPt: number, bounds: Rect, workArea: Rect): Rect {
  const s = k * pxPerPt;
  return { x: bounds.x + crop.x / pxPerPt + b.x / s - workArea.x, y: bounds.y + crop.y / pxPerPt + b.y / s - workArea.y, width: b.width / s, height: b.height / s };
}
