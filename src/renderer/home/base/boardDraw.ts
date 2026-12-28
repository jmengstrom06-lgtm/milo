// The open screen's geometry: hits, paths, and a picture of it for Milo to look at. No React.
import { boundsOf, pointsOf, type Area, type Shape } from "../../../main/roomBoard";
import type { Thing } from "./boardSync";

export const COLORS = ["#f4f0ff", "#b79cff", "#ffd86b", "#7fe0b0", "#ff9ac0", "#7cc4ff"];
export const COLOR_NAMES = ["White", "Purple", "Yellow", "Green", "Pink", "Blue"];
export type View = { x: number; y: number; z: number };

/** A smooth line through the points. */
export function inkPath(p: string): string {
  const l = pointsOf(p);
  if (l.length === 1) return `M${l[0]} l0.1,0`;
  let d = `M${l[0]}`;
  for (let i = 1; i < l.length - 1; i++) d += ` Q${l[i]} ${(l[i][0] + l[i + 1][0]) / 2},${(l[i][1] + l[i + 1][1]) / 2}`;
  return `${d} L${l[l.length - 1]}`;
}
const toLine = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
/** Is this spot on the thing? `area`: how big it really is on the screen, when that is known. */
export function hits(s: Shape, x: number, y: number, slack: number, area?: Area): boolean {
  if (s.t === "ptr") return false;
  if (s.t === "line" || s.t === "arrow") return toLine(x, y, s.x, s.y, s.x2, s.y2) < 5 + slack;
  const b = area ?? boundsOf(s);
  if (x < b.x - slack || y < b.y - slack || x > b.x + b.w + slack || y > b.y + b.h + slack) return false;
  if (s.t === "ink") {
    const l = pointsOf(s.p), near = s.w / 2 + slack;
    return l.length === 1 ? Math.hypot(x - s.x - l[0][0], y - s.y - l[0][1]) < near : l.some((q, i) => i > 0 && toLine(x - s.x, y - s.y, l[i - 1][0], l[i - 1][1], q[0], q[1]) < near);
  }
  if ((s.t === "rect" || s.t === "oval") && !s.text) {
    // an empty one is only its edge, so what is inside it can still be reached
    if (s.t === "rect") return Math.min(x - b.x, b.x + b.w - x, y - b.y, b.y + b.h - y) < 8 + slack;
    const r = Math.hypot((x - b.x - b.w / 2) / (b.w / 2), (y - b.y - b.h / 2) / (b.h / 2));
    return Math.abs(r - 1) * Math.min(b.w, b.h) / 2 < 10 + slack;
  }
  return true;
}
export const moved = (s: Shape, dx: number, dy: number): Shape => ("x2" in s ? { ...s, x: s.x + dx, y: s.y + dy, x2: s.x2 + dx, y2: s.y2 + dy } : { ...s, x: s.x + dx, y: s.y + dy });
/** Points close together say nothing more: fewer of them, whole tenths. */
export function thin(l: [number, number][], least: number): string {
  const out: [number, number][] = [];
  for (const [i, q] of l.entries()) if (!out.length || i === l.length - 1 || Math.hypot(q[0] - out[out.length - 1][0], q[1] - out[out.length - 1][1]) >= least) out.push(q);
  return out.map(([x, y]) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`).join(" ");
}
export const around = (l: Area[]): Area | null => {
  if (!l.length) return null;
  const x = Math.min(...l.map((a) => a.x)), y = Math.min(...l.map((a) => a.y));
  return { x, y, w: Math.max(...l.map((a) => a.x + a.w)) - x, h: Math.max(...l.map((a) => a.y + a.h)) - y };
};
/** The numbers of a graph on its box. */
export function plotLines(s: Extract<Shape, { t: "plot" }>): { d: string; label: string; at: [number, number] }[] & { x?: [number, number]; y?: [number, number] } {
  const all = s.lines.map((l) => pointsOf(l.p)), flat = all.flat();
  const [x0, x1] = [Math.min(...flat.map((p) => p[0])), Math.max(...flat.map((p) => p[0]))], [y0, y1] = [Math.min(...flat.map((p) => p[1])), Math.max(...flat.map((p) => p[1]))];
  const px = (v: number) => 46 + ((v - x0) / (x1 - x0 || 1)) * (s.w - 76), py = (v: number) => s.h - 40 - ((v - y0) / (y1 - y0 || 1)) * (s.h - 86);
  const out = all.map((l, i) => ({ d: `M${l.map((p) => `${px(p[0]).toFixed(1)},${py(p[1]).toFixed(1)}`).join(" L")}`, label: s.lines[i].label, at: [px(l[l.length - 1][0]), py(l[l.length - 1][1])] as [number, number] }));
  return Object.assign(out, { x: [x0, x1] as [number, number], y: [y0, y1] as [number, number] });
}

const load = (src: string) =>
  new Promise<HTMLImageElement | null>((ok) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => ok(null);
    i.src = src;
  });
/** A picture of this part of the screen (a JPEG small enough to send), or undefined when there is nothing on it. */
export async function pictureOf(list: Thing[], a: Area, wide = 1200, type: "image/jpeg" | "image/png" = "image/jpeg"): Promise<string | undefined> {
  const k = Math.min(wide / a.w, 1600 / a.h, 2), c = document.createElement("canvas"), g = c.getContext("2d");
  if (!g || !list.length) return undefined;
  c.width = Math.round(a.w * k);
  c.height = Math.round(a.h * k);
  g.fillStyle = "#15111e";
  g.fillRect(0, 0, c.width, c.height);
  g.scale(k, k);
  g.translate(-a.x, -a.y);
  g.lineCap = g.lineJoin = "round";
  const text = (t: string, x: number, y: number, w: number, size: number, color: string) => {
    g.font = `${size}px sans-serif`;
    g.fillStyle = color;
    g.textBaseline = "top";
    let at = y;
    for (const l of t.split("\n")) {
      let cur = "";
      for (const word of l.split(" ")) {
        if (cur && g.measureText(`${cur} ${word}`).width > w) (g.fillText(cur, x, at), (at += size * 1.4), (cur = word));
        else cur = cur ? `${cur} ${word}` : word;
      }
      g.fillText(cur, x, at);
      at += size * 1.4;
    }
  };
  for (const { data: s } of list) {
    const col = COLORS["c" in s ? s.c : 0];
    g.strokeStyle = col;
    g.lineWidth = 2.5;
    if (s.t === "ink") {
      g.save();
      g.translate(s.x, s.y);
      g.lineWidth = s.w;
      g.globalAlpha = s.tool === "highlighter" ? 0.35 : 1;
      g.stroke(new Path2D(inkPath(s.p)));
      g.restore();
    } else if (s.t === "line" || s.t === "arrow") {
      g.beginPath();
      g.moveTo(s.x, s.y);
      g.lineTo(s.x2, s.y2);
      if (s.t === "arrow") {
        const r = Math.atan2(s.y2 - s.y, s.x2 - s.x);
        for (const q of [2.6, -2.6]) (g.moveTo(s.x2, s.y2), g.lineTo(s.x2 + 13 * Math.cos(r + q), s.y2 + 13 * Math.sin(r + q)));
      }
      g.stroke();
      if (s.text) text(s.text, (s.x + s.x2) / 2 + 6, (s.y + s.y2) / 2 - 20, 160, 14, col);
    } else if (s.t === "rect") (g.strokeRect(s.x, s.y, s.w, s.h), text(s.text, s.x + 10, s.y + 10, s.w - 20, 16, "#f4f0ff"));
    else if (s.t === "oval") (g.beginPath(), g.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, 7), g.stroke(), text(s.text, s.x + s.w * 0.2, s.y + s.h * 0.35, s.w * 0.6, 16, "#f4f0ff"));
    else if (s.t === "text") text(s.text, s.x, s.y, s.w, s.s, col);
    else if (s.t === "note") {
      const b = boundsOf(s);
      g.fillStyle = col;
      g.fillRect(b.x, b.y, b.w, b.h);
      text(s.text, s.x + 14, s.y + 14, s.w - 28, 17, "#1a1424");
    } else if (s.t === "doc") (g.strokeRect(s.x, s.y, s.w, s.h), g.save(), g.beginPath(), g.rect(s.x, s.y, s.w, s.h), g.clip(), text(`${s.title}\n${s.text.slice(0, 1500)}`, s.x + 14, s.y + 14, s.w - 28, 15, "#f4f0ff"), g.restore());
    else if (s.t === "plot") {
      g.save();
      g.translate(s.x, s.y);
      g.strokeRect(0, 0, s.w, s.h);
      text(s.title, 14, 10, s.w - 28, 16, "#f4f0ff");
      plotLines(s).forEach((l, i) => ((g.strokeStyle = COLORS[(i + 1) % 6]), g.stroke(new Path2D(l.d))));
      g.restore();
    } else if (s.t === "img") {
      const i = await load(s.src);
      if (i) g.drawImage(i, s.x, s.y, s.w, s.h);
    }
  }
  if (type === "image/png") return c.toDataURL(type);
  for (const q of [0.8, 0.6, 0.4]) {
    const out = c.toDataURL(type, q);
    if (out.length < 480_000) return out;
  }
  return undefined;
}
/** A photo or screenshot, made small enough to share. */
export async function shrink(f: Blob, first = 1400): Promise<{ src: string; w: number; h: number } | null> {
  const i = await createImageBitmap(f, { imageOrientation: "from-image" }).catch(() => null); // (never an address: the page may only show pictures it holds itself)
  if (!i || !i.width) return null;
  try {
    for (const [side, q] of [[first, 0.82], [1100, 0.75], [800, 0.7], [600, 0.6]] as const) {
      const k = Math.min(1, side / Math.max(i.width, i.height)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(i.width * k));
      c.height = Math.max(1, Math.round(i.height * k));
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff"; // (a see-through screenshot would turn black)
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(i, 0, 0, c.width, c.height);
      const src = c.toDataURL("image/jpeg", q);
      if (src.length < 390_000) {
        const show = Math.min(1, 560 / Math.max(c.width, c.height));
        return { src, w: Math.max(40, Math.round(c.width * show)), h: Math.max(40, Math.round(c.height * show)) };
      }
    }
    return null;
  } finally {
    i.close();
  }
}
