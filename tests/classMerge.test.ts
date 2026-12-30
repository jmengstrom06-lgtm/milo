// One class list on all of a student's devices (src/main/classMerge.ts): the real list on disk of each pretend Mac, the real
// table and rules on a throwaway Postgres, and Aevos from before this as it wrote its list.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", async (orig) => {
  const stub = await orig<Record<string, any>>();
  return { ...stub, app: new Proxy({} as any, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k]) }) };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<object>()), log: () => {} }));
import { emptyDoc, nowId, syncClasses, withHere, withOld, type Doc, type Here } from "../src/main/classMerge";
import { classById, loadClasses, saveClasses, setClassClock, type Klass } from "../src/main/classes";
import { moveClassFiles, renameNotes } from "../src/main/classMove";
import { mergeD2l } from "../src/main/classSync";
import { COLORS, SUBJECT_WORDS } from "../src/main/subjects";
import { followClasses } from "../src/renderer/home/base/chats";
import { pgBin } from "./helpers/roomsPg";
import { id as uidOf, restOn, startSync, type Pg } from "./helpers/syncPg";

const K = (id: string, name: string, more: Partial<Klass> = {}): Klass => ({ id, name, code: "", subject: "other", color: "#111", ...more });
const dirs: string[] = [];
const newDir = () => (dirs.push(fs.mkdtempSync(path.join(os.tmpdir(), "milo-cls-"))), dirs.at(-1)!);
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); setClassClock(() => Date.now()); });

describe.runIf(!!pgBin())("the class list is joined, on the account", () => {
  let pg: Pg;
  let clock = 1e12;
  beforeAll(async () => void (pg = await startSync()), 90_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.sql("delete from public.sync_items"));
  function mac(on = pg) {
    const m = { dir: newDir(), online: true, writes: 0, during: null as null | ((p: string, method: string) => unknown), moved: {} as Record<string, string> };
    const at = <T>(f: () => T): T => ((h.dir = m.dir), setClassClock(() => (clock += 1000)), f());
    const real = restOn(on, () => "a");
    const save = (f: (l: Klass[]) => Klass[]) => at(() => { const s = loadClasses(); saveClasses({ classes: f(s.classes), active: s.active }); });
    return Object.assign(m, {
      at,
      add: (...c: Klass[]) => save((l) => [...l, ...c]),
      rename: (id: string, name: string) => save((l) => l.map((c) => (c.id === id ? { ...c, name } : c))),
      remove: (id: string) => save((l) => l.filter((c) => c.id !== id)),
      names: () => at(() => loadClasses().classes.map((c) => c.name)),
      ids: () => at(() => loadClasses().classes.map((c) => c.id)),
      sync: () =>
        syncClasses({
          uid: () => uidOf("a"), now: () => (clock += 1000), load: () => at(loadClasses),
          keep: (l: Here, moved, renamed) => at(() => { for (const [f, t] of Object.entries(moved)) moveClassFiles(f, t); for (const [f, t] of renamed) renameNotes(f, t); saveClasses(l, l.updated); m.moved = moved; }),
          rest: async (p, i) => { if (i?.method) m.writes++; await m.during?.(p, i?.method ?? "GET"); if (!m.online) return null; const r = await real(p, i); return r.status < 300 ? r.data ?? true : null; },
        }),
    });
  }
  /** Aevos from before: one whole list, the newest wins, eight at most, and nothing it doesn't know is kept. */
  function oldMac() {
    const m = { list: [] as Klass[], updated: 0 };
    const row = async () => JSON.parse(await pg.sql("select coalesce(json_agg(json_build_object('u', updated, 'c', data->'classes')), '[]') from public.sync_items where kind = 'classes' and item_id = 'all'"))[0] as { u: number; c: Klass[] } | undefined;
    return Object.assign(m, {
      edit: (f: (l: Klass[]) => Klass[]) => ((m.list = f(m.list).slice(0, 8)), (m.updated = clock += 1000)),
      sync: async () => {
        const r = await row();
        if (r && r.u > m.updated) return (m.list = r.c.slice(0, 8).map(({ id, name, code, subject, color }) => ({ id, name, code, subject, color }))), void (m.updated = r.u);
        if (m.updated && m.updated > (r?.u ?? 0)) await pg.asUser("a", `insert into public.sync_items (user_id, kind, item_id, updated, data) values ('${uidOf("a")}', 'classes', 'all', ${m.updated}, '${JSON.stringify({ classes: m.list })}') on conflict (user_id, kind, item_id) do update set updated = excluded.updated, data = excluded.data`);
      },
      names: () => m.list.map((c) => c.name),
    });
  }

  it("a returning student types one class on a second Mac, then signs in: everything they had is there, on both, and the typed one is the one they had", async () => {
    const a = mac(), b = mac();
    a.add(K("k1", "Biology"), K("k2", "World History"), K("k3", "Statistics", { code: "STAT 2023" }));
    await a.sync();
    b.add(K("y1", "biology"), K("y2", "Spanish 2"));
    b.at(() => {
      fs.mkdirSync(path.join(b.dir, "exam-map"));
      fs.writeFileSync(path.join(b.dir, "exam-map", "y1.json"), JSON.stringify({ v: 1, classId: "y1", said: { exam: "Midterm" }, map: { classId: "y1" } }));
      fs.writeFileSync(path.join(b.dir, "notes.json"), JSON.stringify([{ id: "n1", title: "Cells", course: "biology", body: "b" }, { id: "n2", title: "x", course: "Spanish 2", body: "b" }]));
      fs.writeFileSync(path.join(b.dir, "exam-scores.json"), JSON.stringify({ "y1|Midterm": { classId: "y1", exam: "Midterm", date: "2026-12-01", score: 90 } }));
      const s = loadClasses();
      saveClasses({ ...s, active: "y1" });
    });
    expect(await b.sync()).toBe("changed");
    await a.sync();
    expect(a.names()).toEqual(["Biology", "World History", "Statistics", "Spanish 2"]);
    expect(b.names().sort()).toEqual([...a.names()].sort());
    expect(b.ids()).toContain("k1");
    expect(b.ids()).not.toContain("y1");
    b.at(() => {
      expect(loadClasses().active).toBe("k1");
      expect(classById("y1")?.id).toBe("k1");
      expect(JSON.parse(fs.readFileSync(path.join(b.dir, "exam-map", "k1.json"), "utf8"))).toMatchObject({ classId: "k1", said: { exam: "Midterm" }, map: { classId: "k1" } });
      expect(JSON.parse(fs.readFileSync(path.join(b.dir, "notes.json"), "utf8")).map((n: { course: string }) => n.course)).toEqual(["Biology", "Spanish 2"]);
      expect(Object.keys(JSON.parse(fs.readFileSync(path.join(b.dir, "exam-scores.json"), "utf8")))).toEqual(["k1|Midterm"]);
    });
    const chats = followClasses([{ id: "c1", title: "t", classId: "y1", at: 1, messages: [], set: true }, { id: "c2", title: "t", classId: "y2", at: 1, messages: [] }], b.moved);
    expect(chats.map((c) => c.classId)).toEqual(["k1", "y2"]);
    // and then it is quiet
    a.writes = b.writes = 0;
    for (let i = 0; i < 3; i++) await a.sync(), await b.sync();
    expect([a.writes, b.writes]).toEqual([0, 0]);
  });

  it("the same story through the app itself: what was made in the typed class is in the real one, on the account too", async () => {
    const a = mac();
    a.add(K("k1", "Biology"), K("k2", "World History"));
    await a.sync();
    const lib = (item: string, classId: string) => `insert into public.sync_items (user_id, kind, item_id, updated, data) values ('${uidOf("a")}', 'library', '${item}', 5, '${JSON.stringify({ id: item, classId, app: "doc", title: item, created: 5, data: {} })}')`;
    await pg.sql(`${lib("mine", "k1")}; ${lib("hist", "k2")}`);
    h.dir = newDir();
    vi.resetModules();
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: string, i: RequestInit = {}) => {
      const url = String(u), out = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s });
      if (url.includes("/verify")) return out({ access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: uidOf("a"), email: "a@x.edu" } });
      if (url.includes("/rest/v1/")) { const r = await restOn(pg, () => "a")(url.split("/rest/v1/")[1], { method: i.method === "GET" ? undefined : i.method, body: i.body ? JSON.parse(String(i.body)) : undefined, prefer: new Headers(i.headers).get("prefer") ?? "" }); return out(r.data, r.status); }
      return out({}, 404);
    }) as typeof fetch;
    try {
      const [account, sync, classes, library, work] = [await import("../src/main/account"), await import("../src/main/sync"), await import("../src/main/classes"), await import("../src/main/library"), await import("../src/main/work")];
      // before they sign in: the welcome, one class typed, something made in it
      classes.saveClasses({ classes: [K("y1", "Biology")], active: "y1" });
      const made = library.saveItem({ app: "doc", title: "Guide", classId: "y1", data: { t: 1 } })!, hw = work.work.save({ title: "HW", classId: "y1", lines: [{ label: "1", answer: "4" }] })!;
      await account.verifyCode("a@x.edu", "123456");
      await sync.syncNow("signed_in");
      expect(classes.loadClasses().classes.map((c) => c.name)).toEqual(["Biology", "World History"]);
      const at = (i: string) => library.listItems({}).find((x) => x.id === i)?.classId;
      expect([at(made.id), at("mine"), at("hist"), work.work.list().find((x) => x.id === hw.item.id)?.classId]).toEqual(["k1", "k1", "k2", "k1"]);
      await sync.syncNow("again");
      expect(await pg.sql(`select string_agg(distinct coalesce(data->>'classId', '-'), ',') from public.sync_items where kind in ('library', 'work') and item_id in ('${made.id}', '${hw.item.id}')`)).toBe("k1");
      // one more from a device that hasn't heard yet, filed under the old id
      await pg.sql(lib("late", "y1"));
      await sync.syncNow("later");
      expect(at("late")).toBe("k1");
      await a.sync();
      expect(a.names()).toEqual(["Biology", "World History"]);
      // Biology is removed on the other Mac: here all of it is unfiled, and nothing else
      const { addNote, allNotes } = await import("../src/main/kitipc"), { rowsOf } = await import("../src/renderer/home/base/madeList");
      addNote({ title: "Cells", course: "Biology", body: "b" }), addNote({ title: "Rome", course: "World History", body: "b" });
      a.remove("k1");
      await a.sync();
      await pg.sql(`${lib("early", "k77")}; ${lib("late2", "y1")}`); // (its class isn't here yet; and one under the old id of the removed one)
      await sync.syncNow("removed there");
      const l = classes.loadClasses(), { removedIds } = await import("../src/main/classMerge");
      expect(l.classes.map((c) => c.id)).toEqual(["k2"]);
      const talk = (id: string, classId: string) => ({ id, title: "t", classId, at: 1, messages: [{ role: "user" as const, text: "hi", at: 1 }] });
      const chats = followClasses([talk("c1", "k1"), talk("c2", "k2"), talk("c3", "k77"), talk("c4", "y1")], l.aka!, removedIds(l as Here));
      expect(chats.map((c) => c.classId)).toEqual([null, "k2", "k77", null]);
      const rows = rowsOf({ chats, work: work.work.list(), notes: allNotes(), items: library.listItems({}) as never, screens: [], acts: [], classes: l.classes });
      expect(rows.filter((r) => r.classId !== null).map((r) => `${r.id === allNotes()[0].id ? "Rome" : r.id} ${r.classId}`).sort()).toEqual(["Rome k2", "c2 k2", "early k77", "hist k2"].sort());
      expect([at(made.id), at("mine"), at("late"), at("late2"), work.work.list().find((x) => x.id === hw.item.id)?.classId]).toEqual([null, null, null, null, null]);
      await sync.syncNow("again");
      expect(await pg.sql("select string_agg(distinct coalesce(data->>'classId', '-'), ',' order by coalesce(data->>'classId', '-')) from public.sync_items where kind in ('library', 'work')")).toBe("-,k2,k77");
    } finally {
      globalThis.fetch = real;
    }
  }, 30_000);

  it("two Macs at the same moment, for the first time and later: nobody's class is lost", async () => {
    const a = mac(), b = mac();
    a.add(K("a1", "Physics"), K("a2", "Art")), b.add(K("b1", "Physics"), K("b2", "Law"));
    for (const step of [0, 1]) {
      let once = true;
      a.during = async (_p, m) => { if (m !== "GET" && once) (once = false), await b.sync(); };
      await a.sync(), await b.sync(), await a.sync();
      expect(once).toBe(false);
      expect([...a.names()].sort()).toEqual(step ? ["Art", "Chem", "Latin", "Law", "Physics"] : ["Art", "Law", "Physics"]);
      expect([...b.ids()].sort()).toEqual([...a.ids()].sort());
      a.add(K("a3", "Chem")), b.add(K("b3", "Latin"));
      if (step) break;
    }
    // one taken off there in the very moment this one writes: it stays off
    let gone = false;
    b.remove("b2"), a.rename("a3", "Chem 2");
    a.during = async (p, m) => { if (m === "PATCH" && p.includes("item_id=eq.list") && !gone) (gone = true), await b.sync(); };
    await a.sync(), await b.sync(), await a.sync();
    expect(gone).toBe(true);
    for (const m of [a, b]) expect([...m.names()].sort()).toEqual(["Art", "Chem 2", "Latin", "Physics"]);
    // added here while the answer was on its way
    a.during = (_p, m) => void (m === "GET" && !a.names().includes("Late") && a.add(K("a9", "Late")));
    await a.sync(), await b.sync();
    expect(b.names()).toContain("Late");
  });

  it("both offline: a removal is a removal, also against a later rename; of two renames the last one counts, whoever comes first", async () => {
    const a = mac(), b = mac();
    a.add(K("k1", "One"), K("k2", "Two"), K("k3", "Three"));
    await a.sync(), await b.sync();
    a.remove("k1"), a.rename("k2", "Two A"), b.rename("k1", "One B"), b.rename("k2", "Two B"), b.add(K("k4", "Four"));
    b.at(() => fs.writeFileSync(path.join(b.dir, "notes.json"), JSON.stringify([{ id: "n", title: "t", course: "Two B", body: "" }])));
    await b.sync(), await a.sync(), await b.sync(), await a.sync();
    for (const m of [a, b]) expect([...m.names()].sort()).toEqual(["Four", "Three", "Two B"]);
    a.rename("k2", "Two C");
    await a.sync(), await b.sync();
    expect(b.names()).toContain("Two C");
    expect(b.at(() => fs.readFileSync(path.join(b.dir, "notes.json"), "utf8"))).toContain('"course":"Two C"'); // (its notes go by the name)
    // a third Mac that still has it, from long ago
    const c = mac();
    c.add(K("k1", "One"));
    await c.sync(), await a.sync();
    expect(c.names()).not.toContain("One");
    expect(a.names()).not.toContain("One");
    // typed again on purpose: a new class, and it stays
    c.add(K("n1", "One"));
    await c.sync(), await a.sync(), await c.sync();
    expect(a.names()).toContain("One");
  });

  it("an older Aevos writes its whole list: what it doesn't know stays, what it adds and renames counts, what it surely removed goes, what was removed doesn't come back", async () => {
    const a = mac(), o = oldMac();
    o.edit(() => [K("k1", "Biology"), K("k2", "Latin")]);
    await o.sync();
    await a.sync();
    expect(a.names()).toEqual(["Biology", "Latin"]);
    a.add(K("k3", "Physics"));
    await a.sync();
    o.edit((l) => [...l, K("k4", "Chem")]); // (it never saw Physics)
    await o.sync(), await a.sync(), await o.sync();
    expect([...a.names()].sort()).toEqual(["Biology", "Chem", "Latin", "Physics"]);
    expect([...o.names()].sort()).toEqual([...a.names()].sort());
    o.edit((l) => l.filter((c) => c.id !== "k1").map((c) => (c.id === "k2" ? { ...c, name: "Latin 2" } : c))); // (it has seen Physics, so it knew Biology)
    await o.sync(), await a.sync();
    expect([...a.names()].sort()).toEqual(["Chem", "Latin 2", "Physics"]);
    a.remove("k4"), a.rename("k2", "Latin 3");
    const stale = structuredClone(o.list);
    await a.sync();
    o.edit(() => [...stale, K("k5", "Art")]);
    await o.sync(), await a.sync(), await o.sync();
    expect([...a.names()].sort()).toEqual(["Art", "Latin 3", "Physics"]); // (it had the name of before: it didn't rename it back)
    expect(o.names()).not.toContain("Chem");
  });

  it("more than 12, and more than an older one keeps: all stay", async () => {
    const a = mac(), b = mac(), o = oldMac();
    a.add(...Array.from({ length: 10 }, (_, i) => K(`a${i}`, `Class A${i}`))), b.add(...Array.from({ length: 10 }, (_, i) => K(`b${i}`, `Class B${i}`)));
    await a.sync(), await b.sync(), await a.sync();
    expect([a.names().length, b.names().length]).toEqual([20, 20]);
    a.rename("a0", "Class A zero");
    expect(a.names()).toHaveLength(20);
    await a.sync(), await o.sync();
    o.edit((l) => l.map((c, i) => (i ? c : { ...c, name: "Renamed" })));
    await o.sync(), await a.sync();
    expect(a.names()).toHaveLength(20);
    expect(a.names()).toContain("Renamed");
  });

  it("the school's list never pushes one of theirs off, and says how many it left out", () => {
    const mine = Array.from({ length: 11 }, (_, i) => K(`m${i}`, `Zzz${i}qqq`)), school = Array.from({ length: 5 }, (_, i) => ({ id: i, name: `Course${i}xx`, short: `Course${i}xx`, code: `ABC 100${i}`, subject: "" }) as never);
    const r = mergeD2l(mine, school, SUBJECT_WORDS, COLORS, (i) => `n${i}`);
    for (const c of mine) expect(r.classes.map((x) => x.id)).toContain(c.id);
    expect(r.classes).toHaveLength(12);
  });

  it("the server of before works too; no internet, a full crash between the two rows, and signing out in the middle lose nothing", async () => {
    const old = await startSync(false);
    try {
      const a = mac(old), b = mac(old);
      a.add(K("k1", "One"));
      await a.sync();
      b.add(K("k2", "Two"));
      await b.sync(), await a.sync();
      expect(a.names()).toEqual(["One", "Two"]);
    } finally {
      old.stop();
    }
    const a = mac(), b = mac();
    a.add(K("k1", "One"), K("k2", "Two"));
    await a.sync(), await b.sync();
    a.add(K("k3", "Three")), a.remove("k1");
    a.during = (p, m) => void (m === "PATCH" && p.includes("item_id=eq.all") && (a.online = false)); // (the plain list isn't written)
    expect(await a.sync()).toBe("off");
    await b.sync();
    expect([...b.names()].sort()).toEqual(["Three", "Two"]);
    (a.during = null), (a.online = true);
    await a.sync();
    expect([...a.names()].sort()).toEqual(["Three", "Two"]);
  }, 60_000);
});

describe("the rules by themselves", () => {
  const doc = (...c: Klass[]): Doc => ({ ...withHere(emptyDoc(), { classes: c, active: null, updated: 5 }), seq: 1 });
  it("the same name with two codes are two classes; two of theirs with one name are never made one", () => {
    expect(withHere(doc(K("k1", "Biology", { code: "BIOL 101" })), { classes: [K("y", "Biology", { code: "BIOL 101L" })], active: null }).classes).toHaveLength(2);
    expect(withHere(doc(K("k1", "Seminar"), K("k2", "Seminar")), { classes: [K("k1", "Seminar"), K("k2", "Seminar")], active: null }).classes).toHaveLength(2);
    expect(withHere(doc(K("k1", "Seminar")), { classes: [K("y1", "Seminar"), K("y2", "Seminar")], active: null })).toMatchObject({ classes: [{ id: "k1" }, { id: "y2" }], aka: { y1: "k1" } });
  });
  it("ids go round in no circle, and an id called constructor is only an id", () => {
    expect(nowId({ a: "b", b: "a" }, "a")).toMatch(/^[ab]$/);
    expect(nowId({}, "constructor")).toBe("constructor");
    expect(withHere(emptyDoc(), { classes: [K("constructor", "X")], active: null }).classes).toHaveLength(1);
  });
  it("one missing from an old list is kept when that can't be told", () => {
    const d = { ...withHere(doc(K("k1", "One")), { classes: [K("k1", "One"), K("k2", "Two")], active: null, updated: 6 }), seq: 2 };
    expect(withOld(d, [K("k1", "One")], 99).classes.map((c) => c.id)).toEqual(["k1", "k2"]);
    expect(withOld(d, [K("k2", "Two")], 99).classes.map((c) => c.id)).toEqual(["k2"]);
  });
});
