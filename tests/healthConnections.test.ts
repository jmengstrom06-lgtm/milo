// The parts between the parts (Dec 29 2026 health review, "connections"): accounts, sync, the AI door, files on disk,
// D2L, Google, updates and windows. One describe per finding.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// A sign-in in these tests is a real one to Milo's code (never a test run), at an address that goes nowhere: every
// request is answered by the fake below.
vi.hoisted(() => {
  for (const k of Object.keys(process.env)) if (/^MILO_/.test(k)) delete process.env[k];
  for (const k of ["NODE_ENV", "VITEST"]) delete process.env[k];
  delete process.env.ANTHROPIC_API_KEY;
  process.env.MILO_SUPABASE_URL = "http://supabase.invalid";
  process.env.MILO_SUPABASE_ANON = "anon";
  process.env.MILO_AUTH_PORT = "47399";
  process.env.MILO_NO_TELEMETRY = "1";
});
const state = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", async (orig) => {
  const stub = await orig<Record<string, any>>();
  const app = new Proxy({} as any, { get: (_t, k) => (k === "getPath" ? () => state.dir : k === "isPackaged" ? false : stub.app[k]) });
  return { ...stub, app, BrowserWindow: { getAllWindows: () => [] }, safeStorage: { isEncryptionAvailable: () => false } };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<object>()), log: () => {} }));

const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
let fresh: string[] = [];
beforeEach(() => {
  state.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-health-"));
  fresh.push(state.dir);
  vi.resetModules();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
  for (const d of fresh) fs.rmSync(d, { recursive: true, force: true });
  fresh = [];
});
const has = (f: string) => fs.existsSync(path.join(state.dir, f));
const read = (f: string) => fs.readFileSync(path.join(state.dir, f), "utf8");
const put = (f: string, t = f) => (fs.mkdirSync(path.dirname(path.join(state.dir, f)), { recursive: true }), fs.writeFileSync(path.join(state.dir, f), t));

/** Supabase, played: accounts by email, the rows each one has. */
function server() {
  const s = { rows: [] as { user_id: string; kind: string; item_id: string; updated: number; deleted: boolean; data: unknown }[], refuse: false, down: false, guests: 0, asked: [] as string[], refresh: 0 };
  const who = (i?: RequestInit) => String(new Headers(i?.headers).get("authorization") ?? "").replace("Bearer t:", "");
  globalThis.fetch = (async (u: string, i: RequestInit = {}) => {
    const url = new URL(String(u)), body = i.body ? JSON.parse(String(i.body)) : {};
    s.asked.push(url.pathname);
    if (s.down) throw new TypeError("fetch failed");
    if (url.pathname.endsWith("/otp")) return json({});
    if (url.pathname.endsWith("/milo-auth")) return json({ code: null });
    if (url.pathname.endsWith("/signup")) return (s.guests++, json({ access_token: `t:guest${s.guests}`, refresh_token: "r", expires_in: 3600, user: { id: `guest${s.guests}`, is_anonymous: true } }));
    if (url.pathname.endsWith("/verify")) {
      const email = body.email ?? body.token_hash;
      return json({ access_token: `t:${email}`, refresh_token: "r", expires_in: 3600, user: { id: `id-${email}`, email } });
    }
    if (url.pathname.endsWith("/token")) return (s.refresh++, s.refuse ? json({ error: "x" }, 400) : json({ access_token: "t:new", refresh_token: "r2", expires_in: 3600 }));
    if (url.pathname.includes("sync_items")) {
      const me = who(i).startsWith("guest") ? who(i) : `id-${who(i)}`;
      if (i.method === "POST") return (s.rows.push(...body.map((r: any) => r)), new Response("", { status: 201 }));
      return json(s.rows.filter((r) => r.user_id === me && `eq.${r.kind}` === url.searchParams.get("kind")));
    }
    if (url.pathname.includes("memories")) return i.method === "POST" ? new Response("", { status: 201 }) : json([]);
    return json({}, 404);
  }) as typeof fetch;
  return s;
}
/** Start Milo's sign-in and sync afresh, the way a start of the app does. */
async function start() {
  vi.resetModules();
  const account = await import("../src/main/account");
  account.settleAccount();
  const [library, classes, sync, kit, memory] = [await import("../src/main/library"), await import("../src/main/classes"), await import("../src/main/sync"), await import("../src/main/kitipc"), await import("../src/main/memory")];
  let restart = 0;
  account.onOtherStudent(() => restart++);
  return { account, library, classes, sync, kit, memory, restarted: () => restart };
}
const of = (rows: { user_id: string; data: unknown }[], id: string) => JSON.stringify(rows.filter((r) => r.user_id === id));

describe("the server's clock", () => {
  it("is read from the Date on its answers, both ways, and a second or two is no difference", async () => {
    const a = await import("../src/main/account");
    let off = 86400e3;
    globalThis.fetch = (async (u: string) => new Response(JSON.stringify(String(u).includes("/signup") ? { access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: "g", is_anonymous: true } } : []), { status: 200, headers: { date: new Date(Date.now() + off).toUTCString() } })) as typeof fetch;
    expect(a.clockAhead()).toBeUndefined();
    for (const x of [86400e3, -86400e3]) {
      off = x;
      await a.restAs("sync_items?select=item_id");
      expect(Math.abs(a.clockAhead()! - x)).toBeLessThan(2000);
    }
    off = 1500;
    await a.restAs("sync_items?select=item_id");
    expect(a.clockAhead()).toBe(0);
  });

  it("forget everything, with this Mac's clock a day behind: the server is told its own time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const real = Date.UTC(2026, 11, 30, 18), disk = new Map<string, string>(), told: number[] = [];
    vi.setSystemTime(real - 86400e3);
    vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) });
    try {
      globalThis.fetch = (async (u: string, i: RequestInit = {}) => {
        const body = i.body ? JSON.parse(String(i.body)) : null, date = new Date(Date.now() + 86400e3).toUTCString(), out = (d: unknown) => new Response(JSON.stringify(d), { headers: { date } });
        if (String(u).includes("/verify")) return new Response(JSON.stringify({ access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: "id-a", email: "a@tcu.edu" } })); // (no Date yet)
        if (i.method === "POST" && body?.[0]?.item_id === "~forgot") return told.push(body[0].updated), out([{ updated: body[0].updated }]);
        return out([]);
      }) as typeof fetch;
      const m = await start(), { forgotNow, forgotAt } = await import("../src/renderer/home/base/chats"), { chatDriver } = await import("../src/renderer/home/base/chatDriver"), { askFrom } = await import("../src/main/chatSync");
      await m.account.verifyCode("a@tcu.edu", "123456");
      forgotNow();
      expect(forgotAt()).toBe(real - 86400e3);
      await chatDriver({ ask: (a) => m.sync.chats.exchange(askFrom(a)), chats: () => [], room: () => ({ most: 400, oldest: 0 }), take: (_d, _g, done) => done() }).now();
      expect(told).toHaveLength(1); // (never the wrong time first)
      expect(Math.abs(told[0] - real)).toBeLessThan(2000);
      expect(forgotAt()).toBe(told[0]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("no room in the account", () => {
  const setup = async (guest: boolean, say: (rows: { item_id: string; deleted: boolean }[]) => Response) => {
    const posts: string[][] = [];
    globalThis.fetch = (async (u: string, i: RequestInit = {}) => {
      const url = String(u), body = i.body ? JSON.parse(String(i.body)) : null;
      if (url.includes("/signup")) return json({ access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: "g1", is_anonymous: true } });
      if (url.includes("/verify")) return json({ access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: "id-a", email: "a@tcu.edu" } });
      if (url.includes("sync_items") && i.method === "POST") return posts.push(body.map((r: { item_id: string }) => r.item_id)), say(body);
      return json([]);
    }) as typeof fetch;
    const m = await start();
    if (guest) await m.account.ensureAccount();
    else await m.account.verifyCode("a@tcu.edu", "123456");
    return { m, posts };
  };
  const ask = { have: {}, chats: [], gone: [], files: [], forgot: 0, most: 400, oldest: 0 };
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, updated: 5, data: { i } }));
  const full = () => json({ message: "full" }, 413);

  it("a guest's things that weren't taken are not sent again, the others are, and nobody tells a guest to delete chats", async () => {
    const { m, posts } = await setup(true, (l) => (l.some((r) => r.item_id === "s1") ? full() : new Response("", { status: 201 })));
    await m.sync.exchange("library", rows(3));
    expect(posts).toEqual([["s0", "s1", "s2"], ["s0"], ["s1"], ["s2"]]);
    posts.length = 0;
    await m.sync.exchange("library", rows(3).filter((r) => r.id === "s1"));
    expect(posts).toEqual([]);
    await m.sync.exchange("library", [{ id: "s1", updated: 6, data: 1 }]); // (they changed it: once more)
    expect(posts.length).toBeGreaterThan(0);
    expect(m.account.accountFull()).toBe(true);
    expect(await m.sync.syncChats(ask)).not.toHaveProperty("full");
  });
  it("hundreds that don't fit: a few tries, not one each; with an email the line is said, and a delete starts afresh", async () => {
    const { m, posts } = await setup(false, (l) => (l.every((r) => r.deleted) ? new Response("", { status: 201 }) : full()));
    await m.sync.exchange("library", rows(40));
    expect(posts).toHaveLength(11);
    await m.sync.exchange("library", rows(40));
    expect(posts).toHaveLength(11);
    expect(await m.sync.syncChats(ask)).toMatchObject({ state: "ok", full: true });
    await m.sync.exchange("library", [{ id: "s0", updated: 9, deleted: true }]);
    expect(m.account.accountFull()).toBe(false);
    await m.sync.exchange("library", rows(2));
    expect(posts.at(-1)).toEqual(["s1"]);
  });
  it("only the server's own word counts: a 413 from a proxy in between is no full account", async () => {
    for (const r of [() => new Response("<html>too large</html>", { status: 413 }), () => json({ message: "Payload too large" }, 413)]) {
      const { m } = await setup(false, r);
      await m.account.rest("sync_items?x", { method: "POST", body: [{}] });
      await m.account.restAs("sync_items?x", { method: "POST", body: [{}] });
      expect(m.account.accountFull()).toBe(false);
    }
    const { m } = await setup(false, full);
    await m.account.rest("sync_items?x", { method: "POST", body: [{}] });
    expect(m.account.accountFull()).toBe(true);
  });
});

describe("1. two students on one Mac", () => {
  it("the second one gets none of the first one's things, here or in the cloud, and each gets their own back", async () => {
    const s = server();
    let m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    m.classes.saveClasses({ classes: [{ id: "c1", name: "Ann's class", code: "", subject: "other", color: "#fff" }], active: null });
    m.library.saveItem({ app: "doc", title: "Ann's essay", data: { x: 1 } });
    m.kit.addNote({ title: "Ann's note", course: "Bio", body: "b" });
    await m.memory.remember("Ann likes tea");
    put("google.bin", "ann-google");
    put("Local Storage/leveldb/000.log", "ann-chats");
    put("Partitions/milo-research/Cookies", "ann-d2l");
    put("models/voice.onnx", "shared");
    await m.sync.syncNow("t");
    expect(of(s.rows, "id-a@tcu.edu")).toContain("Ann's essay");

    m.account.signOut();
    expect((await m.account.verifyCode("b@tcu.edu", "123456")).text).toContain("restarting");
    expect(m.restarted()).toBe(1);
    // until the restart, nothing goes anywhere
    await m.sync.syncNow("t");
    expect(await m.sync.exchange("gameplan", [{ id: "p", updated: 5, data: 1 }])).toBeNull();
    expect(await m.account.accessToken()).toBeNull();
    expect(s.rows.filter((r) => r.user_id !== "id-a@tcu.edu")).toEqual([]);

    m = await start(); // the restart
    expect(m.account.account().email).toBe("b@tcu.edu");
    expect(m.library.listItems()).toEqual([]);
    expect(m.classes.loadClasses().classes).toEqual([]);
    expect(m.kit.allNotes()).toEqual([]);
    expect(m.memory.memories()).toEqual([]);
    for (const f of ["google.bin", "Local Storage", "Partitions"]) expect(has(f), f).toBe(false);
    expect(has("models/voice.onnx")).toBe(true);
    m.library.saveItem({ app: "doc", title: "Ben's essay", data: { x: 2 } });
    await m.sync.syncNow("t");
    expect(of(s.rows, "id-b@tcu.edu")).toContain("Ben's essay");
    expect(of(s.rows, "id-b@tcu.edu")).not.toContain("Ann");

    m.account.signOut();
    await m.account.verifyCode("a@tcu.edu", "123456");
    m = await start();
    expect(m.library.listItems().map((x) => x.title)).toEqual(["Ann's essay"]);
    expect(m.kit.allNotes().map((x) => x.title)).toEqual(["Ann's note"]);
    expect([read("google.bin"), read("Local Storage/leveldb/000.log"), read("Partitions/milo-research/Cookies")]).toEqual(["ann-google", "ann-chats", "ann-d2l"]);
    await m.sync.syncNow("t");
    expect(of(s.rows, "id-a@tcu.edu")).not.toContain("Ben");
  });

  it("a guest who signs in with an email keeps everything, with no restart, and it goes to that account", async () => {
    const s = server(), m = await start();
    await m.account.ensureAccount();
    m.library.saveItem({ app: "doc", title: "Mine", data: { x: 1 } });
    await m.account.verifyCode("a@tcu.edu", "123456");
    expect(m.restarted()).toBe(0);
    expect(m.library.listItems().map((x) => x.title)).toEqual(["Mine"]);
    await m.sync.syncNow("t");
    expect(of(s.rows, "id-a@tcu.edu")).toContain("Mine");
  });

  const titles = (m: Awaited<ReturnType<typeof start>>) => m.library.listItems().map((x) => x.title).sort();
  const save = (m: Awaited<ReturnType<typeof start>>, title: string) => m.library.saveItem({ app: "doc", title, data: { x: 1 } });
  /** Ann works and signs out; the restart; a guest works. */
  const guestAfterAnn = async () => {
    const s = server();
    let m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    save(m, "Ann's");
    m.kit.addNote({ title: "Ann's note", course: "Bio", body: "b" });
    put("google.bin", "ann-google");
    expect(m.account.signOut()).toBe(true);
    expect(m.restarted()).toBe(1);
    expect(m.account.account()).toMatchObject({ signedIn: false, restarting: true });
    // until the restart nobody is anybody: no guest is made, nothing is sent
    expect(await m.account.ensureAccount()).toBe(false);
    await m.sync.syncNow("t");
    expect([s.guests, s.rows]).toEqual([0, []]);
    m = await start();
    expect([titles(m), m.kit.allNotes(), has("google.bin")]).toEqual([[], [], false]);
    await m.account.ensureAccount();
    expect([m.account.mine(), m.account.account().guest, m.account.account().others]).toEqual([true, true, true]);
    save(m, "Guest's");
    return { s, m };
  };
  it("Sign out puts their things away; a guest's work goes with the new student who signs in, and never to the old one", async () => {
    let { s, m } = await guestAfterAnn();
    await m.account.verifyCode("b@tcu.edu", "123456");
    expect(m.restarted()).toBe(0); // (new here: it comes along, at once)
    expect(titles(m)).toEqual(["Guest's"]);
    await m.sync.syncNow("t");
    expect(of(s.rows, "id-b@tcu.edu")).toContain("Guest's");
    m.account.signOut();
    m = await start();
    expect(titles(m)).toEqual([]);
    await m.account.verifyCode("a@tcu.edu", "123456");
    m = await start();
    expect([titles(m), m.kit.allNotes().map((x) => x.title), read("google.bin")]).toEqual([["Ann's"], ["Ann's note"], "ann-google"]);
    await m.sync.syncNow("t");
    expect(of(s.rows, "id-a@tcu.edu")).not.toContain("Guest's");
  });
  it("the old student comes back: her own things whole, the guest's stay the guest's, there again when she signs out", async () => {
    let { s, m } = await guestAfterAnn();
    await m.account.verifyCode("a@tcu.edu", "123456");
    expect(m.restarted()).toBe(1);
    m = await start();
    expect(titles(m)).toEqual(["Ann's"]);
    await m.sync.syncNow("t");
    expect(of(s.rows, "id-a@tcu.edu")).toContain("Ann's");
    expect(of(s.rows, "id-a@tcu.edu")).not.toContain("Guest's");
    m.account.signOut();
    m = await start();
    await m.account.ensureAccount();
    expect(titles(m)).toEqual(["Guest's"]);
    save(m, "More");
    await m.account.verifyCode("a@tcu.edu", "123456");
    m = await start();
    expect(titles(m)).toEqual(["Ann's"]);
    m.account.signOut();
    expect(titles(await start())).toEqual(["Guest's", "More"]);
  });
  it("signed out, and somebody signs in before the restart: still nothing mixed", async () => {
    server();
    let m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    save(m, "Ann's");
    m.account.signOut();
    await m.account.verifyCode("a@tcu.edu", "123456");
    m = await start();
    expect(titles(m)).toEqual(["Ann's"]);
    m.account.signOut();
    await m.account.verifyCode("b@tcu.edu", "123456");
    expect(titles(await start())).toEqual([]);
  });
  it("Sign out that can't be written down (a full disk): still signed in, nothing moved", async () => {
    server();
    const m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    save(m, "Ann's");
    const spy = vi.spyOn(fs, "openSync").mockImplementation(() => {
      throw Object.assign(new Error("full"), { code: "ENOSPC" });
    });
    expect(m.account.signOut()).toBe(false);
    spy.mockRestore();
    expect([m.account.account().email, m.restarted(), titles(m)]).toEqual(["a@tcu.edu", 0, ["Ann's"]]);
    const main = src("src/main/main.ts");
    expect(main).toMatch(/if \(!signOut\(\)\) return account\(\);/);
  });
  it("a switch that can't be finished opens nothing (nobody works in it), and a full disk alone blocks no one", async () => {
    server();
    let m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    save(m, "Ann's");
    m.account.signOut();
    vi.resetModules();
    const real = fs.renameSync;
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (String(a).endsWith("library.json")) throw Object.assign(new Error("no"), { code: "EPERM" });
      return real(a, b);
    });
    expect((await import("../src/main/account")).settleAccount()).toBe(false);
    spy.mockRestore();
    m = await start();
    expect(titles(m)).toEqual([]);
    await m.account.verifyCode("a@tcu.edu", "123456");
    expect(titles(await start())).toEqual(["Ann's"]);
    const main = src("src/main/main.ts"), ready = main.slice(main.indexOf("app.whenReady().then("));
    expect(ready.indexOf("if (!settled)")).toBeLessThan(ready.indexOf("saveDir(app.getPath"));
    // nothing to move and no room to write: he opens as ever
    const O = await import("../src/main/owner"), d = fs.mkdtempSync(path.join(os.tmpdir(), "milo-full-"));
    fresh.push(d);
    const full = vi.spyOn(fs, "openSync").mockImplementation(() => {
      throw new Error("full");
    });
    expect(O.settleOwner(d, { id: "A", guest: false })).toBe("same");
    full.mockRestore();
  });
  it("Sign out cut off after any one of its steps: finished at the next start, both ways", async () => {
    const O = await import("../src/main/owner");
    const A = { id: "A", guest: false }, things = ["library.json", "notes.json", "Local Storage/x"];
    let done = 0;
    for (let stop = 0; stop < 40 && done < 2; stop++) {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), "milo-out-"));
      fresh.push(d);
      const w = (f: string, t: string) => (fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }), fs.writeFileSync(path.join(d, f), t)), r = (f: string) => fs.readFileSync(path.join(d, f), "utf8");
      O.settleOwner(d, A);
      for (const t of things) (w(t, "A"), w(`students/guest/${t}`, "G"));
      const cut = (go: () => string) => {
        const real = fs.renameSync;
        let n = 0;
        const spy = vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
          if (n++ >= stop) throw new Error("power cut");
          return real(a, b);
        });
        const how = go();
        spy.mockRestore();
        return how;
      };
      expect(O.putAway(d, A)).toBe(true);
      const first = cut(() => O.settleOwner(d, null));
      if (first === "failed") O.settleOwner(d, null);
      for (const t of things) expect([r(t), r(`students/A/${t}`)], `${stop} out`).toEqual(["G", "A"]);
      O.takeOver(d, { id: "g7", guest: true });
      const back = cut(() => O.settleOwner(d, A));
      if (back === "failed") O.settleOwner(d, A);
      for (const t of things) expect([r(t), r(`students/guest/${t}`)], `${stop} back`).toEqual(["A", "G"]);
      expect(O.ownedBy(d, "A")).toBe(true);
      if (first === "switched" && back === "switched") done = 2;
    }
    expect(done).toBe(2);
  });
  it("the account was deleted: its things go from this Mac too, also when the power goes halfway; the next student's and the guest's stay", async () => {
    const O = await import("../src/main/owner"), d = state.dir, A = { id: "A", guest: false };
    put("students/B/notes.json", "B"), put("students/guest/notes.json", "G"), put("notes.json", "A"), put("Local Storage/x", "A");
    O.takeOver(d, A);
    expect(O.putAway(d, A, true)).toBe(true);
    const spy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw new Error("power cut"); });
    expect(O.settleOwner(d, null)).toBe("failed");
    spy.mockRestore();
    expect(O.settleOwner(d, null)).toBe("switched");
    expect([has("students/A"), read("students/B/notes.json"), read("notes.json"), has("Local Storage/x")]).toEqual([false, "B", "G", false]);
    // (a plain sign-out still only puts away)
    O.takeOver(d, A), O.putAway(d, A), O.settleOwner(d, null);
    expect(read("students/A/notes.json")).toBe("G");
  });
  it("the button says what happens before it does it", async () => {
    const { default: Card, OUT_ASK } = await import("../src/renderer/home/AccountCard");
    const card = src("src/renderer/home/AccountCard.tsx"), page = (acct: any) => renderToStaticMarkup(h(Card, { M: {} as any, acct, onAcct: () => {} }));
    expect(OUT_ASK).toMatch(/put away.*Sign in again and everything comes back/);
    expect(card).toMatch(/!leave && \(\s*<button[^>]*onClick=\{\(\) => \(setMsg\(""\), setLeave\(true\)\)\}/); // (the first press only asks)
    expect(card.match(/accountSignOut\(\)/g)).toHaveLength(1);
    expect(page({ signedIn: true, email: "", guest: true, others: true })).toContain("Your own things come back");
    expect(page({ signedIn: true, email: "", guest: true, others: true })).not.toContain("You keep everything");
    expect(page({ signedIn: false, email: "", restarting: true })).not.toContain('type="email"');
  });

  it("cut off after any one of its steps, the next start finishes it: nothing lost, nothing mixed", async () => {
    const O = await import("../src/main/owner");
    const A = { id: "A", guest: false }, B = { id: "B", guest: false };
    const things = ["library.json", "notes.json", "Local Storage/x", "google.bin", "notes.json.bad"];
    for (let stop = 0; stop < 40; stop++) {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), "milo-half-"));
      fresh.push(d);
      const w = (f: string, t: string) => (fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }), fs.writeFileSync(path.join(d, f), t));
      O.settleOwner(d, A);
      for (const t of things) w(t, `A ${t}`);
      for (const t of things) w(`students/B/${t}`, `B ${t}`);
      // the power goes at the n-th rename
      const real = fs.renameSync;
      let n = 0;
      const spy = vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
        if (n++ >= stop) throw new Error("power cut");
        return real(a, b);
      });
      const first = O.settleOwner(d, B);
      spy.mockRestore();
      if (first === "failed") {
        expect(O.ownedBy(d, "A") && O.ownedBy(d, "B")).toBe(false);
        O.settleOwner(d, B);
      }
      for (const t of things) {
        expect(fs.readFileSync(path.join(d, t), "utf8"), `${stop} ${t}`).toBe(`B ${t}`);
        expect(fs.readFileSync(path.join(d, "students/A", t), "utf8"), `${stop} ${t}`).toBe(`A ${t}`);
      }
      expect(O.ownedBy(d, "B")).toBe(true);
      expect(O.ownedBy(d, "A")).toBe(false);
      if (first === "switched") return void expect(stop).toBeGreaterThan(8); // (every step has been the last one once)
    }
    throw new Error("it never finished");
  });

  it("a yes or no the last student gave never carries over, how this Mac's Milo looks does", async () => {
    const O = await import("../src/main/owner");
    O.settleOwner(state.dir, { id: "A", guest: false });
    put("prefs.json", JSON.stringify({ newHome: true, reportConsent: 5, okRecord: ["c1"], kokoroVoice: "af_heart" }));
    O.settleOwner(state.dir, { id: "B", guest: false });
    expect(JSON.parse(read("prefs.json"))).toEqual({ newHome: true, kokoroVoice: "af_heart" });
  });

  it("every file Milo keeps in his folder is known as the student's or the Mac's", async () => {
    const { STUDENT_THINGS, MAC_THINGS } = await import("../src/main/owner");
    const known = new Set<string>([...STUDENT_THINGS, ...MAC_THINGS]), found = new Set<string>();
    for (const f of fs.readdirSync(path.join(__dirname, "../src/main"))) {
      if (!f.endsWith(".ts")) continue;
      const t = src(`src/main/${f}`);
      for (const m of t.matchAll(/(?:getPath\("userData"\), (?:TARGET\.mode === "test" \? "([^"]+)" : )?|(?:\b(?:dataFile|inData)|\b(?:load|save)<[^(]*>|\bsave)\()"([^"/]+)"/g)) for (const n of [m[1], m[2]]) if (n) found.add(n.replace(/\.tmp$/, ""));
    }
    found.delete("userData");
    expect(found.size).toBeGreaterThan(35);
    expect([...found].filter((n) => !known.has(n))).toEqual([]);
  });

  it("is settled before main.ts reads anything", () => {
    const main = src("src/main/main.ts");
    expect(main).toMatch(/requestSingleInstanceLock\(\)\) app\.quit\(\);\s*else settled = settleAccount\(\);/);
    expect(main.indexOf("settleAccount();")).toBeLessThan(main.indexOf("startRecord("));
  });
});

describe("2. everyone who asked is told when the account changes", () => {
  it("both listeners run, one that breaks stops no other", async () => {
    server();
    const { account } = await start(), told: string[] = [];
    account.onAccountChange(() => told.push("main"));
    account.onAccountChange(() => {
      throw new Error("broken");
    });
    account.onAccountChange(() => told.push("sync"));
    await account.verifyCode("a@tcu.edu", "123456");
    expect(told).toEqual(["main", "sync"]);
  });
  it("main.ts tells both windows", () => expect(src("src/main/main.ts")).toMatch(/onAccountChange\(\(\) => \{[\s\S]{0,300}toOverlay\("milo:account-changed"/));
});

describe("3. the sign-in door on this Mac", () => {
  const post = (body: unknown, headers: Record<string, string>) =>
    new Promise<{ status: number; body: string }>((ok, no) => {
      const q = http.request({ host: "127.0.0.1", port: 47399, path: "/auth/done", method: "POST", headers }, (r) => {
        let t = "";
        r.on("data", (c) => (t += c)).on("end", () => ok({ status: r.statusCode ?? 0, body: t }));
      });
      q.on("error", no);
      q.end(JSON.stringify(body));
    });
  it("only Milo's own page, only while a sign-in waits, only for the email that asked", async () => {
    server();
    const { account } = await start();
    await account.startCallbackServer();
    await new Promise((r) => setTimeout(r, 100));
    const own = { origin: "http://127.0.0.1:47399", "content-type": "application/json" };
    expect((await post({ token_hash: "evil@x.com" }, { ...own, origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ token_hash: "evil@x.com" }, { ...own, "content-type": "text/plain" })).status).toBe(403);
    expect(JSON.parse((await post({ token_hash: "a@tcu.edu" }, own)).body)).toEqual({ ok: false }); // nobody asked
    await account.sendCode("a@tcu.edu");
    expect(JSON.parse((await post({ token_hash: "evil@x.com" }, own)).body)).toEqual({ ok: false }); // someone else's
    expect(account.account().signedIn).toBe(false);
    expect(JSON.parse((await post({ token_hash: "a@tcu.edu" }, own)).body)).toEqual({ ok: true });
    expect(account.account().email).toBe("a@tcu.edu");
    expect(JSON.parse((await post({ token_hash: "a@tcu.edu" }, own)).body)).toEqual({ ok: false }); // used up
  });
});

describe("4. guests, and a sign-in that ran out", () => {
  it("refused: no quiet guest, the things stay, and it says to sign in again (also after a restart)", async () => {
    const s = server();
    let m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    m.library.saveItem({ app: "doc", title: "Ann's", data: { x: 1 } });
    const f = JSON.parse(read("account.json"));
    put("account.json", JSON.stringify({ ...f, expires_at: 1 }));
    m = await start();
    s.refuse = true;
    let told = 0;
    m.account.onAccountChange(() => told++);
    expect(await Promise.all([m.account.accessToken(), m.account.accessToken()])).toEqual([null, null]);
    expect([s.refresh, told, s.guests]).toEqual([1, 1, 0]);
    m = await start();
    expect(await m.account.accessToken()).toBeNull();
    expect(s.guests).toBe(0);
    expect(m.account.account()).toEqual({ signedIn: false, email: "", guest: false, again: "a@tcu.edu" });
    expect(m.account.noPassText()).toMatch(/Sign in again/);
    expect(m.library.listItems().length).toBe(1);
  });
  it("Settings offers the email sign-in to a guest and to someone who ran out, not to someone signed in", async () => {
    const { default: Card } = await import("../src/renderer/home/AccountCard");
    const page = (acct: any) => renderToStaticMarkup(h(Card, { M: {} as any, acct, onAcct: () => {} }));
    expect(page({ signedIn: true, email: "", guest: true })).toContain('type="email"');
    expect(page({ signedIn: false, email: "", again: "a@tcu.edu" })).toContain("Sign in again");
    const real = page({ signedIn: true, email: "a@tcu.edu" });
    expect(real).not.toContain('type="email"');
    expect(real).toContain("Sign out");
  });
});

describe("5 and 6. the AI door", () => {
  const sse = (...e: object[]) => new Response(e.map((x) => `data: ${JSON.stringify(x)}\n\n`).join(""));
  const word = (text: string) => ({ type: "content_block_delta", delta: { type: "text_delta", text } });
  /** Signed in, and the AI answers with this. */
  async function door(answer: (init: RequestInit) => Response | Promise<Response>) {
    const s = server(), m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    const rest = globalThis.fetch;
    globalThis.fetch = (async (u: string, i: RequestInit = {}) => (String(u).includes("/milo/claude") ? answer(i) : rest(u, i))) as typeof fetch;
    return { s, m, gateway: await import("../src/main/gateway"), stream: await import("../src/main/toolStream"), brain: await import("../src/main/brain") };
  }
  const never = (i: RequestInit) => new Promise<Response>((_ok, no) => i.signal?.addEventListener("abort", () => no(i.signal!.reason)));

  it("no internet is said as that, never as 'sign in'", async () => {
    const d = await door(() => {
      throw new TypeError("fetch failed");
    });
    const r = await d.brain.askMilo([{ role: "user", content: "hi" }]);
    expect(r).toEqual({ ok: false, text: d.m.account.OFFLINE });
  });
  it("an answer that never comes ends with 'try again'; the student's own stop stays a stop", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const d = await door(never);
    const r = d.brain.askMilo([{ role: "user", content: "hi" }]);
    await vi.advanceTimersByTimeAsync(601_000);
    expect(await r).toEqual({ ok: false, text: d.gateway.TOO_SLOW });
    const c = new AbortController(), s = d.stream.streamText({ messages: [] }, () => {}, c.signal);
    await vi.advanceTimersByTimeAsync(10);
    c.abort();
    expect((await s).ok).toBe(false);
  });
  it("a stream that goes silent ends; one that keeps coming may take as long as it needs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const enc = new TextEncoder(), line = (o: object) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
    let quiet = false;
    const d = await door(
      () =>
        new Response(
          new ReadableStream({
            async start(c) {
              for (let i = 0; i < 40; i++) {
                await new Promise((r) => setTimeout(r, 30_000)); // 20 minutes in all
                if (quiet && i === 1) return;
                c.enqueue(line(word("x")));
              }
              c.enqueue(line({ type: "message_stop" }));
              c.close();
            },
          })
        )
    );
    const long = d.stream.streamText({ messages: [] }, () => {});
    await vi.advanceTimersByTimeAsync(21 * 60_000);
    expect(await long).toEqual({ ok: true, text: "x".repeat(40) });
    quiet = true;
    const dead = d.stream.streamText({ messages: [] }, () => {});
    await vi.advanceTimersByTimeAsync(200_000);
    expect(await dead).toEqual({ ok: false, text: d.gateway.TOO_SLOW });
  });
  it("big jobs get more time than small ones", async () => {
    const { answerMs } = await import("../src/main/gateway");
    expect(answerMs({ max_tokens: 600 })).toBeLessThan(120_000);
    expect(answerMs({ max_tokens: 8000 })).toBeGreaterThan(390_000);
    expect(answerMs({ max_tokens: 64_000 })).toBe(600_000);
  });
  it("half an answer is a failure, one that ran out of room says so", async () => {
    let parts: object[] = [word("Step 1 is right. Step 2 is")];
    const d = await door(() => sse(...parts));
    expect((await d.stream.streamText({ messages: [] }, () => {})).ok).toBe(false);
    parts = [word("All of it."), { type: "message_delta", delta: { stop_reason: "end_turn" } }, { type: "message_stop" }];
    expect(await d.stream.streamText({ messages: [] }, () => {})).toEqual({ ok: true, text: "All of it." });
    parts = [word("Most of it"), { type: "message_delta", delta: { stop_reason: "max_tokens" } }, { type: "message_stop" }];
    expect(await d.stream.streamText({ messages: [] }, () => {})).toEqual({ ok: true, text: `Most of it\n\n${d.stream.CUT_OFF}` });
  });
});

describe("8. an update cut off by the Mac shutting down", () => {
  it("leaves the app he has whole; the next one still goes in", async () => {
    const { SWAP_SCRIPT } = await import("../src/main/updater");
    const d = state.dir, app = path.join(d, "Milo.app"), neu = path.join(d, "new.app"), bin = path.join(d, "bin"), sh = path.join(d, "swap.sh");
    for (const [a, v] of [[app, "old"], [neu, "new"]]) (fs.mkdirSync(a), ["f1", "f2", "f3"].forEach((f) => fs.writeFileSync(path.join(a, f), v)));
    fs.mkdirSync(bin);
    fs.writeFileSync(sh, SWAP_SCRIPT);
    const tool = (t: string) => fs.writeFileSync(path.join(bin, "ditto"), `#!/bin/bash\n${t}\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "xattr"), "#!/bin/bash\n", { mode: 0o755 });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    tool('mkdir -p "$2"; cp "$1/f1" "$2/"; touch "$2/half"; sleep 30');
    const p = spawn("/bin/bash", [sh, "999999", neu, app, "0"], { env, detached: true, stdio: "ignore" });
    for (let i = 0; i < 100 && !fs.existsSync(path.join(`${app}.new`, "half")) && !fs.existsSync(path.join(app, "half")); i++) await new Promise((r) => setTimeout(r, 50));
    process.kill(-p.pid!, "SIGKILL");
    expect(fs.readdirSync(app).sort()).toEqual(["f1", "f2", "f3"]);
    expect(fs.readFileSync(path.join(app, "f1"), "utf8")).toBe("old");
    tool('cp -R "$1" "$2"');
    execFileSync("/bin/bash", [sh, "999999", neu, app, "0"], { env });
    expect(fs.readdirSync(d).filter((x) => x.startsWith("Milo.app"))).toEqual(["Milo.app"]);
    expect(fs.readFileSync(path.join(app, "f3"), "utf8")).toBe("new");
  });
});

describe("9. small files", () => {
  it("a cut-off notes file is set aside, never written over", async () => {
    const { addNote, allNotes } = await import("../src/main/kitipc");
    addNote({ title: "One", course: "Bio", body: "b" });
    const cut = read("notes.json").slice(0, -10);
    put("notes.json", cut);
    expect(addNote({ title: "Two", course: "Bio", body: "b" })?.title).toBe("Two");
    expect(allNotes().map((n) => n.title)).toEqual(["Two"]);
    expect(read("notes.json.bad")).toBe(cut);
  });
  it("a write that fails leaves the old file whole, and addNote says so", async () => {
    const { addNote, allNotes } = await import("../src/main/kitipc");
    addNote({ title: "One", course: "Bio", body: "b" });
    const real = fs.writeFileSync;
    const spy = vi.spyOn(fs, "writeFileSync").mockImplementation((f, t, o) => {
      real(f, String(t).slice(0, 5), o);
      throw Object.assign(new Error("no space"), { code: "ENOSPC" });
    });
    expect(addNote({ title: "Two", course: "Bio", body: "b" })).toBeNull();
    spy.mockRestore();
    expect(allNotes().map((n) => n.title)).toEqual(["One"]);
    expect(has("notes.json.tmp")).toBe(false);
  });
  it("no store writes straight over its file", () => {
    for (const f of ["classes", "gradebook", "grades", "memory", "activityLog", "prefs", "pause", "profile", "classRulesStore", "syllabusStore", "account", "google"]) expect(src(`src/main/${f}.ts`), f).not.toMatch(/fs\.writeFileSync\(/);
  });
});

describe("10, 11, 12, 13. windows", () => {
  const session = () => {
    const s = { ask: null as any, check: null as any };
    return { s, ses: { setPermissionRequestHandler: (f: any) => (s.ask = f), setPermissionCheckHandler: (f: any) => (s.check = f) } as any };
  };
  const asks = (s: any, wc: unknown, p: string, d: object = { isMainFrame: true }) => {
    let got: boolean | null = null;
    s.ask(wc, p, (v: boolean) => (got = v), d);
    return [got, s.check(wc, p, "", d)];
  };
  it("web pages get nothing, Milo's own pages the microphone, the screen and a click's copy, nothing else", async () => {
    const W = await import("../src/main/windowCare");
    const own = {}, web = {}, a = session(), b = session();
    W.denyAll(a.ses);
    W.onlyMilo(b.ses, () => [own as any, null]);
    for (const p of ["media", "geolocation", "notifications"]) expect(asks(a.s, web, p)).toEqual([false, false]);
    expect(asks(b.s, own, "media")).toEqual([true, true]);
    expect(asks(b.s, own, "geolocation")).toEqual([false, false]);
    expect(asks(b.s, web, "media")).toEqual([false, false]);
    expect(asks(b.s, own, "media", { isMainFrame: false })).toEqual([false, false]);
    // (Electron 45: the live picture of the screen that a lesson's box follows is asked for by its own name)
    expect(asks(b.s, own, "display-capture", { isMainFrame: true, mediaTypes: ["video"] })).toEqual([true, true]);
    expect(asks(b.s, own, "display-capture", { isMainFrame: false })).toEqual([false, false]);
    expect(asks(b.s, web, "display-capture")).toEqual([false, false]);
    expect(asks(a.s, web, "display-capture")).toEqual([false, false]);
    expect(src("src/main/main.ts")).toContain('denyAll(session.fromPartition("persist:milo-research"))');
  });
  it("a crashed page comes back, but not for ever", async () => {
    vi.useFakeTimers();
    const { reloadOnCrash } = await import("../src/main/windowCare");
    let gone: any, n = 0, first = 0;
    reloadOnCrash({ isDestroyed: () => false, webContents: { on: (_e: string, f: any) => (gone = f), reload: () => n++ } } as any, "x", () => first++, () => 1);
    for (let i = 0; i < 6; i++) (gone({}, { reason: "crashed" }), vi.advanceTimersByTime(600));
    expect([n, first]).toEqual([3, 6]);
    expect(src("src/main/main.ts")).toMatch(/reloadOnCrash\(overlay, "overlay", \(\) => \{\s*overlay\?\.setIgnoreMouseEvents\(true, \{ forward: true \}\);/);
    expect(src("src/main/home.ts")).toContain('reloadOnCrash(win, "home")');
  });
  it("the overlay follows the screen", async () => {
    vi.useFakeTimers();
    const { followScreen } = await import("../src/main/windowCare");
    const on: Record<string, () => void> = {}, set: object[] = [];
    let area = { x: 0, y: 25, width: 2560, height: 1400 }, at = area;
    followScreen({ getPrimaryDisplay: () => ({ workArea: area }), on: (e: string, f: () => void) => (on[e] = f) } as any, () => ({ isDestroyed: () => false, getBounds: () => at, setBounds: (b: any) => (set.push(b), (at = b)) }) as any);
    on["display-metrics-changed"]();
    vi.advanceTimersByTime(400);
    expect(set).toEqual([]);
    area = { x: 0, y: 25, width: 1440, height: 875 };
    on["display-removed"]();
    on["display-metrics-changed"]();
    vi.advanceTimersByTime(400);
    expect(set).toEqual([area]);
    expect(src("src/main/main.ts")).toContain("followScreen(screen, () => overlay)");
  });
  it("opening the app again shows Aevos; Cmd+W closes Aevos and never Milo", () => {
    const main = src("src/main/main.ts");
    expect(main).toMatch(/openedAgain = \(\) => [^\n]*openHome\(isDev\)/);
    expect(main).toContain('app.on("activate", openedAgain)');
    expect(main).toContain('app.on("second-instance", openedAgain)');
    expect(main).toMatch(/accelerator: "CommandOrControl\+W", click: \(\) => void \(homeWin\(\)/);
  });
});

describe("14. Settings says what went wrong", () => {
  it("connecting Google: the reason, or that there's no connection", async () => {
    const { connectGoogle, NO_NET } = await import("../src/renderer/home/AccountCard");
    const M = (connect: () => Promise<any>) => ({ google: { connect } }) as any;
    expect(await connectGoogle(M(async () => ({ ok: true, text: "x" })))).toBe("");
    expect(await connectGoogle(M(async () => ({ ok: false, text: "It timed out." })))).toBe("It timed out.");
    expect(await connectGoogle(M(async () => Promise.reject(new Error("x"))))).toBe(NO_NET);
    expect(src("src/renderer/home/HomeApp.tsx")).not.toMatch(/google\.connect\(\)/);
  });
  it("sending the link or a code with no internet answers in words", async () => {
    const s = server(), { account } = await start();
    s.down = true;
    expect(await account.sendCode("a@tcu.edu")).toEqual({ ok: false, text: account.OFFLINE });
    expect(await account.verifyCode("a@tcu.edu", "123456")).toEqual({ ok: false, text: account.OFFLINE });
  });
});

describe("the small ones", () => {
  it("Chrome not answering is told apart by its name, and d2l.ts knows it", async () => {
    const { ChromeTimeout } = await import("../src/main/bridge");
    expect(new ChromeTimeout("Chrome didn't answer (d2l_fetch)").name).toBe("ChromeTimeout");
    expect(src("src/main/d2l.ts")).toContain('.name === "ChromeTimeout"');
  });
  it("Google with no internet stays connected; only a real no asks to connect again", async () => {
    const s = server(), m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    put("google.bin", JSON.stringify({ access: "x", refresh: "r", expires: 1 }));
    const G = await import("../src/main/google");
    const rest = globalThis.fetch;
    let refresh: () => Response = () => {
      throw new TypeError("fetch failed");
    };
    globalThis.fetch = (async (u: string, i: RequestInit) => (String(u).includes("milo-google/config") ? json({ configured: true, clientId: "c" }) : String(u).includes("milo-google/refresh") ? refresh() : rest(u, i))) as typeof fetch;
    await expect(G.calendarUpcoming()).rejects.toThrow(G.NO_GOOGLE);
    expect(has("google.bin")).toBe(true);
    refresh = () => json({ error: "invalid_grant" }, 400);
    await expect(G.calendarUpcoming()).rejects.toThrow("Connect Google again.");
    expect(has("google.bin")).toBe(false);
    expect(s.down).toBe(false);
  });
  it("an old delete of something that isn't here is no change", async () => {
    const { applyLibraryRows } = await import("../src/main/library");
    const row = { id: "gone", deleted: true, updated: Date.now() - 61 * 86400e3 };
    expect(applyLibraryRows([row])).toBe(0);
    expect(applyLibraryRows([{ ...row, updated: Date.now() }])).toBe(1);
  });
});

describe("cross check", () => {
  it("'forget everything' while signed out, or with a sign-in that ran out, stays forgotten after signing in again", async () => {
    for (const how of ["out", "ranOut"]) {
      const s = server(), base = globalThis.fetch;
      let kept: string[] = [];
      globalThis.fetch = (async (u: string, i: RequestInit = {}) => {
        if (!String(u).includes("/memories") || new Headers(i.headers).get("authorization")?.includes("guest")) return base(u, i);
        if (i.method === "POST") return (kept.push(JSON.parse(String(i.body)).fact), new Response("", { status: 201 }));
        if (i.method === "DELETE") return ((kept = []), new Response(null, { status: 204 }));
        return json(kept.map((fact) => ({ fact })));
      }) as typeof fetch;
      let m = await start();
      await m.account.verifyCode("a@tcu.edu", "123456");
      await m.memory.remember("Struggles with calculus");
      expect(kept).toHaveLength(1);
      if (how === "out") (m.account.signOut(), await m.account.ensureAccount());
      else {
        put("account.json", JSON.stringify({ ...JSON.parse(read("account.json")), expires_at: 1 }));
        m = await start();
        s.refuse = true;
        await m.account.accessToken();
        s.refuse = false;
        expect(m.account.account().again).toBe("a@tcu.edu");
      }
      await m.memory.forgetAll();
      m = await start();
      await m.account.verifyCode("a@tcu.edu", "123456");
      expect(m.restarted()).toBe(how === "out" ? 1 : 0);
      if (how === "out") m = await start(); // (signing out put their things away: coming back starts Milo again, with them)
      await m.memory.syncMemories();
      expect([how, m.memory.memories(), kept]).toEqual([how, [], []]);
    }
  });
  it("'forget everything' on a full disk still tells the account, and doesn't fail", async () => {
    server();
    const m = await start();
    await m.account.verifyCode("a@tcu.edu", "123456");
    const base = globalThis.fetch;
    let gone = 0;
    globalThis.fetch = (async (u: string, i: RequestInit = {}) => (i.method === "DELETE" ? (gone++, new Response(null, { status: 204 })) : base(u, i))) as typeof fetch;
    const spy = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
      throw Object.assign(new Error("no space"), { code: "ENOSPC" });
    });
    await m.memory.forgetAll();
    spy.mockRestore();
    expect(gone).toBe(1);
  });
  it("a yes with who it goes to is a yes to this email, and only to this one", async () => {
    const { parseAnswer, yesTo } = await import("../src/renderer/decide"), { parse } = await import("../src/renderer/commands");
    const to = "Dr. Amy Lee email my professor that I'm sick", yes = (t: string) => parseAnswer(yesTo(t, to));
    for (const t of ["yes, send it to my professor", "Yes, send it to Dr. Lee please", "yes send it to him please", "yeah send it off", "yes do that", "let's do it", "alright", "yes sir", "sure, why not"]) expect(yes(t), t).toBe("yes");
    for (const t of ["yes, send it to my mom", "send it to my other professor", "yes, send it to my other professor", "yes and what's due", "do that one about cells", "alright quiz me"]) expect(yes(t), t).toBeNull();
    const card = (t: string) => parse(t, { inLesson: false, awaitingAnswer: false, pendingAsk: "Want me to send it?" }).kind;
    expect(["yes send it to him please", "yeah send it off", "yes do that"].map(card)).toEqual(["yes", "yes", "yes"]);
    expect([card("yes post it"), card("no, close the whole thing")]).not.toContain("yes");
    expect(card("no, close the whole thing")).not.toBe("no");
  });
  it("in a chat with files, his grades, mail and exams go to him; what is about the file stays", async () => {
    const { notAboutFiles } = await import("../src/renderer/home/base/homeLogic");
    for (const t of ["What's my grade in stats?", "When is my next exam?", "Email my professor that I'm sick", "Open D2L", "Did I turn in the lab?", "What do I need on the final in stats for an A?", "Start a timer for 10 minutes"]) expect(notAboutFiles(t), t).toBe(true);
    for (const t of ["When is the exam in this syllabus?", "Email my professor about this file", "What grade does the syllabus say is passing?", "When is my exam in the syllabus?", "Who wrote this?", "Check my work"]) expect(notAboutFiles(t), t).toBe(false);
    const home = src("src/renderer/home/HomeApp.tsx");
    expect(home).toContain("if (words.send) return send(words.text, true);");
    expect(home).toContain("!toHim && tool !== true && base");
  });
  it("D2L turned off: what it listed goes from Milo's list, the student's own calendar stays", async () => {
    const { emptyRadar, withoutSource } = await import("../src/renderer/radar");
    const item = (title: string, sources?: Record<string, number>) => ({ title, sources }) as any;
    const r = { ...emptyRadar(), scans: 3, lastScan: 9, turnedIn: {}, items: [item("lab", { d2l: 1 }), item("both", { d2l: 1, feed: 1 }), item("gym", { feed: 1 }), item("read off the page")] } as any;
    expect(withoutSource(r, "d2l")).toEqual({ items: [item("both", { feed: 1 }), item("gym", { feed: 1 })], scans: 0, lastScan: 0 });
    expect(withoutSource(r, "feed").items.map((x: any) => x.title)).toEqual(["lab", "both", "read off the page"]);
    const app = src("src/renderer/App.tsx");
    expect(app).toMatch(/if \(!p\) \(setRadar\(withoutSource\(radarRef\.current, "d2l"\)\)/);
  });
});

// (last: it plays its own Electron)
describe("7. a discussion post nobody confirmed", () => {
  const T = { forumId: 1, topicId: 2 };
  /** Milo's D2L page, played: what POST gives, and the posts that are in the topic afterwards. */
  async function d2l(post: { s: number; b?: string } | "stuck", posts: object[] | null) {
    vi.doMock("../src/main/bridge", () => ({ bridgeConnected: () => false, call: async () => null }));
    const asked: string[] = [];
    vi.doMock("electron", async () => {
      const stub = await import("./stubs/electron");
      class W {
        url = "";
        webContents = {
          setAudioMuted() {},
          getURL: () => this.url,
          getTitle: () => "",
          isLoading: () => false,
          executeJavaScript: async (js: string) => {
            asked.push(js);
            const answer = (s: number, o: unknown) => ({ status: s, ok: s === 200, headers: { get: () => "application/json" }, text: async () => JSON.stringify(o), json: async () => o });
            const f = async (u: string, i: any = {}) => {
              if (i.method === "POST") {
                if (post === "stuck") return new Promise((_ok, no) => i.signal.addEventListener("abort", () => no(new Error("aborted"))));
                return { status: post.s, text: async () => post.b ?? "" };
              }
              if (/whoami/.test(u)) return answer(200, { Identifier: "7" });
              return posts ? answer(200, posts) : answer(500, {});
            };
            return new Function("fetch", "localStorage", "location", `return (${js});`)(f, { getItem: () => "x" }, { host: "x.brightspace.com" });
          },
        };
        async loadURL(u: string) {
          this.url = u;
        }
        isDestroyed = () => false;
        destroy() {}
      }
      return { ...stub, BrowserWindow: W };
    });
    const D = await import("../src/main/d2l");
    return { D, asked };
  }
  const mine = { PostId: 55, ParentPostId: null, PostingUserId: 7, Message: { Html: "<p>I agree, because of X.</p>" } };
  const send = (D: typeof import("../src/main/d2l")) => D.postToTopic("https://x.brightspace.com", 9, T, { subject: "s", html: "<p>I agree, because of X.</p>" });

  it("the answer is lost but it is there: it counts as posted", async () => expect(await send((await d2l({ s: 502 }, [mine])).D)).toEqual({ postId: 55 }), 20_000);
  it("it isn't there, or the topic can't be read: unsure, never 'it didn't post'", async () => {
    expect(await send((await d2l({ s: 0 }, [{ ...mine, PostingUserId: 8 }])).D)).toBe("unsure");
  }, 20_000);
  it("D2L said no: not posted", async () => expect(await send((await d2l({ s: 403 }, [])).D)).toBeNull(), 20_000);
  it("a write gives up by itself", async () => {
    const { D, asked } = await d2l({ s: 403 }, []);
    await send(D);
    expect(asked.find((j) => j.includes('method: "POST"'))).toMatch(/setTimeout\(\(\) => c\.abort\(\), 25000\)/);
  }, 20_000);
  it("main.ts tells them to look first", () => expect(src("src/main/main.ts")).toMatch(/main === "unsure"[\s\S]{0,200}check if it's there first/));
});
