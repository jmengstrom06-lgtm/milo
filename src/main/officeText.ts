// What a downloaded course file really is, and its words. A D2L "file" can be anything: a Word doc, slides, a PDF,
// a web page, a spreadsheet, a picture. Only real words may reach the AI or be cited as a source. No library for
// the Office files: they are zips, read here with node's zlib. Pure (tests/officeText.test.ts).
import zlib from "node:zlib";
import { PDFDocument } from "pdf-lib";

type Entry = { method: number; data: () => Buffer };
/** The files inside a zip, from its central directory (sizes there are right even when the writer streamed).
 *  Nothing is inflated here. */
export function zipEntries(buf: Buffer): Map<string, Entry> {
  const out = new Map<string, Entry>();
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
    out.set(name, {
      method,
      data: () => {
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        return buf.subarray(start, start + size);
      },
    });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
const inflate = (data: Buffer, max: number) => new Promise<Buffer>((ok, no) => zlib.inflateRaw(data, { maxOutputLength: max }, (e, b) => (e ? no(e) : ok(b))));
/** One pass over the entities (names are case-sensitive, as in XML), so "&amp;lt;" stays the text "&lt;" (decoding "&amp;" first would turn it into "<"). */
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const unxml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos|#[xX][0-9a-fA-F]{1,8}|#\d{1,10});/g, (m, e: string) =>
    e[0] === "#" ? codePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : NAMED[e] ?? m,
  );
/** A character from its number, or nothing when the number isn't one ("&#99999999;" on a broken page). */
const codePoint = (n: number) => (Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "");

export const PPTX_LIMITS = { inflate: 60e6, slides: 300, chars: 80000 };
/** The paragraphs of one slide's XML, one line each. A plain forward scan (no backtracking): an unclosed tag in a
 *  broken file costs one pass, not a quadratic one. (pure) */
export function slideWords(xml: string): string {
  const lines: string[] = [];
  let at = 0;
  while (at < xml.length) {
    const end = xml.indexOf("</a:p>", at);
    const stop = end < 0 ? xml.length : end;
    // only this paragraph's own text is searched, so the whole slide is one pass however many paragraphs it has
    const para = xml.slice(at, stop);
    at = stop + 6;
    if (para.length < 12) continue; // too short to hold "<a:t>x</a:t>"
    let line = "";
    let i = 0;
    for (;;) {
      const open = para.indexOf("<a:t", i);
      if (open < 0) break;
      const gt = para.indexOf(">", open);
      if (gt < 0) break;
      const tag = para.slice(open, gt + 1);
      if (tag !== "<a:t>" && !tag.startsWith("<a:t ")) { i = gt + 1; continue; } // <a:tbl>, <a:tc>...
      const close = para.indexOf("</a:t>", gt);
      if (close < 0) break;
      line += para.slice(gt + 1, close);
      i = close + 6;
    }
    line = unxml(line).trim();
    if (line) lines.push(line);
  }
  return lines.join("\n");
}
/** The words on a PowerPoint's slides, in slide order ("Slide 3: ..."), with the speaker notes. "" if it has none.
 *  Bounded: at most 300 slides, 60 MB inflated in all, and it stops once it has enough text. Inflating is async and
 *  it yields between slides, so a huge deck never freezes Milo. */
export async function pptxText(buf: Buffer, lim = PPTX_LIMITS): Promise<string> {
  let files: Map<string, Entry>;
  try {
    files = zipEntries(buf);
  } catch {
    return "";
  }
  const num = (n: string) => Number(n.match(/(\d+)\.xml$/)?.[1] ?? 0);
  let left = lim.inflate;
  const words = async (name: string) => {
    const f = files.get(name);
    if (!f || left <= 0) return "";
    try {
      const raw = f.method === 0 ? f.data() : await inflate(f.data(), Math.min(20e6, left));
      left -= raw.length;
      return slideWords(raw.toString("utf8"));
    } catch (e) {
      if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") left = 0; // over the cap: stop reading this deck
      return ""; // a broken slide: skipped
    }
  };
  const slides = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b)).slice(0, lim.slides);
  const out: string[] = [];
  let chars = 0;
  for (const s of slides) {
    if (chars >= lim.chars || left <= 0) break;
    const body = await words(s);
    const note = files.has(`ppt/notesSlides/notesSlide${num(s)}.xml`) ? (await words(`ppt/notesSlides/notesSlide${num(s)}.xml`)).replace(/^\d+$/gm, "").trim() : "";
    if (body || note) out.push(`Slide ${num(s)}: ${body}${note ? `\nNotes: ${note}` : ""}`);
    chars += body.length + note.length;
    await new Promise<void>((r) => setImmediate(r));
  }
  return out.join("\n\n").slice(0, lim.chars);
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
/** Every "<...>" out, `by` in its place. One pass (as slideWords): a file of "<" with no ">" costs one look, not one
 *  for each of them. (pure) */
export function dropTags(s: string, by: string): string {
  const out: string[] = [];
  let at = 0;
  for (let i = s.indexOf("<"); i >= 0; i = s.indexOf("<", i)) {
    if (s[i + 1] === ">") { i++; continue; } // "<>" is no tag
    const end = s.indexOf(">", i + 1);
    if (end < 0) break;
    out.push(s.slice(at, i), by);
    at = i = end + 1;
  }
  return out.join("") + s.slice(at);
}
/** The code and the styles inside a web page out, also in one pass. */
function dropScripts(s: string): string {
  const out: string[] = [];
  let at = 0;
  const never = new Set<string>(); // a tag whose end is nowhere further on: no need to look again
  const open = /<(script|style)\b/gi;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    const tag = m[1].toLowerCase();
    const gt = s.indexOf(">", open.lastIndex);
    if (gt < 0) break;
    if (never.has(tag)) continue;
    const close = tag === "script" ? /<\/script>/gi : /<\/style>/gi;
    close.lastIndex = gt + 1;
    if (!close.exec(s)) { never.add(tag); continue; }
    out.push(s.slice(at, m.index), " ");
    at = open.lastIndex = close.lastIndex;
  }
  return out.join("") + s.slice(at);
}
/** A web page or text file as plain words; "" when it isn't really text. */
export function plainText(buf: Buffer): string {
  try {
    const t = dropTags(dropScripts(buf.subarray(0, 3e6).toString("utf8")), " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    return looksLikeText(t) ? unxml(t) : "";
  } catch {
    return "";
  }
}

/** A page that D2L or the school sends in a file's place when the sign-in ran out: one with a password field, a short one
 *  whose title or first lines talk of signing in, one that says the session is over, or one with next to no words that
 *  only sends the browser on. `text`: its plain words; `html`: the page itself, when it's at hand. (pure) */
export function signInPage(text: string, html = ""): boolean {
  if (/type\s{0,5}=\s{0,5}["']?password\b/i.test(html)) return true;
  const words = text.trim() ? text.trim().split(/\s+/, 400).length : 0;
  if (words < 60 && (/http-equiv\s{0,5}=\s{0,5}["']?refresh\b/i.test(html) || (/<script\b/i.test(html) && /\blocation(?:\.href)?\s{0,5}=(?!=)|\blocation\.(?:replace|assign)\s{0,5}\(/i.test(html)))) return true;
  if (words < 150 && /\bsession (?:has |is )?(?:expired|timed out|ended)\b|\bauthentication (?:is )?required\b|\b(?:log|sign)[- ]?in to continue\b|\bnetid\b/i.test(text)) return true;
  const top = `${html.match(/<title[^>]{0,200}>([^<]{0,300})/i)?.[1] ?? ""} ${text.slice(0, 300)}`;
  return /\b(?:log[- ]?(?:in|on)|sign[- ]?(?:in|on)|single sign[- ]?on)\b/i.test(top) && words < 400;
}

export type CappedPdf = { name: string; b64: string; pages: number; bytes: number };
/** Keep one study guide to one bounded AI call: at most `files` PDFs, `maxBytes` in all and `maxPages` pages in
 *  all (the pages split evenly, each PDF's first pages). A PDF that can't be opened or doesn't fit is left out, so
 *  it is never cited. */
/** The pages of all of them together. undefined: one of them can't be opened, so nobody knows. */
export async function pdfPages(all: string[]): Promise<number | undefined> {
  const n = await Promise.all(all.map((b64) => PDFDocument.load(Buffer.from(b64, "base64"), { ignoreEncryption: true, updateMetadata: false }).then((d) => d.getPageCount(), () => NaN)));
  return n.some(Number.isNaN) ? undefined : n.reduce((a, b) => a + b, 0);
}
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
