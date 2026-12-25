// A problem is known by WHERE IT IS on the page (src/main/samePlace.ts, pure pixels). Dec 22 live test: 2 problems
// became 7. Order of harm: a hidden question (never), a wrong number, a repeat. Pictures here are drawn with a
// bitmap font (tests/fixtures/pixelPage.ts): no browser, no AI.
// Round 2: MILO knows how he moved (moved()), pixels only confirm it. A "stretch" is a run of looks known to be one
// page; same stretch and same spot = same question; a different stretch is always new.
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlaceMemory, type PlaceItem } from "../src/main/samePlace";
import { sweepCore, type SweepItemCore } from "../src/main/sweepCore";
import { shoot, text, SCREEN, type Block, type Box, type Extra, type Shot, type Screen } from "./fixtures/pixelPage";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type More = Partial<PlaceItem> & { id?: string };
const ASK = 330; // what main.ts asks a 600 point screen to scroll (0.55 of it), in points
/** the scrolled area main.ts passes: the whole work area, in the picture's pixels */
const AREA = (scale = 1) => ({ x: 0, y: 0, width: 480 * scale, height: SCREEN.height * scale });
const down = (mem: PlaceMemory, by: number | undefined = ASK, scale = 1) => mem.moved({ kind: "down", ...(by === undefined ? {} : { by }), area: AREA(scale) });
const up = (mem: PlaceMemory, by = ASK, scale = 1) => mem.moved({ kind: "up", by, area: AREA(scale) });
/** what main.ts would report for a scroll that moved the page `d` points (it asked for ASK, or for the whole way) */
const report = (mem: PlaceMemory, d: number, scale = 1) => (d > 0 ? down(mem, Math.max(ASK, d), scale) : d < 0 ? up(mem, Math.max(ASK, -d), scale) : undefined);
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
  const replay = (scrolls: number[], scale: number) => {
    const t = session();
    const places = new Set<number>();
    scrolls.forEach((scroll, i) => {
      if (i) report(t.mem, scroll - scrolls[i - 1], scale);
      t.look(deckShot(scroll, i, scale), { scale }).forEach((o) => places.add(o.place));
    });
    expect(t.hidden).toEqual([]);
    return places.size;
  };
  it("7 looks: exactly 2 problems", () => expect(replay(DEC22, 1)).toBe(2));
  it("on a Retina screen (2x) too", () => expect(replay([0, 138, 0, 276], 2)).toBe(2), 30_000);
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
    const scroll = async () => (k < DEC22.length - 1 ? (k++, report(mem, DEC22[k] - DEC22[k - 1]), true) : false);
    const o = await sweepCore<SweepItemCore>({ plan, fill: async () => false, scroll, top: async () => void ((k = 0), mem.moved({ kind: "top" })), stopped: () => false }, { fill: false, start: "top" });
    expect(o.results.map((r) => [r.label, r.answer])).toEqual([["1", "225"], ["2", "1750"]]);
  });
});

describe("the same spot is known again", () => {
  it("scrolling back up finds the same places", () => {
    const t = session();
    const first = t.look(deckShot(0, 1));
    down(t.mem);
    t.look(deckShot(300, 2));
    up(t.mem);
    const back = t.look(deckShot(0, 3));
    expect(back.map((o) => o.place)).toEqual(first.map((o) => o.place));
    expect(t.hidden).toEqual([]);
  });
  it("end of the page: a short scroll (60 of the 330 asked)", () => {
    const t = session();
    const [a] = t.look(deckShot(0, 1));
    down(t.mem);
    const [b] = t.look(deckShot(60, 2));
    expect(b.place).toBe(a.place);
  });
  it("Page Down, distance unknown", () => {
    const t = session();
    const first = t.look(deckShot(0, 1));
    down(t.mem, undefined);
    const got = t.look(deckShot(150, 2));
    expect(got.map((o) => o.place)).toEqual(first.map((o) => o.place));
  });
  it("several moves between two looks add up", () => {
    const t = session();
    const first = t.look(deckShot(0, 1));
    down(t.mem, 150);
    down(t.mem, 150);
    const got = t.look(deckShot(290, 2));
    expect(t.hidden).toEqual([]);
    expect(got.map((o) => o.place)).toContain(first[1].place);
  });
  it("a fixed toolbar, footer and side panel do not stop it", () => {
    const page = [q("a", ["WHAT IS THE AREA OF A", "7 BY 8 RECTANGLE?"]), q("b", ["WHAT IS THE PERIMETER OF", "A 9 BY 4 RECTANGLE?"], { gap: 120 }), q("c", ["HOW MANY SIDES DOES A", "HEXAGON HAVE?"], { gap: 500 })];
    const t = session();
    const first = t.look(shoot(page, { side: 360 }));
    down(t.mem);
    const s = shoot(page, { side: 360, scroll: 80 });
    const got = t.look(s);
    expect(t.hidden).toEqual([]);
    expect(got[0].place).toBe(first[s.boxes[0].id === "a" ? 0 : 1].place);
  });
  it("nothing moved at all on a page whose two problems open with the same sentences: both known", () => {
    const t = session();
    const first = t.look(shoot(DECK));
    expect(t.look(shoot(DECK)).map((o) => o.place)).toEqual(first.map((o) => o.place));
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
    down(t.mem);
    const b = t.look(whole, one(whole))[0];
    const c = t.look(whole, one(whole))[0];
    expect(a.fuller).toBe(false);
    expect([b.place, c.place]).toEqual([a.place, a.place]);
    expect([b.fuller, c.fuller]).toEqual([true, false]);
  });
  it("a little more of it (under 25%) is not fuller", () => {
    const t = session();
    const s = shoot(DECK);
    const half = { ...s.boxes[0].box, height: s.boxes[0].box.height / 1.15 };
    t.look(s, { items: [{ label: "1", box: half }], ids: ["seats"] });
    expect(t.look(s, { items: [item(s, 0, "1")], ids: ["seats"] })[0].fuller).toBe(false);
  });
  it("kept looks (a page being filled in) count: what they showed is not new afterwards", () => {
    const mem = new PlaceMemory();
    mem.start("r");
    const page = [q("a", FIND("12 X 5")), q("b", FIND("8 X 6"), { gap: 150 }), q("c", FIND("7 X 9"), { gap: 150 }), q("d", FIND("4 X 4"), { gap: 500 })];
    const items = (s: Shot) => s.boxes.filter((b) => b.visible === b.full).map((b, i) => ({ label: String(i + 1), box: b.box }));
    const s0 = shoot(page), s1 = shoot(page, { scroll: 100 }), s2 = shoot(page, { scroll: 200 });
    mem.keep(s0.gray, items(s0), 1);
    down(mem, 100);
    mem.keep(s1.gray, items(s1), 1);
    down(mem, 100);
    mem.look(s2.gray, items(s2), 1);
    const before = new Set([...s0.boxes, ...s1.boxes].filter((b) => b.visible === b.full).map((b) => b.id));
    expect(mem.fresh).toBe(s2.boxes.filter((b) => b.visible === b.full && !before.has(b.id)).length);
  });
});

// ---------------------------------------------------------------------------------------------
// blocker 1: ordinary Word pages (big blank answer space, printed numbers, perfect boxes) must not repeat
const WORDS = ["WHAT IS OPPORTUNITY COST?", "WHAT IS A PRICE FLOOR?", "NAME TWO CAUSES OF INFLATION.", "WHY DO FIRMS EXIT A MARKET?", "WHAT DOES GDP MEASURE?", "NAME ONE PUBLIC GOOD.", "WHAT SHIFTS DEMAND TO THE RIGHT?", "WHO SETS THE MONEY SUPPLY?", "DEFINE A SUNK COST.", "WHAT IS A NATURAL MONOPOLY?", "WHY DO PRICE CEILINGS FAIL?", "WHAT MAKES DEMAND ELASTIC?"];
describe("Milo scrolls down an ordinary Word page", () => {
  it.each([0, 60, 100, 200, 300])("%i points of blank answer space: every question one place", (gap) => {
    const page = WORDS.map((w, i) => q(`q${i + 1}`, [`${i + 1}. ${w}`, "SHOW YOUR WORK."], { gap }));
    const end = Math.max(0, page.length * (56 + gap) + 24 - (SCREEN.height - SCREEN.toolbar - SCREEN.footer));
    const t = session();
    const places = new Set<number>(), seen = new Set<string>();
    for (let top = 0, last = 0; ; last = top, top = Math.min(end, top + ASK)) {
      if (top !== last) down(t.mem);
      const s = shoot(page, { scroll: top });
      const whole = s.boxes.filter((b) => b.visible === b.full);
      t.look(s, { items: whole.map((b) => ({ label: b.id.slice(1), printed: true, box: b.box })), ids: whole.map((b) => b.id) }).forEach((o) => places.add(o.place));
      whole.forEach((b) => seen.add(b.id));
      if (top >= end) break;
    }
    expect(t.hidden).toEqual([]);
    expect(seen.size, "questions seen whole").toBeGreaterThan(5);
    expect(places.size - seen.size, "extra").toBe(0);
  });
});

// blocker 2: one small thing changing must not make everything new
describe("a caret, a spinner or a typed answer", () => {
  const PAGE: Block[] = [q("a", ["WHAT IS THE AREA OF A", "7 BY 8 RECTANGLE?"], { gap: 80 }), q("b", ["WHAT IS THE PERIMETER OF", "A 9 BY 4 RECTANGLE?"], { gap: 80 }), q("c", ["HOW MANY SIDES DOES A", "HEXAGON HAVE?"], { gap: 500 })];
  // screen points at scroll 0: question a is 92..148, its answer space 148..228, question b 228..284
  // `at(y)`: the change at screen height y (blank space both at scroll 0, y = 165, and at scroll 60, y = 130)
  const CHANGES: [string, (y: number) => Extra][] = [
    ["a blinking caret", (y) => ({ marks: [{ x: 200, y, width: 2, height: 16 }] })],
    ["a spinner", (y) => ({ marks: [{ x: 420, y, width: 14, height: 6 }, { x: 420, y: y + 6, width: 6, height: 10 }] })],
    ["one typed answer in the blank space", (y) => ({ words: [{ x: 40, y, s: "56" }] })],
  ];
  for (const [name, change] of CHANGES) {
    it(`${name}, nothing moved: every question keeps its place`, () => {
      const t = session();
      const first = t.look(shoot(PAGE));
      expect(t.look(shoot(PAGE, change(165))).map((o) => o.place)).toEqual(first.map((o) => o.place));
    });
    it(`${name}, after a Milo scroll: what was on screen is still known`, () => {
      const t = session();
      const s0 = shoot(PAGE);
      const first = t.look(s0);
      down(t.mem, 60);
      const s1 = shoot(PAGE, { scroll: 60, ...change(130) });
      t.look(s1);
      expect(t.hidden).toEqual([]);
      expect(t.owner.size - new Set(s1.boxes.map((b) => b.id).concat(s0.boxes.map((b) => b.id))).size).toBe(0);
      expect(first).toHaveLength(s0.boxes.length);
    });
  }
  it("something typed inside a question's own box (wider than a caret), nothing moved: that one is new, the others are not", () => {
    const t = session();
    const [a, b] = t.look(shoot(PAGE));
    const [a2, b2] = t.look(shoot(PAGE, { words: [{ x: 300, y: 120, s: "56" }] }));
    expect(a2.place).not.toBe(a.place);
    expect(b2.place).toBe(b.place);
  });
  it("two things changed in two places, nothing moved: new", () => {
    const t = session();
    const first = t.look(shoot(PAGE));
    const got = t.look(shoot(PAGE, { words: [{ x: 40, y: 170, s: "A LONG TYPED LINE OF TEXT" }, { x: 40, y: 310, s: "AND ANOTHER LINE HERE TOO" }] }));
    for (const o of got) expect(first.map((x) => x.place)).not.toContain(o.place);
  });
});

// D3: when the looks are NOT one page
describe("a new stretch: everything is new", () => {
  const allNew = (a: { place: number }[], b: { place: number }[]) => {
    for (const o of b) expect(a.map((x) => x.place)).not.toContain(o.place);
  };
  const TITLE = "COSTS AND PROFIT";
  const slide = (id: string, ask: string, more: string) => shoot([q(id, [TITLE, ask, more])]);
  const one = slide("one", "WHAT IS THE BREAK EVEN POINT IF", "FIXED COSTS ARE $900 AT $3 EACH?");
  const two = slide("two", "NAME TWO VARIABLE COSTS OF A", "SMALL NEIGHBORHOOD BAKERY.");
  it("a scroll that flips to another slide with the same title and layout", () => {
    const t = session();
    const a = t.look(one);
    down(t.mem);
    allNew(a, t.look(two));
    expect(t.hidden).toEqual([]);
  });
  it("Next to a page that looks the same at the top (blocker 3)", () => {
    const page = (w: string) => shoot([q("top", ["QUESTION (1 POINT)", "TRUE OR FALSE? READ CAREFULLY."], { gap: 200 }), q("low", [`THE ${w} HAS FOUR CHAMBERS.`])]);
    const t = session();
    const s = page("HEART"), top = { items: [item(s, 0, "1")], ids: ["top-heart"] };
    const a = t.look(s, top);
    t.mem.moved({ kind: "next" });
    allNew(a, t.look(page("LIVER"), { ...top, ids: ["top-liver"] }));
  });
  it("after going to the top and seeing another screen", () => {
    const t = session();
    const a = t.look(deckShot(150, 1));
    t.mem.moved({ kind: "top" });
    allNew(a, t.look(deckShot(0, 2)));
  });
  it("the student scrolled it himself (no Milo move)", () => {
    const t = session();
    const a = t.look(deckShot(0, 1));
    allNew(a, t.look(deckShot(138, 2)));
  });
  it("the page moved the other way from Milo's scroll", () => {
    const t = session();
    const a = t.look(deckShot(150, 1));
    down(t.mem);
    allNew(a, t.look(deckShot(0, 2)));
  });
  it("the page jumped much further than he asked", () => {
    const t = session();
    const a = t.look(deckShot(0, 1));
    down(t.mem, 60);
    allNew(a, t.look(deckShot(276, 2)));
  });
  it("nothing inked is shared: a look-alike that lands on the same spot is another question", () => {
    const copy = ["WHICH OF THE FOLLOWING STATEMENTS", "IS TRUE?"];
    const page = [q("c1", copy, { gap: 434 }), q("c2", copy, { gap: 600 })]; // 490 apart: one whole view
    const t = session();
    const a = t.look(shoot(page));
    down(t.mem, 490);
    const b = t.look(shoot(page, { scroll: 490 }));
    allNew(a, b);
    expect(t.hidden).toEqual([]);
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
    it(`${name}: a Milo scroll or Next that brings the other one up`, () => {
      for (const move of [(m: PlaceMemory) => down(m), (m: PlaceMemory) => m.moved({ kind: "next" })]) {
        const t = session();
        t.look(shoot([a]));
        move(t.mem);
        t.look(shoot([b]));
        expect(t.hidden).toEqual([]);
      }
    });
    it(`${name}: scrolled so the second lands where the first was`, () => {
      const t = session();
      const page = [HEAD, a, b, TAIL];
      const s0 = shoot(page);
      const pitch = s0.boxes[2].box.y - s0.boxes[1].box.y;
      t.look(s0, { items: [item(s0, 1, "1")], ids: ["a"] });
      down(t.mem, pitch);
      const s1 = shoot(page, { scroll: pitch });
      const i = s1.boxes.findIndex((bx) => bx.id === "b");
      t.look(s1, { items: [item(s1, i, "1")], ids: ["b"] });
      expect(t.hidden).toEqual([]);
    });
  }
  it("look-alikes that differ only far below the box, on the next slide (blocker 4)", () => {
    const slide = (w: string) => shoot([q(w, CHOICES("NUCLEUS"), { gap: 220 }), q(`${w}-low`, [`NOTE: ANSWER FOR THE ${w}.`])]);
    const t = session();
    const top = (s: Shot, id: string) => ({ items: [{ label: "1", box: { ...s.boxes[0].box, height: 26 } }], ids: [id] });
    const one = slide("PLANT CELL"), two = slide("ANIMAL CELL");
    const [x] = t.look(one, top(one, "plant"));
    down(t.mem);
    const [y] = t.look(two, top(two, "animal"));
    expect(y.place).not.toBe(x.place);
  });
  it("the same question printed several times: each copy is its own, and keeps it", () => {
    const copy = ["WHICH OF THE FOLLOWING STATEMENTS", "IS TRUE?"];
    const page = [HEAD, ...["c1", "c2", "c3", "c4", "c5", "c6"].map((id) => q(id, copy)), TAIL];
    const pitch = 16 + 2 * 20 + 30;
    for (const scroll of [pitch, 2 * pitch, 3 * pitch, 37]) {
      const t = session();
      t.look(shoot(page));
      down(t.mem, scroll);
      t.look(shoot(page, { scroll }));
      up(t.mem, scroll);
      t.look(shoot(page));
      expect(t.hidden, `scroll ${scroll}`).toEqual([]);
    }
  });
  it("a scroll to a part with no overlap is all new", () => {
    const t = session();
    const a = t.look(shoot([q("a", STORE("BUTTER", "BREAD")), q("b", FIND("9 X 7"))]));
    down(t.mem);
    const b = t.look(shoot([q("c", CHOICES("RIBOSOME")), q("d", FIND("8 + 6"))]));
    expect(b.map((o) => o.place)).not.toContain(a[0].place);
    expect(b.map((o) => o.place)).not.toContain(a[1].place);
  });
});

// ---------------------------------------------------------------------------------------------
// D4: the same spot inside one stretch (the picture stays still; the reading changes)
const STILL = shoot([q("a", FIND("12 X 5")), q("b", FIND("8 X 6"))]);
const box = (i: number) => STILL.boxes[i].box;
const lower = (i: number, by: number, height = box(i).height): Box => ({ ...box(i), y: box(i).y + by, height });
/** first look: `a`; second look of the same picture: `b`. Was b's item given a's place? */
function reread(a: PlaceItem, b: PlaceItem): boolean {
  const mem = new PlaceMemory();
  mem.start("r");
  const [x] = mem.look(STILL.gray, [a], 1);
  return mem.look(STILL.gray, [b], 1)[0].place === x.place;
}
const L = (label: string, more: Partial<PlaceItem> = {}): PlaceItem => ({ label, box: box(0), ...more });
const P = { printed: true }, U = { printed: false };

describe("same spot", () => {
  it.each<[string, PlaceItem, PlaceItem]>([
    ["printed and equal, about 35 points off (under half overlaps)", L("4", P), L("4", { ...P, box: lower(0, 35) })],
    ["unprinted, renumbered", L("1", U), L("3", U)],
    ["unprinted, another answer (no wording is compared)", L("1", { ...U, answer: "60" }), L("3", { ...U, answer: "forty eight" })],
    ["one printed, one not", L("1", U), L("3", P)],
    ["not asked whether printed", L("1"), L("2")],
    ["half of the smaller box", L("1", U), L("1", { ...U, box: lower(0, 0, box(0).height * 0.55) })],
  ])("same: %s", (_n, a, b) => expect(reread(a, b)).toBe(true));
  it.each<[string, PlaceItem, PlaceItem]>([
    ["printed 4 and 5 on the same box", L("4", P), L("5", P)],
    ["printed 2a and 2b", L("2a", P), L("2b", P)],
    ["printed and equal but far away", L("4", P), L("4", { ...P, box: box(1) })],
    ["unprinted, another spot", L("1", U), L("1", { ...U, box: box(1) })],
    ["unprinted, under half overlaps", L("1", U), L("1", { ...U, box: lower(0, 40) })],
  ])("different: %s", (_n, a, b) => expect(reread(a, b)).toBe(false));
});

describe("one to one, in reading order", () => {
  const two = (first: PlaceItem[], second: PlaceItem[]) => {
    const mem = new PlaceMemory();
    mem.start("r");
    const a = mem.look(STILL.gray, first, 1).map((o) => o.place);
    return { a, b: mem.look(STILL.gray, second, 1).map((o) => o.place) };
  };
  it("two boxes on one old spot: the best overlap gets it, the other is new", () => {
    const { a, b } = two([L("1", U)], [L("5", { ...U, box: lower(0, 9) }), L("6", U)]);
    expect(b[1]).toBe(a[0]);
    expect(b[0]).not.toBe(a[0]);
  });
  it("two sloppy boxes over two old spots keep their order", () => {
    const { a, b } = two([L("1", U), L("2", { ...U, box: box(1) })], [L("1", { ...U, box: lower(0, 12) }), L("2", { ...U, box: lower(1, 12) })]);
    expect(b).toEqual(a);
  });
  it("a and b parts sharing one box are two places: printed, by their letter", () => {
    const { a, b } = two([L("a", P), L("b", P)], [L("b", P), L("a", P)]);
    expect(new Set(a).size).toBe(2);
    expect(b).toEqual([a[1], a[0]]);
  });
  it("parts sharing one box with nothing printed: in reading order", () => {
    const { a, b } = two([L("1", U), L("2", U)], [L("1", U), L("2", U)]);
    expect(new Set(a).size).toBe(2);
    expect(b).toEqual(a);
  });
});

// ---------------------------------------------------------------------------------------------
// Round 3 (review 2): the leaks. F2 the distance, F3 an unmoved screen, F4 a pane beside still questions, F5 neighbors
type Truth = ReturnType<typeof session>;
/** Milo walks a page down by what he asks each time (the last scroll is short: the end of the page). */
function walk(page: Block[], view: number, printed = false): Truth {
  const screen: Screen = { height: view + 120, toolbar: 90, footer: 30 };
  const asked = Math.round(screen.height * 0.55);
  const tall = page.reduce((n, b) => n + 16 + b.lines.length * 20 + (b.gap ?? 30), 12);
  const end = Math.max(0, tall - view);
  const t = session();
  for (let top = 0; ; top = Math.min(end, top + asked)) {
    if (top) t.mem.moved({ kind: "down", by: asked, area: { x: 0, y: 0, width: 480, height: screen.height } });
    const s = shoot(page, { scroll: top, screen });
    const whole = s.boxes.filter((b) => b.visible === b.full);
    t.look(s, { items: whole.map((b, i) => ({ label: printed ? b.id.slice(1) : String(i + 1), printed, box: b.box })), ids: whole.map((b) => b.id) });
    if (top >= end) return t;
  }
}
/** One slide, its text centered up and down (the usual PowerPoint text box). */
function centered(id: string, lines: string[]) {
  const s = shoot([]);
  const y = Math.round(325 - (lines.length * 20) / 2);
  lines.forEach((l, i) => text(s.gray, l, 24, y + i * 20, 1, 0));
  return { shot: s, opt: { items: [{ label: "1", box: { x: 20, y: y - 4, width: 440, height: lines.length * 20 + 4 } }], ids: [id] } };
}

describe("F2: which distance", () => {
  it('"Is 87 a prime number?" is not "Is 91 ..." (270 points of space, window 640, exact scrolls)', () => {
    const page = [51, 57, 61, 71, 87, 91, 97, 99].map((n) => q(`p${n}`, [`IS ${n} PRIME? EXPLAIN HOW YOU KNOW.`], { gap: 270 }));
    const bad: string[] = [];
    for (const gap of [270, 280, 290, 300, 310])
      for (const view of [640, 680, 720, 760, 800, 860, 900]) {
        const t = walk(page.map((b) => ({ ...b, gap })), view);
        if (t.hidden.length) bad.push(`gap ${gap} view ${view}: ${t.hidden[0]}`);
      }
    expect(bad).toEqual([]);
  }, 60_000);
  it("a short last scroll on an unnumbered \"Find the derivative\" page", () => {
    const terms = ["X2 + 3X", "X3 - 5X", "4X2 + 1", "2X3 + X", "X4 - 2X", "5X2 - 7", "X2 - 9X", "3X3 + 4"];
    const bad: string[] = [];
    for (const gap of [0, 60, 100, 150, 200, 250, 300])
      for (const view of [640, 700, 760, 820, 900]) {
        const t = walk(terms.map((x, i) => q(`d${i + 1}`, ["FIND THE DERIVATIVE OF", `F(X) = ${x}.`], { gap })), view);
        if (t.hidden.length) bad.push(`gap ${gap} view ${view}: ${t.hidden[0]}`);
      }
    expect(bad).toEqual([]);
  }, 60_000);
  it("two centered slides flip, the second question is one line longer: it is new", () => {
    const passage = ["A BAKERY PAYS $900 A MONTH IN", "RENT. EACH LOAF COSTS $2 TO MAKE", "AND SELLS FOR $5. LAST MONTH IT", "SOLD 400 LOAVES."];
    const slides = [["THE PROFIT?"], ["THE REVENUE, IN", "DOLLARS?"], ["TOTAL COST?"]];
    for (const [i, j] of [[0, 1], [1, 2]]) {
      const t = session();
      const one = centered(`s${i}`, [...passage, ...slides[i]]), two = centered(`s${j}`, [...passage, ...slides[j]]);
      const [a] = t.look(one.shot, one.opt);
      down(t.mem);
      const [b] = t.look(two.shot, two.opt);
      expect(b.place, `slide ${i + 1} then ${j + 1}`).not.toBe(a.place);
    }
  });
  it("the same wording over and over, the page stops short: two distances fit, so nothing is guessed", () => {
    const copy = ["WHICH OF THE FOLLOWING STATEMENTS", "IS TRUE?"];
    const page = Array.from({ length: 20 }, (_, i) => q(`c${i}`, copy, { gap: 54 })); // 110 apart, he asks 330
    const t = session();
    const look = (scroll: number) => {
      const s = shoot(page, { scroll });
      const whole = s.boxes.filter((b) => b.visible === b.full);
      t.look(s, { items: whole.map((b, i) => ({ label: String(i + 1), box: b.box })), ids: whole.map((b) => b.id) });
    };
    look(110);
    down(t.mem);
    look(220);
    expect(t.hidden).toEqual([]);
  });
  it("the same tie with printed numbers: the numbers settle it, what was seen keeps its place", () => {
    const page = Array.from({ length: 20 }, (_, i) => q(`c${i + 1}`, ["WHICH OF THE FOLLOWING STATEMENTS", "IS TRUE?"], { gap: 54 }));
    const t = session();
    const look = (scroll: number) => {
      const s = shoot(page, { scroll });
      const whole = s.boxes.filter((b) => b.visible === b.full);
      const got = t.look(s, { items: whole.map((b) => ({ label: b.id.slice(1), printed: true, box: b.box })), ids: whole.map((b) => b.id) });
      return new Map(whole.map((b, i) => [b.id, got[i].place]));
    };
    const a = look(110);
    down(t.mem);
    const b = look(220);
    const shared = [...b.keys()].filter((id) => a.has(id));
    expect(shared.length).toBeGreaterThan(1);
    expect(shared.map((id) => b.get(id))).toEqual(shared.map((id) => a.get(id)));
    expect(t.hidden).toEqual([]);
  });

  const SHARED = (n: number) => [q("a", FIND("12 X 5")), q("b", [`IS ${n} A PRIME NUMBER?`]), q("c", CHOICES("NUCLEUS"), { gap: 500 })];
  it("at exactly the asked distance, ink that differs (87 against 91) is another question, not a small patch", () => {
    const t = session();
    const s0 = shoot(SHARED(87));
    const first = t.look(s0, { ids: ["a", "b-87", "c"] });
    down(t.mem, 100);
    const s1 = shoot(SHARED(91), { scroll: 100 });
    const got = t.look(s1, { ids: s1.boxes.map((b) => (b.id === "b" ? "b-91" : b.id)) });
    expect(got.map((o) => o.place)).not.toContain(first[1].place);
    expect(t.hidden).toEqual([]);
  });
  const ROOM = [q("a", FIND("12 X 5"), { gap: 80 }), q("b", FIND("8 X 6"), { gap: 80 }), q("c", FIND("7 X 9"), { gap: 500 })];
  it.each<[string, number | undefined]>([["a short scroll (60 of 330 asked)", ASK], ["a Page Down (distance unknown)", undefined]])("%s with a typed answer in view is not clean: all new", (_n, asked) => {
    const t = session();
    const first = t.look(shoot(ROOM));
    down(t.mem, asked);
    const got = t.look(shoot(ROOM, { scroll: 60, words: [{ x: 40, y: 250, s: "56" }] }));
    for (const o of got) expect(first.map((x) => x.place)).not.toContain(o.place);
  });
  it("within 10 percent of the asked distance, something typed on empty paper is forgiven", () => {
    const t = session();
    const first = t.look(shoot(ROOM));
    down(t.mem, 64);
    const s = shoot(ROOM, { scroll: 60, words: [{ x: 40, y: 250, s: "56" }] });
    const got = t.look(s);
    expect(s.boxes.map((b) => b.id), "question a has scrolled off").toEqual(["b", "c"]);
    expect(got.map((o) => o.place)).toEqual(first.map((o) => o.place).slice(1));
    expect(t.hidden).toEqual([]);
  });
});

describe("F3: an unmoved screen is distance 0, whatever Milo did", () => {
  const page = [q("a", FIND("12 X 5")), q("b", FIND("8 X 6"), { gap: 80 }), q("c", FIND("7 X 9"), { gap: 80 }), q("d", FIND("4 X 4"), { gap: 500 })];
  const places = (o: { place: number }[]) => o.map((x) => x.place);
  it.each<[string, (m: PlaceMemory) => void]>([
    ["an up that did not move", (m) => up(m)],
    ["a down that did not move", (m) => down(m)],
    ["up then down, neither moved", (m) => (up(m), down(m))],
    ["a scroll and then a Next that did nothing", (m) => (down(m), m.moved({ kind: "next" }))],
    ["top while already at the top", (m) => m.moved({ kind: "top" })],
    ["a mix of all of them", (m) => (up(m), m.moved({ kind: "top" }), down(m), m.moved({ kind: "next" }), down(m, undefined))],
  ])("%s: the same places (mouse and caret aside)", (_n, moves) => {
    const t = session();
    const first = t.look(shoot(page));
    moves(t.mem);
    expect(places(t.look(shoot(page)))).toEqual(places(first));
    moves(t.mem);
    expect(places(t.look(shoot(page, { marks: [{ x: 300, y: 165, width: 2, height: 16 }] })))).toEqual(places(first));
  });
  it("an up that did not move, then a down that did, with no look between: what is still in view is known", () => {
    const t = session();
    t.look(shoot(page));
    up(t.mem);
    down(t.mem);
    const s = shoot(page, { scroll: 90 });
    t.look(s);
    expect(t.hidden).toEqual([]);
    expect(t.owner.size).toBe(new Set([...shoot(page).boxes, ...s.boxes].map((b) => b.id)).size);
  });
  it.each([["further down", 160], ["higher up", 40]])("up then down without a look, the page ends %s: unknown distance either way, clean only", (_n, scroll) => {
    const t = session();
    const s0 = shoot(page, { scroll: 100 });
    t.look(s0);
    up(t.mem);
    down(t.mem);
    const s1 = shoot(page, { scroll });
    t.look(s1);
    expect(t.hidden).toEqual([]);
    expect(t.owner.size, "one place per question").toBe(new Set([...s0.boxes, ...s1.boxes].map((b) => b.id)).size);
  });
  it("through sweepCore: the scroll at the end does not move, the Next button is dead: no new lines", async () => {
    const mem = new PlaceMemory();
    mem.start("run-1");
    let at = 0;
    const shot = () => shoot(page, { scroll: at });
    const plan = async () => {
      const s = shot();
      const read = s.boxes.filter((b) => b.visible === b.full).map((b, i) => ({ label: String(i + 1), box: b.box, printed: false, answer: b.id }));
      const got = mem.look(s.gray, read, 1);
      return { ok: true as const, more: true, next: { x: 1, y: 1 }, items: read.map((r, i) => ({ label: r.label, answer: r.answer, printed: false, kind: "none" as const, ...got[i] })) };
    };
    const scroll = async () => {
      const to = Math.min(at + ASK, 90), moved = to !== at;
      at = to;
      down(mem);
      return moved;
    };
    const o = await sweepCore<SweepItemCore>({ plan, fill: async () => false, scroll, next: async () => mem.moved({ kind: "next" }), top: async () => void ((at = 0), mem.moved({ kind: "top" })), stopped: () => false }, { fill: false, start: "top", maxPages: 6 });
    expect(o.results.map((r) => r.answer).sort()).toEqual(["a", "b", "c", "d"]);
  });
});

describe("F4: a passage scrolls beside questions that stand still", () => {
  const WORDS_ = "THE COLONISTS OBJECTED TO TAXES PASSED WITHOUT THEIR CONSENT AND MERCHANTS STOPPED BUYING BRITISH GOODS WHILE CROWDS IN BOSTON PROTESTED NEW DUTIES ON TEA GLASS PAPER AND PAINT UNTIL PARLIAMENT SENT TROOPS TO KEEP ORDER WHICH ONLY MADE MATTERS WORSE OVER TIME".split(" ");
  const line = (i: number) => `${WORDS_[(i * 7) % WORDS_.length]} ${WORDS_[(i * 11 + 3) % WORDS_.length]}`.slice(0, 18);
  const asks = [["1. WHO PROTESTED?"], ["2. WHAT WAS TAXED?"], ["3. WHY TROOPS?"]];
  const split = (scroll: number) => {
    const s = shoot([]);
    for (let i = 0; i < 80; i++) text(s.gray, line(i), 10, 92 + i * 24 - scroll, 1, 0, 80, 570);
    asks.forEach((a, i) => text(s.gray, a[0], 260, 130 + i * 120, 1, 0));
    return s;
  };
  const still = { items: asks.map((_, i) => ({ label: String(i + 1), printed: true, box: { x: 250, y: 120 + i * 120, width: 220, height: 40 } })), ids: ["q1", "q2", "q3"] };
  it.each([["printed", true], ["unprinted", false]])("3 questions stay 3 while the passage moves (%s)", (_n, printed) => {
    const t = session();
    const items = still.items.map((i) => ({ ...i, printed }));
    const first = t.look(split(0), { ...still, items }).map((o) => o.place);
    for (const [scroll, asked] of [[330, ASK], [660, ASK], [760, ASK]]) {
      down(t.mem, asked);
      expect(t.look(split(scroll), { ...still, items }).map((o) => o.place), `passage at ${scroll}`).toEqual(first);
    }
    up(t.mem);
    expect(t.look(split(430), { ...still, items }).map((o) => o.place)).toEqual(first);
  });
});

describe("F5: two neighbors are never swapped", () => {
  // table rows 28 points apart; boxes are the AI's, up to 12 points loose
  const still = shoot([]);
  const row = (i: number, off = 0, more: Partial<PlaceItem> = {}): PlaceItem => ({ label: "1", printed: false, box: { x: 20, y: 120 + i * 28 + off, width: 440, height: 28 }, ...more });
  const rows = Array.from({ length: 8 }, (_, i) => row(i));
  const start = () => {
    const mem = new PlaceMemory();
    mem.start("r");
    return { mem, first: mem.look(still.gray, rows, 1).map((o) => o.place) };
  };
  it("exact boxes are known", () => {
    const { mem, first } = start();
    expect(mem.look(still.gray, rows, 1).map((o) => o.place)).toEqual(first);
  });
  it.each([14, -14])("after exact reads, one box %i points off lies halfway between two rows: new", (off) => {
    const { mem, first } = start();
    for (let i = 0; i < 3; i++) mem.look(still.gray, rows, 1);
    expect(first).not.toContain(mem.look(still.gray, [row(3, off)], 1)[0].place);
  });
  it("12 points loose, any rows listed: an item gets its own row's place or a new one, never a neighbor's", () => {
    const bad: string[] = [];
    for (let seed = 1; seed <= 300; seed++) {
      let v = seed * 7919 + 13;
      const rnd = () => (v = (v * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const { mem, first } = start();
      if (seed % 2) for (let i = 0; i < 3; i++) mem.look(still.gray, rows, 1);
      const listed = rows.map((_, i) => i).filter(() => rnd() < 0.7);
      const got = mem.look(still.gray, listed.map((i) => row(i, Math.round((rnd() - 0.5) * 24))), 1);
      got.forEach((o, k) => first.includes(o.place) && o.place !== first[listed[k]] && bad.push(`seed ${seed}: row ${listed[k]} took row ${first.indexOf(o.place)}`));
    }
    expect(bad.slice(0, 5), `${bad.length} swaps`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe("limits", () => {
  it("time runs out: the rest are new (nothing is guessed)", () => {
    const mem = new PlaceMemory();
    mem.start("r");
    const s = shoot(DECK);
    const items = s.boxes.map((b, i) => ({ label: String(i + 1), box: b.box }));
    const first = mem.look(s.gray, items, 1).map((o) => o.place);
    expect(mem.look(s.gray, items, 1).map((o) => o.place)).toEqual(first); // control: known with time to spare
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (now += 4000));
    vi.spyOn(performance, "now").mockImplementation(() => (now += 4000));
    const late = mem.look(s.gray, items, 1).map((o) => o.place);
    expect(late).toHaveLength(items.length);
    for (const p of late) expect(first).not.toContain(p);
  });
  /** the clock is read once to set the deadline; everything after that is `ms` later */
  const slow = (ms: number) => {
    const mem = new PlaceMemory();
    mem.start("r");
    const s = shoot(DECK);
    const items = s.boxes.map((b, i) => ({ label: String(i + 1), box: b.box }));
    const first = mem.look(s.gray, items, 1).map((o) => o.place);
    const t0 = Date.now();
    let reads = 0, clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => (reads++ ? t0 + ms : t0));
    vi.spyOn(performance, "now").mockImplementation(() => (clock++ ? t0 + ms : t0));
    return { first, late: mem.look(s.gray, items, 1).map((o) => o.place) };
  };
  it("G3: a look that takes 2.5 seconds is still placed (the limit is 3)", () => {
    const { first, late } = slow(2500);
    expect(late).toEqual(first);
  });
  it("G3: one that takes 3.5 seconds is not", () => {
    const { first, late } = slow(3500);
    for (const p of late) expect(first).not.toContain(p);
  });
  it("place numbers are never used twice, not after a new stretch nor a new run", () => {
    const mem = new PlaceMemory();
    const given: number[] = [];
    // a different page for every look: an unmoved picture would rightly keep its places (F3)
    const pages = ["12 X 5", "8 X 6", "7 X 9", "4 X 4"].map((e) => shoot([q(e, FIND(e))]));
    let n = 0;
    for (const run of ["a", "b"]) {
      mem.start(run);
      for (const kind of ["top", "next"] as const) {
        mem.moved({ kind });
        const s = pages[n++];
        given.push(...mem.look(s.gray, [{ label: "1", box: s.boxes[0].box }], 1).map((o) => o.place));
      }
    }
    expect(given).toHaveLength(4);
    expect(new Set(given).size).toBe(given.length);
  });
});

// ---------------------------------------------------------------------------------------------
describe("pictures are dropped and never leave", () => {
  const known = (between: (mem: PlaceMemory) => void) => {
    const mem = new PlaceMemory();
    mem.start("r");
    const [a] = mem.look(STILL.gray, [L("1")], 1);
    between(mem);
    const held = mem.held;
    const [b] = mem.look(STILL.gray, [L("1")], 1);
    return { held: held > 0, same: a.place === b.place };
  };
  it("the same run keeps them", () => expect(known((m) => m.start("r"))).toEqual({ held: true, same: true }));
  it("a new run drops them", () => expect(known((m) => m.start("another"))).toEqual({ held: false, same: false }));
  it("the end of a run (done or stopped) drops them", () => expect(known((m) => m.end())).toEqual({ held: false, same: false }));
  it("after 10 minutes they are gone", () => {
    vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const mem = new PlaceMemory();
    mem.start("r");
    const get = () => mem.look(STILL.gray, [L("1")], 1)[0].place;
    const first = get();
    vi.advanceTimersByTime(9 * 60_000);
    expect(get()).toBe(first);
    vi.advanceTimersByTime(10 * 60_000 + 1000);
    expect(mem.held).toBe(0);
    expect(get()).not.toBe(first);
  });
  it("the module is pure: no disk, no log, no network, no Electron, no words from the page", () => {
    const src = fs.readFileSync("src/main/samePlace.ts", "utf8");
    expect(src).not.toMatch(/from\s+["'](node:|fs|path|electron|\.\/blackbox)/);
    expect(src).not.toMatch(/\brequire\(|\bfetch\(|console\.|localStorage/);
  });
});

// ---------------------------------------------------------------------------------------------
// Round 4: in a PDF viewer something ALWAYS changes while the page scrolls (page counter, highlighted thumbnail, page
// bubble, timer, ad), so no distance is clean. G1: then printed numbers can prove a distance.
const ASKS = [
  "WHAT IS A PRICE FLOOR?", "NAME TWO CAUSES OF DEBT.", "WHY DO FIRMS EXIT?", "WHAT DOES GDP COUNT?", "NAME ONE PUBLIC GOOD.", "WHO SETS THE RATE?",
  "DEFINE A SUNK COST.", "WHAT IS A MONOPOLY?", "WHY DO CEILINGS FAIL?", "WHAT IS A TARIFF?", "WHEN IS SUPPLY FLAT?", "HOW DO BANKS LEND?",
];
const numbered = (n: number, gap = 60): Block[] => ASKS.slice(0, n).map((a, i) => q(`q${i + 1}`, [`${i + 1}. ${a}`, "SHOW YOUR WORK."], { gap }));
/** the questions seen whole, each labelled with its printed number, boxes as narrow as their text */
const numberedItems = (s: Shot, printed = true) => {
  const whole = s.boxes.filter((b) => b.visible === b.full);
  return { items: whole.map((b) => ({ label: b.id.replace(/\D+/g, ""), printed, box: { ...b.box, width: Math.min(b.box.width, 340) } })), ids: whole.map((b) => b.id) };
};
/** what is different about the screen at the i-th look, the page scrolled to `top` */
const VIEWERS: [string, (i: number) => Extra][] = [
  ["a page counter in the toolbar", (i) => ({ counter: `${i + 1} / 9` })],
  ["the highlighted thumbnail in a side panel", (i) => ({ side: 350, thumb: i % 4 })],
  ["a page bubble (Google Docs)", (i) => ({ bubble: i ? { y: 130 + i * 50, s: `${i + 1} OF 9` } : undefined })],
  ["a countdown timer", (i) => ({ counter: `0:${59 - i * 7}` })],
  ["a moving ad beside the questions", (i) => ({ side: 350, ad: i })],
];
/** how far Milo's full scrolls go, and where the page ends */
const WALKS: [string, number[]][] = [
  ["full scrolls", [0, ASK, 2 * ASK]],
  ["a short last scroll (266 of 330)", [0, ASK, 2 * ASK, 926]],
  ["a very short last scroll (34 of 330)", [0, ASK, 2 * ASK, 694]],
];
const pageFor = (tops: number[]) => numbered(tops.at(-1) === 694 ? 10 : 12);

describe("G1: something else changes while the page scrolls, and the numbers are printed: no repeats", () => {
  for (const [name, extra] of VIEWERS) {
    it.each(WALKS)(`${name}, %s`, (_w, tops) => {
      const t = session();
      const places = new Set<number>(), seen = new Set<string>();
      tops.forEach((top, i) => {
        if (i) down(t.mem); // (main.ts asks for 330 however far the page can still go)
        const s = shoot(pageFor(tops), { scroll: top, ...extra(i) });
        const read = numberedItems(s);
        t.look(s, read).forEach((o) => places.add(o.place));
        read.ids.forEach((id) => seen.add(id));
      });
      expect(t.hidden).toEqual([]);
      expect(seen.size, "questions seen whole").toBeGreaterThan(5);
      expect(places.size - seen.size, "repeats").toBe(0);
    });
  }
  /** two looks of one page with the counter changing: the places of the questions both show */
  const twice = (page: Block[], scroll: number, read = (s: Shot) => numberedItems(s), second: Extra = {}) => {
    const t = session();
    const s0 = shoot(page, { counter: "1 / 9" });
    const s1 = shoot(page, { scroll, counter: "2 / 9", ...second });
    const a = read(s0), b = read(s1);
    const first = t.look(s0, a);
    down(t.mem);
    const got = t.look(s1, b);
    const before = new Map(a.ids.map((id, i) => [id, first[i].place]));
    const known = b.ids.filter((id, i) => before.get(id) === got[i].place);
    return { t, known, shared: b.ids.filter((id) => before.has(id)), first: first.map((o) => o.place), got: got.map((o) => o.place) };
  };
  it("only questions with their own proof are known: an unnumbered one among them is new", () => {
    const read = (s: Shot) => {
      const r = numberedItems(s);
      r.items.forEach((it, i) => r.ids[i] === "q5" && Object.assign(it, { printed: false }));
      return r;
    };
    const r = twice(numbered(12, 0), 120, read);
    expect(r.shared, "the page has q5 and numbered ones in both looks").toEqual(expect.arrayContaining(["q4", "q5"]));
    expect(r.known).toEqual(r.shared.filter((id) => id !== "q5"));
    expect(r.t.hidden).toEqual([]);
  });
  // G2 and the other side of G1 (guards: nothing is known, before and after)
  it("G2: the same page without printed numbers: everything is new", () => {
    const r = twice(numbered(12), 100, (s) => numberedItems(s, false));
    expect(r.shared.length).toBeGreaterThan(1);
    expect(r.known).toEqual([]);
  });
  it("a printed number that lands on a different printed number: that distance is not proven", () => {
    let look = 0;
    const read = (s: Shot) => {
      const r = numberedItems(s);
      if (look++) r.items[r.ids.indexOf("q3")].label = "8"; // (misread)
      return r;
    };
    const r = twice(numbered(12), 100, read);
    expect(r.shared).toContain("q3");
    expect(r.known).toEqual([]);
  });
  it("further than 1.35 times what he asked: not known, numbers or not", () => {
    const t = session();
    const s0 = shoot(numbered(12, 0), { counter: "1 / 9" }), s1 = shoot(numbered(12, 0), { scroll: 280, counter: "2 / 9" });
    const first = t.look(s0, numberedItems(s0)).map((o) => o.place);
    down(t.mem, 150);
    for (const o of t.look(s1, numberedItems(s1))) expect(first).not.toContain(o.place);
  });
});

describe("G1 traps: never taken for the same question (guards)", () => {
  it("three sections that each number 1 to 4, the counter changing", () => {
    const page = ASKS.map((a, i) => q(`s${Math.floor(i / 4)}-${(i % 4) + 1}`, [`${(i % 4) + 1}. ${a}`, "SHOW YOUR WORK."], { gap: 60 }));
    const t = session();
    [0, ASK, 2 * ASK, 926].forEach((top, i) => {
      if (i) down(t.mem);
      const s = shoot(page, { scroll: top, counter: `${i + 1} / 9` });
      const read = numberedItems(s);
      read.items.forEach((it, k) => (it.label = read.ids[k].split("-")[1]));
      t.look(s, read);
    });
    expect(t.hidden).toEqual([]);
  });
  it('the second section\'s "3" lands exactly where the first one\'s was', () => {
    const page = [q("a3", ["3. WHAT IS A PRICE FLOOR?", "SHOW YOUR WORK."], { gap: ASK - 56 }), q("b3", ["3. WHAT IS A SUNK COST?", "SHOW YOUR WORK."], { gap: 500 })];
    const t = session();
    const read = (s: Shot) => ({ items: numberedItems(s).items.map((it) => ({ ...it, label: "3" })), ids: numberedItems(s).ids });
    const s0 = shoot(page, { counter: "1 / 9" }), s1 = shoot(page, { scroll: ASK, counter: "2 / 9" });
    const a = t.look(s0, read(s0));
    down(t.mem);
    const b = t.look(s1, read(s1));
    expect(s1.boxes[0].box.y).toBe(s0.boxes[0].box.y);
    expect(b[0].place).not.toBe(a[0].place);
    expect(t.hidden).toEqual([]);
  });
  const slide = (id: string, ask: string, counter: string) =>
    shoot([q(`${id}3`, [`3. ${ask}`, "SHOW YOUR WORK."], { gap: 80 }), q("same4", ["4. EXPLAIN YOUR ANSWER.", "USE ONE SENTENCE."])], { counter });
  it.each([["alone on the slide", 1], ["above a question both slides repeat", 2]])("a flipped slide with the same number and another question, %s", (_n, count) => {
    const t = session();
    const read = (s: Shot) => {
      const r = numberedItems(s);
      return { items: r.items.slice(0, count).map((it, i) => ({ ...it, label: i ? "4" : "3" })), ids: r.ids.slice(0, count) };
    };
    const one = slide("one", "WHAT IS A PRICE FLOOR?", "1 / 9"), two = slide("two", "WHAT IS A PRICE CAP?", "2 / 9");
    const a = t.look(one, read(one));
    down(t.mem);
    const b = t.look(two, read(two));
    expect(b[0].place).not.toBe(a[0].place);
    expect(t.hidden).toEqual([]);
  });
  const PRIME = (n: number) => [q("q1", ["1. WHAT IS A PRICE FLOOR?"], { gap: 60 }), q("q2", [`2. IS ${n} PRIME?`], { gap: 60 }), q("q3", ["3. NAME ONE PUBLIC GOOD."], { gap: 60 }), q("q4", ["4. DEFINE A SUNK COST."], { gap: 500 })];
  it.each([["nothing moved", 0], ["a short scroll", 40], ["most of a screen", 90]])("the same number with one digit changed in the text (%s)", (_n, scroll) => {
    const t = session();
    const s0 = shoot(PRIME(87), { counter: "1 / 9" }), s1 = shoot(PRIME(91), { scroll, counter: "2 / 9" });
    const a = numberedItems(s0), b = numberedItems(s1);
    const first = t.look(s0, a);
    down(t.mem);
    const got = t.look(s1, b);
    expect(b.ids).toContain("q2");
    expect(got[b.ids.indexOf("q2")].place).not.toBe(first[a.ids.indexOf("q2")].place);
  });
});

// ---------------------------------------------------------------------------------------------
// G4: two rules that no test held. Unnumbered pages; removing either rule turns one of these red.
describe("G4: rules that had no test", () => {
  const ROOM = [q("a", FIND("12 X 5"), { gap: 80 }), q("b", [`IS 87 PRIME?`], { gap: 80 }), q("c", FIND("7 X 9"), { gap: 500 })];
  const slideA = shoot([q("z", CHOICES("RIBOSOME"))]);
  const shortScroll = (flippedBefore: boolean) => {
    const t = session();
    if (flippedBefore) {
      t.look(slideA);
      down(t.mem); // the scroll lands on something quite else: this app turns pages
    }
    const s0 = shoot(ROOM), s1 = shoot(ROOM, { scroll: 60 });
    const first = t.look(s0);
    down(t.mem);
    const got = t.look(s1);
    return { first: first.map((o) => o.place), got: got.map((o) => o.place) };
  };
  it("control: a short scroll (60 of 330) on a page that scrolls keeps what it saw", () => {
    const { first, got } = shortScroll(false);
    expect(got).toEqual(first.slice(1));
  });
  it('where pages turn, a "short scroll" with nothing printed is more likely the next page: all new', () => {
    const { first, got } = shortScroll(true);
    for (const p of got) expect(first).not.toContain(p);
  });
  it.each<[string, Block[], Extra]>([
    ["a dot on empty paper (1 or 2 tiles)", ROOM, { marks: [{ x: 300, y: 230, width: 4, height: 4 }] }],
    ["one digit changed, 87 to 91 (1 or 2 tiles)", ROOM.map((b) => (b.id === "b" ? q("b", [`IS 81 PRIME?`], { gap: 80 }) : b)), {}],
  ])("far from the asked distance, %s is not forgiven: all new", (_n, page, extra) => {
    const t = session();
    const first = t.look(shoot(ROOM));
    down(t.mem);
    for (const o of t.look(shoot(page, { scroll: 60, ...extra }))) expect(first.map((x) => x.place)).not.toContain(o.place);
  });
});
