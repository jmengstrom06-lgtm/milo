// Files the student adds to a class themselves (a handout, their own outline). Only the words are kept, in the class's
// index beside the D2L files, never the file. Said plainly when one can't be read.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { classFilesOn, loadIndex, onFilesOff, saveIndex } from "./classFiles";
import { coverage } from "./classGuide";
import { cutPieces, type ClassIndex, type FileEntry } from "./materialIndex";
import { fileKind, looksLikeText, plainText, pptxText } from "./officeText";
import { pdfPages } from "./pdfText";
import { docxText } from "./syllabus";

const MAX = 40 * 1024 * 1024;
export const OWN_KINDS = ["pdf", "pptx", "docx", "txt", "md", "html"];
export type Added = { ok: true; key: string; title: string } | { ok: false; name: string; why: string };

/** Times a class's files were turned off: a file that was being read then is not kept. */
const offs = new Map<string, number>();
onFilesOff((id) => void offs.set(id, (offs.get(id) ?? 0) + 1));

export async function addOwnFile(classId: string, file: string, given?: Buffer): Promise<Added> {
  const name = path.basename(file);
  const no = (why: string): Added => ({ ok: false, name, why });
  const turn = offs.get(classId) ?? 0;
  const ext = path.extname(name).slice(1).toLowerCase();
  if (!classFilesOn(classId)) return no("Class files are off for this class.");
  if (!OWN_KINDS.includes(ext.replace(/^htm$/, "html"))) return no("I can read PDF, PowerPoint, Word, text and web page files.");
  let buf: Buffer;
  let open: fs.promises.FileHandle | undefined;
  if (given && given.length > MAX) return no("It's too big. 40 MB is the most I can read.");
  if (given) buf = given; // (dropped on a window: it hands over the bytes, `file` is only its name)
  else try {
    // (one open file for the check and the reading; a pipe is never waited for)
    open = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const st = await open.stat();
    if (!st.isFile()) return no("I couldn't open it.");
    if (st.size > MAX) return no("It's too big. 40 MB is the most I can read.");
    buf = await open.readFile();
  } catch {
    return no("I couldn't open it.");
  } finally {
    await open?.close().catch(() => {});
  }
  const key = `mine:${createHash("sha1").update(buf).digest("hex")}`;
  const kind = fileKind(buf, ext);
  let pieces: FileEntry["pieces"] = [];
  let cut: FileEntry["cut"];
  try {
    if (kind === "pdf") {
      const r = await pdfPages(buf);
      if (r.why === "locked") return no("It's locked with a password.");
      if (r.why === "scanned") return no("It's a scan or pictures. I can only read files with real text.");
      if (r.why) return no("I couldn't open it. The file looks damaged.");
      if (r.cut) cut = { read: r.cut.read, of: r.total };
      pieces = cutPieces(key, { kind, pages: r.pages });
    } else if (kind === "pptx") pieces = cutPieces(key, { kind, text: await pptxText(buf) });
    else if (kind === "docx") pieces = cutPieces(key, { kind, text: docxText(buf) });
    else if (kind === "text") {
      // (a text file keeps its lines, a web page has none)
      const raw = buf.toString("utf8");
      pieces = cutPieces(key, { kind, text: ext === "txt" || ext === "md" ? (looksLikeText(raw) ? raw : "") : plainText(buf) });
    }
  } catch {
    return no("I couldn't open it. The file looks damaged.");
  }
  if (!pieces.length) return no("I couldn't find any words in it.");
  if (!classFilesOn(classId) || (offs.get(classId) ?? 0) !== turn) return no("Class files are off for this class.");
  const title = name.slice(0, name.length - ext.length - 1).trim() || name;
  const entry: FileEntry = { key, title, path: "", url: "", stamp: key.slice(5), at: Date.now(), status: "ok", why: "", pieces, units: coverage(title)?.units ?? [], source: "mine", ...(cut ? { cut } : {}) };
  const ix: ClassIndex = loadIndex(classId) ?? { v: 1, classId, at: 0, files: [], more: 0 };
  saveIndex({ ...ix, files: [...ix.files.filter((f) => f.key !== key), entry] });
  bb("own_files", "added", { kind, pieces: pieces.length, bytes: buf.length });
  return loadIndex(classId)?.files.some((f) => f.key === key) ? { ok: true, key, title } : no("I couldn't save it on this Mac.");
}
/** The files the student added to a class. */
export const ownFiles = (classId: string): { key: string; title: string }[] => (loadIndex(classId)?.files ?? []).filter((f) => f.source === "mine").map((f) => ({ key: f.key, title: f.title }));
/** Take one out again. Only a file the student added. */
export function removeOwnFile(classId: string, key: string): boolean {
  const ix = loadIndex(classId);
  if (!ix?.files.some((f) => f.source === "mine" && f.key === key)) return false;
  saveIndex({ ...ix, files: ix.files.filter((f) => f.key !== key || f.source !== "mine") });
  return true;
}
