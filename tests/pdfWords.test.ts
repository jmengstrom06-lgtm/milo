import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-pdfwords" } }));
import { PDFDocument, StandardFonts } from "pdf-lib";
import { onlyWords, pdfForAI, type PdfBlock } from "../src/main/pdfWords";

const LINE = "The working class of the city grew quickly while wages stayed low and people moved closer to the mills";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
type Kind = "words" | "caption" | "picture" | "logo" | "graph" | "title" | "form";
async function pdf(kinds: Kind[], logo = false) {
  const d = await PDFDocument.create({ updateMetadata: false }), font = await d.embedFont(StandardFonts.Helvetica), pic = await d.embedPng(PNG), other = await d.embedPng(PNG);
  // (the size a page sees is the picture's own: make one big, by name)
  const small = await PDFDocument.create(); small.addPage([50, 50]).drawText("x");
  const [form] = await d.embedPdf(await small.save());
  for (const [i, k] of kinds.entries()) {
    const p = d.addPage([612, 792]);
    p.drawText(`Page number ${i + 1}`, { x: 50, y: 760, size: 11, font });
    if (k !== "title") for (let n = 0; n < 8; n++) p.drawText(LINE, { x: 40, y: 720 - n * 16, size: 10, font });
    if (k === "caption") p.drawText("Figure 3 shows the growth", { x: 50, y: 500, size: 11, font });
    if (k === "graph") for (let n = 0; n < 80; n++) p.drawLine({ start: { x: 50 + n, y: 200 }, end: { x: 51 + n, y: 210 + n } });
    if (k === "form") p.drawPage(form, { x: 50, y: 100 });
    if (logo) p.drawImage(pic, { x: 500, y: 700, width: 40, height: 40 });
    if (k === "picture") p.drawImage(other, { x: 50, y: 100, width: 300, height: 200 });
  }
  await d.flush();
  for (const im of [pic, other]) {
    const s = d.context.lookup(im.ref) as unknown as { dict: { set: (k: unknown, v: unknown) => void } };
    const { PDFName, PDFNumber } = await import("pdf-lib");
    s.dict.set(PDFName.of("Width"), PDFNumber.of(400)), s.dict.set(PDFName.of("Height"), PDFNumber.of(300));
  }
  return Buffer.from(await d.save()).toString("base64");
}
const words = (b: PdfBlock[]) => b.flatMap((x) => (x.type === "text" ? [x.text] : [])).join("");
const count = async (b: PdfBlock[]) => { const d = b.find((x) => x.type === "document"); return d?.type === "document" ? (await PDFDocument.load(Buffer.from(d.source.data, "base64"))).getPageCount() : 0; };

beforeEach(() => vi.stubEnv("MILO_SAVE_PDF_WORDS", "1"));
afterEach(() => vi.unstubAllEnvs());
describe("a PDF for the AI", () => {
  it("switched off: the file, as always", async () => {
    vi.stubEnv("MILO_SAVE_PDF_WORDS", "0");
    const b = await pdf(["words"]);
    expect(await pdfForAI(b, "Ch 1")).toEqual([{ type: "document", title: "Ch 1", source: { type: "base64", media_type: "application/pdf", data: b } }]);
  });
  it("pages of words go as words, every one of them, in order", async () => {
    const r = await pdfForAI(await pdf(["words", "words", "words"]));
    expect(r.map((x) => x.type)).toEqual(["text"]);
    expect(words(r).match(/Page number \d/g)).toEqual(["Page number 1", "Page number 2", "Page number 3"]);
    expect(words(r).split("closer to the mills").length - 1).toBe(24);
  });
  it.each(["caption", "picture", "graph", "title", "form"] as Kind[])("a page with a %s goes as it is, and its place is said", async (k) => {
    const r = await pdfForAI(await pdf(["words", "words", k, "words"]));
    expect(await count(r)).toBe(1);
    expect(words(r)).toContain("[Page 3: page 1 of the attached PDF]");
    expect(words(r)).toContain("Page number 4");
  });
  it("a logo on every page is not a figure, a picture beside it is", async () => {
    expect((await pdfForAI(await pdf(["words", "words", "words", "words"], true))).map((x) => x.type)).toEqual(["text"]);
    expect(await count(await pdfForAI(await pdf(["words", "words", "picture", "words"], true)))).toBe(1);
  });
  it("mostly to look at, unreadable, cut or broken: the whole file", async () => {
    const a = await pdf(["picture", "graph", "words"]), b = await pdf(["words", "words"]);
    expect((await pdfForAI(a))[0]).toMatchObject({ type: "document", source: { data: a } });
    const page = LINE.repeat(4);
    for (const r of [{ pages: [], total: 2, why: "locked" as const }, { pages: ["", ""], total: 2, why: "scanned" as const }, { pages: [page], total: 2, why: "" as const, cut: { by: "size" as const, read: 1 } }, { pages: [page], total: 2, why: "" as const }])
      expect(await pdfForAI(b, undefined, async () => r)).toHaveLength(1);
    expect(await pdfForAI("bm90IGEgcGRm")).toMatchObject([{ type: "document" }]);
    expect(await pdfForAI(b, undefined, async () => { throw new Error("x"); })).toMatchObject([{ type: "document" }]);
  });
  it("the same file gives the same bytes (what was read once is found again)", async () => {
    const b = await pdf(["words", "words", "picture"]);
    expect(await pdfForAI(b)).toEqual(await pdfForAI(b));
  });
  it("tables, formulas and lost letters are never only words", () => {
    const t = `${LINE}. ${LINE}. ${LINE}.`;
    expect(onlyWords(t)).toBe(true);
    for (const x of ["See the table below", "x² = 4", "∑ x", "a \ufffd b", "Sales  100  200  300", "Revenue 1,200 900 850", "Rent $400 $500 $600"]) expect([x, onlyWords(`${t}\n${x}`)]).toEqual([x, false]);
    expect(onlyWords("Short")).toBe(false);
  });
});
