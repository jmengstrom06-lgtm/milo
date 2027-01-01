// Showing the answers of a whole homework, fast (Dec 22: 239 s for 4 pages, because every scroll waited for the AI and
// every AI read for the scroll). Milo takes the pictures while he scrolls, and the AI reads several of them at once (who
// is read when, and tried again, is not decided here: sweepLooks.ts gives ONE final answer for each picture):
//
//   the first screen (read already) -> UP to the start of the set -> back to the student's place -> DOWN to the end.
//
// Every screen is read once. The card (`show`) grows from the first answer on, in page order. Pure: the page, the AI and
// the card come in through `RTDeps` (App.tsx; tests/readThrough.test.ts drives it with fakes).

import { COULD_NOT, honest } from "./noAnswer";
import type { SweepItemCore, SweepOutcome, SweepRange, SweepResult } from "./sweepCore";
import { labelNum } from "./sweepCore";
import type { Box } from "./samePlace";
import { inOrder, keyOf, loneLetter, sweepLines } from "./sweepLines";

export type RTItem = SweepItemCore & { box: Box /* overlay points */ };
export type RTRead<T> = { ok: true; items: T[]; more: boolean; next?: unknown; area?: unknown } | { ok: false; text: string; busy?: boolean; /** today's limit, or the AI does not answer: no other picture can be read either */ limit?: boolean; dead?: boolean };
export type RTStep =
  | { ok: true; look: number; ended: boolean /* no new picture: the page is at its end */; travelled: number /* points, down positive, best known */; nothingNew: boolean; home?: boolean /* after "back": it is the student's place */; blank?: boolean /* it ended in an empty stretch: perhaps not the end of the page */ }
  | { ok: false; text: string };
export type RTDeps<T> = {
  /** Milo moves the page and takes the picture (one trip). "back" = to where the student was. */
  step: (to: "up" | "down" | "back" | "next", at?: unknown, area?: unknown) => Promise<RTStep>;
  /** the AI's one answer for a kept picture (tries and places are settled inside, in the order of the looks) */
  read: (look: number) => Promise<RTRead<T>>;
  /** this look is not needed (nothing new on it) */
  drop: (look: number) => void;
  /** the card, live: every line so far, in page order */
  show: (lines: SweepResult[], p: { looks: number; read: number; phase: "reading" | "checking" }) => void;
  stopped: () => boolean;
  log?: (ev: string, data: Record<string, unknown>) => void;
};
export type RTOptions = { range?: SweepRange | null; noScroll?: boolean; maxLooks?: number /* 30 */; /** he starts at the top of the page: nothing is above */ fromTop?: boolean };
export type RTOutcome<T> = SweepOutcome & { here: T[] /* the questions on the student's screen, for the tags, with their card labels */; unread?: string[] /* labels after which a part could not be read */ };

const UP_MOST = 10; // screens
const NONE_ABOVE = 2, NONE_BELOW = 6; // screens in a row without a question: the start, the end
const NONE_LOWER = 6; // ... the start, when lower numbers are still missing (a long passage, a table)
const AHEAD = 12; // pictures waiting for the AI: more would only fill the memory

/** One screen of the page. "nothing" = not read, there is nothing new on it. */
type Screen<T> = { look: number; state: "reading" | "read" | "nothing" | "unread"; items: T[]; next?: unknown; travelled: number };

export async function readThrough<T extends RTItem>(d: RTDeps<T>, first: { look: number; read: RTRead<T> }, o: RTOptions = {}): Promise<RTOutcome<T>> {
  if (!first.read.ok) return { results: [], missed: [], here: [], error: first.read.text };
  const range = o.range ?? null, most = o.maxLooks ?? 30, wanted = range?.from ?? 1, { area } = first.read;
  const here: Screen<T> = { look: first.look, state: "read", items: first.read.items.map(honest), next: first.read.next, travelled: 0 };
  const ups: Screen<T>[] = []; // the nearest first
  const downs: Screen<T>[] = [];
  let phase: "reading" | "checking" = "reading";
  let top: "page" | "far" | null = o.fromTop ? "page" : null; // he goes no further up: the page begins here, or he stopped short of that
  let error: string | undefined;

  // ---- waiting: something came back, or 100 ms went by (Stop is seen at once) ----
  let wake = () => {};
  const until = async (ok: () => boolean) => {
    while (!ok() && !d.stopped()) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((r) => ((wake = r), (timer = setTimeout(r, 100))));
      clearTimeout(timer);
    }
  };

  /** The AI gets it. */
  const read = (s: Screen<T>) =>
    void d.read(s.look).catch((err: Error): RTRead<T> => ({ ok: false, text: err.message })).then((r) => {
      if (d.stopped() || s.state !== "reading") return wake();
      if (r.ok) (s.state = "read"), (s.items = r.items.map(honest)), (s.next = r.next);
      else s.state = "unread";
      if (!r.ok && (r.limit || r.dead)) error = r.text;
      letGo();
      show();
      wake();
    });
  const out = () => [...ups, ...downs].filter((s) => s.state === "reading" && !left(s)).length;

  // ---- which screens belong to the set ----
  const number = (it: T) => labelNum(it.label);
  /** A lowest number that is not above the first one wanted. Letters alone are parts of something above. */
  const starts = (items: T[]) => {
    const ns = items.map(number).filter((n) => !isNaN(n));
    return ns.length ? Math.min(...ns) <= wanted : !items.some((it) => loneLetter(it.label));
  };
  /** Screens in a row without a question, `s` included. (Right after one with questions, "nothing new" still shows the last of them.) */
  const empty = (n: number, s: Screen<T>, before: Screen<T>) => (s.state === "unread" || s.items.length || (s.state === "nothing" && before.items.length) ? 0 : n + 1);
  /** How many screens up the set starts (null = not known yet), and whether there may be more of it above, from which
   *  number on. The nearest screen is judged first. */
  const start = (): { up: number; more?: number } | null => {
    if (starts(here.items)) return { up: 0 };
    const lowest = (items: T[]) => Math.min(...items.map(number).filter((n) => !isNaN(n))); // (Infinity = no number)
    const seen = [...here.items];
    let low = lowest(seen), none = 0;
    for (const [i, s] of ups.entries()) {
      if (s.state === "reading") return null;
      // other questions whose numbers do not go down as he goes up (1 to 5 above a new 1): another set
      const ns = s.items.filter((it) => !seen.some((x) => keyOf(x) === keyOf(it))).map(number).filter((n) => !isNaN(n)), had = seen.map(number).filter((n) => !isNaN(n));
      if (had.length && ns.length && Math.min(...ns) > low && (Math.max(...ns) > Math.max(...had) || ns.some((n) => had.includes(n)))) return { up: i };
      if (s.items.length && starts(s.items)) return { up: i + 1 };
      seen.push(...s.items);
      low = Math.min(low, lowest(s.items));
      none = empty(none, s, ups[i - 1] ?? here);
      if (none >= (low > wanted && low < Infinity ? NONE_LOWER : NONE_ABOVE)) return { up: i + 1 - none, more: low };
    }
    return top || ups.length >= UP_MOST ? { up: ups.length, ...(top === "page" ? {} : { more: low }) } : null;
  };
  /** The screens from the start on, in page order, as far down as they are known without a gap; and whether the end was seen. */
  const known = (): { list: Screen<T>[]; ended: boolean } => {
    const from = start()?.up ?? ups.length;
    let n = 0; // the nearest screens up that are known
    while (n < from && ups[n].state !== "reading") n++;
    const list = [...ups.slice(0, n).reverse(), here];
    // the last one of a range: a number that high after one of the range (another set may stand above it, with higher ones)
    let inside = false;
    const last = (s: Screen<T>) => {
      const ns = inOrder(s.items).map(number).filter((n) => !isNaN(n));
      return !!range && (ns.some((n) => ((inside ||= n >= range.from && n < range.to), n === range.to || (inside && n > range.to))) || (ns.at(-1) ?? 0) > range.to);
    };
    if (list.map(last).some(Boolean)) return { list, ended: true };
    let none = 0;
    for (const [i, s] of downs.entries()) {
      list.push(s);
      none = s.state === "reading" ? 0 : empty(none, s, downs[i - 1] ?? here);
      if (last(s) || none >= NONE_BELOW) return { list, ended: true };
    }
    return { list, ended: false };
  };
  /** Nobody needs this screen any more: it is above the start or below the end. */
  const left = (s: Screen<T>) => {
    const up = ups.indexOf(s), from = start();
    return up >= 0 ? !!from && up >= from.up : s !== here && known().ended && !known().list.includes(s);
  };

  // ---- the card ----
  const inRange = (label: string) => !range || isNaN(labelNum(label)) || (labelNum(label) >= range.from && labelNum(label) <= range.to);
  const lines = (last = false) => {
    const screens = known().list.filter((s) => s.items.length).map((s) => ({ look: s.look, items: s.items.filter((it) => inRange(it.label) && (last || !it.later)) }));
    const all = sweepLines(screens);
    // (half hidden at the lower edge, and never seen whole: only if nothing else has its name)
    return all.filter((l) => inRange(l.label) && !(l.items.every((it) => it.later) && all.some((x) => x !== l && x.items.some((it) => it.label === l.items[0].label))));
  };
  const count = () => ({ looks: 1 + ups.length + downs.length, read: [here, ...ups, ...downs].filter((s) => s.state === "read").length, phase });
  const results = (last = false): SweepResult[] => lines(last).map((l) => ({ label: l.label, answer: l.answer, filled: false }));
  const show = () => d.show(results(), count());

  // ---- the walk ----
  /** One trip on the page. Stop does not wait for its end. */
  const trip = async (to: "up" | "down" | "back" | "next", at?: unknown): Promise<RTStep> => {
    let r: RTStep | undefined;
    void d.step(to, at, area).catch((err: Error): RTStep => ({ ok: false, text: err.message })).then((x) => ((r = x), wake()));
    await until(() => !!r);
    return d.stopped() || !r ? { ok: false, text: "Stopped." } : r;
  };
  let away = 0, turned = 0, isHome = true;
  const room = () => until(() => !!error || out() < AHEAD);
  /** One step up or down. false = this way is done. */
  const go = async (to: "up" | "down", onto: Screen<T>[]): Promise<boolean> => {
    await room();
    if (d.stopped() || error) return false; // (the limit may be known while he waited)
    const r = await trip(to);
    if (!r.ok) return (error = r.text), false;
    away += r.travelled; // (also when it ended: an empty stretch may have gone by)
    if (r.ended) {
      if (to === "up") top = r.blank ? "far" : "page";
      return false;
    }
    add(onto, r);
    return true;
  };
  /** One more picture: the AI gets it at once, unless there is nothing new on it. */
  const add = (onto: Screen<T>[], r: Extract<RTStep, { ok: true }>, nothing = r.nothingNew) => {
    const s: Screen<T> = { look: r.look, state: nothing ? "nothing" : "reading", items: [], travelled: r.travelled };
    onto.push(s);
    nothing ? d.drop(r.look) : read(s);
    show();
  };
  const back = async () => {
    if (!away || d.stopped()) return;
    const r = await trip("back");
    if (!r.ok) return void (error = r.text);
    away = 0;
    isHome = r.home !== false;
    // (he is not where he thought: that screen is read, so that nothing is missed)
    if (!isHome && phase === "reading" && !r.ended) add(downs, { ...r, travelled: 0 }, false);
    else if (!r.ended) d.drop(r.look);
  };
  /** Screens that are not needed any more are not read any more. */
  const letGo = () => {
    for (const s of [...ups, ...downs]) if (s.state === "reading" && left(s)) (s.state = "nothing"), d.drop(s.look);
  };
  const taken = () => 1 + ups.length + downs.length;

  show();
  if (!o.noScroll) {
    while (!error && start() === null && ups.length < UP_MOST && taken() < most && (await go("up", ups))) letGo();
    top ??= "far"; // (as far up as he goes)
    letGo();
    await back();
    while (!error && !d.stopped()) {
      while (!known().ended && taken() < most && (await go("down", downs))) letGo();
      letGo();
      if (error || d.stopped()) break;
      phase = "checking";
      show();
      // the end of this page. Another one behind a Next button? Only the last screen's reading can say.
      if (known().ended || taken() >= most) break;
      let i = downs.length - 1, moved = 0;
      while (i >= 0 && downs[i].state === "nothing") moved += downs[i--].travelled;
      const last = i >= 0 ? downs[i] : here;
      await until(() => !!error || last.state !== "reading"); // (read, or not needed any more)
      if (!last.next || d.stopped() || error || known().ended) break;
      const r = await trip("next", moved ? higher(last.next, moved) : last.next);
      if (!r.ok) error = r.text;
      if (!r.ok || r.ended) break;
      turned++;
      phase = "reading";
      add(downs, r, false);
    }
    if (!turned) await back();
    await until(() => !out());
  }

  // ---- what he can say ----
  if (d.stopped()) return { results: results(), missed: [], here: [], stopped: true };
  const all = lines(true), byKey = new Map(all.map((l) => [l.key, l]));
  const { list } = known(), unread: string[] = [];
  list.forEach((s, i) => {
    if (s.state !== "unread") return;
    const before = list.slice(0, i).flatMap((x) => x.items.map(keyOf));
    unread.push(all.filter((l) => before.includes(l.key)).at(-1)?.label ?? "");
  });
  // the AI saw that the page goes on, and it never moved: one screen is all he has
  const stuck = first.read.more && !o.noScroll && taken() === 1 && !known().ended;
  const low = start()?.more, above = low === undefined ? undefined : all.find((l) => labelNum(l.label) === low) ?? all[0];
  const seen = new Set([...all.map((l) => l.label), ...list.flatMap((s) => s.items.map((it) => it.label))].map(labelNum));
  const unseen = range ? Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i).filter((n) => !seen.has(n)).map(String) : [];
  const now = turned ? list.filter((s) => s.items.length).at(-1) : here; // (a tag looks for its question itself: tagWatch.ts)
  const boxes = list.flatMap((s) => s.items).filter((it) => it.kind !== "none").length;
  d.log?.("sweep_read_through", { looks: taken(), read: count().read, unread: unread.length, lines: all.length, up: ups.length, down: downs.length, pages: 1 + turned, ...(error ? { error: true } : {}) });
  return {
    results: results(true),
    missed: all.filter((l) => l.answer === COULD_NOT).map((l) => l.label),
    unseen,
    here: (now?.items ?? []).flatMap((it) => ((l) => (l ? [{ ...it, label: l.label, answer: l.answer }] : []))(byKey.get(keyOf(it)))),
    ...(above && !error ? { from: above.label } : {}),
    ...(unread.length && !error ? { unread: [...new Set(unread)] } : {}),
    ...(stuck && !error ? { stuck } : {}),
    ...(error ? { error } : {}),
    ...(boxes > 0.3 * list.flatMap((s) => s.items).length ? { boxes: true } : {}),
  };
}
/** The page went up a bit more after the last picture that was read, and the Next button with it. */
const higher = (at: unknown, by: number): unknown => {
  const p = at as { x?: number; y?: number };
  return typeof p?.y === "number" ? { ...p, y: p.y - by } : at;
};
