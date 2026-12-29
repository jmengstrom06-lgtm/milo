import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MiloCard, { ASKS, step } from "../src/renderer/MiloCard";
import { BlockMotion } from "../src/renderer/blockmilo/pose";
import { rectOf } from "../src/renderer/bubbleFit";
import { parse } from "../src/renderer/commands";
import { theirTest } from "../src/renderer/home/base/data";
import { emptyRadar, feedOnly, mergeScan } from "../src/renderer/radar";
import { intersects, onScreen, placeCard } from "../src/renderer/panelLayout";

describe("where Milo's panel opens", () => {
  it("is always fully on screen, and never on him, wherever he stands", () => {
    for (const [W, H] of [[1440, 900], [1280, 720], [1024, 640], [1920, 1080], [2560, 1340]])
      for (let x = 0; x <= W - 120; x += 40)
        for (let y = 0; y <= H - 140; y += 40) {
          const milo = { x, y, w: 120, h: 140 };
          const p = placeCard(W, H, milo);
          const max = p.style.maxHeight as number;
          for (const tall of [270, 330, 380]) {
            const h = Math.min(tall, max);
            const r = rectOf({ ...p.style, height: h }, W, H, h)!;
            expect(onScreen(r, W, H), `${W}x${H} ${x},${y} ${tall}`).toBe(true);
            expect(intersects(r, milo), `on him: ${W}x${H} ${x},${y} ${tall}`).toBe(false);
          }
          expect(max).toBeGreaterThanOrEqual(300);
        }
  });
  it("in his corner it opens above him, out of the side he stands on", () => {
    const p = placeCard(1440, 900, { x: 1296, y: 752, w: 120, h: 140 });
    expect(p.side).toBe("above");
    expect((p.style.left as number) + p.at).toBeCloseTo(1356, 0);
  });
});

const card = (o: Partial<Parameters<typeof MiloCard>[0]> = {}) => renderToStaticMarkup(createElement(MiloCard, { place: placeCard(1440, 900, { x: 1296, y: 752, w: 120, h: 140 }), draft: { current: "" }, hover: () => {}, onAsk: () => {}, onDoor: () => {}, onClose: () => {}, ...o }));

describe("what the panel shows", () => {
  it("the one click asks are ones he already understands", () => {
    const kinds = ASKS.map((a) => (parse as (t: string, c: object) => { kind: string })(a, { inLesson: false, awaitingAnswer: false, pendingAsk: false }).kind);
    expect(kinds).toEqual(["checkwork", "look", "quiz"]);
  });
  it("what is due next, and a test is never something he starts", () => {
    expect(card()).not.toContain("mcard__due");
    expect(card({ due: { title: "Problem Set 6", course: "Statistics", when: "due Friday", test: false } })).toContain("<em>Start</em>");
    const exam = card({ due: { title: "Exam 2", course: "Statistics", when: "Friday", test: true } });
    expect(exam).toContain("<em>Get ready</em>");
    expect(exam).not.toContain("Start");
  });
  it("listening: says so, and Talk is Stop", () => {
    const h = card({ listening: true });
    expect(h).toContain("listening. Just say it.");
    expect(h).toContain('aria-label="Stop listening"');
  });
  it("what he says while it is open is read out, before anything else in that line", () => expect(card({ note: "One second.", listening: true })).toMatch(/role="status">One second\./));
  it("keeps still when the Mac asks for less motion", () => expect(readFileSync(new URL("../src/renderer/miloCard.css", import.meta.url), "utf8")).toMatch(/prefers-reduced-motion: reduce\)[^@]*animation: none !important/));
});

describe("arrow keys in the panel", () => {
  const row = (y: number, ...w: number[]) => { let x = 0; return w.map((v) => ({ x: (x += v + 6) - v - 6, y, w: v, h: 30 })); };
  const all = [...row(0, 364), ...row(50, 110, 130, 110), ...row(90, 364), ...row(140, 182, 182), ...row(194, 182, 182)]; // box, 3 asks, due, 4 tools
  const go = (i: number, k: string) => step(all, i, `Arrow${k}`);
  it("down goes row by row, and stops at the end", () => expect([go(0, "Down"), go(1, "Down"), go(4, "Down"), go(5, "Down"), go(7, "Down")]).toEqual([1, 4, 5, 7, -1]));
  it("sideways stays in the row", () => expect([go(1, "Right"), go(2, "Right"), go(3, "Right"), go(6, "Left"), go(5, "Left")]).toEqual([2, 3, -1, 5, -1]));
  it("up comes back to the box", () => expect([go(8, "Up"), go(4, "Up"), go(2, "Up"), go(0, "Up")]).toEqual([6, 1, 0, -1]));
});

describe("Milo while his panel is open", () => {
  const settle = (i: object) => { const m = new BlockMotion("rest", () => 0.1); let p = m.update(0, { moment: "rest" }); for (let n = 0; n < 200; n++) p = m.update(1 / 60, { moment: "rest", ...i }); return p; };
  it("gets up and looks at it, then sits again", () => {
    const up = settle({ attend: true, look: { x: 0, y: 0.85 } });
    expect(up.sit).toBeLessThan(0.05);
    expect(up.lookY).toBeGreaterThan(0.8);
    expect(settle({}).sit).toBeGreaterThan(0.95);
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
