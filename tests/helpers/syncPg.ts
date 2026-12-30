// The account's side of the chats on a throwaway Postgres: the real tables, rules and triggers, spoken to with the very
// addresses the app sends (PostgREST's), and pretend devices that run the app's own two halves. Never touches a Supabase project.
import fs from "node:fs";
import path from "node:path";
import { makeChatSync, type ChatState } from "../../src/main/chatSync";
import { putRight, settle, takeIn, tidy, type Chat, type Msg } from "../../src/main/chatShape";
import { chatDriver } from "../../src/renderer/home/base/chatDriver";
import { forgotNow } from "../../src/renderer/home/base/chats";
import { id, startSpend } from "./spendPg";

export { id };
export const MIGRATION = path.join(__dirname, "../../supabase/migrations/20261231000000_chats_everywhere.sql");
const lit = (v: unknown) => (v === null || v === undefined ? "null" : `'${(typeof v === "string" ? v : JSON.stringify(v)).replace(/'/g, "''")}'`);
const split = (s: string) => {
  const out: string[] = [];
  let deep = 0, quoted = false, cur = "";
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    if (!quoted && c === "(") deep++;
    if (!quoted && c === ")") deep--;
    if (c === "," && !deep && !quoted) (out.push(cur), (cur = ""));
    else cur += c;
  }
  return cur ? [...out, cur] : out;
};
const bare = (s: string) => (s.startsWith('"') ? s.slice(1, -1) : s);
const cond = (col: string, op: string, v: string): string =>
  op === "is" ? `${col} is ${v === "null" ? "null" : "not null"}` : op === "neq" ? `${col} <> ${lit(bare(v))}` : op === "in" ? `${col} in (${split(v.slice(1, -1)).map((x) => lit(bare(x))).join(",")})` : op === "like" ? `${col} like ${lit(bare(v).replace(/\*/g, "%"))}` : `${col} ${{ eq: "=", gt: ">", gte: ">=", lt: "<" }[op]} ${lit(bare(v))}`;
const tree = (s: string): string => {
  const m = /^(and|or)\((.*)\)$/s.exec(s);
  if (m) return `(${split(m[2]).map(tree).join(` ${m[1]} `)})`;
  const [col, op, ...v] = s.split(".");
  return cond(col, op, v.join("."));
};
export type Pg = ReturnType<typeof startSpend>;
/** One request to /rest/v1, answered by the database as PostgREST would. */
export function restOn(pg: Pg, who: () => string | null) {
  return async (p: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<{ status: number; data: unknown }> => {
    const n = who();
    if (!n) return { status: 401, data: null };
    const u = new URL(`http://x/${p}`), t = u.pathname.slice(1), get = (k: string) => u.searchParams.get(k), rows = (init.prefer ?? "").includes("representation");
    const where = [...u.searchParams].flatMap(([k, v]) => (["select", "order", "limit", "on_conflict"].includes(k) ? [] : k === "or" ? [tree(`or${v}`)] : [cond(k, v.slice(0, v.indexOf(".")), v.slice(v.indexOf(".") + 1))])).join(" and ") || "true";
    let sql: string;
    if (t.startsWith("rpc/")) sql = `select coalesce(to_json(x), 'null'::json) from (select public.${t.slice(4)}(${Object.entries((init.body ?? {}) as object).map(([k, v]) => `${k} => ${Array.isArray(v) ? lit(`{${v.join(",")}}`) : lit(v)}`).join(", ")}) as x) s`;
    else if (init.method === "POST") {
      const l = init.body as Record<string, unknown>[], cols = Object.keys(l[0]);
      sql = `with d as (insert into public.${t} (${cols}) select ${cols} from json_populate_recordset(null::public.${t}, ${lit(l)}) ${get("on_conflict") ? `on conflict (${get("on_conflict")}) do ${init.prefer?.includes("ignore") ? "nothing" : `update set ${cols.map((c) => `${c} = excluded.${c}`)}`}` : ""} returning ${get("select") ?? "1"}) select coalesce(json_agg(d), '[]') from d`;
    } else if (init.method === "PATCH") sql = `with d as (update public.${t} set ${Object.entries(init.body as object).map(([k, v]) => `${k} = ${lit(v)}`).join(", ")} where ${where} returning ${get("select") ?? "1"}) select coalesce(json_agg(d), '[]') from d`;
    else if (init.method === "DELETE") sql = `with d as (delete from public.${t} where ${where} returning item_id) select coalesce(json_agg(d), '[]') from d`;
    else sql = `select coalesce(json_agg(d), '[]') from (select ${get("select")} from public.${t} where ${where}${get("order") ? ` order by ${get("order")!.replace(/\./g, " ")}` : ""}${get("limit") ? ` limit ${get("limit")}` : ""}) d`;
    try {
      const out = await pg.asUser(n, sql);
      return { status: 200, data: init.method && init.method !== "GET" && !rows && !t.startsWith("rpc/") ? null : JSON.parse(out || "null") };
    } catch (e) {
      if (/ERROR:\s+full/.test((e as Error).message)) return { status: 413, data: { message: "full" } };
      return { status: /42501|row-level security|permission denied/.test((e as Error).message) || /ERROR:\s+guest/.test((e as Error).message) ? 403 : 400, data: { message: (e as Error).message } };
    }
  };
}

/** What a window keeps on its own disk. The driver reads it as `localStorage`, so only one device runs at a time in one tick:
 *  each call of a device puts its own in place first. */
class Disk {
  m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}
export type Device = ReturnType<typeof device>;
/** One computer: its chats, its clock, its internet, and the app's own two halves of the sync. */
export function device(pg: Pg, student: string, o: { clock?: number; most?: number; chats?: Chat[]; rest?: ReturnType<typeof restOn> } = {}) {
  const disk = new Disk(), d = {
    student: student as string | null, online: true, guest: false, list: (o.chats ?? []).map(tidy) as Chat[], state: null as string | null, saves: 0, /** the server has answered */ heard: false, asked: [] as string[], sent: 0, said: "" as string,
    /** something that happens in the middle of the n-th request from here */ during: null as null | ((path: string, method: string) => Promise<void> | void),
    /** the window closed before it could write down what came in */ deaf: false,
  };
  const now = () => Date.now() + (o.clock ?? 0), rest = o.rest ?? restOn(pg, () => d.student);
  let sync = make();
  function make() {
    return makeChatSync({
      who: () => (d.student ? { id: id(d.student), guest: d.guest } : null),
      now,
      ahead: () => (d.online && d.heard ? -(o.clock ?? 0) : undefined),
      load: () => (d.state ? JSON.parse(d.state) : null),
      save: (s: ChatState) => ((d.state = JSON.stringify(s)), d.saves++),
      rest: async (p, i) => {
        d.asked.push(`${i?.method ?? "GET"} ${p}`);
        d.sent += i?.body ? JSON.stringify(i.body).length : 0;
        await d.during?.(p, i?.method ?? "GET");
        d.heard ||= d.online;
        return d.online ? rest(p, i) : { status: 0, data: null };
      },
    });
  }
  const own = async <T>(f: () => T | Promise<T>): Promise<T> => {
    (globalThis as { localStorage?: unknown }).localStorage = disk;
    return f();
  };
  const most = o.most ?? 400;
  const driver = () =>
    chatDriver({
      ask: async (a) => {
        const r = await sync.exchange(structuredClone(a));
        (globalThis as { localStorage?: unknown }).localStorage = disk;
        return structuredClone(r);
      },
      chats: () => d.list,
      room: () => ({ most, oldest: d.list.length >= most ? [...d.list].sort((a, b) => b.at - a.at)[most - 1].at : 0 }),
      state: (s) => void (d.said = s),
      clock: (x) => void (d.list = putRight(d.list, now() + x, x)),
      take: (down, gone, done) => {
        if (d.deaf) return;
        d.list = takeIn(d.list, down, gone);
        if (d.list.length > most) d.list = [...d.list].sort((a, b) => b.at - a.at).slice(0, most);
        done();
      },
    });
  const edit = (cid: string, f: (c: Chat) => Chat) => void (d.list = d.list.map((c) => (c.id === cid ? settle(c, f(c), now(), Number(disk.getItem("milo.clock.ahead")) || 0) : c)));
  return Object.assign(d, {
    disk,
    edit,
    say: (cid: string, text: string, role: Msg["role"] = "user") => {
      const at = now();
      if (!d.list.some((c) => c.id === cid)) d.list = [settle(undefined, { id: cid, title: text.slice(0, 60), classId: null, at, messages: [{ role, text, at }] }, at, Number(disk.getItem("milo.clock.ahead")) || 0), ...d.list];
      else edit(cid, (c) => ({ ...c, at, messages: [...c.messages, { role, text, at }] }));
    },
    drop: (cid: string) =>
      own(async () => {
        const { noteGone } = await import("../../src/renderer/home/base/chatDriver");
        d.list = d.list.filter((c) => c.id !== cid);
        noteGone([cid]);
      }),
    own,
    /** "Forget everything", pressed on this device. */
    forget: () => own(() => void forgotNow(now())),
    sync: () => own(() => driver().now()),
    /** Milo is started again: only what is on the disk is left. */
    restart: () => void ((sync = make()), (d.list = JSON.parse(JSON.stringify(d.list)))),
    texts: (cid: string) => d.list.find((c) => c.id === cid)?.messages.map((m) => m.text) ?? null,
    chat: (cid: string) => d.list.find((c) => c.id === cid),
  });
}
/** What Supabase Storage gives a project: its two tables, and who may do what with them until a rule says so. */
const STORAGE = `create schema storage; grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, owner_id text, metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security; alter table storage.buckets enable row level security;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;`;
/** The Storage API over it: every request asks the database as the student first, then keeps or gives the bytes. */
export function storeOn(pg: Pg, who: () => string | null, blobs: Map<string, Buffer>) {
  const no = (code: number, message: string) => ({ status: code >= 500 ? code : 400, body: Buffer.from(JSON.stringify({ statusCode: String(code), message })) });
  return async (p: string, init: { method: string; body?: Buffer | object; type?: string; over?: boolean }): Promise<{ status: number; body: Buffer }> => {
    const n = who(), as = <T,>(q: string) => pg.asUser(n ?? "a", `with d as (${q}) select coalesce(json_agg(d), '[]') from d`, n ? "authenticated" : "anon").then((x) => JSON.parse(x) as T[]);
    if (init.method === "DELETE") {
      const gone = await as<{ name: string }>(`delete from storage.objects where bucket_id = ${lit(p.split("/")[1])} and name in (${(init.body as { prefixes: string[] }).prefixes.map(lit)}) returning name`);
      for (const g of gone) blobs.delete(g.name);
      return { status: 200, body: Buffer.from(JSON.stringify(gone)) };
    }
    const m = /^object\/(?:authenticated\/)?([^/]+)\/(.+)$/.exec(p)!, name = decodeURIComponent(m[2]);
    if (init.method === "GET") return (await as(`select name from storage.objects where bucket_id = ${lit(m[1])} and name = ${lit(name)}`)).length && blobs.has(name) ? { status: 200, body: blobs.get(name)! } : no(404, "Object not found");
    const b = init.body as Buffer, [k] = JSON.parse(await pg.sql(`select coalesce(json_agg(b), '[]') from storage.buckets b where id = ${lit(m[1])}`)) as { file_size_limit: number; allowed_mime_types: string[] }[];
    if (!k) return no(404, "Bucket not found");
    if (!k.allowed_mime_types.includes(init.type ?? "")) return no(415, "mime type not supported");
    if (b.length > k.file_size_limit) return no(413, "too large");
    try {
      await pg.asUser(n ?? "a", `insert into storage.objects (bucket_id, name, owner_id) values (${lit(m[1])}, ${lit(name)}, ${lit(id(n ?? "a"))})${init.over ? " on conflict (bucket_id, name) do update set owner_id = excluded.owner_id" : ""}`, n ? "authenticated" : "anon"); // (only the rule for adding is asked)
    } catch (e) {
      return /duplicate key/.test((e as Error).message) ? no(409, "Duplicate") : no(403, "row-level security");
    }
    blobs.set(name, b);
    await pg.sql(`update storage.objects set metadata = ${lit({ size: b.length, mimetype: init.type })} where bucket_id = ${lit(m[1])} and name = ${lit(name)}`);
    return { status: 200, body: Buffer.from("{}") };
  };
}
export const PHONE = path.join(__dirname, "../../supabase/migrations/20270101000000_phone.sql");
/** `phone` false: as it was before Aevos on iPhone. */
export async function startSync(migrate = true, phone = migrate): Promise<Pg> {
  const pg = startSpend();
  await pg.sql(STORAGE);
  if (migrate) await pg.sql(fs.readFileSync(MIGRATION, "utf8"));
  if (phone) await pg.sql(fs.readFileSync(PHONE, "utf8"));
  return pg;
}
