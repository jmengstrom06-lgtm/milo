// Syllabi, read straight from D2L: finds each class's syllabus in its Content (Word, PDF or a D2L page),
// pulls the letter-grade scale (A = 94+ in Stats, not the usual 90), and for classes that don't post grades
// in D2L, the grade weights too. Read once per class, then remembered.

import zlib from "node:zlib";
import { log as bb } from "./blackbox";
import { contentTopics, d2lOrigin, fileBase64, type Course } from "./d2l";
import type { FileRead } from "./materialIndex";
import { fileKind, plainText, pptxText, signInPage, unxml, type FileKind } from "./officeText";
import { unzipStart } from "./pdfText";
import { findBook, readSyllabus, setScheme } from "./gradebook";

export type Scale = { letter: string; min: number }[];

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

const LETTERS = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];
/** "A | 94–100 | A- | 90–93.99 | B+ | 87–89.99 ..." -> [{A,94},{A-,90},{B+,87}...]. No AI. Null if no clear scale. */
export function parseScale(text: string): Scale | null {
  const t = text.replace(/[–—]/g, "-").replace(/\s+/g, " ");
  const found = new Map<string, number>();
  const re = /(?:^|[\s|(:,])([A-DF][+-]?)\s*[|:=(,]?\s*(?:\(?\s*)?(\d{2}(?:\.\d+)?)\s*%?\s*(?:-|to|and above|\+|or (?:higher|above)|%? ?-)\s*(\d{2,3}(?:\.\d+)?)?/g;
  for (const m of t.matchAll(re)) {
    const letter = m[1].toUpperCase();
    const a = +m[2];
    const b = m[3] ? +m[3] : 100;
    if (!LETTERS.includes(letter) || a < 40 || a > 100 || b < a || b > 100.5) continue;
    if (!found.has(letter)) found.set(letter, a);
  }
  // range written high-to-low ("A 100-94")
  if (found.size < 3) {
    for (const m of t.matchAll(/(?:^|[\s|(:,])([A-DF][+-]?)\s*[|:=(,]?\s*(\d{2,3}(?:\.\d+)?)\s*%?\s*-\s*(\d{2}(?:\.\d+)?)/g)) {
      const letter = m[1].toUpperCase();
      const hi = +m[2];
      const lo = +m[3];
      if (LETTERS.includes(letter) && hi > lo && lo >= 40 && hi <= 100.5 && !found.has(letter)) found.set(letter, lo);
    }
  }
  // single cutoffs: "A = 93% and above, A- = 90%, B+ = 87%"
  if (found.size < 3) {
    for (const m of t.matchAll(/(?:^|[\s|(:,])([A-DF][+-]?)\s*(?:=|:|is)\s*(\d{2}(?:\.\d+)?)\s*%/g)) {
      const letter = m[1].toUpperCase();
      if (LETTERS.includes(letter) && !found.has(letter) && +m[2] >= 40 && +m[2] <= 100) found.set(letter, +m[2]);
    }
  }
  if (!found.has("A") || found.size < 3) return null;
  const scale = [...found.entries()].map(([letter, min]) => ({ letter, min }));
  // sanity: better letters need higher scores
  const order = (l: string) => LETTERS.indexOf(l);
  const sorted = [...scale].sort((x, y) => order(x.letter) - order(y.letter));
  for (let i = 1; i < sorted.length; i++) if (sorted[i].min > sorted[i - 1].min) return null;
  return sorted;
}

const tried = new Map<number, number>(); // course id -> when we last looked (don't hammer D2L)

/** Read this class's syllabus from D2L (once), remember its scale (and weights if asked). */
/** How likely a Content item is the syllabus, from its title, its folder path and its type. 0 = no. (pure) */
export function syllabusScore(t: { Title: string; Url: string; path?: string }): number {
  const title = t.Title.toLowerCase();
  const path = (t.path ?? "").toLowerCase();
  const url = t.Url.toLowerCase();
  let s = 0;
  if (/syllab/.test(title)) s += 10;
  if (/syllab/.test(url)) s += 6;
  if (/syllab/.test(path)) s += 6; // a "Syllabus" folder holding "STAT 20103 Fall 2026.pdf"
  if (/course (info|information|outline|overview|policies|guide)|start here|getting started|policies|course schedule/.test(title)) s += 4;
  if (/course (info|information|overview)|start here|getting started|administrative/.test(path)) s += 2;
  if (s && /\.(pdf|docx?)(\?|$)/.test(url)) s += 1;
  return s;
}
const AI_WORDS = /\b(artificial intelligence|generative|chatgpt|gen ?ai|large language|\bai\b (tools?|use|policy)|use of ai|ai-generated)/i;

const extOf = (url: string) => (url.match(/\.(\w+)(?:\?|$)/)?.[1] ?? "").toLowerCase();
/** One course file: what it really is, its words, and the file itself (a PDF's words are read elsewhere). Null: the
 *  download didn't come. */
async function topicFile(portal: string, url: string, tooBig?: () => void): Promise<{ kind: FileKind; text: string; b64: string; buf: Buffer } | null> {
  const b64 = await fileBase64(portal, url, undefined, tooBig).catch(() => null);
  if (!b64) return null;
  const buf = Buffer.from(b64, "base64");
  // by what the file really is: a spreadsheet or a picture read as text is junk, never material (Dec 4 review)
  const kind = fileKind(buf, extOf(url));
  // a .docx, even behind a link with no extension
  const text = kind === "docx" ? docxText(buf) : kind === "pptx" ? await pptxText(buf) : kind === "text" ? plainText(buf) : "";
  return { kind, text, b64, buf };
}
export async function readTopic(portal: string, t: { Title: string; Url: string }): Promise<{ text: string; pdf?: string; title: string; ext: string } | null> {
  const f = await topicFile(portal, t.Url);
  const pdf = f?.kind === "pdf" ? f.b64 : undefined;
  return f && (f.text || pdf) ? { text: f.text, pdf, title: t.Title, ext: extOf(t.Url) } : null;
}
/** Files with no words Milo can read, by name: not even downloaded (a recorded lecture is hundreds of megabytes). */
const WORDLESS = /^(png|jpe?g|gif|webp|heic|bmp|tiff?|mp[34]|m4[av]|mov|avi|wmv|webm|mkv|wav|zip|rar|7z|dmg|exe|xlsx?|xlsm|key|numbers|pages)$/;
/** The same file for the material index: its kind, with a PDF's bytes or the words of the others. What was sent in its
 *  place (a sign-in page) is told apart there. */
export async function readTopicKind(portal: string, t: { Url: string }): Promise<FileRead | null> {
  if (WORDLESS.test(extOf(t.Url))) return { kind: "other" };
  let big = false;
  const f = await topicFile(portal, t.Url, () => (big = true));
  if (!f) return big ? { kind: "big" } : null;
  if (f.kind === "pdf") return { kind: "pdf", pdf: f.buf };
  if (f.kind === "docx" || f.kind === "pptx") return { kind: f.kind, text: f.text };
  if (/^(?:pdf|docx?|pptx?)$/.test(extOf(t.Url))) {
    // the address promises a document, so its bytes must be one. Anything else (a sign-in page, a page that only sends the
    // browser on, nothing readable) came in its place
    const head = f.buf.toString("latin1", 0, 1024);
    if (head.includes("%PDF-")) return { kind: "pdf", pdf: f.buf }; // (some writers put a line before it)
    return /^\xd0\xcf\x11\xe0|^\{\\rtf/.test(head) ? { kind: "other" } : null; // an old Word or PowerPoint file
  }
  return f.kind === "text" ? { kind: "text", text: f.text, signIn: signInPage(f.text, f.buf.toString("utf8", 0, 200000)) } : { kind: f.kind };
}

/** Find a class's syllabus in D2L Content and read it: text (Word/page) or the PDF itself. Null if there isn't one.
 *  Looks at titles AND folder names, tries the best few candidates, and (for the AI policy) prefers the one that
 *  actually mentions AI. Falls back to the course Overview's attached file. `why` says what happened. */
export async function syllabusSource(
  portal: string,
  c: Course,
  opts: { wantAi?: boolean } = {}
): Promise<{ text: string; pdf?: string; title: string; ext: string; why?: string } | null> {
  const topics = await contentTopics(portal, c).catch(() => []);
  const ranked = topics
    .map((t) => ({ t, s: syllabusScore(t) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, opts.wantAi ? 4 : 1);
  let first: Awaited<ReturnType<typeof readTopic>> = null;
  for (const { t } of ranked) {
    const got = await readTopic(portal, t).catch(() => null); // one unreadable page never fails the whole read
    if (!got) continue;
    first ??= got;
    if (!opts.wantAi || got.pdf || AI_WORDS.test(got.text)) return got; // PDFs: the AI reads them; text: must mention AI
  }
  if (first) return first;
  // the course homepage's Overview often has the syllabus attached
  const ov = await courseOverviewFile(portal, c).catch(() => null);
  if (ov) return ov;
  // or it's a "Syllabus" link in the course's top menu (a custom link, often to a file somewhere else)
  const nav = await navbarSyllabus(portal, c).catch((e) => (bb("syllabus", "navbar_failed", { error: (e as Error).message.slice(0, 80) }), null));
  if (nav) return nav;
  bb("syllabus", "not_found", { course: c.short, topics: topics.length, candidates: ranked.length });
  return null;
}

/** The links on a page whose text says syllabus (course menu, homepage widgets). (pure) */
export function syllabusLinks(html: string, origin: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<(?:a|d2l-menu-item-link|d2l-navigation-link[\w-]*)\b[^>]*?\bhref="([^"]+)"[^>]*>([\s\S]{0,300}?)<\/(?:a|d2l-menu-item-link|d2l-navigation-link[\w-]*)>/gi)) {
    const text = m[2].replace(/<[^>]+>/g, " ");
    const attrs = m[0].slice(0, 400);
    if (/syllab/i.test(text) || /(text|title|aria-label)="[^"]*syllab/i.test(attrs)) {
      const href = m[1].replace(/&amp;/g, "&");
      out.push(/^https?:/.test(href) ? href : `${origin}${href.startsWith("/") ? "" : "/"}${href}`);
    }
  }
  return [...new Set(out)];
}
/** Follow the course menu's Syllabus link to the actual document (a file, or a page that points to one). */
async function navbarSyllabus(portal: string, c: Course) {
  const origin = d2lOrigin(portal);
  const b64 = await fileBase64(portal, `${origin}/d2l/home/${c.id}`, 6e6).catch(() => null);
  const links = b64 ? syllabusLinks(Buffer.from(b64, "base64").toString("utf8"), origin) : [];
  bb("syllabus", "navbar_links", { course: c.short, found: links.length });
  for (const url of links.slice(0, 3)) {
    const got = await readTopic(portal, { Title: "Syllabus (course menu)", Url: url });
    if (got?.pdf) return got;
    if (got?.text && got.text.length > 1500 && !/<html|sign in|log in/i.test(got.text.slice(0, 400))) return got;
    // a page that only points at the file: follow its first document link
    const raw = await fileBase64(portal, url, 6e6).catch(() => null);
    const html = raw ? Buffer.from(raw, "base64").toString("utf8") : "";
    const doc = html.match(/(?:href|src)="([^"]+\.(?:pdf|docx?)(?:\?[^"]*)?)"/i)?.[1] ?? html.match(/(?:window\.location|location\.href)\s*=\s*['"]([^'"]+)['"]/i)?.[1] ?? html.match(/<iframe[^>]+src="([^"]+)"/i)?.[1];
    if (doc) {
      const abs = /^https?:/.test(doc) ? doc : `${origin}${doc.startsWith("/") ? "" : "/"}${doc.replace(/&amp;/g, "&")}`;
      const g2 = await readTopic(portal, { Title: "Syllabus (course menu)", Url: abs });
      if (g2 && (g2.pdf || g2.text.length > 1500)) return g2;
    }
    bb("syllabus", "navbar_unreadable", { course: c.short, host: (() => { try { return new URL(url).host; } catch { return ""; } })() });
  }
  return null;
}

/** The file attached to the course Overview (D2L's own "syllabus" spot in many courses). */
async function courseOverviewFile(portal: string, c: Course) {
  const url = `/d2l/api/le/1.100/${c.id}/overview/attachment`;
  const got = await readTopic(portal, { Title: "Course overview", Url: url });
  return got ? { ...got, title: "Course overview attachment" } : null;
}

export async function learnSyllabus(portal: string, c: Course, wantWeights: boolean): Promise<{ scale: Scale | null; weights: boolean }> {
  const known = findBook(c.short);
  if (known?.scheme?.length && (!wantWeights || known.cats.length)) return { scale: known.scheme, weights: !!known.cats.length };
  if (Date.now() - (tried.get(c.id) ?? 0) < 6 * 3600e3) return { scale: known?.scheme ?? null, weights: !!known?.cats.length };
  tried.set(c.id, Date.now());
  const src = await syllabusSource(portal, c);
  if (!src) {
    bb("syllabus", "none", { course: c.short });
    return { scale: null, weights: false };
  }
  const { text, pdf, title: pickTitle, ext } = src;
  const pick = { Title: pickTitle };
  let scale = text ? parseScale(text) : null;
  if (scale) setScheme(c.short, scale);
  bb("syllabus", "read", { course: c.short, file: pick.Title.slice(0, 60), type: ext || "page", scale: scale ? scale.map((s) => `${s.letter}${s.min}`).join(" ") : null });
  // weights (classes that don't post grades in D2L), or a scale the plain read couldn't find: the AI reads it
  if (wantWeights || (!scale && (text || pdf))) {
    const r = await readSyllabus(c.short, { pageText: text || undefined, pdf }).catch(() => ({ ok: false, text: "" }));
    const b = findBook(c.short);
    if (!scale && b?.scheme?.length) scale = b.scheme;
    return { scale, weights: r.ok && !!b?.cats.length };
  }
  return { scale, weights: !!known?.cats.length };
}
