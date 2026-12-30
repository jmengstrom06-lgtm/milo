// A chat as it travels: one stable id for every message, how two copies of the same chat become one, and the rows it is kept
// in on the account (docs/sync-shapes.md). Used by the window that keeps the chats and by the main process that sends them.
// Pure (tests/chatShape.test.ts).
/** Something Milo made with a message, shown under it (madeList.ts `Made`). */
type MadeMark = { id: string; app: "sketch" | "sheet" | "study" | "planner" | "doc" | "slides" | "note"; title: string; classId: string | null };
export type Msg = { /** its name on every device */ id?: string; role: "user" | "milo" | "work"; text: string; at: number; /** where it stands in the chat, and when it was by the server's clock, when that isn't `at` */ t?: number; made?: MadeMark };
export type Chat = {
  id: string;
  title: string;
  /** when they renamed it */
  titleAt?: number;
  classId: string | null;
  /** they chose the class themselves (or "no class"): never guessed again */
  set?: true;
  /** when they chose it */
  classAt?: number;
  at: number;
  messages: Msg[];
  /** the files this chat uses (kept in main: chatFiles.ts), and when the last of them was added */
  files?: { id: string; title: string; at?: number }[];
  filesAt?: number;
  /** the messages and files that were taken out, so no other device brings them back */
  cut?: string[];
};
/** A chat's id, as every app may make one. Anything else stays on the computer it is on. */
export const CHAT_ID = /^[A-Za-z0-9_-]{1,60}$/;
/** The row that says when they last said "forget everything". Not a chat. */
export const FORGOT_ROW = "~forgot";
const ROW_MAX = 60_000, TEXT_MAX = 150_000; // bytes. A chat's own row is sent again with every line, so it stays small (the server would take 600,000)
/** A new chat's id. Two devices can start one in the same millisecond, and those are two chats. */
export const newChatId = (): string => `c${Date.now().toString(36)}${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("")}`;
const CUT_MARK = "\n\n(This was longer. All of it is on the computer it was written on.)";

/** 106 bits of the words, the same on every device. (cyrb53, twice) */
function hash(s: string): string {
  const one = (seed: number) => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };
  return `${one(7)}${one(99)}`;
}
/** A message's own name: what it was given, else made from who said it, when, and the words. */
export const idOf = (m: Msg): string => m.id ?? `m${hash(`${m.role}|${m.at}|${m.text}`)}`;
/** Where a message stands in its chat: its time by the server's clock (a device's own can be wrong), and after the one before it. */
export const placeOf = (m: Msg): number => m.t ?? m.at;
const byPlace = (a: Msg, b: Msg) => placeOf(a) - placeOf(b) || (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0);

/** Every message named, and placed after the one it was written under. */
function named(l: Msg[], before: ReadonlySet<string> | null, ahead = 0): Msg[] {
  let last = -Infinity, same = true;
  const seen = new Set<string>();
  const out = l.flatMap((m) => {
    const id = idOf(m);
    if (seen.has(id)) return (same = false), []; // (the very same line, twice)
    seen.add(id);
    const fresh = !!before && !before.has(id), place = fresh && ahead ? m.at + ahead : placeOf(m), move = (!m.id || fresh) && place <= last;
    const x: Msg = m.id && !move && place === placeOf(m) ? m : { ...m, id, ...(move ? { t: last + 1 } : place !== placeOf(m) ? { t: place } : {}) };
    if (x !== m) same = false;
    last = Math.max(last, placeOf(x));
    return [x];
  });
  return same ? l : out;
}
/** A chat just read from the disk: every message has its name. The same object when nothing had to change. */
export function tidy(c: Chat): Chat {
  const messages = named(Array.isArray(c.messages) ? c.messages : [], null);
  return messages === c.messages ? c : { ...c, messages };
}
/** What they (or Milo) just did to a chat, written down so it can travel: new messages get a name and a place, the title and the
 *  class get the time they were chosen, and what was taken out is remembered as taken out. `was`: the same chat before.
 *  `ahead`: how far the server's clock is ahead of this device's. */
export function settle(was: Chat | undefined, c: Chat, now = Date.now(), ahead = 0): Chat {
  if (was === c) return c;
  const old = new Set((was?.messages ?? []).map(idOf)), messages = named(c.messages, old, ahead), here = new Set(messages.map(idOf)), files = new Set((c.files ?? []).map((f) => f.id));
  const out = [...[...old].filter((id) => !here.has(id)), ...(was?.files ?? []).filter((f) => !files.has(f.id)).map((f) => f.id)];
  const next = (t?: number) => Math.max(now + ahead, (t ?? 0) + 1);
  return {
    ...c,
    messages,
    ...(out.length ? { cut: [...new Set([...(c.cut ?? []), ...out])].sort() } : {}),
    ...(was && was.title !== c.title ? { titleAt: next(was.titleAt) } : {}),
    ...(was && (was.classId !== c.classId || !!was.set !== !!c.set) ? { classAt: next(was.classAt) } : {}),
  };
}

const max = (a?: number, b?: number) => Math.max(a ?? 0, b ?? 0);
/** Two copies of one chat, as one. The same whichever comes first, and joining again changes nothing. */
export function join(a: Chat, b: Chat): Chat {
  const cut = new Set([...(a.cut ?? []), ...(b.cut ?? [])]), all = new Map<string, Msg>(), files = new Map<string, NonNullable<Chat["files"]>[number]>();
  for (const m of [...a.messages, ...b.messages]) {
    const id = idOf(m), had = all.get(id);
    if (cut.has(id)) continue;
    // (one of them can be a shortened copy: the whole one is kept)
    const pick = !had || m.text.length > had.text.length || (m.text.length === had.text.length && JSON.stringify(wireMsg(m)) > JSON.stringify(wireMsg(had))) ? m : had;
    // (and the earlier place: one that stood in a time that hasn't been yet was put right on one of them)
    const place = had ? Math.min(placeOf(had), placeOf(m)) : placeOf(m);
    all.set(id, pick.id && placeOf(pick) === place ? pick : { ...pick, id, t: place });
  }
  for (const f of [...(a.files ?? []), ...(b.files ?? [])]) if (!cut.has(f.id) && JSON.stringify([f.at ?? 0, f.title]) > (files.has(f.id) ? JSON.stringify([files.get(f.id)!.at ?? 0, files.get(f.id)!.title]) : "")) files.set(f.id, f);
  const newer = (x?: number, y?: number, tieA = "", tieB = "") => (x ?? 0) > (y ?? 0) || ((x ?? 0) === (y ?? 0) && tieA >= tieB);
  const t = newer(a.titleAt, b.titleAt, a.title, b.title) ? a : b, k = newer(a.classAt, b.classAt, JSON.stringify([!!a.set, a.classId]), JSON.stringify([!!b.set, b.classId])) ? a : b;
  const filesAt = max(a.filesAt, b.filesAt), list = [...files.values()].sort((x, y) => (x.at ?? 0) - (y.at ?? 0) || (x.id < y.id ? -1 : 1));
  return {
    id: a.id,
    title: t.title,
    ...(t.titleAt ? { titleAt: t.titleAt } : {}),
    classId: k.classId,
    ...(k.set ? { set: true as const } : {}),
    ...(k.classAt ? { classAt: k.classAt } : {}),
    at: Math.max(a.at, b.at),
    ...(filesAt ? { filesAt } : {}),
    ...(list.length || a.files || b.files ? { files: list } : {}),
    ...(cut.size ? { cut: [...cut].sort() } : {}),
    messages: [...all.values()].sort(byPlace),
  };
}
/** Everything about a chat that travels, in a few letters: the same on two devices when they have the same chat. */
export const stamp = (c: Chat): string =>
  hash(JSON.stringify([c.title, c.titleAt ?? 0, c.classId ?? null, !!c.set, c.classAt ?? 0, c.at, c.filesAt ?? 0, (c.files ?? []).map((f) => f.id), c.cut ?? [], c.messages.map(idOf), c.messages.filter((m) => m.t !== undefined).map((m) => m.t)]));

/** Lines from a time that hasn't been yet (this device's clock was ahead when they were written, and nobody knew): put where they
 *  belong, so "forget everything" counts for them too. `now`: by the server's clock. The same list when there are none. (pure) */
export function putRight(l: Chat[], now: number, ahead: number): Chat[] {
  let same = true;
  const out = l.map((c) => {
    const end = c.messages.at(-1);
    if (!end || placeOf(end) <= now + 60e3) return c;
    same = false;
    let last = -Infinity;
    return { ...c, messages: c.messages.map((m) => {
      const p = placeOf(m) > now + 60e3 || last >= placeOf(m) ? Math.max(last + 1, Math.min(now, m.at + ahead)) : placeOf(m);
      last = p;
      return p === placeOf(m) ? m : { ...m, id: idOf(m), t: p };
    }) };
  });
  return same ? l : out;
}

/** What comes in from another device, put into the chats here. A chat that says the same stays the same object. */
export function takeIn(here: Chat[], down: Chat[], gone: string[]): Chat[] {
  const off = new Set(gone), by = new Map(down.filter((c) => !off.has(c.id)).map((c) => [c.id, c])), out: Chat[] = [];
  let same = true;
  for (const c of here) {
    if (off.has(c.id)) { same = false; continue; }
    const d = by.get(c.id);
    by.delete(c.id);
    const j = d ? join(c, d) : c;
    if (!d || (stamp(j) === stamp(c) && j.messages.every((m, i) => m.text === c.messages[i].text && m.t === c.messages[i].t))) out.push(c);
    else out.push(j), (same = false);
  }
  return same && !by.size ? here : [...by.values(), ...out];
}

// ---- rows ----
const bytes = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v)).length;
/** Too long to send: its first part, and a line that says so. (The whole of it stays where it was written.) */
function shorter(t: string): string {
  if (t.length * 3 <= TEXT_MAX || t.endsWith(CUT_MARK) || bytes(t) <= TEXT_MAX) return t;
  let n = Math.min(t.length, TEXT_MAX);
  while (bytes(t.slice(0, n)) > TEXT_MAX) n = Math.floor(n * 0.9);
  if (/[\uD800-\uDBFF]/.test(t[n - 1])) n--;
  return t.slice(0, n) + CUT_MARK;
}
// (the server can't hold a zero letter or half a letter in its words)
const clean = (t: string) => t.replace(/\u0000/g, "").replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
/** Only what is listed here leaves the computer. */
export const wireMsg = (m: Msg) => ({
  id: idOf(m),
  role: m.role,
  at: m.at,
  ...(m.t !== undefined ? { t: m.t } : {}),
  text: shorter(clean(m.text)),
  ...(m.made ? { made: { id: m.made.id, app: m.made.app, title: clean(m.made.title), classId: m.made.classId } } : {}),
});
export type RowOut = { item_id: string; updated: number; data: unknown; ids: string[] };
/** The rows of a chat: its own, and pieces ("c1/2") for the older messages of a very long one. A piece is only ever added.
 *  `there`: the ids of the messages that are in pieces on the account already. `next`: the number for a new piece. `whole`: as it is, no pieces. */
export function rowsOf(c: Chat, there: ReadonlySet<string>, next: number, whole = false): { pieces: RowOut[]; head: RowOut } {
  const left = c.messages.filter((m) => !there.has(idOf(m))).map(wireMsg), sizes = left.map((m) => bytes(m) + 40), pieces: RowOut[] = [];
  const base = {
    v: 1,
    title: clean(c.title).slice(0, 400),
    ...(c.titleAt ? { titleAt: c.titleAt } : {}),
    classId: c.classId ?? null,
    ...(c.set ? { set: true } : {}),
    ...(c.classAt ? { classAt: c.classAt } : {}),
    at: c.at,
    ...(c.filesAt ? { filesAt: c.filesAt } : {}),
    ...(c.files ? { files: c.files.map((f) => ({ id: f.id, title: clean(f.title), ...(f.at ? { at: f.at } : {}) })) } : {}),
    ...(c.cut?.length ? { cut: c.cut } : {}),
  };
  let total = bytes(base) + sizes.reduce((a, b) => a + b, 0), from = 0;
  if (total > ROW_MAX && !whole)
    while (total > ROW_MAX / 2 && from < left.length) {
      let size = 0, to = from;
      while (to < left.length && (to === from || size + sizes[to] <= ROW_MAX) && total - size > ROW_MAX / 2) size += sizes[to++];
      const part = left.slice(from, to);
      pieces.push({ item_id: `${c.id}/${next++}`, updated: c.at, data: { v: 1, of: c.id, messages: part }, ids: part.map((m) => m.id) });
      from = to;
      total -= size;
    }
  const rest = left.slice(from);
  return { pieces, head: { item_id: c.id, updated: c.at, data: { ...base, messages: rest }, ids: rest.map((m) => m.id) } };
}

/** What a chat's own row says, in a few letters: the same however the server gives it back. */
export const headOf = (c: Chat | null): string => (c ? hash(JSON.stringify(rowsOf(c, new Set(), 1, true).head.data)) : "");

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined);
const FILE_ID = /^[0-9a-f-]{36}$/, APPS = /^(?:sketch|sheet|study|planner|note|doc|slides)$/;
function msgIn(v: unknown): Msg[] {
  const m = v as Partial<Msg> | null, at = num(m?.at);
  if (!m || typeof m.text !== "string" || !at || !["user", "milo", "work"].includes(String(m.role)) || typeof m.id !== "string" || !m.id || m.id.length > 80) return [];
  const d = m.made as Msg["made"] | undefined, t = num(m.t);
  return [{ id: m.id, role: m.role!, text: m.text, at, ...(t ? { t } : {}), ...(d && typeof d.id === "string" && APPS.test(String(d.app)) ? { made: { id: d.id.slice(0, 80), app: d.app, title: String(d.title ?? "").slice(0, 200), classId: typeof d.classId === "string" ? d.classId : null } } : {}) }];
}
/** A chat's rows, as they came from the account, looked at before they are shown. Null: its own row isn't among them, or isn't one. */
export function chatFrom(id: string, rows: { item_id: string; data: unknown }[]): Chat | null {
  const h = rows.find((r) => r.item_id === id)?.data as (Partial<Chat> & { v?: number }) | null | undefined, at = num(h?.at);
  if (!h || typeof h !== "object" || !at) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const c: Chat = {
    id,
    title: typeof h.title === "string" ? h.title : "Chat",
    ...(num(h.titleAt) ? { titleAt: num(h.titleAt) } : {}),
    classId: typeof h.classId === "string" ? h.classId : null,
    ...(h.set === true ? { set: true as const } : {}),
    ...(num(h.classAt) ? { classAt: num(h.classAt) } : {}),
    at,
    ...(num(h.filesAt) ? { filesAt: num(h.filesAt) } : {}),
    ...(Array.isArray(h.files) ? { files: h.files.flatMap((f) => (f && FILE_ID.test(String(f.id)) ? [{ id: String(f.id), title: String(f.title ?? "A file").slice(0, 200), ...(num(f.at) ? { at: num(f.at) } : {}) }] : [])) } : {}),
    ...(list(h.cut).length ? { cut: list(h.cut).filter((x): x is string => typeof x === "string") } : {}),
    messages: rows.flatMap((r) => (r.item_id === id || r.item_id.startsWith(`${id}/`) ? list((r.data as { messages?: unknown } | null)?.messages) : [])).flatMap(msgIn),
  };
  return join(c, { ...c, messages: [] }); // (in order, once each, without what was taken out)
}
