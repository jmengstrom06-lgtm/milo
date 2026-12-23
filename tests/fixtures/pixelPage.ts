// TEST ONLY. Screenshots without a browser: a page of problems drawn with a tiny 5x7 bitmap font into a gray picture.
// A page has a fixed toolbar and footer and, between them, blocks that scroll. Coordinates in are screen points;
// pictures and boxes out are pixels (points x scale), like the app's.

export type Gray = { w: number; h: number; d: Uint8Array };
export type Box = { x: number; y: number; width: number; height: number };

// each glyph: 7 rows of 5 bits
const GLYPHS: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 30, 17, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 30, 16, 16, 16, 31], F: [31, 16, 30, 16, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 31, 17, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 27, 17], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 19, 21, 21, 21, 25, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [30, 1, 1, 14, 1, 1, 30],
  4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  ".": [0, 0, 0, 0, 0, 12, 12], ",": [0, 0, 0, 0, 12, 4, 8], "?": [14, 17, 1, 2, 4, 0, 4], ":": [0, 12, 12, 0, 12, 12, 0],
  "(": [2, 4, 8, 8, 8, 4, 2], ")": [8, 4, 2, 2, 2, 4, 8], "-": [0, 0, 0, 31, 0, 0, 0], "+": [0, 4, 4, 31, 4, 4, 0],
  "=": [0, 0, 31, 0, 31, 0, 0], "<": [2, 4, 8, 16, 8, 4, 2], "≤": [2, 4, 8, 4, 2, 0, 14], "'": [4, 4, 8, 0, 0, 0, 0],
  "/": [1, 1, 2, 4, 8, 16, 16], $: [4, 15, 20, 14, 5, 30, 4], "%": [24, 25, 2, 4, 8, 19, 3],
  "₁": [0, 0, 0, 2, 6, 2, 7], "₂": [0, 0, 0, 7, 1, 2, 7], "∧": [0, 0, 4, 10, 17, 0, 0], "∨": [0, 0, 17, 10, 4, 0, 0],
};
const FONT = 2; // points per font pixel
export const LINE = 20; // points per line of text
export const WIDTH = 480;

export type Block = {
  id: string;
  lines: string[];
  /** a drawing under the text: a regular polygon with this many corners */
  figure?: number;
  /** blank points after the block (default 30) */
  gap?: number;
};
export type Screen = { height: number; toolbar: number; footer: number };
export const SCREEN: Screen = { height: 600, toolbar: 80, footer: 30 };
export type Shown = { id: string; box: Box; full: number; visible: number };
export type Shot = { gray: Gray; boxes: Shown[] };

function rect(g: Gray, x: number, y: number, w: number, h: number, v: number, top = 0, bottom = g.h) {
  for (let j = Math.max(top, y); j < Math.min(bottom, y + h, g.h); j++) for (let i = Math.max(0, x); i < Math.min(g.w, x + w); i++) g.d[j * g.w + i] = v;
}
export function text(g: Gray, s: string, x: number, y: number, scale: number, v: number, top = 0, bottom = g.h) {
  const px = FONT * scale;
  [...s.toUpperCase()].forEach((ch, n) => {
    if (ch === " ") return;
    const rows = GLYPHS[ch];
    if (!rows) throw new Error(`no glyph for ${ch}`);
    rows.forEach((bits, r) => {
      for (let c = 0; c < 5; c++) if (bits & (16 >> c)) rect(g, x * scale + (n * 6 + c) * px, y * scale + r * px, px, px, v, top, bottom);
    });
  });
}
function polygon(g: Gray, n: number, cx: number, cy: number, r: number, scale: number, top: number, bottom: number) {
  const at = (i: number) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)];
  for (let i = 0; i < n; i++) {
    const [ax, ay] = at(i), [bx, by] = at(i + 1);
    for (let t = 0; t <= 1; t += 1 / (3 * r)) rect(g, Math.round((ax + (bx - ax) * t) * scale), Math.round((ay + (by - ay) * t) * scale), 2 * scale, 2 * scale, 0, top, bottom);
  }
}
export const blockHeight = (b: Block) => 16 + b.lines.length * LINE + (b.figure ? 90 : 0);

/** One screenshot of the page scrolled to `scroll` points. `boxes` = the blocks at least partly visible. */
export type Extra = {
  /** a fixed panel over the page from this x to the right edge (it does not scroll) */
  side?: number;
  /** small dark things, in screen points: a caret, a spinner */
  marks?: Box[];
  /** words that appear on the screen, in screen points: a typed answer */
  words?: { x: number; y: number; s: string }[];
  /** what a viewer changes while the page scrolls: a page counter or a countdown in the toolbar */
  counter?: string;
  /** which label of the side panel is highlighted (the thumbnail of the page in view) */
  thumb?: number;
  /** a moving ad in the side panel: another picture for every number */
  ad?: number;
  /** a dark page bubble over the right edge of the page (x 384 to 464), its top at screen height y */
  bubble?: { y: number; s: string };
};
export function shoot(blocks: Block[], opt: { scroll?: number; scale?: number; screen?: Screen; pointer?: { x: number; y: number } } & Extra = {}): Shot {
  const { scroll = 0, scale = 1, screen = SCREEN } = opt;
  const g: Gray = { w: WIDTH * scale, h: screen.height * scale, d: new Uint8Array(WIDTH * scale * screen.height * scale).fill(235) };
  const top = screen.toolbar * scale, bottom = (screen.height - screen.footer) * scale;
  const boxes: Shown[] = [];
  let y = screen.toolbar + 12 - scroll;
  for (const b of blocks) {
    const h = blockHeight(b);
    rect(g, 14 * scale, y * scale, (WIDTH - 28) * scale, h * scale, 255, top, bottom);
    b.lines.forEach((l, i) => {
      if (l.length > 36) throw new Error(`line too long for the page: ${l}`);
      text(g, l, 24, y + 8 + i * LINE, scale, 0, top, bottom);
    });
    if (b.figure) polygon(g, b.figure, 140, y + 8 + b.lines.length * LINE + 45, 38, scale, top, bottom);
    const y0 = Math.max(screen.toolbar, y), y1 = Math.min(screen.height - screen.footer, y + h);
    if (y1 - y0 >= 30) boxes.push({ id: b.id, box: { x: 20 * scale, y: y0 * scale, width: (WIDTH - 40) * scale, height: (y1 - y0) * scale }, full: h * scale, visible: (y1 - y0) * scale });
    y += h + (b.gap ?? 30);
  }
  if (opt.side) {
    rect(g, opt.side * scale, top, g.w - opt.side * scale, bottom - top, 200);
    if (opt.thumb !== undefined) rect(g, (opt.side + 4) * scale, (screen.toolbar + 10 + opt.thumb * 60) * scale, g.w, 34 * scale, 120);
    ["OUTLINE", "PART ONE", "PART TWO", "NOTES"].forEach((l, i) => text(g, l, opt.side! + 10, screen.toolbar + 20 + i * 60, scale, 0));
    if (opt.ad !== undefined)
      for (let y = 140 * scale; y < 540 * scale; y++)
        for (let x = (opt.side + 10) * scale; x < (opt.side + 110) * scale; x++)
          g.d[y * g.w + x] = ((((Math.floor(x / scale) + opt.ad * 31) >> 4) * 53 + (((Math.floor(y / scale) - opt.ad * 7) >> 4) * 97)) % 256 + 256) % 256;
    for (const b of boxes) b.box.width = Math.min(b.box.width, (opt.side - 30) * scale);
  }
  for (const m of opt.marks ?? []) rect(g, m.x * scale, m.y * scale, m.width * scale, m.height * scale, 20);
  for (const w of opt.words ?? []) text(g, w.s, w.x, w.y, scale, 0);
  if (opt.bubble) {
    rect(g, 384 * scale, opt.bubble.y * scale, 80 * scale, 26 * scale, 40, top, bottom);
    text(g, opt.bubble.s, 388, opt.bubble.y + 6, scale, 255, top, bottom);
  }
  // the toolbar and footer stay put while the page scrolls
  rect(g, 0, 0, g.w, top, 60);
  text(g, "HOMEWORK.PPTX      FILE  EDIT  VIEW", 10, 14, scale, 255);
  text(g, "SLIDE SHOW   COMMENTS   1 / 2", 10, 44, scale, 200);
  if (opt.counter) {
    // big figures, as a viewer's counter is beside this tiny page
    rect(g, 326 * scale, 34 * scale, 140 * scale, 40 * scale, 60);
    text(g, opt.counter, 168, 20, 2 * scale, 255);
  }
  rect(g, 0, bottom, g.w, g.h - bottom, 90);
  text(g, "NOTES", 10, screen.height - screen.footer + 8, scale, 255);
  if (opt.pointer) drawPointer(g, opt.pointer.x, opt.pointer.y, scale);
  return { gray: g, boxes };
}
/** An arrow about 9 x 15 points with its tip at (x, y): inside a 32 x 32 mask around the tip. */
export function drawPointer(g: Gray, x: number, y: number, scale: number) {
  for (let r = 0; r < 12 * scale; r++) rect(g, x * scale, y * scale + r, Math.max(2, Math.round(r * 0.7)), 1, 20);
  rect(g, x * scale + 2 * scale, y * scale + 10 * scale, 3 * scale, 5 * scale, 20);
}

// ---------- a document viewer (tests/pageEnd.test.ts, tests/sweepFastMain.test.ts) ----------------
// A screen of 800 x 600 points: a browser bar, the viewer's own scroll pane (gray gutter, white pages), and another
// window beside it where something is always going on. Everything a real viewer changes while it scrolls can be asked for.
export const VIEW = { width: 800, height: 600 };
export const PANE: Box = { x: 0, y: 60, width: 560, height: 540 };
export type DocLine = { y: number; s: string };
export type Doc = { lines: DocLine[]; height: number; pageHeight: number };

const rnd = (n: number) => {
  let v = Math.imul(n ^ 0x5bd1e995, 2246822507);
  v = Math.imul(v ^ (v >>> 13), 3266489909);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
};
const words = (seed: number, chars: number) =>
  Array.from({ length: chars }, (_, i) => (i % 6 === 5 ? " " : "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(rnd(seed * 97 + i) * 26)])).join("");
/** Lines of made-up words every 34 points; nothing inside the `gaps` (document points). */
export function makeDoc(height: number, gaps: [number, number][] = [], seed = 1, pageHeight = 700): Doc {
  const lines: DocLine[] = [];
  for (let y = 24, i = 0; y + 14 < height; y += 34, i++) {
    if (gaps.some(([a, b]) => y + 14 > a && y < b)) continue;
    if (y % pageHeight > pageHeight - 30 || y % pageHeight < 18) continue;
    lines.push({ y, s: words(seed * 1000 + i, 14 + Math.floor(rnd(seed + i * 7) * 16)) });
  }
  return { lines, height, pageHeight };
}
export type ViewOpt = {
  scroll?: number;
  scale?: number;
  /** "preview": a dark gutter, a title bar inside the window and a highlighted thumbnail */
  look?: "d2l" | "preview";
  /** the small gray zoom bar at the bottom of the pane: 0 = gone, 1 = fully there */
  zoom?: number;
  /** the page counter over the gutter */
  counter?: string;
  /** the window beside the viewer: another picture for every number */
  busy?: number;
  clock?: string;
  spinner?: number;
  /** a changing picture in the right gutter of the pane */
  ad?: number;
  video?: number;
  /** a text cursor on the paper */
  caret?: boolean;
  pointer?: { x: number; y: number };
};
export function viewer(doc: Doc, opt: ViewOpt = {}): Gray {
  const { scroll = 0, scale = 1, look = "d2l" } = opt;
  const g: Gray = { w: VIEW.width * scale, h: VIEW.height * scale, d: new Uint8Array(VIEW.width * scale * VIEW.height * scale).fill(look === "d2l" ? 150 : 90) };
  const top = PANE.y * scale, bottom = (PANE.y + PANE.height) * scale;
  const box = (x: number, y: number, w: number, h: number, v: number) => rect(g, Math.round(x * scale), Math.round(y * scale), w * scale, h * scale, v, top, bottom);
  for (let p = 0; p * doc.pageHeight < doc.height; p++) box(70, PANE.y + p * doc.pageHeight - scroll + 8, 410, Math.min(doc.pageHeight, doc.height - p * doc.pageHeight) - 8, 255);
  for (const l of doc.lines) text(g, l.s, 84, PANE.y + l.y - scroll, scale, 0, top, bottom);
  // the scroll bar
  box(548, PANE.y, 10, PANE.height, 190);
  const track = PANE.height - 40;
  box(549, PANE.y + Math.round((track * scroll) / Math.max(1, doc.height - PANE.height)), 8, 40, 100);
  if (opt.counter) text(g, opt.counter, 6, PANE.y + 8, scale, 0, top, bottom);
  if (opt.zoom) {
    const a = Math.min(1, opt.zoom);
    for (let y = 552 * scale; y < 580 * scale; y++)
      for (let x = 205 * scale; x < 345 * scale; x++) {
        const i = y * g.w + x, inner = x > 225 * scale && x < 325 * scale && y > 562 * scale && y < 570 * scale && Math.floor(x / (6 * scale)) % 2 === 0;
        g.d[i] = Math.round(g.d[i] * (1 - a) + (inner ? 235 : 110) * a);
      }
  }
  const noise = (x0: number, y0: number, w: number, h: number, n: number) => {
    for (let y = y0 * scale; y < (y0 + h) * scale; y++)
      for (let x = x0 * scale; x < (x0 + w) * scale; x++) g.d[y * g.w + x] = Math.floor(rnd((Math.floor(x / scale) >> 3) * 131 + (Math.floor(y / scale) >> 3) * 7 + n * 7919) * 256);
  };
  if (opt.ad !== undefined) noise(486, 140, 56, 110, opt.ad);
  if (opt.video !== undefined) noise(486, 330, 58, 90, opt.video + 500);
  if (opt.spinner !== undefined) {
    const a = opt.spinner * 0.9;
    box(515, 100, 22, 22, 150);
    box(523 + Math.round(8 * Math.cos(a)), 108 + Math.round(8 * Math.sin(a)), 5, 5, 20);
  }
  if (opt.caret) box(300, 290, 1, 18, 0);
  if (look === "preview") {
    box(0, PANE.y, VIEW.width, 24, 60);
    text(g, "HOMEWORK.PDF", 90, PANE.y + 5, scale, 230);
    for (let i = 0; i < 4; i++) box(14, 120 + i * 80, 40, 56, i === Math.floor((scroll + 270) / doc.pageHeight) ? 230 : 140);
  }
  // the browser bar, and the window beside it
  rect(g, 0, 0, g.w, top, 60);
  text(g, "D2L   HOMEWORK 4   FILE  VIEW", 10, 20, scale, 255);
  if (opt.clock) text(g, opt.clock, 690, 20, scale, 255);
  rect(g, 560 * scale, top, g.w - 560 * scale, g.h - top, 240);
  const n = opt.busy ?? 0;
  for (let i = 0; i < 14; i++) text(g, words(n * 53 + i + 77, 6 + Math.floor(rnd(n * 11 + i) * 12)), 572, 80 + i * 34, scale, 30);
  if (opt.pointer) drawPointer(g, opt.pointer.x, opt.pointer.y, scale);
  return g;
}
export const maxScroll = (doc: Doc) => Math.max(0, doc.height - PANE.height);
