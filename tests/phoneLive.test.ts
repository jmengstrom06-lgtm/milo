// tools/phone-live.mjs, the check that runs on the real TEST server, over the real migration on a throwaway Postgres: a small server with
// Supabase's addresses in front of the real tables, the real file rules and the real steps of "Delete my account".
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { deleteAccount, typedIt } from "../backend/milo-account/accountCore";
import { pgBin } from "./helpers/roomsPg";
import { id, restOn, startSync, storeOn, type Pg } from "./helpers/syncPg";

let pg: Pg | null = null, server: http.Server | null = null;
afterEach(() => { server?.closeAllConnections(); server?.close(); pg?.stop(); (pg = null), (server = null); });

/** `students`: someone runs the SQL while it waits. */
async function supabase(o: { phone: boolean; students?: boolean; leaky?: string; /** the two extra lines of SQL weren't run */ bare?: true }) {
  pg = await startSync(true, o.phone);
  const db = pg, blobs = new Map<string, Buffer>(), via = new Map<string, string>(), gone = new Set<string>(), ai: string[] = [], names = ["a", "b", "c"];
  await db.sql("update auth.users set is_anonymous = true");
  let aged = false;
  if (o.leaky && o.leaky !== "young") await db.sql(o.leaky);
  server = http.createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const x of req) parts.push(x as Buffer);
    const raw = Buffer.concat(parts), u = new URL(req.url!, "http://x"), p = u.pathname, method = req.method!, json = () => JSON.parse(raw.toString() || "null");
    const send = (s: number, d: unknown) => { res.writeHead(s, { "content-type": "application/json", date: new Date().toUTCString() }); res.end(Buffer.isBuffer(d) ? d : JSON.stringify(d)); };
    const said = (req.headers.authorization ?? "").replace("Bearer ", ""), who = /^pass-[abc]$/.test(said) ? said.slice(5) : null, me = who && !gone.has(who) ? who : null;
    try {
      if (p === "/auth/v1/signup") {
        const n = names.shift()!;
        via.set(n, json().data.via);
        if (o.students && json().data.via === "milo-phone-full") setTimeout(() => void db.sql(`update auth.users set is_anonymous = false where id = '${id(n)}'; ${o.bare ? "" : `insert into public.usage (user_id, kind, amount) values ('${id(n)}', 'tts', 1); insert into public.spend_months (user_id, month, spent_micros) values ('${id(n)}', date_trunc('month', now())::date, 1) on conflict do nothing;`}`), 300);
        return send(200, { access_token: `pass-${n}`, refresh_token: "r", expires_in: 3600, user: { id: id(n) } });
      }
      if (p === "/auth/v1/user") return me ? send(200, { id: id(me) }) : send(403, { code: 403, error_code: "user_not_found" });
      if (p === "/functions/v1/milo-account") {
        if (!o.phone) return send(404, { code: "NOT_FOUND" });
        if (!me) return send(401, { error: "signed_out" });
        if (json()?.do !== "delete" || !typedIt(json()?.confirm)) return send(400, { error: "not_confirmed" });
        const r = await deleteAccount({
          signOutOthers: async () => true, keepSpend: async () => true,
          list: async (at) => [...new Set([...blobs.keys()].filter((k) => k.startsWith(`${at}/`)).map((k) => k.slice(at.length + 1).split("/")[0]))],
          remove: async (l) => { for (const n of l) blobs.delete(n); await db.sql(`delete from storage.objects where name in (${l.map((n) => `'${n}'`)})`); return true; },
          deleteUser: async () => (await db.sql(`delete from auth.users where id = '${id(me)}'`), gone.add(me), true),
        }, id(me));
        return send(r.ok ? 200 : 503, r);
      }
      if (p.startsWith("/functions/v1/milo/")) return p.endsWith("/usage") ? send(200, { usage: [] }) : (ai.push(p), send(500, {}));
      if (p.startsWith("/rest/v1/")) {
        const body = raw.length ? json() : undefined, r = await restOn(db, () => who)(p.slice(9) + u.search, { method, body: method === "POST" && !p.includes("/rpc/") && !Array.isArray(body) ? [body] : body, prefer: String(req.headers.prefer ?? "") });
        // (five minutes go by: the first code of the other student gets old)
        if (method === "POST" && p.endsWith("/mac_links") && who === "c" && !aged) (aged = true), await db.sql(`update public.mac_links set created_at = now() - interval '${o.leaky === "young" ? 1 : 6} minutes' where user_id = '${id("c")}'`);
        const text = JSON.stringify(r.data ?? "");
        return send(/does not exist/.test(text) && r.status === 400 ? 404 : r.status, r.data);
      }
      if (p === "/storage/v1/object/list/chat-files") {
        if (!who) return send(400, { message: "no" });
        const l = JSON.parse(await db.asUser(who, `select coalesce(json_agg(name), '[]') from storage.objects where name like '${json().prefix}/%'`)) as string[];
        return send(200, [...new Set(l.map((n) => n.split("/")[1]))].map((name) => ({ name })));
      }
      if (p.startsWith("/storage/v1/")) { const r = await storeOn(db, () => who, blobs)(p.slice(12), { method, body: method === "DELETE" ? json() : raw, type: String(req.headers["content-type"] ?? ""), over: req.headers["x-upsert"] === "true" }); return send(r.status, r.body); }
      send(404, {});
    } catch (e) { send(500, { message: String(e) }); }
  });
  await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, ai, left: () => db.sql("select count(*) from auth.users"), db };
}
const tool = (env: Record<string, string>) => new Promise<{ code: number | null; out: string }>((done) => {
  const { VITEST: _v, NODE_ENV: _n, ...rest } = process.env, c = spawn(process.execPath, [path.join(__dirname, "../tools/phone-live.mjs")], { env: { ...rest, PHONE_LIVE_CODE_MS: "1", MILO_SUPABASE_ANON: "anon", MILO_SUPABASE_TEST_REF: "127", ...env } });
  let out = "";
  c.stdout.on("data", (d) => (out += d)), c.stderr.on("data", (d) => (out += d));
  c.on("close", (code) => done({ code, out }));
});

describe.runIf(!!pgBin())("the check of the phone on the test server", () => {
  it("all of it holds over the real migration, nothing is left behind, and no AI is asked", async () => {
    const s = await supabase({ phone: true, students: true }), r = await tool({ MILO_SUPABASE_URL: s.url });
    expect(r.out.split("\n").filter((l) => /^FAIL|left behind/.test(l))).toEqual([]);
    expect(r.out).toMatch(/PHONE OK \(\d{2,} checks\)/);
    expect(r.code).toBe(0);
    expect(s.ai).toEqual([]);
    if (process.env.PHONE_LIVE_SHOW) console.log(r.out);
    expect(await s.left()).toBe("0");
    expect(r.out.match(/NOT CHECKED/g)).toHaveLength(1);
  }, 240_000);
  it("an old table that keeps a student from being deleted, and a code that never gets old: it notices both", async () => {
    const s = await supabase({ phone: true, students: true, leaky: "do $$ declare c text; begin select conname into c from pg_constraint where conrelid = 'public.usage'::regclass and contype = 'f'; execute format('alter table public.usage drop constraint %I, add constraint %I foreign key (user_id) references auth.users (id)', c, c); end $$;" }), r = await tool({ MILO_SUPABASE_URL: s.url });
    expect(r.out).toMatch(/FAIL Delete my account, with files there, says it is done/);
    expect(r.code).toBe(1);
    server!.closeAllConnections(), server!.close(), pg!.stop();
    const y = await supabase({ phone: true, students: true, bare: true, leaky: "young" }), q = await tool({ MILO_SUPABASE_URL: y.url });
    expect(q.out).toMatch(/FAIL a code nobody used for 5 minutes is refused/);
    expect(q.out).toMatch(/NOT CHECKED: deleting an account with rows in usage/);
  }, 240_000);
  it("the migration isn't there: it says so plainly, and that is no pass", async () => {
    const s = await supabase({ phone: false }), r = await tool({ MILO_SUPABASE_URL: s.url });
    expect(r.out).toMatch(/^PHONE NOT THERE YET: this server doesn't have table mac_links, table mac_jobs, table spend_left, function mac_look, the milo-account function\./m);
    expect(r.out).not.toMatch(/PASS|FAIL/);
    expect(r.code).toBe(1);
  }, 120_000);
  it("nobody made them students: it says so, and takes its accounts away again", async () => {
    const s = await supabase({ phone: true }), r = await tool({ MILO_SUPABASE_URL: s.url, PHONE_LIVE_WAIT_MS: "1000" });
    expect(r.out).toMatch(/PHONE SKIPPED/);
    expect(r.code).toBe(2); // (never green: nothing was proved)
    expect(await s.left()).toBe("0");
  }, 120_000);
  it("it notices when a rule is gone", async () => {
    const s = await supabase({ phone: true, students: true, leaky: "create policy leak on public.mac_jobs for select to authenticated using (true); grant select on public.spend_left to authenticated; create policy leak2 on public.spend_left for select to authenticated using (true);" }), r = await tool({ MILO_SUPABASE_URL: s.url });
    expect(r.out).toMatch(/FAIL another student reads nothing in mac_jobs/);
    expect(r.out).toMatch(/FAIL another student can't even read spend_left/);
    expect(r.code).toBe(1);
  }, 240_000);
});
it("never the live project", async () => {
  for (const e of [{ MILO_SUPABASE_URL: "https://ptfvptkhzxnpvdhgnfcp.supabase.co", MILO_SUPABASE_TEST_REF: "ptfvptkhzxnpvdhgnfcp" }, { MILO_SUPABASE_URL: "https://ptfvptkhzxnpvdhgnfcp.supabase.co", MILO_SUPABASE_TEST_REF: "vtzzoadknvgwgqbnwxkm" }, { MILO_SUPABASE_URL: "http://127.0.0.1:9", MILO_SUPABASE_TEST_REF: "" }]) {
    const r = await tool(e as unknown as Record<string, string>);
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/only on the test project/);
  }
}, 60_000);
