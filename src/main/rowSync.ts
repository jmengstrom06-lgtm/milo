// Small things that follow the student's account, each one row in sync_items: dates (dueSync.ts), how they write (voiceSync.ts),
// notes (noteSync.ts). One way of reading and writing for all three, on the Mac and on the phone. Pure: who is signed in, the
// internet and the disk are handed in.
// - Two copies of a row are joined by its own rule. A row is written only over the version that was read; another device was
//   first: read, join, try again.
// - Deleted stays deleted. A row this app can't read (a newer Aevos wrote it) is left alone.
// - A guest sends nothing. A server that doesn't know these rows yet is asked again hours later.
export type Res = { status: number; data: unknown };
export type RowState = { v: 1; uid: string; seen: Record<string, { rev: number; /** what the account has, as text. "": deleted. "?": can't be read here */ is: string }> };
export type RowHost = {
  who: () => { id: string; guest: boolean } | null;
  rest: (path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<Res>;
  /** what was seen on the account, kept on this device */
  load: () => unknown;
  save: (s: RowState) => void;
  /** the server's clock, or this device's */
  now?: () => number;
  log?: (what: string, d: Record<string, unknown>) => void;
};
export type RowRules<B, T> = {
  kind: "due" | "voice" | "note";
  /** the student's own copy on this device. `set` false: it couldn't be written down */
  book: { get: () => B; set: (b: B) => boolean };
  /** What this device has, to be on the account. null: deleted here */
  rows: (b: B) => Map<string, { data: T | null; updated: number }>;
  /** One row of the account, joined into it. null: deleted there. The same book back: nothing new. `seen`: what the account had when this
   *  device last looked, as text (undefined: it never saw it) */
  take: (b: B, id: string, data: T | null, seen?: string) => B;
  /** What came in, made safe, its keys always in the same order. null: not something this app can read */
  clean: (raw: unknown, id: string) => T | null;
};
export type RowSaid = { state: "ok" | "off" | "old" | "guest"; /** something here is different now */ changed: boolean; /** no room in the account */ full?: true };
type Row = { item_id: string; rev: number | string; updated: number | string; deleted: boolean; data?: unknown };
const ID = /^[A-Za-z0-9_-]{1,60}$/, PAGE = 1000, AGAIN = 6 * 3600e3;

/** Exchange now. One at a time, never throws. `pending`: the rows here that the account doesn't have like this yet (new, changed or deleted). */
export type RowSync = (() => Promise<RowSaid>) & { pending: () => string[] };
export function makeRowSync<B, T>(d: RowHost, r: RowRules<B, T>): RowSync {
  const now = d.now ?? Date.now, log = d.log ?? (() => {}), refused = new Map<string, { is: string; at: number }>();
  let oldAt = 0, line: Promise<unknown> = Promise.resolve();
  async function run(): Promise<RowSaid> {
    const me = d.who();
    if (!me) return { state: "off", changed: false };
    if (me.guest) return { state: "guest", changed: false };
    if (oldAt && now() - oldAt < AGAIN) return { state: "old", changed: false };
    const had = d.load() as RowState | null, s: RowState = had?.v === 1 && had.uid === me.id && had.seen ? structuredCloneish(had) : { v: 1, uid: me.id, seen: {} }, before = JSON.stringify(s);
    const own = `user_id=eq.${me.id}&kind=eq.${r.kind}`;
    let changed = false, full = false;
    const rest: RowHost["rest"] = async (p, i) => {
      const a = d.who()?.id === me.id ? await d.rest(p, i) : { status: 0, data: null };
      return d.who()?.id === me.id ? a : { status: 0, data: null };
    };
    const ok = (a: Res) => a.status >= 200 && a.status < 300;
    const done = (state: RowSaid["state"]): RowSaid => (d.who()?.id === me.id && JSON.stringify(s) !== before && d.save(s), { state, changed, ...(full ? { full: true as const } : {}) });
    for (let round = 0; round < 5; round++) {
      // what is there
      const there = new Map<string, Row>();
      for (let last = ""; ; ) {
        const a = await rest(`sync_items?select=item_id,rev,updated,deleted&${own}${last ? `&item_id=gt.${encodeURIComponent(last)}` : ""}&order=item_id.asc&limit=${PAGE}`);
        if (a.status === 400) return (oldAt = now()), done("old");
        if (!ok(a) || !Array.isArray(a.data)) return done("off");
        for (const x of a.data as Row[]) if (ID.test(x.item_id)) there.set(x.item_id, x);
        if (a.data.length < PAGE) break;
        last = (a.data as Row[])[a.data.length - 1].item_id;
      }
      // down
      const news = [...there.values()].filter((x) => s.seen[x.item_id]?.rev !== Number(x.rev));
      for (let i = 0; i < news.length; i += 25) {
        const some = news.slice(i, i + 25), live = some.filter((x) => !x.deleted), got: Row[] = some.filter((x) => x.deleted);
        if (live.length) {
          const a = await rest(`sync_items?select=item_id,rev,updated,deleted,data&${own}&item_id=in.(${encodeURIComponent(live.map((x) => `"${x.item_id}"`).join(","))})`);
          if (!ok(a) || !Array.isArray(a.data)) return done("off");
          got.push(...(a.data as Row[]));
        }
        // (joined with what is here at this very moment: the student may have typed something while this was coming)
        const was = r.book.get(), seen: RowState["seen"] = {};
        let b = was;
        for (const x of got) {
          const c = x.deleted ? null : r.clean(x.data, x.item_id);
          seen[x.item_id] = { rev: Number(x.rev), is: x.deleted ? "" : c ? JSON.stringify(c) : "?" };
          if (x.deleted || c) b = r.take(b, x.item_id, c, s.seen[x.item_id]?.is);
        }
        if (b !== was) { if (!r.book.set(b)) return done("off"); changed = true; }
        Object.assign(s.seen, seen);
      }
      // up
      let lost = false, up = 0;
      for (const [id, x] of r.rows(r.book.get())) {
        const seen = there.has(id) ? s.seen[id] : undefined, is = x.data ? JSON.stringify(x.data) : "", no = refused.get(id);
        if (!ID.test(id) || seen?.is === is || seen?.is === "?" || seen?.is === "" || (no?.is === is && now() - no.at < AGAIN)) continue;
        const row = { updated: Math.round(x.updated) || 1, deleted: !x.data, data: x.data };
        const w = seen
          ? await rest(`sync_items?${own}&item_id=eq.${id}&rev=eq.${seen.rev}&select=item_id,rev`, { method: "PATCH", body: row, prefer: "return=representation" })
          : await rest("sync_items?on_conflict=user_id,kind,item_id&select=item_id,rev", { method: "POST", body: [{ user_id: me.id, kind: r.kind, item_id: id, ...row }], prefer: "resolution=ignore-duplicates,return=representation" });
        if (w.status === 400 && /kind_check/.test(JSON.stringify(w.data))) return (oldAt = now()), done("old"); // (the server doesn't know this kind yet: not one try for each)
        if ([400, 403, 413].includes(w.status)) { refused.set(id, { is, at: now() }); full ||= w.status === 413; log(`${r.kind}_refused`, { status: w.status }); continue; }
        if (!ok(w)) return done("off");
        const got = (w.data as Row[] | null)?.[0];
        if (!got) { lost = true; continue; } // (another device was first: look again)
        s.seen[id] = { rev: Number(got.rev), is };
        up++;
        if (!x.data) refused.clear(); // (there may be room again)
      }
      if (up || news.length) log(r.kind, { up, down: news.length });
      if (!lost) return done("ok");
    }
    return done("ok");
  }
  const pending = (): string[] => {
    const id = d.who()?.id, had = d.load() as RowState | null, seen = had?.v === 1 && had.uid === id && had.seen ? had.seen : {};
    return [...r.rows(r.book.get())].flatMap(([k, x]) => { const is = seen[k]?.is; return is === (x.data ? JSON.stringify(x.data) : "") || is === "" || is === "?" || (is === undefined && !x.data) ? [] : [k]; });
  };
  return Object.assign(() => {
    const mine = line.then(run).catch((e): RowSaid => (log(`${r.kind}_error`, { error: String((e as Error)?.message).slice(0, 120) }), { state: "off", changed: false }));
    line = mine;
    return mine;
  }, { pending });
}
const structuredCloneish = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
