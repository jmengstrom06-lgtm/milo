import { describe, it, expect } from "vitest";
import { chatRect, intersects, onScreen, placeChat, placeSidePanel } from "../src/renderer/panelLayout";
import type { Rect } from "../src/renderer/bubbleFit";

// Milo's size and the screen margin in App.tsx
const MW = 120, MH = 140, M = 16;
const milo = (x: number, y: number): Rect => ({ x, y, w: MW, h: MH });

/** Milo in each corner (and the middle) of a W x H screen. */
const spots = (W: number, H: number): [string, Rect][] => [
  ["top-left", milo(M + 20, M + 20)],
  ["top-right", milo(W - MW - M - 20, M + 20)],
  ["bottom-left", milo(M + 20, H - MH - M - 10)],
  ["bottom-right", milo(W - MW - M - 20, H - MH - M - 10)],
  ["bottom-middle", milo(W / 2 - MW / 2, H - MH - M - 10)],
  ["middle", milo(W / 2 - MW / 2, H / 2 - MH / 2)],
];
const prefer = (m: Rect, W: number) => (m.x > W / 2 ? "left" : "right") as "left" | "right";

const SCREENS: [number, number][] = [
  [1470, 920], // 14" MacBook Pro
  [1440, 900], // 13" MacBook Air
  [1280, 800],
  [1024, 640],
  [800, 600],
  [640, 480],
];

describe("the side panel (paper review) never covers the chat or Milo", () => {
  it("Jake's screen on Dec 2: Milo top-left, chat open below him: the review goes beside both, full size", () => {
    const W = 1470, H = 920;
    const m = milo(90, 70);
    const chat = chatRect(placeChat(W, H, m), W, H)!;
    const p = placeSidePanel({ W, H, milo: m, chat, prefer: prefer(m, W) });
    expect(p.tuckChat).toBe(false);
    expect(intersects(p.rect, chat)).toBe(false);
    expect(intersects(p.rect, m)).toBe(false);
    expect(onScreen(p.rect, W, H)).toBe(true);
    expect(p.rect.w).toBe(420);
    expect(p.rect.h).toBe(580);
  });

  it("the old placement (beside Milo only) did overlap the chat there: this is the bug the test guards", () => {
    const W = 1470, H = 920;
    const m = milo(90, 70);
    const chat = chatRect(placeChat(W, H, m), W, H)!;
    const h = Math.min(580, H - 32);
    const old: Rect = { x: Math.min(Math.max(m.x + MW + 12, 16), W - 420 - 16), y: Math.min(Math.max(m.y + MH - h, 16), H - h - 16), w: 420, h };
    expect(intersects(old, chat)).toBe(true);
  });

  for (const [W, H] of SCREENS) {
    describe(`${W}x${H}`, () => {
      it.each(spots(W, H))("Milo %s, chat open", (_n, m) => {
        const chat = chatRect(placeChat(W, H, m), W, H)!;
        expect(intersects(chat, m)).toBe(false);
        expect(onScreen(chat, W, H)).toBe(true);
        const p = placeSidePanel({ W, H, milo: m, chat, prefer: prefer(m, W) });
        expect(intersects(p.rect, m)).toBe(false);
        expect(onScreen(p.rect, W, H)).toBe(true);
        // the chat is either clear of the panel, or it steps aside while the panel is up
        if (!p.tuckChat) expect(intersects(p.rect, chat)).toBe(false);
        expect(p.rect.w).toBeGreaterThan(0);
        expect(p.rect.h).toBeGreaterThan(0);
        // a normal laptop screen has room for both, with Milo in any corner: the chat never has to hide there
        if (W >= 1280 && !/middle/.test(_n)) expect(p.tuckChat).toBe(false);
      });
      it.each(spots(W, H))("Milo %s, chat closed", (_n, m) => {
        const p = placeSidePanel({ W, H, milo: m, chat: null, prefer: prefer(m, W) });
        expect(p.tuckChat).toBe(false);
        expect(intersects(p.rect, m)).toBe(false);
        expect(onScreen(p.rect, W, H)).toBe(true);
        if (W >= 1024) expect(p.rect.w).toBeGreaterThanOrEqual(320); // full panel, not a sliver
      });
    });
  }

  it("prefers the side it opened on when both sides have room", () => {
    const W = 1470, H = 920;
    const m = milo(700, 700);
    expect(placeSidePanel({ W, H, milo: m, chat: null, prefer: "left" }).rect.x + 420).toBeLessThanOrEqual(m.x);
    expect(placeSidePanel({ W, H, milo: m, chat: null, prefer: "right" }).rect.x).toBeGreaterThanOrEqual(m.x + MW);
  });

  it("shrinks before it gives up a spot, and keeps its bottom by Milo's feet", () => {
    const W = 1000, H = 920;
    const m = milo(W - MW - 40, H - MH - 26); // bottom-right, chat above him
    const chat = chatRect(placeChat(W, H, m), W, H)!;
    const p = placeSidePanel({ W, H, milo: m, chat, prefer: "left" });
    expect(p.tuckChat).toBe(false);
    expect(p.rect.x + p.rect.w).toBeLessThanOrEqual(chat.x);
    expect(p.rect.w).toBeGreaterThanOrEqual(320);
  });

  it("a screen too small for both: the chat is tucked, and the panel still stays off Milo", () => {
    const W = 640, H = 480;
    const m = milo(W / 2 - MW / 2, H / 2 - MH / 2);
    const chat = chatRect(placeChat(W, H, m), W, H)!;
    const p = placeSidePanel({ W, H, milo: m, chat, prefer: "right" });
    expect(p.tuckChat).toBe(true);
    expect(intersects(p.rect, m)).toBe(false);
    expect(onScreen(p.rect, W, H)).toBe(true);
  });
});

describe("the chat box placement (moved out of App.tsx; small screens no longer put it on Milo)", () => {
  it("goes above Milo when there's room, below when he's near the top, beside when neither fits", () => {
    const W = 1470, H = 920;
    expect(placeChat(W, H, milo(600, 700))).toMatchObject({ bottom: H - 700 + 16, width: 360, maxHeight: 420 });
    expect(placeChat(W, H, milo(600, 40))).toMatchObject({ top: 40 + MH + 16, width: 360 });
    const side = placeChat(W, 500, milo(600, 180));
    expect(side.left).toBe(600 + MW + 16);
  });
  it("its box is its tallest size (a growing chat never runs into a panel)", () => {
    const r = chatRect({ left: 20, bottom: 300, width: 360, maxHeight: 400 }, 1470, 920)!;
    expect(r).toEqual({ x: 20, y: 920 - 300 - 400, w: 360, h: 400 });
  });
});
