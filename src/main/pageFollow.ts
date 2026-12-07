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
/** The share of a picture that is "ink": pixels plainly different from its paper (the most common shade).
 *  Sampled the way badShare samples, so the two can be compared. (pure) */
export function inkShare(tpl: Gray): number {
  const hist = new Uint32Array(16);
  for (let i = 0; i < tpl.d.length; i += 7) hist[tpl.d[i] >> 4]++;
  let top = 0;
  for (let i = 1; i < 16; i++) if (hist[i] > hist[top]) top = i;
  const paper = top * 16 + 8;
  const step = tpl.w * tpl.h > 400_000 ? 2 : 1;
  let ink = 0;
  let n = 0;
  for (let r = 0; r < tpl.h; r += step) for (let c = 0; c < tpl.w; c += step) (ink += Math.abs(tpl.d[r * tpl.w + c] - paper) > BAD_PIXEL ? 1 : 0), n++;
  return n ? ink / n : 0;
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
/** ...but never smaller than an eighth and a quarter of the screenshot. Dec 7, the first real recording from Jake's
 *  Mac: his screen is 3420 pixels wide, so at 320 a band of the problem was 7 pixels tall, too small to keep, and
 *  NO bands were made at all. That is why a cut-off problem was never followed on his Mac, whatever the rest of
 *  the code did. (The drawn test pages were 1440 wide, where 320 was enough.) (pure) */
export const coarseW = (fullW: number) => Math.max(COARSE_W, Math.round(fullW / 8));
export const fineW = (fullW: number) => Math.max(FINE_W, Math.round(fullW / 4));
export type Views = { coarse: Gray; fine: Gray; full: Gray };

/** One picture to look for: the whole problem, or its top or bottom half (so the box still follows when the
 *  problem is partly scrolled off). `off` = where this piece starts inside the problem (full pixels). */
type Piece = { coarse: Gray; fine: Gray; full: Gray; off: Pos; /** how much of it is "ink" (0..1): see inkShare */ ink: number };
/** A band is at least this tall (full pixels), and there are at most this many. */
export const BAND_MIN = 80;
/** A band "matches exactly" with at most this share of plainly different pixels. A band is small, so this can be
 *  looser than the whole-picture limit and still tell a covered band (several percent) from the same band. */
export const BAND_BAD_MAX = 0.02;
/** A row of the problem "is on the page" when its pixels differ by this much on average, at most. */
export const ROW_SAME = 3;
/** Within this many rows of the problem's top and bottom counts as all of it (its outer rows are its margin). */
export const EDGE_ROWS = 4;
/** A band needs at least this share of ink to prove anything, and "is there" when the plainly different pixels are
 *  at most this fraction of its ink. */
export const INK_MIN = 0.004;
export const INK_MISS_MAX = 0.2;
/** A band BETWEEN two bands that match exactly may differ this much (an answer typed into it) and still be it. */
export const INSIDE_BAD_MAX = 0.18;
export const INSIDE_MATCH_MAX = 30;
/** A cut-off problem is followed while at least this share of it can be seen (matches pixel for pixel). */
export const PARTIAL_MIN = 0.3;
/** "All of it is there, only not pixel for pixel": at least this share of it must still match exactly. */
export const WHOLE_MIN = 0.7;
/** "It has not moved": this close at the very same place (average difference). */
export const STILL_MAX = 4;
export const BANDS_MAX = 10;
export type Follow = {
  /** the whole problem first, then bands of it */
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
  return { coarse: c, fine: f, full, off: { x: x - origin.x, y: y - origin.y }, ink: inkShare(full) };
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
  // ...and bands of it, top to bottom: when only a strip of the problem is still on screen (Dec 7, Jake: "even if
  // problem 37 was cut off the page, it was still the same problem"), a band that IS on screen finds it.
  const pieces = [whole];
  const n = Math.min(BANDS_MAX, Math.floor(whole.full.h / BAND_MIN));
  if (n >= 2) {
    const bh = Math.floor(whole.full.h / n);
    for (let i = 0; i < n; i++) {
      const p = piece(v, soft, x, y + i * bh, whole.full.w, i === n - 1 ? whole.full.h - i * bh : bh, at);
      if (p) pieces.push(p); // (a blank band has nothing to recognize: skipped)
    }
  }
  return { pieces, at, last: { x, y } };
}

export type Found =
  | {
      found: true;
      dx: number;
      dy: number;
      /** only a part of the problem can be seen */
      partial: boolean;
      /** when partial: the part of it that can be seen, top and bottom, measured down from the problem's top
       *  (full pixels). The rest is cut off: by the top of the page's window, its bottom, or the screen's edge. */
      vis?: { y0: number; y1: number };
    }
  | { found: false };
/** Where the problem is now, as a shift from where the lesson saw it, in full screenshot pixels.
 *  found false = it isn't on screen (scrolled away, another app, a different page). Updates `last`. */
export function follow(f: Follow, v: Views): Found {
  return followIn(f, v, false) ?? { found: false };
}
/** The quick question: is it still exactly where it was last? Only the full-size picture is needed, and only the
 *  problem's own patch of it (the rest may be blank). null = not there: look properly (follow). */
export function followStill(f: Follow, full: Gray): Found | null {
  return followIn(f, { full, coarse: full, fine: full }, true);
}
function followIn(f: Follow, v: Views, stillOnly: boolean): Found | null {
  const kc = v.coarse.w / v.full.w;
  const kf = v.fine.w / v.full.w;
  const k = v.fine.w / v.coarse.w;
  const r = Math.ceil(1.5 / kf) + 2;
  let soft: Gray | null = null;
  const inside = (p: Piece, at: Pos) => at.x >= 0 && at.y >= 0 && at.x + p.full.w <= v.full.w && at.y + p.full.h <= v.full.h;
  /** The exact place of one piece, pixel for pixel, or null. First where it was last, then anywhere. */
  const locate = (p: Piece, near: Pos, column = false): Pos | null => {
    const found = locate0(p, near);
    if (found || !column || stillOnly) return found;
    // A page scrolls straight up and down. If the smallest picture pointed at the wrong place (thin bands of text
    // look alike when shrunk that far), look down the band's own column in the middle-sized picture, then decide
    // at full size as always.
    const fx = Math.round(near.x * kf);
    const c = bestPlace(v.fine, p.fine, { x: fx, y: Math.round(near.y * kf) }, { x0: fx - 1, y0: 0, x1: fx + 1, y1: v.fine.h - p.fine.h });
    if (!c || c.score > SUGGEST_MAX) return null;
    const px = Math.round(c.x / kf), py = Math.round(c.y / kf);
    const hit = bestPlace(v.full, p.full, { x: px, y: py }, { x0: px - r, y0: py - r, x1: px + r, y1: py + r });
    return really(v.full, p.full, hit) ? hit : null;
  };
  const locate0 = (p: Piece, near: Pos): Pos | null => {
    if (inside(p, near)) {
      const here = bestPlace(v.full, p.full, near, { x0: near.x - 1, y0: near.y - 1, x1: near.x + 1, y1: near.y + 1 });
      if (here && here.score <= STILL_MAX && badShare(v.full, p.full, here.x, here.y) <= BAD_MAX) return here;
    }
    if (stillOnly) return null;
    soft ??= soften(v.coarse); // the shrunken pictures suggest where it went
    // (all of the problem: anywhere, a window can be dragged. A band: straight up and down, the way a page scrolls.)
    const c = bestPlace(soft, p.coarse, { x: near.x * kc, y: near.y * kc }, undefined, p === f.pieces[0]);
    if (!c || c.score > SUGGEST_MAX) return null;
    const fx = Math.round(c.x * k), fy = Math.round(c.y * k);
    const fine = bestPlace(v.fine, p.fine, { x: fx, y: fy }, { x0: fx - 6, y0: fy - 6, x1: fx + 6, y1: fy + 6 }) ?? { x: fx, y: fy };
    // full resolution decides: the exact pixel, and whether it really is the same picture
    const px = Math.round(fine.x / kf), py = Math.round(fine.y / kf);
    const hit = bestPlace(v.full, p.full, { x: px, y: py }, { x0: px - r, y0: py - r, x1: px + r, y1: py + r });
    return really(v.full, p.full, hit) ? hit : null;
  };
  const whole = f.pieces[0];
  const at0 = (at: Pos, more: { partial: boolean; vis?: { y0: number; y1: number } }): Found => {
    f.last = at;
    return { found: true, dx: at.x - f.at.x, dy: at.y - f.at.y, ...more };
  };
  const bands = f.pieces.slice(1);
  const total = bands.reduce((n, p) => n + p.full.h, 0);
  const okAt = (p: Piece, at: Pos, bad: number, score = MATCH_MAX) => {
    const x = at.x + p.off.x, y = at.y + p.off.y;
    if (!inside(p, { x, y })) return false;
    const sc = bestPlace(v.full, p.full, { x, y }, { x0: x, y0: y, x1: x, y1: y });
    return !!sc && sc.score <= score && badShare(v.full, p.full, x, y) <= bad;
  };
  /** The problem would be at `at`: how much of it is really there? Band by band, never as one average.
   *  (Dec 7, a real recording from Jake's Mac: the top 40% of the problem had slid under the course page's own
   *  header, a mostly white strip. Judged as ONE picture it still passed, because a few lines of thin text are a
   *  tiny share of a big, mostly white box. So the box was drawn over the header. Band by band it can't hide.)
   *  null = not this problem here. */
  const judge = (at: Pos): Found | null => {
    if (!bands.length || total <= 0) return at0(at, { partial: false }); // (too small to cut into bands)
    // A band "is there" when nearly all of ITS OWN INK is there: plainly different pixels are counted against the
    // band's ink, not against its size. (Two short lines of text are 1 to 2% of a band. Under a white header all
    // of that ink is gone, and 1 to 2% "different" would still have passed.) A band with almost no ink proves
    // nothing either way: it is never the first or the last band of what can be seen.
    const exact = (p: Piece) => {
      if (p.ink < INK_MIN) return false;
      const x = at.x + p.off.x, y = at.y + p.off.y;
      if (!inside(p, { x, y })) return false;
      const sc = bestPlace(v.full, p.full, { x, y }, { x0: x, y0: y, x1: x, y1: y });
      return !!sc && sc.score <= MATCH_MAX && badShare(v.full, p.full, x, y) <= p.ink * INK_MISS_MAX;
    };
    const strict = bands.map(exact);
    const proving = bands.reduce((n, p) => n + (p.ink >= INK_MIN ? p.full.h : 0), 0);
    const seen = bands.reduce((n, p, j) => n + (strict[j] ? p.full.h : 0), 0);
    const count = strict.filter(Boolean).length;
    // Enough of it, in at least two bands (one band can be a heading or a table that the next problem shares).
    if (!proving || seen / proving < PARTIAL_MIN || count < Math.min(2, bands.length)) return null;
    // What can be seen: from the first band that matches exactly to the last. A band between them with typed or
    // selected text in it still counts (a few lines of an answer); a band between them that is something else
    // altogether means this is not one cut-off problem (a cut is at the top, the bottom, or both: never in the
    // middle). The ends are always exact bands, so the seen part never reaches over a toolbar or a header.
    const a = strict.indexOf(true), z = strict.lastIndexOf(true);
    for (let j = a; j <= z; j++) if (!strict[j] && !okAt(bands[j], at, INSIDE_BAD_MAX, INSIDE_MATCH_MAX)) return null;
    // The exact edges of what can be seen, row by row: from inside the first exact band upward until a row of
    // the problem is no longer on the page, and from inside the last one downward. (Bands only say "about here";
    // on Jake's recording that left the box up to 13 points over the course page's header.)
    const rowThere = (r: number) => {
      const y = at.y + r;
      if (y < 0 || y >= v.full.h) return false;
      const x0 = Math.max(0, -at.x), x1 = Math.min(whole.full.w, v.full.w - at.x);
      if (x1 - x0 < 8) return false;
      let sum = 0, n = 0;
      for (let c = x0; c < x1; c += 2) (sum += Math.abs(v.full.d[y * v.full.w + at.x + c] - whole.full.d[r * whole.full.w + c])), n++;
      return sum / n <= ROW_SAME;
    };
    let y0 = bands[a].off.y + (bands[a].full.h >> 1);
    while (y0 > 0 && rowThere(y0 - 1)) y0--;
    let y1 = bands[z].off.y + (bands[z].full.h >> 1);
    while (y1 < whole.full.h && rowThere(y1)) y1++;
    const every = y0 <= EDGE_ROWS && y1 >= whole.full.h - EDGE_ROWS;
    return at0(at, every ? { partial: false } : { partial: true, vis: { y0, y1 } });
  };
  const tried = new Set<string>();
  const tryAt = (at: Pos): Found | null => {
    const key = `${at.x},${at.y}`;
    if (tried.has(key)) return null;
    tried.add(key);
    return judge(at);
  };
  // 1) Where all of it would be, if the whole picture says so. (Its place is right even when part of it is
  //    covered; how much of it is really there is judged band by band.)
  const all = locate(whole, f.last);
  const first = all ? tryAt({ x: all.x, y: all.y }) : null;
  if (first) return first;

  // 2) Part of it. Dec 7, Jake (twice): scrolled so half of the problem was cut off, and the box was gone. The
  //    problem is cut off by the top of the PAGE's window (a toolbar, a sticky header), not by the screen's edge.
  //    So nothing is assumed about where the cut is. A band that is found says where the problem would be.
  for (let i = 0; i < bands.length && total > 0; i++) {
    const b = bands[i];
    // (the full-size column look for two bands, a third and two thirds of the way down: enough to catch any cut)
    const hit = locate(b, { x: f.last.x + b.off.x, y: f.last.y + b.off.y }, i === Math.floor(bands.length / 3) || i === Math.floor((2 * bands.length) / 3));
    if (!hit) continue;
    const got = tryAt({ x: hit.x - b.off.x, y: hit.y - b.off.y });
    if (got) return got;
  }

  // 3) Not moved, and roughly the same (the student typed an answer or selected text inside it): still the
  //    problem. Only now, after it was found nowhere else: a small scroll of a sparse problem can look "roughly
  //    the same" too.
  if (!stillOnly && inside(whole, f.last)) {
    const here = bestPlace(v.full, whole.full, f.last, { x0: f.last.x - 1, y0: f.last.y - 1, x1: f.last.x + 1, y1: f.last.y + 1 });
    if (here && here.score <= MATCH_MAX && badShare(v.full, whole.full, here.x, here.y) <= BAD_MAX_STILL) return at0({ x: here.x, y: here.y }, { partial: false });
  }
  return null;
}

export type Rect = { x: number; y: number; width: number; height: number };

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
