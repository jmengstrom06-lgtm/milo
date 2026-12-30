// The files in a chat on two devices: the app's own code, the real rules on a throwaway Postgres, and a stand-in for the
// Storage API that asks those rules before every request (tests/helpers/syncPg.ts).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chatFiles, filesPrompt } from "../src/main/chatFiles";
import { makeFileSync, type FileState } from "../src/main/chatFileSync";
import { pgBin } from "./helpers/roomsPg";
import { device, id, restOn, startSync, storeOn, type Pg } from "./helpers/syncPg";

describe.runIf(!!pgBin())("files in a chat, on every device", () => {
  let pg: Pg;
  const blobs = new Map<string, Buffer>(), dirs: string[] = [];
  beforeAll(async () => void (pg = await startSync()), 90_000);
  afterAll(() => pg?.stop());
  beforeEach(async () => (blobs.clear(), void (await pg.sql("delete from public.sync_items; delete from public.chat_files; delete from storage.objects; update auth.users set is_anonymous = false"))));
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

  /** One computer with chats and files. `sync` is what the app does every few seconds. */
  function mac(n: string) {
    const d = device(pg, n), dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-files-")), files = chatFiles(() => dir), real = storeOn(pg, () => d.student, blobs);
    dirs.push(dir);
    const x = { d, dir, files, asked: [] as string[], saved: null as string | null, cut: null as null | ((p: string, m: string) => boolean), time: 0, fs: null as unknown as ReturnType<typeof makeFileSync> };
    const start = () => (x.fs = makeFileSync({
      who: () => (d.student ? { id: id(d.student), guest: d.guest } : null),
      rest: async (p, i) => (d.online ? restOn(pg, () => d.student)(p, i) : { status: 0, data: null }),
      store: async (p, i) => {
        x.asked.push(`${i.method} ${p}`);
        return !d.online || x.cut?.(p, i.method) ? { status: 0, body: Buffer.alloc(0) } : real(p, i);
      },
      files, load: () => (x.saved ? JSON.parse(x.saved) : null), save: (s: FileState) => void (x.saved = JSON.stringify(s)), now: () => Date.now() + x.time,
    }));
    start();
    return Object.assign(x, {
      start,
      add: (cid: string, title: string, raw: Buffer, name: string, kind = "pdf", text = `words of ${title}`) => {
        const fid = files.put({ title, kind, parts: [{ label: "Page 1", text }], pics: ["data:image/png;base64,AAAA"], raw, name })!;
        if (!d.chat(cid)) d.say(cid, "look at this");
        d.edit(cid, (c) => ({ ...c, files: [...(c.files ?? []), { id: fid, title, at: Date.now() }], filesAt: Date.now() }));
        return fid;
      },
      sync: async () => {
        await d.sync();
        x.time += 60e3;
        if (d.said === "ok") await x.fs.look(d.list.flatMap((c) => c.files?.map((f) => f.id) ?? []));
      },
    });
  }
  const names = async () => (await pg.sql("select coalesce(string_agg(name, ' ' order by name), '') from storage.objects")).split(" ").filter(Boolean);
  const pdf = Buffer.from("%PDF-1.4 the real thing");

  it("added on one, there on the other: the chip at once, the words when asked about, the file itself when opened", async () => {
    const a = mac("a"), b = mac("a"), f = a.add("c1", "Syllabus", pdf, "Syllabus.PDF");
    await a.sync(), await b.sync();
    expect(b.d.chat("c1")!.files).toMatchObject([{ id: f, title: "Syllabus" }]);
    expect(b.asked.filter((x) => x.startsWith("GET"))).toEqual([]); // (nothing is fetched until it is wanted)
    expect(b.files.get(f)).toBeNull();
    expect(await b.fs.get(f)).toBe("ok");
    const asked = filesPrompt([b.files.get(f)!], [], "what is this?", "Sam");
    expect(JSON.stringify(asked.messages)).toContain("words of Syllabus");
    expect(JSON.stringify(asked.messages)).toContain('"data":"AAAA"');
    expect(b.files.original(f)).toBeNull();
    expect(await b.fs.get(f, true)).toBe("ok");
    const open = b.files.copyToOpen(f)!;
    expect(path.basename(open)).toBe("Syllabus.pdf");
    expect(fs.readFileSync(open)).toEqual(pdf);
    // kept: with no internet it still opens, and it is never fetched or sent again
    const n = b.asked.length;
    b.d.online = false;
    expect(await b.fs.get(f, true)).toBe("ok");
    b.d.online = true;
    await b.sync(), await a.sync(), await a.sync();
    a.start(), await a.sync();
    expect(b.asked.length).toBe(n);
    expect(a.asked.filter((x) => x.startsWith("POST"))).toHaveLength(2);
  });

  it("nothing about this computer goes up: no path, no other key", async () => {
    const a = mac("a"), f = a.add("c1", "Notes", Buffer.from("x"), "/Users/sam/secret/Notes.txt", "text");
    a.d.edit("c1", (c) => ({ ...c, path: "/Users/sam", messages: c.messages.map((m) => ({ ...m, screen: "data:image/png" })) }) as never);
    await a.sync();
    const all = [...blobs.values()].join(" ") + (await pg.sql("select data::text from public.sync_items"));
    expect(all).toContain("words of Notes");
    expect(all).not.toMatch(/Users|secret|screen/);
    expect(Object.keys(JSON.parse(blobs.get(`${id("a")}/${f}/kept.json`)!.toString())).sort()).toEqual(["at", "ext", "id", "kind", "original", "parts", "pics", "title", "v"]);
  });

  it("no internet halfway, and Milo closed halfway: picked up again, each part sent once", async () => {
    const a = mac("a"), f = a.add("c1", "One", pdf, "One.pdf"), g = a.add("c1", "Two", pdf, "Two.pdf");
    a.cut = (p, m) => m === "POST" && p.endsWith("kept.json");
    await a.sync();
    expect(await names()).toEqual([`${id("a")}/${f}/original`]);
    expect(await a.fs.get(f, true)).toBe("ok"); // (the chat doesn't notice)
    a.cut = null;
    a.start();
    await a.sync();
    expect((await names()).sort()).toEqual([f, g].flatMap((x) => [`${id("a")}/${x}/kept.json`, `${id("a")}/${x}/original`]).sort());
    expect(await pg.sql("select count(*) from public.chat_files where open_until is null")).toBe("2");
  });

  it("couldn't get it, not there yet, or only its words: each is said, and trying again works", async () => {
    const a = mac("a"), b = mac("a"), f = a.add("c1", "One", pdf, "One.pdf");
    await a.d.sync(), await b.d.sync();
    expect(await b.fs.get(f)).toBe("missing"); // (the chat is there before the file is)
    await a.sync();
    b.d.online = false;
    expect(await b.fs.get(f)).toBe("off");
    b.d.online = true;
    expect(await b.fs.get(f)).toBe("ok");
    // from before every original was kept
    const old = randomUUID();
    fs.writeFileSync(path.join(a.dir, `${old}.json`), JSON.stringify({ id: old, title: "Old", kind: "pdf", parts: [{ label: "", text: "old words" }], pics: [], at: 5 }));
    a.d.edit("c1", (c) => ({ ...c, files: [...c.files!, { id: old, title: "Old" }] }));
    await a.sync(), await b.sync();
    expect(await b.fs.get(old)).toBe("ok");
    expect(await b.fs.get(old, true)).toBe("words");
    expect(await b.fs.get("../../etc/passwd")).toBe("missing");
    b.d.guest = true;
    expect(await b.fs.get(randomUUID())).toBe("gone");
  });

  it("a chat is deleted: its files go too, after a crash as well; a file in two chats goes with the last one; taking one out deletes it", async () => {
    const a = mac("a"), b = mac("a"), f = a.add("c1", "One", pdf, "One.pdf"), both = a.add("c1", "Both", pdf, "Both.pdf");
    a.d.say("c2", "other"), a.d.edit("c2", (c) => ({ ...c, files: [{ id: both, title: "Both" }] }));
    const out = a.add("c2", "Out", pdf, "Out.pdf");
    await a.sync();
    expect(await names()).toHaveLength(6);
    a.d.edit("c2", (c) => ({ ...c, files: c.files!.filter((x) => x.id !== out) }));
    await a.sync();
    expect((await names()).some((n) => n.includes(out))).toBe(false);
    await a.d.drop("c1");
    await a.d.sync(); // (and here Milo is closed: the chat is gone, its files aren't yet)
    expect((await names()).some((n) => n.includes(f))).toBe(true);
    await b.sync(); // (another device finishes it)
    expect(await names()).toEqual([`${id("a")}/${both}/kept.json`, `${id("a")}/${both}/original`]);
    await b.d.drop("c2");
    await b.sync();
    expect([await names(), blobs.size, await pg.sql("select count(*) from public.chat_files")]).toEqual([[], 0, "0"]);
  });

  it("deleted while its file is going up: nothing is left behind", async () => {
    const a = mac("a"), b = mac("a");
    a.add("c1", "One", pdf, "One.pdf");
    await a.d.sync(), await b.d.sync();
    await b.d.drop("c1");
    let once = true;
    a.cut = (p) => (once && p.endsWith("original") && (once = false), false);
    const going = a.fs.look(a.d.list.flatMap((c) => c.files!.map((x) => x.id)));
    await b.d.sync(), await going;
    a.time += 60e3;
    await a.sync(), await b.sync();
    a.start(), await a.sync();
    expect([await names(), blobs.size]).toEqual([[], 0]);
  });

  it("a chat this Mac's full list has dropped keeps its files", async () => {
    const a = mac("a"), f = a.add("c1", "One", pdf, "One.pdf");
    await a.sync();
    a.d.list = [];
    a.d.say("c2", "x");
    for (let i = 0; i < 5; i++) await a.sync();
    expect((await names()).some((n) => n.includes(f))).toBe(true);
  });

  it("500 MB in all, counted by the server: the chat works on, and room comes back when something is deleted", async () => {
    const a = mac("a"), f = a.add("c1", "One", pdf, "One.pdf");
    await a.sync();
    await pg.sql(`update storage.objects set metadata = '{"size": 499999990}' where name like '%original'`);
    const g = a.add("c2", "Two", pdf, "Two.pdf");
    await a.sync();
    expect([a.fs.isFull(), a.fs.isFull() && (await names()).some((n) => n.includes(g)), await a.fs.get(g, true)]).toEqual([true, false, "ok"]);
    const n = a.asked.length;
    await a.sync();
    expect(a.asked.length).toBe(n); // (not asked again every few seconds)
    await a.d.drop("c1");
    await a.sync();
    expect([a.fs.isFull(), (await names()).every((x) => x.includes(g)), (await names()).length, f !== g]).toEqual([false, true, 2, true]);
  });

  it("skipping the app gives no more room: many at once, a size that isn't true, a second upload after the first", async () => {
    const a = mac("a"), rest = restOn(pg, () => "a"), store = storeOn(pg, () => "a", blobs), ids = Array.from({ length: 30 }, () => randomUUID());
    a.d.say("c1", "x"), a.d.edit("c1", (c) => ({ ...c, files: ids.map((x) => ({ id: x, title: "t" })) }));
    await a.d.sync();
    const start = async (x: string, bytes = 1) => (await rest("rpc/chat_file_start", { method: "POST", body: { p_id: x, p_bytes: bytes } })).data;
    const said = await Promise.all(ids.map((x) => start(x)));
    expect(said.filter((x) => x === "ok")).toHaveLength(13); // (12 on their way count as 480 MB)
    expect(said.filter((x) => x === "full")).toHaveLength(17);
    const x = ids[said.indexOf("ok")], put = (name: string, over = false) => store(`object/chat-files/${id("a")}/${x}/${name}`, { method: "POST", body: Buffer.from("1"), type: "application/json", over });
    expect((await put("kept.json")).status).toBe(200);
    expect((await put("kept.json")).status).toBe(400);
    expect((await put("kept.json", true)).status).toBe(400); // (never written over)
    expect((await rest("rpc/chat_file_done", { method: "POST", body: { p_id: x } })).data).toBe(true);
    expect((await put("original")).status).toBe(400); // (its time is over)
    expect(await start(x)).toBe("have");
    expect(await start(randomUUID())).toBe("no_chat");
    expect((await rest(`chat_files?id=eq.${x}&select=id`, { method: "PATCH", body: { open_until: "2099-01-01" }, prefer: "return=representation" })).status).toBe(403);
  }, 30_000);

  it("only their own folder, only the two names, only the kinds and sizes there are", async () => {
    const a = mac("a"), f = a.add("c1", "Private", pdf, "P.pdf"), g = a.add("c1", "Next", pdf, "N.pdf");
    a.cut = (p, m) => m === "POST" && p.includes(g);
    await a.sync();
    const A = id("a"), B = id("b"), as = (n: string | null) => storeOn(pg, () => n, blobs), post = (n: string | null, name: string, body = Buffer.from("1"), type = "application/json") => as(n)(`object/chat-files/${name}`, { method: "POST", body, type });
    // someone else: read, list, write, write over, delete
    for (const n of ["b", null]) {
      expect((await as(n)(`object/authenticated/chat-files/${A}/${f}/original`, { method: "GET" })).status).toBe(400);
      expect(await pg.asUser("b", "select count(*) from storage.objects", n ? "authenticated" : "anon")).toBe("0");
      expect((await post(n, `${A}/${g}/original`)).status).toBe(400);
      expect((await as(n)(`object/chat-files/${A}/${f}/original`, { method: "POST", body: Buffer.from("evil"), type: "text/plain", over: true })).status).toBe(400);
      await as(n)("object/chat-files", { method: "DELETE", body: { prefixes: [`${A}/${f}/original`, `${A}/${f}/kept.json`] } });
    }
    expect(blobs.get(`${A}/${f}/original`)).toEqual(pdf);
    expect((await names()).filter((n) => n.includes(f))).toHaveLength(2);
    const rb = restOn(pg, () => "b");
    expect((await rb("rpc/chat_files_spare", { method: "POST", body: {} })).data).toEqual([]);
    expect((await rb("rpc/chat_file_start", { method: "POST", body: { p_id: g, p_bytes: 1 } })).data).toBe("no_chat");
    expect((await rb("chat_files?select=id")).data).toEqual([]);
    // someone who learned the file's id, and made a chat of their own that names it: still only their own folder
    const thief = device(pg, "b");
    thief.say("c1", "x"), thief.edit("c1", (c) => ({ ...c, files: [{ id: g, title: "mine now" }] }));
    await thief.sync();
    expect((await rb("rpc/chat_file_start", { method: "POST", body: { p_id: g, p_bytes: 1 } })).data).toBe("ok");
    expect((await post("b", `${A}/${g}/original`)).status).toBe(400);
    expect((await as("b")(`object/authenticated/chat-files/${A}/${g}/original`, { method: "GET" })).status).toBe(400);
    // tricks with the path, in their own name (g may go up right now)
    for (const name of [`${A}/${g}/other`, `${A}/${g}/original/x`, `${A}/../${B}/${g}/original`, `${A}/${g}/../../${B}/original`, `${A}//${g}/original`, `/${A}/${g}/original`, `${A}/${g.toUpperCase()}/original`, `${A}/${g}/original\n`, `${B}/${g}/original`, `${A}/original`]) expect((await post("a", encodeURIComponent(name))).status, name).toBe(400);
    expect((await post("a", `${A}/${g}/original`, Buffer.alloc(20 * 1024 * 1024 + 1), "application/pdf")).body.toString()).toContain("413");
    expect((await post("a", `${A}/${g}/original`, Buffer.from("<script>"), "text/html")).body.toString()).toContain("415");
    expect((await post("a", `${A}/${g}/original`, pdf, "application/pdf")).status).toBe(200);
    await pg.guest("a");
    expect((await restOn(pg, () => "a")("rpc/chat_file_start", { method: "POST", body: { p_id: g, p_bytes: 1 } })).data).toBe("guest");
    expect((await post("a", `${A}/${g}/kept.json`)).status).toBe(400);
  });

  it("a guest's files stay, and go along once they have an email; another student on this Mac gets none of them", async () => {
    const a = mac("a");
    a.d.guest = true;
    const f = a.add("c1", "One", pdf, "One.pdf");
    await a.sync();
    expect([a.asked, await names()]).toEqual([[], []]);
    a.d.guest = false;
    await a.sync();
    expect(await names()).toHaveLength(2);
    // signed out in the middle of a file
    const g = a.add("c1", "Two", pdf, "Two.pdf");
    a.cut = (p) => (p.endsWith(`${g}/original`) && (a.d.student = "b"), false);
    await a.sync();
    expect((await names()).every((n) => n.startsWith(id("a")))).toBe(true);
    expect(await a.fs.get(f)).toBe("ok");
  });

  it("a very big set of pictures still fits, and a file over 20 MB keeps its words", async () => {
    const a = mac("a"), b = mac("a"), pic = `data:image/jpeg;base64,${"A".repeat(1_900_000)}`;
    const f = a.files.put({ title: "Scan", kind: "pdf", parts: [], pics: Array(12).fill(pic), raw: Buffer.alloc(21 * 1024 * 1024), name: "Scan.pdf" })!;
    a.d.say("c1", "x"), a.d.edit("c1", (c) => ({ ...c, files: [{ id: f, title: "Scan" }] }));
    await a.sync(), await b.sync();
    expect(await b.fs.get(f)).toBe("ok");
    expect(b.files.get(f)!.pics.length).toBeGreaterThan(8);
    expect(await b.fs.get(f, true)).toBe("words");
  }, 30_000);

  it("a Word file and a spreadsheet can still be changed as what they are, on the other device", async () => {
    const zip = Buffer.from("PK\u0003\u0004 word"), a = mac("a"), b = mac("a"), w = a.add("c1", "Essay", zip, "Essay.docx", "word"), s = a.add("c1", "Budget", Buffer.from("a,b\n1,2"), "Budget.csv", "sheet"), code = a.add("c1", "run", Buffer.from("print(1)"), "run.py", "text");
    await a.sync(), await b.sync();
    for (const x of [w, s, code]) expect(await b.fs.get(x, true)).toBe("ok");
    expect(b.files.raw(w)).toEqual(zip);
    expect(b.files.raw(s, "sheet")!.toString()).toBe("a,b\n1,2");
    expect(b.files.copyToOpen(code)).toMatch(/run\.txt$/); // (shown, never run)
    b.files.drop([w, s, code]);
    expect(fs.readdirSync(b.dir).filter((n) => n !== "open")).toEqual([]);
    expect(fs.readdirSync(path.join(b.dir, "open"))).toEqual([]);
  });

  it("the checks after the migration all say ok, and the check for the real test server passes against these rules", async () => {
    const said = await pg.sql(fs.readFileSync(path.join(__dirname, "../supabase/tests/sync_after.sql"), "utf8"));
    expect(said.split("\n").length).toBeGreaterThan(15);
    expect(said.split("\n").filter((l) => !l.endsWith("|t"))).toEqual([]);
    // tools/sync-live.mjs, spoken to over a real connection
    const http = await import("node:http"), { spawn } = await import("node:child_process"), guests = ["a", "b"];
    await pg.guest("a"), await pg.guest("b");
    const srv = http.createServer((q, res) => {
      const parts: Buffer[] = [];
      q.on("data", (c) => parts.push(c)).on("end", async () => {
        const body = Buffer.concat(parts), p = q.url!, t = String(q.headers.authorization ?? "").replace("Bearer ", "") || null, out = (s: number, d: unknown) => res.writeHead(s, { "content-type": "application/json" }).end(Buffer.isBuffer(d) ? d : JSON.stringify(d));
        if (p.startsWith("/auth/v1/signup")) { const n = guests.shift()!; return out(200, { access_token: n, user: { id: id(n) } }); }
        if (p.startsWith("/rest/v1/")) { const j = body.length ? JSON.parse(body.toString()) : undefined, r = await restOn(pg, () => t)(p.slice(9), { method: q.method, body: q.method === "POST" && !p.includes("/rpc/") && !Array.isArray(j) ? [j] : j, prefer: String(q.headers.prefer ?? "") }); return out(r.status, r.data); }
        if (p.includes("/object/list/")) return out(200, JSON.parse(await pg.asUser(t ?? "a", "select coalesce(json_agg(name), '[]') from storage.objects")));
        if (p.includes("/object/public/")) return out(400, {});
        const r = await storeOn(pg, () => t, blobs)(p.replace("/storage/v1/", ""), { method: q.method!, body, type: String(q.headers["content-type"]) });
        return out(r.status, r.body);
      });
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    const run = (env: Record<string, string>) => new Promise<{ code: number | null; out: string }>((ok) => { const c = spawn("node", [path.join(__dirname, "../tools/sync-live.mjs")], { env: { PATH: process.env.PATH!, MILO_SUPABASE_ANON: "x", ...env } }); let o = ""; c.stdout.on("data", (x) => (o += x)), c.stderr.on("data", (x) => (o += x)), c.on("close", (code) => ok({ code, out: o })); });
    try {
      const r = await run({ MILO_SUPABASE_URL: `http://localhost:${(srv.address() as { port: number }).port}`, MILO_SUPABASE_TEST_REF: "localhost" });
      expect(r.out.split("\n").filter((l) => /FAIL|Error/.test(l))).toEqual([]);
      expect([r.code, r.out]).toEqual([0, expect.stringContaining("SYNC OK")]);
      for (const env of [{}, { MILO_SUPABASE_URL: "https://ptfvptkhzxnpvdhgnfcp.supabase.co", MILO_SUPABASE_TEST_REF: "ptfvptkhzxnpvdhgnfcp" }, { MILO_SUPABASE_URL: "https://ptfvptkhzxnpvdhgnfcp.supabase.co", MILO_SUPABASE_TEST_REF: "vtzzoadknvgwgqbnwxkm" }]) expect((await run(env)).code).not.toBe(0);
    } finally {
      srv.close();
    }
  }, 60_000);

  it("the undo note in the migration really undoes it", async () => {
    const p2 = await startSync(true, false);
    try {
      const { MIGRATION } = await import("./helpers/syncPg"), text = fs.readFileSync(MIGRATION, "utf8");
      const notes = text.split(/-- To undo/).slice(1).map((t) => t.split("\n").slice(1).filter((l, i, all) => l.startsWith("--") && all.slice(0, i).every((x) => x.startsWith("--"))).map((l) => l.replace(/^--\s*/, "")).filter((l) => /;$/.test(l) || /^(?:drop|alter|delete)/.test(l)).join("\n"));
      await p2.sql(`${notes[1]}\ndelete from storage.buckets where id = 'chat-files';\n${notes[0]}`);
      expect(await p2.sql("select count(*) from information_schema.columns where table_name = 'sync_items' and column_name = 'rev'")).toBe("0");
      await p2.sql(text); // (and it can be put back)
    } finally {
      p2.stop();
    }
  }, 60_000);
});
