// Files the student adds (spec S3). The spec does not say which module holds addOwnFile or what it returns, so they
// are added the way the screen does it: kit:study-file-add, with the Mac's file dialog faked. Only words are kept.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { PDFDocument, PDFHexString, StandardFonts } from "pdf-lib";
import { docxOf } from "../evals/fakeD2L/server";

const h = vi.hoisted(() => ({ dir: "", handlers: new Map<string, (...a: any[]) => any>(), picked: [] as string[], opened: 0 }));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return {
    ...stub,
    app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }),
    ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} },
    BrowserWindow: { fromWebContents: () => null, getFocusedWindow: () => null, getAllWindows: () => [] },
    dialog: { showOpenDialog: async () => (h.opened++, { canceled: !h.picked.length, filePaths: h.picked }) },
  };
});

const NOW = Date.parse("2027-02-22T18:00:00Z");
const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business", color: "#60a5fa" };
let cf: typeof import("../src/main/classFiles");
let mi: typeof import("../src/main/materialIndex");
let folder = "";

const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a)) as Promise<any>;
const file = (name: string, data: string | Buffer) => {
  const p = path.join(folder, name);
  fs.writeFileSync(p, data);
  return p;
};
const add = (...paths: string[]) => ((h.picked = paths), call("kit:study-file-add", K.id));
const mine = () => (cf.loadIndex(K.id)?.files ?? []).filter((f) => (f.source as string) === "mine");
const words = () => mine().flatMap((f) => f.pieces.map((p) => p.text)).join(" ");
async function pdf(text: string) {
  const d = await PDFDocument.create();
  const page = d.addPage();
  if (text) page.drawText(text, { x: 40, y: 700, size: 12, font: await d.embedFont(StandardFonts.Helvetica) });
  return Buffer.from(await d.save());
}
/** A PDF that asks for a password: the same kind of page, with an /Encrypt entry in its trailer. */
async function lockedPdf() {
  const d = await PDFDocument.create();
  d.addPage().drawText("Words behind a password, never to be read.", { x: 40, y: 700, size: 12, font: await d.embedFont(StandardFonts.Helvetica) });
  const key = () => PDFHexString.of("ab".repeat(32));
  d.context.trailerInfo.Encrypt = d.context.register(d.context.obj({ Filter: "Standard", V: 1, R: 2, O: key(), U: key(), P: -4 }));
  return Buffer.from(await d.save({ useObjectStreams: false }));
}
/** A real .pptx as far as words go: a zip with one deflated XML file for each slide. */
function pptx(...slides: string[]) {
  const files: [string, string][] = [["[Content_Types].xml", "<Types/>"], ["ppt/presentation.xml", "<p:presentation/>"], ...slides.map((t, i): [string, string] => [`ppt/slides/slide${i + 1}.xml`, `<?xml version="1.0"?><p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`])];
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const data = zlib.deflateRawSync(Buffer.from(text));
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(Buffer.byteLength(text), 22);
    local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(Buffer.byteLength(text), 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(at, 42);
    locals.push(local, n, data);
    central.push(c, n);
    at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, cd, end]);
}
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

beforeEach(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "milo-own-"));
  h.dir = path.join(root, "userData");
  folder = path.join(root, "Downloads");
  fs.mkdirSync(h.dir);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [K], active: K.id }));
  h.handlers.clear();
  h.picked = [];
  h.opened = 0;
  vi.resetModules();
  const { registerKit } = await import("../src/main/kitipc");
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
  cf = await import("../src/main/classFiles");
  mi = await import("../src/main/materialIndex");
});

describe("adding a file", () => {
  it("pdf, docx, txt, md and html: the words go into the class index, named without the ending", async () => {
    const txt = "Merchandising means buying goods to sell them again.";
    const r = await add(
      file("Ch 5 Outline.txt", txt),
      file("Review.md", "# Ledger\nEvery ledger account has a running balance."),
      file("Page.html", "<html><body><p>Receivables are money that customers still owe.</p></body></html>"),
      file("Handout.docx", docxOf("The allowance method estimates bad debts each period.")),
      file("Slides.pdf", await pdf("Inventory turnover compares cost of goods sold with inventory.")),
    );
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.added).toHaveLength(5);
    expect(mine().map((f) => f.title).sort()).toEqual(["Ch 5 Outline", "Handout", "Page", "Review", "Slides"]);
    for (const w of ["buying goods", "running balance", "customers still owe", "bad debts", "turnover"]) expect(words()).toContain(w);
    const one = mine().find((f) => f.title === "Ch 5 Outline")!;
    expect(one).toMatchObject({ key: `mine:${createHash("sha1").update(txt).digest("hex")}`, status: "ok", why: "" });
    expect(mi.findPieces(cf.loadIndex(K.id)!, "merchandising")[0].piece.file).toBe(one.key);
  });
  it("a PowerPoint: one piece a slide, with its number", async () => {
    const r = await add(file("Week 3 Deck.pptx", pptx("Liquidity ratios compare current assets and liabilities.", "Solvency ratios look at long term debt.")));
    expect([r.problems, r.added.length]).toEqual([[], 1]);
    expect(mine()[0].title).toBe("Week 3 Deck");
    expect(mine()[0].pieces.map((p) => [p.where.kind, p.where.n])).toEqual([["slide", 1], ["slide", 2]]);
    expect(words()).toContain("Liquidity ratios");
    expect(words()).toContain("long term debt");
  });
  it("a PDF locked with a password is said so and not added", async () => {
    const r = await add(file("Locked.pdf", await lockedPdf()));
    expect([r.added, r.problems.length]).toEqual([[], 1]);
    expect(r.problems[0].name).toContain("Locked");
    expect(r.problems[0].why).toMatch(/lock|password/i);
    expect(mine()).toEqual([]);
  });
  it("only the words are kept, not the file", async () => {
    const bytes = await pdf("Inventory turnover compares cost of goods sold with inventory.");
    await add(file("Slides.pdf", bytes));
    expect(walk(h.dir).filter((f) => fs.readFileSync(f).subarray(0, 5).toString() === "%PDF-")).toEqual([]);
  });
  it("the same file twice is one", async () => {
    const p = file("Outline.txt", "Merchandising means buying goods to sell them.");
    await add(p);
    await add(p);
    expect(mine()).toHaveLength(1);
  });
  it("a scan, a picture, a spreadsheet or a file over 40 MB is said plainly and not added", async () => {
    const big = file("Huge.txt", "these are real words ");
    fs.truncateSync(big, 41 * 1024 * 1024);
    const r = await add(file("Scan.pdf", await pdf("")), file("Photo.png", "\x89PNG made up"), file("Grades.xlsx", "PK made up"), big);
    expect(r.ok).toBe(true);
    expect(r.added).toEqual([]);
    expect(r.problems).toHaveLength(4);
    for (const x of r.problems) {
      expect(x.name).toMatch(/Scan|Photo|Grades|Huge/);
      expect(x.why.length).toBeGreaterThan(0);
      expect(x.why).not.toContain("—");
    }
    expect(mine()).toEqual([]);
  });
  it("the path comes from the Mac's dialog, never from the window; cancel adds nothing", async () => {
    const p = file("Secret.txt", "These words were never picked in the dialog.");
    h.picked = [];
    const r = await call("kit:study-file-add", K.id, p);
    expect([h.opened, r.added]).toEqual([1, []]);
    expect(mine()).toEqual([]);
  });
  it("a class that is not the student's: refused, no dialog", async () => {
    expect(await call("kit:study-file-add", "nope")).toMatchObject({ ok: false });
    expect(await call("kit:study-file-remove", "../classes", "mine:x")).toMatchObject({ ok: false });
    expect(h.opened).toBe(0);
  });
});

describe("after adding", () => {
  const added = async () => {
    await add(file("Outline.txt", "Merchandising means buying goods to sell them."));
    return mine()[0].key;
  };
  it("it survives every rebuild of the index", async () => {
    const key = await added();
    const deps = { now: () => NOW, topics: async () => [], readFile: async () => null, syllabus: async () => null, notes: () => [], load: cf.loadIndex, save: cf.saveIndex, log: () => {} };
    await mi.buildIndex(K.id, deps);
    await mi.buildIndex(K.id, deps);
    expect(mine().map((f) => f.key)).toEqual([key]);
  });
  it("it can be removed", async () => {
    const key = await added();
    expect(await call("kit:study-file-remove", K.id, key)).toMatchObject({ ok: true });
    expect(mine()).toEqual([]);
  });
  it("the off switch deletes it like the rest, and nothing is added while off", async () => {
    await added();
    await call("kit:study-files-set", K.id, false);
    expect(cf.loadIndex(K.id)).toBeNull();
    await add(file("Later.txt", "More words about the general ledger."));
    expect(cf.loadIndex(K.id)).toBeNull();
    await call("kit:study-files-set", K.id, true);
    expect(mine()).toEqual([]);
  });
});
