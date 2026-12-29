import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MiloCard, { step } from "../src/renderer/MiloCard";
import { BlockMotion } from "../src/renderer/blockmilo/pose";
import { rectOf } from "../src/renderer/bubbleFit";
import { theirTest } from "../src/renderer/home/base/data";
import { emptyRadar, feedOnly, mergeScan } from "../src/renderer/radar";
import { onScreen, placeCard } from "../src/renderer/panelLayout";

describe("where Milo's panel opens", () => {
  it("is always fully on screen, around the spot he stands on, with room for all of it", () => {
    for (const [W, H] of [[1440, 900], [1280, 720], [1024, 640], [1920, 1080], [2560, 1340]])
      for (let x = 0; x <= W - 120; x += 40)
        for (let y = 0; y <= H - 140; y += 40) {
          const { style } = placeCard(W, H, { x, y, w: 120, h: 140 });
          const max = style.maxHeight as number;
          expect(max).toBeGreaterThanOrEqual(440);
          for (const tall of [312, 376, 440]) {
            const r = rectOf({ ...style, height: tall }, W, H, tall)!;
            expect(onScreen(r, W, H), `${W}x${H} ${x},${y} ${tall}`).toBe(true);
            expect(r.x <= x + 60 && r.x + r.w >= x + 60, `beside him: ${W}x${H} ${x},${y}`).toBe(true);
          }
        }
  });
  it("in his corner it stands on the bottom of the screen and grows up", () => {
    const p = placeCard(1440, 900, { x: 1296, y: 752, w: 120, h: 140 });
    expect(p.low).toBe(true);
    expect(p.style.bottom).toBe(16);
    expect(p.style.top).toBeUndefined();
  });
});

const card = (o: Partial<Parameters<typeof MiloCard>[0]> = {}) => renderToStaticMarkup(createElement(MiloCard, { style: {}, seated: true, draft: { current: "" }, hover: () => {}, onAsk: () => {}, onDoor: () => {}, onClose: () => {}, ...o }));

describe("what the panel shows", () => {
  it("one thing to press stands out: Deploy, and there is one box", () => {
    const h = card({ due: { title: "Problem Set 6", course: "Statistics", when: "due Friday", test: false } });
    expect(h.match(/class="bd"/g)).toHaveLength(1);
    expect(h.match(/mcard__box/g)).toHaveLength(1);
  });
  it("he sits in it, unless he is in Home", () => {
    expect(card()).toContain("mcard__seat");
    expect(card({ seated: false })).not.toContain("mcard__seat");
  });
  it("until the mouse really moves, nothing under it can be pressed (it opens under the click that opened it)", () => {
    expect(card()).not.toContain("data-awake");
    expect(readFileSync(new URL("../src/renderer/miloCard.css", import.meta.url), "utf8")).toContain(".mcard:not([data-awake]) button { pointer-events: none; }");
  });
  it("what is due next, and a test is never something he starts", () => {
    expect(card()).not.toContain("mcard__due");
    expect(card({ due: { title: "Problem Set 6", course: "Statistics", when: "due Friday", test: false } })).toContain("<em>Start<");
    const exam = card({ due: { title: "Exam 2", course: "Statistics", when: "Friday", test: true } });
    expect(exam).toContain("<em>Get ready<");
    expect(exam).not.toContain("Start");
  });
  it("listening: says so, and Talk is Stop", () => {
    const h = card({ listening: true });
    expect(h).toContain("listening. Just say it.");
    expect(h).toContain('aria-label="Stop listening"');
  });
  it("what he says while it is open is read out, and doesn't hide that he listens", () => expect(card({ note: "One second.", listening: true })).toMatch(/role="status">One second\.[^]*listening\. Just say it/));
  it("keeps still when the Mac asks for less motion", () => expect(readFileSync(new URL("../src/renderer/miloCard.css", import.meta.url), "utf8")).toMatch(/prefers-reduced-motion: reduce\)[^@]*animation: none !important/));
});

describe("arrow keys in the panel", () => {
  const row = (y: number, ...w: number[]) => { let x = 0; return w.map((v) => ({ x: (x += v + 6) - v - 6, y, w: v, h: 30 })); };
  const all = [...row(0, 364), ...row(120, 95, 95, 95, 95), ...row(180, 364)]; // box, 4 tools, due
  const go = (i: number, k: string) => step(all, i, `Arrow${k}`);
  it("down goes row by row, and stops at the end", () => expect([go(0, "Down"), go(1, "Down"), go(4, "Down"), go(5, "Down")]).toEqual([1, 5, 5, -1]));
  it("sideways stays in the row", () => expect([go(1, "Right"), go(4, "Right"), go(4, "Left"), go(5, "Left")]).toEqual([2, -1, 3, -1]));
  it("up comes back to the box", () => expect([go(5, "Up"), go(3, "Up"), go(0, "Up")]).toEqual([1, 0, -1]));
});

describe("Milo while his panel is open", () => {
  const settle = (i: object) => { const m = new BlockMotion("rest", () => 0.1); let p = m.update(0, { moment: "rest" }); for (let n = 0; n < 200; n++) p = m.update(1 / 60, { moment: "rest", ...i }); return p; };
  it("sits in it wide awake, and looks down at what is typed", () => {
    const up = settle({ attend: true, look: { x: 0, y: -0.75 } });
    expect(up.sit).toBeGreaterThan(0.95);
    expect(up.lookY).toBeLessThan(-0.7);
    expect(up.glow).toBeGreaterThan(settle({}).glow + 0.3);
  });
});

describe("a test on the panel is a test, whatever it is called", () => {
  const now = Date.parse("2027-02-01T12:00:00"), iso = "2027-02-03T23:59";
  const item = (title: string, o: object = {}) => ({ title, course: "Biology", due: "Wed", due_iso: iso, kind: "assignment", ...o }) as Parameters<typeof mergeScan>[1][number];
  it("D2L says it is a quiz: it is one, and stays one when the calendar calls it something else", () => {
    let r = mergeScan(emptyRadar(), [item("Chapter 5 Check")], now, { via: "feed" });
    expect(theirTest(r.items[0])).toBe(false);
    r = mergeScan(r, [item("Chapter 5 Check", { quiz: true })], now + 1000, { via: "d2l" });
    r = mergeScan(r, [item("Chapter 5 Check")], now + 2000, { via: "feed" });
    expect(r.items.map((x) => theirTest(x))).toEqual([true]);
  });
  it("homework keeps its help: a guessed kind, or only a close time, makes nothing a test", () => {
    const r = mergeScan(emptyRadar(), [item("T-test worksheet", { kind: "exam" }), item("Week 3 discussion", { kind: "closes" }), item("Practice Quiz 4", { quiz: true })], now, { via: "d2l" });
    expect(r.items.map((x) => theirTest(x))).toEqual([false, false, false]);
  });
  it("by name alone too", () => expect(["Exam 2", "Quiz 3", "Midterm"].map((title) => theirTest({ title }))).toEqual([true, true, true]));
  it("only the calendar lists it while D2L is connected: not stated as due", () => {
    let r = mergeScan(emptyRadar(), [item("Other work")], now, { via: "d2l", covers: { from: now - 1e9, to: now + 1e10 } });
    r = mergeScan(r, [item("Chapter 5 Check")], now + 1000, { via: "feed" });
    expect(r.items.filter((x) => feedOnly(r, x)).map((x) => x.title)).toEqual(["Chapter 5 Check"]);
  });
});
