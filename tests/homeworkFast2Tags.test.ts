// Round 2, R3: a tag stays only on its own question. One number, letter or sign that changed takes it away, also when the
// rest is the same; half a pixel of shift, another smoothing and the zoom bar are no change. Real Chrome text (made-up
// questions), 1x and 2x, light and dark: tests/fixtures/makeTagPairs.cjs.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { areThere, wordsOf } from "../src/main/tagCheck";
import type { Gray } from "../src/main/pageFollow";

type Pair = { scale: number; dark: boolean; a: string; b: string; w: number; h: number; A: Gray; B: Gray };
const raw = gunzipSync(readFileSync("tests/fixtures/tagPairs.bin.gz")), end = raw.indexOf(10);
let at = end + 1;
const pairs: Pair[] = (JSON.parse(raw.subarray(0, end).toString()) as Omit<Pair, "A" | "B">[]).map((p) => {
  const next = (): Gray => ({ w: p.w, h: p.h, d: Uint8Array.from(raw.subarray(at, (at += p.w * p.h)), (v) => v * 17) });
  return { ...p, A: next(), B: next() };
});
const name = (p: Pair) => `${p.scale}x ${p.dark ? "dark" : "light"} "${p.a}" -> "${p.b}"`;

const map = (g: Gray, f: (v: number, x: number, y: number) => number): Gray => {
  const d = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) d[y * g.w + x] = Math.max(0, Math.min(255, Math.round(f(g.d[y * g.w + x], x, y))));
  return { w: g.w, h: g.h, d };
};
const px = (g: Gray, x: number, y: number) => g.d[Math.max(0, Math.min(g.h - 1, y)) * g.w + Math.max(0, Math.min(g.w - 1, x))];
/** half a pixel to one side: each pixel is the mean of itself and its neighbor */
const half = (g: Gray, dx: number, dy: number) => map(g, (v, x, y) => (v + px(g, x + dx, y + dy)) / 2);
/** the viewer's zoom bar over the blank right end of the box (the words end 90 points before it) */
const bar = (g: Gray, p: Pair, alpha: number) => map(g, (v, x, y) => (x > g.w - 70 * p.scale && y > g.h / 3 ? v * (1 - alpha) + 110 * alpha : v));

const SAME: [string, (p: Pair) => Gray][] = [
  ["the same picture", (p) => p.A],
  ["half a pixel left", (p) => half(p.A, 1, 0)],
  ["half a pixel right", (p) => half(p.A, -1, 0)],
  ["half a pixel up", (p) => half(p.A, 0, 1)],
  ["half a pixel down", (p) => half(p.A, 0, -1)],
  ["softer edges", (p) => map(p.A, (v, x, y) => (px(p.A, x - 1, y) + 6 * v + px(p.A, x + 1, y)) / 8)],
  ["a little bolder or thinner", (p) => map(p.A, (v) => 255 * Math.pow(v / 255, 1.15))],
  ["the zoom bar, faint", (p) => bar(p.A, p, 0.35)],
  ["the zoom bar, full", (p) => bar(p.A, p, 0.85)],
];

describe("R3: a changed question loses its tag", { timeout: 60_000 }, () => {
  it("has at least 200 real pairs, both sizes, light and dark", () => {
    expect(pairs.length).toBeGreaterThanOrEqual(200);
    for (const s of [1, 2]) for (const d of [false, true]) expect(pairs.filter((p) => p.scale === s && p.dark === d).length).toBeGreaterThanOrEqual(50);
  });
  it("0 tags stay on a question that changed", () => {
    const stayed = pairs.filter((p) => areThere(wordsOf(p.A)!, p.B)).map(name);
    expect(stayed.slice(0, 8), `${stayed.length} of ${pairs.length} stay`).toEqual([]);
  });
  it("0 stay when the changed page is half a pixel off too, or smoothed", () => {
    const stayed = pairs.flatMap((p) => ([half(p.B, 1, 0), half(p.B, 0, 1)].some((g) => areThere(wordsOf(p.A)!, g)) ? [name(p)] : []));
    expect(stayed.slice(0, 8), `${stayed.length} of ${pairs.length} stay`).toEqual([]);
  });
});

describe("R3: the same question keeps its tag (200 scrolls and more)", { timeout: 60_000 }, () => {
  it.each(SAME)("%s: 0 vanish", (_n, f) => {
    const gone = pairs.filter((p) => !areThere(wordsOf(p.A)!, f(p))).map(name);
    expect(gone.slice(0, 8), `${gone.length} of ${pairs.length} vanish`).toEqual([]);
  });
  it("what the student types well beside the words does not count", () => {
    const gone = pairs.filter((p) => !areThere(wordsOf(p.A)!, map(p.A, (v, x, y) => (x > p.w - 50 * p.scale && x < p.w - 20 * p.scale && y > p.h / 3 && y < (2 * p.h) / 3 && x % (4 * p.scale) < p.scale ? (p.dark ? 232 : 17) : v)))).map(name);
    expect(gone.slice(0, 8), `${gone.length} of ${pairs.length} vanish`).toEqual([]);
  });
});
