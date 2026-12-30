// A file the student picked or dropped, turned into words Milo can read, in parts with a name ("Page 3", "Slide 2", "Sheet1").
// Everything happens on this Mac. Said plainly when one can't be read. The window hands over the bytes, never a path.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { log as bb } from "./blackbox";
import { fileKind, looksLikeText, plainText, pptxText, unxml, zipEntries } from "./officeText";
import { pdfPages } from "./pdfText";
import { docxText } from "./docxText";

export const FILE_MAX = 40 * 1024 * 1024;
export type Part = { label: string; text: string };
export type FileWords =
  | { ok: true; title: string; kind: "pdf" | "slides" | "word" | "sheet" | "text"; parts: Part[]; /** pages that are pictures: they can still be put up as pictures */ scan?: true; /** what was left out */ cut?: string }
  | { ok: true; title: string; kind: "picture"; parts: []; /** a picture this window can't open, made into one it can */ src?: string }
  | { ok: false; title: string; why: string };

const PART = 3000, ALL = 400_000;
/** Long words in pieces of about a page, cut between paragraphs. (pure) */
export function inParts(text: string, name = "Part"): Part[] {
  const out: string[] = [];
  let now = "";
  for (const p of text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().split(/\n(?=\n)|\n/)) {
    if (now.length + p.length > PART && now.trim()) (out.push(now.trim()), (now = ""));
    let rest = p;
    while (rest.length > PART) (out.push(rest.slice(0, PART)), (rest = rest.slice(PART)));
    now += `${rest}\n`;
  }
  if (now.trim()) out.push(now.trim());
  return out.map((t, i) => ({ label: out.length > 1 ? `${name} ${i + 1}` : "", text: t }));
}
/** Rows as a table (Milo reads it as one, and the screen draws it as one). (pure) */
export function asTable(rows: string[][]): string {
  const l = rows.map((r) => Array.from(r, (c) => (c ?? "").trim().replace(/\s+/g, " ").replace(/\|/g, "/"))).filter((r) => r.some(Boolean));
  const wide = Math.min(60, Math.max(0, ...l.map((r) => r.length)));
  const line = (r: string[]) => `| ${Array.from({ length: wide }, (_, i) => r[i] ?? "").join(" | ")} |`;
  return l.length ? [line(l[0]), `|${" --- |".repeat(wide)}`, ...l.slice(1).map(line)].join("\n") : "";
}
/** The first of a long table, whole rows only, and it says so (Milo must not take it for all of it). */
const firstOf = (t: string) => (t.length <= 60_000 ? t : `${t.slice(0, t.lastIndexOf("\n", 60_000))}\n\nThe table goes on. This is only the first part.`);
const BIG_SHEET = "It's a big one. I read the first part of it, not every row.";
/** A CSV's rows. Quotes can hold commas and line breaks. (pure) */
export function csvRows(raw: string, by = ","): string[][] {
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  const s = raw.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < s.length && rows.length <= 2000; i++) {
    const c = s[i];
    if (quoted) c !== '"' ? (cell += c) : s[i + 1] === '"' ? ((cell += c), i++) : (quoted = false);
    else if (c === '"' && !cell) quoted = true;
    else if (c === by || c === "\n") (rows.at(-1)!.push(cell), (cell = ""), c === "\n" && rows.push([]));
    else cell += c;
  }
  rows.at(-1)!.push(cell);
  return rows;
}
/** A spreadsheet's cells, a row a line. Formulas show what they worked out to. Bounded like the slides. */
export function xlsxSheets(buf: Buffer): { parts: Part[]; cut: boolean } {
  const files = zipEntries(buf);
  let left = 90e6, cut = false;
  const read = (n: string) => {
    const f = files.get(n);
    if (f && left <= 0) cut = true;
    if (!f || left <= 0) return "";
    // too big to open whole: its first part, as much as fits
    for (let all = f.data(), n = all.length; n > 200 || n === all.length; n = Math.floor(n / 2)) {
      try {
        const raw = f.method === 0 ? all.subarray(0, 25e6) : zlib.inflateRawSync(all.subarray(0, n), { maxOutputLength: Math.min(25e6, left), finishFlush: zlib.constants.Z_SYNC_FLUSH });
        left -= raw.length;
        if (n < all.length || raw.length >= 25e6) cut = true;
        return raw.toString("utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ERR_BUFFER_TOO_LARGE") return "";
      }
    }
    return "";
  };
  const tag = (x: string, t: string) => [...x.matchAll(new RegExp(`<${t}(?: [^>]*)?>([^<]*)</${t}>`, "g"))].map((m) => unxml(m[1])).join("");
  const shared = read("xl/sharedStrings.xml").split("</si>").map((s) => tag(s, "t"));
  // which file each sheet is in is its own list: after sheets are moved around, the numbers don't say it
  const attr = (x: string, a: string) => unxml(new RegExp(`\\b${a}="([^"]*)"`).exec(x)?.[1] ?? "");
  const where = new Map([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship [^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target").replace(/^\/?(?:xl\/)?/, "xl/")]));
  const listed = [...read("xl/workbook.xml").matchAll(/<sheet [^>]*>/g)].map((m, i) => ({ name: attr(m[0], "name"), file: where.get(attr(m[0], "r:id")) ?? `xl/worksheets/sheet${i + 1}.xml` }));
  if (listed.length > 20) cut = true;
  const parts = listed
    .filter((s) => files.has(s.file))
    .slice(0, 20)
    .flatMap(({ name, file }, i) => {
      const all = read(file).split("</row>");
      if (all.length > 2001) cut = true;
      const rows = all.slice(0, 2000).map((row) => {
        const cells: string[] = [];
        row
          .split("</c>")
          .forEach((c) => {
            const at = c.lastIndexOf("<c ");
            if (at < 0) return;
            const cell = c.slice(at), t = /^<c [^>]*?\bt="(\w+)"/.exec(cell)?.[1], v = tag(cell, "v");
            const text = t === "s" ? shared[Number(v)] ?? "" : t === "inlineStr" ? tag(cell, "t") : v;
            const col = [.../\br="([A-Z]+)\d+"/.exec(cell)?.[1] ?? ""].reduce((k, l) => k * 26 + l.charCodeAt(0) - 64, 0) - 1;
            if (text.trim()) cells[col >= 0 && col < 60 ? col : Math.min(cells.length, 60)] = text;
          });
        return cells; // (an empty cell keeps its place, so each number stays under its heading)
      });
      const text = firstOf(asTable(rows));
      if (text.endsWith("only the first part.")) cut = true;
      return text ? [{ label: name || `Sheet ${i + 1}`, text }] : [];
    });
  return { parts, cut };
}
const run = (cmd: string, args: string[]) => new Promise<string | null>((go) => execFile(cmd, args, { maxBuffer: 50e6, timeout: 20_000 }, (e, out) => go(e ? null : String(out))));
/** Run one of the Mac's own tools on the bytes, in a private folder that is gone afterwards. */
async function withFile<T>(buf: Buffer, ext: string, f: (file: string, dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "milo-file-"));
  try {
    const file = path.join(dir, `in.${ext}`);
    await fs.promises.writeFile(file, buf, { mode: 0o600 });
    return await f(file, dir);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
const PICTURES = /^(png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/;

export async function fileWords(name: string, buf: Buffer): Promise<FileWords> {
  const base = path.basename(String(name ?? "")).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, 200);
  const ext = path.extname(base).slice(1).toLowerCase(), title = (ext ? base.slice(0, -ext.length - 1) : base).trim() || "A file";
  const no = (why: string): FileWords => ({ ok: false, title: base || title, why });
  if (!buf.length) return no("It's empty.");
  if (buf.length > FILE_MAX) return no("It's too big. 40 MB is the most I can read.");
  const done = (kind: "pdf" | "slides" | "word" | "sheet" | "text", parts: Part[], more: { scan?: true; cut?: string } = {}): FileWords => {
    let left = ALL;
    const kept = parts.filter((p) => p.text.trim()).flatMap((p) => (left > 0 ? [{ label: p.label, text: p.text.slice(0, (left -= p.text.length) < 0 ? p.text.length + left : undefined) }] : []));
    if (!kept.length && !more.scan) return no("I couldn't find any words in it.");
    bb("file", "read", { kind, parts: kept.length, bytes: buf.length, scan: !!more.scan });
    return { ok: true, title, kind, parts: kept, ...more, ...(left <= 0 && !more.cut ? { cut: "It's very long. I kept the first part." } : {}) };
  };
  try {
    if (PICTURES.test(ext)) {
      if (!/^(heic|heif|tiff?|bmp)$/.test(ext)) return { ok: true, title, kind: "picture", parts: [] }; // (the window opens it itself)
      const src = await withFile(buf, ext, async (f, dir) => ((await run("/usr/bin/sips", ["-s", "format", "jpeg", "-Z", "2000", f, "--out", path.join(dir, "out.jpg")])) === null ? null : fs.promises.readFile(path.join(dir, "out.jpg")).catch(() => null)));
      return src ? { ok: true, title, kind: "picture", parts: [], src: `data:image/jpeg;base64,${src.toString("base64")}` } : no("I couldn't open that picture.");
    }
    const kind = fileKind(buf, ext);
    if (kind === "pdf") {
      const r = await pdfPages(buf);
      if (r.why === "locked") return no("It's locked with a password. Save a copy without one, then add that.");
      const pages = r.pages.map((t, i) => ({ label: `Page ${i + 1}`, text: t }));
      if (r.why && r.why !== "scanned" && !pages.some((p) => p.text.trim())) return no("I couldn't open it. The file looks damaged.");
      return done("pdf", pages, { ...(r.why === "scanned" ? { scan: true as const } : {}), ...(r.cut ? { cut: `I read ${r.cut.read} of its ${r.total} pages.` } : {}) });
    }
    if (kind === "pptx") return done("slides", (await pptxText(buf)).split(/\n\n(?=Slide \d+: )/).map((s) => ({ label: /^Slide \d+/.exec(s)?.[0] ?? "", text: s.replace(/^Slide \d+: /, "") })));
    if (kind === "docx" || /^(docx?|rtf|odt)$/.test(ext)) {
      const text = (kind === "docx" && docxText(buf)) || (await withFile(buf, ext || "docx", (f) => run("/usr/bin/textutil", ["-convert", "txt", "-stdout", f]))) || "";
      return done("word", inParts(text));
    }
    if (/^xls[xm]$/.test(ext)) {
      const x = xlsxSheets(buf);
      return done("sheet", x.parts, x.cut ? { cut: BIG_SHEET } : {});
    }
    if (/^(pages|key|numbers)$/.test(ext)) return no(`I can't open ${ext === "key" ? "Keynote" : ext === "pages" ? "Pages" : "Numbers"} files. In that app: File, Export To, PDF. Then add the PDF.`);
    if (/^(ppt|xls)$/.test(ext)) return no("That's an older Office file. Open it, save it as a new one or a PDF, then add that.");
    if (kind === "text") {
      const raw = buf.toString("utf8");
      if (ext === "csv" || ext === "tsv") {
        const rows = csvRows(raw.slice(0, 2e6), ext === "tsv" ? "\t" : ","), text = firstOf(asTable(rows));
        return done("sheet", [{ label: "", text }], raw.length > 2e6 || rows.length > 2000 || text.length > 60_000 ? { cut: BIG_SHEET } : {});
      }
      const text = /^html?$/.test(ext) ? plainText(buf) : looksLikeText(raw) || (/^(txt|md|tex|py|js|java|c|cpp|r|sql|json)$/.test(ext) && !raw.includes("\u0000") && !raw.includes("\ufffd")) ? raw : "";
      if (text.trim()) return done("text", inParts(text));
    }
    return no("I can read PDF, Word, PowerPoint, Excel, text files and pictures.");
  } catch (e) {
    bb("file", "failed", { error: (e as Error).name });
    return no("I couldn't open it. The file looks damaged.");
  }
}
