// S2.md "Fixes after review round 1", points 2 and 4 to 8: a page sent in a file's place, readings cut short, files
// over 12 MB, the switch right before the AI call, a removed class, a damaged index. The real kitipc, classFiles,
// study guide and quiz prep; D2L faked at d2l.ts; no network.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  files: new Map<string, Buffer>(),
  stamp: new Map<string, string>(),
  asked: [] as string[],
  onDownload: null as null | (() => void),
  onHomework: null as null | (() => void),
  exams: [] as { material: string; docs: string[] }[],
}));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-r1-"));
const COURSE = { id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" };
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/d2l", async () => ({
  ...((await vi.importActual("../src/main/d2l")) as object),
  courses: async () => [COURSE],
  contentTopics: async () => [...h.files.keys()].map((url) => ({ Title: nameOf(url), Url: url, TypeIdentifier: "File", path: "Chapter 6", LastModifiedDate: h.stamp.get(url) })),
  // as d2l.ts does: null for a file over the limit, and `tooBig` is told
  fileBase64: async (_p: string, url: string, maxBytes = 12e6, tooBig?: () => void) => {
    const f = h.files.get(url);
    if (!f) return null;
    h.asked.push(url);
    h.onDownload?.();
    if (f.length > maxBytes) return tooBig?.(), null;
    return f.toString("base64");
  },
  calendarDue: async () => [],
  d2lGet: async () => [],
  d2lOptional: async () => [],
  assignmentsFor: async () => (h.onHomework?.(), []),
}));
vi.mock("../src/main/exam", async () => ({
  ...((await vi.importActual("../src/main/exam")) as object),
  makeExam: async (_c: string, _k: string, _e: string, _n: number, o: { material: string; docs: string[] }) => (h.exams.push({ material: o.material, docs: [...o.docs] }), { ok: true }),
}));

import { registerKit } from "../src/main/kitipc";
import { classFilesOn, indexClass, loadIndex, saveIndex, setClassFiles } from "../src/main/classFiles";
import { findPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import { guideDeps } from "../src/main/classGuideWire";
import { buildClassGuide } from "../src/main/classGuide";
import { prepQuiz } from "../src/main/quizPrep";

const PORTAL = "https://school.example.invalid/d2l/home";
const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353" };
const CLASSES = [{ ...K, subject: "business", color: "#60a5fa" }, { id: "mark1", name: "Marketing Management", code: "MARK 30153", subject: "business", color: "#34d399" }];
const nameOf = (url: string) => url.split("/").pop()!.replace(/\.\w+$/, "");
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a)) as Promise<any>;

/** Put a file in the class (or a new version of it). */
function put(name: string, data: Buffer | string, stamp = "2027-02-01T00:00:00.000Z") {
  const url = `/content/enforced/1111/${name}`;
  h.files.set(url, Buffer.from(data));
  h.stamp.set(url, stamp);
  return url;
}
const NEWER = "2027-02-10T00:00:00.000Z";
const WORDS = "Inventory notes: FIFO sends the oldest costs to cost of goods sold first.";
async function pdfOf(pages: number, line: (i: number) => string, perPage = 1): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([612, 792]);
    for (let k = 0; k < perPage; k++) p.drawText(line(i), { x: 40, y: 760 - 11 * k, size: 8, font });
  }
  return Buffer.from(await doc.save());
}
async function build() {
  const r = await indexClass(PORTAL, K);
  if (!("index" in r)) throw new Error(`not built: ${JSON.stringify(r)}`);
  return r.index;
}
const entry = (ix: ClassIndex, name: string) => ix.files.find((f) => f.title === name)! as FileEntry & { cut?: { read: number; of: number } };
const text = (f: FileEntry) => f.pieces.map((p) => p.text).join(" ");

beforeAll(() => registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} }));
beforeEach(() => {
  for (const f of ["material-index", "syllabi", "class-files.json", "notes.json"]) fs.rmSync(path.join(h.dir, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: CLASSES, active: K.id }));
  h.files = new Map();
  h.stamp = new Map();
  h.asked = [];
  h.exams = [];
  h.onDownload = h.onHomework = null;
});
afterEach(() => vi.restoreAllMocks());

// ---------- 2. a page sent in the file's place ----------
const html = (title: string, body: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const LOGIN = html("Login - Made Up University", "<h1>Made Up University</h1><p>Please sign in to continue to your courses.</p><form><input type=\"text\" name=\"user\"><input type=\"password\" name=\"pw\"></form>");
const long = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

describe("a web page sent where a file should be is a failed download", () => {
  it("for a pdf, doc, docx, ppt or pptx address: 'failed', the old good words stay, and it is tried again", async () => {
    const pdf = await pdfOf(1, () => WORDS);
    const names = ["a.pdf", "b.doc", "c.docx", "d.ppt", "e.pptx"];
    const urls = names.map((n) => put(n, pdf));
    const first = await build();
    for (const n of ["a", "b", "c", "d", "e"]) expect(entry(first, n).status, n).toBe("ok");
    for (const n of names) put(n, html("Made up notice", "<p>This page is temporarily unavailable, try the course home later.</p>"), NEWER);
    const second = await build();
    for (const n of ["a", "b", "c", "d", "e"]) expect([entry(second, n).status, text(entry(second, n))], n).toEqual(["ok", WORDS]);
    h.asked = [];
    await build();
    expect([...new Set(h.asked)].sort()).toEqual([...urls].sort());
  });

  it("with nothing kept from before, it is said: failed", async () => {
    put("page.pdf", LOGIN);
    put("plain.pptx", "Just some plain text that is not a slide deck at all, sent by mistake.");
    const ix = await build();
    for (const n of ["page", "plain"]) expect([entry(ix, n).why, entry(ix, n).pieces], n).toEqual(["failed", []]);
  });

  it("a page address that answers with a sign-in page: failed, and nothing learned from it", async () => {
    put("form.html", html("Made Up University", `<p>${long(500)}</p><input type="password">`));
    put("title.html", html("Log In", "<p>Use your school account to reach this reading.</p>"));
    put("top.html", html("Made Up University", "<p>Single sign-on is required before this content can be shown.</p>"));
    put("sign.html", html("Made Up University", "<p>Sign in with your network ID to view this page.</p>"));
    const ix = await build();
    for (const n of ["form", "title", "top", "sign"]) expect([entry(ix, n).why, entry(ix, n).pieces], n).toEqual(["failed", []]);
  });

  it("an ordinary page stays a page: long, or without those words, or with them far down", async () => {
    put("long.html", html("Lab steps", `<p>First you log in to the lab computer. ${long(450)}</p>`));
    put("short.html", html("Reading", "<p>Adjusting entries are made at the end of the period.</p>"));
    put("down.html", html("Reading", `<p>${long(60)} and after that you sign in to the practice site.</p>`));
    const ix = await build();
    for (const n of ["long", "short", "down"]) expect(entry(ix, n).status, n).toBe("ok");
  });

  it("an old good page stays when the sign-in ran out", async () => {
    put("reading.html", html("Reading", `<p>${WORDS}</p>`));
    await build();
    put("reading.html", LOGIN, NEWER);
    const ix = await build();
    expect(entry(ix, "reading").status).toBe("ok");
    expect(text(entry(ix, "reading"))).toContain("oldest costs");
  });
});

// ---------- 4. cut short ----------
describe("a reading that was cut short says so", () => {
  const line = (i: number) => `made up study page ${i + 1} explains accrual accounting in plain words`;

  it("by pages: kept, final, and listed as 'only the first 300 of 400 pages'", async () => {
    put("huge.pdf", await pdfOf(400, line));
    const ix = await build();
    expect(entry(ix, "huge")).toMatchObject({ status: "ok", cut: { read: 300, of: 400 } });
    h.asked = [];
    expect(entry(await build(), "huge").cut).toEqual({ read: 300, of: 400 });
    expect(h.asked).toEqual([]);
    const said = JSON.stringify(await call("kit:study-files", K.id));
    expect(said).toContain("only the first 300 of 400 pages");
    expect(said).toContain("huge");
  }, 30000);

  it("by characters: final too", async () => {
    put("dense.pdf", await pdfOf(120, () => "abcdefgh ".repeat(12), 60));
    const ix = await build();
    const cut = entry(ix, "dense").cut!;
    expect(cut.of).toBe(120);
    expect(cut.read).toBeGreaterThan(60);
    expect(cut.read).toBeLessThan(120);
    h.asked = [];
    await build();
    expect(h.asked).toEqual([]);
  }, 30000);

  it("by time: kept, but read again on the next build although D2L says it is the same file", async () => {
    put("slow.pdf", await pdfOf(200, line));
    let now = Date.parse("2027-02-22T18:00:00Z");
    const clock = [vi.spyOn(Date, "now").mockImplementation(() => (now += 250)), vi.spyOn(performance, "now").mockImplementation(() => (now += 250))];
    const first = entry(await build(), "slow");
    clock.forEach((c) => c.mockRestore());
    expect(first.status).toBe("ok");
    expect(first.pieces.length).toBeGreaterThan(0);
    expect(first.cut!.of).toBe(200);
    expect(first.cut!.read).toBeLessThan(200);
    h.asked = [];
    const second = entry(await build(), "slow");
    expect(h.asked).toHaveLength(1);
    expect(second.cut).toBeUndefined();
    expect(second.pieces).toHaveLength(200);
  }, 30000);
});

// ---------- 5. over 12 MB ----------
describe("a file over 12 MB", () => {
  it("is said to be 'big', and remembered by its stamp", async () => {
    put("video-notes.pdf", Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(12.5e6, " ")]));
    const ix = await build();
    expect(entry(ix, "video-notes")).toMatchObject({ status: "unreadable", why: "big", pieces: [] });
    h.asked = [];
    expect(entry(await build(), "video-notes").why).toBe("big");
    expect(h.asked).toEqual([]);
    expect((await call("kit:study-files", K.id)).unreadable).toEqual([{ title: "video-notes", why: "big" }]);
    put("video-notes.pdf", await pdfOf(1, () => WORDS), NEWER);
    expect(entry(await build(), "video-notes").status).toBe("ok");
  });
});

// ---------- 6. the switch, right before the AI ----------
describe("turned off while the files are read: none of them goes to the AI", () => {
  const guide = async () => {
    const deps = await guideDeps(PORTAL, { ...K, subject: "business" }, { notes: () => [], saveNote: () => ({ id: "n1" }), linkNote: () => {} }, () => {});
    let sent: { files: unknown[]; pdfs: unknown[] } | null = null;
    deps.write = async (q) => ((sent = q.material), { ok: true, title: "t", sections: [{ topic: "Chapter 6", points: ["FIFO"] }] });
    deps.google = { connected: () => false, create: async () => ({ url: "", filed: false }) };
    const r = await buildClassGuide("make a study guide for my exam on chapter 6", K, deps);
    if (!r.ok || r.kind !== "built") throw new Error(JSON.stringify(r));
    return { r, sent: sent as unknown as { files: unknown[]; pdfs: unknown[] } };
  };
  const off = () => setClassFiles(K.id, false);

  it.each([["while a file downloads", "onDownload"], ["after the last file, while homework is fetched", "onHomework"]] as const)("study guide, %s", async (_n, when) => {
    put("Ch_6_text.txt", WORDS);
    put("Ch_6_deck.pdf", await pdfOf(1, () => WORDS));
    h[when] = off;
    const { r, sent } = await guide();
    expect(classFilesOn(K.id)).toBe(false);
    expect([sent.files, sent.pdfs]).toEqual([[], []]);
    expect(r.sources).toEqual([]);
    expect(r.say).toContain("Class files are off for Fundamentals of Accounting");
  });

  it("quiz prep", async () => {
    put("Ch_6_text.txt", WORDS);
    put("Ch_6_deck.pdf", await pdfOf(1, () => WORDS));
    const quiz = { name: "Quiz 6", about: "Chapter 6 inventory", minutes: 20, due: null };
    const pages: unknown[] = [];
    await prepQuiz(PORTAL, COURSE, quiz, () => {}, (n, run) => (pages.push(n, h.exams.length), run())); // (the big job begins once the files are there: it is told how many pages go along)
    expect([pages, h.exams.length]).toEqual([[1, 0], 1]);
    expect(h.exams[0].material).toContain("oldest costs"); // on: they are sent
    expect(h.exams[0].docs).toHaveLength(1);
    h.onDownload = off;
    const r = await prepQuiz(PORTAL, COURSE, quiz, () => {});
    expect([h.exams[1].material, h.exams[1].docs, r.used]).toEqual(["", [], []]);
  });
});

// ---------- 7. a removed class ----------
describe("a class that is removed", () => {
  it("has its index file deleted; the others keep theirs", async () => {
    const ix = (classId: string): ClassIndex => ({ v: 1, classId, at: 1, files: [], more: 0 });
    saveIndex(ix(K.id));
    saveIndex(ix("mark1"));
    await call("kit:classes-save", [CLASSES[1]], "mark1");
    expect(loadIndex(K.id)).toBeNull();
    expect(loadIndex("mark1")).not.toBeNull();
    expect(fs.readdirSync(path.join(h.dir, "material-index"))).toHaveLength(1);
  });
});

// ---------- 8. a damaged index ----------
describe("loadIndex drops pieces of a wrong shape", () => {
  it("hands on only sound pieces, and searching them works", () => {
    const good = (n: number) => ({ id: `k#p${n}`, file: "k", where: { kind: "page", n }, text: `sound ledger piece number ${n}` });
    const bad = [null, 7, "words", {}, { ...good(3), text: 12 }, { ...good(4), where: undefined }, { ...good(5), where: { kind: "page", n: "5" } }, { ...good(6), id: undefined }, { ...good(7), where: { kind: "chapter", n: 7 } }];
    const file = { key: "k", title: "Notes", path: "Unit", url: "/k", stamp: "s", at: 1, status: "ok", why: "", source: "d2l", units: [], pieces: [good(1), ...bad, good(2)] };
    saveIndex({ v: 1, classId: K.id, at: 1, more: 0, files: [file] } as unknown as ClassIndex);
    const ix = loadIndex(K.id)!;
    expect(ix.files[0].pieces).toEqual([good(1), good(2)]);
    expect(findPieces(ix, "ledger").map((x) => x.piece.id)).toEqual(["k#p1", "k#p2"]);
  });
});
