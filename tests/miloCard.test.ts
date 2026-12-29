import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MiloCard, { ASKS, step } from "../src/renderer/MiloCard";
import { BlockMotion } from "../src/renderer/blockmilo/pose";
import { rectOf } from "../src/renderer/bubbleFit";
import { parse } from "../src/renderer/commands";
import { onlyTeach } from "../src/renderer/home/base/data";
import { closingQuiz, emptyRadar, feedOnly, mergeScan } from "../src/renderer/radar";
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
  const item = (kind: string) => ({ title: "Chapter 5 Check", course: "Biology", due: "Wed", due_iso: iso, kind }) as Parameters<typeof mergeScan>[1][number];
  it("the calendar called it an assignment, then D2L said quiz: it is a quiz, and stays one", () => {
    let r = mergeScan(emptyRadar(), [item("assignment")], now, { via: "feed" });
    r = mergeScan(r, [item("quiz")], now + 1000, { via: "d2l" });
    expect(r.items.map((x) => x.kind)).toEqual(["quiz"]);
    r = mergeScan(r, [item("assignment")], now + 2000, { via: "feed" });
    expect(r.items.map((x) => x.kind)).toEqual(["quiz"]);
    expect(onlyTeach(r.items[0])).toBe(true);
  });
  it("a D2L quiz with only a close time counts as one", () => {
    const r = mergeScan(emptyRadar(), [item("closes")], now, { via: "d2l" });
    expect(closingQuiz(r.items[0])).toBe(true);
  });
  it("only the calendar lists it while D2L is connected: not stated as due", () => {
    let r = mergeScan(emptyRadar(), [{ ...item("assignment"), title: "Other work" }], now, { via: "d2l", covers: { from: now - 1e9, to: now + 1e10 } });
    r = mergeScan(r, [item("assignment")], now + 1000, { via: "feed" });
    expect(r.items.filter((x) => feedOnly(r, x)).map((x) => x.title)).toEqual(["Chapter 5 Check"]);
  });
});
