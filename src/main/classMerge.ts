// One class list for all of a student's devices. It is joined, never "the newest list wins": a returning student who types one
// class on a new Mac and then signs in keeps every class they had.
//
// The account has two rows (sync_items, kind "classes"; docs/sync-shapes.md):
// - "list": the truth. Every class with the time it was last changed, the ones removed on purpose, and the ids that turned out to
//   be the same class ("aka": the account's id stays, what was filed under the other moves along).
// - "all": the same classes as a plain list, for Aevos from before this. Those write a whole list over it, and know nothing of the
//   other row: what they changed is read back in here.
// Both are written only over the version that was read ("updated" always goes up), so this works on every server there is.
// Rules on top (pure), the exchange below. (tests/classMerge.test.ts)
import type { Klass } from "./classes";

export type Entry = Klass & { /** when it was last changed */ at: number; /** the writing of the list it came with */ seq: number; /** it came from an older Aevos */ old?: 1; /** what it was called before */ was?: string[] };
export type Doc = { v: 1; seq: number; classes: Entry[]; gone: Record<string, number>; aka: Record<string, string>; /** the "all" row that says the same */ all: number };
/** The list on this Mac: when each was changed here, and what was removed here and isn't on the account yet. */
export type Here = { classes: Klass[]; active: string | null; updated?: number; edited?: Record<string, number>; gone?: Record<string, number>; aka?: Record<string, string>; /** every id that was removed on purpose, here or on another device: what is filed under exactly these is unfiled */ off?: string[] };
/** Aevos from before kept this many classes, and let the rest go without a word. */
const OLD_MOST = 8;

export const emptyDoc = (): Doc => ({ v: 1, seq: 0, classes: [], gone: {}, aka: {}, all: 0 });
const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
/** The id a class has now. */
export function nowId(aka: Record<string, string> | undefined, id: string): string {
  for (let i = 0; i < 20; i++) { const to = own(aka, id); if (!to || to === id) return id; id = to; }
  return id;
}
const offIds = (d: Doc) => [...Object.keys(d.gone), ...Object.keys(d.aka).filter((id) => own(d.gone, nowId(d.aka, id)) !== undefined)].filter((id, i, l) => l.indexOf(id) === i).sort();
/** The removed classes as this Mac knows them now: from the account, and what was removed here and isn't told yet. */
export const removedIds = (h: Here): string[] => [...new Set([...(h.off ?? []), ...Object.keys(h.gone ?? {})])].filter((id) => !h.classes.some((c) => c.id === id));
export const signOf = (c: Klass) => JSON.stringify([c.name, c.code, c.subject, c.color]);
const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The same class under another id: the same name, and no two different codes. */
export const sameClass = (a: Klass, b: Klass) => !!plain(a.name) && plain(a.name) === plain(b.name) && (!plain(a.code) || !plain(b.code) || plain(a.code) === plain(b.code));
const only = ({ id, name, code, subject, color }: Klass): Klass => ({ id, name, code, subject, color });

function change(d: Entry, c: Klass, at: number): Entry {
  return { ...d, ...only(c), id: d.id, at, was: [...new Set([...(d.was ?? []), signOf(d)])].filter((s) => s !== signOf(c)).slice(-12) };
}
/** A list from a device, put into the account's. `timeOf`: when that device last changed this class. */
function put(doc: Doc, list: Klass[], timeOf: (id: string) => number, old: boolean): Doc {
  const classes = [...doc.classes], aka = { ...doc.aka }, taken = new Set(list.map((c) => nowId(doc.aka, c.id)));
  for (const c of list) {
    const id = nowId(aka, c.id), i = classes.findIndex((x) => x.id === id), at = timeOf(c.id);
    if (own(doc.gone, id) !== undefined || own(doc.gone, c.id) !== undefined) continue;
    if (i >= 0) {
      const d = classes[i];
      if (signOf(c) === signOf(d) || (old && d.was?.includes(signOf(c)))) continue; // (an older Aevos that has the name of before: it didn't rename it back)
      if (at > d.at || (at === d.at && signOf(c) > signOf(d))) classes[i] = change(d, c, at);
      continue;
    }
    const same = classes.find((x) => !taken.has(x.id) && sameClass(x, c));
    if (same) (aka[c.id] = same.id), taken.add(same.id);
    else classes.push({ ...only(c), at, seq: doc.seq + 1, ...(old ? { old: 1 as const } : {}) });
  }
  return { ...doc, classes, aka };
}
function drop(doc: Doc, ids: [string, number][]): Doc {
  if (!ids.length) return doc;
  const gone = { ...doc.gone };
  for (const [id, at] of ids) gone[nowId(doc.aka, id)] ??= at;
  return { ...doc, gone, classes: doc.classes.filter((c) => own(gone, c.id) === undefined) };
}
/** This Mac's list, put in. A class removed on purpose is gone, also when another device renamed it meanwhile. */
export const withHere = (doc: Doc, h: Here): Doc => put(drop(doc, Object.entries(h.gone ?? {}).filter(([id]) => doc.classes.some((c) => c.id === nowId(doc.aka, id)))), h.classes, (id) => own(h.edited, id) ?? (h.updated || 1), false);
/** A whole list an older Aevos wrote. One that isn't in it was removed there only if that Aevos had surely seen it: its list has a
 *  class that a newer Aevos added at the same time or later. Else it just didn't know it, and it stays. */
export function withOld(doc: Doc, list: Klass[], at: number): Doc {
  const has = new Set(list.map((c) => nowId(doc.aka, c.id))), few = doc.classes.length + Object.keys(doc.gone).length <= OLD_MOST;
  const removed = few ? doc.classes.filter((m) => !has.has(m.id) && !list.some((c) => sameClass(c, m)) && doc.classes.some((e) => !e.old && e.seq >= m.seq && has.has(e.id))) : [];
  return put(drop(doc, removed.map((m) => [m.id, at])), list, () => at, true);
}
export function docFrom(v: unknown): Doc | null {
  const d = v as Partial<Doc> | null;
  if (!d || typeof d !== "object" || d.v !== 1 || !Array.isArray(d.classes)) return null;
  const obj = <T>(o: unknown, ok: (x: unknown) => boolean) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([, x]) => ok(x))) as Record<string, T>;
  return { v: 1, seq: Number(d.seq) || 0, all: Number(d.all) || 0, gone: obj<number>(d.gone, (x) => typeof x === "number"), aka: obj<string>(d.aka, (x) => typeof x === "string"), classes: d.classes.filter((c) => c && typeof c.id === "string" && typeof c.name === "string").map((c) => ({ ...c, code: String(c.code ?? ""), at: Number(c.at) || 1, seq: Number(c.seq) || 0 })) };
}

// ---- the exchange ----
type Row = { item_id: string; updated: number | string; deleted: boolean; data?: unknown };
export type ClassDeps = {
  uid: () => string | null;
  /** null: it didn't work */
  rest: (path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<unknown>;
  load: () => Here;
  /** Keep this list here. `moved`: ids that are another class's now. `renamed`: names, for what goes by the name (notes). */
  keep: (l: Here, moved: Record<string, string>, renamed: [string, string][]) => void;
  now?: () => number;
};
/** "changed": the list here is another one now. */
export async function syncClasses(d: ClassDeps): Promise<"ok" | "changed" | "off"> {
  const uid = d.uid(), now = d.now ?? Date.now;
  if (!uid) return "off";
  const own1 = `user_id=eq.${uid}&kind=eq.classes`;
  const rest: ClassDeps["rest"] = async (p, i) => { const r = d.uid() === uid ? await d.rest(p, i) : null; return d.uid() === uid ? r : null; };
  const write = async (id: string, was: number | null, updated: number, data: unknown): Promise<boolean | null> => {
    const r = was === null
      ? await rest("sync_items?on_conflict=user_id,kind,item_id&select=item_id", { method: "POST", body: [{ user_id: uid, kind: "classes", item_id: id, updated, deleted: false, data }], prefer: "resolution=ignore-duplicates,return=representation" })
      : await rest(`sync_items?${own1}&item_id=eq.${id}&updated=eq.${was}&select=item_id`, { method: "PATCH", body: { updated, deleted: false, data }, prefer: "return=representation" });
    return r === null ? null : Array.isArray(r) && r.length > 0;
  };
  for (let i = 0; i < 8; i++) {
    const rows = (await rest(`sync_items?select=item_id,updated,deleted,data&${own1}&limit=10`)) as Row[] | null;
    if (!Array.isArray(rows)) return "off";
    const L = rows.find((r) => r.item_id === "list"), A = rows.find((r) => r.item_id === "all"), here = d.load(), seen = JSON.stringify(here);
    const first = docFrom(L?.data) ?? emptyDoc(), oldList = A && !A.deleted ? (A.data as { classes?: unknown } | null)?.classes : null;
    if (!L && !A && !here.classes.length && !Object.keys(here.gone ?? {}).length) return "ok";
    let doc = first;
    if (A && Number(A.updated) !== first.all && Array.isArray(oldList)) doc = withOld(doc, (oldList as Klass[]).filter((c) => c && typeof c.id === "string" && typeof c.name === "string").map((c) => ({ ...c, code: String(c.code ?? "") })), Number(A.updated));
    doc = withHere(doc, here);
    if (!L || !A || A.deleted || Number(A.updated) !== first.all || JSON.stringify(doc) !== JSON.stringify(first)) {
      const at = Math.max(now(), Number(L?.updated ?? 0) + 1, Number(A?.updated ?? 0) + 1);
      doc = { ...doc, seq: first.seq + 1, all: at };
      const one = await write("list", L ? Number(L.updated) : null, at, doc);
      if (one === null) return "off";
      if (!one) continue; // (another device was first: read it, join, again)
      const two = await write("all", A ? Number(A.updated) : null, at, { classes: doc.classes.map(only) });
      if (two === null) return "off"; // (the next look puts that right)
      if (!two) continue;
    }
    if (JSON.stringify(d.load()) !== seen) continue; // (changed here meanwhile: that goes up first)
    // what is here in its own order, then what is new
    const by = new Map(doc.classes.map((c) => [c.id, c])), order = [...new Set([...here.classes.map((c) => nowId(doc.aka, c.id)), ...doc.classes.map((c) => c.id)])].flatMap((id) => by.get(id) ?? []);
    const renamed = here.classes.flatMap((c): [string, string][] => { const n = by.get(nowId(doc.aka, c.id)); return n && n.name !== c.name ? [[c.name, n.name]] : []; });
    const next: Here = { classes: order.map(only), active: here.active && nowId(doc.aka, here.active), updated: doc.all, edited: Object.fromEntries(order.map((c) => [c.id, c.at])), gone: {}, aka: doc.aka, off: offIds(doc) };
    const same = JSON.stringify(next.classes) === JSON.stringify(here.classes.map(only)), quiet = same && JSON.stringify([next.edited, next.aka, {}, next.off]) === JSON.stringify([here.edited ?? {}, here.aka ?? {}, here.gone ?? {}, here.off ?? []]);
    if (!quiet) d.keep(next, Object.fromEntries(Object.keys(doc.aka).map((id) => [id, nowId(doc.aka, id)])), renamed);
    return same ? "ok" : "changed";
  }
  return "off";
}
