// The lines of the homework card, from what was read on several screens (readThrough.ts): one line for each place on the
// page (samePlace.ts), in page order, with the best name for each question. Pure.
//
// Names: a part carries its problem's number when that number was seen ("38a", never a bare "a" beside it). Never a
// wrong number: when it is not sure, the letter stays. Two questions never share a name.

import type { SweepItemCore } from "./sweepCore";
import type { Box } from "./samePlace";

export type LineItem = SweepItemCore & { box: Box };
/** One screen that was read: `look` = when (the order of the pictures). Screens are given in page order. */
export type ReadScreen<T> = { look: number; items: T[] };
export type Line<T> = { key: string; label: string; answer: string; items: T[] };

export const keyOf = (it: SweepItemCore) => (it.place !== undefined ? `place ${it.place}` : `label ${it.label}`);
/** "33 b", "33(b)" and "33b." are "33b"; anything else stays as it is printed. */
export function tidy(label: string): string {
  const s = label.trim(), m = s.match(/^(\d+)\s*[.(]?\s*([a-zA-Z])\)?[.:]?$/);
  return m ? m[1] + m[2] : s;
}
export const loneLetter = (label: string) => /^\(?[a-zA-Z]\)?[.:]?$/.test(label.trim());
const letterOf = (label: string) => label.replace(/[^a-zA-Z]/g, "");
const num = (label: string) => Number((label.match(/^(?:q|question|problem|#|no\.?)?\s*(\d+)/i) ?? [])[1] ?? NaN);

const across = (a: Box, b: Box) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x);
/** Reading order: as the AI listed them, but what stands above something in the same column comes first. */
export function inOrder<T extends { box: Box }>(items: T[]): T[] {
  const out: T[] = [];
  for (const it of items) {
    const at = out.findIndex((o) => across(o.box, it.box) && it.box.y < o.box.y);
    at < 0 ? out.push(it) : out.splice(at, 0, it);
  }
  return out;
}

/** One line for each question, in page order. */
function gather<T extends LineItem>(screens: ReadScreen<T>[]): { key: string; seen: { look: number; it: T }[] }[] {
  const lines: { key: string; seen: { look: number; it: T }[] }[] = [];
  for (const { look, items } of screens) {
    const list = inOrder(items);
    list.forEach((it, i) => {
      const line = lines.find((l) => l.key === keyOf(it));
      if (line) return void line.seen.push({ look, it });
      // missed on the screen before, but there above a question that is known: it goes in front of that one
      const below = list.slice(i + 1).map((x) => lines.findIndex((l) => l.key === keyOf(x))).find((k) => k >= 0);
      lines.splice(below ?? lines.length, 0, { key: keyOf(it), seen: [{ look, it }] });
    });
  }
  return lines;
}

/** The best of the names one question was read under. */
function ownName(labels: string[]): string {
  const [first, ...more] = labels.map(tidy);
  if (!/^\D+/.test(first)) return first;
  const fuller = [...new Set([first, ...more].filter((l) => l.length > letterOf(first).length && /\d/.test(l) && l.toLowerCase().endsWith(first.toLowerCase())))];
  return fuller.length === 1 ? fuller[0] : first; // (two numbers for one letter: neither)
}

export function sweepLines<T extends LineItem>(screens: ReadScreen<T>[]): Line<T>[] {
  const lines = gather(screens).map((l) => {
    const seen = [...l.seen].sort((p, q) => p.look - q.look), known = seen.map((s) => s.it);
    let { answer } = known[0];
    for (const it of known.slice(1)) if (it.fuller || known[0].later) answer = it.answer; // it was cut off when he first read it
    const said = known.map((it) => it.printed).filter((p) => p !== undefined);
    return { key: l.key, items: known, answer, printed: said.at(-1), label: ownName(known.filter((it) => it.printed !== false || known.length === 1).map((it) => it.label).concat(known[0].label)) };
  });
  const byKey = new Map(lines.map((l) => [l.key, l]));

  // a letter right under "38a" on the same screen is 38b, when it is the next letter and printed
  const taken = new Set(lines.map((l) => l.label.toLowerCase()));
  const numbers = new Map<string, Set<string>>();
  for (const { items } of screens) {
    const list = inOrder(items);
    for (let i = 1; i < list.length; i++) {
      const up = byKey.get(keyOf(list[i - 1]))!, it = byKey.get(keyOf(list[i]))!, above = up.label.match(/^(\d+)([a-zA-Z])$/);
      if (!above || !loneLetter(it.label) || it.printed === false || up.printed === false) continue;
      const letter = letterOf(it.label), a = list[i - 1].box, b = list[i].box;
      if (letter.charCodeAt(0) !== above[2].charCodeAt(0) + 1 || !across(a, b) || a.y >= b.y || taken.has((above[1] + letter).toLowerCase())) continue;
      numbers.set(it.key, (numbers.get(it.key) ?? new Set()).add(above[1]));
      if (numbers.get(it.key)!.size === 1) it.label = above[1] + letter;
    }
  }
  for (const [key, ns] of numbers) if (ns.size > 1) byKey.get(key)!.label = letterOf(byKey.get(key)!.label);

  // two questions never share a name: what is printed keeps it first
  const used = new Set<string>();
  const give = (l: (typeof lines)[number], label: string) => (used.add(label), (l.label = label));
  for (const l of lines) {
    if (l.printed === false) continue;
    let n = 1;
    while (used.has(n > 1 ? `${l.label} (${n})` : l.label)) n++;
    give(l, n > 1 ? `${l.label} (${n})` : l.label);
  }
  for (const l of lines) {
    if (l.printed !== false) continue;
    give(l, used.has(l.label) ? String(Math.max(0, ...[...used].map(num).filter((n) => !isNaN(n))) + 1) : l.label);
  }
  return lines.map(({ key, label, answer, items }) => ({ key, label, answer, items }));
}
