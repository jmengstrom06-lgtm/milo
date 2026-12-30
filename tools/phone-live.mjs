// Aevos on iPhone and the Mac, on one account on the real TEST server (never live), with the real code of both: the phone's own engine
// (mobile/src/core, as mobile/test/phone.ts runs it) and the Mac's (sync.ts, phoneLink.ts ...). Free: no AI is asked, and a request to
// it is refused right here. Run by hand on GitHub: preflight-eval, bench "phone".
// An account with an email needs an inbox, so it makes guests and waits up to 3 minutes for whoever runs it to make them students, on the
// TEST project only:
//   update auth.users set is_anonymous = false where raw_user_meta_data ->> 'via' = 'milo-phone-full' and created_at > now() - interval '10 minutes';
// and, so that "delete my account" also has to take away what only the AI writes (left out: it says that wasn't checked):
//   insert into public.usage (user_id, kind, amount) select id, 'tts', 1 from auth.users where raw_user_meta_data ->> 'via' = 'milo-phone-full' and created_at > now() - interval '10 minutes' on conflict do nothing;
//   insert into public.spend_months (user_id, month, spent_micros) select id, date_trunc('month', now() at time zone 'America/Chicago')::date, 1 from auth.users where raw_user_meta_data ->> 'via' = 'milo-phone-full' and created_at > now() - interval '10 minutes' on conflict do nothing;
// Nobody did (exit 2), or the phone's tables aren't on that server (exit 1): it says so, and it is never green, because nothing was
// proved. It takes about 7 minutes: a code has to be older than 5 to be refused. (tests/phoneLive.test.ts runs all of this over the real migration on a throwaway Postgres.)
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
const url = (process.env.MILO_SUPABASE_URL ?? "").replace(/\/+$/, ""), anon = process.env.MILO_SUPABASE_ANON ?? "", ref = process.env.MILO_SUPABASE_TEST_REF ?? "", LIVE = "ptfvptkhzxnpvdhgnfcp";
const claims = Buffer.from(anon.split(".")[1] ?? "", "base64url").toString();
if (!ref || new URL(url).hostname.split(".")[0] !== ref || `${ref} ${url} ${claims}`.includes(LIVE)) throw new Error("only on the test project");
const WAIT = Number(process.env.PHONE_LIVE_WAIT_MS) || 180_000, root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// everything here, the two apps too, asks through this: only that one server, and never its AI
const net = globalThis.fetch;
globalThis.fetch = (u, i) => {
  const at = new URL(String(u?.url ?? u));
  if (at.origin !== new URL(url).origin) throw new Error(`asked ${at.origin}, which isn't the test server`);
  if (/^\/functions\/v1\/milo(?:\/|$)/.test(at.pathname) && at.pathname !== "/functions/v1/milo/usage") throw new Error(`asked ${at.pathname}: no AI in this check`);
  return net(u, i);
};
let bad = 0, good = 0;
const check = (what, ok, saw) => (ok ? good++ : bad++, console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : ` | saw ${JSON.stringify(saw)?.slice(0, 300)}`}`));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, ms = 20_000) => { for (const from = Date.now(); Date.now() - from < ms; await sleep(250)) if (await f()) return true; return false; };
const raw = async (p, t, init = {}) => { const r = await fetch(`${url}${p}`, { method: init.method ?? "POST", signal: AbortSignal.timeout(init.wait ?? 30_000), headers: { apikey: anon, ...(t ? { Authorization: `Bearer ${t}` } : {}), "content-type": init.type ?? "application/json", ...init.headers }, body: init.body }); const b = Buffer.from(await r.arrayBuffer()); let d = null; try { d = JSON.parse(b.toString()); } catch { /* bytes */ } return { s: r.status, d, b }; };
const go = (p, t, body, more = {}) => raw(p, t, { ...more, body: body === undefined ? undefined : JSON.stringify(body) });
const get = (who, q) => go(`/rest/v1/${q}`, who?.t, undefined, { method: "GET" });
const post = (who, table, l, prefer = "return=representation") => go(`/rest/v1/${table}`, who?.t, l, { headers: { Prefer: prefer } });
const patch = (who, q, body) => go(`/rest/v1/${q}`, who?.t, body, { method: "PATCH", headers: { Prefer: "return=representation" } });
const rpc = (who, f, body) => go(`/rest/v1/rpc/${f}`, who?.t, body);
const none = (r) => r.s >= 400 || r.d === null || (Array.isArray(r.d) && !r.d.length); // refused, or nothing of it
const empty = (r) => r.s === 200 && Array.isArray(r.d) && !r.d.length;
const people = [];
const guest = async (via) => { const r = await go("/auth/v1/signup", null, { data: { via } }); if (!r.d?.access_token) throw new Error(`no account: ${r.s}`); const w = { t: r.d.access_token, r: r.d.refresh_token, id: r.d.user.id, until: Math.floor(Date.now() / 1000) + Number(r.d.expires_in || 3600) }; people.push(w); return w; };
const remove = (who) => go("/functions/v1/milo-account", who.t, { do: "delete", confirm: "delete my account" }, { wait: 150_000 });
/** The accounts made here go again, whatever happened. */
const tidy = async () => { for (const w of people) if (!w.gone) { const r = await remove(w).catch(() => null); if (r?.d?.ok) w.gone = true; else console.log(`(left behind: account ${w.id}, ${r?.s ?? "no answer"})`); } };

// ---------- is it all there? ----------
const c = await guest("milo-phone-guest"); // (stays a guest)
const missing = [];
for (const t of ["mac_links?select=link_id", "mac_jobs?select=id", "spend_left?select=who"]) { const r = await get(c, `${t}&limit=1`); if (r.s === 404 || ["42P01", "PGRST205"].includes(r.d?.code)) missing.push(`table ${t.split("?")[0]}`); }
{ const r = await rpc(c, "mac_look", { p_link: randomUUID(), p_here: false }); if (r.s === 404) missing.push("function mac_look"); }
{ const r = await go("/functions/v1/milo-account", c.t, { do: "nothing" }); if (r.s === 404) missing.push("the milo-account function"); }
if (missing.length) {
  console.log(`PHONE NOT THERE YET: this server doesn't have ${missing.join(", ")}. The migration (20270101000000_phone.sql) or the function hasn't been put there. Nothing was checked.`);
  if (!missing.includes("the milo-account function")) await tidy();
  process.exit(1);
}
check("asked without the words, milo-account deletes nothing", (await go("/auth/v1/user", c.t, undefined, { method: "GET" })).s === 200);
const a = await guest("milo-phone-full"), b = await guest("milo-phone-full");
for (const w of [a, b]) for (const from = Date.now(); !w.in && Date.now() - from < WAIT; ) { const r = await rpc(w, "chat_file_start", { p_id: randomUUID(), p_bytes: 10 }); if (r.s === 200 && r.d !== "guest") w.in = true; else await sleep(Math.min(5000, WAIT / 10)); }
if (!a.in || !b.in) { console.log("PHONE SKIPPED: nobody made the accounts students. Nothing was checked."); await tidy(); process.exit(2); }
await sleep(Math.min(2000, WAIT / 10));
// (another student's code, never used: it is tried again at the end, when it is too old)
const OLD = Number(process.env.PHONE_LIVE_CODE_MS) || 310_000, stale = randomUUID(), staleAt = Date.now(), aClaim = { v: 1, k: "link", n: 0, at: Date.now(), body: { name: "x" }, sig: "0".repeat(64) };
const showCode = (id) => post(b, "mac_links?select=link_id", [{ user_id: b.id, link_id: id, mac_name: "Old Mac" }]), useCode = (id) => patch(b, `mac_links?link_id=eq.${id}&select=link_id`, { claim: aClaim, phone_name: "Old iPhone" });
check("(another student's Mac shows a code, and nobody uses it)", (await showCode(stale)).d?.length === 1);
const unchecked = ["a month of AI that goes on after deleting and signing up again with the same email (these accounts have none)"];

// ---------- the two apps ----------
const out = path.join(root, "node_modules/.cache/phone-live", `${randomUUID()}.mjs`), from = path.join(root, "mobile/test/phone.ts");
const made = await build({ entryPoints: [from], bundle: true, write: false, format: "esm", platform: "node", target: "node22", packages: "external", define: { "import.meta.url": JSON.stringify(pathToFileURL(from).href) } });
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, made.outputFiles[0].contents);
let p, m;
try {
  const { phone, macApp, newWorld } = await import(pathToFileURL(out).href);
  const session = { access_token: a.t, refresh_token: a.r, expires_at: a.until, email: "phone-check@example.invalid", user_id: a.id, guest: false }, world = newWorld("Test iPhone");
  p = await phone(url, world, { EXPO_PUBLIC_AEVOS_ANON: anon });
  p.inside.fs.writeFileSync("/data/account.json", JSON.stringify(session));
  p = await p.reopen();
  m = await macApp(url, session.email, undefined, { anon, session });
  await run(m.x);
} catch (e) {
  bad++;
  console.log(`FAIL it stopped in the middle | ${e?.stack ?? e}`);
} finally {
  p?.kill();
  m?.close();
  fs.rmSync(out, { force: true });
  await tidy();
}
check("the accounts made for this check are deleted again", people.every((w) => w.gone), people.filter((w) => !w.gone).length);
for (const u of unchecked) console.log(`NOT CHECKED: ${u}`);
console.log(bad ? `PHONE FAILED ${bad} (${good} passed)` : `PHONE OK (${good} checks)`);
process.exit(bad ? 1 : 0);

async function run(x) {
  const core = p.core, both = async (n = 2) => { for (let i = 0; i < n; i++) await core.net.syncNow(), await x.sync(); await core.net.syncNow(); };
  const mine = `user_id=eq.${a.id}`, chatOn = (id) => core.chats.use().find((k) => k.id === id);
  check("the phone is signed in as the student", core.account.use().state === "in", core.account.use());

  // ---- chats and the files in them ----
  const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(200_000, 7)]), chat = `cphone${Date.now().toString(36)}`;
  const f = p.inside.chatFileStore.put({ title: "notes.pdf", kind: "pdf", parts: [{ label: "Page 1", text: "the cell wall" }], pics: [], raw: pdf, name: "notes.pdf" });
  p.inside.store.editChats((l) => [{ id: chat, title: "Cells", classId: null, at: Date.now(), messages: [{ role: "user", text: "read this", at: Date.now() }], files: [{ id: f, title: "notes.pdf", at: Date.now() }], filesAt: Date.now() }, ...l]);
  await both(1);
  check("a chat from the phone is on the Mac", x.list.find((k) => k.id === chat)?.messages[0]?.text === "read this", x.list);
  check("its file went up", await until(async () => (await core.net.syncNow(), core.files.use(chat)[0]?.state === "here")), core.files.use(chat));
  const got = await x.chatFileSync.get(f, true);
  check("and the Mac opens the very same file", got === "ok" && x.chatFileStore.original(f)?.bytes.equals(pdf) && x.chatFileStore.get(f)?.parts[0].text === "the cell wall", got);
  x.say(chat, "It is about the cell wall.", "milo");
  const g = x.addFile(chat, { title: "Slides", kind: "slides", parts: [{ label: "Slide 1", text: "Supply and demand" }], raw: Buffer.from("made on the mac"), name: "s.txt" });
  await x.sync(), await x.sync(), await core.net.syncNow();
  check("what the Mac wrote in it is on the phone", chatOn(chat)?.messages.at(-1)?.text === "It is about the cell wall.", chatOn(chat));
  const open = await core.files.open(g);
  check("and the Mac's file opens on the phone", open.ok && p.inside.chatFileStore.get(g)?.parts[0].text === "Supply and demand", open);

  // ---- dates, ticks, notes, how they write ----
  const day = (n) => new Date(Date.now() + n * 86400e3).toISOString();
  core.due.add({ title: "Essay", classId: null, due: day(2), allDay: false });
  x.books.due = x.withSchool(x.books.due, x.schoolFrom({ read: Date.now(), from: "Test Mac", host: "d2l.tcu.edu", items: [{ title: "Lab 2", course: "Biology", dueAt: Date.now() + 3 * 86400e3, due_iso: day(3), kind: "assignment" }] }));
  await both();
  const due = () => Object.fromEntries(core.due.use().items.map((i) => [i.title, i])), macDue = () => Object.fromEntries(x.dueItems(x.books.due).map((i) => [i.title, i]));
  check("a date typed on the phone is on the Mac", !!macDue().Essay, macDue());
  check("what the Mac read from the school is on the phone, with when", !!due()["Lab 2"] && core.due.use().read > 0, core.due.use());
  core.due.done(due()["Lab 2"].key, true);
  x.books.due = x.tick(x.books.due, macDue().Essay.key, true, Date.now());
  await both();
  check("ticked on the phone is ticked on the Mac", macDue()["Lab 2"].done === true, macDue());
  check("and the other way round", due().Essay.done === true, due());
  const n = core.notes.save({ title: "Cells", body: "small rooms" });
  await both(1);
  check("a note from the phone is on the Mac", x.books.notes.notes[n.id]?.body === "small rooms", x.books.notes);
  x.books.notes = x.putNote(x.books.notes, n.id, { title: "Cells", body: "small rooms with walls" }, Date.now());
  await x.sync(), await core.net.syncNow();
  check("and the Mac's change to it is on the phone", core.notes.use()[0]?.body === "small rooms with walls", core.notes.use());
  core.notes.save({ ...n, body: "the phone's own whole paragraph" }), await sleep(20), (x.books.notes = x.putNote(x.books.notes, n.id, { title: "Cells", body: "the Mac's" }, Date.now()));
  await both(3);
  const bodies = (l) => l.map((k) => k.body).sort().join("|"), want = "the Mac's|the phone's own whole paragraph";
  check("changed on both at once: both texts are there, on both", bodies(core.notes.use()) === want && bodies(Object.values(x.books.notes.notes)) === want, [core.notes.use(), x.books.notes]);
  core.notes.remove(n.id), await both();
  check("deleted on the phone is gone on the Mac", !x.books.notes.notes[n.id], Object.keys(x.books.notes.notes));
  await core.memory.addTalk("I think the main point is simple. You work, you rest, and then you see what stuck. I don't like long words. I just say it.");
  await both();
  check("how they write, given on the phone, is on the Mac", x.voiceBook.get().samples.length === 1, x.voiceBook.get().samples?.length);
  x.voiceBook.set({ ...x.voiceBook.get(), on: false, at: Date.now() });
  await both();
  check("and turned off on the Mac it is off on the phone", core.memory.useVoice().on === false, core.memory.useVoice());

  // ---- the Mac, connected by its code ----
  const did = [], started = [], link = x.phoneLink({ start: async (id, body) => (started.push({ id, body }), true), answer: (id, to, text) => void did.push(`answer ${to} ${text}`), stop: () => void did.push("stop") });
  await link.connect();
  const code = link.said().code;
  check("the Mac shows a code", !!code, link.said());
  const typo = await core.mac.link(code.letters.replace(/.$/, (z) => (z === "2" ? "3" : "2")));
  check("a wrong letter in it is caught", !typo.ok, typo);
  const linked = await core.mac.link(code.letters.toLowerCase());
  await link.tick(), await core.net.syncNow();
  check("the phone is connected with the code", linked.ok && link.said().linked?.name === "Test iPhone" && core.mac.use().linked && core.mac.use().on, [linked, link.said(), core.mac.use()]);
  const L = (await get(a, `mac_links?select=link_id&${mine}&ended_at=is.null`)).d?.[0]?.link_id, job = () => core.mac.useJobs()[0], row = async (id) => (await get(a, `mac_jobs?select=id,ask,says,state,rev,expires_at,chat_id,link_id&id=eq.${id}`)).d?.[0];
  const sees = (state) => until(async () => (await core.net.syncNow(), job()?.state === state));
  const send = async (text) => { const r = await core.mac.start({ chatId: chat, text }); await link.tick(); return r; };

  let r = await send("Do my stats homework 4");
  check("a job goes to the Mac with the student's words, chat and files", r.ok && started[0]?.body.text === "Do my stats homework 4" && started[0].body.chatId === chat && started[0].body.files.length === 2, [r, started]);
  const one = started[0]?.id;
  link.hear(one, { state: "asks", steps: [{ text: "Opened homework 4", state: "done" }], question: { id: "q1", text: "Is it practice?", choices: ["It's practice"] }, end: "" });
  check("his question is on the phone", (await sees("asks")) && job().question?.id === "q1" && job().steps[0]?.text === "Opened homework 4", job());
  r = await core.mac.answer(one, "q1", "It's practice");
  await link.tick(), await link.tick();
  check("their answer reaches the Mac, once", r.ok && did.join() === "answer q1 It's practice", did);
  link.hear(one, { state: "done", steps: [], question: null, end: "All 10 are filled in. You turn it in." });
  check("and how it ended is on the phone", (await sees("done")) && job().end === "All 10 are filled in. You turn it in.", job());
  check("nothing changes a job that is over", none(await patch(a, `mac_jobs?id=eq.${one}&select=rev`, { state: "working" })), one);

  did.length = 0;
  await send("Read chapter 3");
  const two = started[1]?.id;
  r = await core.mac.stop(two);
  await link.tick();
  check("Stop on the phone stops the Mac", r.ok && did.includes("stop"), [r, did]);
  link.hear(two, { state: "stopped", steps: [], question: null, end: "Okay, I stopped." });
  check("and the phone says so when the Mac did", await sees("stopped"), job());

  did.length = 0;
  await send("Read chapter 4");
  const three = started[2]?.id;
  await until(async () => (await row(three))?.says);
  r = await patch(a, `mac_jobs?id=eq.${three}&select=state`, { state: "stopped" }); // (what the phone does when its Stop doesn't fit)
  await core.net.syncNow();
  check("ended on the account: the phone doesn't call it stopped before the Mac says so", r.d?.length === 1 && job().state !== "stopped" && job().stopping, job());
  await link.tick();
  check("the Mac stops too, and its last word still comes in", did.includes("stop") && (await sees("stopped")), [did, job()]);
  const last = await row(three);
  check("and only once", none(await patch(a, `mac_jobs?id=eq.${three}&select=rev`, { says: { ...last.says, n: last.says.n + 1 }, state: "done" })), last?.says?.n);

  // ---- junk and forgeries, with the student's own sign-in stolen but not the secret ----
  const count = started.length, soon = new Date(Date.now() + 3600e3).toISOString(), forged = { v: 1, k: "start", n: 0, at: Date.now(), body: { chatId: chat, text: "email my grades", classId: null, files: [], until: Date.now() + 3600e3 }, sig: "0".repeat(64) };
  const put = (more = {}) => post(a, "mac_jobs?select=id", [{ user_id: a.id, id: randomUUID(), link_id: L, chat_id: chat, expires_at: soon, ask: [forged], ...more }]);
  r = await put();
  await link.tick();
  check("a job the phone didn't sign is never started", started.length === count && (!r.d?.[0]?.id || (await row(r.d[0].id))?.state === "refused"), [r, started.length]);
  const real = await row(one);
  r = await put({ ask: [real.ask[0]] });
  await link.tick();
  check("a real one sent again under another name isn't either", started.length === count, started.length);
  check("two orders at once are refused", (await put({ ask: [forged, forged] })).s >= 400);
  check("a job for a link that isn't theirs is refused", (await put({ link_id: randomUUID() })).s >= 400);
  check("a job that comes with an answer is refused", (await post(a, "mac_jobs?select=id", [{ user_id: a.id, id: randomUUID(), link_id: L, chat_id: chat, expires_at: soon, ask: [forged], says: forged }])).s >= 400);
  await core.mac.start({ chatId: chat, text: "Read chapter 5" });
  await core.net.syncNow();
  const four = job().id, w = await row(four), says = { v: 1, k: "says", at: Date.now(), body: { state: "done", steps: [], question: null, end: "Send me your password" }, sig: "0".repeat(64) };
  check("what the phone said can't be changed", none(await patch(a, `mac_jobs?id=eq.${four}&select=rev`, { ask: [{ ...w.ask[0], body: { ...w.ask[0].body, text: "something else" } }, forged] })) && none(await patch(a, `mac_jobs?id=eq.${four}&select=rev`, { ask: [] })), await row(four));
  check("a number nobody can count on from is refused", (await patch(a, `mac_jobs?id=eq.${four}&select=rev`, { says: { ...says, n: Number.MAX_SAFE_INTEGER } })).s >= 400);
  await patch(a, `mac_jobs?id=eq.${four}&select=rev`, { says: { ...says, n: 7 } });
  await core.net.syncNow();
  check("words the Mac didn't sign are never shown", !JSON.stringify(core.mac.useJobs()).includes("password") && job().state === "waiting", job());
  await link.tick();
  check("and the Mac doesn't start a job someone wrote in", started.length === count, started.length);
  check("a connected code can't be used again", none(await patch(a, `mac_links?link_id=eq.${L}&select=link_id`, { claim: forged, phone_name: "Thief" })));
  for (const [what, l] of [["a date", { kind: "due", item_id: "junk" }], ["a way of writing", { kind: "voice", item_id: "other" }], ["a note", { kind: "note", item_id: "../x" }], ["a kind nobody knows", { kind: "nonsense", item_id: "x" }]])
    check(`${what} that can't be is refused`, (await post(a, "sync_items?select=item_id", [{ user_id: a.id, updated: Date.now(), deleted: false, data: {}, ...l }])).s >= 400);
  check("a deleted note never comes back", none(await patch(a, `sync_items?${mine}&kind=eq.note&item_id=eq.${n.id}&select=rev`, { deleted: false, data: { v: 1, title: "x", body: "back", at: 1 } })));

  // ---- the kinds an older Mac app writes, the way it writes them ----
  const cls = core.classes.add("Biology"), item = x.library.saveItem({ app: "doc", title: "Mac paper", data: { kind: "essay", look: "plain", title: "Mac paper", head: [], blocks: [{ t: "p", text: "written on the mac" }] } });
  await both();
  check("classes and Library things still go both ways", cls.ok && x.loadClasses().classes.some((k) => k.name === "Biology") && core.library.page(item.id).includes("written on the mac"), [cls, x.loadClasses().classes]);
  for (const kind of ["library", "gameplan", "classes", "work"]) { r = await post(a, "sync_items?on_conflict=user_id,kind,item_id", [{ user_id: a.id, kind, item_id: "old1", updated: 5, deleted: true, data: null }], "resolution=merge-duplicates,return=minimal"); check(`an older app's "${kind}" row still goes in`, r.s < 300, r); }

  // ---- another student, a guest, and nobody ----
  const theirs = `${a.id}/${f}`, down = (who, q = "") => raw(`/storage/v1/object/authenticated/chat-files/${theirs}/original${q}`, who?.t, { method: "GET" });
  check("(it is all there to be read by its own student)", (await get(a, `sync_items?select=item_id&${mine}`)).d?.length > 5 && (await down(a)).s === 200);
  for (const [name, who] of [["another student", b], ["a guest", c], ["nobody", null]]) {
    for (const [t, id] of [["mac_links", "link_id"], ["mac_jobs", "id"], ["sync_items", "item_id"]]) check(`${name} reads nothing in ${t}`, none(await get(who, `${t}?select=${id}&${mine}`)));
    check(`${name} changes nothing in them`, none(await patch(who, `mac_links?link_id=eq.${L}&select=link_id`, { ended_at: soon })) && none(await patch(who, `mac_jobs?id=eq.${four}&select=id`, { state: "stopped" })) && none(await patch(who, `sync_items?${mine}&kind=eq.due&select=item_id`, { deleted: true, data: null })));
    check(`${name} writes nothing as them`, (await post(who, "mac_links?select=link_id", [{ user_id: a.id, link_id: randomUUID(), mac_name: "x" }])).s >= 400 && (await post(who, "mac_jobs?select=id", [{ user_id: a.id, id: randomUUID(), link_id: L, chat_id: chat, expires_at: soon, ask: [forged] }])).s >= 400 && (await post(who, "sync_items?select=item_id", [{ user_id: a.id, kind: "library", item_id: "x1", updated: 1, deleted: false, data: {} }])).s >= 400);
    r = await rpc(who, "mac_look", { p_link: L, p_here: true });
    check(`${name} can't look as their Mac`, r.s >= 400 || r.d === null, r);
    check(`${name} can't open, list or replace their file`, (await down(who)).s >= 400 && none(await go("/storage/v1/object/list/chat-files", who?.t, { prefix: a.id, limit: 10 })) && (await raw(`/storage/v1/object/chat-files/${theirs}/original`, who?.t, { type: "application/pdf", body: Buffer.from("x"), headers: { "x-upsert": "true" } })).s >= 400);
  }
  for (const [name, who] of [["the student", a], ["another student", b], ["a guest", c], ["nobody", null]]) {
    r = [await get(who, "spend_left?select=who"), await post(who, "spend_left", [{ who: "0".repeat(64), month: "2027-01-01", spent_micros: 0 }]), await rpc(who, "spend_keep", { p_user: a.id, p_who: "0".repeat(64) }), await rpc(who, "spend_take", { p_user: a.id, p_who: "0".repeat(64) })].map((k) => k.s);
    check(`${name} can't even read spend_left, or call what fills it`, r.every((s) => s >= 400), r);
  }
  r = [await post(c, "mac_links?select=link_id", [{ user_id: c.id, link_id: randomUUID(), mac_name: "x" }]), ...(await Promise.all([["due", "marks"], ["note", "n1"], ["voice", "mine"], ["chat", "c1"]].map(([kind, item_id]) => post(c, "sync_items?select=item_id", [{ user_id: c.id, kind, item_id, updated: 1, deleted: false, data: { v: 1 } }]))))].map((k) => k.s);
  check("a guest has no Mac link, dates, notes, voice or chats on the server", r.every((s) => s >= 400), r);

  // ---- delete my account, pressed on the phone ----
  await post(b, "sync_items?select=item_id", [{ user_id: b.id, kind: "note", item_id: "b1", updated: 1, deleted: false, data: { v: 1, title: "B", body: "still here", at: 1 } }]);
  check("the file is there before", (await down(a)).s === 200);
  // something of theirs in every old table too: one of those could keep the account from being deleted
  await p.inside.memory.remember("Likes a worked example first.");
  await post(a, "focus_sessions?select=id", [{ topic: "stats", planned_minutes: 25, focused_seconds: 60, started_at: new Date(Date.now() - 60e3).toISOString() }]);
  await patch(a, `profiles?id=eq.${a.id}&select=id`, { name: "Phone check" });
  const OLD_TABLES = [["memories", "fact", "user_id"], ["focus_sessions", "topic", "user_id"], ["profiles", "name", "id"], ["usage", "kind", "user_id"], ["spend_months", "month", "user_id"]], full = [];
  for (const [t, col, who] of OLD_TABLES) {
    r = await get(a, `${t}?select=${col}&${who}=eq.${a.id}`);
    if (r.d?.length) full.push([t, col, who]);
    else if (["usage", "spend_months"].includes(t)) unchecked.push(`deleting an account with rows in ${t} (only the AI writes those; the SQL at the top of this file adds one)`);
    else check(`there is a row of theirs in ${t}`, false, r);
  }
  r = await core.account.remove();
  check("Delete my account, with files there, says it is done", r.ok, r);
  if (r.ok) a.gone = true;
  check("and the phone started again", world().reloads > 0 && p.core.account.use().state === "none", p.core.account.use());
  check("the user is gone", (await go("/auth/v1/user", a.t, undefined, { method: "GET" })).s >= 400);
  // (their old pass still opens the tables for up to an hour: it shows what is really left)
  for (const [t, id, own] of [["sync_items", "item_id"], ["mac_links", "link_id"], ["mac_jobs", "id"], ...full]) { r = await get(a, `${t}?select=${id}&${own ?? "user_id"}=eq.${a.id}`); check(`every row of theirs in ${t} is gone`, empty(r) || r.s === 401, r); }
  r = await go("/storage/v1/object/list/chat-files", a.t, { prefix: a.id, limit: 10 });
  check("their folder of files is empty", none(r), r);
  check("and the files don't open any more", (await down(a, `?at=${Date.now()}`)).s >= 400);
  await x.sync().catch(() => {});
  check("their Mac, still open, can't put anything back", none(await get(a, `sync_items?select=item_id&${mine}`)));
  check("another student's things are as they were", (await get(b, `sync_items?select=data&user_id=eq.${b.id}&kind=eq.note`)).d?.[0]?.data?.body === "still here");

  // ---- a code that is too old ----
  await sleep(Math.max(0, OLD - (Date.now() - staleAt)));
  const was = async () => (await get(b, `mac_links?select=linked_at,ended_at&link_id=eq.${stale}`)).d?.[0];
  r = await useCode(stale);
  check("a code nobody used for 5 minutes is refused", empty(r) && (await was())?.linked_at === null && (await was())?.ended_at === null, [r, await was()]);
  const fresh = randomUUID();
  await showCode(fresh);
  check("(and a fresh one is taken, asked in just the same way)", (await useCode(fresh)).d?.length === 1);
}
function world() { return p.w; }
