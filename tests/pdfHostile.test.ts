// pdfText.ts against files made to hurt it, and fonts that give no letters (S2.md "Fixes after review round 1",
// points 1 and 3). Every PDF is built here. Short time limits keep the tests quick; the time bounds are generous
// (a loaded two core machine) but far under what an unchecked loop would take.
import { describe, expect, it } from "vitest";
import zlib from "node:zlib";
import { pdfPages, type PdfPages } from "../src/main/pdfText";
import { cutPieces, findPieces, type ClassIndex } from "../src/main/materialIndex";

type Obj = string | { dict: string; data: Buffer };
/** A stream, packed. */
const flate = (data: Buffer | string, dict = ""): Obj => ({ dict: `${dict} /Filter /FlateDecode`, data: zlib.deflateSync(Buffer.from(data as string), { level: 6 }) });
function assemble(objs: Obj[]): Buffer {
  const parts = [Buffer.from("%PDF-1.7\n")];
  let at = parts[0].length;
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(at);
    const b = typeof o === "string" ? Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, "latin1") : Buffer.concat([Buffer.from(`${i + 1} 0 obj\n<< /Length ${o.data.length} ${o.dict} >>\nstream\n`), o.data, Buffer.from("\nendstream\nendobj\n")]);
    parts.push(b);
    at += b.length;
  });
  parts.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const WIDTHS = `/FirstChar 0 /LastChar 255 /Widths [${Array.from({ length: 256 }, (_, i) => (i === 32 ? 250 : 500)).join(" ")}]`;
const FONT = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding ${WIDTHS} >>`;
const CATALOG = "<< /Type /Catalog /Pages 2 0 R >>";
const HELLO = "BT /F1 12 Tf 72 720 Td (Hello readable words before the hostile part) Tj ET\n";
/** One page: object 4 is its content, object 5 the font, `more` from 6 on. */
const one = (content: Obj, more: Obj[] = [], res = "/Font << /F1 5 0 R >>") =>
  assemble([CATALOG, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << ${res} >> >>`, content, FONT, ...more]);

/** Read it while a timer ticks: how long it took, the longest the timer was kept waiting, the most memory added. */
async function watched(buf: Buffer, lim?: Parameters<typeof pdfPages>[1]) {
  const rss = process.memoryUsage().rss;
  let peak = rss;
  let ticks = 0;
  let gap = 0;
  let last = performance.now();
  const beat = () => {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
    peak = Math.max(peak, process.memoryUsage().rss);
  };
  const timer = setInterval(() => (ticks++, beat()), 10);
  const t0 = performance.now();
  let r: PdfPages;
  try {
    r = await pdfPages(buf, lim);
  } finally {
    clearInterval(timer);
  }
  const ms = performance.now() - t0;
  beat();
  return { r, ms, gap, ticks, mb: (peak - rss) / 1e6 };
}
const MS = 1500;
async function survives(buf: Buffer) {
  expect(buf.length).toBeLessThanOrEqual(12e6);
  const w = await watched(buf, { ms: MS });
  expect(w.ms, "time").toBeLessThan(MS + 3000);
  expect(w.gap, "a timer still fires").toBeLessThan(1000);
  if (w.ms > 200) expect(w.ticks).toBeGreaterThan(0);
  expect(w.mb, "extra memory").toBeLessThan(500);
  return w.r;
}

describe("hostile files end inside the limits and never freeze the app", () => {
  it("a form of 32 MB of numbers, drawn 100,000 times", async () => {
    const form = flate(Buffer.alloc(32e6, "0 "), "/Type /XObject /Subtype /Form /BBox [0 0 612 792]");
    const r = await survives(one(flate(HELLO + "/X Do\n".repeat(100000)), [form], "/Font << /F1 5 0 R >> /XObject << /X 6 0 R >>"));
    expect(r.pages[0]).toContain("Hello readable words"); // what was read before is kept
  }, 30000);

  it("one huge ToUnicode map shared by 200 fonts", async () => {
    const map = flate(Buffer.concat([Buffer.from("1 beginbfchar\n"), Buffer.alloc(12 * 2_500_000, "<41> <0041>\n"), Buffer.from("endbfchar\n")]));
    const fonts = Array.from({ length: 200 }, () => "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>");
    const names = fonts.map((_, i) => `/G${i} ${7 + i} 0 R`).join(" ");
    const content = flate(HELLO + `BT 72 600 Td ${fonts.map((_, i) => `/G${i} 12 Tf (A) Tj`).join(" ")} ET`);
    await survives(one(content, [map, ...fonts], `/Font << /F1 5 0 R ${names} >>`));
  }, 30000);

  it("one huge TJ array", async () => {
    await survives(one(flate(Buffer.concat([Buffer.from(`${HELLO}BT /F1 12 Tf 72 600 Td [`), Buffer.alloc(28e6, "(a) "), Buffer.from("] TJ ET")]))));
  }, 30000);

  it("300 pages sharing 30 MB of numbers", async () => {
    const objs = [CATALOG, `<< /Type /Pages /Kids [${"3 0 R ".repeat(300)}] /Count 300 >>`, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>", flate(Buffer.alloc(30e6, "0 "))];
    await survives(assemble(objs));
  }, 30000);

  it("12 MB of comment signs", async () => {
    await survives(Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(11.9e6, "%")]));
  }, 30000);

  it("a page tree that names the same pages millions of times", async () => {
    const kids = (n: number) => `${n} 0 R `.repeat(3000);
    await survives(assemble([CATALOG, `<< /Type /Pages /Kids [${kids(3)}] >>`, `<< /Type /Pages /Kids [${kids(4)}] >>`, "<< /Type /Page /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>", flate(HELLO), FONT]));
  }, 30000);

  it("unpacks at most 200 MB from one file", async () => {
    // 150 pages, each with its own 2 MB of drawing: 300 MB in all
    const packed = (i: number) => flate(Buffer.concat([Buffer.from(`BT /F1 12 Tf 72 720 Td (page ${i} has plenty of readable letters here) Tj ET\n`), Buffer.alloc(2e6, " ")]));
    const objs: Obj[] = [CATALOG, "", FONT];
    const kids: string[] = [];
    for (let i = 1; i <= 150; i++) {
      objs.push(packed(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${objs.length + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
      kids.push(`${objs.length} 0 R`);
    }
    objs[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count 150 >>`;
    const r = await pdfPages(assemble(objs));
    const filled = r.pages.filter((p) => p.trim()).length;
    expect(r.total).toBe(150);
    expect(filled).toBeGreaterThan(50);
    expect(filled).toBeLessThanOrEqual(100);
  }, 60000);
});

// ======================================================================================================================
describe("letters a font gives no map for are marked, never dropped", () => {
  // F2: a Type0 font with no ToUnicode, so its codes say nothing
  const NOMAP: Obj[] = ["<< /Type /Font /Subtype /Type0 /BaseFont /Made-Up /Encoding /Identity-H /DescendantFonts [7 0 R] >>", "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Made-Up /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 >>"];
  const hidden = (n: number) => `/F2 12 Tf <${Array.from({ length: n }, (_, i) => (36 + i).toString(16).padStart(4, "0")).join("")}> Tj /F1 12 Tf`;
  const page = async (body: string) => (await pdfPages(one(flate(`BT /F1 12 Tf 72 700 Td ${body} ET`), NOMAP, "/Font << /F1 5 0 R /F2 6 0 R >>"))).pages[0];

  it("'is not deductible' can't turn into 'is deductible'", async () => {
    expect(await page(`(The made up fee in this example is ) Tj ${hidden(3)} ( deductible for the student) Tj`)).toBe("The made up fee in this example is � deductible for the student");
  });

  it("one mark for a run, however long, and one for each run", async () => {
    const got = await page(`(the first readable words of this line ) Tj ${hidden(3)} ${hidden(2)} ( and then more readable words ) Tj ${hidden(4)} ( at the very end) Tj`);
    expect(got).toBe("the first readable words of this line � and then more readable words � at the very end");
  });

  it("more than a third of the page unknown: the page is empty", async () => {
    expect(await page(`(abcdefghij klmnopqrst ) Tj ${hidden(20)}`)).toBe("");
    const mostly = await page(`(abcdefghij klmnopqrst abcdefghij klmnopqrst ) Tj ${hidden(8)}`);
    expect(mostly).toBe("abcdefghij klmnopqrst abcdefghij klmnopqrst �");
  });

  it("a line with a mark is still found", async () => {
    const got = await page(`(Interest on a made up student loan is ) Tj ${hidden(3)} ( deductible here) Tj`);
    const pieces = cutPieces("k", { kind: "pdf", pages: [got] });
    const ix: ClassIndex = { v: 1, classId: "c", at: 0, more: 0, files: [{ key: "k", title: "Notes", path: "Unit", url: "/k", stamp: "s", at: 0, status: "ok", why: "", source: "d2l", units: [], pieces }] };
    expect(findPieces(ix, "is loan interest deductible")[0]?.piece.text).toContain("�");
  });
});
