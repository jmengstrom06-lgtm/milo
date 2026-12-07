// Following the problem when the page moves (a scroll, a dragged window): find where the problem's picture is now,
// ON this Mac, from a fresh screenshot. No AI, nothing leaves the Mac. Pure (pixels in, a position out).
//
// Dec 7, Jake's run: the box was on part A, he scrolled, the app saw the page had moved and hid the box; "next"
// then drew no box for B or C. Nothing ever looked for the problem again. Now the box follows it.
//
// How: the problem's region is kept as a small gray picture (the template). Each check, the screen is shrunk to
// the same scale and the template is slid over it; the best place wins if it really looks the same (a low average
// difference) and the template has something to recognize (not a blank patch). A coarse pass finds it anywhere on
// screen, a fine pass narrows it, and the
// full-size picture decides the exact pixel and whether it really is the same picture.

export type Gray = { w: number; h: number; d: Uint8Array };
export type Pos = { x: number; y: number };

/** BGRA (Electron's toBitmap) or RGBA bytes -> one gray byte per pixel. (pure) */
export function toGray(bgra: Uint8Array, w: number, h: number): Gray {
  const d = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < d.length; i += 4, j++) d[j] = (bgra[i] + 2 * bgra[i + 1] + bgra[i + 2]) >> 2;
  return { w, h, d };
}
/** A piece of a gray picture, clamped to it. null when nothing useful is left. (pure) */
export function cropGray(g: Gray, x: number, y: number, w: number, h: number): Gray | null {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const cw = Math.min(g.w - x0, Math.round(w));
  const ch = Math.min(g.h - y0, Math.round(h));
  if (cw < 8 || ch < 8) return null;
  const d = new Uint8Array(cw * ch);
  for (let r = 0; r < ch; r++) d.set(g.d.subarray((y0 + r) * g.w + x0, (y0 + r) * g.w + x0 + cw), r * cw);
  return { w: cw, h: ch, d };
}
/** Soften a picture (each pixel becomes the average of its 3x3 neighbors): a shrunken picture of text changes a
 *  lot when the page moves by a fraction of a shrunken pixel; softened, it barely does. (pure) */
export function soften(g: Gray): Gray {
  const d = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++)
    for (let x = 0; x < g.w; x++) {
      let sum = 0;
      let n = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(g.h - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(g.w - 1, x + 1); xx++) (sum += g.d[yy * g.w + xx]), n++;
      d[y * g.w + x] = sum / n;
    }
  return { w: g.w, h: g.h, d };
}
/** Does this patch have anything to recognize (text, lines)? A blank patch matches everywhere, so it is never
 *  followed. The average difference between neighbors, 0..255. (pure) */
export function texture(g: Gray): number {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < g.h; y += 2)
    for (let x = 1; x < g.w; x += 2) {
      sum += Math.abs(g.d[y * g.w + x] - g.d[y * g.w + x - 1]);
      n++;
    }
  return n ? sum / n : 0;
}

/** Average difference when the template sits at (x, y): 0 = identical. Stops early once it can't beat `stop`. */
function diffAt(screen: Gray, tpl: Gray, x: number, y: number, step: number, stop: number): number {
  let sum = 0;
  let n = 0;
  const limit = stop * Math.ceil(tpl.h / step) * Math.ceil(tpl.w / step);
  for (let r = 0; r < tpl.h; r += step) {
    const so = (y + r) * screen.w + x;
    const to = r * tpl.w;
    for (let c = 0; c < tpl.w; c += step) {
      sum += Math.abs(screen.d[so + c] - tpl.d[to + c]);
      n++;
    }
    if (sum > limit) return 255;
  }
  return n ? sum / n : 255;
}

/** The final word is at full resolution: a real match is nearly identical there (average difference, 0..255).
 *  The shrunken pictures only suggest where to look (a scroll rarely lands on a whole shrunken pixel, so they
 *  are allowed to differ more). The patch must have at least TEXTURE_MIN to be followed at all. */
export const MATCH_MAX = 10;
/** ...and almost no pixel may be plainly different (dark where it was light): a look-alike problem (the same
 *  layout, other words) has a low average difference too, because most of a page is blank. A blinking cursor or a
 *  hover highlight stays far under this. */
export const BAD_PIXEL = 64;
export const BAD_MAX = 0.012;
/** ...looser where it has not moved at all (typing an answer in it, selecting its text must not lose it). */
export const BAD_MAX_STILL = 0.08;
export const SUGGEST_MAX = 60;
export const TEXTURE_MIN = 2;

/** The share of the template's pixels that are plainly different when it sits at (x, y). The template may hang
 *  off the screen (a problem half scrolled away): only the part that is on screen is compared. 1 = nothing to
 *  compare. (pure) */
export function badShare(screen: Gray, tpl: Gray, x: number, y: number): number {
  const r0 = Math.max(0, -y), r1 = Math.min(tpl.h, screen.h - y);
  const c0 = Math.max(0, -x), c1 = Math.min(tpl.w, screen.w - x);
  if (r1 - r0 < 8 || c1 - c0 < 8) return 1;
  const step = (r1 - r0) * (c1 - c0) > 400_000 ? 2 : 1;
  let bad = 0;
  let n = 0;
  for (let r = r0; r < r1; r += step) {
    const so = (y + r) * screen.w + x;
    const to = r * tpl.w;
    for (let c = c0; c < c1; c += step) {
      if (Math.abs(screen.d[so + c] - tpl.d[to + c]) > BAD_PIXEL) bad++;
      n++;
    }
  }
  return n ? bad / n : 1;
}
/** Is the template really at (x, y) in the full-size picture? (pure) */
const really = (screen: Gray, tpl: Gray, hit: { x: number; y: number; score: number } | null): hit is { x: number; y: number; score: number } =>
  !!hit && hit.score <= MATCH_MAX && badShare(screen, tpl, hit.x, hit.y) <= BAD_MAX;

type Area = { x0: number; y0: number; x1: number; y1: number };
/** The place where the template differs least, searched in this order: where it was (`near`), straight up and down
 *  from there (a scroll), then everywhere. `area` limits the search. null = can't fit. (pure) */
export function bestPlace(screen: Gray, tpl: Gray, near: Pos, area?: Area, everywhere = true): (Pos & { score: number }) | null {
  if (tpl.w > screen.w || tpl.h > screen.h) return null;
  const maxX = screen.w - tpl.w;
  const maxY = screen.h - tpl.h;
  const x0 = Math.max(0, area?.x0 ?? 0);
  const y0 = Math.max(0, area?.y0 ?? 0);
  const x1 = Math.min(maxX, area?.x1 ?? maxX);
  const y1 = Math.min(maxY, area?.y1 ?? maxY);
  if (x1 < x0 || y1 < y0) return null;
  const step = tpl.w * tpl.h > 40_000 ? 3 : tpl.w * tpl.h > 6000 ? 2 : 1; // big templates: every 2nd or 3rd pixel
  const nx = Math.min(x1, Math.max(x0, Math.round(near.x)));
  const ny = Math.min(y1, Math.max(y0, Math.round(near.y)));
  let best = { x: nx, y: ny, score: diffAt(screen, tpl, nx, ny, step, 255) };
  if (best.score <= 2) return best; // still right where it was
  const tryAt = (x: number, y: number) => {
    const sc = diffAt(screen, tpl, x, y, step, best.score);
    if (sc < best.score) best = { x, y, score: sc };
  };
  if (area) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tryAt(x, y);
    return best;
  }
  // a scroll: the same column (and a pixel either side), any height
  for (let y = y0; y <= y1; y++) for (let x = Math.max(x0, nx - 1); x <= Math.min(x1, nx + 1); x++) tryAt(x, y);
  if (best.score > 12 && everywhere) {
    // the window moved: anywhere. Every pixel: text is fine-grained, so a grid that skips pixels can step over
    // the real place and settle on a look-alike line. (diffAt gives up early on places that are already worse.)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tryAt(x, y);
  }
  return best;
}
/** Kept for callers that only have one picture: the best place, if it is a close match there. (pure) */
export function findPatch(screen: Gray, tpl: Gray, near: Pos, area?: Area): (Pos & { score: number }) | null {
  if (texture(tpl) < TEXTURE_MIN) return null;
  const b = bestPlace(screen, tpl, near, area);
  if (!b) return null;
  const exact = diffAt(screen, tpl, b.x, b.y, 1, 255);
  return exact <= MATCH_MAX ? { x: b.x, y: b.y, score: exact } : null;
}

/** The coarse and fine pictures' widths (the screenshot is shrunk to these to find the place quickly). */
export const COARSE_W = 320;
export const FINE_W = 640;
export type Views = { coarse: Gray; fine: Gray; full: Gray };

/** One picture to look for: the whole problem, or its top or bottom half (so the box still follows when the
 *  problem is partly scrolled off). `off` = where this piece starts inside the problem (full pixels). */
type Piece = { coarse: Gray; fine: Gray; full: Gray; off: Pos };
export type Follow = {
  /** the whole problem first, then its halves */
  pieces: Piece[];
  /** where the problem sat (full screenshot pixels) when the lesson looked */
  at: Pos;
  /** where it was found last (full pixels; can be off screen when only a half shows): the next check starts there */
  last: Pos;
};

function piece(v: Views, soft: Gray, x: number, y: number, w: number, h: number, origin: Pos): Piece | null {
  const kc = v.coarse.w / v.full.w;
  const kf = v.fine.w / v.full.w;
  const full = cropGray(v.full, x, y, w, h);
  if (!full) return null;
  // (the shrunken templates are cut at whole shrunken pixels inside the piece, so they line up with the full one)
  const cx = Math.ceil(x * kc), cy = Math.ceil(y * kc);
  const fx = Math.ceil(x * kf), fy = Math.ceil(y * kf);
  const cw = Math.floor((x + full.w) * kc) - cx, ch = Math.floor((y + full.h) * kc) - cy;
  const raw = cropGray(v.coarse, cx, cy, cw, ch);
  // (softened like the screen it is compared with: cut from the softened picture, so its edges match too)
  const c = cropGray(soft, cx, cy, cw, ch);
  const f = cropGray(v.fine, fx, fy, Math.floor((x + full.w) * kf) - fx, Math.floor((y + full.h) * kf) - fy);
  if (!raw || !c || !f || texture(raw) < TEXTURE_MIN) return null;
  return { coarse: c, fine: f, full, off: { x: x - origin.x, y: y - origin.y } };
}

/** Remember the problem's picture. box = its place in full screenshot pixels. null when the patch is off screen
 *  or too blank to follow. (pure) */
export function startFollow(v: Views, box: { x: number; y: number; width: number; height: number }): Follow | null {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  const soft = soften(v.coarse);
  const at = { x, y };
  const whole = piece(v, soft, x, y, box.width, box.height, at);
  if (!whole) return null;
  const pieces = [whole];
  const half = Math.floor(whole.full.h / 2);
  if (half >= 120) {
    for (const p of [piece(v, soft, x, y, whole.full.w, half, at), piece(v, soft, x, y + half, whole.full.w, whole.full.h - half, at)]) if (p) pieces.push(p);
  }
  return { pieces, at, last: { x, y } };
}

export type Found = { found: true; dx: number; dy: number; /** only half of the problem is on screen */ partial: boolean } | { found: false };
/** Where the problem is now, as a shift from where the lesson saw it, in full screenshot pixels.
 *  found false = it isn't on screen (scrolled away, another app, a different page). Updates `last`. */
export function follow(f: Follow, v: Views): Found {
  const kc = v.coarse.w / v.full.w;
  const kf = v.fine.w / v.full.w;
  const k = v.fine.w / v.coarse.w;
  const r = Math.ceil(1.5 / kf) + 2;
  let soft: Gray | null = null;
  for (let i = 0; i < f.pieces.length; i++) {
    const p = f.pieces[i];
    const near = { x: f.last.x + p.off.x, y: f.last.y + p.off.y };
    const whole = f.pieces[0].full;
    const done = (hit: Pos, still = false): Found | null => {
      const at = { x: hit.x - p.off.x, y: hit.y - p.off.y };
      // A half is only an answer when the problem really is partly off screen, and then EVERY part of it that is
      // on screen must look the same (a look-alike problem that shares a heading or a figure is not it).
      if (i > 0 && at.x >= 0 && at.y >= 0 && at.x + whole.w <= v.full.w && at.y + whole.h <= v.full.h) return null;
      if (i > 0 && badShare(v.full, whole, at.x, at.y) > (still ? BAD_MAX_STILL : BAD_MAX)) return null;
      f.last = at;
      return { found: true, dx: at.x - f.at.x, dy: at.y - f.at.y, partial: i > 0 };
    };
    // 1) still where it was last (the usual case): one look at full resolution
    if (near.x >= 0 && near.y >= 0 && near.x + p.full.w <= v.full.w && near.y + p.full.h <= v.full.h) {
      const here = bestPlace(v.full, p.full, near, { x0: near.x - 1, y0: near.y - 1, x1: near.x + 1, y1: near.y + 1 });
      // (not moved: the student may have typed an answer or selected text inside it; that is still the problem)
      const got = here && here.score <= MATCH_MAX && badShare(v.full, p.full, here.x, here.y) <= BAD_MAX_STILL ? done(here, true) : null;
      if (got) return got;
    }
    // 2) the shrunken pictures suggest where it went
    soft ??= soften(v.coarse);
    const c = bestPlace(soft, p.coarse, { x: near.x * kc, y: near.y * kc });
    if (!c || c.score > SUGGEST_MAX) continue;
    const fx = Math.round(c.x * k), fy = Math.round(c.y * k);
    const fine = bestPlace(v.fine, p.fine, { x: fx, y: fy }, { x0: fx - 6, y0: fy - 6, x1: fx + 6, y1: fy + 6 }) ?? { x: fx, y: fy };
    // 3) full resolution decides: the exact pixel, and whether it really is the same picture
    const px = Math.round(fine.x / kf), py = Math.round(fine.y / kf);
    const hit = bestPlace(v.full, p.full, { x: px, y: py }, { x0: px - r, y0: py - r, x1: px + r, y1: py + r });
    const got = really(v.full, p.full, hit) ? done(hit) : null;
    if (got) return got;
  }
  return { found: false };
}

// ---- the cheap look: has anything changed? ---------------------------------------------------------------
// Following costs a full-size screenshot. Between moves, a small screenshot (PEEK_W wide) is enough to tell that
// nothing changed, so the full one is skipped. (pure helpers; the screenshots are taken in main.ts)
export const PEEK_W = 640;
export const PEEK_SAME = 3;
export type Rect = { x: number; y: number; width: number; height: number };
/** Average difference between two small screenshots inside `r` (their own pixels). 255 = can't compare. (pure) */
export function peekDiff(a: Gray | null, b: Gray | null, r: Rect): number {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return 255;
  const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(a.w, Math.ceil(r.x + r.width)), y1 = Math.min(a.h, Math.ceil(r.y + r.height));
  if (x1 - x0 < 4 || y1 - y0 < 4) return 255;
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let i = y * a.w + x0, e = y * a.w + x1; i < e; i++) sum += Math.abs(a.d[i] - b.d[i]);
  return sum / ((x1 - x0) * (y1 - y0));
}
/** Where to watch in the small screenshot: the problem where it was found (plus a margin), or, when it is not on
 *  screen, everything (any change could be it coming back). (pure) */
export function peekRect(f: Follow, found: Found, fullW: number, peek: { w: number; h: number }): Rect {
  if (!found.found) return { x: 0, y: 0, width: peek.w, height: peek.h };
  const k = peek.w / fullW;
  const whole = f.pieces[0].full;
  return { x: f.last.x * k - 2, y: f.last.y * k - 2, width: whole.w * k + 4, height: whole.h * k + 4 };
}

/** The lesson's boxes, moved to where the problem is now. `from` = the problem's box when the lesson looked,
 *  `to` = its box now (a scroll or a drag only changes x and y; a zoom changes the size too). (pure) */
export function moveBox<B extends Rect>(b: B, from: Rect, to: Rect): B {
  const s = from.width > 0 ? to.width / from.width : 1;
  return { ...b, x: to.x + (b.x - from.x) * s, y: to.y + (b.y - from.y) * s, width: b.width * s, height: b.height * s };
}
/** After "look again" found the problem at a new size: can the parts' boxes be trusted when scaled with it?
 *  Only when the shape is the same (a zoom). A different shape means the text wrapped differently. (pure) */
export function sameShape(from: Rect, to: Rect): boolean {
  if (from.width < 8 || from.height < 8 || to.width < 8 || to.height < 8) return false;
  const a = from.width / from.height, b = to.width / to.height;
  return Math.abs(a - b) / a <= 0.04;
}
