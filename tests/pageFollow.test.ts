import { describe, expect, it } from "vitest";
import { COARSE_W, FINE_W, coarseW, fineW, cropGray, findPatch, follow, followStill, startFollow, texture, type Gray, type Views } from "../src/main/pageFollow";

// Dec 7, Jake's run: the box was on part A; he scrolled; the box was hidden and "next" drew no box for B or C.
// The box now follows the problem's picture, found on the Mac. $0: drawn pictures, no AI, no screen.
// A fake page: 1440 x 3000 "pixels" of text-like lines, different everywhere (so each problem is its own picture).
const PAGE_W = 1440;
const PAGE_H = 3000;
function page(seed = 1): Gray {
  const d = new Uint8Array(PAGE_W * PAGE_H).fill(245);
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 20; y < PAGE_H - 20; y += 26) {
    // a line of "words": dark runs of random length, in a left column (a second window would sit to the right)
    let x = 60 + Math.floor(rnd() * 40);
    while (x < 900) {
      const w = 12 + Math.floor(rnd() * 60);
      for (let r = 0; r < 12; r++) d.fill(30 + Math.floor(rnd() * 40), (y + r) * PAGE_W + x, (y + r) * PAGE_W + Math.min(900, x + w));
      x += w + 8 + Math.floor(rnd() * 20);
    }
  }
  return { w: PAGE_W, h: PAGE_H, d };
}
/** What the screen shows (1440 x 900) with the page scrolled to `top` and the window moved right by `left`. */
function screenAt(p: Gray, top: number, left = 0): Gray {
  const d = new Uint8Array(1440 * 900).fill(200);
  for (let y = 0; y < 900; y++) {
    const py = y + top;
    if (py < 0 || py >= p.h) continue;
    for (let x = left; x < 1440; x++) d[y * 1440 + x] = p.d[py * p.w + (x - left)];
  }
  return { w: 1440, h: 900, d };
}
/** Shrink by averaging (what the app does with the screenshot). */
function shrink(g: Gray, w: number): Gray {
  const k = g.w / w;
  const h = Math.round(g.h / k);
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let yy = Math.floor(y * k); yy < Math.floor((y + 1) * k); yy++) for (let xx = Math.floor(x * k); xx < Math.floor((x + 1) * k); xx++) (sum += g.d[yy * g.w + xx]), n++;
      d[y * w + x] = n ? sum / n : 0;
    }
  return { w, h, d };
}
/** What can be seen, to within a line's gap (blank rows next to the cut look the same on any page). */
const seenNear = (r: ReturnType<typeof follow>, y0: number, y1: number, tol = 14) => {
  expect(r.found && r.partial).toBe(true);
  if (!r.found || !r.vis) throw new Error("no seen part");
  expect(Math.abs(r.vis.y0 - y0)).toBeLessThanOrEqual(tol);
  expect(Math.abs(r.vis.y1 - y1)).toBeLessThanOrEqual(tol);
};
const both = (g: Gray): Views => ({ coarse: shrink(g, COARSE_W), fine: shrink(g, FINE_W), full: g });
const P = page();
// the 4-part problem sits at page y 600..1000; the lesson looked with the page scrolled to 300
const BOX = { x: 60, y: 300, width: 840, height: 400 }; // on screen at that moment
const start = () => {
  return startFollow(both(screenAt(P, 300)), BOX)!;
};

describe("the problem is found again after the page moves", () => {
  it("not moved: no shift", () => {
    const s = both(screenAt(P, 300));
    expect(follow(start(), s)).toEqual({ found: true, dx: 0, dy: 0, partial: false });
  });
  for (const scroll of [40, 137, -180, 260]) {
    it(`scrolled by ${scroll}: the shift is right to the pixel (the parts' boxes all move by it)`, () => {
      const s = both(screenAt(P, 300 + scroll));
      const r = follow(start(), s);
      expect(r.found).toBe(true);
      if (r.found) {
        expect(r.dy).toBe(-scroll);
        expect(r.dx).toBe(0);
      }
    });
  }
  it("the window was dragged right and the page scrolled: found there too", () => {
    const s = both(screenAt(P, 380, 220));
    const r = follow(start(), s);
    expect(r.found).toBe(true);
    if (r.found) {
      expect(r.dx).toBe(220);
      expect(r.dy).toBe(-80);
    }
  });
  it("40 random scrolls and window moves: always the exact pixel, or 'not found' when it's cut off (never a wrong spot)", () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const f = start();
    let found = 0;
    let lastLeft = 0;
    for (let i = 0; i < 40; i++) {
      const top = 300 + Math.round((rnd() - 0.5) * 500);
      const left = rnd() < 0.3 ? Math.round(rnd() * 300) : 0;
      const r = follow(f, both(screenAt(P, top, left)));
      const y = 600 - top; // where the problem's top is on screen now
      const on = (Math.min(900, y + 400) - Math.max(0, y)) / 400; // the share of it on screen
      const bandOn = [0, 80, 160, 240, 320].filter((b) => y + b >= 0 && y + b + 80 <= 900).length >= 2; // at least two whole bands of it
      if (r.found) {
        found++;
        expect([r.dx, r.dy]).toEqual([left, 300 - top]);
        lastLeft = left;
      } else expect(bandOn && left === lastLeft).toBe(false); // (cut off AND the window dragged since it was last seen: it comes back when all of it shows)
      void on;
    }
    expect(found).toBeGreaterThan(30);
  });
  it("half scrolled off the top: the half that shows is enough, and the shift is still exact", () => {
    const r = follow(start(), both(screenAt(P, 750))); // the problem's top is 150 px above the screen
    expect(r).toMatchObject({ found: true, dx: 0, dy: -450 });
    seenNear(r, 150, 400); // (what can be seen: everything below the screen's top edge)
  });
  it("half off the bottom, too", () => {
    const r = follow(start(), both(screenAt(P, -50))); // its bottom is 150 px below the screen
    expect(r).toMatchObject({ found: true, dx: 0, dy: 350 });
    seenNear(r, 0, 250);
  });
  it("Dec 7, Jake: only the bottom strip of the problem is still on screen (its number is cut off): still followed", () => {
    const r = follow(start(), both(screenAt(P, 820))); // 220 of its 400 px are above the screen
    expect(r).toMatchObject({ found: true, dx: 0, dy: -520 });
    seenNear(r, 220, 400);
  });
  it("...and only its top third, at the bottom of the screen", () => {
    const r = follow(start(), both(screenAt(P, -100))); // 700 + 200 = 900: its first two bands show
    expect(r).toMatchObject({ found: true, dx: 0, dy: 400 });
    seenNear(r, 0, 200);
    // one band alone (a heading, a table: the next problem can have the same one) is not enough to be sure
    expect(follow(start(), both(screenAt(P, -180)))).toEqual({ found: false });
  });
  it("a thin strip of it (under 30%) is not enough to be sure: no box (a row of answer choices looks the same on the next problem)", () => {
    expect(follow(start(), both(screenAt(P, 900)))).toEqual({ found: false }); // 100 of its 400 px show
  });
  it("a sparse problem scrolled by 3 pixels is found 3 pixels on, not taken as 'roughly still there'", () => {
    const sparse: Gray = { w: P.w, h: P.h, d: new Uint8Array(P.w * P.h).fill(245) };
    for (const y of [610, 690, 770, 850, 930]) sparse.d.set(P.d.subarray(y * P.w, (y + 26) * P.w), y * P.w); // five lines in a mostly blank box
    const f = startFollow(both(screenAt(sparse, 300)), BOX)!;
    expect(follow(f, both(screenAt(sparse, 303)))).toEqual({ found: true, dx: 0, dy: -3, partial: false });
  });
  it("the quick question (still where it was?) needs only the problem's own patch, and says so when it moved", () => {
    const f = start();
    const s0 = screenAt(P, 300);
    const patch: Gray = { w: 1440, h: 900, d: new Uint8Array(1440 * 900) }; // everything else blank
    for (let y = 298; y < 702; y++) patch.d.set(s0.d.subarray(y * 1440 + 58, y * 1440 + 902), y * 1440 + 58);
    expect(followStill(f, patch)).toEqual({ found: true, dx: 0, dy: 0, partial: false });
    expect(followStill(f, screenAt(P, 340))).toBeNull(); // moved: a proper look is needed
  });
  // Dec 7, Jake, twice: "even if problem 37 was cut off the page, it was still the same problem." On his Mac the
  // problem is cut off by the browser's toolbar, well inside the screen. What is under the toolbar is not the problem.
  const underToolbar = (top: number, bar = 180): Gray => {
    const g = screenAt(P, top);
    const chrome = page(55);
    for (let y = 0; y < bar; y++) g.d.set(chrome.d.subarray(y * P.w, y * P.w + 1440), y * 1440); // tabs, address bar, bookmarks
    return g;
  };
  it("the top half is under the browser's toolbar: followed, and what can be seen is the part below the toolbar", () => {
    const r = follow(start(), both(underToolbar(640))); // the problem's top would be at y = -40; the toolbar covers down to 180
    expect(r).toMatchObject({ found: true, dx: 0, dy: -340 });
    seenNear(r, 220, 400);
    if (r.found && r.vis) expect(r.vis.y0).toBeGreaterThanOrEqual(220); // never a row that is under the toolbar
  });
  it("only a little of it is under the toolbar: everything below the toolbar is seen", () => {
    const r = follow(start(), both(underToolbar(500))); // its top at y = 100, 80 px of it under the toolbar
    expect(r).toMatchObject({ found: true, dx: 0, dy: -200 });
    seenNear(r, 80, 400);
    if (r.found && r.vis) expect(r.vis.y0).toBeGreaterThanOrEqual(80);
  });
  it("it slides fully out from under the toolbar: the whole problem again", () => {
    const f = start();
    follow(f, both(underToolbar(640)));
    expect(follow(f, both(underToolbar(400)))).toEqual({ found: true, dx: 0, dy: -100, partial: false });
  });
  it("the quick question works for a half-hidden problem too (it has not moved)", () => {
    const f = start();
    const scr = underToolbar(640);
    expect(follow(f, both(scr)).found).toBe(true);
    const q = followStill(f, scr)!;
    expect(q).toMatchObject({ found: true, dx: 0, dy: -340 });
    seenNear(q, 220, 400);
  });
  it("scrolled away (the problem is off screen): not found, never a box on the wrong spot", () => {
    const s = both(screenAt(P, 1900));
    expect(follow(start(), s)).toEqual({ found: false });
  });
  it("...and it comes back when they scroll back", () => {
    const f = start();
    const away = both(screenAt(P, 1900));
    expect(follow(f, away).found).toBe(false);
    const back = both(screenAt(P, 350));
    const r = follow(f, back);
    expect(r.found && Math.abs(r.dy - -50) <= 3).toBe(true);
  });
  it("a different page (another problem set) in the same place: not found", () => {
    const s = both(screenAt(page(99), 300));
    expect(follow(start(), s)).toEqual({ found: false });
  });
  it("after a scroll, a line typed in the middle (an answer): followed, all of it; a different middle: no box", () => {
    const typed: Gray = { w: P.w, h: P.h, d: new Uint8Array(P.d) };
    for (let y = 770; y < 786; y++) typed.d.fill(40, y * P.w + 120, y * P.w + 640); // one typed line, in the blank between two lines
    expect(follow(start(), both(screenAt(typed, 340)))).toEqual({ found: true, dx: 0, dy: -40, partial: false });
    // its top and bottom match and most of the middle is something else: a look-alike (the same heading and
    // footer around a different problem), not this problem cut off. No box.
    const alike: Gray = { w: P.w, h: P.h, d: new Uint8Array(P.d) };
    const other = page(7);
    for (let y = 690; y < 930; y++) alike.d.set(other.d.subarray((y + 7) * P.w, (y + 8) * P.w), y * P.w);
    expect(follow(start(), both(screenAt(alike, 340)))).toEqual({ found: false });
  });
  it("half off the top, and part of what shows is different", () => {
    const alike: Gray = { w: P.w, h: P.h, d: new Uint8Array(P.d) };
    const other = page(7);
    for (let y = 760; y < 800; y++) alike.d.set(other.d.subarray(y * P.w, (y + 1) * P.w), y * P.w); // inside the top half, still on screen
    // its last two bands match: followed, and only those count as seen
    const half = follow(start(), both(screenAt(alike, 750)));
    expect(half).toMatchObject({ found: true, dx: 0, dy: -450 });
    seenNear(half, 200, 400); // from just below the changed lines
    // ...and when less than two bands of it match, it is not followed at all
    for (let y = 880; y < 1000; y++) alike.d.set(other.d.subarray(y * P.w, (y + 1) * P.w), y * P.w);
    expect(follow(start(), both(screenAt(alike, 750)))).toEqual({ found: false });
  });
  it("a blinking cursor or a small highlight inside the problem does not lose it", () => {
    const blink: Gray = { w: P.w, h: P.h, d: new Uint8Array(P.d) };
    for (let y = 650; y < 670; y++) blink.d.fill(20, y * P.w + 400, y * P.w + 403); // a text cursor
    expect(follow(start(), both(screenAt(blink, 340)))).toEqual({ found: true, dx: 0, dy: -40, partial: false });
  });
  it("a typed answer or selected text inside the problem (not moved) does not lose it", () => {
    const typed: Gray = { w: P.w, h: P.h, d: new Uint8Array(P.d) };
    for (let y = 900; y < 918; y++) typed.d.fill(40, y * P.w + 120, y * P.w + 700); // a long line where it was blank
    expect(follow(start(), both(screenAt(typed, 300)))).toEqual({ found: true, dx: 0, dy: 0, partial: false });
  });
  it("a second step after a scroll starts from where it was last found", () => {
    const f = start();
    const a = both(screenAt(P, 420));
    follow(f, a);
    const b = both(screenAt(P, 440));
    const r = follow(f, b);
    expect(r.found && Math.abs(r.dy - -140) <= 3).toBe(true);
  });
});

// What the first REAL recording from Jake's Mac taught (Dec 7; the recording itself stays off this public repo:
// tests/fixtures/replay/README.md). His screen is 3420 pixels wide and the problem slid under the course page's
// own white header.
describe("a wide screen, and a white header over the top of the problem (from a real recording)", () => {
  const WW = 3420, HH = 2214;
  const wide = (top: number, header = 0): Gray => {
    // thin text with wide gaps: a line every 60 px, 14 px tall, short (a part of the width): a few percent ink
    const d = new Uint8Array(WW * HH).fill(250);
    let s = 5;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const lines: [number, number, number][] = [];
    for (let y = 0; y < 6000; y += 60) lines.push([y, 300 + Math.floor(rnd() * 200), 500 + Math.floor(rnd() * 500)]);
    // (words: dark runs of different lengths with gaps, the same for a line wherever it is on screen)
    const words = (py: number, x: number, w: number): [number, number][] => {
      let q = py * 7 + 3;
      const r2 = () => ((q = (q * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      const out: [number, number][] = [];
      for (let c = x; c < x + w; ) {
        const len = 20 + Math.floor(r2() * 70);
        out.push([c, Math.min(x + w, c + len)]);
        c += len + 14 + Math.floor(r2() * 26);
      }
      return out;
    };
    for (const [py, x, w] of lines) {
      for (let r = 0; r < 14; r++) {
        const y = py - top + r;
        if (y >= 0 && y < HH) for (const [a, b] of words(py, x, w)) d.fill(30, y * WW + a, y * WW + b);
      }
    }
    for (let y = 0; y < header; y++) d.fill(250, y * WW, (y + 1) * WW); // the header: white, like the page
    return { w: WW, h: HH, d };
  };
  const shrinkTo = (g: Gray, w: number) => shrink(g, w);
  const v = (g: Gray): Views => ({ full: g, coarse: shrinkTo(g, coarseW(g.w)), fine: shrinkTo(g, fineW(g.w)) });
  const BOXW = { x: 280, y: 900, width: 1300, height: 830 };
  it("the search pictures grow with the screen, so the problem is still cut into bands", () => {
    expect([coarseW(1440), fineW(1440)]).toEqual([320, 640]);
    expect([coarseW(3420), fineW(3420)]).toEqual([428, 855]);
    const f = startFollow(v(wide(1000)), BOXW)!;
    expect(f.pieces.length - 1).toBeGreaterThanOrEqual(6); // (it was 0 on his screen: a cut-off problem could never be followed)
  });
  it("its top 40% under a white header: followed, and the seen part starts below the header (never 'all of it')", () => {
    const f = startFollow(v(wide(1000)), BOXW)!;
    const r = follow(f, v(wide(1500, 740))); // scrolled 500: its top is at 400, the header covers down to 740
    expect(r).toMatchObject({ found: true, dx: 0, dy: -500, partial: true });
    if (r.found && r.vis) {
      expect(r.vis.y0).toBeGreaterThanOrEqual(340 - 60); // (to within one blank line gap of the header's edge)
      expect(r.vis.y1).toBe(830);
    }
  }, 60_000);
});

describe("it never guesses", () => {
  it("a blank patch (nothing to recognize) is not followed at all", () => {
    const blank: Gray = { w: 1440, h: 900, d: new Uint8Array(1440 * 900).fill(240) };
    const s = both(blank);
    expect(startFollow(s, BOX)).toBeNull();
    const tpl = cropGray(s.coarse, 10, 10, 60, 40)!;
    expect(texture(tpl)).toBeLessThan(2);
    expect(findPatch(s.coarse, tpl, { x: 10, y: 10 })).toBeNull();
  });
  it("a box off the screen can't be followed", () => {
    expect(startFollow(both(screenAt(P, 300)), { x: 1438, y: 300, width: 400, height: 300 })).toBeNull();
  });
  it("gone: saying so (every band looked for, two of them down their whole column at full size) stays fast", () => {
    const f = start();
    const s = both(screenAt(page(99), 300));
    const t0 = performance.now();
    expect(follow(f, s)).toEqual({ found: false });
    expect(performance.now() - t0).toBeLessThan(400);
  });
  it("a whole-screen search stays fast enough to run while he talks (under 250 ms here)", () => {
    const f = start();
    const s = both(screenAt(P, 380, 220)); // the worst case: everywhere
    const t0 = performance.now();
    follow(f, s);
    expect(performance.now() - t0).toBeLessThan(250);
  });
});
