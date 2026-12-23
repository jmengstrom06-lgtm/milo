// S2.md "Fixes after review round 2", points 1, 2 and 5: PDFs are read in a worker thread that the app's own clock
// ends, hostile files never hold the app, and a font that isn't there gives unknown letters. Every file is built here.
// The hostile ones are the reviewer's round 1 and round 2 shapes, run with a small time limit.
import { beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";

// The real Worker, watched: how many are alive, how each was made, and two ways to make one misbehave.
const w = vi.hoisted(() => ({ mode: "" as "" | "nostart" | "silent" | "hangs" | "crashes", alive: 0, most: 0, options: [] as any[] }));
vi.mock("node:worker_threads", async () => {
  const real = (await vi.importActual("node:worker_threads")) as typeof import("node:worker_threads");
  class Watched extends real.Worker {
    constructor(code: string, o: any) {
      if (w.mode === "nostart") throw new Error("no thread to be had");
      // after its 4th word to the app (how many pages, then 3 pages) the thread does this, and says nothing more
      const after = (then: string) => `{ const p = require("node:worker_threads").parentPort; const post = p.postMessage.bind(p); let n = 0; p.postMessage = (m) => { post(m); if (++n === 4) { ${then} } }; }\n`;
      const src = w.mode === "silent" ? "for (;;) {}" : w.mode === "hangs" ? after("for (;;) {}") + code : w.mode === "crashes" ? after('setImmediate(() => { throw new Error("boom"); }); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);') + code : code;
      super(src, o);
      w.options.push(o);
      w.most = Math.max(w.most, ++w.alive);
      this.once("exit", () => w.alive--);
    }
  }
  return { ...real, default: { ...real, Worker: Watched }, Worker: Watched };
});

import { pdfPages, readPdf, type PdfPages } from "../src/main/pdfText";

// ---------- building PDFs ----------
type Obj = string | Buffer | { dict: string; data: Buffer };
/** A stream, packed. */
const flate = (data: Buffer | string, dict = ""): Obj => ({ dict: `${dict} /Filter /FlateDecode`, data: zlib.deflateSync(Buffer.from(data as string), { level: 1 }) });
const body = (o: Obj) => (typeof o === "string" || Buffer.isBuffer(o) ? Buffer.from(o as string, "latin1") : Buffer.concat([Buffer.from(`<< /Length ${o.data.length} ${o.dict} >>\nstream\n`), o.data, Buffer.from("\nendstream")]));
function assemble(objs: Obj[], table = true): Buffer {
  const parts = [Buffer.from("%PDF-1.7\n")];
  let at = parts[0].length;
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(at);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body(o), Buffer.from("\nendobj\n")]);
    parts.push(b);
    at += b.length;
  });
  const xref = table ? `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}` : "";
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\n${table ? `startxref\n${at}\n` : ""}%%EOF\n`));
  return Buffer.concat(parts);
}
const CATALOG = "<< /Type /Catalog /Pages 2 0 R >>";
const FONT = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
const HELLO = "BT /F1 12 Tf 72 720 Td (Hello readable words before the hostile part of this file) Tj ET\n";
const pageObj = (content: number, res = "/Font << /F1 5 0 R >>") => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << ${res} >> >>`;
const tree = (kids: string) => `<< /Type /Pages /Kids [${kids}] /Count 1 >>`;
/** One page (or the same page `times` times): object 4 is its content, object 5 the font, `more` from 6 on. */
const one = (content: Obj, more: Obj[] = [], res?: string, times = 1) => assemble([CATALOG, tree("3 0 R ".repeat(times)), pageObj(4, res), content, FONT, ...more]);

// ---------- the reviewer's shapes ----------
/** An inline picture, then millions of "EI" that are not its end. */
const picture = () => Buffer.concat([Buffer.from("BI /W 1 ID "), Buffer.alloc(4 * 3_900_000, " EIx")]);
const pictureForm = () => flate(picture(), "/Type /XObject /Subtype /Form /BBox [0 0 612 792]");
const FORM_RES = "/Font << /F1 5 0 R >> /XObject << /X 6 0 R >>";
/** Empty lists, millions of them, packed into object streams that the page tree names. */
function emptyLists(): Buffer {
  const each = `[${"[]".repeat(199_990)}]`;
  const [packs, per] = [5, 39];
  const objs: Obj[] = [CATALOG, "", pageObj(4), flate(HELLO), FONT];
  const kids = ["3 0 R"];
  let n = 6 + packs;
  for (let k = 0; k < packs; k++) {
    const head = Array.from({ length: per }, (_, i) => `${n + i} ${i * (each.length + 1)} `).join("");
    objs.push(flate(head + `${each} `.repeat(per), `/Type /ObjStm /N ${per} /First ${head.length}`));
    for (let i = 0; i < per; i++) kids.push(`${n + i} 0 R`);
    n += per;
  }
  objs[1] = tree(kids.join(" "));
  return assemble(objs, false); // no table, so it is rebuilt and the object streams are found
}
/** One string of 299,000 letters, shown on 300 pages. */
const oneShow = (spacing: string, letters: string) => one(flate(`BT /F1 12 Tf ${spacing} Tc 72 720 Td (${letters}) Tj ET\n`), [], undefined, 300);
function codeSpace(): Buffer {
  const map = `100 begincodespacerange\n<ff> <ff>\n${"<fffffff0> <ffffffff>\n".repeat(99)}endcodespacerange\n1 beginbfchar <41> <0041> endbfchar\n`;
  const font = "<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding 6 0 R /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /DW 1000 >>] /ToUnicode 6 0 R >>";
  return assemble([CATALOG, tree("3 0 R ".repeat(300)), pageObj(4), flate(`BT /F1 12 Tf 72 720 Td (${"A".repeat(299_000)}) Tj ET\n`), font, flate(map)]);
}
function manyFonts(): Buffer {
  const N = 25000;
  const names = Array.from({ length: N }, (_, i) => `/F${i} ${6 + 2 * i} 0 R`).join(" ");
  const content = `BT ${Array.from({ length: N }, (_, i) => `/F${i} 12 Tf (A) Tj `).join("")}ET`;
  const map = `1 beginbfrange ${"<0000> <ffff> <0041> ".repeat(4)}endbfrange`;
  const objs: Obj[] = [CATALOG, tree("3 0 R"), pageObj(4, `/Font << ${names} >>`), flate(content), `[${"0 65535 500 ".repeat(4)}]`];
  for (let i = 0; i < N; i++) objs.push(`<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /DescendantFonts [<< /W 5 0 R >>] /ToUnicode ${7 + 2 * i} 0 R >>`, { dict: "", data: Buffer.from(`${map} ${i}`) });
  return assemble(objs);
}
const kids = (n: number) => `${n} 0 R `.repeat(3000);

/** Name and file. Round 1's first, then round 2's. */
const HOSTILE: [string, () => Buffer][] = [
  ["a form of 32 MB of numbers, drawn 100,000 times", () => one(flate(HELLO + "/X Do\n".repeat(100000)), [flate(Buffer.alloc(32e6, "0 "), "/Type /XObject /Subtype /Form /BBox [0 0 612 792]")], FORM_RES)],
  ["a huge ToUnicode map shared by 200 fonts", () => {
    const map = flate(Buffer.concat([Buffer.from("1 beginbfchar\n"), Buffer.alloc(12 * 2_500_000, "<41> <0041>\n"), Buffer.from("endbfchar\n")]));
    const fonts = Array.from({ length: 200 }, () => "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>");
    const names = fonts.map((_, i) => `/G${i} ${7 + i} 0 R`).join(" ");
    return one(flate(HELLO + `BT 72 600 Td ${fonts.map((_, i) => `/G${i} 12 Tf (A) Tj`).join(" ")} ET`), [map, ...fonts], `/Font << /F1 5 0 R ${names} >>`);
  }],
  ["one TJ array of 28 MB", () => one(flate(Buffer.concat([Buffer.from(`${HELLO}BT /F1 12 Tf 72 600 Td [`), Buffer.alloc(28e6, "(a) "), Buffer.from("] TJ ET")])))],
  ["300 pages sharing 30 MB of numbers", () => one(flate(Buffer.alloc(30e6, "0 ")), [], undefined, 300)],
  ["12 MB of comment signs", () => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(11.9e6, "%")])],
  ["a page tree that names the same pages millions of times", () => assemble([CATALOG, `<< /Type /Pages /Kids [${kids(3)}] >>`, `<< /Type /Pages /Kids [${kids(4)}] >>`, pageObj(5, "/Font << /F1 6 0 R >>"), flate(HELLO), FONT])],
  ["inline pictures in a form drawn 90,000 times", () => one(flate(HELLO + "/X Do\n".repeat(90000)), [pictureForm()], FORM_RES)],
  ["300 pages sharing an inline picture that doesn't end", () => one(flate(Buffer.concat([Buffer.from(HELLO), picture()])), [], undefined, 300)],
  ["empty lists in object streams", emptyLists],
  ["one Tj of 299,000 letters on 300 pages", () => oneShow("0.5", "abcdefghij".repeat(29_900))],
  ["one Tj of letters that go backwards", () => oneShow("-9", "a b c d e f g h i j ".repeat(14_900))],
  ["a code space of 100 ranges that never match", codeSpace],
  ["25,000 fonts, each with its own map", manyFonts],
];

// ---------- watching a reading ----------
const MS = 1500;
/** Read it while a 10 ms timer ticks in this thread: how long it took and the most the timer was late. */
async function watched(read: () => Promise<PdfPages>) {
  let late = 0;
  let last = performance.now();
  const beat = () => {
    const now = performance.now();
    late = Math.max(late, now - last - 10);
    last = now;
  };
  const timer = setInterval(beat, 10);
  const t0 = performance.now();
  try {
    const r = await read();
    beat();
    return { r, ms: performance.now() - t0, late };
  } finally {
    clearInterval(timer);
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Plain pages, one line each. */
function plain(n: number): Buffer {
  const objs: Obj[] = [CATALOG, "", FONT];
  const list: string[] = [];
  for (let i = 1; i <= n; i++) {
    objs.push(flate(`BT /F1 12 Tf 72 720 Td (made up page ${i} has plenty of readable letters) Tj ET`), pageObj(objs.length + 1, "/Font << /F1 3 0 R >>"));
    list.push(`${objs.length} 0 R`);
  }
  objs[1] = `<< /Type /Pages /Kids [${list.join(" ")}] /Count ${n} >>`;
  return assemble(objs);
}
const LINE = (i: number) => `made up page ${i} has plenty of readable letters`;

// the first reading turns the reader's source into js (from .ts, tests only): not part of what is measured
beforeAll(async () => void (await pdfPages(plain(1))), 30000);

describe("hostile files never hold the app", () => {
  it.each(HOSTILE)("%s", async (_n, make) => {
    const buf = make();
    expect(buf.length).toBeLessThanOrEqual(12e6);
    await pause(100);
    const before = process.memoryUsage().rss;
    const got = await watched(() => pdfPages(buf, { ms: MS }));
    expect(got.late, "a timer in the app's thread was late by").toBeLessThanOrEqual(250);
    expect(got.ms, "it ended after").toBeLessThanOrEqual(MS + 1000);
    expect(["", "scanned", "broken", "locked"]).toContain(got.r.why);
    expect(got.r.pages.length).toBeLessThanOrEqual(300);
    await pause(300);
    expect(w.alive, "threads left").toBe(0);
    expect((process.memoryUsage().rss - before) / 1e6, "memory kept afterwards, MB").toBeLessThan(250);
  }, 30000);
});

describe("the worker is held by the app's clock", () => {
  it("a thread that never says anything is ended: 'broken', within ms + 1 s", async () => {
    w.mode = "silent";
    const got = await watched(() => pdfPages(plain(3), { ms: 600 }));
    w.mode = "";
    expect(got.ms).toBeLessThanOrEqual(1600);
    expect(got.late).toBeLessThanOrEqual(250);
    expect([got.r.pages, got.r.why]).toEqual([[], "broken"]);
    await pause(300);
    expect(w.alive).toBe(0);
  });

  it("a thread that hangs after 3 pages is ended: the 3 pages are kept, cut by time", async () => {
    w.mode = "hangs";
    const got = await watched(() => pdfPages(plain(8), { ms: 1000 }));
    w.mode = "";
    expect(got.ms).toBeLessThanOrEqual(2000);
    expect(got.late).toBeLessThanOrEqual(250);
    expect(got.r).toMatchObject({ pages: [LINE(1), LINE(2), LINE(3)], total: 8, why: "", cut: { by: "time", read: 3 } });
  });

  it("a thread that crashes after 3 pages: the 3 pages are kept", async () => {
    w.mode = "crashes";
    const r = await pdfPages(plain(8), { ms: 5000 });
    w.mode = "";
    expect([r.pages, r.total, r.why]).toEqual([[LINE(1), LINE(2), LINE(3)], 8, ""]);
    expect(r.cut?.read).toBe(3);
  });

  it("no thread to be had: 'broken', never a reading in the app's own thread", async () => {
    w.mode = "nostart";
    const r = await pdfPages(plain(3));
    w.mode = "";
    expect([r.pages, r.why]).toEqual([[], "broken"]);
    expect((await pdfPages(plain(3))).pages).toEqual([LINE(1), LINE(2), LINE(3)]);
  });

  it("at most 2 at a time, each with a memory limit and no environment; every file is still read", async () => {
    w.most = 0;
    w.options = [];
    const all = await Promise.all(Array.from({ length: 6 }, () => pdfPages(plain(20))));
    expect(all.map((r) => r.pages.length)).toEqual([20, 20, 20, 20, 20, 20]);
    expect(w.most).toBeLessThanOrEqual(2);
    expect(w.options).toHaveLength(6);
    for (const o of w.options) {
      expect(o.resourceLimits).toEqual({ maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 });
      expect(o.env).toEqual({});
    }
  });

  it("waiting files don't use up their time in the line", async () => {
    w.mode = "hangs";
    const all = await Promise.all(Array.from({ length: 4 }, () => pdfPages(plain(8), { ms: 700 })));
    w.mode = "";
    expect(all.map((r) => r.pages.length)).toEqual([3, 3, 3, 3]);
  });

  it("over 12 MB is refused without a thread", async () => {
    w.options = [];
    const r = await pdfPages(Buffer.concat([plain(1), Buffer.alloc(12e6, " ")]));
    expect([r.pages, r.why, w.options.length]).toEqual([[], "broken", 0]);
  });

  it("readPdf (the reader alone) and pdfPages give the same words", async () => {
    const buf = plain(4);
    expect(await readPdf(buf)).toEqual(await pdfPages(buf));
  });
});

// ---------- 5. no usable font, odd bytes after an inline picture ----------
describe("a font that isn't there gives unknown letters", () => {
  const words = "BT /F1 12 Tf 72 720 Td (The made up parking fee in this example is ) Tj /F9 12 Tf (not ) Tj /F1 12 Tf (deductible for this class of taxpayer.) Tj ET";
  const WANT = "The made up parking fee in this example is � deductible for this class of taxpayer.";
  const squeeze = (s: string) => s.replace(/\s+/g, " ").replace(/� ?/g, "� ").trim();
  const first = async (content: string, res?: string, more: Obj[] = []) => (await readPdf(one(flate(content), more, res))).pages[0];

  it("not listed by the page: U+FFFD, the words are not joined up without it", async () => {
    expect(squeeze(await first(words))).toBe(WANT);
  });

  it("listed, but pointing at nothing: the same", async () => {
    expect(squeeze(await first(words.replace("/F9", "/F2"), "/Font << /F1 5 0 R /F2 99 0 R >>"))).toBe(WANT);
  });

  it("a form with resources of its own that lack the font uses the page's", async () => {
    const form = flate("BT /F1 12 Tf 72 700 Td (not deductible, says the made up form) Tj ET", "/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /ProcSet [/PDF] >>");
    const got = await first("BT /F1 12 Tf 72 720 Td (The made up parking fee is) Tj ET /X Do", FORM_RES, [form]);
    expect(got).toContain("not deductible, says the made up form");
  });

  it.each([["a high byte", "\xff"], ["a few bytes of noise", "\x00\x9c\xfe("], ["a bracket that never closes", "(<["]])("the rest of the page is read after an inline picture holding %s", async (_n, bytes) => {
    const content = Buffer.concat([Buffer.from("BT /F1 12 Tf 72 720 Td (Before the picture comes this line of words.) Tj ET\nBI /W 1 /H 1 /BPC 8 /CS /G ID "), Buffer.from(bytes, "latin1"), Buffer.from("\nEI BT /F1 12 Tf 72 690 Td (\xe9t\xe9 means summer, and this line is not deductible either) Tj ET", "latin1")]);
    const got = (await readPdf(one(flate(content)))).pages[0];
    expect(got).toContain("Before the picture comes this line of words.");
    expect(got).toContain("means summer, and this line is not deductible either");
  });

  it("odd bytes right after EI don't end the page either", async () => {
    const content = Buffer.from("BT /F1 12 Tf 72 720 Td (Before the picture comes this line of words.) Tj ET\nBI /W 1 /H 1 /BPC 8 /CS /G ID a\nEI \xff\x9c\nBT /F1 12 Tf 72 690 Td (and after it this line is still read) Tj ET", "latin1");
    expect((await readPdf(one(flate(content)))).pages[0]).toContain("and after it this line is still read");
  });
});

// ---------- the built app's own files ----------
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist", "main");
/** dist is there and no older than the reader's source (run `npm run build:main` first). */
const built = ["pdfText", "pdfReader", "pdfObjects", "pdfFonts", "pdfLayout"].every((n) => {
  const js = path.join(DIST, `${n}.js`);
  return fs.existsSync(js) && fs.statSync(js).mtimeMs >= fs.statSync(path.join(ROOT, "src", "main", `${n}.ts`)).mtimeMs;
});

describe("the packed road: dist/main in plain node", () => {
  it.skipIf(!built)("reads three fixtures through the worker, without esbuild", () => {
    const script = `
      const Module = require("node:module"); const load = Module._load;
      Module._load = function (name, ...a) { if (name === "esbuild") throw new Error("esbuild in the built app"); return load.call(this, name, ...a); };
      const { pdfPages } = require(${JSON.stringify(path.join(DIST, "pdfText.js"))});
      const fs = require("node:fs");
      const hold = setInterval(() => {}, 1000); (async () => { const out = []; for (const f of process.argv.slice(1)) { const r = await pdfPages(fs.readFileSync(f)); out.push([r.why, r.pages.length, r.total, r.pages.join(" ").split(/\\s+/).length > 50]); } console.log(JSON.stringify(out)); clearInterval(hold); })();`; // (the worker alone does not hold plain node open)
    const files = ["chromium", "libreoffice", "reportlab"].map((n) => path.join(__dirname, "fixtures", "pdf", `${n}.pdf`));
    const out = JSON.parse(execFileSync(process.execPath, ["-e", script, ...files], { encoding: "utf8", timeout: 30000 }));
    for (const [why, read, total, many] of out) expect([why, read === total && total > 0, many]).toEqual(["", true, true]);
    expect(out).toHaveLength(3);
  }, 40000);
});
