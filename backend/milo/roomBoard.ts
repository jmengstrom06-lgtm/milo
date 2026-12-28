// The open screen two students share: what can be on it, and how what Milo wants to show becomes something placed on it. Pure.
// The same file runs on the server (backend/milo/roomBoard.ts, byte for byte: tests/roomBoard.test.ts).
// Milo never gives positions: AI is bad at them (tldraw's own finding, claude/aevos-open-screen-dec27.md). He says what to
// show and this file finds a free spot, so he never covers what the students made.

export type Shape =
  | { t: "ink"; tool: "pen" | "marker" | "highlighter"; x: number; y: number; c: number; w: number; /** "dx,dy dx,dy" from x,y */ p: string }
  | { t: "text"; x: number; y: number; w: number; c: number; s: number; text: string }
  | { t: "note"; x: number; y: number; w: number; h: number; c: number; text: string }
  | { t: "rect" | "oval"; x: number; y: number; w: number; h: number; c: number; text: string }
  | { t: "line" | "arrow"; x: number; y: number; x2: number; y2: number; c: number; text: string }
  | { t: "img"; x: number; y: number; w: number; h: number; src: string; /** the words on it, when it is a page of a file: what Milo reads */ text?: string }
  | { /** something longer: a piece of a chat or a note */ t: "doc"; x: number; y: number; w: number; h: number; title: string; text: string }
  | { /** where a quiz, a set of cards or a round of teaching sits */ t: "card"; x: number; y: number; w: number; item: string }
  | { t: "plot"; x: number; y: number; w: number; h: number; title: string; xl: string; yl: string; lines: { label: string; p: string }[] }
  | { /** never drawn: what was right in a quiz, once everyone answered. Only counts when it is Milo's. */ t: "marks"; x: number; y: number; item: string; /** the right option of each question, from 0, or -1 */ right: number[]; /** what each question was about */ topics: string[] }
  | { /** where the other one is right now */ t: "ptr"; x: number; y: number };
/** Milo's own marks on a shape he made: which of the two Milos, his place in the order, and which answer it belongs to. */
export type MiloMark = { a: 0 | 1; n: number; batch: string };
export type Placed = { id: string; by: string; milo: boolean; data: Shape & Partial<{ m: MiloMark }> };
export type Area = { x: number; y: number; w: number; h: number };
export const INKS = 6; // colors: 0 white, 1 purple, 2 yellow, 3 green, 4 pink, 5 blue
export const IMG_MAX = 400_000;

const num = (v: unknown, lo = -200_000, hi = 200_000) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 10) / 10 : null);
const words = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
const POINTS = /^(-?\d{1,6}(\.\d)?,-?\d{1,6}(\.\d)?)( -?\d{1,6}(\.\d)?,-?\d{1,6}(\.\d)?)*$/;
/** Whatever arrived, as one of the shapes above, or null. A friend's app can send anything: only this gets on the screen. */
export function cleanShape(v: unknown): Shape | null {
  const o = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const x = num(o.x), y = num(o.y);
  if (x === null || y === null) return null;
  const c = Math.round(num(o.c, 0, INKS - 1) ?? 0), w = num(o.w, 8, 4000), h = num(o.h, 8, 4000);
  switch (o.t) {
    case "ink": {
      const p = words(o.p, 60_000), tool = o.tool === "marker" || o.tool === "highlighter" ? o.tool : "pen";
      return POINTS.test(p) ? { t: "ink", tool, x, y, c, w: num(o.w, 1, 60) ?? 3, p } : null;
    }
    case "text":
      return words(o.text, 6000).trim() ? { t: "text", x, y, w: w ?? 320, c, s: num(o.s, 10, 96) ?? 20, text: words(o.text, 6000) } : null;
    case "note":
      return { t: "note", x, y, w: w ?? 200, h: h ?? 140, c, text: words(o.text, 3000) };
    case "rect":
    case "oval":
      return w && h ? { t: o.t, x, y, w, h, c, text: words(o.text, 1000) } : null;
    case "line":
    case "arrow": {
      const x2 = num(o.x2), y2 = num(o.y2);
      return x2 === null || y2 === null ? null : { t: o.t, x, y, x2, y2, c, text: words(o.text, 200) };
    }
    case "img": {
      const src = words(o.src, IMG_MAX);
      return w && h && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src) && String(o.src).length <= IMG_MAX ? { t: "img", x, y, w, h, src, ...(words(o.text, 6000).trim() ? { text: words(o.text, 6000) } : {}) } : null;
    }
    case "doc":
      return words(o.text, 20_000).trim() ? { t: "doc", x, y, w: w ?? 420, h: h ?? 300, title: words(o.title, 200), text: words(o.text, 20_000) } : null;
    case "card":
      return /^[0-9a-f-]{36}$/i.test(words(o.item, 40)) ? { t: "card", x, y, w: w ?? 440, item: words(o.item, 40) } : null;
    case "plot": {
      const lines = (Array.isArray(o.lines) ? o.lines : []).slice(0, 4).map((l) => ({ label: words((l as { label?: unknown })?.label, 60), p: words((l as { p?: unknown })?.p, 4000) })).filter((l) => POINTS.test(l.p));
      return w && h && lines.length ? { t: "plot", x, y, w, h, title: words(o.title, 120), xl: words(o.xl, 60), yl: words(o.yl, 60), lines } : null;
    }
    case "marks": {
      const right = (Array.isArray(o.right) ? o.right : []).slice(0, 12).map((n) => (Number.isInteger(n) && (n as number) >= 0 && (n as number) < 8 ? (n as number) : -1));
      return /^[0-9a-f-]{36}$/i.test(words(o.item, 40)) && right.length ? { t: "marks", x, y, item: words(o.item, 40), right, topics: right.map((_, i) => words((Array.isArray(o.topics) ? o.topics : [])[i], 80).replace(/\s+/g, " ").trim()) } : null;
    }
    case "ptr":
      return { t: "ptr", x, y };
  }
  return null;
}
/** Milo's mark on a shape, when the server says the shape is his. */
export function markOfMilo(v: unknown): MiloMark | null {
  const m = (v as { m?: Record<string, unknown> } | null)?.m;
  return m && typeof m === "object" ? { a: m.a === 1 ? 1 : 0, n: Math.round(num(m.n, 0, 99) ?? 0), batch: words(m.batch, 40) } : null;
}
export const pointsOf = (p: string): [number, number][] => p.split(" ").map((s) => s.split(",").map(Number) as [number, number]);

/** How tall words are when they are this wide. A guess, on the safe side. */
export function textHeight(text: string, size: number, w: number): number {
  const per = Math.max(4, Math.floor(w / (size * 0.53)));
  return Math.ceil(text.replace(/\$/g, "").split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / per)), 0) * size * 1.45 + 6);
}
const longest = (text: string, size: number) => Math.max(...text.replace(/\$/g, "").split("\n").map((l) => l.length)) * size * 0.56 + 14;
export function boundsOf(s: Shape): Area {
  if (s.t === "ink") {
    let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of pointsOf(s.p)) (a = Math.min(a, x)), (b = Math.min(b, y)), (c = Math.max(c, x)), (d = Math.max(d, y));
    return { x: s.x + a - s.w / 2, y: s.y + b - s.w / 2, w: c - a + s.w, h: d - b + s.w };
  }
  if (s.t === "line" || s.t === "arrow") return { x: Math.min(s.x, s.x2), y: Math.min(s.y, s.y2), w: Math.abs(s.x2 - s.x), h: Math.abs(s.y2 - s.y) };
  if (s.t === "text") return { x: s.x, y: s.y, w: s.w, h: textHeight(s.text, s.s, s.w) };
  if (s.t === "note") return { x: s.x, y: s.y, w: s.w, h: Math.max(s.h, textHeight(s.text, 17, s.w - 28) + 30) };
  if (s.t === "card") return { x: s.x, y: s.y, w: s.w, h: 420 };
  if (s.t === "ptr" || s.t === "marks") return { x: s.x, y: s.y, w: 0, h: 0 };
  const r = s as Area;
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}
export const over = (a: Area, b: Area, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
/** A free spot for something this big: in what they are looking at if there is one, else just below what is there. */
export function freeSpot(size: { w: number; h: number }, taken: Area[], view: Area): { x: number; y: number } {
  const fits = (x: number, y: number) => !taken.some((t) => over({ x, y, ...size }, t, 28));
  for (let y = view.y + 90; y + size.h <= view.y + view.h - 110; y += 40) for (let x = view.x + 40; x + size.w <= view.x + view.w - 40; x += 40) if (fits(x, y)) return { x, y };
  const x = Math.round(view.x + Math.max(40, (view.w - size.w) / 2));
  let y = view.y + 90;
  for (let i = 0; i < 400 && !fits(x, y); i++) y = Math.max(...taken.filter((t) => over({ x, y, ...size }, t, 28)).map((t) => t.y + t.h)) + 40;
  return { x, y };
}

// ---------- what Milo reads ----------
const see = (b: Placed[]) => b.filter((p) => p.data.t !== "ptr" && p.data.t !== "marks");
/** Short names for what is on the screen, so he can point at one: s1, s2, ... in the order given. */
export const shortIds = (b: Placed[]): Map<string, Placed> => new Map(see(b).filter((p) => p.data.t !== "ink").slice(-120).map((p, i) => [`s${i + 1}`, p]));
/** The screen in words. What they drew by hand can't be said in words: that is in the picture that goes along. */
export function boardWords(b: Placed[]): { id: string; by: string; kind: string; text: string }[] {
  const out = [...shortIds(b)].map(([id, { by, data: s }]) => ({
    id,
    by,
    kind: { text: "text", note: "sticky note", rect: "box", oval: "circle", line: "line", arrow: "arrow", img: "picture", doc: "something from their own notes or chats", card: "an activity", plot: "graph", ink: "", ptr: "", marks: "" }[s.t],
    text: s.t === "plot" ? `${s.title} (${s.xl} by ${s.yl})` : s.t === "doc" ? `${s.title}\n${s.text}` : s.t === "card" ? `activity ${s.item}` : "text" in s ? s.text ?? "" : "",
  }));
  const ink = see(b).filter((p) => p.data.t === "ink").length;
  return ink ? [...out, { id: "", by: "", kind: "drawing", text: `${ink} hand-drawn strokes (see the picture)` }] : out;
}

// ---------- what Milo shows ----------
export const BOARD_TOOL = {
  name: "board",
  description: "Show something on the open screen both students are looking at. Positions are worked out for you: never give any. Things appear one after another, in the order you list them, so list them in the order you would teach them.",
  input_schema: {
    type: "object",
    properties: {
      say: { type: "string", description: "What you say to them, 1 to 3 short lines. Don't repeat what is on the screen." },
      show: {
        type: "array",
        description: "Up to 12 things. Empty when talking is enough.",
        items: {
          type: "object",
          properties: {
            who: { type: "string", enum: ["a", "b"], description: "Which Milo puts it up: a is the first student's, b is the second's. Leave it out unless both Milos are teaching." },
            do: { type: "string", enum: ["title", "write", "note", "boxes", "plot", "mark"] },
            text: { type: "string", description: "title: up to 8 words. write: one step or idea, up to 3 short lines, math in $...$. note: a sticky note, a question or a small thing for one student to do, starting with their name. mark: a few words next to the mark, or empty." },
            boxes: { type: "array", description: "boxes: a small diagram. Up to 9 boxes on a grid.", items: { type: "object", properties: { id: { type: "string" }, text: { type: "string", description: "Up to 8 words" }, col: { type: "integer", description: "0 to 3" }, row: { type: "integer", description: "0 to 4" } }, required: ["id", "text", "col", "row"] } },
            arrows: { type: "array", items: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, text: { type: "string" } }, required: ["from", "to"] } },
            lines: { type: "array", description: "plot: up to 4 lines, each with 2 to 60 points you worked out.", items: { type: "object", properties: { label: { type: "string" }, points: { type: "array", items: { type: "array", items: { type: "number" } } } }, required: ["points"] } },
            xl: { type: "string", description: "plot: what the x axis is" },
            yl: { type: "string", description: "plot: what the y axis is" },
            on: { type: "string", description: "mark: the id of what is on the screen already, like s3" },
            how: { type: "string", enum: ["circle", "underline", "check", "look"], description: "mark: check when it is right, look when it needs another look" },
          },
          required: ["do"],
        },
      },
    },
    required: ["say", "show"],
  },
} as const;
/** Only when a quiz is over: which option was right, so each student can see it on the quiz and send what they missed to their own study plan. */
const MARKS = {
  type: "array",
  description: "For the quiz they just finished: one for EVERY question, in order. Work each one out yourself first.",
  items: { type: "object", properties: { right: { type: "integer", description: "The right option, counted from 1. 0 when none is right or you are not sure." }, topic: { type: "string", description: "What it tests, 2 to 5 words, the way a course outline would name it" } }, required: ["right", "topic"] },
} as const;
export const boardTool = (marks: boolean) => (marks ? { ...BOARD_TOOL, input_schema: { ...BOARD_TOOL.input_schema, properties: { ...BOARD_TOOL.input_schema.properties, marks: MARKS }, required: ["say", "show", "marks"] } } : BOARD_TOOL);

type Op = Record<string, unknown>;
type Block = { w: number; h: number; make: (x: number, y: number) => Shape[]; a: 0 | 1 };
const COL = 460, GAP = 20;
const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const colorOf = (a: 0 | 1) => (a ? 5 : 1); // each Milo has his own color

function blockOf(o: Op, a: 0 | 1): Block | null {
  const text = str(o.text, 900);
  const words1 = (s: number, max: number, c: number): Block => {
    const w = Math.round(Math.min(max, Math.max(120, longest(text, s)))), h = textHeight(text, s, w);
    return { w, h, a, make: (x, y) => [{ t: "text", x, y, w, c, s, text }] };
  };
  switch (o.do) {
    case "title":
      return text ? words1(30, COL, colorOf(a)) : null;
    case "write":
      return text ? words1(20, COL, 0) : null;
    case "note": {
      const h = Math.max(110, textHeight(text, 17, 212) + 34);
      return text ? { w: 240, h, a, make: (x, y) => [{ t: "note", x, y, w: 240, h, c: a ? 5 : 2, text }] } : null;
    }
    case "boxes": {
      const seen = new Set<string>();
      const boxes = (Array.isArray(o.boxes) ? (o.boxes as Op[]) : [])
        .slice(0, 9)
        .map((b) => ({ id: str(b?.id, 30), text: str(b?.text, 90), col: Math.round(num(b?.col, 0, 3) ?? 0), row: Math.round(num(b?.row, 0, 4) ?? 0) }))
        .filter((b) => {
          while (seen.has(`${b.col},${b.row}`) && b.row < 9) b.row++; // two in one place: the second goes under it
          return b.text && !!seen.add(`${b.col},${b.row}`);
        });
      if (!boxes.length) return null;
      const W = 168, H = 72, DX = 228, DY = 120, at = (b: { col: number; row: number }) => [b.col * DX, b.row * DY];
      const c0 = Math.min(...boxes.map((b) => b.col)), r0 = Math.min(...boxes.map((b) => b.row));
      for (const b of boxes) (b.col -= c0), (b.row -= r0);
      const arrows = (Array.isArray(o.arrows) ? (o.arrows as Op[]) : []).slice(0, 14).flatMap((r) => {
        const f = boxes.find((b) => b.id === str(r?.from, 30)), t = boxes.find((b) => b.id === str(r?.to, 30));
        return f && t && f !== t ? [{ f, t, text: str(r?.text, 40) }] : [];
      });
      return {
        w: Math.max(...boxes.map((b) => b.col)) * DX + W,
        h: Math.max(...boxes.map((b) => b.row)) * DY + H,
        a,
        make: (x, y) => [
          ...boxes.map((b): Shape => ({ t: "rect", x: x + at(b)[0], y: y + at(b)[1], w: W, h: H, c: colorOf(a), text: b.text })),
          ...arrows.map(({ f, t, text: l }): Shape => {
            const dx = t.col - f.col, dy = t.row - f.row, side = Math.abs(dx) >= Math.abs(dy);
            const [fx, fy] = at(f), [tx, ty] = at(t);
            return side
              ? { t: "arrow", x: x + fx + (dx > 0 ? W + 4 : -4), y: y + fy + H / 2, x2: x + tx + (dx > 0 ? -6 : W + 6), y2: y + ty + H / 2, c: 0, text: l }
              : { t: "arrow", x: x + fx + W / 2, y: y + fy + (dy > 0 ? H + 4 : -4), x2: x + tx + W / 2, y2: y + ty + (dy > 0 ? -6 : H + 6), c: 0, text: l };
          }),
        ],
      };
    }
    case "plot": {
      const lines = (Array.isArray(o.lines) ? (o.lines as Op[]) : []).slice(0, 4).flatMap((l) => {
        const p = (Array.isArray(l?.points) ? (l.points as unknown[]) : []).slice(0, 60).flatMap((q) => {
          const [px, py] = Array.isArray(q) ? [num(q[0], -99_999, 99_999), num(q[1], -99_999, 99_999)] : [null, null];
          return px === null || py === null ? [] : [`${px},${py}`];
        });
        return p.length > 1 ? [{ label: str(l?.label, 40), p: p.join(" ") }] : [];
      });
      return lines.length ? { w: 400, h: 280, a, make: (x, y) => [{ t: "plot", x, y, w: 400, h: 280, title: text.slice(0, 80), xl: str(o.xl, 40), yl: str(o.yl, 40), lines }] } : null;
    }
  }
  return null;
}
/** Milo's answer (the AI's reply) as what he says and what goes on the screen, placed. `me`: whose Milo was asked. */
export function fromMilo(content: unknown, board: Placed[], o: { view: Area; batch: string; me: 0 | 1; both: boolean; /** the quiz that is over */ over?: string }): { say: string; shapes: { id: string; data: Shape & { m: MiloMark } }[] } {
  const parts = Array.isArray(content) ? (content as { type?: string; name?: string; text?: string; input?: Op }[]) : [];
  const input = parts.find((b) => b?.type === "tool_use" && b.name === BOARD_TOOL.name)?.input ?? {};
  const spoken = parts.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n").trim();
  const ids = shortIds(board), ops = (Array.isArray(input.show) ? (input.show as Op[]) : []).slice(0, 12);
  const steps: { a: 0 | 1; block?: Block; shapes?: Shape[] }[] = [];
  for (const op of ops) {
    const a: 0 | 1 = o.both ? (op?.who === "b" ? 1 : op?.who === "a" ? 0 : o.me) : o.me;
    if (op?.do === "mark") {
      const on = ids.get(str(op.on, 8))?.data;
      if (!on) continue;
      const b = boundsOf(on), text = str(op.text, 160), how = op.how, c = how === "check" ? 3 : how === "look" ? 2 : colorOf(a);
      const shapes: Shape[] = how === "underline" ? [{ t: "line", x: b.x, y: b.y + b.h + 5, x2: b.x + b.w, y2: b.y + b.h + 5, c, text: "" }] : how === "check" ? [{ t: "text", x: b.x + b.w + 8, y: b.y, w: 40, c, s: 30, text: "✓" }] : [{ t: "oval", x: b.x - 16, y: b.y - 14, w: b.w + 32, h: b.h + 28, c, text: "" }];
      if (text) shapes.push({ t: "text", x: b.x + b.w + (how === "check" ? 44 : 26), y: b.y + 4, w: 220, c, s: 17, text });
      steps.push({ a, shapes });
    } else {
      const block = op ? blockOf(op, a) : null;
      if (block) steps.push({ a, block });
    }
  }
  // everything new goes together, in one or two columns, in a spot where nothing is
  const blocks = steps.filter((s) => s.block).map((s) => s.block!);
  const most = Math.max(o.view.h - 230, 420), at = new Map<Block, [number, number]>();
  let x = 0, y = 0, wide = 0, full = 0;
  for (const b of blocks) {
    if (y && y + b.h > most) (x += wide + 48), (y = 0), (wide = 0);
    at.set(b, [x, y]);
    (y += b.h + GAP), (wide = Math.max(wide, b.w)), (full = Math.max(full, y - GAP));
  }
  const spot = blocks.length ? freeSpot({ w: x + wide, h: full }, see(board).map((p) => boundsOf(p.data)), o.view) : { x: 0, y: 0 };
  let k = 0;
  const shapes = steps.flatMap((s, n) => (s.shapes ?? s.block!.make(spot.x + at.get(s.block!)![0], spot.y + at.get(s.block!)![1])).map((data) => ({ id: `m-${o.batch}-${k++}`, data: { ...data, m: { a: s.a, n, batch: o.batch } } })));
  const graded = o.over && Array.isArray(input.marks) ? cleanShape({ t: "marks", x: 0, y: 0, item: o.over, right: (input.marks as Op[]).map((q) => Number(q?.right) - 1), topics: (input.marks as Op[]).map((q) => str(q?.topic, 80)) }) : null;
  if (graded) shapes.push({ id: `m-${o.batch}-marks`, data: { ...graded, m: { a: 0, n: 0, batch: o.batch } } });
  return { say: str(input.say, 1200) || spoken, shapes };
}

// ---------- ready-made starts: nothing to set up, just write on it ----------
export const STARTS = ["Number line", "Graph axes", "T-chart", "Compare two", "Timeline", "Mind map"] as const;
export type Start = (typeof STARTS)[number];
export function startShapes(k: Start, x: number, y: number): Shape[] {
  const line = (x1: number, y1: number, x2: number, y2: number, t: "line" | "arrow" = "line"): Shape => ({ t, x: x + x1, y: y + y1, x2: x + x2, y2: y + y2, c: 0, text: "" });
  const say = (dx: number, dy: number, text: string, w = 160, s = 18): Shape => ({ t: "text", x: x + dx, y: y + dy, w, c: 0, s, text });
  const box = (dx: number, dy: number, w: number, h: number, text = "", c = 1, t: "rect" | "oval" = "rect"): Shape => ({ t, x: x + dx, y: y + dy, w, h, c, text });
  switch (k) {
    case "Number line":
      return [line(0, 40, 660, 40, "arrow"), ...Array.from({ length: 11 }, (_, i) => [line(30 + i * 60, 30, 30 + i * 60, 50), say(18 + i * 60, 56, String(i - 5), 40, 16)]).flat()];
    case "Graph axes":
      return [line(0, 200, 420, 200, "arrow"), line(210, 400, 210, 0, "arrow"), say(426, 188, "x", 30), say(222, -8, "y", 30), ...Array.from({ length: 9 }, (_, i) => (i === 4 ? [] : [line(50 + i * 40, 195, 50 + i * 40, 205), line(205, 40 + i * 40, 215, 40 + i * 40)])).flat()];
    case "T-chart":
      return [say(60, 0, "Left"), say(300, 0, "Right"), line(0, 40, 480, 40), line(240, 0, 240, 340)];
    case "Compare two":
      return [box(0, 40, 340, 260, "", 1, "oval"), box(220, 40, 340, 260, "", 5, "oval"), say(80, 0, "First"), say(420, 0, "Second"), say(248, 150, "Both", 80)];
    case "Timeline":
      return [line(0, 90, 760, 90, "arrow"), ...Array.from({ length: 4 }, (_, i) => [line(80 + i * 180, 80, 80 + i * 180, 100), box(i * 180 + 10, i % 2 ? 120 : 0, 140, 56)]).flat()];
    case "Mind map":
      return [box(220, 130, 200, 80, "Main idea", 1, "oval"), ...([[0, 0, 160, 54, 250, 142], [480, 0, 480, 54, 392, 142], [0, 260, 160, 286, 250, 200], [480, 260, 480, 286, 392, 200]] as const).flatMap(([bx, by, ax, ay, cx, cy]) => [box(bx, by, 160, 60, "", 5), line(cx, cy, ax, ay)])];
  }
}
