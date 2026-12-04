// Course files as real words: slides are read, spreadsheets and pictures never pass as text. No library: the
// zips are made here with node's zlib.
import { describe, it, expect } from "vitest";
import zlib from "node:zlib";
import { capPdfs, fileKind, looksLikeText, plainText, pptxText, zipEntries } from "../src/main/officeText";

/** A real zip (deflated entries + central directory). `streamed`: sizes only in the central directory, as some
 *  writers do. */
function zip(files: Record<string, string>, streamed = false): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = zlib.deflateRawSync(Buffer.from(text, "utf8"));
    const n = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(streamed ? 8 : 0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(streamed ? 0 : data.length, 18);
    local.writeUInt32LE(streamed ? 0 : Buffer.byteLength(text), 22);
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
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, cd, end]);
}
const slide = (...paras: string[]) => `<?xml version="1.0"?><p:sld><p:cSld><p:spTree>${paras.map((p) => `<p:sp><p:txBody><a:p>${p.split("|").map((r) => `<a:r><a:t>${r}</a:t></a:r>`).join("")}</a:p></p:txBody></p:sp>`).join("")}</p:spTree></p:cSld></p:sld>`;
const PPTX = {
  "[Content_Types].xml": "<Types/>",
  "ppt/presentation.xml": "<p:presentation/>",
  "ppt/slides/slide2.xml": slide("Margin of error", "ME = z * |sqrt(p-hat(1 - p-hat) / n)"),
  "ppt/slides/slide10.xml": slide("Summary &amp; review"),
  "ppt/slides/slide1.xml": slide("CH08 Confidence Intervals", "Proportions"),
  "ppt/notesSlides/notesSlide2.xml": slide("Remind them: z is 1.96 for 95%", "2"),
};

describe("PowerPoint slides are read as words", () => {
  it("the slide text, in slide order, with the speaker notes", () => {
    const t = pptxText(zip(PPTX));
    expect(t).toBe(["Slide 1: CH08 Confidence Intervals\nProportions", "Slide 2: Margin of error\nME = z * sqrt(p-hat(1 - p-hat) / n)\nNotes: Remind them: z is 1.96 for 95%", "Slide 10: Summary & review"].join("\n\n"));
    expect(looksLikeText(t)).toBe(true);
  });
  it("a zip whose sizes are only in the central directory still reads", () => {
    expect(pptxText(zip(PPTX, true))).toContain("Slide 2: Margin of error");
  });
  it("not a pptx, or a broken one: empty, never junk", () => {
    expect(pptxText(Buffer.from("not a zip at all"))).toBe("");
    expect(pptxText(zip({ "xl/workbook.xml": "<workbook/>" }))).toBe("");
    expect(zipEntries(Buffer.alloc(10)).size).toBe(0);
  });
});

describe("what a file really is", () => {
  it("by its bytes first", () => {
    expect(fileKind(zip(PPTX), "")).toBe("pptx");
    expect(fileKind(zip({ "word/document.xml": "<w:document/>" }), "bin")).toBe("docx");
    expect(fileKind(zip({ "xl/workbook.xml": "<workbook/>" }), "xlsx")).toBe("other");
    expect(fileKind(Buffer.from("%PDF-1.7 ..."), "")).toBe("pdf");
    expect(fileKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2]), "")).toBe("other");
    expect(fileKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1]), "jpg")).toBe("other");
    expect(fileKind(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0, 0]), "ppt")).toBe("other"); // old binary Office
    expect(fileKind(Buffer.from("<html><body><p>Chapter 6 notes</p></body></html>"), "html")).toBe("text");
  });
  it("a web page becomes its words; bytes that aren't text become nothing", () => {
    expect(plainText(Buffer.from("<html><style>p{color:red}</style><p>The normal distribution is symmetric &amp; bell shaped.</p></html>"))).toBe("The normal distribution is symmetric & bell shaped.");
    expect(plainText(zlib.deflateRawSync(Buffer.from("x".repeat(5000) + Math.random())))).toBe("");
    expect(looksLikeText(zip({ "xl/workbook.xml": "<workbook/>".repeat(50) }).toString("utf8"))).toBe(false);
  });
});

describe("capPdfs", () => {
  it("a file, size and page cap; a PDF that can't be opened is left out", async () => {
    const { PDFDocument } = await import("pdf-lib");
    const pdf = async (pages: number) => {
      const d = await PDFDocument.create();
      for (let i = 0; i < pages; i++) d.addPage([200, 200]);
      return Buffer.from(await d.save()).toString("base64");
    };
    const out = await capPdfs([{ name: "broken", b64: Buffer.from("nope").toString("base64") }, { name: "a", b64: await pdf(5) }, { name: "b", b64: await pdf(60) }, { name: "c", b64: await pdf(3) }]);
    expect(out.map((p) => [p.name, p.pages])).toEqual([["a", 5], ["b", 35]]);
    expect(await capPdfs([{ name: "a", b64: await pdf(5) }], { maxBytes: 100 })).toEqual([]);
  });
});
