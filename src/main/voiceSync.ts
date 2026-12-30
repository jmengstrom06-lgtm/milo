// Write Like Me on every device (sync_items, kind "voice", one row "mine"; docs/phone.md, section 3). What they gave him is joined
// by id, minus what was taken out (`cut`); the card and the switch come from the later change. Pure.
import { LIMITS, type Sample, type VoiceState } from "./ownVoice";
import { makeRowSync, type RowHost } from "./rowSync";

export type VoiceDoc = { v: 1; on: boolean; card: string[]; edited: boolean; samples: Sample[]; learned: number; /** when the card or the switch last changed */ at: number; /** samples that were taken out: they stay out */ cut: string[] };
/** VoiceState as it is kept on a device, with the two things joining needs. */
export type VoiceKept = VoiceState & { at?: number; cut?: string[] };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const text = (v: unknown, most: number) => Array.from(String(typeof v === "string" ? v : "").slice(0, most), (c) => (c === "\0" || (c.length === 1 && c >= "\ud800" && c <= "\udfff") ? "" : c)).join("");
const order = (l: Sample[]) => [...new Map(l.map((s) => [s.id, s])).values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).slice(0, LIMITS.samples).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
export function cleanVoice(raw: unknown): VoiceDoc | null {
  const o = raw as Partial<VoiceDoc> | null;
  if (!o || o.v !== 1 || !Array.isArray(o.samples)) return null;
  const cut = [...new Set((Array.isArray(o.cut) ? o.cut : []).filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 60))].sort().slice(-500);
  return {
    v: 1, on: o.on !== false, card: (Array.isArray(o.card) ? o.card : []).filter((x) => typeof x === "string").map((x) => text(x, LIMITS.line)).slice(0, LIMITS.card), edited: o.edited === true,
    samples: order(o.samples.filter((s) => s && typeof s.id === "string" && s.id.length <= 60 && typeof s.text === "string" && (s.kind === "paper" || s.kind === "talk") && !cut.includes(s.id)).map((s) => ({ id: s.id, kind: s.kind, title: text(s.title, 120), text: text(s.text, LIMITS.chars), words: num(s.words), at: num(s.at) || 1 }))),
    learned: num(o.learned), at: num(o.at), cut,
  };
}
export function joinVoice(a: VoiceDoc, b: VoiceDoc): VoiceDoc {
  const say = (x: VoiceDoc) => JSON.stringify([x.on, x.card, x.edited, x.learned]), n = a.at === b.at ? (say(a) >= say(b) ? a : b) : a.at > b.at ? a : b, cut = [...new Set([...a.cut, ...b.cut])];
  const both = [...a.samples, ...b.samples].sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1)); // (one id with two texts can't be; if it is, the same one everywhere)
  return cleanVoice({ ...n, samples: both, cut })!;
}
export const voiceDoc = (v: VoiceKept): VoiceDoc => cleanVoice({ v: 1, ...v, at: v.at ?? v.learned, cut: v.cut ?? [] })!;
/** Nothing was ever given or set: nothing to send. */
const blank = (x: VoiceDoc) => !x.samples.length && !x.card.length && !x.cut.length && !x.at;
/** The state after the student changed something, with the time and what was taken out. Call it on every save. */
export function voiceChanged(was: VoiceKept, next: VoiceState, now: number): VoiceKept {
  const has = new Set(next.samples.map((s) => s.id)), out = was.samples.filter((s) => !has.has(s.id)).map((s) => s.id);
  const said = JSON.stringify([was.on, was.card, was.edited, was.learned]) !== JSON.stringify([next.on, next.card, next.edited, next.learned]);
  return { ...next, at: said ? Math.max(now, (was.at ?? 0) + 1) : was.at ?? was.learned, cut: [...new Set([...(was.cut ?? []), ...out])] };
}
export function makeVoiceSync(d: RowHost & { book: { get: () => VoiceKept; set: (v: VoiceKept) => boolean } }) {
  return makeRowSync<VoiceKept, VoiceDoc>(d, {
    kind: "voice", book: d.book, clean: (raw, id) => (id === "mine" ? cleanVoice(raw) : null),
    rows: (v) => { const x = voiceDoc(v); return new Map(blank(x) ? [] : [["mine", { data: x, updated: Math.max(x.at, 1, ...x.samples.map((s) => s.at)) }]]); },
    take: (v, id, x) => {
      if (id !== "mine" || !x) return v;
      const mine = voiceDoc(v), j = joinVoice(mine, x);
      if (JSON.stringify(j) === JSON.stringify(mine)) return v;
      const { v: _v, ...rest } = j;
      return rest;
    },
  });
}
