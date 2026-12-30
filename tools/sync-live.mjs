// Chats, files and homework on the real TEST server (docs/supabase-test-copy.md), never live. Free: no AI is asked. Run by hand on
// GitHub: preflight-eval, bench "sync".
//
// It makes two guests, because an account with an email needs a real inbox. So it checks what a guest can't do, that nobody sees
// or changes someone else's rows, and what the server itself writes. What only an account with an email can show is said at the end.
import { randomUUID } from "node:crypto";
const url = process.env.MILO_SUPABASE_URL ?? "", anon = process.env.MILO_SUPABASE_ANON ?? "", ref = process.env.MILO_SUPABASE_TEST_REF ?? "";
if (!ref || new URL(url).hostname.split(".")[0] !== ref || ref === "ptfvptkhzxnpvdhgnfcp") throw new Error("only on the test project");
let bad = 0;
const check = (what, ok, saw) => (ok || bad++, console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : ` | saw ${JSON.stringify(saw).slice(0, 300)}`}`));
const go = async (path, token, body, more = {}) => {
  const r = await fetch(`${url}${path}`, { method: more.method ?? "POST", headers: { apikey: anon, ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json", ...more.headers }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  const text = await r.text();
  let d = null;
  try { d = JSON.parse(text); } catch { /* not json */ }
  return { s: r.status, d, date: r.headers.get("date") };
};
const guest = async () => { const r = await go("/auth/v1/signup", null, { data: { via: "milo-sync-check" } }); if (!r.d?.access_token) throw new Error(`no guest: ${r.s}`); return { t: r.d.access_token, id: r.d.user.id }; };
const get = (t, q) => go(`/rest/v1/${q}`, t, undefined, { method: "GET" });
const add = (who, rows, how = "ignore") => go("/rest/v1/sync_items?on_conflict=user_id,kind,item_id&select=item_id,rev", who.t, rows, { headers: { Prefer: `resolution=${how}-duplicates,return=representation` } });
const patch = (t, q, body) => go(`/rest/v1/sync_items?${q}&select=item_id,rev`, t, body, { method: "PATCH", headers: { Prefer: "return=representation" } });
const row = (who, kind, item_id, data, more = {}) => ({ user_id: who.id, kind, item_id, updated: 1, deleted: false, data, ...more });
const refused = (r) => r.s >= 400 && r.s < 500;

const a = await guest(), b = await guest();
let r = await get(a.t, "sync_items?select=item_id,rev,synced_at&limit=1");
check("the server knows chats (the migration is there)", r.s === 200, r);
check("it says what time it is (the app's \"forget everything\" goes by that)", Math.abs(Date.parse(r.date ?? "") - Date.now()) < 600e3, r.date);
// ---- what a guest can't do ----
for (const [kind, item] of [["chat", "c1"], ["chat", "c1/1"], ["chat", "~forgot"], ["work", "w1"]]) { r = await add(a, [row(a, kind, item, { v: 1 })]); check(`a guest can't put up ${kind} ${item}`, r.s === 403, r); }
r = await add(a, [row(a, "chat", "c1", null, { deleted: true })]); check("nor a deleted one", r.s === 403, r);
r = await add(a, [row(a, "nonsense", "x", {})]); check("a kind that isn't one is refused", refused(r), r);
const pad = Array.from({ length: 30_000 }, () => randomUUID()).join("");
r = await add(a, [row(a, "library", "big", { pad })]); check("a guest's rows stay under 600 KB", r.s === 413, r);
// ---- the kinds from before work as before, and the server counts the writes ----
r = await add(a, [row(a, "library", "check", { t: 1 })], "merge"); check("a library row goes in, written once", r.s < 300 && r.d?.[0]?.rev === 1, r);
r = await add(a, [row(a, "library", "check", { t: 2 }, { updated: 2 })], "merge"); check("and again, written twice", r.s < 300 && r.d?.[0]?.rev === 2, r);
r = await patch(a.t, `user_id=eq.${a.id}&kind=eq.library&item_id=eq.check&rev=eq.1`, { data: { t: 3 } }); check("over an older version: no row", r.s === 200 && r.d.length === 0, r);
r = await patch(a.t, `user_id=eq.${a.id}&kind=eq.library&item_id=eq.check&rev=eq.2`, { kind: "chat" }); check("a library row can't be made a chat", refused(r) || r.d?.length === 0, r);
// ---- someone else ----
r = await get(b.t, "sync_items?select=item_id"); check("someone else sees none of it", r.s === 200 && r.d.length === 0, r);
r = await patch(b.t, `user_id=eq.${a.id}`, { deleted: true, data: null }); check("can't change or delete it", r.s >= 400 || r.d?.length === 0, r);
r = await add(b, [row(a, "library", "planted", {})]); check("can't add to it", r.s === 403 || r.s === 401, r);
r = await go(`/rest/v1/sync_items?user_id=eq.${a.id}`, b.t, undefined, { method: "DELETE", headers: { Prefer: "return=representation" } }); check("can't remove it", r.s >= 400 || r.d?.length === 0, r);
r = await get(null, "sync_items?select=item_id"); check("nobody signed out sees a row", r.s >= 400 || r.d?.length === 0, r);
// ---- files ----
const file = randomUUID(), rpc = (t, f, body) => go(`/rest/v1/rpc/${f}`, t, body), put = (t, name, type = "application/json") => go(`/storage/v1/object/chat-files/${name}`, t, "{}", { headers: { "content-type": type } });
r = await rpc(a.t, "chat_file_start", { p_id: file, p_bytes: 10 }); check("a guest is told: no files", r.d === "guest", r);
for (const [what, t, name] of [["a guest can't put up a file", a.t, `${a.id}/${file}/original`], ["nor its words", a.t, `${a.id}/${file}/kept.json`], ["nor into someone else's folder", b.t, `${a.id}/${file}/original`], ["nor outside a folder", a.t, "loose.json"], ["nor signed out", null, `${a.id}/${file}/original`]]) { r = await put(t, name); check(what, refused(r), r); }
r = await go("/storage/v1/object/list/chat-files", b.t, { prefix: a.id, limit: 10 }); check("someone else's folder looks empty", r.s >= 400 || r.d?.length === 0, r);
r = await go(`/storage/v1/object/public/chat-files/${a.id}/${file}/original`, null, undefined, { method: "GET" }); check("the bucket isn't public", refused(r), r);
r = await get(a.t, "chat_files?select=id"); check("the list of files is empty", r.s === 200 && r.d.length === 0, r);
r = await go("/rest/v1/chat_files", a.t, { user_id: a.id, id: file, open_until: "2099-01-01" }); check("nobody writes in it by hand", refused(r), r);
for (const [f, body] of [["chat_files_most", {}], ["sync_most", { p_kind: "chat", p_guest: false }], ["is_guest", { p_user: a.id }]]) { r = await rpc(a.t, f, body); check(`a student can't run ${f}`, refused(r), r); }
// ---- cleaned up ----
r = await go(`/rest/v1/sync_items?user_id=eq.${a.id}`, a.t, undefined, { method: "DELETE", headers: { Prefer: "return=representation" } }); check("their own rows can be removed", r.s === 200 && r.d.length === 1, r);
console.log(`BY HAND, with a real email on two devices:
  1. a chat written on one shows on the other, and a line added there comes back
  2. a PDF added on one is opened on the other, and a question about it is answered
  3. the chat is deleted on one: gone on the other, and its folder in the bucket "chat-files" is empty`);
console.log(bad ? `SYNC FAILED ${bad}` : "SYNC OK");
process.exit(bad ? 1 : 0);
