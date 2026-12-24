// The saved Exam Map and its channels (spec S3): examMapStore.ts, the switch and class removal, kit:study-map,
// -refresh, -say and kit:study-pieces. The real kitipc and stores; D2L faked at d2l.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({
  root: "",
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  asked: [] as string[],
  signedOut: false,
  files: new Map<string, { title: string; text: string }>(),
  graded: false,
  gradesFail: false,
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
const COURSE = { id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" };
vi.mock("../src/main/d2l", async () => {
  const ask = (what: string) => {
    h.asked.push(what);
    if (h.signedOut) throw new Error("Sign in to D2L");
  };
  const grades = (url: string) => {
    if (h.gradesFail && /grades/.test(url)) throw new Error("500");
    if (/\/grades\/$/.test(url)) return [{ Id: 1, Name: "Exam 1", GradeType: "Numeric", MaxPoints: 100 }];
    if (/myGradeValues/.test(url)) return h.graded ? [{ GradeObjectIdentifier: "1", GradeObjectName: "Exam 1", PointsNumerator: 78, PointsDenominator: 100 }] : [];
    if (/\/quizzes\/$/.test(url)) return { Objects: [] };
    return [];
  };
  return {
    ...((await vi.importActual("../src/main/d2l")) as object),
    courses: async () => (ask("courses"), [COURSE]),
    contentTopics: async () => (ask("topics"), [...h.files].map(([url, f]) => ({ Title: f.title, Url: url, TypeIdentifier: "File", path: "Inventory cost flow", LastModifiedDate: "2027-02-01T00:00:00.000Z" }))),
    fileBase64: async (_p: string, url: string) => (ask("file"), h.files.has(url) ? Buffer.from(h.files.get(url)!.text).toString("base64") : null),
    calendarDue: async () => (ask("calendar"), [{ title: "Exam 1", courseId: 1111, course: "", end: "2027-02-25T15:30:00.000Z", kind: "exam" }, { title: "Exam 2", courseId: 1111, course: "", end: "2027-03-03T15:30:00.000Z", kind: "exam" }]),
    d2lGet: async (_p: string, url: string) => (ask("get"), grades(url)),
    d2lOptional: async (_p: string, url: string) => (ask("get"), grades(url)),
    d2lStatus: async (_p: string, url: string) => (ask("get"), grades(url)),
    myUserId: async () => 1,
    myUserIdQuiet: async () => 1,
    assignmentsFor: async () => [],
  };
});

const PORTAL = "https://school.example.invalid/d2l/home";
const NOW = Date.parse("2027-02-22T18:00:00Z");
const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business" as const, color: "#60a5fa" };
const MARK = { id: "mark1", name: "Marketing Management", code: "MARK 30153", subject: "business" as const, color: "#34d399" };
const SLIDES = "/content/enforced/1111/Zebra_Inventory_Deck.txt";
const SYL = "/content/enforced/1111/Course_Syllabus.txt";

let store: typeof import("../src/main/examMapStore");
let cf: typeof import("../src/main/classFiles");
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a)) as Promise<any>;
const walk = (d: string): string[] => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const mapsOnDisk = () => walk(path.join(h.dir, "exam-map"));
const diskText = () => mapsOnDisk().map((f) => fs.readFileSync(f, "utf8")).join("\n");
const names = (m: any) => m.topics.map((t: any) => t.name);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  h.root = fs.mkdtempSync(path.join(os.tmpdir(), "milo-map-"));
  h.dir = path.join(h.root, "a", "userData");
  fs.mkdirSync(h.dir, { recursive: true });
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [K, MARK], active: MARK.id }));
  h.handlers.clear();
  h.asked = [];
  h.signedOut = false;
  h.graded = true;
  h.gradesFail = false;
  h.files = new Map([
    [SYL, { title: "Course Syllabus", text: "Exam 1 covers journal entries, closing entries.\nExam 2 covers inventory cost flow, merchandising." }],
    [SLIDES, { title: "Zebra Inventory Deck", text: "Inventory cost flow: FIFO sends the oldest costs out first." }],
  ]);
  vi.resetModules();
  const { registerKit } = await import("../src/main/kitipc");
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
  store = await import("../src/main/examMapStore");
  cf = await import("../src/main/classFiles");
});
afterEach(() => vi.useRealTimers());

describe("the store", () => {
  const map = (classId: string): any => ({ v: 1, classId, at: NOW, exam: null, topics: [], ask: "exam", files: [], news: [], newsAt: 0 });
  it("maps and the student's answers are kept, and an id never leaves the folder", () => {
    expect(store.loadMap("acct1")).toBeNull();
    store.saveMap(map("acct1"));
    store.saveSaid("acct1", { date: "2027-03-10" });
    expect(store.loadMap("acct1")).toEqual(map("acct1"));
    expect(store.loadSaid("acct1")).toEqual({ date: "2027-03-10" });
    expect(mapsOnDisk().map((f) => path.basename(f))).toContain("acct1.json");
    fs.writeFileSync(path.join(h.dir, "classes.json"), "sentinel");
    for (const id of ["../../escape", "../classes", "a/b\\c", ".."]) {
      store.saveMap(map(id));
      store.saveSaid(id, { exam: "x" });
      expect(store.loadMap(id)?.classId, id).toBe(id);
    }
    expect(fs.readFileSync(path.join(h.dir, "classes.json"), "utf8")).toBe("sentinel");
    expect(walk(h.root).filter((f) => !f.startsWith(h.dir + path.sep))).toEqual([]);
  });
});

describe("refreshMap", () => {
  it("reads D2L, leaves out the scored exam, saves", async () => {
    const m = await store.refreshMap(PORTAL, K);
    expect(m.exam!.name).toBe("Exam 2");
    expect(names(m)).toEqual(["Inventory cost flow", "Merchandising"]);
    expect(m.topics[0].files.map((f) => f.title)).toEqual(["Zebra Inventory Deck"]);
    expect(store.loadMap(K.id)).toEqual(m);
  });
  it("the grades can't be read: none counts as scored", async () => {
    h.gradesFail = true;
    expect((await store.refreshMap(PORTAL, K)).exam!.name).toBe("Exam 1");
  });
  it("D2L not reachable: the saved map, unchanged, marked offline", async () => {
    const m = await store.refreshMap(PORTAL, K);
    const disk = diskText();
    h.signedOut = true;
    vi.setSystemTime(NOW + 3600e3);
    const r = (await store.refreshMap(PORTAL, K)) as any;
    const { offline, ...rest } = r;
    expect(offline).toBe(true);
    expect(rest).toEqual(m);
    expect(diskText()).toBe(disk);
  });
  it("two at a time are one run", async () => {
    await store.refreshMap(PORTAL, K);
    const count = () => ["topics", "calendar", "get"].map((w) => h.asked.filter((x) => x === w).length);
    h.asked = [];
    vi.setSystemTime(NOW + 6 * 60e3); // past readClasses' 5 minute memory
    await store.refreshMap(PORTAL, K);
    const one = count();
    h.asked = [];
    vi.setSystemTime(NOW + 12 * 60e3);
    const [a, b] = await Promise.all([store.refreshMap(PORTAL, K), store.refreshMap(PORTAL, K)]);
    expect(count()).toEqual(one);
    expect(a).toEqual(b);
  });
  it("files off: the exam and topics, and no file is read", async () => {
    cf.setClassFiles(K.id, false);
    const m = await store.refreshMap(PORTAL, K);
    expect(m.exam!.name).toBe("Exam 2");
    expect(m.topics.map((t) => [t.covered, t.files])).toEqual(m.topics.map(() => [false, []]));
    expect(diskText()).not.toMatch(/zebra/i);
  });
});

describe("the switch and removing a class", () => {
  it("turning class files off takes file names and pieces out of the saved map at once", async () => {
    await store.refreshMap(PORTAL, K);
    expect(diskText()).toMatch(/zebra/i);
    await call("kit:study-files-set", K.id, false);
    expect(diskText()).not.toMatch(/zebra/i);
    const m = store.loadMap(K.id)!;
    expect(names(m)).toEqual(["Inventory cost flow", "Merchandising"]);
    expect(m.topics.map((t) => [t.covered, t.files])).toEqual([[false, []], [false, []]]);
  });
  it("a removed class's map is gone from disk, words and answers with it", async () => {
    await store.refreshMap(PORTAL, K);
    store.saveSaid(K.id, { covers: "zebra accounting" });
    expect(mapsOnDisk()).not.toEqual([]);
    await call("kit:classes-save", [MARK], MARK.id);
    expect(store.loadMap(K.id)).toBeNull();
    expect(store.loadSaid(K.id) ?? {}).toEqual({});
    expect(diskText()).not.toMatch(/zebra|acct1/i);
  });
  it("removing a class deletes its map and its index, and no other's", async () => {
    await store.refreshMap(PORTAL, K);
    store.saveMap({ ...store.loadMap(K.id)!, classId: MARK.id });
    cf.saveIndex({ v: 1, classId: MARK.id, at: NOW, files: [], more: 0 });
    await call("kit:classes-save", [MARK], MARK.id);
    expect([store.loadMap(K.id), cf.loadIndex(K.id)]).toEqual([null, null]);
    expect(store.loadMap(MARK.id)).not.toBeNull();
    expect(cf.loadIndex(MARK.id)).not.toBeNull();
  });
});

describe("the channels", () => {
  it("kit:study-map is from disk: nothing first, then the saved one, and it asks D2L nothing", async () => {
    for (let i = 0; i < 2; i++) expect(await call("kit:study-map", K.id)).toMatchObject({ ok: true, map: null, on: true, first: true });
    expect(h.asked).toEqual([]);
    const r = await call("kit:study-map-refresh", K.id, PORTAL);
    expect(r).toMatchObject({ ok: true, line: "1 of 2 topics have material." });
    expect(r.offline).toBeFalsy();
    h.asked = [];
    expect(await call("kit:study-map", K.id)).toMatchObject({ ok: true, map: r.map, on: true, line: r.line });
    expect(h.asked).toEqual([]);
  });
  it("first use is marked when a refresh really read files, and not before", async () => {
    const first = async () => (await call("kit:study-map", K.id)).first;
    h.signedOut = true;
    await call("kit:study-map-refresh", K.id, PORTAL);
    expect(await first()).toBe(true);
    h.signedOut = false;
    cf.setClassFiles(K.id, false);
    await call("kit:study-map-refresh", K.id, PORTAL);
    expect(await first()).toBe(true);
    cf.setClassFiles(K.id, true);
    await call("kit:study-map-refresh", K.id, PORTAL);
    expect(await first()).toBe(false);
  });
  it("kit:study-map-refresh says offline", async () => {
    const r = await call("kit:study-map-refresh", K.id, PORTAL);
    h.signedOut = true;
    expect(await call("kit:study-map-refresh", K.id, PORTAL)).toMatchObject({ ok: true, offline: true, map: { topics: r.map.topics } });
  });
  it("kit:study-map-say keeps the answer and makes the map again without D2L", async () => {
    await call("kit:study-map-refresh", K.id, PORTAL);
    h.asked = [];
    const r = await call("kit:study-map-say", K.id, { date: "2027-03-10", covers: "bonds payable, notes payable" });
    expect(r.ok).toBe(true);
    expect(r.map.exam.dateFrom).toBe("student");
    expect(names(r.map)).toEqual(["Bonds payable", "Notes payable"]);
    expect(r.line).toBe("0 of 2 topics have material.");
    expect(h.asked).toEqual([]);
    expect(store.loadSaid(K.id)).toMatchObject({ date: "2027-03-10", covers: "bonds payable, notes payable" });
    expect(names((await call("kit:study-map-refresh", K.id, PORTAL)).map)).toEqual(["Bonds payable", "Notes payable"]);
    const skipped = await call("kit:study-map-say", K.id, { skip: [r.map.topics[0].key] });
    expect(names(skipped.map)).toEqual(["Notes payable"]);
  });
  it("a bad answer is refused and not kept", async () => {
    for (const bad of [{ covers: "x".repeat(301) }, { exam: 7 }, { date: "March 10" }, { date: "2027-02-21" }, { date: "2027-13-40" }, { skip: "all" }, null]) {
      expect(await call("kit:study-map-say", K.id, bad), JSON.stringify(bad)).toMatchObject({ ok: false });
    }
    expect(store.loadSaid(K.id) ?? {}).toEqual({});
    expect(await call("kit:study-map-say", K.id, { date: "2027-02-22" })).toMatchObject({ ok: true }); // today counts
  });
  it("kit:study-pieces gives the words of whole pieces, at most 12,000 characters", async () => {
    const piece = (n: number) => ({ id: `/a.txt#p${n}`, file: "/a.txt", where: { kind: "part" as const, n }, text: `start${n} ${"word ".repeat(300)}end${n}` });
    const pieces = Array.from({ length: 12 }, (_, i) => piece(i + 1));
    cf.saveIndex({ v: 1, classId: K.id, at: NOW, more: 0, files: [{ key: "/a.txt", title: "A", path: "", url: "/a.txt", stamp: "s", at: NOW, status: "ok", why: "", pieces, units: [], source: "d2l" }] });
    const r = await call("kit:study-pieces", K.id, ["/a.txt#p2", "nope#p1", ...pieces.map((p) => p.id)]);
    expect(r.ok).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(12000);
    expect(r.text.length).toBeGreaterThan(9000);
    for (let n = 1; n <= 12; n++) expect(r.text.includes(`start${n} `), `piece ${n} is whole`).toBe(new RegExp(`\\bend${n}\\b`).test(r.text));
    cf.setClassFiles(K.id, false);
    expect((await call("kit:study-pieces", K.id, ["/a.txt#p1"])).text ?? "").toBe("");
  });
  it("a class that is not the student's is refused and nothing is read or kept", async () => {
    for (const bad of ["nope", "../classes", "", null]) {
      for (const [ch, args] of [["kit:study-map", []], ["kit:study-map-refresh", [PORTAL]], ["kit:study-map-say", [{ date: "2027-03-10" }]], ["kit:study-pieces", [["a#p1"]]]] as const) {
        expect(await call(ch, bad, ...args), `${ch} ${bad}`).toMatchObject({ ok: false });
      }
    }
    expect([h.asked, mapsOnDisk()]).toEqual([[], []]);
  });
  it("the registry: the study tool owns the channels and has the step build_exam_map after index_materials", async () => {
    const { toolById, toolForChannel } = await import("../src/main/toolRegistry");
    const study = toolById("study")!;
    for (const c of ["kit:study-map", "kit:study-map-refresh", "kit:study-map-say", "kit:study-file-add", "kit:study-file-remove", "kit:study-pieces"]) expect(toolForChannel(c), c).toBe(study);
    const steps = study.steps.map((s) => s.name);
    expect(steps[steps.indexOf("index_materials") + 1]).toBe("build_exam_map");
    expect(study.steps).toContainEqual({ name: "build_exam_map", writes: "none", needs: "none" });
  });
});
