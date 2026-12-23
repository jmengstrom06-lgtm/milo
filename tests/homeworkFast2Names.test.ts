// Round 2, R4: a number is passed on to a part ("b") only from the same column above it. Boxes that reach over the gutter
// are decided by where most of each box lies; not clear = the bare letter, never a wrong number.
import { describe, expect, it } from "vitest";
import { sweepLines, type LineItem } from "../src/main/sweepLines";

const it_ = (label: string, place: number, x: number, y: number, width: number): LineItem => ({ label, answer: `p${place}`, kind: "none", place, fuller: false, printed: true, box: { x, y, width, height: 40 } });
const names = (items: LineItem[]) => Object.fromEntries(sweepLines([{ look: 1, items }]).map((l) => [l.key.split(" ")[1], l.label.replace(/ \(\d+\)$/, "")]));
/** two columns, the gutter at 390: 38a, b on the left (from 40, 340 wide), 41a, b on the right (from 400) */
const two = (lw: number, rx: number, rw: number) => [it_("38a", 1, 40, 100, lw), it_("b", 2, 40, 200, lw), it_("41a", 3, rx, 120, rw), it_("b", 4, rx, 220, rw)];
const right = { 1: "38a", 2: "38b", 3: "41a", 4: "41b" };

describe("R4: two columns", () => {
  it.each([["clean", 340, 400, 340], ["20 points over", 380, 400, 340], ["80 over", 440, 400, 340], ["150 over", 510, 400, 340], ["from the right one, 120 over", 340, 260, 480], ["both over", 420, 340, 400]] as const)("boxes %s: each b takes its own column's number", (_n, lw, rx, rw) => {
    expect(names(two(lw, rx, rw))).toEqual(right);
  });
  it("boxes as wide as the page: not clear, so the right number or the bare letter", () => {
    const got = names(two(700, 40, 700));
    for (const [k, v] of Object.entries(right)) expect([v, v.replace(/^\d+/, "")], `place ${k} is ${v}`).toContain(got[k]);
  });
  it.each([0, 20, 60, 120])("a b in the right column, nothing above it there, 38a reaching %i points over: stays b", (over) => {
    expect(names([it_("38a", 1, 40, 100, 340 + over), it_("b", 2, 400, 200, 340)])).toEqual({ 1: "38a", 2: "b" });
  });
  it("a narrow part under a wide stem, and an indented one, are the same column", () => {
    expect(names([it_("38a", 1, 40, 100, 640), it_("b", 2, 40, 200, 140), it_("c", 3, 90, 300, 160)])).toEqual({ 1: "38a", 2: "38b", 3: "38c" });
  });
  it("any widths (most of each box on its own side): never another question's number", () => {
    let seed = 7;
    const r = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const bad: string[] = [];
    for (let k = 0; k < 2000; k++) {
      const lw = 120 + r(390), rx = 300 + r(101), rw = Math.max(2 * (390 - rx) + 60, 120 + r(360)), dy = r(90) - 45;
      const items = [it_("38a", 1, 40, 100, lw), it_("b", 2, 40, 200, lw), it_("41a", 3, rx, 100 + dy, rw), it_("b", 4, rx, 200 + dy, rw)];
      const got = names(items);
      for (const [p, v] of Object.entries(right)) if (got[p] !== v && got[p] !== v.replace(/^\d+/, "")) bad.push(`left ${lw} wide, right ${rx}+${rw}, ${dy} down: ${p} is ${v}, shown ${got[p]}`);
    }
    expect(bad.slice(0, 5), `${bad.length} wrong names`).toEqual([]);
  });
});
