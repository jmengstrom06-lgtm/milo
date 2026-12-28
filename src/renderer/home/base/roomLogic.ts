// What a room shows, worked out from what is in it. Pure: no React, no server, no AI (tests/roomLogic.test.ts).
// Everything two students do together is an item on the table with a small mark in its data, so the server's rules stay as
// they are: `about` (what a student chose to say about themselves), `teach` / `explain` / `back` (teaching each other),
// `timer`, `piece` (the project), and quizzes, problems, cards and guides.
import type { RoomLine, RoomThing } from "../../../main/friends";

export type About = { strong: string[]; weak: string[] };
type Thing = Pick<RoomThing, "id" | "kind" | "title" | "data" | "mine" | "by" | "at">;
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 6).map((x) => x.slice(0, 80)) : []);
const word = (v: unknown, most: number) => (typeof v === "string" ? v.slice(0, most) : "");
const flag = (t: Pick<RoomThing, "data">, k: string) => t.data[k] === true;
export const isMark = (t: Pick<RoomThing, "data">) => flag(t, "about") || flag(t, "timer") || typeof t.data.explain === "string" || typeof t.data.back === "string";
export const isPiece = (t: Pick<RoomThing, "data" | "kind">) => t.kind === "guide" && flag(t, "piece");
/** What sits on the open screen as a card, oldest first. */
export const onStage = <T extends Pick<RoomThing, "data" | "kind">>(things: T[]): T[] => things.filter((t) => !isMark(t));
export const isTeach = (t: Pick<RoomThing, "data">) => flag(t, "teach");
/** The newest list each one chose to show. */
export function abouts(things: Thing[]): { mine: (About & { id: string; at: string }) | null; theirs: (About & { id: string; at: string }) | null } {
  const last = (mine: boolean) => {
    const t = things.filter((x) => flag(x, "about") && x.mine === mine).at(-1);
    return t ? { id: t.id, at: t.at, strong: list(t.data.strong), weak: list(t.data.weak) } : null;
  };
  return { mine: last(true), theirs: last(false) };
}
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() || s.trim();
const same = (a: string, b: string) => plain(a) === plain(b) || (plain(a).length > 4 && plain(b).length > 4 && (` ${plain(a)} `.includes(` ${plain(b)} `) || ` ${plain(b)} `.includes(` ${plain(a)} `)));
export type Turn = { iTeach: boolean; topic: string; /** the other one said they want this */ asked: boolean };
/** The two agents compare the two lists: who teaches what, and what neither knows (that one is for a quiz). No list is guessed
 *  at: only words the two of them chose to show. `meFirst` is the same fact on both screens (whose list came first), so both
 *  say the same thing. */
export function matchUp(me: About, them: About, meFirst = true): { turns: Turn[]; quiz: string | null } {
  const turn = (iTeach: boolean, t: About, l: About): Turn | null => {
    const hit = l.weak.find((w) => t.strong.some((s) => same(s, w)));
    return hit ? { iTeach, topic: hit, asked: true } : t.strong[0] ? { iTeach, topic: t.strong[0], asked: false } : null;
  };
  const turns = [turn(true, me, them), turn(false, them, me)].filter((x): x is Turn => !!x);
  // what someone asked for comes first; the same topic is never taught twice
  turns.sort((a, b) => Number(b.asked) - Number(a.asked) || Number(b.iTeach === meFirst) - Number(a.iTeach === meFirst));
  const [one, two] = meFirst ? [me, them] : [them, me];
  return { turns: turns.length === 2 && same(turns[0].topic, turns[1].topic) ? turns.slice(0, 1) : turns, quiz: one.weak.find((w) => two.weak.some((x) => same(x, w))) ?? one.weak[0] ?? two.weak[0] ?? null };
}
type Dated = About & { id: string; at: string };
export const fitOf = (a: { mine: Dated | null; theirs: Dated | null }) => (a.mine && a.theirs ? matchUp(a.mine, a.theirs, a.mine.at === a.theirs.at ? a.mine.id < a.theirs.id : a.mine.at < a.theirs.at) : null);
export const topicOf = (t: Pick<RoomThing, "data" | "title">) => word(t.data.topic, 120) || t.title;
/** One round of teaching: who, and how far it got. */
export function teaching(t: Thing, things: Thing[]) {
  const iTeach = t.mine === flag(t, "adderTeaches");
  const from = (key: "explain" | "back", mine: boolean) => {
    const x = things.filter((y) => y.data[key] === t.id && y.mine === mine).at(-1);
    return x && typeof x.data.text === "string" ? x.data.text : null;
  };
  const said = from("explain", iTeach), back = said === null ? null : from("back", !iTeach);
  return { topic: topicOf(t), iTeach, said, back, step: said === null ? ("explain" as const) : back === null ? ("back" as const) : ("done" as const) };
}
const picks = (a: unknown): number[] => (Array.isArray((a as { picks?: unknown })?.picks) ? (a as { picks: unknown[] }).picks.map(Number) : []);
/** The questions the two of them answered differently, once both answers are shown: talk about these, then answer again. */
export function splitOn(t: Pick<RoomThing, "kind" | "data" | "shown" | "myAnswer" | "theirAnswer">): unknown[] {
  if (t.kind !== "quiz" || !t.shown || t.myAnswer === undefined || t.theirAnswer === undefined) return [];
  const a = picks(t.myAnswer), b = picks(t.theirAnswer);
  return (Array.isArray(t.data.questions) ? t.data.questions : []).filter((_, i) => a[i] !== b[i]);
}
/** The timer both of them see, or null. */
export function timerEnd(things: Thing[], now: number): { id: string; mine: boolean; left: number } | null {
  const left = (x: Thing) => Date.parse(word(x.data.until, 40)) - now;
  const t = things.filter((x) => flag(x, "timer") && left(x) > 0 && left(x) <= 91 * 60_000).at(-1); // (91: no timer here is longer)
  return t ? { id: t.id, mine: t.mine, left: left(t) } : null;
}
/** Both pressed Start at the same moment: two of the same. Both screens open the older one that is still going. */
const twinKey = (t: Thing, things: Thing[]): string | null =>
  isTeach(t) ? (teaching(t, things).step === "done" ? null : `teach ${plain(topicOf(t))}`) : flag(t, "again") && !(t as { shown?: boolean }).shown ? `again ${JSON.stringify(t.data.questions)}` : null;
export function twinOf<T extends Thing>(t: T, things: T[]): T {
  const k = twinKey(t, things);
  return (k && things.find((x) => twinKey(x, things) === k)) || t;
}
/** Something small of mine that nobody needs any more, to take off quietly: a room holds only so many things. */
export function leftOver(things: (Thing & { myAnswer?: unknown })[], now: number, tried: ReadonlySet<string> = new Set()): string | null {
  const newest = things.filter((t) => t.mine && flag(t, "about")).at(-1), here = new Set(things.map((t) => t.id));
  const old = (t: Thing & { myAnswer?: unknown }) => {
    const of = t.data.explain ?? t.data.back;
    if (typeof of === "string") return !here.has(of);
    if (flag(t, "about")) return t !== newest;
    if (flag(t, "timer")) return !(Date.parse(word(t.data.until, 40)) > now);
    return twinOf(t, things) !== t && t.myAnswer === undefined && !things.some((x) => x.data.explain === t.id);
  };
  return things.find((t) => t.mine && !tried.has(t.id) && old(t))?.id ?? null;
}
/** Is it my turn on this one? */
export function myTurn(t: RoomThing, things: RoomThing[]): boolean {
  if (!isTeach(t)) return (t.kind === "quiz" || t.kind === "problem") && t.myAnswer === undefined;
  const s = teaching(t, things);
  return s.step === "explain" ? s.iTeach : s.step === "back" && !s.iTeach;
}
export type Said = { id: string; at: string; who: "me" | "friend" | "milo" | "agents" | "event"; name: string; body: string; open?: string };
const list2 = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
/** The talk: what the two of them and Milo wrote, what each one's own Milo said for them, and what was put up. */
export function talkOf(lines: RoomLine[], things: Thing[], me: string, friend: string): Said[] {
  const out: Said[] = lines.map((l) => ({ id: l.id, at: l.at, who: l.who, name: l.who === "milo" ? "Milo" : l.who === "me" ? "You" : l.name, body: l.body }));
  const a = abouts(things);
  for (const [x, name] of [[a.mine, me], [a.theirs, friend]] as const)
    if (x && name) out.push({ id: x.id, at: x.at, who: "agents", name: `${name}'s Milo`, body: [x.strong.length && `${name} can teach: ${list2(x.strong)}.`, x.weak.length && `Wants help with: ${list2(x.weak)}.`].filter(Boolean).join(" ") });
  const m = fitOf(a);
  if (a.mine && a.theirs && m && friend) {
    const who = (t: Turn) => `${t.iTeach ? me : friend} teaches ${t.topic}`;
    const at = a.mine.at > a.theirs.at ? a.mine.at : a.theirs.at;
    if (m.turns.length) out.push({ id: "match", at: `${at}~`, who: "agents", name: "Your two Milos", body: `Here's a fit: ${list2(m.turns.map(who))}.${m.quiz ? ` Then a quiz on ${m.quiz}.` : ""}`, open: "teach" });
  }
  for (const t of onStage(things)) out.push({ id: t.id, at: t.at, who: "event", name: t.mine ? "You" : t.by, body: isTeach(t) ? `started a round: ${topicOf(t)}` : `put up ${t.title}`, open: t.id });
  for (const t of things) {
    const of = t.data.explain ?? t.data.back, on = typeof of === "string" ? things.find((x) => x.id === of && isTeach(x)) : undefined;
    if (on) out.push({ id: t.id, at: t.at, who: "event", name: t.mine ? "You" : t.by, body: `${t.data.explain ? "explained" : "said back"} ${topicOf(on)}${t.data.explain && !t.mine ? ". Your turn" : ""}`, open: on.id });
  }
  return out.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
}
export type Nudge = { key: string; text: string; does: "teach" | "quiz" | "look" | "past"; label: string };
const QUIET_MS = 4 * 60_000;
const DULL = new Set("about chapter class exam final homework notes study guide quiz review practice problem problems section their there these those which where while would could should first second".split(" "));
/** Something of theirs that is about what is on the screen: two of its words, or its one telling word. Titles only, on this Mac. */
export function fromPast<T extends { id: string; title: string }>(words: string, list: T[]): T | null {
  const tell = (s: string) => new Set(plain(s).split(" ").filter((w) => w.length >= 5 && !DULL.has(w)));
  const here = tell(words);
  for (const x of list) {
    const t = [...tell(x.title)], n = t.filter((w) => here.has(w)).length;
    if (n >= 2 || (n === 1 && t.length === 1)) return x;
  }
  return null;
}
/** One quiet suggestion from my own Milo, or none. Only I see it. Never a message, never out loud, never while they are in the
 *  middle of something: groups mostly want an AI that waits to be asked (claude/aevos-open-screen-dec27.md has the studies). */
export function nudge(o: { lines: RoomLine[]; things: Thing[]; friend: string; now: number; busy: boolean; gone: ReadonlySet<string>; /** how much the two of them put on the screen */ drawn?: number; past?: { id: string; title: string } }): Nudge | null {
  if (o.busy) return null;
  const say = (n: Nudge) => (o.gone.has(n.key) ? null : n);
  if (o.past) {
    const n = say({ key: `past:${o.past.id}`, does: "past", label: "Look", text: `You have “${o.past.title.slice(0, 60)}” from before. Bring it in?` });
    if (n) return n;
  }
  if ((o.drawn ?? 0) >= 8) {
    const n = say({ key: `look:${Math.floor(o.drawn! / 16)}`, does: "look", label: o.friend ? "Look at our work" : "Look at my work", text: "Want me to look at what you have so far?" });
    if (n) return n;
  }
  if (!o.friend) return null;
  const people = o.lines.filter((l) => l.who !== "milo"), last10 = people.slice(-10);
  const mine = last10.filter((l) => l.who === "me").length;
  const teachers = o.things.filter(isTeach).length;
  if (last10.length === 10 && (mine >= 8 || mine <= 2)) {
    const n = say({ key: `one:${Math.floor(people.length / 20)}`, does: "teach", label: "Teach each other", text: mine >= 8 ? `It's been mostly you. Let ${o.friend} explain one back?` : `${o.friend} has done most of the talking. Explain one back?` });
    if (n) return n;
  }
  const newest = Math.max(0, ...[...o.lines, ...o.things].map((x) => Date.parse(x.at) || 0));
  if (newest && o.now - newest > QUIET_MS && !o.drawn) return say({ key: `quiet:${newest}`, does: teachers ? "quiz" : "teach", label: teachers ? "Quiz each other" : "Teach each other", text: teachers ? "Gone quiet. A quick quiz shows what stuck." : "Gone quiet. Teaching each other is what helps most." });
  return null;
}
