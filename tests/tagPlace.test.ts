// C (Dec 22, 11:36 pm): "(0.605, 0.694)" and "(0.133, 0.207)" floated over empty paper for 90 s, partly over the window
// next to the homework. A tag sits by its own question, inside that page's window, or there is none.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { cardPlaces, clearPlace, tagSpot, withTag } from "../src/renderer/tagPlace";
import { areThere, wordsOf } from "../src/main/tagCheck";

type Box = { x: number; y: number; width: number; height: number };
const WIN: Box = { x: 100, y: 50, width: 900, height: 700 };
const SIZE = { width: 110, height: 28 };
const tag = (p: { left: number; top: number }, s = SIZE): Box => ({ x: p.left, y: p.top, ...s });
const hit = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const within = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;

describe("tagSpot", () => {
  it("room beside it: just right of the question, level with its top", () => {
    const q = { x: 200, y: 200, width: 500, height: 90 };
    const p = tagSpot(q, SIZE, WIN, [])!;
    expect(p.left).toBeGreaterThanOrEqual(q.x + q.width);
    expect(p.left).toBeLessThanOrEqual(q.x + q.width + 16);
    expect(Math.abs(p.top - q.y)).toBeLessThanOrEqual(6);
  });
  it("no room beside it: inside its own top right corner, never past the window's edge", () => {
    const q = { x: 200, y: 200, width: 780, height: 90 };
    const p = tagSpot(q, SIZE, WIN, [])!;
    expect(within(tag(p), WIN)).toBe(true);
    expect(within(tag(p), q), "inside the question").toBe(true);
    expect(p.left + SIZE.width).toBeGreaterThanOrEqual(q.x + q.width - 12);
    expect(p.top - q.y).toBeLessThanOrEqual(8);
  });
  it("never on the next question's text", () => {
    const q = { x: 200, y: 200, width: 780, height: 16 }, next = { x: 200, y: 218, width: 780, height: 60 };
    const p = tagSpot(q, SIZE, WIN, [next]);
    if (p) expect(hit(tag(p), next)).toBe(false);
  });
  it("another question beside it (two columns): not over it", () => {
    const q = { x: 120, y: 200, width: 400, height: 80 }, other = { x: 530, y: 200, width: 400, height: 80 };
    const p = tagSpot(q, SIZE, WIN, [other])!;
    expect(hit(tag(p), other)).toBe(false);
  });
  it.each([["above the window", { x: 200, y: -200, width: 500, height: 90 }], ["below it", { x: 200, y: 900, width: 500, height: 90 }], ["beside it", { x: 1100, y: 200, width: 500, height: 90 }]])("the question is %s: no tag", (_n, q) => {
    expect(tagSpot(q, SIZE, WIN, [])).toBeNull();
  });
  it("3,000 random layouts: inside the window, on no other question, beside or in its own", () => {
    let k = 0, shown = 0;
    const r = (n: number) => {
      let v = Math.imul(++k ^ 0x5bd1e995, 2246822507);
      v = Math.imul(v ^ (v >>> 13), 3266489909);
      return ((v ^ (v >>> 16)) >>> 0) % n;
    };
    for (let i = 0; i < 3000; i++) {
      const q = { x: r(1100), y: r(800), width: 60 + r(800), height: 16 + r(150) };
      const others = [{ x: q.x, y: q.y + q.height + r(40), width: q.width, height: 40 }, { x: q.x, y: q.y - 40 - r(40), width: q.width, height: 40 }];
      const size = { width: 30 + r(120), height: 20 + r(16) };
      const p = tagSpot(q, size, WIN, others);
      if (!p) continue;
      shown++;
      const t = tag(p, size), where = JSON.stringify({ q, size, p });
      expect(within(t, WIN), where).toBe(true);
      expect(others.some((o) => hit(t, o)), where).toBe(false);
      expect(t.x >= q.x && t.x <= q.x + q.width + 16, where).toBe(true);
      expect(t.y >= q.y - 8 && t.y <= q.y + q.height, where).toBe(true);
    }
    expect(shown).toBeGreaterThan(800);
  });
});

// The app's side (C1 to C5) needs a browser to run; these hold what can be read from it.
describe("the app uses it", () => {
  const sweep = () => fs.readFileSync("src/renderer/Sweep.tsx", "utf8");
  const app = () => fs.readFileSync("src/renderer/App.tsx", "utf8");
  it("a tag is placed by tagSpot, not at a fixed offset from where the question was", () => {
    expect(sweep() + app()).toMatch(/tagSpot\(/);
    expect(sweep()).not.toMatch(/left: item\.box\.x \+ item\.box\.width \+ 8/);
  });
  it("and follows the page with the lesson's follower (C2)", () => {
    const uses = app().match(/new BoxFollower\(\)/g) ?? [];
    expect(uses.length + (sweep().match(/BoxFollower/g) ?? []).length, "a follower for the tags too").toBeGreaterThan(2);
  });
});

describe("the finished card and Milo cover no tag and no question", () => {
  const screens = [[1280, 800], [1440, 900], [1728, 1117]] as const;
  const milo = (W: number, H: number): Box => ({ x: W - 130, y: H - 130, width: 110, height: 110 });
  it.each(screens)("%i x %i: every place for the card is on the screen and clear of Milo's corner", (W, H) => {
    for (const p of cardPlaces(W, H, milo(W, H), 16)) {
      expect(within(p, { x: 0, y: 0, width: W, height: H }), JSON.stringify(p)).toBe(true);
      expect(hit(p, milo(W, H)), JSON.stringify(p)).toBe(false);
    }
  });
  it.each(screens)("%i x %i: a page on the left, in the middle or on the right: the card covers no question and no tag's room", (W, H) => {
    for (const x of [30, (W - 600) / 2 - 160, W - 640 - 150]) {
      const qs = [120, 260, 400, 540].map((y) => ({ x, y, width: 420, height: 90 }));
      const at = clearPlace(cardPlaces(W, H, milo(W, H), 16), qs.map(withTag));
      for (const q of qs) {
        expect(hit(at, q), `page at ${x}: card ${JSON.stringify(at)}`).toBe(false);
        const t = tagSpot(q, SIZE, { x: 0, y: 0, width: W, height: H }, [at, ...qs.filter((o) => o !== q)]);
        expect(t && hit(tag(t), at), "a tag under the card").toBeFalsy();
        expect(t, "and the tag is still there").not.toBeNull();
      }
    }
  });
  it("clearPlace: the first free one; none free: the one that covers least", () => {
    const places = [{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 0, width: 10, height: 10 }, { x: 40, y: 0, width: 10, height: 10 }];
    expect(clearPlace(places, [{ x: 0, y: 0, width: 5, height: 5 }])).toEqual(places[1]);
    expect(clearPlace(places, [{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 0, width: 10, height: 2 }, { x: 40, y: 0, width: 10, height: 6 }])).toEqual(places[1]);
  });
  it("the app keeps the card and Milo off them", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    expect(app).toMatch(/clearPlace\(cardPlaces\([^\n]*, boxes\)/); // the card: clear of this screen's questions
    expect(app).toMatch(/avoid=\{cardAt \? \[cardAt\] : \[\]\}/); // no tag under the card
    expect(app).toMatch(/const taken = \[\.\.\.tagsUp\.values\(\), \.\.\.\(cardAt \? \[cardAt\] : \[\]\)\]/); // Milo: on neither
    expect(app).toMatch(/clearPlace\(along, taken\)/);
  });
});

describe("each question proves it is there (tagCheck.ts)", () => {
  const paint = (dots: [number, number, number][]) => {
    const g = { w: 100, h: 20, d: new Uint8Array(2000).fill(255) };
    for (const [x, w, v] of dots) for (let y = 5; y < 15; y++) g.d.fill(v, y * 100 + x, y * 100 + x + w);
    return g;
  };
  const q = paint([[5, 4, 0], [15, 4, 0], [25, 4, 0]]);
  it("the same words: there; something typed beside them: still there", () => {
    expect(areThere(wordsOf(q)!, q)).toBe(true);
    expect(areThere(wordsOf(q)!, paint([[5, 4, 0], [15, 4, 0], [25, 4, 0], [60, 20, 0]]))).toBe(true);
  });
  it("other words, empty paper, covered, or cut off: not there", () => {
    for (const now of [paint([[10, 4, 0], [20, 4, 0], [30, 4, 0]]), paint([]), paint([[0, 100, 110]]), null, { w: 50, h: 20, d: new Uint8Array(1000) }]) expect(areThere(wordsOf(q)!, now)).toBe(false);
  });
  it("a blank box has no words to know it by", () => expect(wordsOf(paint([]))).toBeNull());
});
