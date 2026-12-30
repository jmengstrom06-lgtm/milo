// Two real accounts, real chats and real files on the TEST server (never live). Free: no AI is asked. Run by hand on GitHub: preflight-eval,
// bench "sync". An account with an email needs an inbox, so it makes guests and waits up to 3 minutes for whoever runs it to make
// them students, on the TEST project only:
//   update auth.users set is_anonymous = false where raw_user_meta_data ->> 'via' = 'milo-sync-full' and created_at > now() - interval '10 minutes';
// Nobody did: it says so and stops, without failing.
import { randomUUID } from "node:crypto";
const url = process.env.MILO_SUPABASE_URL ?? "", anon = process.env.MILO_SUPABASE_ANON ?? "", ref = process.env.MILO_SUPABASE_TEST_REF ?? "";
if (!ref || new URL(url).hostname.split(".")[0] !== ref || ref === "ptfvptkhzxnpvdhgnfcp") throw new Error("only on the test project");
let bad = 0;
const check = (what, ok, saw) => (ok || bad++, console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : ` | saw ${JSON.stringify(saw)?.slice(0, 300)}`}`));
const raw = async (path, t, init = {}) => { const r = await fetch(`${url}${path}`, { method: init.method ?? "POST", headers: { apikey: anon, ...(t ? { Authorization: `Bearer ${t}` } : {}), "content-type": init.type ?? "application/json", ...init.headers }, body: init.body }); const b = Buffer.from(await r.arrayBuffer()); let d = null; try { d = JSON.parse(b.toString()); } catch { /* bytes */ } return { s: r.status, d, b }; };
const go = (path, t, body, more = {}) => raw(path, t, { ...more, body: body === undefined ? undefined : JSON.stringify(body) });
const guest = async () => { const r = await go("/auth/v1/signup", null, { data: { via: "milo-sync-full" } }); if (!r.d?.access_token) throw new Error(`no account: ${r.s}`); return { t: r.d.access_token, id: r.d.user.id }; };
const rpc = (who, f, body) => go(`/rest/v1/rpc/${f}`, who.t, body);
const rows = (who, q) => go(`/rest/v1/sync_items?${q}`, who.t, undefined, { method: "GET" });
const put = (who, l) => go("/rest/v1/sync_items?on_conflict=user_id,kind,item_id&select=item_id,rev", who.t, l, { headers: { Prefer: "resolution=ignore-duplicates,return=representation" } });
const patch = (who, q, body) => go(`/rest/v1/sync_items?${q}&select=item_id,rev`, who.t, body, { method: "PATCH", headers: { Prefer: "return=representation" } });
const file = (who, name, type, bytes, headers = {}) => raw(`/storage/v1/object/chat-files/${name}`, who.t, { type, body: bytes, headers: { "cache-control": "no-store", ...headers } }); // (as the app does)
const down = (who, name, q = "") => raw(`/storage/v1/object/authenticated/chat-files/${name}${q}`, who.t, { method: "GET" });
const drop = (who, l) => go("/storage/v1/object/chat-files", who.t, { prefixes: l }, { method: "DELETE" });

const a = await guest(), b = await guest(), f = randomUUID();
let r;
for (let i = 0; i < 36; i++) { r = await rpc(a, "chat_file_start", { p_id: f, p_bytes: 10 }); if (r.d !== "guest") break; await new Promise((ok) => setTimeout(ok, 5000)); }
if (r.d === "guest") { console.log("FULL SKIPPED: nobody made the accounts students"); process.exit(0); }
await new Promise((ok) => setTimeout(ok, 2000));

const chat = (text, files = []) => ({ v: 1, title: "Stats", messages: [{ id: "m1", role: "user", text }], files });
const row = (who, id, data) => ({ user_id: who.id, kind: "chat", item_id: id, updated: Date.now(), deleted: false, data });
r = await put(a, [row(a, "c1", chat("what is a z score", [{ id: f, title: "notes.pdf" }]))]); check("a student's chat goes up", r.s < 300 && r.d?.[0]?.rev === 1, r.d);
r = await rows(a, "select=data&kind=eq.chat&item_id=eq.c1"); check("and another device of theirs reads it", r.d?.[0]?.data?.messages?.[0]?.text === "what is a z score", r.d);
r = await rows(b, "select=item_id&kind=eq.chat"); check("another student sees nothing", r.s === 200 && r.d.length === 0, r.d);
const [x, y] = await Promise.all(["one", "two"].map((t) => patch(a, "kind=eq.chat&item_id=eq.c1&rev=eq.1", { data: chat(t, [{ id: f, title: "notes.pdf" }]) })));
check("two devices at the same moment: exactly one gets through, the other looks again", (x.d?.length ?? 0) + (y.d?.length ?? 0) === 1, [x.d, y.d]);
r = await patch(b, "kind=eq.chat&item_id=eq.c1", { data: chat("mine now") }); check("another student can't change it", (r.d?.length ?? 0) === 0 || r.s >= 400, r.d);

const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(300_000, 7)]), at = `${a.id}/${f}`;
r = await file(a, `${at}/original`, "application/pdf", pdf); check("no file goes up before the server said yes", r.s >= 400, r.s);
r = await rpc(a, "chat_file_start", { p_id: f, p_bytes: pdf.length }); check("the server says yes to a file its chat uses", r.d === "ok", r.d);
r = await rpc(a, "chat_file_start", { p_id: randomUUID(), p_bytes: 10 }); check("and no to one no chat uses", r.d === "no_chat", r.d);
r = await file(a, `${at}/original`, "application/pdf", pdf); check("the file goes up", r.s === 200, r.d);
r = await file(a, `${at}/original`, "application/pdf", Buffer.from("other")); check("the same name again is refused", r.s >= 400, r.s);
r = await file(a, `${at}/original`, "application/pdf", Buffer.from("other"), { "x-upsert": "true" }); check("writing over it is refused", r.s >= 400, r.s);
r = await file(a, `${at}/kept.json`, "application/json", Buffer.from(JSON.stringify({ title: "notes.pdf", parts: [] }))); check("its words go up", r.s === 200, r.d);
r = await rpc(a, "chat_file_done", { p_id: f }); check("the server agrees all of it is there", r.d === true, r.d);
r = await down(a, `${at}/original`); check("another device gets the very same file", r.s === 200 && r.b.equals(pdf), [r.s, r.b.length]);
r = await down(b, `${at}/original`); check("another student can't open it", r.s >= 400, r.s);
r = await raw(`/storage/v1/object/public/chat-files/${at}/original`, null, { method: "GET" }); check("nobody can with a plain link", r.s >= 400, r.s);
r = await go("/storage/v1/object/list/chat-files", b.t, { prefix: a.id, limit: 10 }); check("another student can't list the folder", r.s >= 400 || r.d.length === 0, r.d);
r = await go(`/storage/v1/object/sign/chat-files/${at}/original`, b.t, { expiresIn: 60 }); check("or make a link to it", r.s >= 400, r.s);
r = await file(b, `${a.id}/${randomUUID()}/original`, "application/pdf", pdf); check("or put something in it", r.s >= 400, r.s);
r = await go("/storage/v1/object/move", b.t, { bucketId: "chat-files", sourceKey: `${at}/original`, destinationKey: `${b.id}/${f}/original` }); check("or move it to theirs", r.s >= 400, r.s);
await drop(b, [`${at}/original`]); r = await down(a, `${at}/original`); check("or delete it", r.s === 200, r.s);
const g = randomUUID();
await put(a, [row(a, "c2", chat("a web page", [{ id: g, title: "x.html" }]))]); await rpc(a, "chat_file_start", { p_id: g, p_bytes: 10 });
r = await file(a, `${a.id}/${g}/original`, "text/html", Buffer.from("<script>1</script>")); check("a web page is refused", r.s >= 400, r.s);
r = await file(a, `${a.id}/${g}/original`, "application/pdf", Buffer.alloc(21 * 1024 * 1024, 1)); check("a 21 MB file is refused", r.s >= 400, r.s);

r = await patch(a, "kind=eq.chat&item_id=eq.c1", { deleted: true, data: null }); check("the chat is deleted", r.d?.length === 1, r.d);
r = await rpc(a, "chat_files_spare"); check("the server names its file as not used any more", Array.isArray(r.d) && r.d.includes(f), r.d);
r = await drop(a, [`${at}/original`, `${at}/kept.json`]); check("the app deletes it", r.s === 200 && r.d?.length === 2, r.d);
r = await rpc(a, "chat_file_gone", { p_ids: [f] }); check("and nothing of it is left", Array.isArray(r.d) && r.d.includes(f), r.d);
r = await down(a, `${at}/original`, `?at=${Date.now()}`); check("the file is really gone", r.s >= 400, r.s);
// Supabase's own network may still have a copy for a moment, for the student who had just opened it and nobody else.
const from = Date.now(); for (r = await down(a, `${at}/original`); r.s === 200 && Date.now() - from < 90_000; r = await down(a, `${at}/original`)) await new Promise((ok) => setTimeout(ok, 5000));
check("and any copy on the way is gone within 90 seconds", r.s >= 400, r.s); console.log(`(it took ${Math.round((Date.now() - from) / 1000)} s)`);
r = await down(b, `${at}/original`); check("another student never got that copy", r.s >= 400, r.s);
r = await patch(a, "kind=eq.chat&item_id=eq.c1", { deleted: false, data: chat("back?") }); check("a deleted chat never comes back", (r.d?.length ?? 0) === 0, r.d);
console.log(bad ? `FULL FAILED ${bad}` : "FULL OK");
process.exit(bad ? 1 : 0);
