// classFiles.ts (spec S2): the per class switch "Use my class files for studying", the kept index on disk, the real
// indexClass, and what "off" also means for the study guide and the quiz prep. D2L is faked at d2l.ts; no network.
import { beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({
  root: "",
  dir: "",
  topics: [] as { Title: string; Url: string; TypeIdentifier: string; path: string; LastModifiedDate?: string }[],
  files: new Map<string, string>(),
  downloads: [] as string[],
  calls: 0, // every file read asked of D2L, found or not
  onDownload: null as null | ((url: string) => void),
  signedOut: false,
  noCourse: false,
  calendar: [] as { courseId: number; title: string; end: string; kind: string }[],
  exams: [] as { material: string; docs: string[] }[],
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }) };
});
const COURSE = { id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" };
vi.mock("../src/main/d2l", async () => ({
  ...((await vi.importActual("../src/main/d2l")) as object),
  courses: async () => {
    if (h.signedOut) throw new Error("Sign in to D2L");
    return h.noCourse ? [] : [COURSE];
  },
  contentTopics: async () => {
    if (h.signedOut) throw new Error("Sign in to D2L");
    return h.topics.map((t) => ({ ...t }));
  },
  fileBase64: async (_portal: string, url: string) => {
    h.calls++;
    const f = h.files.get(url);
    if (f === undefined) return null;
    h.downloads.push(url);
    h.onDownload?.(url);
    return Buffer.from(f).toString("base64");
  },
  calendarDue: async () => h.calendar,
  d2lGet: async () => [],
  d2lOptional: async () => [],
  assignmentsFor: async () => [],
}));
vi.mock("../src/main/exam", async () => ({
  ...((await vi.importActual("../src/main/exam")) as object),
  makeExam: async (_c: string, _k: string, _e: string, _n: number, o: { material: string; docs: string[] }) => {
    h.exams.push(o);
    return { ok: true };
  },
}));

const PORTAL = "https://school.example.invalid/d2l/home";
const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353" };
const NOW = Date.parse("2027-02-22T18:00:00Z");
let cf: typeof import("../src/main/classFiles");

function add(title: string, text: string, p = "Chapter 6") {
  const url = `/content/enforced/1111/${title.replace(/ /g, "_")}.txt`;
  h.topics.push({ Title: title, Url: url, TypeIdentifier: "File", path: p, LastModifiedDate: "2027-02-01T00:00:00.000Z" });
  h.files.set(url, text);
  return url;
}
const slides = () => add("Ch 6 Slides", "Inventory slides: FIFO sends the oldest costs to cost of goods sold first.");
const notes6 = () => add("Ch 6 Notes", "Inventory notes: weighted average divides total cost by total units on hand.");
const syllabus = () => add("Course Syllabus", "Exam 2 covers Chapters 6 to 8 of the textbook.", "Start Here");

const walk = (d: string): string[] => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const kept = () => walk(path.join(h.dir, "material-index"));
const ix = (classId: string) => ({ v: 1 as const, classId, at: NOW, files: [], more: 0 });

beforeEach(async () => {
  h.root = fs.mkdtempSync(path.join(os.tmpdir(), "milo-cf-"));
  h.dir = path.join(h.root, "a", "userData");
  fs.mkdirSync(h.dir, { recursive: true });
  h.topics = [];
  h.files = new Map();
  h.downloads = [];
  h.exams = [];
  h.onDownload = null;
  h.signedOut = false;
  h.noCourse = false;
  h.calendar = [{ courseId: 1111, title: "Exam 2", end: new Date(NOW + 5 * 86400e3).toISOString(), kind: "exam" }];
  vi.resetModules();
  cf = await import("../src/main/classFiles");
});

describe("the switch", () => {
  it("on by default, and for no class", () => {
    expect([cf.classFilesOn("acct1"), cf.classFilesOn(null)]).toEqual([true, true]);
  });

  it("off and on again, kept on disk", async () => {
    cf.setClassFiles("acct1", false);
    expect([cf.classFilesOn("acct1"), cf.classFilesOn("other")]).toEqual([false, true]);
    expect(JSON.parse(fs.readFileSync(path.join(h.dir, "class-files.json"), "utf8")).off).toEqual(["acct1"]);
    vi.resetModules();
    const again = await import("../src/main/classFiles");
    expect(again.classFilesOn("acct1")).toBe(false);
    again.setClassFiles("acct1", true);
    expect(again.classFilesOn("acct1")).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(h.dir, "class-files.json"), "utf8")).off).toEqual([]);
  });

  it("off deletes that class's index at once, and no other", () => {
    cf.saveIndex(ix("acct1"));
    cf.saveIndex(ix("mark1"));
    cf.setClassFiles("acct1", false);
    expect(cf.loadIndex("acct1")).toBeNull();
    expect(cf.loadIndex("mark1")).toEqual(ix("mark1"));
    expect(kept()).toHaveLength(1);
  });

  it("first use: once per class, remembered on disk", async () => {
    expect([cf.firstUse("acct1"), cf.firstUse("acct1"), cf.firstUse("mark1")]).toEqual([true, false, true]);
    vi.resetModules();
    const again = await import("../src/main/classFiles");
    expect(again.firstUse("acct1")).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(h.dir, "class-files.json"), "utf8")).told).toEqual(["acct1", "mark1"]);
  });
});

describe("the store", () => {
  it("one file per class in material-index, replaced whole (a new file renamed over the old one)", () => {
    expect(cf.loadIndex("acct1")).toBeNull();
    cf.saveIndex(ix("acct1"));
    const [file] = kept();
    expect(path.basename(file)).toBe("acct1.json");
    const before = fs.statSync(file).ino;
    cf.saveIndex({ ...ix("acct1"), at: NOW + 1 });
    expect(kept()).toEqual([file]);
    expect(fs.statSync(file).ino).not.toBe(before);
    expect(cf.loadIndex("acct1")?.at).toBe(NOW + 1);
  });

  it("an id can never leave the folder", () => {
    fs.writeFileSync(path.join(h.dir, "classes.json"), "sentinel");
    const bad = ["../../escape", "a/b\\c", "..", "../classes"];
    for (const id of bad) {
      cf.saveIndex(ix(id));
      expect(cf.loadIndex(id)?.classId, id).toBe(id);
    }
    const inside = path.join(h.dir, "material-index") + path.sep;
    expect(walk(h.root).filter((f) => !f.startsWith(inside))).toEqual([path.join(h.dir, "classes.json")]);
    for (const id of bad) cf.setClassFiles(id, false);
    expect(fs.readFileSync(path.join(h.dir, "classes.json"), "utf8")).toBe("sentinel");
    expect(kept()).toEqual([]);
  });

  it("a file that can't be read, or another version, is none", () => {
    cf.saveIndex(ix("acct1"));
    const [file] = kept();
    fs.writeFileSync(file, "{ half a fi");
    expect(cf.loadIndex("acct1")).toBeNull();
    fs.writeFileSync(file, JSON.stringify({ ...ix("acct1"), v: 2 }));
    expect(cf.loadIndex("acct1")).toBeNull();
  });
});

describe("indexClass", () => {
  const run = async (portal = PORTAL, o?: { progress?: (d: number, t: number) => void }) => cf.indexClass(portal, K, o);
  const built = async () => {
    const r = await run();
    if (!("index" in r)) throw new Error(`not built: ${JSON.stringify(r)}`);
    return r;
  };

  it("reads the course's files and syllabus, keeps the index, says progress; the next time it downloads nothing", async () => {
    slides();
    notes6();
    syllabus();
    const seen: [number, number][] = [];
    const r = await run(PORTAL, { progress: (d, t) => void seen.push([d, t]) });
    if (!("index" in r)) throw new Error("not built");
    expect(r.index.classId).toBe("acct1");
    expect(r.index.files.filter((f) => f.source === "d2l").map((f) => [f.title, f.status])).toEqual([["Ch 6 Slides", "ok"], ["Ch 6 Notes", "ok"]]);
    expect(r.index.files.find((f) => f.source === "syllabus")?.pieces[0].text).toContain("Exam 2 covers Chapters 6 to 8");
    expect(cf.loadIndex("acct1")?.files).toHaveLength(r.index.files.length);
    expect(seen.length).toBeGreaterThanOrEqual(1);
    expect(seen.at(-1)![0]).toBe(seen.at(-1)![1]);
    h.downloads = [];
    await built();
    expect(h.downloads).toEqual([]);
    const url = add("Ch 7 Slides", "Cash slides: add deposits in transit to the bank balance.");
    await built();
    expect(h.downloads).toEqual([url]);
  });

  // The signature has no store, so the notes are the app's own. PROPOSED RULE: notes.json, this class's notes, never
  // Milo's earlier guides (as the study guide does today).
  it("the student's saved notes for this class are entries; Milo's own guides and other classes' are not", async () => {
    slides();
    const note = (id: string, course: string, kind?: string) => ({ id, title: `Note ${id}`, course, body: "FIFO keeps the oldest costs moving out first.", created: 1, updated: 2, ...(kind ? { kind } : {}) });
    fs.writeFileSync(path.join(h.dir, "notes.json"), JSON.stringify([note("mine", K.name), note("guide", K.name, "guide"), note("other", "Marketing Management")]));
    const r = await built();
    expect(r.index.files.filter((f) => f.source === "note").map((f) => f.key)).toEqual(["note:mine"]);
  });

  it("no syllabus anywhere: remembered, so the next build asks D2L for no file at all", async () => {
    slides();
    const r = await built();
    expect(r.index.files.filter((f) => f.source === "syllabus")).toEqual([]);
    h.calls = 0;
    await built();
    expect(h.calls).toBe(0);
  });

  it("off: { off: true }, nothing downloaded, nothing kept", async () => {
    slides();
    cf.setClassFiles("acct1", false);
    expect(await run()).toEqual({ off: true });
    expect(h.downloads).toEqual([]);
    expect(kept()).toEqual([]);
  });

  it("turned off half way: the build stops and no index file is left behind", async () => {
    for (let i = 1; i <= 8; i++) add(`Reading ${i}`, `Reading number ${i} is about the ledger and the journal.`);
    h.onDownload = () => cf.setClassFiles("acct1", false);
    await run();
    expect(h.downloads.length).toBeLessThanOrEqual(2);
    expect(kept()).toEqual([]);
    expect(cf.loadIndex("acct1")).toBeNull();
  });

  it("no portal, no matching course or signed out: offline, and nothing is deleted", async () => {
    slides();
    await built();
    const file = fs.readFileSync(kept()[0], "utf8");
    expect(await run("")).toEqual({ offline: true });
    h.noCourse = true;
    vi.resetModules();
    cf = await import("../src/main/classFiles");
    expect(await run()).toEqual({ offline: true });
    h.noCourse = false;
    h.signedOut = true;
    const r = await run();
    expect("offline" in r || ("reached" in r && r.reached === false), JSON.stringify(r)).toBe(true);
    expect(fs.readFileSync(kept()[0], "utf8")).toBe(file);
  });
});

describe("off also counts for what exists today", () => {
  const guide = async (ask: string, noteList: { title: string; body: string }[] = []) => {
    const { guideDeps } = await import("../src/main/classGuideWire");
    const { buildClassGuide } = await import("../src/main/classGuide");
    const deps = await guideDeps(PORTAL, { ...K, subject: "business" }, { notes: () => noteList, saveNote: () => ({ id: "n1" }), linkNote: () => {} }, () => {});
    deps.now = () => NOW;
    deps.write = async () => ({ ok: true, title: "Exam 2", sections: [{ topic: "Chapter 6", points: ["FIFO"] }] });
    deps.google = { connected: () => false, create: async () => ({ url: "", filed: false }) };
    const r = await buildClassGuide(ask, K, deps);
    if (!r.ok || r.kind !== "built") throw new Error(JSON.stringify(r));
    return { r, deps };
  };
  const ASK = "make a study guide for my exam on chapters 6 to 8";

  it("on: the guide reads the class files", async () => {
    slides();
    const { r } = await guide(ASK);
    expect(r.say).toContain("I built it from 1 class file.");
    expect(h.downloads).toHaveLength(1);
  });

  it("off: no course files for the guide; the syllabus and calendar stay, and it says why", async () => {
    const s = slides();
    syllabus();
    cf.setClassFiles("acct1", false);
    const { r, deps } = await guide(ASK);
    expect(await deps.topics()).toEqual([]);
    expect(await deps.readTopic(h.topics[0])).toBeNull();
    expect(h.downloads).not.toContain(s);
    expect((await deps.calendar()).map((e) => e.title)).toEqual(["Exam 2"]);
    expect(r.say).toContain("Class files are off for Fundamentals of Accounting, so this one is from your syllabus.");
    expect(r.say).not.toContain("couldn't find");
    expect(r.sources).toHaveLength(1);
  });

  it("off, with only saved notes, or with nothing", async () => {
    slides();
    cf.setClassFiles("acct1", false);
    const noted = await guide(ASK, [{ title: "Chapter 6 notes", body: "FIFO puts the oldest costs first." }]);
    expect(noted.r.say).toContain("Class files are off for Fundamentals of Accounting, so this one is from your saved notes.");
    const none = await guide(ASK);
    expect(none.r.say).toContain("Class files are off for Fundamentals of Accounting, so this one is from general textbook topics");
  });

  it("the quiz prep uses no course files either", async () => {
    slides();
    fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [{ ...K, subject: "business", color: "#60a5fa" }], active: K.id }));
    const { prepQuiz } = await import("../src/main/quizPrep");
    const quiz = { name: "Quiz 6", about: "Chapter 6 inventory", minutes: 20, due: null };
    await prepQuiz(PORTAL, COURSE, quiz, () => {});
    expect(h.downloads).toHaveLength(1); // on: it reads the slides
    expect(h.exams[0].material).toContain("oldest costs");
    h.downloads = [];
    cf.setClassFiles("acct1", false);
    const r = await prepQuiz(PORTAL, COURSE, quiz, () => {});
    expect(h.downloads).toEqual([]);
    expect([h.exams[1].material, h.exams[1].docs, r.used]).toEqual(["", [], []]);
  });
});
