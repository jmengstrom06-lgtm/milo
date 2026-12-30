// Saved homework on two devices, over the real tables and rules on a throwaway Postgres.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
import { makeWork, type WorkItem } from "../src/main/work";
import { joinWork, makeWorkSync } from "../src/main/workSync";
import { pgBin } from "./helpers/roomsPg";
import { id, restOn, startSync, type Pg } from "./helpers/syncPg";

describe.runIf(!!pgBin())("saved homework on every device", () => {
  let pg: Pg;
  beforeAll(async () => void (pg = await startSync()), 90_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.sql("delete from public.sync_items; update auth.users set is_anonymous = false"));
  let clock = 1e12;
  function mac(n = "a", on = pg) {
    let disk: WorkItem[] = [], state: string | null = null, gone: string[] = [];
    const m = { online: true, guest: false, asked: [] as string[], during: null as null | ((method: string) => Promise<unknown>), full: false, work: null as unknown as ReturnType<typeof makeWork>, sync: null as unknown as () => Promise<string> };
    m.work = makeWork({ load: () => disk, save: (a) => (m.full ? false : ((disk = structuredClone(a)), true)) }, { now: () => (clock += 1000), onRemove: (x) => void gone.push(x) });
    m.sync = makeWorkSync({
      who: () => ({ id: id(n), guest: m.guest }),
      rest: async (p, i) => (m.asked.push(p), await m.during?.(i?.method ?? "GET"), m.online ? restOn(on, () => n)(p, i) : { status: 0, data: null }),
      load: () => (state ? JSON.parse(state) : null), save: (s) => void (state = JSON.stringify(s)),
      work: { list: () => m.work.list(), take: (p, d) => m.work.take(p, d, joinWork), gone: () => gone, goneOk: (x) => void (gone = gone.filter((g) => !x.includes(g))), most: 200 },
    });
    return Object.assign(m, { add: (of: string, ...labels: string[]) => m.work.save({ of, title: of, lines: labels.map((l) => ({ label: l, answer: `answer ${l}`, filled: false })) })!.item.id, lines: (x: string) => m.work.list().find((w) => w.id === x)?.lines.map((l) => l.label) ?? null });
  }

  it("on both; both add to it without internet, and at the same moment: every answer is there, and then it is quiet", async () => {
    const a = mac(), b = mac(), w = a.add("hw4", "1");
    await a.sync(), await b.sync();
    expect(b.lines(w)).toEqual(["1"]);
    expect(await pg.sql("select data::text from public.sync_items")).not.toContain('"of"'); // (the address it came from stays here)
    b.work.list()[0].of = "hw4";
    a.add("hw4", "2"), b.add("hw4", "3");
    let once = true;
    a.during = async (m) => { if (m === "PATCH" && once) (once = false), await b.sync(); };
    await a.sync(), await b.sync(), await a.sync();
    expect(once).toBe(false);
    expect(a.lines(w)!.sort()).toEqual(["1", "2", "3"]);
    expect(b.lines(w)!.sort()).toEqual(["1", "2", "3"]);
    const rev = () => pg.sql("select rev from public.sync_items where kind = 'work'"), was = await rev();
    for (let i = 0; i < 3; i++) await b.sync(), await a.sync();
    expect(await rev()).toBe(was);
  });

  it("deleted on one is gone on both and stays gone; a full list deletes nothing", async () => {
    const a = mac(), b = mac(), w = a.add("hw4", "1"), keep = a.add("hw5", "1");
    await a.sync(), await b.sync();
    b.add("hw4", "2");
    a.work.remove(w);
    await a.sync(), await b.sync(), await a.sync();
    expect([a.lines(w), b.lines(w), b.lines(keep)]).toEqual([null, null, ["1"]]);
    expect(await pg.sql(`select data is null from public.sync_items where item_id = '${w}'`)).toBe("t");
    for (let i = 0; i < 200; i++) a.add(`x${i}`, "1");
    expect(a.lines(keep)).toBeNull();
    await a.sync(), await a.sync(), await b.sync();
    expect(await pg.sql(`select deleted from public.sync_items where item_id = '${keep}'`)).toBe("f");
  }, 60_000);

  it("sent when the internet went, deleted before anyone knew: it doesn't stay on the account", async () => {
    const a = mac(), w = a.add("hw4", "1");
    a.work.remove(w);
    await a.sync();
    // (the first try lands late)
    await restOn(pg, () => "a")("sync_items?on_conflict=user_id,kind,item_id&select=item_id", { method: "POST", prefer: "resolution=ignore-duplicates,return=representation", body: [{ user_id: id("a"), kind: "work", item_id: w, updated: 1, deleted: false, data: { secret: 1 } }] });
    expect(await pg.sql("select deleted and data is null from public.sync_items")).toBe("t");
  });

  it("no email, the server of before, a full disk, another student: nothing lost, nothing mixed, no loop", async () => {
    const g = mac(), w = g.add("hw4", "1");
    g.guest = true;
    expect([await g.sync(), g.asked.length]).toEqual(["guest", 0]);
    g.guest = false;
    await g.sync();
    const other = mac("b");
    await other.sync();
    expect(other.work.list()).toEqual([]);
    const b = mac();
    b.full = true;
    expect(await b.sync()).toBe("off");
    const again = mac();
    await again.sync();
    expect(again.lines(w)).toEqual(["1"]);
    const old = await startSync(false);
    try {
      const o = mac("a", old);
      o.add("hw4", "1");
      expect([await o.sync(), await o.sync(), o.asked.length]).toEqual(["old", "old", 1]);
    } finally {
      old.stop();
    }
  }, 60_000);
});
