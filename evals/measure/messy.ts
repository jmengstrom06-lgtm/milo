// Pages a student wrote by hand, and badly: slanted, uneven, crossed out, faint, lines running into each other. Every page twice, as in
// screens.ts: once clean and once with ONE planted mistake (what follows from it is worked out from it). Drawn with the app's own
// handwriting font, each letter pushed around on its own. The same page always comes out the same. Everything is made up.
import fs from "node:fs";
import path from "node:path";
import { mac, type Pair } from "./screens";

type Hand = { /** degrees the letters lean */ slant?: number; /** how far a letter jumps, turns and grows */ uneven?: number; /** 0 to 1: how hard the pencil pressed */ press?: number; /** pixels from line to line */ line?: number; /** how close the letters stand, in pixels */ tight?: number; /** the whole page is turned, in degrees */ turn?: number };
type Word = string | { /** scribbled out: not part of the work any more */ out: string } | { /** where the mistake is */ at: string };
export type Messy = Pair & { mess: string[] };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Numbers from 0 to 1 that only look random: the same page is as messy in every run, and its two versions are messy in the same way. */
function dice(seed: string): () => number {
  let a = [...seed].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
let font = "";
const caveat = () => (font ||= fs.readFileSync(path.join(path.dirname(require.resolve("@fontsource/caveat/package.json")), "files/caveat-latin-500-normal.woff2")).toString("base64"));

function written(id: string, lines: Word[][], h: Hand): string {
  const line = h.line ?? 62, u = h.uneven ?? 0.4;
  return lines.map((words, n) => {
    const roll = dice(`${id}|${n}`), far = (x: number) => ((roll() * 2 - 1) * x).toFixed(1);
    const pen = (t: string) => [...t].map((c) => (c === " " ? `<span style="display:inline-block;width:${(11 + roll() * 9 * u).toFixed(1)}px"></span>` : `<span style="display:inline-block;margin-right:${-(h.tight ?? 0)}px;transform:translateY(${far(7 * u)}px) rotate(${far(11 * u)}deg) skewX(${-(h.slant ?? 0)}deg) scale(${(1 + (roll() * 2 - 1) * 0.28 * u).toFixed(2)})">${esc(c)}</span>`)).join("");
    const scribble = () => `<svg style="position:absolute;left:-6px;top:0;width:calc(100% + 12px);height:100%" viewBox="0 0 100 40" preserveAspectRatio="none"><path d="M0 ${24 + roll() * 6} ${Array.from({ length: 9 }, (_, i) => `L${(i + 1) * 11} ${(i % 2 ? 26 + roll() * 8 : 9 + roll() * 8).toFixed(1)}`).join(" ")} M2 20 L98 ${(17 + roll() * 7).toFixed(1)}" fill="none" stroke="#26324f" stroke-width="2.4" vector-effect="non-scaling-stroke"/></svg>`;
    const html = words.map((w) => (typeof w === "string" ? pen(w) : "out" in w ? `<span style="position:relative;display:inline-block">${pen(w.out)}${scribble()}</span>` : `<span data-at style="display:inline-block">${pen(w.at)}</span>`)).join("");
    return `<div style="height:${line}px;white-space:nowrap;margin-left:${(roll() * 46 * u).toFixed(0)}px;transform:rotate(${far(1.6 * u)}deg);transform-origin:left">${html}</div>`;
  }).join("");
}
/** A scanned worksheet in a window: the question is printed, the work under it is by hand. */
const sheet = (id: string, title: string, ask: string, lines: Word[][], h: Hand) => mac("Preview", `${title}.pdf`, `<style>@font-face{font-family:Hand;src:url(data:font/woff2;base64,${caveat()}) format("woff2")}</style>
<svg width="0" height="0" style="position:absolute"><filter id="shaky"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="4.5"/></filter></svg>
<div style="width:960px;height:770px;margin:12px auto 0;background:#fbfaf4;padding:38px 64px;box-shadow:0 1px 5px #0004;overflow:hidden"><div style="font:17px/1.5 'Times New Roman',serif">${esc(title)}<span style="float:right">Name ______________</span><p style="margin:10px 0 18px">${esc(ask)}</p></div>
<div style="height:600px;background:repeating-linear-gradient(#fbfaf4 0 41px,#cfdcec 41px 42px)"><div style="font:46px/1.1 Hand;color:#26324f;opacity:${h.press ?? 0.92};filter:url(#shaky);transform:rotate(${h.turn ?? 0}deg);transform-origin:left top;padding:8px 0 0 18px">${written(id, lines, h)}</div></div></div>`, "#8d9099");

const page = (id: string, kind: string, mess: string[], h: Hand, title: string, ask: string, work: (bad: boolean) => Word[][], subtle?: true): Messy => ({ id, kind, mess, ...(subtle ? { subtle } : {}), page: (bad) => sheet(id, title, ask, work(bad), h) });
const or = (bad: boolean, wrong: string, right: string) => ({ at: bad ? wrong : right });
export const MESSY: Messy[] = [
  page("add-fractions", "arithmetic", ["slanted"], { slant: 24, uneven: 0.5, turn: 1.5 }, "Fractions review", "3. Add, and write the answer as one fraction:  3/4 + 5/6", (b) => [["3/4 = 9/12"], ["5/6 = ", or(b, "8/12", "10/12")], [b ? "9/12 + 8/12 = 17/12" : "9/12 + 10/12 = 19/12"]]),
  page("minus-bracket", "sign", ["uneven"], { uneven: 1.15 }, "Linear equations", "6. Solve for x:  7 − 3(x − 2) = 1", (b) => [["7 − 3x ", or(b, "− 6", "+ 6"), " = 1"], [b ? "1 − 3x = 1" : "13 − 3x = 1"], [b ? "3x = 0" : "3x = 12"], [b ? "x = 0" : "x = 4"]]),
  page("roots-of-factors", "sign", ["crossed out"], { uneven: 0.6, slant: 6 }, "Factoring", "2. Solve by factoring:  x² − 5x − 14 = 0", (b) => [[{ out: "(x − 2)(x + 7)" }], ["(x − 7)(x + 2) = 0"], ["x − 7 = 0 ", { out: "and" }, " or x + 2 = 0"], [or(b, "x = −7 or x = 2", "x = 7 or x = −2")]], true),
  page("derivative-of-6x", "formula", ["faint"], { uneven: 0.6, press: 0.34, slant: 8 }, "Calc I: derivatives", "5. f(x) = 4x³ − 6x + 1.  Find f ′(2).", (b) => [["f '(x) = 12x² ", or(b, "− 6x", "− 6")], [b ? "f '(2) = 12(4) − 6(2)" : "f '(2) = 12(4) − 6"], [b ? "= 48 − 12 = 36" : "= 48 − 6 = 42"]], true),
  page("forgot-the-square", "formula", ["overlapping"], { uneven: 0.8, line: 38, tight: 3, slant: 5 }, "Physics: motion", "4. A car going 12 m/s speeds up at 3 m/s² for 4 s. How far does it go in those 4 s?", (b) => [["d = vt + ½at²"], ["vt = 12(4) = 48"], ["½at² = ½(3)(4²) = ", or(b, "6", "24")], [b ? "d = 48 + 6" : "d = 48 + 24"], [b ? "d = 54 m" : "d = 72 m"]]),
  page("sum-of-five", "arithmetic", ["crossed out", "slanted"], { uneven: 0.7, slant: 21, turn: -1.5 }, "Stats: the mean", "1. Find the mean of 14, 9, 17, 12 and 8.", (b) => [["14 + 9 + 17 + 12 + 8 ", { out: "= 70" }], ["sum = ", or(b, "58", "60")], [{ out: "60/4" }, b ? " mean = 58/5" : " mean = 60/5"], [b ? "= 11.6" : "= 12"]], true),
  page("inches-to-feet", "unit", ["faint", "uneven"], { uneven: 1.05, press: 0.38 }, "Measurement", "8. A board is 6 ft long and 36 in wide. What is its area in square feet?", (b) => [["36 in = ", or(b, "4 ft", "3 ft")], [b ? "A = 6 × 4" : "A = 6 × 3"], [b ? "A = 24 square ft" : "A = 18 square ft"]]),
  page("photosynthesis", "fact", ["overlapping", "slanted", "crossed out"], { uneven: 0.75, slant: 18, line: 37, tight: 2, turn: 1 }, "Bio 1: short answer", "7. In your own words: what does a plant do in photosynthesis?", (b) => [["A plant uses ", { out: "heat" }, " light to make sugar."], ["It takes in ", or(b, "oxygen and gives off", "carbon dioxide and gives")], [b ? "carbon dioxide. This happens in" : "off oxygen. This happens in"], ["the chloroplasts. The sugar"], ["stores the energy for later."]]),
];
