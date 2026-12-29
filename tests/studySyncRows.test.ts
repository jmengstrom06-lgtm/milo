// Study memory v2 (S1) across Macs: the sync rows, merging them, the library leaving them alone, and syncNow.
// A tiny fake of the Supabase table, as tests/sync.test.ts. Two Macs are two userData folders.
import { beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

type Row = { user_id: string; kind: string; item_id: string; updated: number; deleted: boolean; data: any };
const h = vi.hoisted(() => ({ dir: "", db: [] as any[] }));
vi.mock("electron", () => ({ app: { getPath: () => h.dir }, ipcMain: { handle: () => {} } }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/classes", () => ({ loadClasses: () => ({ classes: [], active: null }), onClassesChange: () => {}, saveClasses: () => {} }));
vi.mock("../src/main/account", () => ({
  account: () => ({ signedIn: true, email: "" }),
  onAccountChange: () => {},
  mine: () => true,
  userId: () => "u1",
  rest: async (p: string, init: { method?: string; body?: Row[] } = {}) => {
    const u = new URL("http://x/" + p);
    const db = h.db as Row[];
    if (init.method === "POST") {
      for (const r of JSON.parse(JSON.stringify(init.body ?? [])) as Row[]) {
        const i = db.findIndex((x) => x.kind === r.kind && x.item_id === r.item_id);
        if (i >= 0) db[i] = r;
        else db.push(r);
      }
      return true;
    }
    let rows = db.filter((r) => r.kind === (u.searchParams.get("kind") ?? "").replace("eq.", ""));
    const inq = u.searchParams.get("item_id");
    if (inq) {
      const ids = JSON.parse("[" + inq.replace(/^in\.\(|\)$/g, "") + "]");
      rows = rows.filter((r) => ids.includes(r.item_id));
    }
    return JSON.parse(JSON.stringify(rows.map((r) => ({ item_id: r.item_id, updated: String(r.updated), deleted: r.deleted, data: r.data }))));
  },
}));

import { _resetForTests, applyStudyRows, onStudyChange, recordAnswer, replay, studySyncRows, topicStates, type Answer, type DeviceLog } from "../src/main/studyStore";
import { applyLibraryRows, librarySyncRows, type SyncRow } from "../src/main/library";
import { startSync, syncNow } from "../src/main/sync";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 10, 12);
const NOW = T0 + 1000 * DAY;
const OTHER = "bbbbbbbbbbbb";
const THIRD = "cccccccccccc";

const newDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "milo-studysync-"));
/** Sit down at a Mac: its folder, nothing cached. */
const at = (dir: string) => {
  h.dir = dir;
  _resetForTests();
};
const logOf = (dev: string, o: Partial<DeviceLog> = {}): DeviceLog => ({ dev, classId: "stat", updated: 100, names: {}, old: {}, log: [], ...o });
const row = (l: DeviceLog): SyncRow => ({ id: `sm2:${l.dev}:${l.classId ?? "-"}`, updated: l.updated, data: { app: "studymem", v: 2, ...l } });
const ans = (t: number, r: 0 | 1, k = "mean", i?: string): Answer => (i ? { t, k, r, i } : { t, k, r });
const counts = (classId: string | null = "stat") => topicStates(classId, NOW).map((s) => [s.key, s.right, s.wrong]);
const mine = (classId: string | null = "stat") => studySyncRows().map((r) => r.data as DeviceLog).filter((l) => l.classId === classId);

beforeEach(() => {
  h.db = [];
  at(newDir());
});

describe("studySyncRows", () => {
  it("one row per log, this Mac's and the others'", () => {
    recordAnswer({ classId: "stat", topic: "Mean", right: true, at: T0 });
    recordAnswer({ classId: null, topic: "Mode", right: false, at: T0 });
    applyStudyRows([row(logOf(OTHER, { log: [ans(T0, 1)] }))]);
    const rows = studySyncRows();
    const dev = (rows.map((r) => r.data as DeviceLog).find((l) => l.dev !== OTHER) as DeviceLog).dev;
    expect(dev).toMatch(/^[0-9a-f]{12}$/);
    expect(rows.map((r) => r.id).sort()).toEqual([`sm2:${dev}:-`, `sm2:${dev}:stat`, `sm2:${OTHER}:stat`].sort());
    for (const r of rows) {
      const d = r.data as DeviceLog & { app: string; v: number };
      expect([d.app, d.v, d.updated]).toEqual(["studymem", 2, r.updated]);
      expect(r.id).toBe(`sm2:${d.dev}:${d.classId ?? "-"}`);
      expect(r.deleted).toBeFalsy();
    }
  });
});

describe("applyStudyRows: another Mac's row", () => {
  it("is added, saved, and survives a restart", () => {
    expect(applyStudyRows([row(logOf(OTHER, { log: [ans(T0, 0)], names: { mean: "Mean" } }))])).toBe(1);
    _resetForTests();
    expect(topicStates("stat", NOW)[0]).toMatchObject({ key: "mean", name: "Mean", wrong: 1 });
  });

  it("newest updated wins", () => {
    applyStudyRows([row(logOf(OTHER, { updated: 200, log: [ans(T0, 1), ans(T0 + 1, 1)] }))]);
    expect(applyStudyRows([row(logOf(OTHER, { updated: 100, log: [ans(T0, 0)] }))])).toBe(0);
    expect(applyStudyRows([row(logOf(OTHER, { updated: 200, log: [ans(T0, 0)] }))])).toBe(0);
    expect(counts()).toEqual([["mean", 2, 0]]);
    expect(applyStudyRows([row(logOf(OTHER, { updated: 300, log: [ans(T0, 0)] }))])).toBe(1);
    expect(counts()).toEqual([["mean", 0, 1]]);
  });

  it("does not tell the listeners", () => {
    let told = 0;
    onStudyChange(() => told++);
    applyStudyRows([row(logOf(OTHER, { log: [ans(T0, 1)] }))]);
    expect(told).toBe(0);
  });

  it("ignores anything that is not a study row of the right shape, and never throws", () => {
    const good = logOf(OTHER, { log: [ans(T0, 1)] });
    const data = (o: Record<string, unknown>) => ({ ...row(good), data: { app: "studymem", v: 2, ...good, ...o } });
    const bad = [
      null,
      { ...row(good), id: "s-library-item" },
      { ...row(good), id: `xx:${OTHER}:stat` },
      { ...row(good), deleted: true },
      { ...row(good), data: null },
      { ...row(good), data: "text" },
      data({ app: "study" }),
      data({ v: 1 }),
      data({ dev: THIRD }),
      data({ classId: "mktg" }),
      data({ classId: null }),
      data({ log: "x" }),
      data({ log: null }),
      data({ old: 5 }),
      data({ names: "x" }),
      data({ updated: "soon" }),
    ] as unknown as SyncRow[];
    for (const r of bad) {
      let n = -1;
      expect(() => (n = applyStudyRows([r]))).not.toThrow();
      expect([(r as SyncRow | null)?.data, n]).toEqual([(r as SyncRow | null)?.data, 0]);
    }
    expect(counts()).toEqual([]);
    expect(studySyncRows().flatMap((r) => (r.data as DeviceLog).log)).toEqual([]);
  });

  it("bad answers inside a row never break anything", () => {
    const l = logOf(OTHER, { log: [null, 7, { k: "mean" }, ans(T0, 1)] as unknown as Answer[], old: { mean: null } as unknown as DeviceLog["old"] });
    expect(() => applyStudyRows([row(l)])).not.toThrow();
    for (const s of topicStates("stat", NOW)) expect([s.right, s.wrong].every(Number.isFinite)).toBe(true);
    expect(() => recordAnswer({ classId: "stat", topic: "Mean", right: true })).not.toThrow();
  });
});

describe("applyStudyRows: this Mac's own row coming back", () => {
  it("to a Mac restored with less: union, no answer twice, the larger old counts", () => {
    recordAnswer({ classId: "stat", topic: "Mean", right: true, item: "q1", at: T0 });
    recordAnswer({ classId: "stat", topic: "Mean", right: false, item: "q2", at: T0 + 1 });
    const local = mine()[0];
    const cloud = logOf(local.dev, {
      updated: local.updated + 5000,
      // q1 again, one only the cloud has, and one that differs only by item id
      log: [ans(T0, 1, "mean", "q1"), ans(T0 + 2, 1, "mean", "q3"), ans(T0, 1, "mean", "q9")],
      old: { mode: { r: 3, w: 1, last: T0 - DAY } },
    });
    expect(applyStudyRows([row(cloud)])).toBe(1);
    const after = mine()[0];
    expect(after.log.map((a) => a.i).sort()).toEqual(["q1", "q2", "q3", "q9"]);
    expect(after.updated).toBe(local.updated + 5001); // it holds more than the row that came: up again
    expect(counts()).toEqual([["mean", 3, 1], ["mode", 3, 1]]);
    // the same row again adds no answer
    applyStudyRows([row(cloud)]);
    expect(mine()[0].log).toHaveLength(4);
  });

  it("a row that holds everything keeps its own updated time", () => {
    recordAnswer({ classId: "stat", topic: "Mean", right: true, at: T0 });
    const local = mine()[0];
    applyStudyRows([row(logOf(local.dev, { updated: local.updated + 5000, names: local.names, log: [...local.log, ans(T0 + 1, 0)] }))]);
    expect(mine()[0].updated).toBe(local.updated + 5000);
    expect(counts()).toEqual([["mean", 1, 1]]);
  });

  /** This Mac, its file written by hand: what it holds after old answers were rolled into the counts. */
  const holding = (log: Partial<DeviceLog>) => {
    recordAnswer({ classId: "stat", topic: "Seed", right: true, at: T0 });
    const file = path.join(h.dir, "study-v2.json");
    const f = JSON.parse(fs.readFileSync(file, "utf8"));
    f.logs = [logOf(f.dev, { updated: 500, ...log })];
    fs.writeFileSync(file, JSON.stringify(f));
    _resetForTests();
    return f.dev as string;
  };

  it("an older cloud copy does not count rolled up answers twice", () => {
    const dev = holding({ old: { mean: { r: 2, w: 0, last: T0 + 1 } }, log: [ans(T0 + 2, 1)] });
    applyStudyRows([row(logOf(dev, { updated: 400, log: [ans(T0, 1), ans(T0 + 1, 1), ans(T0 + 2, 1), ans(T0, 0, "mode")] }))]);
    expect(counts()).toEqual([["mean", 3, 0], ["mode", 0, 1]]); // another topic's early answer is still new
  });

  it("kept answers the cloud already rolled up are not counted twice", () => {
    const dev = holding({ log: [ans(T0, 1), ans(T0 + 1, 1)] });
    applyStudyRows([row(logOf(dev, { updated: 900, old: { mean: { r: 2, w: 0, last: T0 + 1 } }, log: [ans(T0 + 2, 1)] }))]);
    expect(counts()).toEqual([["mean", 3, 0]]);
  });

  it("the union goes up again at the next sync", async () => {
    recordAnswer({ classId: "stat", topic: "Mean", right: true, at: T0 });
    const local = mine()[0];
    const cloud = row(logOf(local.dev, { updated: local.updated + 5000, log: [ans(T0 + 1, 0)] }));
    (h.db as Row[]).push({ user_id: "u1", kind: "library", item_id: cloud.id, updated: cloud.updated, deleted: false, data: cloud.data });
    await syncNow("test");
    await syncNow("test");
    const up = (h.db as Row[]).find((r) => r.item_id === cloud.id)!;
    expect(up.updated).toBe(local.updated + 5001);
    expect((up.data as DeviceLog).log.map((a) => a.t).sort()).toEqual([T0, T0 + 1]);
  });

  it("old counts: the larger, not the sum", () => {
    fs.writeFileSync(path.join(h.dir, "study-memory.json"), JSON.stringify({ skills: { Mode: { right: 5, wrong: 1, last: T0, classId: "stat" } } }));
    const local = mine()[0];
    applyStudyRows([row(logOf(local.dev, { updated: local.updated + 1000, old: { mode: { r: 3, w: 2, last: T0 - DAY } } }))]);
    expect(counts()).toEqual([["mode", 5, 2]]);
  });

  it("to a new Mac with the same id and nothing else", () => {
    recordAnswer({ classId: "stat", topic: "Mean", right: true, at: T0 });
    const sent = JSON.parse(JSON.stringify(studySyncRows().filter((r) => (r.data as DeviceLog).classId === "stat"))) as SyncRow[];
    const dev = (sent[0].data as DeviceLog).dev;
    at(newDir());
    fs.writeFileSync(path.join(h.dir, "study-v2.json"), JSON.stringify({ v: 2, dev, logs: [] }));
    expect(applyStudyRows(sent)).toBe(1);
    expect(counts()).toEqual([["mean", 1, 0]]);
    recordAnswer({ classId: "stat", topic: "Mean", right: false, at: T0 + 1 });
    expect(counts()).toEqual([["mean", 1, 1]]);
    expect(mine()).toHaveLength(1);
  });

  it("a union past 4,000 answers keeps 4,000 and loses no count", () => {
    recordAnswer({ classId: "stat", topic: "Mean", right: true, at: T0 + 10_000 });
    const local = mine()[0];
    const cloud = logOf(local.dev, { updated: local.updated + 1000, log: Array.from({ length: 4000 }, (_, n) => ans(T0 + n, 1)) });
    applyStudyRows([row(cloud)]);
    expect(mine()[0].log.length).toBeLessThanOrEqual(4000);
    expect(counts()).toEqual([["mean", 4001, 0]]);
  });
});

describe("200 random histories on 3 devices, rows arriving in any order", () => {
  it("all give the states of the whole history", () => {
    let seed = 7;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const keys = ["anova", "constructor", "mean"];
    let same = 0;
    for (let n = 0; n < 200; n++) {
      let t = T0;
      const whole: Answer[] = [];
      const parts: Answer[][] = [[], [], []];
      const len = 1 + Math.floor(rand() * 30);
      for (let a = 0; a < len; a++) {
        t += 1 + Math.floor(rand() ** 3 * 20 * DAY);
        const x = ans(t, rand() < 0.65 ? 1 : 0, keys[Math.floor(rand() * 3)]);
        whole.push(x);
        parts[Math.floor(rand() * 3)].push(x);
      }
      const rows = ["111111111111", OTHER, THIRD].flatMap((dev, k) => [
        row(logOf(dev, { updated: 1, log: parts[k].slice(0, Math.floor(parts[k].length / 2)) })), // an earlier upload
        row(logOf(dev, { updated: 2, log: parts[k] })),
      ]);
      rows.sort(() => rand() - 0.5);
      at(newDir());
      for (const r of rows) applyStudyRows([r]);
      const expected = replay([logOf("111111111111", { log: whole })], NOW);
      expect(expected.reduce((m, s) => m + s.right + s.wrong, 0)).toBe(len);
      expect(topicStates("stat", NOW)).toEqual(expected);
      same++;
    }
    expect(same).toBe(200);
  }, 120_000);
});

describe("the library leaves study rows alone (also an older Milo reading them)", () => {
  it("a study row never becomes a library item, and a deleted one is not remembered", () => {
    const r = row(logOf(OTHER, { log: [ans(T0, 1)] }));
    expect(applyLibraryRows([r])).toBe(0);
    expect(applyLibraryRows([{ id: r.id, updated: r.updated + 1, deleted: true }])).toBe(0);
    expect(librarySyncRows().filter((x) => x.id.startsWith("sm2:"))).toEqual([]);
  });
});

describe("two Macs offline, then syncing", () => {
  it.each(["A first", "B first"])("%s: both end with everything", async (order) => {
    const a = newDir();
    const b = newDir();
    at(a);
    recordAnswer({ classId: "stat", topic: "Mean", right: false, at: T0 });
    recordAnswer({ classId: null, topic: "Mitosis", right: true, at: T0 });
    at(b);
    recordAnswer({ classId: "stat", topic: "Mean", right: true, at: T0 + 60_000 });
    recordAnswer({ classId: "stat", topic: "Mode", right: false, at: T0 + 60_000 });
    const [first, second] = order === "A first" ? [a, b] : [b, a];
    for (const dir of [first, second, first, second]) {
      at(dir);
      await syncNow("test");
    }
    const seen = [a, b].map((dir) => {
      at(dir);
      return { stat: topicStates("stat", NOW), none: topicStates(null, NOW) };
    });
    expect(seen[0]).toEqual(seen[1]);
    expect(seen[0].stat.map((s) => [s.key, s.right, s.wrong])).toEqual([["mean", 1, 1], ["mode", 0, 1]]);
    expect(seen[0].stat[0]).toMatchObject({ stage: 1, missed: false, due: T0 + 60_000 + DAY });
    expect(seen[0].none.map((s) => s.key)).toEqual(["mitosis"]);
    expect((h.db as Row[]).every((r) => r.kind === "library" && r.item_id.startsWith("sm2:"))).toBe(true);
    expect(librarySyncRows()).toEqual([]);
  });

  it("a later answer on one Mac reaches the other", async () => {
    const a = newDir();
    const b = newDir();
    at(a);
    recordAnswer({ classId: "stat", topic: "Mean", right: true });
    await syncNow("test");
    at(b);
    await syncNow("test");
    at(a);
    recordAnswer({ classId: "stat", topic: "Mean", right: false });
    await syncNow("test");
    at(b);
    await syncNow("test");
    expect(counts()).toEqual([["mean", 1, 1]]);
  });
});

// last: startSync leaves its listeners behind
describe("startSync", () => {
  it('syncs a few seconds after an answer, and tells the window "study" only when study rows changed', async () => {
    vi.useFakeTimers();
    try {
      const sent: string[][] = [];
      startSync({ webContents: { send: (_ch: string, changed: string[]) => sent.push(changed) } } as never);
      recordAnswer({ classId: "stat", topic: "Mean", right: true });
      await vi.advanceTimersByTimeAsync(4500); // before the startup sync at 6 s
      expect((h.db as Row[]).filter((r) => r.item_id.startsWith("sm2:")).length).toBeGreaterThan(0);
      expect(sent.at(-1)).not.toContain("study");
      const r = row(logOf(OTHER, { updated: Date.now(), log: [ans(T0, 1)] }));
      (h.db as Row[]).push({ user_id: "u1", kind: "library", item_id: r.id, updated: r.updated, deleted: false, data: r.data });
      await syncNow("test");
      expect(sent.at(-1)).toEqual(["study"]);
      await syncNow("test");
      expect(sent.at(-1)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
