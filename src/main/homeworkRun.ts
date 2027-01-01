// Showing the answers of a whole homework (Dec 24): the list first, then the answers, and what he says at the end is
// counted, not hoped. Pure: the pages, the AI and the card come in (App.tsx; tests/homeworkRun.test.ts).

import { COULD_NOT } from "./noAnswer";
import { labelNum, type SweepItemCore, type SweepOutcome, type SweepRange, type SweepResult } from "./sweepCore";

export type Listed = { ok: true; /** many pages, and none of them in the AI's memory: the first group goes alone, and the others read what it left there */ cold?: true; lines: { id: number; label: string }[]; groups: number[][]; /** he wanted only some: how many are left out, and what these are called ("problem 16") */ some?: { left: number; told: string } };
type Err = { ok: false; text: string };
export type Answer = { id: number; answer: string | null; work: string; file?: string };
export const WAITING = "Working on it";

/** The whole homework is listed, and there is no room for it this month. The answers on the first screen are read already and paid for: they are
 *  shown, and then he says so. `offer`: more than these would fit, so it is worth offering. null: there are none he asked for. (pure) */
export function firstOnly<T extends SweepItemCore>(items: T[], range: SweepRange | null, no: { text: string; rest?: string; fits?: number }): { out: SweepOutcome; here: T[]; offer: boolean } | null {
  const here = items.filter((it) => it.answer && !it.later && (!range || Number.isNaN(labelNum(it.label)) || (labelNum(it.label) >= range.from && labelNum(it.label) <= range.to)));
  if (!no.rest || !here.length) return null;
  const offer = (no.fits ?? 0) > here.length;
  return { here, offer, out: { results: here.map((it) => ({ label: it.label, answer: it.answer, filled: false })), missed: here.filter((it) => it.answer === COULD_NOT).map((it) => it.label), onCard: true, short: offer ? no.text : no.rest } };
}
/** The answers to the whole list, several groups at a time. The card has every question from the start on. */
export async function answerList(
  d: { read: (group: number) => Promise<{ ok: true; answers: Answer[]; /** not one could be worked out, and it was given back */ back?: string } | Err>; show: (lines: SweepResult[], left: number) => void; stopped: () => boolean },
  list: Listed,
  o: { atOnce?: number } = {},
): Promise<SweepOutcome> {
  const { lines } = list, ids = new Set(lines.map((l) => l.id)), got = new Map<number, Answer>();
  const told = (a: Answer) => (a.answer ?? (a.file ? `Needs ${a.file}, which I couldn't get.` : COULD_NOT));
  let over = false;
  const results = (): SweepResult[] => lines.map((l) => ({ label: l.label, answer: got.has(l.id) ? told(got.get(l.id)!) : over ? COULD_NOT : WAITING, filled: false }));
  const show = () => d.show(results(), lines.filter((l) => !got.has(l.id)).length);
  show();
  const queue = list.groups.map((_, i) => i);
  let error = "", back = "";
  const work = async (one = false) => {
    for (let g = queue.shift(); g !== undefined && !d.stopped(); g = one ? undefined : queue.shift()) {
      const r = await d.read(g).catch((err: Error): Err => ({ ok: false, text: err.message }));
      if (d.stopped()) return;
      if (r.ok) (back ||= r.back ?? ""), r.answers.forEach((a) => ids.has(a.id) && got.set(a.id, a));
      else error = r.text;
      show();
    }
  };
  // Several at once that each send 30 pages anew cost almost 3 times as much as one that does and the others after it. (It takes as long as one
  // group more: so only when no call has sent them just now.)
  if (list.cold && queue.length > 1) await work(true);
  await Promise.all(Array.from({ length: Math.min(o.atOnce ?? 4, queue.length) }, () => work()));
  over = true;
  if (d.stopped()) return { results: results(), missed: [], stopped: true };
  if (!got.size) return { results: [], missed: [], error: error || "I couldn't work these out. Try again in a minute." };
  const name = (yes: (a?: Answer) => boolean) => lines.filter((l) => yes(got.get(l.id))).map((l) => l.label);
  return { results: results(), missed: [], onCard: true, ...(back ? { back } : {}), whole: { ...(list.some ? { some: list.some } : {}), need: name((a) => !!a && a.answer === null && !!a.file), failed: name((a) => !a || (a.answer === null && !a.file)) } };
}

/** The pages of a homework that is no file: to the top first, then down to the end, a picture of each screen. `first` = the
 *  picture he has already, of where the student is. */
export async function walkPages(
  d: { step: (to: "up" | "down" | "back") => Promise<{ ok: true; look: number; ended: boolean } | Err>; drop: (look: number) => void; stopped: () => boolean; seen?: (n: number) => void },
  first: number,
  most = 40,
): Promise<{ ok: true; looks: number[]; /** he moved the page */ moved: boolean; /** he never saw its end */ cut: boolean } | Err> {
  const stop: Err = { ok: false, text: "Stopped." };
  let top = first, steps = 0, ended = false;
  while (!ended && steps < most) {
    const r = await d.step("up");
    if (d.stopped()) return stop;
    if (!r.ok) return r;
    if (!(ended = r.ended)) d.drop(top), (top = r.look), steps++;
  }
  const looks = [top];
  let cut = !ended;
  for (ended = false; !ended && looks.length < most; ) {
    const r = await d.step("down");
    if (d.stopped()) return stop;
    if (!r.ok) return r;
    if (!(ended = r.ended)) looks.push(r.look), d.seen?.(looks.length);
  }
  cut ||= !ended;
  const moved = steps > 0 || looks.length > 1;
  // (to where the student was; that it works is nice, and nothing hangs on it)
  if (moved) await d.step("back");
  return d.stopped() ? stop : { ok: true, looks, moved, cut };
}
