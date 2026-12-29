// Where Milo's floating panels go so they never cover each other or Milo himself: the chat box (beside Milo)
// and the side panel (the paper review, research, writing cards). Pure (tested in tests/panelLayout.test.ts).
//
// Dec 2 2026: the paper review panel opened right on top of the chat box and Milo (Milo top-left, chat below him):
// the side panel only knew where Milo was, not where the chat was. Now it is placed in the free space beside
// the two of them; if a small screen has no room for both, the chat steps aside (hidden, not closed) until the
// panel closes.

import type React from "react";
import { rectOf, type Rect } from "./bubbleFit";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Do two boxes overlap (touching edges don't count)? (pure) */
export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Is a box fully on screen, inside the margin? (pure) */
export const onScreen = (r: Rect, W: number, H: number, margin = 16) => r.x >= margin - 0.5 && r.y >= margin - 0.5 && r.x + r.w <= W - margin + 0.5 && r.y + r.h <= H - margin + 0.5;

/** The chat box: above Milo if it fits, else below him, else beside him (narrower or shorter on a small screen,
 *  never on top of him). Always fully on screen. (pure) */
export function placeChat(W: number, H: number, milo: Rect, margin = 16, panelW = 360): React.CSSProperties {
  const GAP = 16;
  const FULL = 420; // its normal height
  const MIN = 260; // smallest that's still comfortable
  const left = clamp(milo.x + milo.w / 2 - panelW / 2, margin, W - panelW - margin);
  const above = milo.y - GAP - margin;
  const below = H - (milo.y + milo.h + GAP) - margin;
  if (above >= FULL || (above >= MIN && above >= below)) return { left, bottom: H - milo.y + GAP, width: panelW, maxHeight: Math.min(FULL, above) };
  if (below >= MIN) return { left, top: milo.y + milo.h + GAP, width: panelW, maxHeight: Math.min(FULL, below) };
  const h = Math.min(FULL, H - 2 * margin);
  const top = clamp(milo.y + milo.h / 2 - h / 2, margin, H - h - margin);
  const right = W - (milo.x + milo.w) - GAP - margin;
  const leftRoom = milo.x - GAP - margin;
  if (right >= panelW) return { left: milo.x + milo.w + GAP, top, width: panelW, maxHeight: h };
  if (leftRoom >= panelW) return { left: milo.x - GAP - panelW, top, width: panelW, maxHeight: h };
  // a small screen with Milo in the middle: a narrower chat on the roomier side, or a shorter one above/below,
  // rather than one on top of him
  const NARROW = 240;
  if (Math.max(right, leftRoom) >= NARROW) {
    const w = Math.min(panelW, Math.max(right, leftRoom));
    return right >= leftRoom ? { left: milo.x + milo.w + GAP, top, width: w, maxHeight: h } : { left: milo.x - GAP - w, top, width: w, maxHeight: h };
  }
  if (Math.max(above, below) >= 120) return above >= below ? { left, bottom: H - milo.y + GAP, width: panelW, maxHeight: above } : { left, top: milo.y + milo.h + GAP, width: panelW, maxHeight: below };
  return { left: clamp(milo.x + milo.w + GAP, margin, W - panelW - margin), top, width: panelW, maxHeight: h };
}

/** The chat box's full box on screen (its tallest size, so a growing chat never runs into a panel). (pure) */
export function chatRect(style: React.CSSProperties, W: number, H: number): Rect | null {
  const h = typeof style.maxHeight === "number" ? style.maxHeight : 420;
  return rectOf({ ...style, height: h }, W, H, h);
}

export type SidePanel = {
  /** Where the panel goes. */
  rect: Rect;
  /** No room for the panel beside both Milo and the chat: hide the chat while the panel is up. */
  tuckChat: boolean;
};

type Size = { w: number; h: number };

/** The first spot beside everything in `taken` that fits on screen, preferred side first. (pure) */
function besideAll(W: number, H: number, milo: Rect, taken: Rect[], prefer: "left" | "right", want: Size, min: Size, m: number, gap: number): Rect | null {
  const L = Math.min(...taken.map((r) => r.x));
  const R = Math.max(...taken.map((r) => r.x + r.w));
  const T = Math.min(...taken.map((r) => r.y));
  const B = Math.max(...taken.map((r) => r.y + r.h));
  const h = Math.min(want.h, H - 2 * m);
  const top = clamp(milo.y + milo.h - h, m, H - h - m); // bottom lined up with Milo's feet, like before
  const right = (): Rect | null => {
    const x = R + gap;
    const w = Math.min(want.w, W - m - x);
    return w >= min.w && h >= min.h ? { x, y: top, w, h } : null;
  };
  const left = (): Rect | null => {
    const end = L - gap;
    const w = Math.min(want.w, end - m);
    return w >= min.w && h >= min.h ? { x: end - w, y: top, w, h } : null;
  };
  const wide = Math.min(want.w, W - 2 * m);
  const cx = clamp(milo.x + milo.w / 2 - wide / 2, m, W - wide - m);
  const above = (): Rect | null => {
    const end = T - gap;
    const hh = Math.min(want.h, end - m);
    return hh >= min.h && wide >= min.w ? { x: cx, y: end - hh, w: wide, h: hh } : null;
  };
  const below = (): Rect | null => {
    const y = B + gap;
    const hh = Math.min(want.h, H - m - y);
    return hh >= min.h && wide >= min.w ? { x: cx, y, w: wide, h: hh } : null;
  };
  const sides = prefer === "left" ? [left, right] : [right, left];
  const ends = T - m >= H - m - B ? [above, below] : [below, above];
  for (const f of [...sides, ...ends]) {
    const r = f();
    if (r) return r;
  }
  return null;
}

/** The biggest free strip beside Milo (right, left, above or below), for screens too small for the panel's
 *  smallest size. Never on Milo. (pure) */
function biggestStrip(W: number, H: number, milo: Rect, want: Size, m: number, gap: number): Rect {
  const strips: Rect[] = [
    { x: milo.x + milo.w + gap, y: m, w: W - m - (milo.x + milo.w + gap), h: H - 2 * m },
    { x: m, y: m, w: milo.x - gap - m, h: H - 2 * m },
    { x: m, y: m, w: W - 2 * m, h: milo.y - gap - m },
    { x: m, y: milo.y + milo.h + gap, w: W - 2 * m, h: H - m - (milo.y + milo.h + gap) },
  ].map((s) => ({ ...s, w: Math.max(0, s.w), h: Math.max(0, s.h) }));
  const best = strips.sort((a, b) => b.w * b.h - a.w * a.h)[0];
  const w = Math.min(want.w, best.w);
  const h = Math.min(want.h, best.h);
  // keep it near Milo inside the strip
  const x = clamp(milo.x + milo.w / 2 - w / 2, best.x, best.x + best.w - w);
  const y = clamp(milo.y + milo.h - h, best.y, best.y + best.h - h);
  return { x, y, w, h };
}

/** The side panel (paper review, research, writing cards): beside Milo and the open chat, never on either,
 *  fully on screen. Shrinks down to `min` before giving up a spot; with no room beside both, the chat is
 *  tucked away; on a tiny screen it takes the biggest free strip beside Milo. (pure) */
export function placeSidePanel(o: {
  W: number;
  H: number;
  milo: Rect;
  chat: Rect | null;
  /** The side to try first (the side of the screen with more room when the panel opened). */
  prefer: "left" | "right";
  want?: Size;
  min?: Size;
  margin?: number;
  gap?: number;
}): SidePanel {
  const m = o.margin ?? 16;
  const gap = o.gap ?? 12;
  const want = o.want ?? { w: 420, h: 580 };
  const min = o.min ?? { w: 320, h: 300 };
  if (o.chat) {
    const r = besideAll(o.W, o.H, o.milo, [o.milo, o.chat], o.prefer, want, min, m, gap);
    if (r) return { rect: r, tuckChat: false };
  }
  const r = besideAll(o.W, o.H, o.milo, [o.milo], o.prefer, want, min, m, gap);
  if (r) return { rect: r, tuckChat: !!o.chat && intersects(r, o.chat) };
  const strip = biggestStrip(o.W, o.H, o.milo, want, m, gap);
  return { rect: strip, tuckChat: !!o.chat && intersects(strip, o.chat) };
}

/** A panel's style from its box. (pure) */
export const styleOf = (r: Rect): React.CSSProperties => ({ left: r.x, top: r.y, width: r.w, height: r.h });

/** Would the chat have to hide if it were open now? Only while a side panel is up and leaves it no room: a
 *  compact panel that can't fit beside both, or a half/full panel on top of it. (pure) */
export function chatWouldTuck(o: { W: number; H: number; milo: Rect; chat: Rect | null; panelUp: boolean; size: "compact" | "half" | "full"; panel: Rect | null; prefer: "left" | "right"; margin?: number }): boolean {
  if (!o.panelUp || !o.chat) return false;
  if (o.size === "compact") return placeSidePanel({ W: o.W, H: o.H, milo: o.milo, chat: o.chat, prefer: o.prefer, margin: o.margin }).tuckChat;
  return !!o.panel && intersects(o.panel, o.chat);
}

/** What Milo says when they pick Chat but it has to stay tucked (instead of opening a chat nobody can see).
 *  Null when the chat can just open. (pure) */
export function chatTuckedLine(wouldTuck: boolean, paperUp: boolean): string | null {
  if (!wouldTuck) return null;
  return paperUp ? "Chat's back when you close the review." : "Chat's back when you close this panel.";
}

export type CardPlace = {
  style: React.CSSProperties;
  /** where the card is, seen from Milo: he looks that way, and it opens out of him from there */
  side: "above" | "below" | "left" | "right";
  /** the point on the card nearest to him, from its left edge (above, below) or from its anchored edge (beside) */
  at: number;
};
/** The card when you click Milo: above him if it fits, else below him, else beside him, and never on him unless the screen
 *  has no other place for it. It hangs from the edge next to him, so it can grow (a long ask, his answer) without
 *  moving, and it scrolls inside rather than leaving the screen. `want` is about how tall it is. (pure) */
export function placeCard(W: number, H: number, milo: Rect, want = 380, wide = 392, margin = 16): CardPlace {
  const GAP = 8;
  const w = Math.min(wide, W - 2 * margin);
  const mid = milo.x + milo.w / 2;
  const left = clamp(mid - w / 2, margin, W - w - margin);
  const at = clamp(mid - left, 24, w - 24);
  const UNDER = 26; // his mic and "Watching" signs hang there
  const above = milo.y - GAP - margin;
  const below = H - (milo.y + milo.h + UNDER) - margin;
  const up = (): CardPlace => ({ style: { left, bottom: H - milo.y + GAP, width: w, maxHeight: above }, side: "above", at });
  const down = (): CardPlace => ({ style: { left, top: milo.y + milo.h + UNDER, width: w, maxHeight: below }, side: "below", at });
  if (above >= want) return up();
  if (below >= want) return down();
  const roomL = milo.x - GAP - margin;
  const roomR = W - (milo.x + milo.w + GAP) - margin;
  const beside = (x: number, side: "left" | "right"): CardPlace => {
    // hung from the edge of the screen he is nearer to, level with him, with as much height as that leaves
    const low = milo.y + milo.h / 2 > H / 2;
    const edge = clamp(low ? H - milo.y - milo.h : milo.y, margin, Math.max(margin, H - margin - want));
    return { style: { left: x, [low ? "bottom" : "top"]: edge, width: w, maxHeight: H - margin - edge }, side, at: clamp((low ? H - edge - milo.y : milo.y - edge) - milo.h / 2, 24, want - 24) };
  };
  if (roomL >= w && roomL >= roomR) return beside(milo.x - GAP - w, "left");
  if (roomR >= w) return beside(milo.x + milo.w + GAP, "right");
  if (Math.max(above, below) >= 180) return above >= below ? up() : down();
  return beside(clamp(roomL >= roomR ? milo.x - GAP - w : milo.x + milo.w + GAP, margin, W - w - margin), roomL >= roomR ? "left" : "right");
}
