// Where everything on a slide goes. One layout for the picture in the chat, the PowerPoint and the PDF, so they never disagree
// (the usual complaint about slides from an AI: "the preview looks great, the file is broken"). Everything is a real shape, a
// real table and a real chart, in inches, with letters sized here so nothing runs off. Pure (tests/deckLayout.test.ts).
import { bare, runs, type Chart, type Deck, type Run, type Slide, type ThemeName } from "./docShape";

export type Theme = { bg: string; ink: string; soft: string; accent: string; second: string; panel: string; dark: string; onDark: string; softDark: string; head: "Georgia" | "Arial" | "Trebuchet MS"; colors: string[] };
/** Fonts every Mac, every PC and Google Slides have. */
export const THEME: Record<ThemeName, Theme> = {
  ink: { bg: "FFFFFF", ink: "14213D", soft: "4A5670", accent: "B4530A", second: "1D4E89", panel: "F1F4F9", dark: "14213D", onDark: "FFFFFF", softDark: "C3CCDE", head: "Georgia", colors: ["1D4E89", "E07A1F", "5B8E7D", "9A3B3B"] },
  purple: { bg: "FFFFFF", ink: "2A1452", soft: "5A4C78", accent: "6B3FA0", second: "4D1979", panel: "F5F1FB", dark: "331063", onDark: "FFFFFF", softDark: "D9CBEF", head: "Georgia", colors: ["6B3FA0", "C58B1B", "3C7A89", "B5476B"] },
  forest: { bg: "FBFAF5", ink: "1F2D22", soft: "4C5B4F", accent: "2F6B3F", second: "8A5A19", panel: "EDF1E6", dark: "1E3A29", onDark: "FBFAF5", softDark: "C6D6C5", head: "Georgia", colors: ["2F6B3F", "C08A2B", "557C93", "A24B32"] },
  clay: { bg: "FFFBF6", ink: "33201A", soft: "6A5048", accent: "A8431F", second: "6B4A2B", panel: "F8EBDF", dark: "4A2016", onDark: "FFF7EF", softDark: "EBCDBB", head: "Trebuchet MS", colors: ["C4552D", "2F6F73", "D9A441", "6B4A2B"] },
  ocean: { bg: "FFFFFF", ink: "0B2B36", soft: "41606B", accent: "0B7285", second: "14506B", panel: "E9F4F6", dark: "0A3644", onDark: "FFFFFF", softDark: "B9D9E0", head: "Arial", colors: ["0B7285", "E8833A", "5C7CFA", "7A8B2E"] },
  rose: { bg: "FFFFFF", ink: "3A1525", soft: "6E4A59", accent: "A61E4D", second: "7A2E5D", panel: "FCEFF3", dark: "4A132B", onDark: "FFFFFF", softDark: "EFC4D2", head: "Trebuchet MS", colors: ["C2255C", "4C6EF5", "E8A33A", "2B8A6E"] },
  slate: { bg: "FFFFFF", ink: "1C1F24", soft: "565C66", accent: "3B5BDB", second: "343A46", panel: "F1F3F5", dark: "1C1F24", onDark: "FFFFFF", softDark: "C2C7D0", head: "Arial", colors: ["3B5BDB", "F08C00", "2B8A3E", "C2255C"] },
  sun: { bg: "FFFDF5", ink: "2E2503", soft: "62562B", accent: "8A5A00", second: "7A3E00", panel: "FFF3CC", dark: "3D3000", onDark: "FFFBEA", softDark: "EADFAF", head: "Trebuchet MS", colors: ["B7791F", "2C5282", "9B2C2C", "4A7C2A"] },
};
export const BODY = "Arial";

type Box = { x: number; y: number; w: number; h: number };
/** some words, and where they live when that isn't the whole line */
export type Bit = Run & { path?: string };
export type Para = { runs: Bit[]; bullet?: boolean | number; color?: string; bold?: boolean; size?: number; gap?: number; /** where these words live in the deck, so they can be typed over */ path?: string };
export type Shape =
  | ({ k: "rect"; fill: string; round?: number } & Box)
  | ({ k: "oval"; fill: string; round?: number } & Box)
  | ({ k: "line"; color: string; width: number; arrow?: true } & Box)
  | ({ k: "text"; paras: Para[]; size: number; color: string; font: string; bold?: boolean; align?: "left" | "center" | "right"; valign?: "top" | "middle" | "bottom"; title?: true } & Box)
  | ({ k: "table"; rows: string[][]; size: number; widths: number[]; path: string; /** over and under the words in a row, in inches */ pad: number } & Box)
  | ({ k: "chart"; chart: Chart; size: number } & Box)
  | ({ k: "pic"; src: string; pad: true } & Box);
export type Laid = { bg: string; dark: boolean; shapes: Shape[]; notes: string; /** more is written on it than fits: all of it is in the notes */ cut?: true };
export type Size = { w: number; h: number };
export const sizeOf = (d: Pick<Deck, "kind">): Size => (d.kind === "poster" ? { w: 48, h: 36 } : d.kind === "flyer" ? { w: 8.5, h: 11 } : { w: 13.333, h: 7.5 });

// ---------- how wide words are ----------
// Arial's own widths, in thousandths of the letter size, from space to ~.
const WIDE = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const fontFactor = (font: string, bold: boolean) => (font === "Georgia" ? 1.07 : font === "Trebuchet MS" ? 1.0 : 1) * (bold ? 1.1 : 1);
/** The width of some words in inches at a size in points. */
export function widthOf(s: string, size: number, font = BODY, bold = false): number {
  let n = 0;
  for (const c of s) { const k = c.codePointAt(0)! - 32; n += k >= 0 && k < WIDE.length ? WIDE[k] : k > 0x2000 ? 1000 : 600; }
  return (n / 1000) * (size / 72) * fontFactor(font, bold);
}
/** How many lines words take in a box this wide. A word longer than the box is broken, as PowerPoint does. */
export function linesOf(s: string, w: number, size: number, font = BODY, bold = false): number {
  let lines = 0;
  for (const part of s.split("\n")) {
    let at = 0;
    lines++;
    for (const word of part.split(/\s+/).filter(Boolean)) {
      const wide = widthOf(word, size, font, bold), space = at ? widthOf(" ", size, font, bold) : 0;
      if (at + space + wide <= w) at += space + wide;
      else if (wide <= w) (lines++, (at = wide));
      else { const over = Math.ceil((wide + (at ? at + space : 0)) / w); lines += Math.max(0, over - 1); at = wide % w; }
    }
  }
  return lines;
}
const LEAD = 1.2, INDENT = 1.25;
export function heightOf(paras: Para[], w: number, size: number, font: string, bold = false): number {
  return paras.reduce((h, p, i) => {
    const s = (p.size ?? 1) * size, in_ = p.bullet !== undefined && p.bullet !== false ? (s / 72) * INDENT : 0;
    return h + (linesOf(p.runs.map((r) => r.text).join(""), w - in_, s, font, !!(p.bold ?? bold)) * s * LEAD) / 72 + (i ? ((p.gap ?? 0.5) * size) / 72 : 0);
  }, 0);
}
/** The biggest letters that fit, between two sizes. */
export function fit(paras: Para[], box: Box, max: number, min: number, font = BODY, bold = false): number {
  for (let s = max; s > min; s -= s > 60 ? 4 : 1) if (heightOf(paras, box.w * 0.97, s, font, bold) <= box.h) return s;
  return min;
}
/** "**Head** text", each part still its own spot. */
const HT = (x: { head?: string; text: string }, at: string, o: Omit<Para, "runs"> = {}, colon = ""): Para => (x.head ? { runs: [...runs(x.head).map((r) => ({ ...r, b: true as const, path: `${at}.head` })), { text: `${colon} ` }, ...runs(x.text).map((r) => ({ ...r, path: `${at}.text` }))], ...o } : P(x.text, { ...o, path: `${at}.text` }));
const P = (text: string, o: Omit<Para, "runs"> = {}): Para => ({ runs: runs(text), ...o });

/** Words cut at a word, when even the smallest letters don't fit. What is cut is in the notes. */
let lost = false; // (something was cut on the slide being laid out)
function clip(paras: Para[], box: Box, size: number, font: string, bold = false): Para[] {
  if (heightOf(paras, box.w * 0.97, size, font, bold) <= box.h) return paras;
  const l = paras.map((p) => ({ ...p }));
  lost = true;
  while (l.length > 1 && heightOf(l, box.w * 0.97, size, font, bold) > box.h) {
    const last = l.at(-1)!, words = last.runs.map((r) => r.text).join("").split(" ");
    if (words.length > 6) (delete last.path), last.runs = [{ text: `${words.slice(0, Math.floor(words.length * 0.7)).join(" ").replace(/[,;:.…]+$/, "")}…` }];
    else l.pop();
  }
  if (l.length === 1) {
    let words = l[0].runs.map((r) => r.text).join("").split(" ");
    while (words.length > 3 && heightOf(l, box.w * 0.97, size, font, bold) > box.h) (words = words.slice(0, Math.floor(words.length * 0.85))), (delete l[0].path), (l[0].runs = [{ text: `${words.join(" ").replace(/[,;:.…]+$/, "")}…` }]);
  }
  return l;
}
type TextOpts = { max: number; min: number; color: string; font?: string; bold?: boolean; align?: "left" | "center" | "right"; valign?: "top" | "middle" | "bottom"; title?: true };
function text(paras: Para[], box: Box, o: TextOpts): Shape {
  const font = o.font ?? BODY, size = fit(paras, box, o.max, o.min, font, o.bold);
  return { k: "text", ...box, paras: clip(paras, box, size, font, o.bold), size, color: o.color, font, ...(o.bold ? { bold: true } : {}), ...(o.align ? { align: o.align } : {}), ...(o.valign ? { valign: o.valign } : {}), ...(o.title ? { title: true as const } : {}) };
}
const M = 0.75; // the margin
/** Georgia's numbers hang below the line: a big number, a year or a step is set in the plain letters. */
const forNumbers = (font: string): string => (font === "Georgia" ? BODY : font);
/** Few words on a slide sit further apart, instead of huddling at the top. */
function airy(paras: Para[], box: Box, size: number, font: string, most = 1.15): Para[] {
  const slack = box.h - heightOf(paras, box.w * 0.97, size, font), n = paras.length - 1;
  if (n < 1 || slack <= 0) return paras;
  const more = Math.min(most - (paras[1].gap ?? 0.5), (slack * 0.55 * 72) / n / size);
  return more > 0 ? paras.map((p) => ({ ...p, gap: (p.gap ?? 0.5) + more })) : paras;
}

function heading(s: Slide, t: Theme, at: string): { shapes: Shape[]; top: number } {
  if (!s.title) return { shapes: [], top: M };
  const box = { x: M, y: 0.55, w: 13.333 - 2 * M, h: 1.15 }, sh = text([P(s.title, { path: `${at}.title` })], box, { max: 34, min: 22, color: t.ink, font: t.head, bold: true, valign: "top", title: true });
  const used = heightOf((sh as Extract<Shape, { k: "text" }>).paras, box.w * 0.97, (sh as Extract<Shape, { k: "text" }>).size, t.head, true);
  sh.h = Math.max(0.6, used + 0.08);
  return { shapes: [sh], top: box.y + sh.h + 0.4 };
}
/** Same-size words in several boxes: the size the fullest one needs. */
const same = (boxes: { paras: Para[]; box: Box }[], max: number, min: number, font = BODY, bold = false) => Math.min(...boxes.map((b) => fit(b.paras, b.box, max, min, font, bold)));

function points(s: Slide, t: Theme, at: string, area: Box, cards = false): Shape[] {
  const items = s.items ?? [], out: Shape[] = [];
  if (cards && items.every((i) => i.head && i.text) && [2, 3, 4, 6].includes(items.length)) {
    // the same thing as cards: two slides of points in a row don't look like one slide twice
    const cols = items.length === 4 ? 2 : Math.min(3, items.length), rows = Math.ceil(items.length / cols), gap = 0.32, w = (area.w - gap * (cols - 1)) / cols, h = Math.min(rows === 1 ? 3.4 : 2.35, (area.h - gap * (rows - 1)) / rows);
    const box = (k: number) => ({ x: area.x + (k % cols) * (w + gap), y: area.y + Math.floor(k / cols) * (h + gap) });
    const heads = items.map((i, k) => ({ paras: [P(i.head!, { path: `${at}.items.${k}.head` })], box: { x: box(k).x + 0.32, y: box(k).y + 0.26, w: w - 0.64, h: 0.62 } })), says = items.map((i, k) => ({ paras: [P(i.text, { path: `${at}.items.${k}.text` })], box: { x: box(k).x + 0.32, y: box(k).y + 0.96, w: w - 0.64, h: h - 1.18 } }));
    const hs = same(heads, 24, 13, t.head, true), ss = same(says, 22, 12);
    items.forEach((_, k) => out.push({ k: "rect", ...box(k), w, h, fill: k % 2 && rows === 1 ? mix(t.panel, t.colors[0], 0.07) : t.panel, round: 0.12 }, { k: "text", ...heads[k].box, paras: clip(heads[k].paras, heads[k].box, hs, t.head, true), size: hs, color: t.accent, font: t.head, bold: true, valign: "middle" }, { k: "text", ...says[k].box, paras: clip(says[k].paras, says[k].box, ss, BODY), size: ss, color: t.ink, font: BODY, valign: "top" }));
    return out;
  }
  if (items.some((i) => i.head)) {
    // a name on the left, what it means on the right, a hairline between: read at a glance from the back row
    const gap = 0.24, h = Math.min(1.45, (area.h - gap * (items.length - 1)) / items.length), left = area.w * 0.3;
    const heads = items.map((i, k) => ({ paras: [P(i.head ?? "", { path: `${at}.items.${k}.head` })], box: { x: area.x, y: area.y + k * (h + gap), w: left - 0.3, h } }));
    const says = items.map((i, k) => ({ paras: [P(i.text, { path: `${at}.items.${k}.text` })], box: { x: area.x + left, y: area.y + k * (h + gap), w: area.w - left, h } }));
    const hs = same(heads, 24, 14, t.head, true), ss = same(says, 22, 13);
    items.forEach((_, k) => {
      if (k) out.push({ k: "line", x: area.x, y: heads[k].box.y - gap / 2, w: area.w, h: 0, color: mix(t.soft, t.bg, 0.72), width: 0.75 });
      if (items[k].head) out.push({ k: "text", ...heads[k].box, paras: clip(heads[k].paras, heads[k].box, hs, t.head, true), size: hs, color: t.accent, font: t.head, bold: true, valign: "middle" });
      if (items[k].text) out.push({ k: "text", ...says[k].box, paras: clip(says[k].paras, says[k].box, ss, BODY), size: ss, color: t.ink, font: BODY, valign: "middle" });
    });
    return out;
  }
  if (items.length === 1) return [text([P(items[0].text, { path: `${at}.items.0.text` })], area, { max: 30, min: 14, color: t.ink, valign: "top" })];
  const l = items.map((i, k) => P(i.text, { bullet: true, path: `${at}.items.${k}.text`, gap: 0.7 })), sh = text(l, area, { max: 28, min: 14, color: t.ink, valign: "top" }) as Extract<Shape, { k: "text" }>;
  return [{ ...sh, paras: airy(sh.paras, area, sh.size, BODY) }];
}
const hex = (c: string) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));
export const mix = (a: string, b: string, k: number) => hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * k).toString(16).padStart(2, "0")).join("").toUpperCase();
export function contrast(a: string, b: string): number {
  const l = (c: string) => { const [r, g, b_] = hex(c).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b_; };
  const [x, y] = [l(a), l(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const takeaway = (s: Slide, t: Theme, at: string, box: Box): Shape[] => (s.take ? [text([P(s.take, { path: `${at}.take` })], box, { max: 20, min: 12, color: t.soft, valign: "middle" })] : []);

function tableShape(rows: string[][], box: Box, path: string, max = 16, min = 9, pad = 0.26): Shape[] {
  const cols = rows[0].length, need = rows[0].map((_, c) => Math.max(...rows.map((r) => Math.min(3.4, widthOf(bare(r[c]), 14, BODY, r === rows[0]) + 0.35)))), sum = need.reduce((a, b) => a + b, 0);
  const widths = need.map((n) => (n / sum) * box.w);
  let size = max;
  const tall = (s: number) => rows.reduce((h, r, i) => h + Math.max(...r.map((c, k) => linesOf(bare(c), widths[k] - 0.24, s, BODY, i === 0))) * ((s * LEAD) / 72) + pad, 0);
  while (size > min && tall(size) > box.h) size--;
  let l = rows;
  while (l.length > 2 && tall(size) > box.h) (l = l.slice(0, -1)), (lost = true);
  return cols ? [{ k: "table", x: box.x, y: box.y, w: box.w, h: Math.min(box.h, tall(size)), rows: l, size, widths, path, pad: pad / 2 }] : [];
}

/** One slide, laid out. Never a word lost: what doesn't fit is in the notes, and it says so. */
export function layoutSlide(d: Deck, index: number): Laid {
  lost = false;
  const l = lay(d, index);
  if (!lost) return l;
  const all = (onePage(d) ? d.slides : [d.slides[index]]).map((s) => [s.title, s.sub, ...(s.items ?? []).map((i) => `- ${i.head ? `${i.head}: ` : ""}${i.text}`), ...(s.cols ?? []).flatMap((c) => [c.head, ...c.points.map((p) => `- ${p}`)]), ...(s.rows ?? []).map((r) => r.join(" | ")), s.take, s.by].filter(Boolean).map((x) => bare(x!)).join("\n")).join("\n\n");
  return { ...l, notes: `${l.notes}${l.notes ? "\n\n" : ""}Everything written for this slide:\n${all}`, cut: true };
}
/** Which slides have more on them than fits, from 1. */
export const cutSlides = (d: Deck): number[] => (onePage(d) ? [0] : d.slides.map((_, i) => i)).filter((i) => layoutSlide(d, i).cut).map((i) => i + 1);
function lay(d: Deck, index: number): Laid {
  const s = d.slides[index], t = THEME[d.theme], at = `slides.${index}`;
  if (d.kind !== "slides") return poster(d, t);
  const W = 13.333, H = 7.5, notes = s.notes ?? "";
  const page = (): Shape => ({ k: "text", x: W - M - 1, y: H - 0.52, w: 1, h: 0.3, paras: [P(String(index + 1))], size: 11, color: t.soft, font: BODY, align: "right", valign: "middle" });
  if (s.kind === "title" || s.kind === "section") {
    const first = s.kind === "title", shapes: Shape[] = [];
    // a big quiet shape off the corner instead of the stripe every made-by-AI deck has
    shapes.push({ k: "oval", x: W - 4.6, y: first ? -2.2 : -2.9, w: 6.4, h: 6.4, fill: mix(t.dark, t.colors[0], 0.38) });
    if (first) shapes.push({ k: "oval", x: W - 2.3, y: 2.9, w: 1.7, h: 1.7, fill: mix(t.dark, t.colors[1], 0.75) });
    const box = { x: 0.95, y: first ? 1.7 : 2.1, w: 9.2, h: first ? 2.9 : 2.4 };
    shapes.push(text([P(s.title, { path: `${at}.title` })], box, { max: first ? 54 : 46, min: 26, color: t.onDark, font: t.head, bold: true, valign: "bottom", title: true }));
    if (s.sub) shapes.push(text([P(s.sub, { path: `${at}.sub` })], { x: 0.95, y: box.y + box.h + 0.2, w: 8.6, h: 0.95 }, { max: 22, min: 14, color: t.softDark, valign: "top" }));
    if (first && d.by) shapes.push(text([P(d.by, { path: "by" })], { x: 0.95, y: H - 1.15, w: 9, h: 0.45 }, { max: 15, min: 10, color: t.softDark, valign: "middle" }));
    return { bg: t.dark, dark: true, shapes, notes };
  }
  const { shapes, top } = heading(s, t, at), area: Box = { x: M, y: top, w: W - 2 * M, h: H - top - 0.8 };
  const items = s.items ?? [];
  if (s.kind === "compare" && s.cols) {
    const n = s.cols.length, gap = 0.4, w = (area.w - gap * (n - 1)) / n, inner = s.cols.map((c, i) => ({ head: { paras: [P(c.head, { path: `${at}.cols.${i}.head` })], box: { x: area.x + i * (w + gap) + 0.35, y: area.y + 0.28, w: w - 0.7, h: 0.75 } }, body: { paras: c.points.map((p, k) => P(p, { bullet: true, path: `${at}.cols.${i}.points.${k}` })), box: { x: area.x + i * (w + gap) + 0.35, y: area.y + 1.12, w: w - 0.7, h: area.h - 1.4 } } }));
    const hs = same(inner.map((x) => x.head), 26, 14, t.head, true), bs = same(inner.map((x) => x.body), 24, 12);
    // the panels end where the words do
    const full = Math.max(...inner.map((x) => { x.body.paras = airy(x.body.paras, { ...x.body.box, h: x.body.box.h * 0.8 }, bs, BODY, 0.95); return heightOf(x.body.paras, x.body.box.w * 0.97, bs, BODY); })), panel = Math.min(area.h, Math.max(2.6, full + 1.75));
    inner.forEach((x, i) => {
      const fill = i === 0 ? t.panel : mix(t.panel, t.colors[1], 0.13);
      shapes.push({ k: "rect", x: area.x + i * (w + gap), y: area.y, w, h: panel, fill, round: 0.12 });
      if (s.cols![i].head) shapes.push({ k: "text", ...x.head.box, paras: x.head.paras, size: hs, color: i % 2 ? t.second : t.accent, font: t.head, bold: true, valign: "middle" });
      if (x.body.paras.length) shapes.push({ k: "text", ...x.body.box, paras: clip(x.body.paras, x.body.box, bs, BODY), size: bs, color: t.ink, font: BODY, valign: "top" });
    });
  } else if (s.kind === "steps") {
    const n = items.length;
    if (n <= 5) {
      const w = area.w / n, d0 = 0.95, some = items.some((x) => x.head);
      const boxH = items.map((x) => ({ paras: [P(x.head ?? "")], box: { x: 0, y: 0, w: w - 0.3, h: 0.95 } })), hs = some ? same(boxH.filter((_, i) => items[i].head), 24, 13, t.head, true) : 0;
      const hh = some ? Math.max(...boxH.map((q) => heightOf(q.paras, q.box.w * 0.97, hs, t.head, true))) + 0.14 : 0, room = area.h - d0 - 0.3 - hh - 0.1;
      const boxS = items.map((x) => ({ paras: [P(x.text)], box: { x: 0, y: 0, w: w - 0.35, h: room } })), ss = same(boxS, 22, 12), sh = Math.min(room, Math.max(...boxS.map((q) => heightOf(q.paras, q.box.w * 0.97, ss, BODY))) + 0.1);
      const y = area.y + Math.max(0.1, (area.h - (d0 + 0.3 + hh + sh)) * 0.38);
      items.forEach((x, i) => {
        const left = area.x + i * w;
        if (i < n - 1) shapes.push({ k: "line", x: left + d0 + 0.14, y: y + d0 / 2, w: w - d0 - 0.28, h: 0, color: mix(t.accent, t.bg, 0.45), width: 2.25, arrow: true });
        shapes.push({ k: "oval", x: left, y, w: d0, h: d0, fill: t.dark }, { k: "text", x: left, y, w: d0, h: d0, paras: [P(String(i + 1))], size: 26, color: t.onDark, font: forNumbers(t.head), bold: true, align: "center", valign: "middle" });
        if (x.head) shapes.push({ k: "text", x: left, y: y + d0 + 0.3, w: w - 0.3, h: hh, paras: clip([P(x.head, { path: `${at}.items.${i}.head` })], { x: 0, y: 0, w: w - 0.3, h: 0.95 }, hs, t.head, true), size: hs, color: t.ink, font: t.head, bold: true, valign: "top" });
        if (x.text) shapes.push({ k: "text", x: left, y: y + d0 + 0.3 + hh, w: w - 0.35, h: sh, paras: clip([P(x.text, { path: `${at}.items.${i}.text` })], { x: 0, y: 0, w: w - 0.35, h: sh }, ss, BODY), size: ss, color: x.head ? t.soft : t.ink, font: BODY, valign: "top" });
      });
    } else shapes.push(text(items.map((x, i) => HT(x, `${at}.items.${i}`, { bullet: i + 1 })), area, { max: 22, min: 12, color: t.ink, valign: "top" }));
  } else if (s.kind === "timeline") {
    const n = items.length, down = n > 5, gap = 0.2;
    if (!down) {
      const w = area.w / n, nf = forNumbers(t.head), whens = items.map((x, i) => ({ paras: [P(x.head ?? "", { path: `${at}.items.${i}.head` })], box: { x: area.x + i * w, y: 0, w: w - 0.25, h: 0.85 } })), room = area.h - 1.6;
      const says = items.map((x, i) => ({ paras: [P(x.text, { path: `${at}.items.${i}.text` })], box: { x: area.x + i * w, y: 0, w: w - 0.35, h: room } })), ws = same(whens, 34, 13, nf, true), ss = same(says, 22, 12);
      const sh = Math.min(room, Math.max(...says.map((q) => heightOf(q.paras, q.box.w * 0.97, ss, BODY))) + 0.1), y = area.y + 0.95 + Math.max(0, (area.h - 1.5 - sh) * 0.36);
      shapes.push({ k: "line", x: area.x, y, w: area.w, h: 0, color: mix(t.accent, t.bg, 0.45), width: 3 });
      items.forEach((x, i) => {
        shapes.push({ k: "oval", x: area.x + i * w, y: y - 0.15, w: 0.3, h: 0.3, fill: t.accent });
        if (x.head) shapes.push({ k: "text", ...whens[i].box, y: y - 1.1, paras: whens[i].paras, size: ws, color: t.accent, font: nf, bold: true, valign: "bottom" });
        if (x.text) shapes.push({ k: "text", ...says[i].box, y: y + 0.42, h: sh, paras: clip(says[i].paras, { ...says[i].box, h: sh }, ss, BODY), size: ss, color: t.ink, font: BODY, valign: "top" });
      });
    } else {
      const h = (area.h - gap * (n - 1)) / n, whens = items.map((x, i) => ({ paras: [P(x.head ?? "", { path: `${at}.items.${i}.head` })], box: { x: area.x + 0.5, y: area.y + i * (h + gap), w: 2.3, h } })), says = items.map((x, i) => ({ paras: [P(x.text, { path: `${at}.items.${i}.text` })], box: { x: area.x + 3, y: area.y + i * (h + gap), w: area.w - 3, h } }));
      const nf = forNumbers(t.head), ws = same(whens, 20, 11, nf, true), ss = same(says, 19, 11);
      shapes.push({ k: "line", x: area.x + 0.12, y: area.y + h / 2, w: 0, h: area.h - h, color: mix(t.accent, t.bg, 0.45), width: 2.5 });
      items.forEach((x, i) => {
        shapes.push({ k: "oval", x: area.x, y: area.y + i * (h + gap) + h / 2 - 0.12, w: 0.24, h: 0.24, fill: t.accent });
        if (x.head) shapes.push({ k: "text", ...whens[i].box, paras: whens[i].paras, size: ws, color: t.accent, font: nf, bold: true, valign: "middle" });
        if (x.text) shapes.push({ k: "text", ...says[i].box, paras: clip(says[i].paras, says[i].box, ss, BODY), size: ss, color: t.ink, font: BODY, valign: "middle" });
      });
    }
  } else if (s.kind === "number" && s.number) {
    const box = { x: area.x, y: area.y + 0.1, w: 5.6, h: area.h - 0.4 };
    const nf = forNumbers(t.head);
    let size = 130;
    while (size > 40 && widthOf(s.number, size, nf, true) > box.w * 0.97) size -= 4; // (one line, always)
    shapes.push({ k: "text", ...box, paras: [P(s.number, { path: `${at}.number` })], size, color: t.accent, font: nf, bold: true, valign: "middle" });
    const say = [...(s.sub ? [P(s.sub, { path: `${at}.sub` })] : []), ...items.map((x, i) => P(x.text, { path: `${at}.items.${i}.text`, color: t.soft, size: 0.8 }))];
    if (say.length) shapes.push(text(say, { x: area.x + 6.1, y: area.y + 0.1, w: area.w - 6.1, h: area.h - 0.4 }, { max: 30, min: 13, color: t.ink, valign: "middle" }));
  } else if (s.kind === "quote") {
    if (items.length > (s.sub ? 0 : 1)) lost = true;
    shapes.push({ k: "rect", ...area, fill: t.panel, round: 0.12 });
    shapes.push(text([P(s.sub ?? items[0]?.text ?? "", { path: s.sub ? `${at}.sub` : `${at}.items.0.text` })], { x: area.x + 0.8, y: area.y + 0.5, w: area.w - 1.6, h: area.h - 1.7 }, { max: 32, min: 16, color: t.ink, font: t.head, valign: "middle" }));
    if (s.by) shapes.push(text([P(s.by, { path: `${at}.by` })], { x: area.x + 0.8, y: area.y + area.h - 1.05, w: area.w - 1.6, h: 0.6 }, { max: 18, min: 12, color: t.accent, bold: true, valign: "middle" }));
  } else if (s.kind === "chart" && s.chart) {
    const side = items.length > 0, w = side ? area.w * 0.62 : area.w, h = area.h - (s.take ? 0.75 : 0.1);
    const pie = s.chart.type === "pie", cw = pie ? Math.min(w, h * 1.75) : w;
    shapes.push({ k: "chart", x: area.x + (side ? 0 : (w - cw) / 2), y: area.y, w: cw, h, chart: s.chart, size: pie ? 17 : 14 });
    if (side) shapes.push(text(items.map((x, i) => HT(x, `${at}.items.${i}`, { bullet: true }, ":")), { x: area.x + w + 0.45, y: area.y + 0.1, w: area.w - w - 0.45, h: h - 0.2 }, { max: 22, min: 12, color: t.ink, valign: "middle" }));
    shapes.push(...takeaway(s, t, at, { x: area.x, y: area.y + h + 0.12, w: area.w, h: 0.6 }));
  } else if (s.kind === "table" && s.rows) {
    const tb = tableShape(s.rows, { ...area, h: area.h - (s.take ? 0.9 : 0) }, `${at}.rows`, 20), low = tb[0] ? tb[0].y + tb[0].h : area.y;
    shapes.push(...tb, ...takeaway(s, t, at, { x: area.x, y: low + 0.25, w: area.w, h: 0.6 }));
  } else if (s.kind === "picture" && s.src) {
    const side = items.length > 0 || (s.sub ?? "").length > 90, w = side ? area.w * 0.55 : area.w, h = area.h - (!side && (s.take || s.sub) ? 0.75 : 0);
    shapes.push({ k: "pic", x: area.x, y: area.y, w, h, src: s.src, pad: true });
    if (side) shapes.push(text(items.length ? items.map((x, i) => HT(x, `${at}.items.${i}`, { bullet: items.length > 1 }, ":")) : [P(s.sub!, { path: `${at}.sub` })], { x: area.x + w + 0.5, y: area.y, w: area.w - w - 0.5, h: area.h }, { max: 26, min: 12, color: t.ink, valign: "middle" }));
    else if (s.take || s.sub) shapes.push(text([P(s.take ?? s.sub!, { path: `${at}.${s.take ? "take" : "sub"}` })], { x: area.x, y: area.y + h + 0.1, w: area.w, h: 0.6 }, { max: 18, min: 12, color: t.soft, valign: "middle" }));
  } else if (s.kind === "sources") shapes.push(text(items.map((x, i) => HT(x, `${at}.items.${i}`, { gap: 0.6 })), area, { max: 18, min: 9, color: t.soft, valign: "top" }));
  else shapes.push(...points(s, t, at, area, d.slides.slice(0, index).filter((x) => x.kind === "points" && x.items?.some((i) => i.head)).length % 2 === 1));
  shapes.push(page());
  return { bg: t.bg, dark: false, shapes, notes };
}

/** A poster or a flyer: every part of it on one page. The first slide is the banner. */
function poster(d: Deck, t: Theme): Laid {
  const { w: W, h: H } = sizeOf(d), big = d.kind === "poster", u = big ? 1 : 0.2, shapes: Shape[] = [];
  const first = d.slides[0], rest = d.slides.map((s, i) => ({ s, i })).slice(first.kind === "title" ? 1 : 0);
  const top = big ? 6.2 : 3.3, m = big ? 1.4 : 0.6;
  shapes.push({ k: "rect", x: 0, y: 0, w: W, h: top, fill: t.dark });
  shapes.push(text([P(first.kind === "title" ? first.title : d.title, { path: first.kind === "title" ? "slides.0.title" : "title" })], { x: m, y: top * 0.12, w: W - 2 * m, h: top * 0.5 }, { max: big ? 116 : 50, min: big ? 56 : 24, color: t.onDark, font: t.head, bold: true, valign: "middle", title: true, align: big ? "left" : "center" }));
  const under = [...(first.kind === "title" && first.sub ? [P(first.sub, { path: "slides.0.sub" })] : []), ...(d.by ? [P(d.by, { path: "by" })] : [])];
  if (under.length) shapes.push(text(under, { x: m, y: top * 0.64, w: W - 2 * m, h: top * 0.28 }, { max: big ? 44 : 18, min: big ? 26 : 11, color: t.softDark, valign: "top", align: big ? "left" : "center" }));
  // the parts flow down the columns, each as tall as what is in it
  const cols = big ? 3 : 1, gap = big ? 1.1 : 0.35, w = (W - 2 * m - gap * (cols - 1)) / cols, y0 = top + (big ? 1.1 : 0.45), room = H - y0 - (big ? 1.1 : 0.5);
  const headOf = (size: number) => Math.round(size * (big ? 1.3 : 1.25));
  const weigh = (s: Slide, size: number) => {
    const headSize = headOf(size);
    const words = parasOf(s, "", t), body = words.length ? heightOf(words, (w - 0.4 * u) * 0.97, size, BODY) + 0.35 * u : 0;
    return (s.title ? heightOf([P(s.title)], w * 0.97, headSize, t.head, true) + 0.35 * u : 0) + body + (s.chart || s.src ? w * 0.56 : 0) + (s.rows ? ((tableShape(s.rows, { x: 0, y: 0, w, h: 99 }, "", size, size, 0.35 * u)[0]?.h ?? 0) + 0.3 * u) : 0) + 1.1 * u;
  };
  /** The parts in order, cut into columns so the tallest one is as short as it can be. */
  const place = (size: number) => {
    const hs = rest.map((r) => weigh(r.s, size)), n = hs.length, sum = [0];
    for (const h of hs) sum.push(sum.at(-1)! + h);
    let best: number[] = [n], low = Infinity;
    const cut = (from: number, left: number, cuts: number[], tall: number) => {
      if (tall >= low) return;
      if (left === 1) { const t = Math.max(tall, sum[n] - sum[from]); if (t < low) ((low = t), (best = [...cuts, n])); return; }
      for (let k = from + 1; k <= n - (left - 1); k++) cut(k, left - 1, [...cuts, k], Math.max(tall, sum[k] - sum[from]));
    };
    cut(0, Math.max(1, Math.min(cols, n)), [], 0);
    let col = 0;
    const l = rest.map((r, k) => { while (k >= best[col]) col++; const from = col ? best[col - 1] : 0; return { ...r, col, y: y0 + sum[k] - sum[from], h: hs[k] }; });
    return { l, ok: low <= room + 0.05 };
  };
  let size = big ? 60 : 30;
  const low = big ? 18 : 9;
  while (size > low && !place(size).ok) size--;
  const headSize = headOf(size);
  for (const x of place(size).l) {
    const left = m + x.col * (w + gap), at = `slides.${x.i}`, end = y0 + room;
    let y = x.y;
    if (y >= end - 0.5 * u) continue;
    if (x.s.title) {
      const h = heightOf([P(x.s.title)], w * 0.97, headSize, t.head, true) + 0.06;
      shapes.push({ k: "text", x: left, y, w, h, paras: [P(x.s.title, { path: `${at}.title` })], size: headSize, color: t.accent, font: t.head, bold: true, valign: "top" });
      y += h + 0.22 * u;
    }
    const words = parasOf(x.s, at, t);
    if (words.length) {
      const h = Math.min(end - y, heightOf(words, (w - 0.4 * u) * 0.97, size, BODY) + 0.1 * u), box = { x: left, y, w, h };
      shapes.push({ k: "text", ...box, paras: clip(words, { ...box, h: h + 0.2 * u }, size, BODY), size, color: t.ink, font: BODY, valign: "top" });
      y += h + 0.3 * u;
    }
    if (x.s.chart) shapes.push({ k: "chart", x: left, y, w, h: Math.min(w * 0.54, end - y), chart: x.s.chart, size: Math.round(size * 0.72) });
    else if (x.s.src) shapes.push({ k: "pic", x: left, y, w, h: Math.min(w * 0.54, end - y), src: x.s.src, pad: true });
    else if (x.s.rows) shapes.push(...tableShape(x.s.rows, { x: left, y, w, h: end - y }, `${at}.rows`, size, low * 0.7, 0.35 * u));
  }
  return { bg: t.bg, dark: false, shapes, notes: d.slides.map((s) => s.notes).filter(Boolean).join("\n\n") };
}
const parasOf = (s: Slide, at: string, t: Theme): Para[] => [
  ...(s.number ? [P(s.number, { path: `${at}.number`, bold: true, size: 2.2, color: t.accent })] : []),
  ...(s.sub ? [P(s.sub, { path: `${at}.sub` })] : []),
  ...(s.items ?? []).map((x, i) => HT(x, `${at}.items.${i}`, s.items!.length > 1 ? { bullet: s.kind === "steps" ? i + 1 : true } : {})),
  ...(s.cols ?? []).flatMap((c, i) => [...(c.head ? [P(c.head, { bold: true, path: `${at}.cols.${i}.head` })] : []), ...c.points.map((p, k) => P(p, { bullet: true, path: `${at}.cols.${i}.points.${k}` }))]),
  ...(s.take ? [P(s.take, { path: `${at}.take` })] : []),
  ...(s.by ? [P(s.by, { path: `${at}.by`, color: t.soft })] : []),
];
/** A poster and a flyer are one page, whatever they are made of. */
export const onePage = (d: Pick<Deck, "kind">): boolean => d.kind !== "slides";
export const deckPages = (d: Deck): number => (onePage(d) ? 1 : d.slides.length);
