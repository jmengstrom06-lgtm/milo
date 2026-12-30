// The student's chats, on every device they sign in on. The window keeps the chats (they work offline exactly as before); this
// sends what changed to their account and brings back what another device added.
//
// - Two copies of a chat are joined, never one picked over the other (chatShape.ts).
// - A row is written only over the version that was read. Another device was first: read, join, try again.
// - A deleted chat is deleted everywhere, for good, also when another device added to it meanwhile without internet.
// - A chat that is only missing here (this Mac's list is full) is never deleted on the account.
// - What came down is noted as "seen" only when the window says it has it, so a crash in between loses nothing.
// - A server that doesn't know chats yet is asked once per start, and then left alone.
import { CHAT_ID, chatFrom, FORGOT_ROW, headOf, idOf, join, rowsOf, stamp, type Chat } from "./chatShape";

/** What the window says: the chats it has (id and stamp), the ones it was asked for or knows changed, and what they deleted. */
export type ChatAsk = { have: Record<string, string>; chats: Chat[]; gone: string[]; forgot: number; /** the last answer it has taken in */ ack?: number; /** how many chats it keeps at most, and the time of its oldest when it is full (0: there is room) */ most: number; oldest: number; /** the files its chats use */ files: string[] };
export type ChatSay = {
  /** guest: no email yet, so nothing is sent. old: the server doesn't keep chats yet. off: no connection just now */
  state: "ok" | "guest" | "old" | "off";
  down: Chat[];
  gone: string[];
  /** deletes the account has now (or never needed): the window can forget about those */
  goneOk: string[];
  want: string[];
  /** there is more to bring down: ask again right away */
  more: boolean;
  forgot: number;
  /** how far the server's clock is ahead of this one's */
  ahead?: number;
  ack: number;
  /** no room in the account for more files */
  full?: true;
};
type Seen = { rev: number; gone?: 1; /** the messages in it */ ids?: string[]; /** a chat's own row: what it says, in a few letters */ says?: string };
export type ChatState = { v: 1; uid: string; cursor: string; forgot: number; rows: Record<string, Seen>; sent: Record<string, string> };
type Res = { status: number; data: unknown };
export type ChatDeps = {
  /** the account these chats belong to, or null: signed out, someone else's, or nothing may be sent now */
  who: () => { id: string; guest: boolean } | null;
  rest: (path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<Res>;
  load: () => unknown;
  save: (s: ChatState) => void;
  now?: () => number;
  /** how far the server's clock is ahead of this one's. Undefined: not known yet */
  ahead?: () => number | undefined;
  log?: (what: string, d: Record<string, unknown>) => void;
};
type Row = { item_id: string; rev: number; updated: number; deleted: boolean; synced_at: string; data: unknown };

const PAGE = 1000, DOWN = 60, WANT = 40, TRIES = 6, LOOK_BACK = 10 * 60e3, OLD_AGAIN = 6 * 3600e3;
const q = (ids: string[]) => encodeURIComponent(ids.map((id) => `"${id}"`).join(","));
const chatOf = (item: string) => item.split("/")[0];
class Off extends Error {}
const ok = (r: Res) => r.status >= 200 && r.status < 300;
const empty = (uid: string): ChatState => ({ v: 1, uid, cursor: "", forgot: 0, rows: {}, sent: {} });

export function makeChatSync(d: ChatDeps) {
  const now = d.now ?? Date.now, log = d.log ?? (() => {});
  let state: ChatState | null = null, pending: { n: number; rows: Record<string, Seen>; sent: Record<string, string>; cursor: string } | null = null, kept = "";
  let n = Math.floor(now() / 1000) % 1e6, oldAt = 0, whole = true, line: Promise<unknown> = Promise.resolve();
  /** chats the server said no to, as they were then: not sent again until they change */
  const refused = new Map<string, string>();

  const stateFor = (uid: string): ChatState => {
    if (state?.uid === uid) return state;
    const s = d.load() as ChatState | null;
    pending = null;
    whole = true;
    refused.clear();
    return (state = s?.v === 1 && s.uid === uid && s.rows && s.sent ? s : empty(uid));
  };
  const keep = (s: ChatState) => {
    const t = JSON.stringify(s);
    if (t !== kept) d.save(s), (kept = t); // (nothing new: nothing is written)
  };
  const say = (state: ChatSay["state"], more: Partial<ChatSay> = {}): ChatSay => ({ state, down: [], gone: [], goneOk: [], want: [], more: false, forgot: 0, ack: 0, ...more });

  async function run(a: ChatAsk): Promise<ChatSay> {
    const me = d.who();
    if (!me) return say("off");
    if (me.guest) return say("guest");
    if (oldAt && now() - oldAt < OLD_AGAIN) return say("old");
    const uid = me.id, s = stateFor(uid), mineOnly = `user_id=eq.${uid}&kind=eq.chat`;
    /** Still the same student, with nothing in between? (they can sign out while the internet is slow) */
    const rest: ChatDeps["rest"] = async (path, init) => {
      if (d.who()?.id !== uid) throw new Off("signed out");
      const r = await d.rest(path, init);
      if (d.who()?.id !== uid || r.status === 0 || r.status === 401 || r.status === 429 || r.status >= 500) throw new Off(String(r.status));
      return r;
    };
    if (pending && a.ack === pending.n) (Object.assign(s.rows, pending.rows), Object.assign(s.sent, pending.sent), pending.cursor && ((s.cursor = pending.cursor), (whole = false)), keep(s));
    pending = null;

    // ---- what is new on the account: only the list, never the words ----
    const from = whole || !s.cursor ? "" : new Date(Date.parse(s.cursor) - LOOK_BACK).toISOString(), list = new Map<string, Row>();
    let cursor = s.cursor;
    for (let after = from, last = ""; ; ) {
      const next = last ? `&or=${encodeURIComponent(`(synced_at.gt."${after}",and(synced_at.eq."${after}",item_id.gt."${last}"))`)}` : after ? `&synced_at=gte.${encodeURIComponent(after)}` : "";
      const r = await rest(`sync_items?select=item_id,rev,updated,deleted,synced_at&${mineOnly}${next}&order=synced_at.asc,item_id.asc&limit=${PAGE}`);
      if (r.status === 400) return (oldAt = now()), log("old_server", {}), say("old");
      if (!ok(r) || !Array.isArray(r.data)) throw new Off(String(r.status));
      const page = r.data as Row[];
      for (const x of page) list.set(x.item_id, { ...x, rev: Number(x.rev), updated: Number(x.updated) });
      if (page.length) (({ synced_at: after, item_id: last } = page[page.length - 1]), (cursor = after));
      if (page.length < PAGE) break;
    }
    const f = list.get(FORGOT_ROW);
    list.delete(FORGOT_ROW);
    if (f && f.updated > s.forgot) s.forgot = f.updated;

    // ---- deletes ----
    const gonePieces = (id: string) => { for (const k of Object.keys(s.rows)) if (k.startsWith(`${id}/`)) delete s.rows[k]; };
    const isGone = (id: string) => !!s.rows[id]?.gone, dead = (id: string, rev: number) => (gonePieces(id), delete s.sent[id], (s.rows[id] = { rev, gone: 1 }));
    for (const x of list.values()) if (x.deleted && !isGone(x.item_id)) dead(x.item_id, x.rev);
    const goneOk: string[] = [];
    for (const id of new Set(a.gone.filter((x) => CHAT_ID.test(x)))) {
      if (!isGone(id)) {
        const r = await rest(`sync_items?${mineOnly}&item_id=eq.${id}&deleted=eq.false&select=rev`, { method: "PATCH", body: { deleted: true, data: null, updated: now() }, prefer: "return=representation" });
        if (!ok(r)) throw new Off(String(r.status));
        const got = (r.data as Row[] | null)?.[0];
        // its own row isn't there. Pieces of it may be, or be on their way still: a deleted row clears them and keeps them out
        if (!got) {
          const w = await rest("sync_items?on_conflict=user_id,kind,item_id&select=rev", { method: "POST", body: [{ user_id: uid, kind: "chat", item_id: id, updated: now(), deleted: true, data: null }], prefer: "resolution=ignore-duplicates,return=representation" });
          if (!ok(w) && w.status !== 413) throw new Off(String(w.status));
        }
        dead(id, Number(got?.rev) || 1);
        refused.clear(); // (there may be room again)
      }
      goneOk.push(id);
    }
    if (a.forgot > s.forgot) {
      const body = { user_id: uid, kind: "chat", item_id: FORGOT_ROW, updated: a.forgot, deleted: false, data: { v: 1, at: a.forgot } };
      const had = f || s.forgot ? await rest(`sync_items?${mineOnly}&item_id=eq.${encodeURIComponent(FORGOT_ROW)}&updated=lt.${a.forgot}&select=updated`, { method: "PATCH", body: { updated: a.forgot, data: body.data }, prefer: "return=representation" }) : null;
      const r = had ?? (await rest("sync_items?on_conflict=user_id,kind,item_id&select=updated", { method: "POST", body: [body], prefer: "resolution=ignore-duplicates,return=representation" }));
      const got = ok(r) ? (r.data as Row[] | null)?.[0] : undefined;
      if (got) s.forgot = Number(got.updated); // (the server never takes a moment that hasn't been yet)
      // (another device was first and this one hasn't seen it: the next look brings it, and then it is written over)
    }
    keep(s);

    // ---- down: the chats with a row this Mac hasn't seen ----
    const rows: Record<string, Seen> = {}, sent: Record<string, string> = {}, down = new Map<string, Chat>();
    const here = (item: string) => rows[item] ?? s.rows[item], skipped = new Set<string>();
    const news = new Map<string, number>();
    for (const x of list.values()) if (!x.deleted && !isGone(chatOf(x.item_id)) && here(x.item_id)?.rev !== x.rev && CHAT_ID.test(chatOf(x.item_id))) news.set(chatOf(x.item_id), Math.max(news.get(chatOf(x.item_id)) ?? 0, x.updated));
    // newest first. When the list here is full, a chat older than all of it would only be dropped again: it stays on the account
    const wanted = [...news].sort((x, y) => y[1] - x[1]).filter(([id, at], i) => id in a.have || (at > a.oldest && i < a.most) || (skipped.add(id), false)).map(([id]) => id);
    for (const x of list.values()) if (skipped.has(chatOf(x.item_id))) s.rows[x.item_id] = { rev: x.rev, ...(x.item_id.includes("/") ? { ids: [] } : {}) };
    // (a new piece whose chat's own row hasn't followed: the device that sends it is halfway. Kept in mind, read with that row)
    const waits = (id: string) => { const l = [...list.values()].filter((x) => chatOf(x.item_id) === id && here(x.item_id)?.rev !== x.rev); return id in a.have && !l.some((x) => x.item_id === id) && (l.forEach((x) => (s.rows[x.item_id] = { rev: 0 })), true); };
    const come = wanted.filter((id) => !waits(id)), now60 = come.slice(0, DOWN), more = come.length > DOWN;
    /** The rows of these chats, read now: only the new ones of a chat that is here (`have`), all of any other. */
    const read = async (ids: string[]): Promise<Map<string, Row[]>> => {
      const known = [...new Set([...list.keys(), ...Object.keys(s.rows), ...Object.keys(rows)])].filter((k) => k.includes("/")), fresh = (k: string) => !(chatOf(k) in a.have) || !here(k)?.rev || (list.has(k) && here(k)!.rev !== list.get(k)!.rev);
      const items = ids.flatMap((id) => [id, ...known.filter((k) => k.startsWith(`${id}/`) && fresh(k))]), out = new Map<string, Row[]>();
      for (let i = 0; i < items.length; i += 15) {
        const r = await rest(`sync_items?select=item_id,rev,updated,deleted,data&${mineOnly}&item_id=in.(${q(items.slice(i, i + 15))})`);
        if (!ok(r) || !Array.isArray(r.data)) throw new Off(String(r.status));
        for (const x of r.data as Row[]) out.set(chatOf(x.item_id), [...(out.get(chatOf(x.item_id)) ?? []), { ...x, rev: Number(x.rev) }]);
      }
      return out;
    };
    const saw = (l: Row[]) => { for (const x of l) rows[x.item_id] = { rev: x.rev, ids: ((x.data as { messages?: { id?: unknown }[] } | null)?.messages ?? []).map((m) => String(m?.id)), ...(x.item_id.includes("/") ? {} : { says: headOf(chatFrom(x.item_id, [x])) }) }; };
    for (const [id, l] of now60.length ? await read(now60) : []) {
      const head = l.find((x) => x.item_id === id);
      if (head?.deleted) { dead(id, head.rev); continue; }
      const c = chatFrom(id, l);
      if (!c) { for (const x of l) if (x.item_id !== id) s.rows[x.item_id] = { rev: 0 }; continue; } // (its pieces are there and it isn't yet: the device that sends it is halfway)
      saw(l);
      down.set(id, c);
      sent[id] = stamp(c);
    }

    // ---- up ----
    /** Read it again and join: another device wrote it meanwhile. Null: it was deleted. */
    const again = async (c: Chat): Promise<Chat | null> => {
      // (its pieces too, also ones this Mac has never heard of)
      const l0 = await rest(`sync_items?select=item_id,rev,updated,deleted,synced_at&${mineOnly}&item_id=like.${encodeURIComponent(`${c.id.replace(/_/g, "\\_")}/*`)}`);
      if (Array.isArray(l0.data)) for (const x of l0.data as Row[]) list.set(x.item_id, { ...x, rev: Number(x.rev), updated: Number(x.updated) });
      const l = (await read([c.id])).get(c.id) ?? [], head = l.find((x) => x.item_id === c.id);
      if (head?.deleted) return dead(c.id, head.rev), null;
      saw(l);
      if (!head) return delete rows[c.id], delete s.rows[c.id], c;
      const there = chatFrom(c.id, l);
      if (!there) return c;
      down.set(c.id, down.has(c.id) ? join(down.get(c.id)!, there) : there);
      return join(c, there);
    };
    let sentN = 0, conflicts = 0;
    const post = async (l: { item_id: string; updated: number; data: unknown }[]): Promise<Set<string> | null> => {
      const r = await rest("sync_items?on_conflict=user_id,kind,item_id&select=item_id", { method: "POST", body: l.map((x) => ({ user_id: uid, kind: "chat", item_id: x.item_id, updated: x.updated, deleted: false, data: x.data })), prefer: "resolution=ignore-duplicates,return=representation" });
      return ok(r) && Array.isArray(r.data) ? new Set((r.data as Row[]).map((x) => x.item_id)) : null;
    };
    const no = (c: Chat) => (refused.set(c.id, stamp(c)), log("refused", { n: c.messages.length }));
    const wrote = (c: Chat, item: string, rev: number, ids?: string[], says?: string) => {
      // (what is in `rows` waits until the window has what came down with it)
      (down.has(c.id) ? rows : s.rows)[item] = { rev, ...(ids ? { ids } : {}), ...(says ? { says } : {}) };
      if (item === c.id) (((down.has(c.id) ? sent : s.sent)[c.id] = stamp(c)), sentN++, refused.delete(c.id));
    };
    /** Its pieces first, then its own row. True: done with it, one way or the other. */
    const put = async (first: Chat): Promise<void> => {
      let c: Chat | null = first;
      for (let i = 0; i < TRIES && c; i++) {
        if (down.has(c.id)) c = join(c, down.get(c.id)!);
        // the account has lines this window doesn't know, though they were here once (a power cut can cost the window its last
        // seconds): read all of the chat again, never write over them
        const has = new Set([...c.messages.map(idOf), ...(c.cut ?? [])]), all = Object.entries({ ...s.rows, ...rows }).filter(([k]) => chatOf(k) === c!.id);
        if (all.some(([, x]) => x.ids?.some((m) => !has.has(m)))) {
          for (const [k] of all) rows[k] = { rev: 0 };
          c = await again(c);
          continue;
        }
        const mine = Object.entries({ ...s.rows, ...rows }).filter(([k]) => k.startsWith(`${c!.id}/`));
        const { pieces, head } = rowsOf(c, new Set(mine.flatMap(([, x]) => x.ids ?? [])), 1 + Math.max(0, ...mine.map(([k]) => Number(k.split("/")[1]) || 0)));
        let lost = false;
        for (let i = 0; i < pieces.length && !lost; i += 8) {
          const some = pieces.slice(i, i + 8), did = await post(some);
          if (!did) return no(c);
          for (const p of some) if (did.has(p.item_id)) wrote(c, p.item_id, 1, p.ids); else lost = true;
        }
        const rev = here(c.id)?.rev, says = headOf(chatFrom(c.id, [head]));
        // (the account says the same already: nothing to send)
        if (!lost && !pieces.length && rev !== undefined && here(c.id)!.says === says) return void ((down.has(c.id) ? sent : s.sent)[c.id] = stamp(c));
        if (!lost && rev === undefined) {
          const did = await post([head]);
          if (!did) return no(c);
          if (did.has(c.id)) return wrote(c, c.id, 1, head.ids, says);
        } else if (!lost) {
          const r = await rest(`sync_items?${mineOnly}&item_id=eq.${c.id}&rev=eq.${rev}&select=rev`, { method: "PATCH", body: { updated: head.updated, data: head.data }, prefer: "return=representation" });
          if (!ok(r)) return no(c);
          const got = (r.data as Row[] | null)?.[0];
          if (got) return wrote(c, c.id, Number(got.rev), head.ids, says);
        }
        conflicts++;
        c = await again(c);
      }
    };
    const off = new Set(a.gone);
    const up = a.chats.filter((c) => CHAT_ID.test(c.id) && !off.has(c.id) && !isGone(c.id) && Array.isArray(c.messages));
    // chats the account has never seen go together, as many as fit in one request
    let batch: { c: Chat; item_id: string; updated: number; data: unknown; ids: string[] }[] = [], size = 0;
    const one: Chat[] = [];
    const flush = async () => {
      const l = batch;
      (batch = []), (size = 0);
      if (!l.length) return;
      const did = await post(l);
      for (const x of l) if (did?.has(x.c.id)) wrote(x.c, x.c.id, 1, x.ids, headOf(chatFrom(x.c.id, [x]))); else one.push(x.c); // (there already, or one of them was refused: one by one)
    };
    for (const c of up) {
      const r = here(c.id) || down.has(c.id) ? null : rowsOf(c, new Set(), 1), b = r && !r.pieces.length ? JSON.stringify(r.head.data).length : 0;
      if (!b) { one.push(c); continue; }
      if (size + b > 1_500_000 || batch.length >= 40) await flush();
      batch.push({ c, ...r!.head }), (size += b);
    }
    let broke: Error | null = null;
    try {
      await flush();
      for (const c of one) await put(c);
    } catch (e) {
      broke = e as Error; // (what did go up, and what came down, still counts)
    }
    if (d.who()?.id !== uid) return say("off");
    if (!more && !broke && !down.size) (s.cursor = cursor), (whole = false);
    keep(s);
    const had = (id: string) => sent[id] ?? s.sent[id], now0 = new Set([...down.keys(), ...a.gone]);
    const want = Object.keys(a.have).filter((id) => CHAT_ID.test(id) && !isGone(id) && !now0.has(id) && had(id) !== a.have[id] && refused.get(id) !== a.have[id] && !a.chats.some((c) => c.id === id && stamp(c) === a.have[id]));
    if (down.size) pending = { n: ++n, rows, sent, cursor: more || broke ? "" : cursor };
    if (sentN || down.size || conflicts || goneOk.length) log("chats", { up: sentN, down: down.size, conflicts, deleted: goneOk.length });
    return { state: broke ? "off" : "ok", down: [...down.values()], gone: Object.keys(a.have).filter(isGone), goneOk, want: want.slice(0, WANT), more, forgot: s.forgot, ack: pending?.n ?? 0 };
  }

  return {
    /** One at a time, in the order they were asked. Never throws. */
    exchange(a: ChatAsk): Promise<ChatSay> {
      const mine = line.then(() => run(a)).then((r) => { const x = d.ahead?.(); return x === undefined ? r : { ...r, ahead: x }; }).catch((e) => (e instanceof Off || log("error", { error: (e as Error).message.slice(0, 120) }), say("off")));
      line = mine;
      return mine;
    },
  };
}
/** What a window sent, made into an ask. */
export function askFrom(v: unknown): ChatAsk {
  const o = (v && typeof v === "object" ? v : {}) as Partial<ChatAsk>, n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  const chats = (Array.isArray(o.chats) ? o.chats : []).filter((c) => c && typeof c.id === "string" && typeof c.title === "string" && Array.isArray(c.messages) && Number.isFinite(c.at));
  return { have: o.have && typeof o.have === "object" ? o.have : {}, chats, gone: (Array.isArray(o.gone) ? o.gone : []).filter((x) => typeof x === "string"), forgot: n(o.forgot), ...(o.ack ? { ack: n(o.ack) } : {}), most: n(o.most) || 400, oldest: n(o.oldest), files: (Array.isArray(o.files) ? o.files : []).filter((x) => typeof x === "string") };
}
