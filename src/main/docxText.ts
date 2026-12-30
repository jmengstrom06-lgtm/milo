// The words in a Word file. Alone in a file of its own, so the phone can read one too (docs/phone.md).
import zlib from "node:zlib";
import { unxml } from "./officeText";
import { unzipStart } from "./pdfText";

/** A Word file is read up to here: a real one is a few MB of XML at most, and this runs in the main process. */
const DOCX_XML = 20e6;
const DOCX_CHARS = 600000;
/** At most this many tags are walked, the rest is cut: a file of only tags would hold the app. */
const DOCX_TAGS = 1_000_000;
/** The XML of a Word file, its first DOCX_XML bytes when it holds more. */
function docXml(data: Buffer, method: number): string {
  if (method === 0) return data.toString("utf8", 0, DOCX_XML);
  try {
    return zlib.inflateRawSync(data, { maxOutputLength: DOCX_XML }).toString("utf8");
  } catch (e) {
    if ((e as { code?: string }).code !== "ERR_BUFFER_TOO_LARGE") throw e;
    return unzipStart(data, DOCX_XML).toString("utf8");
  }
}
/** Its words, tags out, in one pass that stops once there is more than enough. */
function docWords(xml: string): string {
  const enough = DOCX_CHARS * 5; // (runs of spaces and "&lt;" get shorter below)
  let out = "";
  let at = 0;
  let tags = 0;
  for (let i = xml.indexOf("<"); i >= 0 && out.length < enough; i = xml.indexOf("<", at)) {
    const end = xml.indexOf(">", i);
    if (end < 0) break;
    if (++tags > DOCX_TAGS) break;
    const tag = xml.slice(i, end + 1);
    out += xml.slice(at, i) + (tag === "</w:tc>" ? " | " : tag === "</w:p>" ? "\n" : tag === "<w:tab/>" ? " " : "");
    at = end + 1;
  }
  if (tags <= DOCX_TAGS) out += xml.slice(at, at + enough); // (nothing from past the tag cap)
  return unxml(out.slice(0, enough)).replace(/[ \t]+/g, " ").slice(0, DOCX_CHARS);
}
/** The words in a Word file (no library: a .docx is a zip, the text is word/document.xml). */
export function docxText(buf: Buffer): string {
  for (let i = 0; i < buf.length - 30; i++) {
    if (buf.readUInt32LE(i) !== 0x04034b50) continue;
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const nlen = buf.readUInt16LE(i + 26);
    const xlen = buf.readUInt16LE(i + 28);
    const name = buf.toString("utf8", i + 30, i + 30 + nlen);
    if (name !== "word/document.xml") continue;
    const data = buf.subarray(i + 30 + nlen + xlen, i + 30 + nlen + xlen + size);
    return docWords(docXml(data, method));
  }
  return "";
}
