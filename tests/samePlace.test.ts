// A problem is known by WHERE IT IS on the page (src/main/samePlace.ts, pure pixels). Dec 22 live test: 2 problems
// became 7. Order of harm: a hidden question (never), a wrong number, a repeat. Pictures here are drawn with a
// bitmap font (tests/fixtures/pixelPage.ts): no browser, no AI.
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlaceMemory, type PlaceItem } from "../src/main/samePlace";
import { sweepCore, type SweepItemCore } from "../src/main/sweepCore";
import { shoot, SCREEN, type Block, type Shot, type Screen } from "./fixtures/pixelPage";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type More = Partial<PlaceItem> & { id?: string };
/** A memory and a truth table: which drawn block each place number was first given to. */
function session() {
  const mem = new PlaceMemory();
  mem.start("run-1");
  const owner = new Map<number, string>();
  const hidden: string[] = [];
  /** one look at a shot; every visible block is an item unless `items` says otherwise */
  const look = (s: Shot, opt: { scale?: number; items?: PlaceItem[]; ids?: string[]; mask?: { x: number; y: number; width: number; height: number } } = {}) => {
    const items: PlaceItem[] = opt.items ?? s.boxes.map((b, i) => ({ label: String(i + 1), box: b.box }));
    const ids = opt.ids ?? s.boxes.map((b) => b.id);
    const out = mem.look(s.gray, items, opt.scale ?? 1, opt.mask);
    expect(out).toHaveLength(items.length);
    expect(new Set(out.map((o) => o.place)).size, "two items of one look got one place").toBe(out.length);
    out.forEach((o, i) => {
      if (!owner.has(o.place)) owner.set(o.place, ids[i]);
      else if (owner.get(o.place) !== ids[i]) hidden.push(`${ids[i]} taken for ${owner.get(o.place)}`);
    });
    return out;
  };
  return { mem, look, hidden, owner };
}
const item = (s: Shot, i: number, label: string, more: More = {}): PlaceItem => ({ label, box: s.boxes[i].box, ...more });

// an invented two-problem deck: the same opening, a figure each, taller than the screen
const OPEN = ["A THEATER GROUP RENTS A NEW HALL", "AND WANTS LOW PRICES FOR FAMILIES", "WHILE STILL COVERING ITS COSTS."];
const DECK: Block[] = [
  { id: "seats", lines: ["SEATING", ...OPEN, "THE HALL HOLDS 14 ROWS OF 18", "SEATS. 27 SEATS STAY EMPTY FOR", "THE LIGHTING EQUIPMENT.", "HOW MANY TICKETS CAN THEY SELL", "FOR ONE SHOW?"], figure: 4, gap: 40 },
  { id: "budget", lines: ["BUDGET", ...OPEN, "RENT IS $1350 PER SHOW AND A", "PRINTED PROGRAM COSTS $2.", "200 PEOPLE ATTEND ONE SHOW AND", "EACH GETS A PROGRAM. WHAT IS THE", "TOTAL COST OF THAT SHOW?"], figure: 6, gap: 300 },
];
const DEC22 = [0, 138, 0, 5, 240, 276, 466]; // his seven looks, to this page's size

/** repeatable jitter, like the AI's sloppy boxes */
function sloppy(s: Shot, seed: number, scale = 1): Shot {
  let v = seed * 7919 + 13;
  const rnd = () => (v = (v * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const j = () => (rnd() - 0.5) * 8 * scale;
  return { ...s, boxes: s.boxes.map((b) => ({ ...b, box: { x: b.box.x + j(), y: b.box.y + j(), width: b.box.width + j(), height: b.box.height + j() } })) };
}
const deckShot = (scroll: number, i: number, scale = 1) => {
  const s = shoot(DECK, { scroll, scale });
  return sloppy({ ...s, boxes: s.boxes.filter((b) => b.visible > 100 * scale) }, i, scale);
};

describe("his Dec 22 run, replayed", () => {
  it("7 looks: exactly 2 problems", () => {
    const t = session();
    const places = new Set<number>();
    DEC22.forEach((scroll, i) => t.look(deckShot(scroll, i)).forEach((o) => places.add(o.place)));
    expect(t.hidden).toEqual([]);
    expect(places.size).toBe(2);
  });
  it("on a Retina screen (2x) too", () => {
    const t = session();
    const places = new Set<number>();
    [0, 138, 0, 276].forEach((scroll, i) => t.look(deckShot(scroll, i, 2), { scale: 2 }).forEach((o) => places.add(o.place)));
    expect(t.hidden).toEqual([]);
    expect(places.size).toBe(2);
  }, 30_000);
  it("through sweepCore, with the AI numbering from the top of each screen: 2 results, labelled 1 and 2", async () => {
    const mem = new PlaceMemory();
    mem.start("run-1");
    let k = 0, looks = 0;
    const plan = async () => {
      const s = deckShot(DEC22[k], ++looks);
      const read = s.boxes.map((b, i) => ({ label: String(i + 1), box: b.box, printed: false, answer: b.id === "seats" ? "225" : "1750", id: b.id }));
      const got = mem.look(s.gray, read, 1);
      return { ok: true as const, more: k < DEC22.length - 1, items: read.map((r, i) => ({ label: r.label, answer: r.answer, printed: false, kind: "none" as const, ...got[i] })) };
    };
    const o = await sweepCore<SweepItemCore>({ plan, fill: async () => false, scroll: async () => (k < DEC22.length - 1 ? (k++, true) : false), top: async () => void (k = 0), stopped: () => false }, { fill: false, start: "top" });
    expect(o.results.map((r) => [r.label, r.answer])).toEqual([["1", "225"], ["2", "1750"]]);
  });
});

describe("the same spot is known again", () => {
  it("scrolling back up finds the same places", () => {
    const t = session();
    const first = t.look(deckShot(0, 1));
    const down = t.look(deckShot(300, 2));
    const back = t.look(deckShot(0, 3));
    expect(back.map((o) => o.place)).toEqual(first.map((o) => o.place));
    expect(down.length).toBeGreaterThan(0);
    expect(t.hidden).toEqual([]);
  });
  it("the fixed toolbar and footer do not stop it", () => {
    const t = session();
    const [a] = t.look(deckShot(0, 1));
    const [b] = t.look(deckShot(60, 2));
    expect(b.place).toBe(a.place);
  });
  it("the mouse pointer over the problem is ignored (its 32x32 mask)", () => {
    const t = session();
    const [a] = t.look(deckShot(0, 1));
    const s = shoot(DECK, { scroll: 0, pointer: { x: 200, y: 190 } });
    const [b] = t.look(s, { mask: { x: 184, y: 174, width: 32, height: 32 }, items: [item(s, 0, "1")], ids: ["seats"] });
    expect(b.place).toBe(a.place);
  });
  it("cut off at the bottom edge, then fully seen: the same place, marked fuller once", () => {
    const t = session();
    const cut = shoot(DECK, { scroll: 0 }); // the second problem: about half of it shows
    const whole = shoot(DECK, { scroll: 150 });
    const one = (s: Shot) => ({ items: [item(s, s.boxes.findIndex((x) => x.id === "budget"), "1")], ids: ["budget"] });
    const a = t.look(cut, one(cut))[0];
    const b = t.look(whole, one(whole))[0];
    const c = t.look(whole, one(whole))[0];
    expect(a.fuller).toBe(false);
    expect([b.place, c.place]).toEqual([a.place, a.place]);
    expect([b.fuller, c.fuller]).toEqual([true, false]);
  });
  it("nothing moved at all on a page whose two problems open with the same sentences: both known", () => {
    const t = session();
    const first = t.look(shoot(DECK));
    expect(t.look(shoot(DECK)).map((o) => o.place)).toEqual(first.map((o) => o.place));
  });
  it("a little more of it (under 25%) is not fuller", () => {
    const t = session();
    const s = shoot(DECK);
    const half = { ...s.boxes[0].box, height: s.boxes[0].box.height / 1.15 };
    t.look(s, { items: [{ label: "1", box: half }], ids: ["seats"] });
    expect(t.look(s, { items: [item(s, 0, "1")], ids: ["seats"] })[0].fuller).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// attacks: each of these is a DIFFERENT question, and must never be taken for the one before
const q = (id: string, lines: string[], more: Partial<Block> = {}): Block => ({ id, lines, ...more });
const STORE = (m: string, n: string) => [`IF THE PRICE OF ${m} RISES`, "BY 10 PERCENT, WHAT HAPPENS TO", `THE DEMAND FOR ${n}?`];
const CHOICES = (c: string) => ["WHICH STATEMENT IS TRUE?", `A. THE ${c} MAKES ENERGY`, `B. THE ${c} STORES WATER`, "C. NONE OF THESE"];
const FIND = (e: string) => ["FIND THE VALUE OF THE EXPRESSION", e];
const PAIRS: [string, Block, Block][] = [
  ["tea and coffee swapped", q("a", STORE("COFFEE", "TEA")), q("b", STORE("TEA", "COFFEE"))],
  ["same first line, different choices", q("a", CHOICES("NUCLEUS")), q("b", CHOICES("VACUOLE"))],
  ["true / false reversed", q("a", ["TRUE OR FALSE? A TRIANGLE WITH 3", "EQUAL SIDES HAS 3 EQUAL ANGLES."]), q("b", ["TRUE OR FALSE? A TRIANGLE WITH 3", "EQUAL ANGLES HAS 3 EQUAL SIDES."])],
  ["x1 / x2", q("a", FIND("X₁ + 3 = 5")), q("b", FIND("X₂ + 3 = 5"))],
  ["< and <=", q("a", FIND("P(X < 160)")), q("b", FIND("P(X ≤ 160)"))],
  ["and / or", q("a", FIND("P ∧ Q")), q("b", FIND("P ∨ Q"))],
  ["f(0) / f'(0)", q("a", FIND("F(0) = 2")), q("b", FIND("F'(0) = 2"))],
  ["2+3 / 3+2", q("a", FIND("2 + 3")), q("b", FIND("3 + 2"))],
  ["only the figure differs under the same words", q("a", ["IS THIS SHAPE A REGULAR POLYGON?"], { figure: 3 }), q("b", ["IS THIS SHAPE A REGULAR POLYGON?"], { figure: 6 })],
];
const HEAD = q("head", ["CHAPTER 4 REVIEW SHEET", "ANSWER EVERY QUESTION BELOW."]);
const TAIL = q("tail", ["END OF THE REVIEW SHEET", "TURN IT IN ON FRIDAY."], { gap: 400 });

describe("a different question is never taken for one already seen", () => {
  for (const [name, a, b] of PAIRS) {
    it(`${name}: one slide replaces another in place (and it is known again when shown twice)`, () => {
      const t = session();
      const one = shoot([a]), two = shoot([b]);
      const [x] = t.look(one);
      const [y] = t.look(two);
      const [z] = t.look(two);
      expect(y.place).not.toBe(x.place);
      expect(z.place).toBe(y.place);
      expect(t.hidden).toEqual([]);
    });
    it(`${name}: scrolled so the second lands where the first was`, () => {
      const t = session();
      const page = [HEAD, a, b, TAIL];
      const s0 = shoot(page);
      const pitch = s0.boxes[2].box.y - s0.boxes[1].box.y;
      t.look(s0, { items: [item(s0, 1, "1")], ids: ["a"] });
      const s1 = shoot(page, { scroll: pitch });
      const i = s1.boxes.findIndex((bx) => bx.id === "b");
      t.look(s1, { items: [item(s1, i, "1")], ids: ["b"] });
      expect(t.hidden).toEqual([]);
    });
  }
  it("a box around the first line only: what is under it still has to match", () => {
    const t = session();
    const one = shoot([q("a", CHOICES("NUCLEUS"))]), two = shoot([q("b", CHOICES("VACUOLE"))]);
    const first = (s: Shot): PlaceItem => ({ label: "1", box: { ...s.boxes[0].box, height: 26 } });
    const [x] = t.look(one, { items: [first(one)], ids: ["a"] });
    const [y] = t.look(two, { items: [first(two)], ids: ["b"] });
    expect(y.place).not.toBe(x.place);
  });
  it("the same question printed several times: each copy is its own", () => {
    const copy = ["WHICH OF THE FOLLOWING STATEMENTS", "IS TRUE?"];
    const page = [HEAD, ...["c1", "c2", "c3", "c4", "c5", "c6"].map((id) => q(id, copy)), TAIL];
    const pitch = 16 + 2 * 20 + 30;
    for (const scroll of [pitch, 2 * pitch, 3 * pitch, 37]) {
      const t = session();
      t.look(shoot(page), { });
      t.look(shoot(page, { scroll }));
      t.look(shoot(page));
      expect(t.hidden, `scroll ${scroll}`).toEqual([]);
    }
  });
  it("a second page with no overlap is all new", () => {
    const t = session();
    const a = t.look(shoot([q("a", STORE("BUTTER", "BREAD")), q("b", FIND("9 X 7"))]));
    const b = t.look(shoot([q("c", CHOICES("RIBOSOME")), q("d", FIND("8 + 6"))]));
    expect(b.map((o) => o.place)).not.toContain(a[0].place);
    expect(b.map((o) => o.place)).not.toContain(a[1].place);
  });
});

// ---------------------------------------------------------------------------------------------
// rules on top of the pixels (the picture stays still; the reading changes)
const STILL = shoot([q("a", FIND("12 X 5")), q("b", FIND("8 X 6"))]);
const box = (i: number) => STILL.boxes[i].box;
/** first look: `a`; second look of the same picture: `b`. Was b's item given a's place? */
function reread(a: PlaceItem, b: PlaceItem): boolean {
  const mem = new PlaceMemory();
  mem.start("r");
  const [x] = mem.look(STILL.gray, [a], 1);
  return mem.look(STILL.gray, [b], 1)[0].place === x.place;
}
const L = (label: string, more: Partial<PlaceItem> = {}): PlaceItem => ({ label, box: box(0), ...more });

describe("one item per place per look", () => {
  it("the equal label gets the place; the other one is new", () => {
    const mem = new PlaceMemory();
    mem.start("r");
    const [x] = mem.look(STILL.gray, [L("2")], 1);
    const got = mem.look(STILL.gray, [L("1"), L("2")], 1);
    expect(got[1].place).toBe(x.place);
    expect(got[0].place).not.toBe(x.place);
  });
  it("no equal label: the best overlap gets it", () => {
    const mem = new PlaceMemory();
    mem.start("r");
    const [x] = mem.look(STILL.gray, [L("1")], 1);
    const off = { ...box(0), y: box(0).y + 9 };
    const got = mem.look(STILL.gray, [L("5", { box: off }), L("6")], 1);
    expect(got[1].place).toBe(x.place);
    expect(got[0].place).not.toBe(x.place);
  });
  it("a and b parts sharing one box are two places, and each is known again by its letter", () => {
    const mem = new PlaceMemory();
    mem.start("r");
    const two = [L("a", { printed: true }), L("b", { printed: true })];
    const first = mem.look(STILL.gray, two, 1).map((o) => o.place);
    expect(new Set(first).size).toBe(2);
    expect(mem.look(STILL.gray, two, 1).map((o) => o.place)).toEqual(first);
    expect(mem.look(STILL.gray, [two[1], two[0]], 1).map((o) => o.place)).toEqual([first[1], first[0]]);
  });
  it("printed 4 and 5 with sloppy boxes stay two", () => {
    const mem = new PlaceMemory();
    mem.start("r");
    const big = { ...box(0), height: box(0).height + 20 };
    const [x] = mem.look(STILL.gray, [L("4", { box: big, printed: true, answer: "60" })], 1);
    expect(mem.look(STILL.gray, [L("5", { box: big, printed: true, answer: "60" })], 1)[0].place).not.toBe(x.place);
  });
});

describe("same label", () => {
  it("half of the smaller box is enough", () => {
    expect(reread(L("1"), L("1", { box: { ...box(0), height: box(0).height * 0.55 } }))).toBe(true);
  });
  it("a box somewhere else is another place", () => {
    expect(reread(L("1"), L("1", { box: box(1) }))).toBe(false);
  });
});

describe("different labels: only a renumbered reading of the very same box", () => {
  const un = { printed: false };
  it.each<[string, PlaceItem, PlaceItem]>([
    ["plain numbers, unprinted, same box", L("1", un), L("3", un)],
    ["new one not marked at all", L("1"), L("3")],
    ["new one printed but the old one known unprinted", L("1", un), L("3", { printed: true })],
    ["one set of numbers inside the other", L("1", { ...un, answer: "3 and 4" }), L("3", { ...un, answer: "3, 4 and 7" })],
    ["numbers within 1%", L("1", { ...un, answer: "x = 100" }), L("3", { ...un, answer: "100.5 dollars" })],
    ["only one answer has numbers", L("1", { ...un, answer: "mitosis" }), L("3", { ...un, answer: "12" })],
  ])("same: %s", (_n, a, b) => expect(reread(a, b)).toBe(true));
  it.each<[string, PlaceItem, PlaceItem]>([
    ["new one printed, old one unknown", L("1"), L("3", { printed: true })],
    ["both printed", L("4", { printed: true }), L("5", { printed: true })],
    ["different numbers in the answers", L("1", { ...un, answer: "60" }), L("3", { ...un, answer: "48" })],
    ["numbers 3% apart", L("1", { ...un, answer: "100" }), L("3", { ...un, answer: "103" })],
    ["sets that only share some", L("1", { ...un, answer: "3 and 4" }), L("3", { ...un, answer: "3 and 9" })],
    ["overlap under 0.6", L("1", un), L("3", { ...un, box: { ...box(0), height: box(0).height * 0.55 } })],
    ["2a and 2b", L("2a", un), L("2b", un)],
    ["2 top and 2 bottom", L("2 top", un), L("2 bottom", un)],
    ["a and b", L("a", un), L("b", un)],
    ["2 and 2a", L("2", un), L("2a", un)],
  ])("different: %s", (_n, a, b) => expect(reread(a, b)).toBe(false));
});

// ---------------------------------------------------------------------------------------------
describe("limits", () => {
  const SMALL: Screen = { height: 260, toolbar: 80, footer: 30 };
  const page = (n: number) => shoot([q(`p${n}`, [`SHEET ${n} QUESTION`, `WHAT IS ${n * 37} + ${n * 91}?`])], { screen: SMALL });
  const known = (others: number) => {
    const mem = new PlaceMemory();
    mem.start("r");
    const get = (n: number) => mem.look(page(n).gray, [{ label: "1", box: page(n).boxes[0].box }], 1)[0].place;
    const first = get(1);
    for (let i = 0; i < others; i++) get(i + 2);
    expect(mem.held).toBeLessThanOrEqual(12);
    return get(1) === first;
  };
  it("keeps the last 12 looks: 11 others and it is still known", () => expect(known(11)).toBe(true));
  it("12 others and it is new again", () => expect(known(12)).toBe(false));
  it("time runs out: the rest are new (nothing is guessed)", () => {
    const mem = new PlaceMemory();
    mem.start("r");
    const s = shoot(DECK);
    const items = s.boxes.map((b, i) => ({ label: String(i + 1), box: b.box }));
    const first = mem.look(s.gray, items, 1).map((o) => o.place);
    expect(mem.look(s.gray, items, 1).map((o) => o.place)).toEqual(first); // control: known with time to spare
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (now += 2000));
    vi.spyOn(performance, "now").mockImplementation(() => (now += 2000));
    const late = mem.look(s.gray, items, 1).map((o) => o.place);
    expect(late).toHaveLength(items.length);
    for (const p of late) expect(first).not.toContain(p);
  });
});

describe("pictures are dropped and never leave", () => {
  const known = (between: (mem: PlaceMemory) => void) => {
    const mem = new PlaceMemory();
    mem.start("r");
    mem.look(STILL.gray, [L("1")], 1);
    between(mem);
    const held = mem.held;
    mem.look(STILL.gray, [L("1")], 1);
    return held;
  };
  it("the same run keeps them", () => expect(known((m) => m.start("r"))).toBe(1));
  it("a new run drops them", () => expect(known((m) => m.start("another"))).toBe(0));
  it("the end of a run (done or stopped) drops them", () => expect(known((m) => m.end())).toBe(0));
  it("after end() the same spot is not known", () => {
    const mem = new PlaceMemory();
    mem.start("r");
    mem.look(STILL.gray, [L("1", { printed: false })], 1);
    mem.end();
    mem.start("r");
    expect(mem.held).toBe(0);
  });
  it("after 10 minutes they are gone", () => {
    vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const mem = new PlaceMemory();
    mem.start("r");
    mem.look(STILL.gray, [L("1")], 1);
    vi.advanceTimersByTime(9 * 60_000);
    mem.look(STILL.gray, [L("1")], 1);
    expect(mem.held).toBe(2);
    vi.advanceTimersByTime(10 * 60_000 + 1000);
    mem.look(STILL.gray, [L("1")], 1);
    expect(mem.held).toBe(1);
  });
  it("the module is pure: no disk, no log, no network, no Electron, no words from the page", () => {
    const src = fs.readFileSync("src/main/samePlace.ts", "utf8");
    expect(src).not.toMatch(/from\s+["'](node:|fs|path|electron|\.\/blackbox)/);
    expect(src).not.toMatch(/\brequire\(|\bfetch\(|console\.|localStorage/);
  });
});
