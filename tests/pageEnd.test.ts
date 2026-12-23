// A (Dec 22, 11:36 pm): he kept "Scrolling for more questions" for 91 s on the empty end of page 4. D2L's viewer fades a
// small zoom bar at every scroll, and the check looked at a thumbnail of the whole screen, so "moved" was always true.
// The same check says "did not move" on pages with little ink. src/main/pageEnd.ts decides now, inside the scrolled area.
import { describe, expect, it } from "vitest";
import { PageEnd, pageStep, type StepSeen } from "../src/main/pageEnd";
import { makeDoc, maxScroll, PANE, viewer, VIEW, type Doc, type ViewOpt } from "./fixtures/pixelPage";

const H = PANE.height;
const STEP = Math.round(H * 0.55);
const area = (scale: number) => ({ x: PANE.x * scale, y: PANE.y * scale, width: PANE.width * scale, height: PANE.height * scale });
const see = (doc: Doc, a: ViewOpt, b: ViewOpt, scale: number, o: Parameters<typeof pageStep>[4] = { asked: STEP }) =>
  pageStep(viewer(doc, { ...a, scale }), viewer(doc, { ...b, scale }), area(scale), scale, o);
const DOC = makeDoc(2800);
const END = maxScroll(DOC);

describe.each([1, 2])("pageStep at %ix", (scale) => {
  it.each([["d2l"], ["preview"]] as const)("%s: a scroll moves, with the zoom bar fading, the counter changing and a busy window beside it", (look) => {
    const r = see(DOC, { look, scroll: 200, zoom: 1, counter: "1/4", busy: 1 }, { look, scroll: 200 + STEP, zoom: 0.4, counter: "2/4", busy: 2 }, scale);
    expect(r.kind).toBe("moved");
    expect(Math.abs(Math.abs(r.dy!) - STEP * scale)).toBeLessThanOrEqual(2 * scale);
    expect(r.newInk).toBe(true);
  });
  it("upwards too", () => {
    const r = see(DOC, { scroll: 900, busy: 1 }, { scroll: 900 - STEP, zoom: 1, busy: 2 }, scale, { asked: STEP, up: true });
    expect(r.kind).toBe("moved");
    expect(Math.abs(Math.abs(r.dy!) - STEP * scale)).toBeLessThanOrEqual(2 * scale);
  });
  it("a short last scroll is still a move", () => {
    const r = see(DOC, { scroll: END - 40 }, { scroll: END, zoom: 1 }, scale);
    expect(r.kind).toBe("moved");
    expect(Math.abs(Math.abs(r.dy!) - 40 * scale)).toBeLessThanOrEqual(2 * scale);
  });
  it("a slide flip is a move, also one slide with little ink after another", () => {
    const flip = (a: Doc, b: Doc) => pageStep(viewer(a, { scale }), viewer(b, { scale }), area(scale), scale, { asked: STEP }).kind;
    expect(flip(makeDoc(540, [], 2), makeDoc(540, [], 3))).toBe("moved");
    const thin = (s: string): Doc => ({ height: 540, pageHeight: 540, lines: [{ y: 120, s }] });
    expect(flip(thin("SUPPLY AND DEMAND"), thin("WHAT IS A TARIFF"))).toBe("moved");
  });
  const still: [string, ViewOpt, ViewOpt][] = [
    ["the zoom bar fades out", { zoom: 1 }, { zoom: 0 }],
    ["the zoom bar comes in", { zoom: 0 }, { zoom: 0.7 }],
    ["the page counter changes", { counter: "3/4" }, { counter: "4/4" }],
    ["a clock", { clock: "11:41" }, { clock: "11:42" }],
    ["a spinner", { spinner: 1 }, { spinner: 3 }],
    ["an ad", { ad: 1 }, { ad: 2 }],
    ["a video", { video: 1 }, { video: 2 }],
    ["a text cursor blinks", { caret: true }, {}],
    ["a busy window beside it", { busy: 1 }, { busy: 2 }],
    ["all of them at once", { zoom: 1, counter: "3/4", clock: "11:41", spinner: 1, ad: 1, video: 1, caret: true, busy: 1 }, { zoom: 0.2, counter: "4/4", clock: "11:42", spinner: 2, ad: 2, video: 2, busy: 2 }],
  ];
  it.each(still)("at the end of the page, %s: still", (_n, a, b) => {
    expect(see(DOC, { scroll: END, ...a }, { scroll: END, ...b }, scale).kind).toBe("still");
    expect(see(DOC, { scroll: 0, ...a }, { scroll: 0, ...b }, scale, { asked: STEP, up: true }).kind).toBe("still");
  });
  it("what is under the mouse pointer does not count", () => {
    const p = { x: 250, y: 330 }, q = { x: 280, y: 360 };
    const m = (c: { x: number; y: number }) => ({ x: (c.x - 16) * scale, y: (c.y - 16) * scale, width: 32 * scale, height: 32 * scale });
    expect(see(DOC, { scroll: END, pointer: p }, { scroll: END, pointer: q }, scale, { asked: STEP, masks: [m(p), m(q)] }).kind).toBe("still");
  });
  it("empty paper, whatever fades or ticks on it: blank", () => {
    const empty: Doc = { lines: [], height: 2000, pageHeight: 2000 };
    expect(see(empty, { scroll: 300, zoom: 1, busy: 1 }, { scroll: 300 + STEP, zoom: 0, busy: 2 }, scale).kind).toBe("blank");
  });
  it("the newly shown strip has no ink: newInk is false (bars that stay do not count)", () => {
    const d = makeDoc(1400, [[700, 1400]], 1, 1400);
    const from = 700 - H; // the last line is already on screen
    const r = see(d, { scroll: from, look: "preview" }, { scroll: from + STEP, look: "preview", zoom: 1 }, scale);
    expect(r.kind).toBe("moved");
    expect(r.newInk).toBe(false);
  });
});

/** Walk a viewer the way main.ts does: 55% of the area, 90% after a look that did not move, until PageEnd says so. */
function walk(doc: Doc, scale: number, up = false, extra: Partial<ViewOpt> = {}) {
  const end = maxScroll(doc), pe = new PageEnd(), seenAt: number[] = [];
  let pos = up ? end : 0, ask = STEP, n = 0, atEnd = 0, ended = false;
  const shot = (y: number) => viewer(doc, { scale, scroll: y, zoom: n % 2 ? 1 : 0.3, counter: `${1 + Math.floor(y / doc.pageHeight)}/4`, busy: n, ...extra });
  seenAt.push(pos);
  let before = shot(pos);
  while (!ended && n < 40) {
    const to = up ? Math.max(0, pos - ask) : Math.min(end, pos + ask);
    n++;
    if (to === pos) atEnd++;
    const after = shot(to);
    const r: StepSeen = pageStep(before, after, area(scale), scale, { asked: ask, up });
    ended = pe.add(r);
    pos = to;
    seenAt.push(pos);
    before = after;
    ask = r.kind === "moved" ? STEP : Math.round(H * 0.9);
  }
  return { ended, atEnd, pos, seenAt, end };
}
/** every line was wholly on screen in at least one look */
const missed = (doc: Doc, at: number[]) => doc.lines.filter((l) => !at.some((s) => l.y >= s && l.y + 14 <= s + H)).map((l) => l.y);

describe("a whole page, walked", () => {
  it.each([1, 2])("%ix: D2L's viewer ends at its end, with 2 looks that did not move at most", (scale) => {
    const r = walk(DOC, scale);
    expect(r.ended).toBe(true);
    expect(r.pos).toBe(r.end);
    expect(r.atEnd).toBeLessThanOrEqual(2);
    expect(missed(DOC, r.seenAt)).toEqual([]);
  });
  it("the same, upwards", () => {
    const r = walk(DOC, 1, true);
    expect([r.ended, r.pos]).toEqual([true, 0]);
    expect(r.atEnd).toBeLessThanOrEqual(2);
    expect(missed(DOC, r.seenAt)).toEqual([]);
  });
  it("Preview, a video, an ad and a clock: the same", () => {
    const r = walk(DOC, 1, false, { look: "preview", video: 3, ad: 4, clock: "11:41" });
    expect([r.ended, r.pos]).toEqual([true, r.end]);
    expect(missed(DOC, r.seenAt)).toEqual([]);
  });
  it.each([1, 1.25, 1.5])("%s screens of empty space in the middle: he goes on", (screens) => {
    for (let from = 500; from <= 800; from += 75) {
      const d = makeDoc(3200, [[from, from + screens * H]], 4);
      const r = walk(d, 1);
      expect(r.pos, `gap from ${from}`).toBe(r.end);
      expect(missed(d, r.seenAt), `gap from ${from}`).toEqual([]);
    }
  });
});

describe("PageEnd: two in a row", () => {
  const s = (kind: StepSeen["kind"]): StepSeen => ({ kind, dy: kind === "moved" ? 300 : 0, newInk: false });
  const run = (...k: StepSeen["kind"][]) => {
    const p = new PageEnd();
    return k.map((x) => p.add(s(x)));
  };
  it("one still or blank look never ends a page", () => {
    expect(run("still")).toEqual([false]);
    expect(run("blank")).toEqual([false]);
    expect(run("moved", "blank", "moved", "still", "moved")).toEqual([false, false, false, false, false]);
  });
  it.each([["still", "still"], ["still", "blank"], ["blank", "still"], ["blank", "blank"]] as const)("%s then %s: ended", (a, b) => {
    expect(run("moved", a, b)).toEqual([false, false, true]);
  });
  it("reset starts the count again", () => {
    const p = new PageEnd();
    p.add(s("still"));
    p.reset();
    expect(p.add(s("still"))).toBe(false);
    expect(p.add(s("still"))).toBe(true);
  });
  it("the screen is bigger than the area: nothing outside it is looked at", () => {
    const a = viewer(DOC, { scroll: END, busy: 1 }), b = viewer(DOC, { scroll: END, busy: 2 });
    for (let y = 0; y < PANE.y; y++) for (let x = 0; x < VIEW.width; x++) b.d[y * VIEW.width + x] = 255 - b.d[y * VIEW.width + x];
    expect(pageStep(a, b, area(1), 1, { asked: STEP }).kind).toBe("still");
  });
});

describe.each([1, 2])("a slide that differs by one digit is another slide (%ix)", (scale) => {
  const slide = (n: string): Doc => ({ height: 540, pageHeight: 540, lines: [{ y: 120, s: `TOM HAS ${n} APPLES` }, { y: 154, s: "HOW MANY ARE LEFT" }] });
  it.each([["12", "13"], ["1", "7"], ["3", "8"], ["5", "6"], ["8", "9"], ["0", "8"]])("%s and %s: never taken for an empty scroll", (a, b) => {
    const r = pageStep(viewer(slide(a), { scale }), viewer(slide(b), { scale }), area(scale), scale, { asked: STEP });
    // "still" with new ink is looked at once more (main.ts); what may never happen is "nothing came"
    expect(r.kind === "moved" || r.newInk, `${r.kind}, newInk ${r.newInk}`).toBe(true);
  });
});
