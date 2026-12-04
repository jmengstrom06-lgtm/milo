// What a downloaded course file really is, and its words. A D2L "file" can be anything: a Word doc, slides, a PDF,
// a web page, a spreadsheet, a picture. Only real words may reach the AI or be cited as a source. No library for
// the Office files: they are zips, read here with node's zlib. Pure (tests/officeText.test.ts).
import zlib from "node:zlib";
import { PDFDocument } from "pdf-lib";

/** The files inside a zip, from its central directory (sizes there are right even when the writer streamed). */
export function zipEntries(buf: Buffer): Map<string, () => Buffer> {
  const out = new Map<string, () => Buffer>();
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) return out;
  const n = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let k = 0; k < n && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; k++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    out.set(name, () => {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data, { maxOutputLength: 30e6 });
    });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
const unxml = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)));

/** The words on a PowerPoint's slides, in slide order ("Slide 3: ..."), with the speaker notes. "" if it has none. */
export function pptxText(buf: Buffer): string {
  let files: Map<string, () => Buffer>;
  try {
    files = zipEntries(buf);
  } catch {
    return "";
  }
  const num = (n: string) => Number(n.match(/(\d+)\.xml$/)?.[1] ?? 0);
  const words = (name: string) => {
    try {
      const xml = files.get(name)!().toString("utf8");
      // one line per paragraph, the runs of a paragraph joined
      return [...xml.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)].map((p) => unxml([...p[0].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => t[1]).join("")).trim()).filter(Boolean).join("\n");
    } catch {
      return "";
    }
  };
  const slides = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
  const out: string[] = [];
  for (const s of slides) {
    const body = words(s);
    const note = files.has(`ppt/notesSlides/notesSlide${num(s)}.xml`) ? words(`ppt/notesSlides/notesSlide${num(s)}.xml`).replace(/^\d+$/gm, "").trim() : "";
    if (body || note) out.push(`Slide ${num(s)}: ${body}${note ? `\nNotes: ${note}` : ""}`);
  }
  return out.join("\n\n");
}

/** Real words, not a binary file read as if it were text: almost every character printable, and some letters. */
export function looksLikeText(s: string): boolean {
  const t = String(s ?? "").slice(0, 20000);
  if (t.trim().length < 20) return false;
  let bad = 0;
  let letters = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 0xfffd || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad++;
    else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) letters++;
  }
  return bad / t.length < 0.02 && letters / t.length > 0.3;
}

export type FileKind = "docx" | "pptx" | "pdf" | "text" | "other";
/** What the bytes are (by what's in them, then the extension). */
export function fileKind(buf: Buffer, ext = ""): FileKind {
  const e = ext.toLowerCase();
  if (buf.subarray(0, 4).toString("latin1") === "%PDF") return "pdf";
  if (buf.subarray(0, 2).toString("latin1") === "PK") {
    if (buf.includes("ppt/slides/")) return "pptx";
    if (buf.includes("word/document.xml")) return "docx";
    return "other"; // a spreadsheet, a zip
  }
  if (/^(png|jpe?g|gif|webp|heic|bmp|tiff?|mp[34]|mov|m4a|wav|zip|xlsx?|pptx?|docx?|key|numbers|pages)$/.test(e)) return "other"; // (an old .ppt/.doc/.xls is not a zip: unreadable here)
  if (buf.length < 12) return "text";
  const head = buf.subarray(0, 12);
  if (head[0] === 0x89 || head[0] === 0xff || head.subarray(0, 3).toString("latin1") === "GIF" || head.readUInt32BE(0) === 0xd0cf11e0) return "other";
  return "text";
}
/** A web page or text file as plain words; "" when it isn't really text. */
export function plainText(buf: Buffer): string {
  const t = buf.toString("utf8").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return looksLikeText(t) ? unxml(t) : "";
}

export type CappedPdf = { name: string; b64: string; pages: number; bytes: number };
/** Keep one study guide to one bounded AI call: at most `files` PDFs, `maxBytes` in all and `maxPages` pages in
 *  all (the pages split evenly, each PDF's first pages). A PDF that can't be opened or doesn't fit is left out, so
 *  it is never cited. */
export async function capPdfs(pdfs: { name: string; b64: string }[], lim: { files?: number; maxBytes?: number; maxPages?: number } = {}): Promise<CappedPdf[]> {
  const files = lim.files ?? 2;
  const maxBytes = lim.maxBytes ?? 8e6;
  let pagesLeft = lim.maxPages ?? 40;
  let bytesLeft = maxBytes;
  const out: CappedPdf[] = [];
  for (const p of pdfs) {
    if (out.length >= files || pagesLeft <= 0) break;
    try {
      const src = await PDFDocument.load(Buffer.from(p.b64, "base64"), { ignoreEncryption: true });
      const share = Math.max(1, Math.ceil(pagesLeft / (files - out.length)));
      const take = Math.min(src.getPageCount(), share, pagesLeft);
      let b64 = p.b64;
      if (take < src.getPageCount()) {
        const part = await PDFDocument.create();
        for (const pg of await part.copyPages(src, Array.from({ length: take }, (_, i) => i))) part.addPage(pg);
        b64 = Buffer.from(await part.save()).toString("base64");
      }
      const bytes = Math.floor((b64.length * 3) / 4);
      if (bytes > bytesLeft) continue;
      out.push({ name: p.name, b64, pages: take, bytes });
      pagesLeft -= take;
      bytesLeft -= bytes;
    } catch {
      /* not a PDF Milo can open: left out */
    }
  }
  return out;
}
