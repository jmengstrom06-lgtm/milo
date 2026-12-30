// The student's chats on two devices, over the real tables and rules on a throwaway Postgres (tests/helpers/syncPg.ts).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { device, id, MIGRATION, restOn, startSync, type Pg } from "./helpers/syncPg";
import { pgBin } from "./helpers/roomsPg";
import { stamp, type Chat } from "../src/main/chatShape";

const HOUR = 3600e3;
describe.runIf(!!pgBin())("chats on every device", () => {
  let pg: Pg;
  beforeAll(async () => void (pg = await startSync()), 90_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.sql("delete from public.sync_items; update auth.users set is_anonymous = false"));
  const rows = async (n: string) => JSON.parse(await pg.sql(`select coalesce(json_agg(json_build_object('id', item_id, 'gone', deleted, 'rev', rev, 'data', data) order by item_id), '[]') from public.sync_items where user_id = '${id(n)}' and kind = 'chat'`)) as { id: string; gone: boolean; rev: number; data: any }[];
  const same = (a: ReturnType<typeof device>, b: ReturnType<typeof device>, cid: string) => expect(stamp(a.chat(cid)!)).toBe(stamp(b.chat(cid)!));

  it("a chat made on one is on the other; both add to it without internet; nobody loses a line and none is there twice", async () => {
    const a = device(pg, "a"), b = device(pg, "a");
    a.say("c1", "What is inertia?"), a.say("c1", "The habit of matter.", "milo");
    await a.sync(), await b.sync();
    expect(b.texts("c1")).toEqual(["What is inertia?", "The habit of matter."]);
    a.online = b.online = false;
    a.say("c1", "from the laptop"), b.say("c1", "from the desk");
    await a.sync(), await b.sync();
    expect(a.said).toBe("off");
    a.online = b.online = true;
    await b.sync(), await a.sync(), await b.sync();
    expect([...a.texts("c1")!].sort()).toEqual(["The habit of matter.", "What is inertia?", "from the desk", "from the laptop"].sort());
    same(a, b, "c1");
    const quiet = (await rows("a"))[0].rev;
    for (let i = 0; i < 3; i++) await a.sync(), await b.sync();
    expect((await rows("a"))[0].rev).toBe(quiet); // (they agree: nothing goes back and forth)
  });

  it("another device writes the same chat between the read and the write: joined, not written over", async () => {
    const a = device(pg, "a"), b = device(pg, "a");
    a.say("c1", "one");
    await a.sync(), await b.sync();
    a.say("c1", "from a"), b.say("c1", "from b");
    let once = true;
    a.during = async (_p, m) => {
      if (m === "PATCH" && once) (once = false), await b.sync();
    };
    await a.sync(), await b.sync();
    expect(once).toBe(false);
    expect([...a.texts("c1")!].sort()).toEqual(["from a", "from b", "one"]);
    same(a, b, "c1");
    // and the first time a chat is sent, by both at once
    a.during = null;
    const c = device(pg, "a", { chats: [{ id: "c9", title: "t", classId: null, at: 5, messages: [{ role: "user", text: "x", at: 5 }] }] }), e = device(pg, "a", { chats: [{ id: "c9", title: "t", classId: null, at: 6, messages: [{ role: "user", text: "y", at: 6 }] }] });
    once = true;
    c.during = async (_p, m) => {
      if (m === "POST" && once) (once = false), await e.sync();
    };
    await c.sync(), await e.sync();
    expect(c.texts("c9")).toEqual(["x", "y"]);
    expect(e.texts("c9")).toEqual(["x", "y"]);
  });

  it("eight devices at the very same moment", async () => {
    const a = device(pg, "a");
    a.say("c1", "start");
    await a.sync();
    const rest = restOn(pg, () => "a"), { makeChatSync } = await import("../src/main/chatSync"), { settle, tidy } = await import("../src/main/chatShape");
    await Promise.all(
      Array.from({ length: 8 }, async (_, i) => {
        const s = makeChatSync({ who: () => ({ id: id("a"), guest: false }), rest, load: () => null, save: () => {} }), had = tidy(structuredClone(a.chat("c1")!));
        const c = settle(had, { ...had, at: Date.now() + i, messages: [...had.messages, { role: "user", text: `d${i}`, at: Date.now() + i }] });
        for (let k = 0; k < 4; k++) await s.exchange({ have: { c1: stamp(c) }, chats: [c], gone: [], files: [], forgot: 0, most: 400, oldest: 0 });
      })
    );
    await a.sync();
    expect([...a.texts("c1")!].sort()).toEqual(["d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7", "start"]);
  }, 60_000);

  it("deleted is deleted everywhere, for good, also when the other one added to it without internet", async () => {
    const a = device(pg, "a"), b = device(pg, "a");
    a.say("c1", "one"), a.say("c2", "two");
    await a.sync(), await b.sync();
    b.online = false;
    b.say("c1", "I was still using this");
    await b.sync();
    await a.drop("c1");
    await a.sync();
    b.online = true;
    await b.sync(), await a.sync(), await b.sync();
    expect(b.chat("c1")).toBeUndefined();
    expect(a.chat("c1")).toBeUndefined();
    expect(b.texts("c2")).toEqual(["two"]);
    expect((await rows("a"))[0]).toMatchObject({ id: "c1", gone: true, data: null }); // (none of its words are left)
    // the server holds to it, whatever an app asks
    await pg.asUser("a", "update public.sync_items set deleted = false, data = '{}' where item_id = 'c1'");
    expect((await rows("a"))[0].gone).toBe(true);
    // a third one that had it from long ago, and has forgotten what it sent
    const c = device(pg, "a", { chats: [{ id: "c1", title: "one", classId: null, at: 5, messages: [{ role: "user", text: "one", at: 5 }] }] });
    await c.sync();
    expect(c.chat("c1")).toBeUndefined();
  });

  it("a long chat cut off after its first pieces, then deleted: nothing of it is left, and a late piece stays out", async () => {
    const a = device(pg, "a");
    a.list = [{ id: "big", title: "t", classId: null, at: 5e6, messages: Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, role: "user" as const, text: `${i} ${"secret ".repeat(3000)}`, at: 1e6 + i })) }];
    let posts = 0;
    a.during = (_p, m) => void (m === "POST" && ++posts >= 2 && (a.online = false));
    await a.sync();
    expect((await rows("a")).filter((r) => r.id.startsWith("big/")).length).toBeGreaterThan(0);
    expect((await rows("a")).some((r) => r.id === "big")).toBe(false);
    a.during = null;
    a.online = true;
    await a.drop("big");
    await a.sync();
    expect(await rows("a")).toMatchObject([{ id: "big", gone: true, data: null }]);
    await pg.asUser("a", `insert into public.sync_items (user_id, kind, item_id, updated, data) values ('${id("a")}', 'chat', 'big/7', 1, '{"messages":[]}')`);
    expect(await rows("a")).toHaveLength(1);
  });

  it("deleted here while it is on its way down, or before its first send was noted", async () => {
    const a = device(pg, "a"), b = device(pg, "a");
    a.say("c1", "one");
    await a.sync();
    a.say("c1", "more");
    await b.sync(), await a.sync();
    let once = true;
    b.during = async (p) => {
      if (once && p.includes("data&")) (once = false), await b.drop("c1");
    };
    await b.sync();
    expect(once).toBe(false);
    expect(b.chat("c1")).toBeUndefined();
    b.during = null;
    await b.sync(), await a.sync();
    expect(a.chat("c1")).toBeUndefined();
    // sent, then a crash before that was written down, then deleted
    a.say("c5", "x");
    const before = a.state;
    await a.sync();
    a.state = before;
    a.restart();
    await a.drop("c5");
    await a.sync();
    expect((await rows("a")).find((r) => r.id === "c5")).toMatchObject({ gone: true, data: null });
  });

  it("a clock an hour off: an answer stays under its question, and what they rename last is the name", async () => {
    const a = device(pg, "a"), b = device(pg, "a", { clock: HOUR });
    b.say("c1", "q1"), b.say("c1", "a1", "milo");
    await b.sync(), await a.sync();
    a.say("c1", "q2"), a.say("c1", "a2", "milo");
    await a.sync(), await b.sync();
    b.say("c1", "q3");
    await b.sync(), await a.sync();
    expect(a.texts("c1")).toEqual(["q1", "a1", "q2", "a2", "q3"]);
    expect(b.texts("c1")).toEqual(["q1", "a1", "q2", "a2", "q3"]);
    b.edit("c1", (c) => ({ ...c, title: "first name", classId: "k1", set: true }));
    await b.sync(), await a.sync();
    a.edit("c1", (c) => ({ ...c, title: "last name" }));
    await a.sync(), await b.sync();
    expect(b.chat("c1")).toMatchObject({ title: "last name", classId: "k1", set: true });
    same(a, b, "c1");
  });

  it("each keeps its own newest: renamed on one, put in a class on the other", async () => {
    const a = device(pg, "a"), b = device(pg, "a");
    a.say("c1", "one");
    await a.sync(), await b.sync();
    a.edit("c1", (c) => ({ ...c, title: "Physics help" })), b.edit("c1", (c) => ({ ...c, classId: "phys", set: true }));
    await a.sync(), await b.sync(), await a.sync();
    for (const d of [a, b]) expect(d.chat("c1")).toMatchObject({ title: "Physics help", classId: "phys", set: true });
  });

  it("the first lines of an answer, replaced by the whole answer, don't come back from the other device", async () => {
    const { whole } = await import("../src/renderer/home/base/chats");
    const a = device(pg, "a"), b = device(pg, "a");
    a.say("c1", "q"), a.say("c1", "It is", "milo");
    await a.sync(), await b.sync();
    a.edit("c1", (c) => ({ ...c, messages: whole(c.messages, "It is 4.", Date.now()) }));
    b.say("c1", "thanks");
    await b.sync(), await a.sync(), await b.sync();
    for (const d of [a, b]) expect([...d.texts("c1")!].sort()).toEqual(["It is 4.", "q", "thanks"]);
  });

  it("400 chats: all go up in a few requests, all come down, and after that a look costs one small request", async () => {
    const many: Chat[] = Array.from({ length: 400 }, (_, i) => ({ id: `c${i}`, title: `chat ${i}`, classId: null, at: 1e12 + i, messages: [{ role: "user", text: `q ${i} ${"x".repeat(2000)}`, at: 1e12 + i }, { role: "milo", text: "a", at: 1e12 + i }] }));
    const a = device(pg, "a", { chats: many }), b = device(pg, "a");
    await a.sync();
    expect(a.asked.length).toBeLessThan(60);
    await b.sync();
    expect(b.list).toHaveLength(400);
    expect(b.asked.length).toBeLessThan(60);
    a.asked = [], a.sent = 0;
    const t = Date.now();
    await a.sync();
    expect(a.asked).toHaveLength(1);
    expect(a.asked[0]).not.toContain("data");
    expect(a.sent).toBe(0);
    expect(Date.now() - t).toBeLessThan(1500);
    a.asked = [];
    a.say("c7", "one more");
    await a.sync();
    expect(a.sent).toBeLessThan(6000); // (that chat only)
  }, 90_000);

  it("a list that is full: the oldest go here, and stay on the account and on the others", async () => {
    const a = device(pg, "a", { most: 3 }), b = device(pg, "a");
    for (let i = 1; i <= 3; i++) b.list = [...b.list, { id: `c${i}`, title: "t", classId: null, at: i, messages: [{ id: `m${i}`, role: "user", text: `t${i}`, at: i }] }];
    await b.sync(), await a.sync();
    a.say("c4", "new"), a.say("c5", "new");
    a.list = a.list.slice(0, 3); // (as saveChats does)
    await a.sync(), await a.sync(), await b.sync();
    expect(b.list.map((c) => c.id).sort()).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    expect((await rows("a")).some((r) => r.gone)).toBe(false);
    // one that went here is added to there: it comes back whole
    const lost = ["c1", "c2", "c3"].find((x) => !a.chat(x))!;
    b.say(lost, "still going");
    await b.sync(), await a.sync();
    expect(a.texts(lost)).toEqual([`t${lost[1]}`, "still going"]);
  });

  it("a huge chat: every word of it arrives, in order; one endless paste arrives shortened and stays whole where it was written", async () => {
    const a = device(pg, "a"), b = device(pg, "a"), at = Date.now() - 1e6;
    a.list = [{ id: "c1", title: "long", classId: null, at, messages: Array.from({ length: 90 }, (_, i) => ({ id: `m${String(i).padStart(3, "0")}`, role: i % 2 ? ("milo" as const) : ("user" as const), text: `${i} ${"é日本 ".repeat(1200)}`, at: at + i })) }];
    await a.sync(), await b.sync();
    expect(b.texts("c1")).toEqual(a.texts("c1"));
    expect((await rows("a")).length).toBeGreaterThan(2);
    const paste = "z日".repeat(400_000);
    a.say("c1", paste), a.say("c1", "short one");
    a.sent = 0;
    await a.sync(), await b.sync();
    expect(a.texts("c1")!.at(-2)).toBe(paste);
    expect(b.texts("c1")!.at(-2)).toMatch(/^z日z日[^]*All of it is on the computer it was written on\.\)$/);
    b.say("c1", "from b");
    await b.sync(), await a.sync();
    expect(a.texts("c1")!.at(-3)).toBe(paste);
    expect(a.texts("c1")).toHaveLength(93);
    // a tiny change to it sends its last part, not all of it
    a.sent = 0;
    a.say("c1", "again");
    await a.sync();
    expect(a.sent).toBeLessThan(600_000);
    // both add a piece at the same time
    a.say("c1", "A".repeat(149_000)), b.say("c1", "B".repeat(149_000)), a.say("c1", "C".repeat(149_000)), b.say("c1", "D".repeat(149_000));
    await a.sync(), await b.sync(), await a.sync();
    expect(new Set(a.texts("c1")).size).toBe(98);
    expect(b.texts("c1")!.map((t) => t.length)).toEqual(a.texts("c1")!.map((t, i) => (t === paste ? b.texts("c1")![i].length : t.length)));
    await b.drop("c1");
    await b.sync(), await a.sync();
    expect(a.chat("c1")).toBeUndefined();
    expect(await rows("a")).toMatchObject([{ id: "c1", gone: true, data: null }]); // (its pieces went too)
    // and a piece written by someone who doesn't know yet leaves nothing behind
    await pg.asUser("a", `insert into public.sync_items (user_id, kind, item_id, updated, data) values ('${id("a")}', 'chat', 'c1/9', 1, '{"messages":[]}')`);
    expect(await rows("a")).toHaveLength(1);
  }, 60_000);

  it("one more line in a long chat: a small send here, a small read there", async () => {
    const a = device(pg, "a"), b = device(pg, "a"), t = Date.now() - 1e7;
    a.list = [{ id: "c1", title: "long", classId: null, at: t, messages: Array.from({ length: 820 }, (_, i) => ({ id: `m${i}`, role: "user" as const, text: `q${i} ${"word ".repeat(400)}`, at: t + i })) }];
    await a.sync(), await b.sync();
    expect(b.texts("c1")).toEqual(a.texts("c1"));
    for (let i = 0; i < 30; i++) {
      a.sent = 0;
      a.say("c1", `short ${i} ${"word ".repeat(200)}`);
      await a.sync();
      expect(a.sent).toBeLessThan(80_000);
    }
    await b.sync();
    b.asked = [], b.sent = 0;
    a.say("c1", "last");
    await a.sync(), await b.sync();
    expect(b.texts("c1")).toEqual(a.texts("c1"));
    expect(b.asked.filter((x) => x.includes("data&")).join()).not.toMatch(/c1(?:\/|%2F)/); // (its older pieces aren't read again)
    expect(b.sent).toBe(0);
    const rev = (await rows("a")).find((r) => r.id === "c1")!.rev;
    for (let i = 0; i < 2; i++) await b.sync(), await a.sync();
    expect((await rows("a")).find((r) => r.id === "c1")!.rev).toBe(rev);
    // a new device gets all of it
    const c = device(pg, "a");
    await c.sync();
    expect(c.texts("c1")).toEqual(a.texts("c1"));
  }, 60_000);

  it("looks often while something happens, once a minute after that; two chats started in the same moment are two", async () => {
    const { dueLook } = await import("../src/renderer/home/base/chatDriver"), { newChatId } = await import("../src/main/chatShape");
    const count = (min: number, focused = true) => { let n = 0; const l = { used: 0, last: 0 }; for (let t = 5e3; t <= min * 60e3; t += 5e3) if (dueLook(t, l, focused)) n++, (l.last = t); return n; };
    expect(count(2)).toBe(6);
    expect(count(62) - count(2)).toBe(60);
    expect(count(60, false)).toBe(20);
    const ids = new Set(Array.from({ length: 2000 }, newChatId));
    expect(ids.size).toBe(2000);
    expect([...ids].every((x) => /^c[a-z0-9]{12,20}$/.test(x))).toBe(true);
  });

  it("very many tiny lines still fit in the row as the server stores it", async () => {
    const a = device(pg, "a"), b = device(pg, "a");
    a.list = [{ id: "c1", title: "t", classId: null, at: 9e5, messages: Array.from({ length: 12_000 }, (_, i) => ({ id: `m${i}`, role: "user" as const, text: "k", at: 1000 + i })) }];
    await a.sync(), await b.sync();
    expect(b.texts("c1")).toHaveLength(12_000);
  }, 60_000);

  it("the window closed before it had what came down: it comes again", async () => {
    const a = device(pg, "a"), b = device(pg, "a");
    a.say("c1", "one");
    await a.sync();
    b.deaf = true;
    void b.sync();
    await new Promise((r) => setTimeout(r, 800));
    b.deaf = false;
    b.restart();
    await b.sync();
    expect(b.texts("c1")).toEqual(["one"]);
    // the same with a message in a chat it has, while it was adding its own (joined on the account already)
    a.say("c1", "two");
    await a.sync();
    b.say("c1", "three");
    b.deaf = true;
    void b.sync();
    await new Promise((r) => setTimeout(r, 1200));
    b.deaf = false;
    b.restart();
    await b.sync(), await a.sync();
    expect([...b.texts("c1")!].sort()).toEqual(["one", "three", "two"]);
    same(a, b, "c1");
  }, 20_000);

  it("joined on the account while it was sending, and closed before the window heard: what the other one said still arrives", async () => {
    const { makeChatSync } = await import("../src/main/chatSync"), a = device(pg, "a"), b = device(pg, "a");
    a.say("c1", "one");
    await a.sync(), await b.sync();
    b.say("c1", "from b");
    const real = restOn(pg, () => "a");
    let state = b.state, once = true;
    const start = () => makeChatSync({ who: () => ({ id: id("a"), guest: false }), load: () => JSON.parse(state!), save: (s) => void (state = JSON.stringify(s)), rest: async (p, i) => (i?.method === "PATCH" && once && ((once = false), a.say("c1", "from a"), await a.sync()), real(p, i)) });
    const c = b.chat("c1")!, ask = { have: { c1: stamp(c) }, gone: [], files: [], forgot: 0, most: 400, oldest: 0 };
    expect((await start().exchange({ ...ask, chats: [c] })).down).toHaveLength(1); // (and nobody was there to take it)
    expect(once).toBe(false);
    expect((await start().exchange({ ...ask, chats: [] })).down[0].messages.map((m) => m.text).sort()).toEqual(["from a", "from b", "one"]);
  });

  it("the window lost its last seconds in a power cut, after they were sent: they come back", async () => {
    const a = device(pg, "a");
    a.say("c1", "one");
    await a.sync();
    const before = structuredClone(a.list);
    a.say("c1", "two");
    await a.sync();
    a.list = before;
    a.restart();
    a.say("c1", "three");
    await a.sync();
    expect(a.texts("c1")).toEqual(["one", "two", "three"]);
    expect((await rows("a"))[0].data.messages).toHaveLength(3);
  });

  it("the server of before: asked once, then left alone; the chats stay as they are", async () => {
    const old = await startSync(false);
    try {
      const a = device(old, "a");
      a.say("c1", "one");
      await a.sync(), await a.sync(), await a.sync();
      expect(a.said).toBe("old");
      expect(a.asked).toHaveLength(1);
      expect(a.texts("c1")).toEqual(["one"]);
    } finally {
      old.stop();
    }
  }, 60_000);

  it("no email, no sending; with one, everything goes along once", async () => {
    const a = device(pg, "a");
    a.guest = true;
    a.say("c1", "as a guest");
    await a.sync();
    expect([a.said, a.asked.length]).toEqual(["guest", 0]);
    await pg.guest("b");
    const r = await restOn(pg, () => "b")("sync_items?on_conflict=user_id,kind,item_id&select=item_id", { method: "POST", prefer: "resolution=ignore-duplicates,return=representation", body: [{ user_id: id("b"), kind: "chat", item_id: "c1", updated: 1, data: {} }] });
    expect(r.status).toBe(403); // (skipping the app doesn't help)
    a.guest = false;
    await a.sync();
    expect((await rows("a")).map((x) => x.id)).toEqual(["c1"]);
  });

  it("signed out in the middle: nothing more is sent, and nobody else gets it", async () => {
    const a = device(pg, "a");
    for (let i = 0; i < 3; i++) a.say(`c${i}`, `${i}`);
    await a.sync();
    a.say("c0", "more"), a.say("c1", "more");
    let n = 0;
    a.during = (_p, m) => void (m === "PATCH" && ++n === 1 && (a.student = "b"));
    await a.sync();
    expect(await rows("b")).toEqual([]);
    a.during = null;
    a.student = "a";
    await a.sync();
    const b = device(pg, "a");
    await b.sync();
    expect(b.texts("c0")).toEqual(["0", "more"]);
    expect(b.texts("c1")).toEqual(["1", "more"]);
  });

  it("another student sees, changes and deletes nothing of it", async () => {
    const a = device(pg, "a"), b = device(pg, "b");
    a.say("c1", "secret");
    await a.sync(), await b.sync();
    expect(b.list).toEqual([]);
    const rest = restOn(pg, () => "b");
    expect((await rest("sync_items?select=item_id&kind=eq.chat")).data).toEqual([]);
    expect((await rest(`sync_items?user_id=eq.${id("a")}&select=rev`, { method: "PATCH", body: { deleted: true, data: null }, prefer: "return=representation" })).data).toEqual([]);
    expect((await rest("sync_items?on_conflict=user_id,kind,item_id&select=item_id", { method: "POST", prefer: "resolution=merge-duplicates,return=representation", body: [{ user_id: id("a"), kind: "chat", item_id: "c1", updated: 9e15, deleted: true, data: null }] })).status).toBe(403);
    expect((await rows("a"))[0]).toMatchObject({ gone: false, rev: 1 });
    await expect(pg.asUser("a", "select * from public.sync_items", "anon")).resolves.toBe("");
  });

  it("forget everything is the server's moment, whatever this device's clock says: what was before it is forgotten everywhere, what comes after isn't", async () => {
    const { elsewhere } = await import("../src/renderer/home/base/chats"), DAY = 24 * HOUR, at = (d: ReturnType<typeof device>) => Number(d.disk.getItem("milo.forgot.at"));
    const knows = (d: ReturnType<typeof device>) => elsewhere(d.list, null, "what was my plan about zebras and lions", () => "", 5000, at(d));
    for (const clock of [-DAY, DAY, 0]) {
      await pg.sql("delete from public.sync_items");
      const a = device(pg, "a", { clock }), b = device(pg, "a");
      a.say("c1", "zebras before"), b.say("c2", "lions before"); // (a's before it ever heard from the server)
      await b.sync();
      await a.forget();
      await a.sync(), await b.sync(), await a.sync();
      expect(Math.abs(at(b) - Date.now()), `clock ${clock / HOUR} h`).toBeLessThan(20_000);
      expect(at(a)).toBe(at(b));
      expect([knows(a), knows(b)]).toEqual(["", ""]);
      await new Promise((r) => setTimeout(r, 1100));
      a.say("c3", "zebras after"), b.say("c4", "lions after");
      await a.sync(), await b.sync(), await a.sync();
      for (const d of [a, b]) {
        expect(knows(d)).toContain("zebras after");
        expect(knows(d)).toContain("lions after");
        expect(knows(d)).not.toContain("before");
      }
      same(a, b, "c1"), same(a, b, "c3");
    }
  }, 60_000);

  it("forgotten without internet: told when it is back; a later one counts, an older one never undoes it, and one from a time to come isn't taken", async () => {
    const a = device(pg, "a"), b = device(pg, "a"), at = (d: typeof a) => Number(d.disk.getItem("milo.forgot.at"));
    a.online = false;
    await a.forget();
    await a.sync();
    expect(at(a)).toBeGreaterThan(0);
    a.online = true;
    await a.sync(), await b.sync();
    expect(at(b)).toBe(at(a));
    const c = device(pg, "a");
    c.disk.setItem("milo.forgot.at", "6000");
    await c.sync(), await a.sync();
    expect([at(c), at(a)]).toEqual([at(b), at(b)]);
    c.disk.setItem("milo.forgot.at", String(Date.now() + 9e9));
    await c.sync(), await b.sync();
    expect(at(b)).toBeLessThanOrEqual(Date.now());
    expect(at(c)).toBe(at(b));
  });

  it("room is counted by the server: a guest's rows stay small, a pile of rows or of bytes stops, deleting always works, and nothing is lost here", async () => {
    const put = (n: string, kind: string, item: string, data: string, more = "") => pg.asUser(n, `insert into public.sync_items (user_id, kind, item_id, updated, data) select '${id(n)}', '${kind}', ${item}, 1, ${data} ${more}`).then(() => "ok", (e: Error) => (/full/.test(e.message) ? "full" : /guest/.test(e.message) ? "guest" : e.message));
    const noise = (chars: number) => `to_jsonb((select string_agg(md5(random()::text), '') from generate_series(1, ${Math.ceil(chars / 32)})))`;
    await pg.guest("b");
    expect(await put("b", "library", "'big'", noise(700_000))).toBe("full");
    expect(await put("b", "library", "'fine'", noise(500_000))).toBe("ok");
    for (const k of ["chat", "work"]) expect(await put("b", k, "'x1'", "'{}'")).toBe("guest");
    expect(await put("b", "gameplan", "'g' || i", "'{}'", "from generate_series(1, 2001) i")).toBe("full");
    expect(await put("b", "gameplan", "'g' || i", "'{}'", "from generate_series(1, 2000) i")).toBe("ok");
    expect(await put("a", "library", "'big'", noise(1_400_000))).toBe("ok");
    // a real account near its end (made small, so the test is quick), and forty requests at the same moment
    await pg.sql("create or replace function public.sync_most(p_kind text, p_guest boolean, out most_rows bigint, out most_bytes bigint) language sql immutable set search_path to '' as $$ select 200::bigint, 400000::bigint $$");
    try {
      const said = await Promise.all(Array.from({ length: 40 }, (_, i) => put("a", "chat", `'junk${i}'`, noise(60_000))));
      expect(said.filter((x) => x === "ok").length).toBeLessThanOrEqual(6);
      expect(said.filter((x) => x === "full").length).toBeGreaterThan(20);
      const a = device(pg, "a");
      a.say("mine", "x".repeat(60_000).replace(/x/g, () => String.fromCharCode(97 + Math.random() * 26)));
      await a.sync(), await a.sync();
      expect(a.chat("mine")).toBeDefined();
      expect((await rows("a")).some((r) => r.id === "mine")).toBe(false);
      const n = a.asked.length;
      await a.sync();
      expect(a.asked.length - n).toBeLessThan(3); // (not tried again every time)
      for (let i = 0; i < 40; i++) await a.drop(`junk${i}`);
      await a.sync(), await a.sync();
      expect((await rows("a")).find((r) => r.id === "mine")?.gone).toBe(false);
    } finally {
      await pg.sql(/create function public\.sync_most[^]*?\n\$\$;/.exec(fs.readFileSync(MIGRATION, "utf8"))![0].replace("create function", "create or replace function"));
    }
  }, 60_000);

  it("Settings says where the chats are only when it is so", async () => {
    const { keptLine } = await import("../src/renderer/home/base/chatDriver");
    for (const s of ["", "guest", "old", "off"] as const) expect(keptLine(s)).toBe("");
    expect(keptLine("ok")).toMatch(/kept in your account.*on every device.*go to the AI/);
  });

  it("an account that is deleted takes its chats along; an older app's own kinds work as before", async () => {
    const a = device(pg, "c"), rest = restOn(pg, () => "a");
    a.say("c1", "x");
    await a.sync();
    await pg.sql(`delete from public.profiles where id = '${id("c")}'; delete from auth.users where id = '${id("c")}'`);
    expect(await rows("c")).toEqual([]);
    const put = (updated: number, deleted: boolean) => rest("sync_items?on_conflict=user_id,kind,item_id", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: [{ user_id: id("a"), kind: "library", item_id: "s1", updated, deleted, data: deleted ? null : { t: 1 } }] });
    expect((await put(1, false)).status).toBe(200);
    expect((await put(2, true)).status).toBe(200);
    expect((await put(3, false)).status).toBe(200);
    expect((await rest("sync_items?select=item_id,deleted&kind=eq.library")).data).toEqual([{ item_id: "s1", deleted: false }]);
  });
});
