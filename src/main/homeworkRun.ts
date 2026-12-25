// Showing the answers of a whole homework (Dec 24): the list first, then the answers, and what he says at the end is
// counted, not hoped. Pure: the pages, the AI and the card come in (App.tsx; tests/homeworkRun.test.ts).

import { labelNum, type SweepOutcome, type SweepRange, type SweepResult } from "./sweepCore";

export type Listed = { ok: true; lines: { id: number; label: string }[]; groups: number[][] };
type Err = { ok: false; text: string };
export type Answer = { id: number; answer: string | null; work: string; file?: string };
export const WAITING = "Working on it";
const COULD_NOT = "I couldn't work this one out.";

/** The answers to the whole list, several groups at a time. The card has every question from the start on. */
export async function answerList(
  d: { read: (group: number) => Promise<{ ok: true; answers: Answer[] } | Err>; show: (lines: SweepResult[], left: number) => void; stopped: () => boolean },
  list: Listed,
  o: { range?: SweepRange | null; atOnce?: number } = {},
): Promise<SweepOutcome> {
  const { range } = o, inside = (label: string) => !range || isNaN(labelNum(label)) || (labelNum(label) >= range.from && labelNum(label) <= range.to);
  const lines = list.lines.filter((l) => inside(l.label)), ids = new Set(lines.map((l) => l.id)), got = new Map<number, Answer>();
  const unseen = range ? Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i).filter((n) => !lines.some((l) => labelNum(l.label) === n)).map(String) : [];
  if (!lines.length) return { results: [], missed: [], unseen, onCard: true };
  const told = (a: Answer) => (a.answer ?? (a.file ? `Needs ${a.file}, which I couldn't get.` : COULD_NOT));
  let over = false;
  const results = (): SweepResult[] => lines.map((l) => ({ label: l.label, answer: got.has(l.id) ? told(got.get(l.id)!) : over ? COULD_NOT : WAITING, filled: false }));
  const show = () => d.show(results(), lines.filter((l) => !got.has(l.id)).length);
  show();
  const queue = list.groups.flatMap((g, i) => (g.some((id) => ids.has(id)) ? [i] : []));
  let error = "";
  const work = async () => {
    for (let g = queue.shift(); g !== undefined && !d.stopped(); g = queue.shift()) {
      const r = await d.read(g).catch((err: Error): Err => ({ ok: false, text: err.message }));
      if (d.stopped()) return;
      if (r.ok) for (const a of r.answers) ids.has(a.id) && got.set(a.id, a);
      else error = r.text;
      show();
    }
  };
  await Promise.all(Array.from({ length: Math.min(o.atOnce ?? 4, queue.length) }, work));
  over = true;
  if (d.stopped()) return { results: results(), missed: [], stopped: true };
  if (!got.size) return { results: [], missed: [], error: error || "I couldn't work these out. Try again in a minute." };
  const name = (yes: (a?: Answer) => boolean) => lines.filter((l) => yes(got.get(l.id))).map((l) => l.label);
  return { results: results(), missed: [], unseen, onCard: true, whole: { need: name((a) => !!a && a.answer === null && !!a.file), failed: name((a) => !a || (a.answer === null && !a.file)) } };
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
