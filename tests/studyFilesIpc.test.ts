// The three study-files channels and the registry step (spec S2): kit:study-files, kit:study-files-set,
// kit:study-index (+ kit:study-index-progress). The real kitipc and classFiles, D2L faked at d2l.ts.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  asked: [] as string[],
  downloads: [] as string[],
  files: new Map<string, string>(),
}));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-sfi-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/d2l", async () => ({
  ...((await vi.importActual("../src/main/d2l")) as object),
  courses: async () => (h.asked.push("courses"), [{ id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" }]),
  contentTopics: async () => (h.asked.push("topics"), [...h.files.keys()].map((url) => ({ Title: url.split("/").pop()!.replace(/\.\w+$/, ""), Url: url, TypeIdentifier: "File", path: "Unit", LastModifiedDate: "2027-02-01T00:00:00.000Z" }))),
  fileBase64: async (_p: string, url: string) => {
    const f = h.files.get(url);
    if (f === undefined) return null;
    h.downloads.push(url);
    return Buffer.from(f).toString("base64");
  },
}));

import { registerKit } from "../src/main/kitipc";
import { toolById, toolForChannel } from "../src/main/toolRegistry";

const PORTAL = "https://school.example.invalid/d2l/home";
const ACCT = "acct1";
const MARK = "mark1";
const sent: { ch: string; data: any }[] = [];
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: (c: string, data: unknown) => void sent.push({ ch: c, data }) } }, ...a)) as Promise<any>;
const count = (files: unknown) => (Array.isArray(files) ? files.length : (files as number));
const stored = () => (fs.existsSync(path.join(h.dir, "material-index")) ? fs.readdirSync(path.join(h.dir, "material-index")) : []);

beforeAll(() => registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} }));
beforeEach(() => {
  fs.rmSync(path.join(h.dir, "material-index"), { recursive: true, force: true });
  fs.rmSync(path.join(h.dir, "class-files.json"), { force: true });
  fs.writeFileSync(
    path.join(h.dir, "classes.json"),
    JSON.stringify({ classes: [{ id: ACCT, name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business", color: "#60a5fa" }, { id: MARK, name: "Marketing Management", code: "MARK 30153", subject: "business", color: "#34d399" }], active: MARK }),
  );
  h.files = new Map([
    ["/content/enforced/1111/Ledger.txt", "The ledger reading: every account and its running balance is listed here."],
    ["/content/enforced/1111/Picture.png", "\x89PNG made up bytes that are not words"],
  ]);
  h.asked = [];
  h.downloads = [];
  sent.length = 0;
});

describe("kit:study-files", () => {
  it("before anything: on, first use not yet, no files; reading it does not use up the first time", async () => {
    for (let i = 0; i < 2; i++) {
      const r = await call("kit:study-files", ACCT);
      expect([r.on, r.first, count(r.files), r.unreadable]).toEqual([true, true, 0, []]);
    }
  });

  it("kit:study-index reads the class (the one asked for, not the open tab), sends progress, marks first use", async () => {
    const r = await call("kit:study-index", ACCT, PORTAL);
    expect(r.ok).not.toBe(false);
    expect(r.off).toBeUndefined();
    expect(r.offline).toBeUndefined();
    expect(stored()).toEqual([`${ACCT}.json`]);
    const progress = sent.filter((s) => s.ch === "kit:study-index-progress").map((s) => s.data);
    expect(progress.length).toBeGreaterThanOrEqual(1);
    expect(progress.every((p) => p.classId === ACCT)).toBe(true);
    expect(progress.at(-1).done).toBe(progress.at(-1).total);
    const f = await call("kit:study-files", ACCT);
    expect([f.on, f.first, count(f.files)]).toEqual([true, false, 2]);
    expect(f.at).toBeGreaterThan(0);
    expect(f.unreadable.map((u: { title: string; why: string }) => [u.title, u.why])).toEqual([["Picture", "kind"]]);
    expect((await call("kit:study-files", MARK)).first).toBe(true);
  });

  it("no portal: offline", async () => {
    expect(await call("kit:study-index", ACCT, "")).toMatchObject({ offline: true });
    expect(stored()).toEqual([]);
  });

  it("the switch: off deletes what was kept and stops reading; on reads again", async () => {
    await call("kit:study-index", ACCT, PORTAL);
    await call("kit:study-files-set", ACCT, false);
    expect(stored()).toEqual([]);
    const f = await call("kit:study-files", ACCT);
    expect([f.on, count(f.files), f.unreadable]).toEqual([false, 0, []]);
    h.downloads = [];
    expect(await call("kit:study-index", ACCT, PORTAL)).toMatchObject({ off: true });
    expect(h.downloads).toEqual([]);
    await call("kit:study-files-set", ACCT, true);
    await call("kit:study-index", ACCT, PORTAL);
    expect(h.downloads.length).toBeGreaterThan(0);
  });

  it("a class that is not the student's is refused and nothing is read", async () => {
    for (const bad of ["nope", "../classes", "", null]) {
      for (const [ch, args] of [["kit:study-files", []], ["kit:study-files-set", [false]], ["kit:study-index", [PORTAL]]] as const) {
        expect(await call(ch, bad, ...args), `${ch} ${bad}`).toMatchObject({ ok: false });
      }
    }
    expect([h.asked, h.downloads, stored()]).toEqual([[], [], []]);
    const file = path.join(h.dir, "class-files.json");
    if (fs.existsSync(file)) expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ off: [], told: [] });
  });
});

describe("the registry", () => {
  it("the study tool owns the three channels and has the step index_materials (writes none, needs none)", () => {
    const study = toolById("study")!;
    for (const c of ["kit:study-files", "kit:study-files-set", "kit:study-index"]) {
      expect(study.run.channels).toContain(c);
      expect(toolForChannel(c)).toBe(study);
    }
    expect(study.steps).toContainEqual({ name: "index_materials", writes: "none", needs: "none" });
  });
});
