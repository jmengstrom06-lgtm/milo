// pdfText.ts: bytes in, words out (spec S2). The PDFs here are either written byte by byte in this file (so each
// rule of the format is pinned on its own) or small committed fixtures made once by Chromium, LibreOffice,
// wkhtmltopdf, reportlab, matplotlib and qpdf (tests/fixtures/pdf, made-up study text). The .txt beside each fixture
// is the text its source was written from, not what any PDF reader says; pages are split by a form feed.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { pdfPages } from "../src/main/pdfText";

const FIX = path.join(__dirname, "fixtures", "pdf");
const fixture = (n: string) => fs.readFileSync(path.join(FIX, `${n}.pdf`));
const expected = (n: string) => fs.readFileSync(path.join(FIX, `${n}.txt`), "utf8").replace(/\n$/, "").split("\f").map((p) => p.split("\n").filter(Boolean));

// ---------- comparing words ----------
const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(" ").filter(Boolean);
const linesOf = (s: string) => s.split("\n").map(norm).filter(Boolean);
/** How much of `want` is in `got`, in order (longest common subsequence / want). */
function inOrder(want: string[], got: string[]): number {
  let row = new Array<number>(got.length + 1).fill(0);
  for (const w of want) {
    const next = new Array<number>(got.length + 1).fill(0);
    for (let j = 1; j <= got.length; j++) next[j] = w === got[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]);
    row = next;
  }
  return want.length ? row[got.length] / want.length : 1;
}

// ---------- a PDF written by hand ----------
type Obj = string | { dict: string; data: Buffer };
const stream = (data: string | Buffer, dict = ""): Obj => ({ dict, data: typeof data === "string" ? Buffer.from(data, "latin1") : data });
function assemble(objs: Obj[]): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let at = parts[0].length;
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(at);
    const b =
      typeof o === "string"
        ? Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, "latin1")
        : Buffer.concat([Buffer.from(`${i + 1} 0 obj\n<< /Length ${o.data.length} ${o.dict} >>\nstream\n`, "latin1"), o.data, Buffer.from("\nendstream\nendobj\n", "latin1")]);
    parts.push(b);
    at += b.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}
/** Widths: every letter half an em, the space a quarter, so where words end is exact. */
const WIDTHS = `/FirstChar 0 /LastChar 255 /Widths [${Array.from({ length: 256 }, (_, i) => (i === 32 ? 250 : 500)).join(" ")}]`;
const simpleFont = (encoding: string, extra = "") => `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ${WIDTHS} /Encoding ${encoding} ${extra} >>`;
const WIN = simpleFont("/WinAnsiEncoding");

type PageSpec = { content: Obj[]; fonts?: Record<string, number>; xobjects?: Record<string, number> };
/** Objects 1 and 2 are the catalog and the page tree; 3 is a WinAnsi font; `extra` are objects 4, 5, ...; pages follow. */
function pdf(pages: PageSpec[], extra: Obj[] = []): Buffer {
  const objs: Obj[] = ["<< /Type /Catalog /Pages 2 0 R >>", "", WIN, ...extra];
  const kids: number[] = [];
  for (const p of pages) {
    const refs: string[] = [];
    for (const c of p.content) {
      objs.push(c);
      refs.push(`${objs.length} 0 R`);
    }
    const res = (d: Record<string, number>) => Object.entries(d).map(([k, n]) => `/${k} ${n} 0 R`).join(" ");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents [${refs.join(" ")}] /Resources << /Font << ${res(p.fonts ?? { F1: 3 })} >> /XObject << ${res(p.xobjects ?? {})} >> >> >>`);
    kids.push(objs.length);
  }
  objs[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] >>`;
  return assemble(objs);
}
/** One line per string, 12 pt, from the top. */
const linesContent = (lines: string[]) => lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - 18 * i} Td (${l.replace(/([()\\])/g, "\\$1")}) Tj ET`).join("\n");
const onePage = (content: string) => pdf([{ content: [stream(content)] }]);
const read = async (buf: Buffer) => (await pdfPages(buf)).pages;
const firstPage = async (buf: Buffer) => linesOf((await read(buf))[0] ?? "");

// ---------- filters ----------
function lzw(data: Buffer): Buffer {
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  let width = 9;
  const put = (code: number) => {
    acc = (acc << width) | code;
    bits += width;
    while (bits >= 8) {
      bytes.push((acc >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
    acc &= (1 << bits) - 1;
  };
  // literals only, with a clear often enough that the code width stays 9
  put(256);
  let since = 0;
  for (const b of data) {
    put(b);
    if (++since === 200) {
      put(256);
      since = 0;
    }
  }
  put(257);
  if (bits) bytes.push((acc << (8 - bits)) & 0xff);
  return Buffer.from(bytes);
}
function ascii85(data: Buffer): Buffer {
  let out = "";
  for (let i = 0; i < data.length; i += 4) {
    const chunk = data.subarray(i, i + 4);
    const full = Buffer.alloc(4);
    chunk.copy(full);
    let v = full.readUInt32BE(0);
    const five: string[] = [];
    for (let k = 0; k < 5; k++) {
      five.unshift(String.fromCharCode(33 + (v % 85)));
      v = Math.floor(v / 85);
    }
    out += five.slice(0, chunk.length + 1).join("");
  }
  return Buffer.from(`${out}~>`, "latin1");
}
const hex = (data: Buffer) => Buffer.from(`${data.toString("hex")}>`, "latin1");

// ======================================================================================================================
describe("fonts and encodings", () => {
  it("WinAnsi: curly quotes, accents, bullets", async () => {
    expect(await firstPage(onePage(linesContent(["The manager said \x93measure twice\x94 and \x91cut once\x92 today", "\x95 A caf\xe9 owner reviewed her r\xe9sum\xe9 with care"])))).toEqual([
      "The manager said “measure twice” and ‘cut once’ today",
      "• A café owner reviewed her résumé with care",
    ]);
  });

  it("MacRoman", async () => {
    const buf = pdf([{ content: [stream(linesContent(["A caf\x8e receipt says \xd2paid\xd3 \xa5 the \xdescal \xdfow report"]))], fonts: { F1: 4 } }], [simpleFont("/MacRomanEncoding")]);
    expect(await firstPage(buf)).toEqual(["A café receipt says “paid” • the fiscal flow report"]);
  });

  it("Differences: glyph names, ligatures become letters", async () => {
    const enc = "<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi /fl /alpha /eacute /bullet] >>";
    const buf = pdf([{ content: [stream(linesContent(["\x05 The \x01scal of\x01ce saw the cash \x02ow of the caf\x04 with \x03 risk"]))], fonts: { F1: 4 } }], [simpleFont(enc)]);
    expect(await firstPage(buf)).toEqual(["• The fiscal office saw the cash flow of the café with α risk"]);
  });

  // a Type0 font: 2 byte codes, the words only in its ToUnicode map
  const cmap = (body: string, space = "<0000> <FFFF>") => stream(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n1 begincodespacerange ${space} endcodespacerange\n${body}\nendcmap CMapName currentdict /CMap defineresource pop end end`);
  const type0 = (toUnicode: string) => [
    `<< /Type /Font /Subtype /Type0 /BaseFont /Made-Up /Encoding /Identity-H /DescendantFonts [5 0 R] ${toUnicode} >>`,
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Made-Up /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 >>",
  ];

  it("Type0 with ToUnicode: bfchar, bfrange with a start value and with an array, ligatures", async () => {
    // codes 0001..001A = a..z by range; 0020 space; 0030.. by array; bfchar for the ligature and a Greek letter
    const map = cmap(
      [
        "2 beginbfrange <0001> <001A> <0061> <0030> <0032> [<0041> <00660066> <03A3>] endbfrange",
        "4 beginbfchar <0020> <0020> <0040> <FB01> <0041> <FB02> <0042> <03B2> endbfchar",
      ].join("\n"),
    );
    const code = (s: string) => [...s].map((c) => (c === " " ? "0020" : (c.charCodeAt(0) - 96).toString(16).padStart(4, "0"))).join("");
    const show = `<0030${code("sset ")}0040${code("rst ")}0041${code("ow o")}0031${code(" ")}0032${code(" ")}0042${code(" test")}>`;
    const buf = pdf([{ content: [stream(`BT /F2 12 Tf 72 700 Td ${show} Tj ET`)], fonts: { F2: 4 } }], [...type0("/ToUnicode 6 0 R"), map]);
    expect(await firstPage(buf)).toEqual(["Asset first flow off Σ β test"]);
  });

  it("a simple font with a 1 byte ToUnicode map (its codes mean nothing without it)", async () => {
    const map = cmap("1 beginbfrange <01> <1A> <0061> endbfrange 1 beginbfchar <1B> <0020> endbfchar", "<00> <FF>");
    const show = [..."the ledger balances at the end"].map((c) => (c === " " ? "1b" : (c.charCodeAt(0) - 96).toString(16).padStart(2, "0"))).join("");
    const buf = pdf([{ content: [stream(`BT /F2 12 Tf 72 700 Td <${show}> Tj ET`)], fonts: { F2: 4 } }], ["<< /Type /Font /Subtype /TrueType /BaseFont /Made-Up /ToUnicode 5 0 R >>", map]);
    expect(await firstPage(buf)).toEqual(["the ledger balances at the end"]);
  });

  it("a font with no usable map: its text is left out, never written as wrong letters", async () => {
    const good = "BT /F1 12 Tf 72 700 Td (This sentence is readable and long enough to count) Tj ET";
    const bad = "BT /F2 12 Tf 72 650 Td <00240025002600270028> Tj ET";
    const buf = pdf([{ content: [stream(`${good}\n${bad}`)], fonts: { F1: 3, F2: 4 } }], type0(""));
    expect(await firstPage(buf)).toEqual(["This sentence is readable and long enough to count"]);
  });
});

describe("content operators and layout", () => {
  it("lines come top to bottom and words left to right, whatever order they were drawn in (Tm, cm, q Q)", async () => {
    const c = [
      "BT /F1 12 Tf 1 0 0 1 72 100 Tm (the bottom line was drawn first) Tj ET",
      "BT /F1 12 Tf 1 0 0 1 300 700 Tm (and ends here) Tj ET",
      "BT /F1 12 Tf 1 0 0 1 72 700 Tm (the top line starts) Tj ET",
      "q 1 0 0 1 0 -300 cm BT /F1 12 Tf 72 700 Td (the middle line was moved by cm) Tj ET Q",
      "q 2 0 0 2 0 0 cm BT /F1 6 Tf 36 325 Td (a scaled second line) Tj ET Q",
      "BT /F1 12 Tf 72 600 Td (after Q the origin is back) Tj ET",
    ].join("\n");
    expect(await firstPage(onePage(c))).toEqual(["the top line starts and ends here", "a scaled second line", "after Q the origin is back", "the middle line was moved by cm", "the bottom line was drawn first"]);
  });

  it("TL, T*, TD, ' and \" move to the next line", async () => {
    const c = `BT /F1 12 Tf 16 TL 72 700 Td (line one of five) Tj T* (line two of five) Tj (line three of five) ' 1 0 (line four of five) " 0 -20 TD (line five of five) Tj T* (and a sixth after TD) Tj ET`;
    expect(await firstPage(onePage(c))).toEqual(["line one of five", "line two of five", "line three of five", "line four of five", "line five of five", "and a sixth after TD"]);
  });

  it("TJ: a wide gap is a space, a kern inside a word is not", async () => {
    const c = "BT /F1 12 Tf 72 700 Td [(Depr) 40 (eciat) -30 (ion) -400 (spr) 60 (eads) -350 (the) -500 (cost)] TJ ET";
    expect(await firstPage(onePage(c))).toEqual(["Depreciation spreads the cost"]);
  });

  it("pieces placed with Td: touching pieces are one word, separated ones are two", async () => {
    // "Photo" is 5 x 6 pt = 30 pt wide
    const c = "BT /F1 12 Tf 72 700 Td (Photo) Tj 30 0 Td (synthesis) Tj 66 0 Td (stores) Tj 46 0 Td (energy) Tj ET";
    expect(await firstPage(onePage(c))).toEqual(["Photosynthesis stores energy"]);
  });

  it("Tz, Tc and Tw: stretched or spaced letters don't break words, and a space stays one space", async () => {
    const c = [
      "BT /F1 12 Tf 200 Tz 72 700 Td (Stret) Tj (ched words here) Tj ET",
      "BT /F1 12 Tf 100 Tz 1 Tc 72 670 Td (Charac) Tj (ter spacing added) Tj ET",
      "BT /F1 12 Tf 0 Tc 9 Tw 72 640 Td (Word spacing added too) Tj ET",
    ].join("\n");
    expect(await firstPage(onePage(c))).toEqual(["Stretched words here", "Character spacing added", "Word spacing added too"]);
  });
});

describe("streams and objects", () => {
  const TEXT = "Retained earnings carry the profit the owners left in the business";
  const content = Buffer.from(linesContent([TEXT]), "latin1");
  const cases: [string, Buffer, string][] = [
    ["FlateDecode", zlib.deflateSync(content), "/Filter /FlateDecode"],
    ["LZWDecode", lzw(content), "/Filter /LZWDecode"],
    ["ASCII85Decode", ascii85(content), "/Filter /ASCII85Decode"],
    ["ASCIIHexDecode", hex(content), "/Filter /ASCIIHexDecode"],
    ["ASCII85 then Flate", ascii85(zlib.deflateSync(content)), "/Filter [/ASCII85Decode /FlateDecode]"],
  ];
  it.each(cases)("%s", async (_n, data, dict) => {
    expect(await firstPage(pdf([{ content: [stream(data, dict)] }]))).toEqual([TEXT]);
  });

  it("content split over several streams, also inside one text object", async () => {
    const buf = pdf([{ content: [stream("BT /F1 12 Tf 72 700 Td"), stream("(the first half of the line) Tj"), stream("0 -18 Td (and the second line) Tj ET")] }]);
    expect(await firstPage(buf)).toEqual(["the first half of the line", "and the second line"]);
  });

  it("form XObjects, one inside another", async () => {
    const form = (body: string, res: string) => stream(body, `/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << ${res} >>`);
    const buf = pdf(
      [{ content: [stream(`${linesContent(["page line above the forms"])}\n/Outer Do`)], xobjects: { Outer: 4 } }],
      [form("BT /F1 12 Tf 72 600 Td (words inside the outer form) Tj ET /Inner Do", "/Font << /F1 3 0 R >> /XObject << /Inner 5 0 R >>"), form("BT /F1 12 Tf 72 500 Td (words inside the inner form) Tj ET", "/Font << /F1 3 0 R >>")],
    );
    expect(await firstPage(buf)).toEqual(["page line above the forms", "words inside the outer form", "words inside the inner form"]);
  });

  it("a form that calls itself, and two that call each other, end", async () => {
    const form = (body: string, xo: string) => stream(body, `/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> /XObject << ${xo} >> >>`);
    const buf = pdf(
      [{ content: [stream("/Me Do /Ping Do")], xobjects: { Me: 4, Ping: 5 } }],
      [
        form("BT /F1 12 Tf 72 600 Td (a form that calls itself) Tj ET /Me Do /Me Do", "/Me 4 0 R"),
        form("BT /F1 12 Tf 72 500 Td (the ping form words) Tj ET /Pong Do", "/Pong 6 0 R"),
        form("BT /F1 12 Tf 72 400 Td (the pong form words) Tj ET /Ping Do", "/Ping 5 0 R"),
      ],
    );
    const got = norm((await read(buf))[0]);
    for (const w of ["a form that calls itself", "the ping form words", "the pong form words"]) expect(got).toContain(w);
    expect(got.length).toBeLessThan(20000);
  });

  it("object streams (the newer way of saving), made with pdf-lib", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const t of ["The first page is about fiscal policy and taxes", "The second page is about money supply and rates"]) doc.addPage([612, 792]).drawText(t, { x: 60, y: 700, size: 12, font });
    const r = await pdfPages(Buffer.from(await doc.save({ useObjectStreams: true })));
    expect(r.pages.map(norm)).toEqual(["The first page is about fiscal policy and taxes", "The second page is about money supply and rates"]);
    expect([r.total, r.why]).toEqual([2, ""]);
  });

  it("a page with no words is an empty string, and the pages keep their places", async () => {
    const r = await pdfPages(pdf([{ content: [stream(linesContent(["the first page has plenty of letters on it"]))] }, { content: [stream("")] }, { content: [stream(linesContent(["the third page has plenty of letters on it too"]))] }]));
    expect(r.pages.map(norm)).toEqual(["the first page has plenty of letters on it", "", "the third page has plenty of letters on it too"]);
    expect([r.total, r.why]).toEqual([3, ""]);
  });
});

describe("what can't be read is said", () => {
  it("locked: a user password, or only an owner password", async () => {
    for (const n of ["locked", "locked-owner"]) {
      const r = await pdfPages(fixture(n));
      expect([r.why, r.pages], n).toEqual(["locked", []]);
    }
  });
  it("broken: not a PDF, a header and junk, a cut off file, no bytes at all. Never a throw", async () => {
    const junk = [Buffer.from("this is not a pdf at all"), Buffer.from("%PDF-1.7\nnothing here"), fixture("chromium").subarray(0, 300), Buffer.alloc(0)];
    for (const b of junk) {
      const r = await pdfPages(b);
      expect([r.why, r.pages]).toEqual(["broken", []]);
    }
  });
  it("scanned: a picture only PDF, pages still given", async () => {
    const r = await pdfPages(fixture("picture"));
    expect([r.why, r.total, r.pages]).toEqual(["scanned", 2, ["", ""]]);
  });
  it("scanned is under 20 letters a page on average (digits and spaces are not letters)", async () => {
    const two = async (a: string, b: string) => (await pdfPages(pdf([{ content: [stream(linesContent([a]))] }, { content: [stream(linesContent([b]))] }]))).why;
    expect(await two("abcde fghij klmno pqrst uvwxy abcd", "12345 67890 12345 67890")).toBe("scanned"); // 29 letters over 2 pages
    expect(await two("abcde fghij klmno pqrst uvwxy abcde fghij klmno", "")).toBe(""); // 40 letters over 2 pages
    const few = await pdfPages(onePage(linesContent(["only a few words"])));
    expect([few.why, few.pages.map(norm)]).toEqual(["scanned", ["only a few words"]]);
  });
});

describe("limits", () => {
  afterEach(() => vi.restoreAllMocks());
  const many = async (n: number, line: (i: number) => string, perPage = 1) => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < n; i++) {
      const p = doc.addPage([612, 792]);
      for (let k = 0; k < perPage; k++) p.drawText(line(i), { x: 40, y: 760 - 11 * k, size: 8, font });
    }
    return Buffer.from(await doc.save());
  };
  const filled = (pages: string[]) => pages.filter((p) => p.trim()).length;

  it("300 pages are all read in under 20 s; page 301 and on are not, but total says how many there are", async () => {
    const buf = await many(305, (i) => `Study page number ${i + 1} explains accrual accounting in plain words`);
    const t0 = process.hrtime.bigint();
    const r = await pdfPages(buf);
    expect(Number(process.hrtime.bigint() - t0) / 1e9).toBeLessThan(20);
    expect(r.total).toBe(305);
    expect(r.pages.length).toBeLessThanOrEqual(305);
    expect(filled(r.pages)).toBe(300);
    expect(norm(r.pages[0])).toContain("page number 1 explains");
    expect(norm(r.pages[299])).toContain("page number 300 explains");
  }, 30000);

  it("a page limit of its own", async () => {
    const r = await pdfPages(await many(6, () => "plenty of letters are printed on every single page"), { pages: 2 });
    expect([r.total, filled(r.pages)]).toEqual([6, 2]);
  });

  it("a letters limit: it stops and gives what it has", async () => {
    const r = await pdfPages(await many(10, (i) => `page ${i} ` + "letters ".repeat(10)), { chars: 200 });
    expect(r.total).toBe(10);
    expect(filled(r.pages)).toBeGreaterThanOrEqual(1);
    expect(filled(r.pages)).toBeLessThanOrEqual(3); // about 90 characters a page
  });

  it("600,000 characters by default", async () => {
    // about 6,700 characters a page (60 lines): 600,000 is reached near page 90 of 120
    const r = await pdfPages(await many(120, () => "abcdefgh ".repeat(12), 60));
    expect(r.total).toBe(120);
    expect(filled(r.pages)).toBeGreaterThanOrEqual(85);
    expect(filled(r.pages)).toBeLessThanOrEqual(100);
  }, 30000);

  it("a time limit, with a clock that only moves when read (20 s by default)", async () => {
    const buf = await many(100, () => "plenty of letters are printed on every single page");
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
    for (const lim of [undefined, { ms: 5000 }]) {
      const r = await pdfPages(buf, lim);
      expect(r.total).toBe(100);
      expect(filled(r.pages)).toBeLessThanOrEqual(lim ? 5 : 20);
    }
  });

  it("yields to the event loop between pages", async () => {
    const buf = await many(12, () => "plenty of letters are printed on every single page");
    let ticks = 0;
    let done = false;
    const tick = () => void (done || (ticks++, setImmediate(tick)));
    setImmediate(tick);
    await pdfPages(buf);
    done = true;
    expect(ticks).toBeGreaterThanOrEqual(11);
  });
});

// ======================================================================================================================
describe("real writers' PDFs: at least 99 percent of the words, in order", () => {
  const SINGLE = ["chromium", "libreoffice", "wkhtmltopdf", "reportlab", "matplotlib42", "matplotlib3"];
  it.each(SINGLE)("%s", async (name) => {
    const want = expected(name);
    const r = await pdfPages(fixture(name));
    expect([r.why, r.total, r.pages.length]).toEqual(["", want.length, want.length]);
    want.forEach((lines, i) => expect(inOrder(words(lines.join(" ")), words(r.pages[i])), `${name} page ${i + 1}: ${r.pages[i]}`).toBeGreaterThanOrEqual(0.99));
    // one line per printed line (a watermark may run through one)
    const got = new Set(r.pages.flatMap(linesOf));
    const all = want.flat().map(norm);
    expect(all.filter((l) => got.has(l)).length / all.length, r.pages.join("\n---\n")).toBeGreaterThanOrEqual(0.9);
    expect(r.pages.join("")).not.toMatch(/[ﬀ-ﬆ�\u0000]/);
  });

  it("the words of a rotated label are read too", async () => {
    expect(norm((await pdfPages(fixture("reportlab"))).pages[0])).toContain("DRAFT COPY");
  });

  // The spec says both "reading order" and "lines top to bottom, words left to right", which disagree on two columns.
  // PROPOSED RULE: either column by column or row by row, but every printed column line stays whole and each column
  // reads top to bottom.
  it("two columns: every column line whole, each column in order", async () => {
    const [[title, ...rest]] = expected("columns");
    const left = rest.slice(0, 5);
    const right = rest.slice(5);
    const got = norm((await pdfPages(fixture("columns"))).pages[0]);
    expect(got.startsWith(title)).toBe(true);
    for (const col of [left, right]) {
      const at = col.map((l) => got.indexOf(l));
      expect(at.every((x) => x >= 0), got).toBe(true);
      expect([...at].sort((a, b) => a - b)).toEqual(at);
    }
    expect(words(got)).toHaveLength(words([title, ...rest].join(" ")).length);
  });
});
