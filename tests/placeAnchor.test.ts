// B4: showing answers, Milo goes up to the start of the set and then comes back to the student's place. The look taken
// after that jump joins the student's first look only when the picture is the same there.
import { describe, expect, it } from "vitest";
import { PlaceMemory, type PlaceItem } from "../src/main/samePlace";
import { shoot, SCREEN, type Block, type Extra } from "./fixtures/pixelPage";

const PAGE: Block[] = ["WHAT IS A PRICE FLOOR?", "NAME TWO CAUSES OF DEBT.", "WHY DO FIRMS EXIT?", "WHAT DOES GDP COUNT?", "NAME ONE PUBLIC GOOD.", "WHO SETS THE RATE?", "DEFINE A SUNK COST.", "WHAT IS A MONOPOLY?", "WHY DO CEILINGS FAIL?", "WHAT IS A TARIFF?", "WHEN IS SUPPLY FLAT?", "HOW DO BANKS LEND?"].map((a, i) => ({ id: String(i + 1), lines: [`${a}`, "SHOW YOUR WORK."], gap: 60 }));
const area = { x: 0, y: 0, width: 480, height: SCREEN.height };
type Anchored = PlaceMemory & { anchor: () => void };

function walker(page: Block[] = PAGE) {
  const mem = new PlaceMemory() as Anchored;
  mem.start("r");
  let top = 0;
  const look = (at: number, extra: Extra & { pointer?: { x: number; y: number } } = {}, blocks = page) => {
    top = at;
    const s = shoot(blocks, { scroll: at, ...extra });
    const read: PlaceItem[] = s.boxes.filter((b) => b.visible === b.full).map((b) => ({ label: b.id, box: b.box, printed: false, answer: `a${b.id}` }));
    const mask = extra.pointer ? { x: extra.pointer.x - 16, y: extra.pointer.y - 16, width: 32, height: 32 } : null;
    const got = mem.look(s.gray, read, 1, mask);
    return new Map(read.map((r, i) => [r.label, got[i].place]));
  };
  const scroll = (to: number, extra: Extra = {}) => {
    mem.moved({ kind: to > top ? "down" : "up", by: Math.abs(to - top), area });
    return look(to, extra);
  };
  const back = (to: number, extra: Parameters<typeof look>[1] = {}, blocks = page) => {
    mem.moved({ kind: "back" } as never);
    return look(to, extra, blocks);
  };
  return { mem, look, scroll, back };
}
/** every question of `now` that was in `was` has the same place; how many that is */
const same = (was: Map<string, number>, now: Map<string, number>) => [...now].filter(([l, p]) => was.get(l) === p).length;

describe("the way back to the student's place", () => {
  const up = () => {
    const w = walker();
    const first = w.look(600);
    w.mem.anchor();
    w.scroll(380);
    w.scroll(160);
    w.scroll(0);
    expect(first.size).toBeGreaterThanOrEqual(3);
    return { ...w, first };
  };
  it("the same picture: the same places, and what he then scrolls to is known by them", () => {
    const w = up();
    const again = w.back(600);
    expect(same(w.first, again)).toBe(w.first.size);
    const below = w.scroll(820);
    expect(same(again, below), "what both screens show").toBeGreaterThanOrEqual(1);
    expect([...below].filter(([l, p]) => again.has(l) && again.get(l) !== p)).toEqual([]);
  });
  it("a few points off, nothing else changed: the same places", () => {
    for (const off of [-6, -1, 1, 6]) {
      const w = up();
      const again = w.back(600 + off);
      expect(same(w.first, again), `${off} off`).toBe([...again.keys()].filter((l) => w.first.has(l)).length);
    }
  });
  it("the mouse pointer on it does not count", () => {
    const w = up();
    expect(same(w.first, w.back(600, { pointer: { x: 200, y: 300 } }))).toBe(w.first.size);
  });
  it("the page is not the one he left (another question in the same spot): all new", () => {
    const w = up();
    const other = PAGE.map((b) => ({ ...b, lines: [b.lines[0].replace("?", " NOW?").replace("DEBT.", "DEBT TODAY."), b.lines[1]] }));
    const again = w.back(600, {}, other);
    expect([...again.values()].filter((p) => [...w.first.values()].includes(p))).toEqual([]);
  });
  it("landed somewhere else: all new (no looser matching)", () => {
    const w = up();
    const again = w.back(750);
    expect([...again].filter(([l, p]) => w.first.get(l) === p)).toEqual([]);
  });
  it("few pictures are held, and none after the run", () => {
    const w = up();
    expect(w.mem.held).toBeLessThanOrEqual(2);
    w.back(600);
    expect(w.mem.held).toBeLessThanOrEqual(2);
    w.mem.end();
    expect(w.mem.held).toBe(0);
    const v = up();
    v.mem.start("another");
    expect(v.mem.held).toBe(0);
  });
});
