// S2.md "Fixes after review round 2", points 3, 4 and 6: three readings for a file whose time runs out, other pages sent
// in a file's place, and the kept files of classes that are gone. The real classFiles, material index and file reading;
// D2L faked at d2l.ts; no network.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
  /** Readings run out of time, after this many pages. Null: they don't. */
  slow: null as null | number,
}));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-r2-"));
const COURSE = { id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" };
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/d2l", async () => ({
  ...((await vi.importActual("../src/main/d2l")) as object),
  courses: async () => [COURSE],
  contentTopics: async () => [...h.files.keys()].map((url) => ({ Title: nameOf(url), Url: url, TypeIdentifier: "File", path: "Chapter 6", LastModifiedDate: h.stamp.get(url) })),
  fileBase64: async (_p: string, url: string) => (h.asked.push(url), h.files.get(url)?.toString("base64") ?? null),
  calendarDue: async () => [],
  d2lGet: async () => [],
  d2lOptional: async () => [],
  assignmentsFor: async () => [],
}));
// the real reader; when h.slow is set it answers as a reading that was ended by its time
vi.mock("../src/main/pdfText", async () => {
  const real = (await vi.importActual("../src/main/pdfText")) as typeof import("../src/main/pdfText");
  return {
    ...real,
    pdfPages: async (...a: Parameters<typeof real.pdfPages>) => {
      const r = await real.pdfPages(...a);
      if (h.slow === null) return r;
      const pages = r.pages.slice(0, h.slow);
      return { pages, total: r.total, why: pages.length ? ("" as const) : ("broken" as const), cut: { by: "time" as const, read: pages.length } };
    },
  };
});

import { registerKit } from "../src/main/kitipc";
import { indexClass, loadIndex, saveIndex } from "../src/main/classFiles";
import { saveClasses, type Klass } from "../src/main/classes";
import type { ClassIndex, FileEntry } from "../src/main/materialIndex";

const PORTAL = "https://school.example.invalid/d2l/home";
const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353" };
const CLASSES = [{ ...K, subject: "business", color: "#60a5fa" }, { id: "mark1", name: "Marketing Management", code: "MARK 30153", subject: "business", color: "#34d399" }] as Klass[];
const nameOf = (url: string) => url.split("/").pop()!.replace(/\.\w+$/, "");
const register = () => registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });

function put(name: string, data: Buffer | string, stamp = "2027-02-01T00:00:00.000Z") {
  const url = `/content/enforced/1111/${name}`;
  h.files.set(url, typeof data === "string" ? Buffer.from(data) : data);
  h.stamp.set(url, stamp);
  return url;
}
const NEWER = "2027-02-10T00:00:00.000Z";
const NEWEST = "2027-02-12T00:00:00.000Z";
const WORDS = "Inventory notes: FIFO sends the oldest costs to cost of goods sold first, while LIFO sends the newest costs there.";
async function pdfOf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) doc.addPage([612, 792]).drawText(`made up study page ${i + 1} explains accrual accounting in plain words`, { x: 40, y: 700, size: 10, font });
  return Buffer.from(await doc.save());
}
async function build() {
  const r = await indexClass(PORTAL, K);
  if (!("index" in r)) throw new Error(`not built: ${JSON.stringify(r)}`);
  return r.index;
}
const entry = (ix: ClassIndex, name: string) => ix.files.find((f) => f.title === name)! as FileEntry;
const text = (f: FileEntry) => f.pieces.map((p) => p.text).join(" ");
/** Build, and say whether the file was downloaded again. */
async function rebuilt() {
  h.asked = [];
  const ix = await build();
  return { ix, asked: h.asked.length };
}

beforeAll(register);
beforeEach(() => {
  for (const f of ["material-index", "syllabi", "class-files.json", "notes.json"]) fs.rmSync(path.join(h.dir, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: CLASSES, active: K.id }));
  h.files = new Map();
  h.stamp = new Map();
  h.asked = [];
  h.slow = null;
});

// ---------- 3. three readings ----------
describe("a reading that runs out of time is tried twice more, then it is final", () => {
  it.each([["with some pages kept", 2], ["with nothing at all", 0]] as const)("%s", async (_n, pages) => {
    put("slow.pdf", await pdfOf(5));
    h.slow = pages;
    const asked = [];
    // (the first build also looks for a syllabus, which downloads it again: only "read or not" is counted)
    for (let i = 0; i < 6; i++) asked.push(Math.min(1, (await rebuilt()).asked));
    expect(asked).toEqual([1, 1, 1, 0, 0, 0]);
    const e = entry(await build(), "slow");
    expect(e.pieces.length).toBe(pages);
    expect(e.status).toBe(pages ? "ok" : "unreadable");
  });

  it("the second try may get it all: then nothing is read again", async () => {
    put("slow.pdf", await pdfOf(5));
    h.slow = 2;
    await build();
    h.slow = null;
    const second = await rebuilt();
    expect([second.asked, entry(second.ix, "slow").pieces.length, entry(second.ix, "slow").cut]).toEqual([1, 5, undefined]);
    expect((await rebuilt()).asked).toBe(0);
  });

  it("a new version of the file gets its own three", async () => {
    put("slow.pdf", await pdfOf(5));
    h.slow = 2;
    for (let i = 0; i < 4; i++) await build();
    put("slow.pdf", await pdfOf(6), NEWER);
    const asked = [];
    for (let i = 0; i < 5; i++) asked.push(Math.min(1, (await rebuilt()).asked));
    expect(asked).toEqual([1, 1, 1, 0, 0]);
  });

  it("also counted when an earlier version's words are what is kept", async () => {
    put("slow.pdf", await pdfOf(5));
    await build();
    put("slow.pdf", await pdfOf(6), NEWER);
    h.slow = 0;
    const asked = [];
    for (let i = 0; i < 5; i++) asked.push(Math.min(1, (await rebuilt()).asked));
    expect(asked).toEqual([1, 1, 1, 0, 0]);
    expect(entry(await build(), "slow").pieces).toHaveLength(5);
  });
});

// ---------- 4. another page in the file's place ----------
const html = (body: string, head = "") => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Made Up University</title>${head}</head><body>${body}</body></html>`;
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
const REDIRECT = '<script>window.location.replace("https://id.example.invalid/start");</script>';

const GONE: [string, string][] = [
  ["only a script that sends the browser on", html(REDIRECT)],
  ["a script that sets location.href, with a short notice", html('<p>Redirecting, please wait.</p><script>window.location.href = "https://id.example.invalid/";</script>')],
  ["a meta refresh", html("<p>One moment.</p>", '<meta http-equiv="refresh" content="0; url=https://id.example.invalid/">')],
  ["'session has expired'", html("<h1>Notice</h1><p>Your session has expired. Return to the portal and start again.</p>")],
  ["'authentication required'", html("<h1>Authentication Required</h1><p>This resource is protected.</p>")],
  ["'log in to continue'", html(`<p>${words(40)}</p><p>Please log in to continue.</p>`)],
  ["'sign in to continue'", html(`<p>${words(40)}</p><p>Please sign in to continue.</p>`)],
  ["'NetID' on a short page", html(`<p>${words(40)}</p><p>Enter your NetID and passphrase.</p>`)],
  ["'NetID' with a password field", html(`<p>${words(300)}</p><p>NetID</p><input type="password">`)],
];

describe("a page address answered by a sign-in page: failed", () => {
  it.each(GONE)("%s", async (_n, page) => {
    put("reading.html", page);
    const ix = await build();
    expect([entry(ix, "reading").why, entry(ix, "reading").pieces]).toEqual(["failed", []]);
  });

  it.each(GONE)("an old good page stays: %s", async (_n, page) => {
    put("reading.html", html(`<p>${WORDS}</p>`));
    await build();
    put("reading.html", page, NEWER);
    expect(text(entry(await build(), "reading"))).toContain("oldest costs");
    expect((await rebuilt()).asked).toBe(1); // tried again
  });

  it("an ordinary page stays a page", async () => {
    put("script.html", html(`<p>${WORDS}</p><script>var shown = 1;</script>`));
    put("long.html", html(`<p>Your session has expired is the message the lab computer shows. ${words(250)}</p>`));
    put("netid.html", html(`<p>Your NetID is printed on your student card. ${words(250)}</p>`));
    put("moves.html", html(`<p>${words(120)}</p><script>location.href = "#top";</script>`));
    const ix = await build();
    for (const n of ["script", "long", "netid", "moves"]) expect(entry(ix, n).status, n).toBe("ok");
  });
});

describe("a document address must hold a document", () => {
  const NOT: [string, string][] = [
    ["only a script", html(REDIRECT)],
    ["no words at all", "<!DOCTYPE html><html><head></head><body></body></html>"],
    ["nothing but a script tag, no doctype", "<script>document.forms[0].submit()</script>"],
    ["'session has expired'", html("<p>Your session has expired.</p>")],
    ["an ordinary looking notice", html(`<p>${words(80)}</p>`)],
    ["loose bytes", "\x01\x02\x03 not a document of any kind"],
    ["no bytes", ""],
  ];
  it.each(NOT)("%s: failed for pdf, doc, docx, ppt and pptx", async (_n, data) => {
    for (const x of ["pdf", "doc", "docx", "ppt", "pptx"]) put(`f-${x}.${x}`, data);
    const ix = await build();
    for (const x of ["pdf", "doc", "docx", "ppt", "pptx"]) expect([entry(ix, `f-${x}`).why, entry(ix, `f-${x}`).pieces], x).toEqual(["failed", []]);
  });

  it("an old Word or PowerPoint file is 'kind', and a PDF under another ending is read", async () => {
    const old = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(2000)]);
    put("old.doc", old);
    put("slides.ppt", old);
    put("really.docx", await pdfOf(1));
    const ix = await build();
    expect([entry(ix, "old").why, entry(ix, "slides").why]).toEqual(["kind", "kind"]);
    expect(entry(ix, "really").status).toBe("ok");
  });
});

describe("a good file that comes back as a door: failed, the old words stay", () => {
  const GOOD = `<p>${WORDS} ${words(420)}</p>`;
  const other = (n: number) => Array.from({ length: n }, (_, i) => `gate${i}`).join(" ");
  async function swap(now: string) {
    put("reading.html", html(GOOD));
    await build();
    put("reading.html", html(now), NEWER);
    return entry(await build(), "reading");
  }

  it.each(["log in", "login", "sign in", "signed out", "session", "password", "authentication"])("400+ other words with '%s' among them", async (door) => {
    const e = await swap(`<p>${other(430)} ${door} ${other(20)}</p>`);
    expect([e.status, text(e).includes("oldest costs")]).toEqual(["ok", true]);
    put("reading.html", html(GOOD), NEWEST);
    expect(text(entry(await build(), "reading"))).toContain("oldest costs");
  });

  it("other words without that talk are the new file", async () => {
    expect(text(await swap(`<p>${other(450)}</p>`))).toContain("gate7");
  });

  it("a changed file that keeps its words is the new file, whatever it mentions", async () => {
    const now = text(await swap(`${GOOD}<p>Change your password before the lab session.</p>`));
    expect(now).toContain("lab session");
  });

  it("with nothing kept from before, such a page is just a page", async () => {
    put("policy.html", html(`<p>Choose a strong password for every session. ${words(420)}</p>`));
    expect(entry(await build(), "policy").status).toBe("ok");
  });
});

// ---------- 6. classes that are gone ----------
describe("the kept files of a class that is gone", () => {
  const ix = (classId: string): ClassIndex => ({ v: 1, classId, at: 1, files: [], more: 0 });
  const kept = () => fs.readdirSync(path.join(h.dir, "material-index")).sort();
  const classes = (list: Klass[]) => fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: list, active: null }));
  function three() {
    classes([...CLASSES, { ...CLASSES[0], id: "gone1", name: "Made Up Class" }]);
    for (const id of [K.id, "mark1", "gone1"]) saveIndex(ix(id));
  }

  it("is deleted when the app starts", () => {
    three();
    classes(CLASSES);
    register();
    expect(kept()).toEqual(["acct1.json", "mark1.json"]);
  });

  it("is deleted when the class list changes, also from somewhere other than the class screen", () => {
    three();
    saveClasses({ classes: [CLASSES[1]], active: "mark1" });
    expect(kept()).toEqual(["mark1.json"]);
    expect(loadIndex(K.id)).toBeNull();
  });

  it("also one with an unsafe id, and a file nothing points at", () => {
    classes([...CLASSES, { ...CLASSES[0], id: "../odd id" }]);
    saveIndex(ix("../odd id"));
    saveIndex(ix("mark1"));
    fs.writeFileSync(path.join(h.dir, "material-index", "left-over.json"), "{}");
    expect(kept()).toHaveLength(3);
    saveClasses({ classes: CLASSES, active: K.id });
    expect(kept()).toEqual(["mark1.json"]);
  });

  it("nothing is deleted when the class list can't be read", () => {
    three();
    fs.writeFileSync(path.join(h.dir, "classes.json"), "{ half a fi");
    register();
    expect(kept()).toEqual(["acct1.json", "gone1.json", "mark1.json"]);
  });
});
