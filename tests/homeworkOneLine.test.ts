// One question, one line (window spec, W5): a question that would get a NEW place gets the place of an earlier one of
// the run when the picture under both boxes is the same and the labels agree (or one is not printed). Drawn pictures
// (tests/fixtures/pixelPage.ts), as in tests/samePlace.test.ts. No AI.
import { describe, expect, it } from "vitest";
import { PlaceMemory, type PlaceItem } from "../src/main/samePlace";
import { text, type Gray } from "./fixtures/pixelPage";

type Box = { x: number; y: number; width: number; height: number };
type Q = { lines: string[]; y: number; x?: number };
const W = 800, H = 600, LINE = 20;
/** The screen: the questions on the left, something else on the right (another picture for every `other`). */
function screen(qs: Q[], other = 0, scale = 1): Gray {
  const g: Gray = { w: W * scale, h: H * scale, d: new Uint8Array(W * H * scale * scale).fill(255) };
  for (const q of qs) q.lines.forEach((l, i) => text(g, l, q.x ?? 40, q.y + i * LINE, scale, 0));
  if (other) for (let y = 60 * scale; y < 540 * scale; y++) for (let x = 500 * scale; x < 780 * scale; x++) g.d[y * g.w + x] = ((Math.floor(x / 24) * 53 + Math.floor(y / 24) * 97 + other * 71) % 200) + 20;
  return g;
}
/** the AI's box of a question, `dy` and `dx` off */
const boxOf = (q: Q, dy = 0, dx = 0): Box => ({ x: (q.x ?? 40) - 4 + dx, y: q.y - 4 + dy, width: Math.max(1, ...q.lines.map((l) => l.length)) * 12 + 8, height: q.lines.length * LINE + 2 });
const item = (label: string, box: Box, printed = true): PlaceItem => ({ label, box, printed });
function memory() {
  const mem = new PlaceMemory();
  mem.start("run");
  return mem;
}
const one = (mem: PlaceMemory, g: Gray, it: PlaceItem) => mem.look(g, [it], 1)[0].place;

const A = ["FIND THE MEAN PREMIUM FOR THE", "20 DRIVERS IN THE SAMPLE."];
const AT: Q = { lines: A, y: 200 };

describe("the same question stays one place", () => {
  it("10 looks while only something else on the screen changes", () => {
    const mem = memory();
    const places = Array.from({ length: 10 }, (_, i) => one(mem, screen([AT], i + 1), item("1", boxOf(AT))));
    expect(new Set(places).size).toBe(1);
  });
  it("10 looks while the page jumps", () => {
    const mem = memory();
    const places = [200, 420, 90, 330, 60, 480, 150, 390, 240, 510].map((y, i) => {
      if (i) mem.moved({ kind: "next" });
      const q = { lines: A, y };
      return one(mem, screen([q]), item("1", boxOf(q)));
    });
    expect(new Set(places).size).toBe(1);
  });
  it('after "back" to a screen that is not as it was', () => {
    const mem = memory();
    const first = one(mem, screen([AT], 1), item("1", boxOf(AT)));
    mem.anchor();
    mem.moved({ kind: "top" });
    const elsewhere = { lines: ["NAME ONE PUBLIC GOOD AND SAY", "WHY IT IS ONE."], y: 300 };
    expect(one(mem, screen([elsewhere], 2), item("2", boxOf(elsewhere)))).not.toBe(first);
    mem.moved({ kind: "back" });
    const q = { lines: A, y: 320 };
    expect(one(mem, screen([q], 3), item("1", boxOf(q)))).toBe(first);
  });
  it.each([[38, 0], [-38, 0], [0, 11], [0, -11], [25, -9], [-30, 10]])("sloppy boxes: %i down, %i sideways", (dy, dx) => {
    const mem = memory();
    const first = one(mem, screen([AT], 1), item("1", boxOf(AT)));
    expect(one(mem, screen([AT], 2), item("1", boxOf(AT, dy, dx)))).toBe(first);
  });
  it("on a 2x screen too", () => {
    const mem = memory();
    const b = (dy: number) => Object.fromEntries(Object.entries(boxOf(AT, dy)).map(([k, v]) => [k, v * 2])) as Box;
    const [a] = mem.look(screen([AT], 1, 2), [item("1", b(0))], 2);
    const [c] = mem.look(screen([AT], 2, 2), [item("1", b(20))], 2);
    expect(c.place).toBe(a.place);
  });
  it.each([["the first", false, true], ["the second", true, false], ["neither", false, false]])("label not printed (%s): the labels may differ", (_n, p1, p2) => {
    const mem = memory();
    const first = one(mem, screen([AT], 1), item("1", boxOf(AT), p1));
    expect(one(mem, screen([AT], 2), item("7", boxOf(AT), p2))).toBe(first);
  });
});

describe("two questions stay two", () => {
  it("the same number with other words", () => {
    const mem = memory();
    const b = { lines: ["FIND THE MODE OF THE CLAIMS FOR", "35 HOUSES IN THE SURVEY."], y: 200 };
    const first = one(mem, screen([AT], 1), item("3", boxOf(AT)));
    expect(one(mem, screen([b], 2), item("3", boxOf(b)))).not.toBe(first);
  });
  it("one digit apart under the same number", () => {
    const mem = memory();
    const a = { lines: ["IS 87 A PRIME NUMBER OR NOT?"], y: 200 }, b = { lines: ["IS 91 A PRIME NUMBER OR NOT?"], y: 200 };
    const first = one(mem, screen([a], 1), item("2", boxOf(a)));
    expect(one(mem, screen([b], 2), item("2", boxOf(b)))).not.toBe(first);
  });
  it("blank and nearly blank boxes prove nothing", () => {
    const mem = memory();
    const blank = { x: 40, y: 400, width: 300, height: 60 };
    const speck = (i: number) => {
      const g = screen([], i);
      for (let x = 60; x < 64; x++) g.d[420 * g.w + x] = 0;
      return g;
    };
    expect(one(mem, screen([], 1), item("1", blank))).not.toBe(one(mem, screen([], 2), item("1", blank)));
    mem.moved({ kind: "next" });
    const a = one(mem, speck(3), item("1", blank));
    expect(one(mem, speck(4), item("1", blank))).not.toBe(a);
  });
  it("two equal looking short lines with different numbers", () => {
    const mem = memory();
    const q = { lines: ["SHOW YOUR WORK."], y: 200 }, again = { lines: ["SHOW YOUR WORK."], y: 420 };
    const first = one(mem, screen([q], 1), item("3", boxOf(q)));
    mem.moved({ kind: "next" });
    expect(one(mem, screen([again], 2), item("4", boxOf(again)))).not.toBe(first);
  });
  it("two copies on one screen are two places", () => {
    const mem = memory();
    const a = { lines: A, y: 100 }, b = { lines: A, y: 300 };
    const got = mem.look(screen([a, b], 1), [item("1", boxOf(a), false), item("2", boxOf(b), false)], 1);
    expect(got[0].place).not.toBe(got[1].place);
  });
});

describe("time", () => {
  it("with 40 questions remembered, a look of 6 other ones stays quick", () => {
    const mem = memory();
    const q = (n: number, i: number) => ({ lines: [`QUESTION ${n} ASKS ABOUT ITEM ${n * 37}`], y: 40 + i * 90 });
    const see = (from: number) => {
      const qs = Array.from({ length: 6 }, (_, i) => q(from + i, i));
      mem.moved({ kind: "next" });
      const g = screen(qs);
      const items = qs.map((x, i) => item(String(from + i), boxOf(x), false));
      const t = performance.now();
      const got = mem.look(g, items, 1);
      return { ms: performance.now() - t, places: got.map((o) => o.place) };
    };
    const seen: number[] = [];
    for (let n = 1; n <= 37; n += 6) seen.push(...see(n).places);
    const last = see(101);
    expect(last.ms).toBeLessThan(600);
    for (const p of last.places) expect(seen).not.toContain(p);
  }, 30_000);
});
