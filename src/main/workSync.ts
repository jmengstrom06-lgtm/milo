// Saved homework on every device (sync_items, kind "work"). The same rules as the chats, smaller: this Mac's file (work.ts) is
// what is shown, two copies of one piece are joined (every answer is kept; for each question the one given last counts), a row
// is written only over the version that was read, and a deleted one is deleted everywhere and stays so. One that is only
// missing here because the list is full stays in the account. No email: nothing is sent. Shapes: docs/sync-shapes.md.
import { createHash } from "node:crypto";
import { cleanItem, type WorkItem, type WorkLine } from "./work";

type Res = { status: number; data: unknown };
export type WorkState = { v: 1; uid: string; seen: Record<string, number>; sent: Record<string, string>; base?: Record<string, Base> };
export type WorkSyncDeps = {
  who: () => { id: string; guest: boolean } | null;
  rest: (path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<Res>;
  load: () => unknown;
  save: (s: WorkState) => void;
  work: { list: () => WorkItem[]; /** false: it couldn't be written down */ take: (put: WorkItem[], drop: string[], join: (a: WorkItem, b: WorkItem) => WorkItem) => boolean; gone: () => string[]; goneOk: (ids: string[]) => void; most: number };
  now?: () => number;
  log?: (what: string, d: Record<string, unknown>) => void;
};
const MOST_LINES = 200, ID = /^[A-Za-z0-9_-]{1,60}$/;
type Row = { item_id: string; rev: number | string; updated: number | string; deleted: boolean; data?: unknown };

/** What travels: not the address it came from (a page of their school, or a file on this Mac). */
const wire = (x: WorkItem) => ({ ...cleanItem(x)!, of: "" });
/** What this device and the account last agreed on: the time of each line, and when the homework was last changed here. */
export type Base = { u: number; l: Record<string, number> };
const inOrder = new Intl.Collator("en", { numeric: true });
/** The lines of both: those they share where the newer copy has them, and between those what only one has, by question number. */
function woven(n: WorkLine[], o: WorkLine[]): WorkLine[] {
  const inN = new Set(n.map((l) => l.label)), inO = new Set(o.map((l) => l.label)), after = new Map<string, WorkLine[]>(), out: WorkLine[] = [];
  let at = "";
  for (const l of o) inN.has(l.label) ? (at = l.label) : after.set(at, [...(after.get(at) ?? []), l]);
  let run: WorkLine[] = [], from = "";
  const weave = () => {
    const other = [...(after.get(from) ?? [])];
    for (const l of run) { while (other.length && (inOrder.compare(other[0].label, l.label) || (other[0].label < l.label ? -1 : 1)) < 0) out.push(other.shift()!); out.push(l); }
    out.push(...other);
    run = [];
  };
  for (const l of n) inO.has(l.label) ? (weave(), out.push(l), (from = l.label)) : run.push(l);
  weave();
  return out;
}
/** Two copies of one piece of homework, as one. The same whichever comes first. For each question the answer given last counts
 *  (at the same time, or from before answers had one: the one in the copy changed last).
 *  `base`: what `a` (here) and the account last agreed on. A line that was there then and is in one copy only was taken out of
 *  the other: it stays out, unless it was answered again since. Without a base nothing can be told to be taken out, so it stays. (pure) */
export function joinWork(a: WorkItem, b: WorkItem, base?: Base): WorkItem {
  const timed = (x: WorkItem) => ({ ...x, lines: x.lines.map((l) => ({ ...l, at: l.at ?? 0 })) }), A = timed(a), B = timed(b);
  const [n, o] = A.updated > B.updated || (A.updated === B.updated && JSON.stringify(wire(A)) >= JSON.stringify(wire(B))) ? [A, B] : [B, A];
  const out = (x: WorkItem, other: WorkItem, changed: boolean) => {
    const has = new Set(other.lines.map((l) => l.label));
    return { ...x, lines: x.lines.filter((l) => has.has(l.label) || !base || !changed || !(l.label in base.l) || l.at! > base.l[l.label]) };
  };
  const nn = n === A ? out(A, B, B.updated > base!?.u) : out(B, A, A.updated > base!?.u), oo = o === A ? out(A, B, B.updated > base!?.u) : out(B, A, A.updated > base!?.u);
  const other = new Map([...nn.lines, ...oo.lines].map((l) => [l.label, l]));
  for (const l of nn.lines) { const x = other.get(l.label)!; if (l.at! >= x.at!) other.set(l.label, l); }
  return { ...n, of: n.of || o.of, at: Math.min(a.at, b.at), lines: woven(nn.lines, oo.lines).map((l) => other.get(l.label)!).slice(-MOST_LINES) };
}
const stamp = (x: WorkItem) => createHash("sha1").update(JSON.stringify(wire(x))).digest("hex");
const baseOf = (x: WorkItem, u: number): Base => ({ u, l: Object.fromEntries(x.lines.map((l) => [l.label, l.at ?? 0])) });

export function makeWorkSync(d: WorkSyncDeps) {
  const now = d.now ?? Date.now, log = d.log ?? (() => {});
  let oldAt = 0;
  const refused = new Map<string, string>();
  return async function sync(): Promise<"ok" | "off" | "old" | "guest"> {
    const me = d.who();
    if (!me) return "off";
    if (me.guest) return "guest";
    if (oldAt && now() - oldAt < 6 * 3600e3) return "old";
    const had = d.load() as WorkState | null, s: WorkState = had?.v === 1 && had.uid === me.id && had.seen && had.sent ? had : { v: 1, uid: me.id, seen: {}, sent: {} };
    const base = (s.base ??= {});
    const own = `user_id=eq.${me.id}&kind=eq.work`, before = JSON.stringify(s);
    const rest: WorkSyncDeps["rest"] = async (p, i) => {
      const r = d.who()?.id === me.id ? await d.rest(p, i) : { status: 0, data: null };
      return d.who()?.id === me.id ? r : { status: 0, data: null };
    };
    const ok = (r: Res) => r.status >= 200 && r.status < 300, done = (x: "ok" | "off") => (d.who()?.id === me.id && JSON.stringify(s) !== before && d.save(s), x);
    for (let round = 0; round < 4; round++) {
      const r = await rest(`sync_items?select=item_id,rev,updated,deleted&${own}&order=updated.desc&limit=1000`);
      if (r.status === 400) return (oldAt = now()), "old";
      if (!ok(r) || !Array.isArray(r.data)) return done("off");
      const rows = (r.data as Row[]).filter((x) => ID.test(x.item_id)), there = new Map(rows.map((x) => [x.item_id, x]));
      // deleted here
      const gone = d.work.gone();
      for (const id of gone) {
        const x = there.get(id);
        if (x?.deleted || !ID.test(id)) continue;
        const p = await rest(`sync_items?${own}&item_id=eq.${id}&deleted=eq.false&select=rev`, { method: "PATCH", body: { deleted: true, data: null, updated: now() }, prefer: "return=representation" });
        if (!ok(p)) return done("off");
        // (not there: it may be on its way still, from before the internet went. A deleted row keeps it out)
        if (!(p.data as Row[] | null)?.length && !ok(await rest("sync_items?on_conflict=user_id,kind,item_id&select=rev", { method: "POST", body: [{ user_id: me.id, kind: "work", item_id: id, updated: now(), deleted: true, data: null }], prefer: "resolution=ignore-duplicates,return=representation" }))) return done("off");
        if (x) x.deleted = true;
      }
      if (gone.length) d.work.goneOk(gone);
      // from another device
      const local = new Map(d.work.list().map((x) => [x.id, x])), full = local.size >= d.work.most, oldest = Math.min(...[...local.values()].map((x) => x.updated));
      const drop = rows.filter((x) => x.deleted && local.has(x.item_id)).map((x) => x.item_id), news = rows.filter((x) => !x.deleted && s.seen[x.item_id] !== Number(x.rev) && (local.has(x.item_id) || !full || Number(x.updated) > oldest));
      const put: WorkItem[] = [], seen: Record<string, number> = {}, same: Record<string, string> = {};
      for (let i = 0; i < news.length; i += 25) {
        const g = await rest(`sync_items?select=item_id,rev,deleted,data&${own}&item_id=in.(${encodeURIComponent(news.slice(i, i + 25).map((x) => `"${x.item_id}"`).join(","))})`);
        if (!ok(g) || !Array.isArray(g.data)) return done("off");
        for (const x of g.data as Row[]) {
          const c = x.deleted ? null : cleanItem(x.data, x.item_id);
          if (!c) continue;
          seen[x.item_id] = Number(x.rev);
          same[x.item_id] = stamp(c);
          put.push(c);
        }
      }
      // (joined with what is here at this very moment: he may have finished one while this was coming)
      if ((put.length || drop.length) && !d.work.take(put, drop, (a, b) => joinWork(a, b, base[a.id]))) return done("off");
      Object.assign(s.seen, seen), Object.assign(s.sent, same);
      const after = new Map(put.length ? d.work.list().map((x) => [x.id, x]) : []);
      for (const c of put) { const x = after.get(c.id); base[c.id] = baseOf(c, x && stamp(x) !== stamp(c) ? x.updated - 1 : c.updated); } // (not told yet: still counts as changed here)
      for (const id of drop) delete s.seen[id], delete s.sent[id], delete base[id];
      // up
      let lost = false, up = 0;
      for (const x of d.work.list()) {
        if (!ID.test(x.id) || there.get(x.id)?.deleted || s.sent[x.id] === stamp(x) || refused.get(x.id) === stamp(x)) continue;
        const { of: _of, ...rest1 } = wire(x), data = { v: 1, ...rest1 }, rev = s.seen[x.id];
        const w = rev === undefined || !there.has(x.id)
          ? await rest("sync_items?on_conflict=user_id,kind,item_id&select=item_id,rev", { method: "POST", body: [{ user_id: me.id, kind: "work", item_id: x.id, updated: x.updated, deleted: false, data }], prefer: "resolution=ignore-duplicates,return=representation" })
          : await rest(`sync_items?${own}&item_id=eq.${x.id}&rev=eq.${rev}&select=item_id,rev`, { method: "PATCH", body: { updated: x.updated, data }, prefer: "return=representation" });
        if ([400, 403, 413].includes(w.status)) { refused.set(x.id, stamp(x)); log("work_refused", { status: w.status }); continue; }
        if (!ok(w)) return done("off");
        const got = (w.data as Row[] | null)?.[0];
        if (got) (s.seen[x.id] = Number(got.rev)), (s.sent[x.id] = stamp(x)), (base[x.id] = baseOf(x, x.updated)), up++;
        else lost = true; // (another device was first: look again)
      }
      if (up || put.length || drop.length) log("work", { up, down: put.length, deleted: drop.length });
      if (!lost) return done("ok");
    }
    return done("ok");
  };
}
