// From something Milo made to a file on this Mac: Word, PowerPoint, Excel, PDF, CSV, a picture. Saved to Downloads, never over
// another file, opened only with the student's click. And a copy in their Google Drive when they ask for one.
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, shell } from "electron";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { did } from "./activityLog";
import { log as bb } from "./blackbox";
import { chartSvg, deckPage, docPage, sheetOf } from "./docHtml";
import { docFromWords, docWords, readDeck, readDoc, type Block, type Chart, type Deck, type Doc } from "./docShape";
import { patchDocx } from "./docxPatch";
import { docxFile } from "./docxFile";
import { canFile, driveMake, googleStatus, GoogleNotConnected } from "./google";
import { allNotes } from "./kitipc";
import { listItems, type LibItem } from "./library";
import { sizeOf } from "./deckLayout";
import { pptxFile } from "./pptxFile";
import { readGrid, shown } from "./sheetMath";
import { csvFile, xlsxFile } from "./xlsxFile";

export type As = "docx" | "pdf" | "pptx" | "xlsx" | "csv" | "png" | "code" | "txt";
const AS: As[] = ["docx", "pdf", "pptx", "xlsx", "csv", "png", "code", "txt"];

/** A page nobody sees, for printing and for drawing. Nothing in it can load, run or open anything else. */
async function withPage<T>(html: string, js: boolean, f: (w: BrowserWindow) => Promise<T>): Promise<T> {
  const at = path.join(app.getPath("temp"), `aevos-${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.html`);
  const w = new BrowserWindow({ show: false, width: 1000, height: 800, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: js, partition: "aevos-print" } });
  const late = new Promise<never>((_, no) => setTimeout(() => no(new Error("It took too long to build.")), 60_000).unref());
  try {
    fs.writeFileSync(at, html, { mode: 0o600 });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.session.webRequest.onBeforeRequest((d, ok) => ok({ cancel: !/^(?:file|data|blob|devtools):/.test(d.url) }));
    return await Promise.race([w.loadFile(at).then(() => f(w)), late]);
  } finally {
    if (!w.isDestroyed()) w.destroy();
    fs.rmSync(at, { force: true });
  }
}
async function docPdf(d: Doc): Promise<Buffer> {
  const s = sheetOf(d), raw = await withPage(docPage(d), false, (w) => w.webContents.printToPDF({ printBackground: true, pageSize: "Letter", margins: { top: s.margin, bottom: s.margin, left: s.margin, right: s.margin } }));
  if (s.top === null && !s.foot) return raw;
  // the page numbers go on afterwards, where the style wants them
  const pdf = await PDFDocument.load(raw), font = await pdf.embedFont(s.font === "Arial" ? StandardFonts.Helvetica : StandardFonts.TimesRoman), pages = pdf.getPages();
  const plain = (t: string) => { try { font.widthOfTextAtSize(t, 12); return t; } catch { return t.normalize("NFD").replace(/[^\x20-\x7e]/g, ""); } };
  pages.forEach((p, i) => {
    if (s.skipFirst && i === 0) return;
    if (s.top !== null) { const t = plain(`${s.top}${i + 1}`); const w = font.widthOfTextAtSize(t, 12), x = p.getWidth() - 72 - w; if (t[0] === "[") p.drawRectangle({ x, y: p.getHeight() - 48, width: font.widthOfTextAtSize(s.top.trim(), 12), height: 14, color: rgb(1, 0.9, 0.2) }); p.drawText(t, { x, y: p.getHeight() - 36 - 9, size: 12, font }); }
    else { const t = String(i + 1); p.drawText(t, { x: (p.getWidth() - font.widthOfTextAtSize(t, 9)) / 2, y: 36, size: 9, font, color: rgb(0.45, 0.45, 0.45) }); }
  });
  pdf.setTitle(d.title);
  return Buffer.from(await pdf.save());
}
const deckPdf = (d: Deck): Promise<Buffer> => { const z = sizeOf(d); return withPage(deckPage(d), false, (w) => w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: { width: z.w, height: z.h }, margins: { top: 0, bottom: 0, left: 0, right: 0 } })); };
/** A chart as a picture, for a Word file. */
async function drawChart(c: Chart): Promise<{ png: Buffer; w: number; h: number } | null> {
  const w = 576, h = 317, svg = chartSvg(c, { w: w / 96, h: h / 96, size: 10 });
  const out = await withPage("<!doctype html><title>chart</title>", true, (win) => win.webContents.executeJavaScript(`new Promise((ok, no) => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = ${w * 3}; c.height = ${h * 3}; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height); ok(c.toDataURL("image/png")); }; i.onerror = () => no(new Error("chart")); i.src = ${JSON.stringify(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)}; })`) as Promise<string>);
  return out.startsWith("data:image/png;base64,") ? { png: Buffer.from(out.slice(22), "base64"), w, h } : null;
}

// ---------- the student's own Word files, kept beside what was made from them ----------
const rawDir = () => path.join(app.getPath("userData"), "made-from");
const ID = /^[0-9a-f-]{36}$/;
/** The file itself is kept as long as something in the Library is made from it, and goes with the last one. */
export function sweepRaw() {
  if (!fs.existsSync(rawDir())) return;
  const used = new Set(listItems({ app: "doc" }).flatMap((i) => { const d = i.data as Partial<Doc> | null; return [d?.from?.id, d?.was?.from?.id]; }));
  for (const f of fs.readdirSync(rawDir())) if (!used.has(f.replace(/\.docx$/, "")) && Date.now() - fs.statSync(path.join(rawDir(), f)).mtimeMs > 60e3) fs.rmSync(path.join(rawDir(), f), { force: true });
}
export function keepRaw(id: string, raw: Buffer) {
  if (!ID.test(id)) return;
  fs.mkdirSync(rawDir(), { recursive: true });
  fs.writeFileSync(path.join(rawDir(), `${id}.docx`), raw, { mode: 0o600 });
}
const rawOf = (id?: string): Buffer | null => { try { return id && ID.test(id) ? fs.readFileSync(path.join(rawDir(), `${id}.docx`)) : null; } catch { return null; } };
/** Word: their own file with the new words in it when it is theirs, else built from the page. */
export async function wordOf(d: Doc): Promise<{ buf: Buffer; own: boolean }> {
  const raw = d.look === "own" ? rawOf(d.from?.id) : null, own = raw ? await patchDocx(raw, d.blocks).catch(() => null) : null;
  if (raw && !own) bb("make", "patch_failed", {});
  return own ? { buf: own, own: true } : { buf: await docxFile(d, drawChart), own: false };
}

/** Anything he made, by its id. */
type Thing = { app: LibItem["app"] | "note"; title: string; data: unknown };
export function thingOf(id: string, kind: string): Thing | null {
  if (kind === "note") { const n = allNotes().find((x) => x.id === id); return n ? { app: "note", title: n.title, data: n } : null; }
  const i = listItems({}).find((x) => x.id === id);
  return i ? { app: i.app, title: i.title, data: i.data } : null;
}
type StudyItem = { prompt?: unknown; answer?: unknown };
/** A note, cards or a plan as a document, to print or to hand around. (Pictures in a note stay in the note.) */
function asDoc(t: Thing): Doc | null {
  if (t.app === "doc") return readDoc(t.data);
  if (t.app === "note") return docFromWords(t.title, String((t.data as { body?: unknown }).body ?? "").replace(/!\[[^\]\n]*\]\(milo:[\w-]+\)/g, ""));
  if (t.app === "planner") {
    const days = ((t.data as { days?: { label?: string; tasks?: { text?: string; minutes?: number }[] }[] } | null)?.days ?? []).slice(0, 60);
    return docFromWords(t.title, days.map((d) => `## ${d.label ?? ""}\n${(d.tasks ?? []).map((x) => `- ${x.text ?? ""}${x.minutes ? ` (${x.minutes} min)` : ""}`).join("\n")}`).join("\n\n"));
  }
  if (t.app === "study") {
    const d = t.data as { set?: { items?: StudyItem[] }; items?: StudyItem[] } | null, l = (d?.set?.items ?? d?.items ?? []).filter((x) => x?.prompt).slice(0, 300);
    if (!l.length) return null;
    // the questions first, the answers on their own page
    const one = (k: "prompt" | "answer"): Block[] => l.map((x) => ({ t: "num" as const, text: String(x[k] ?? "").replace(/\s*\n\s*/g, " ") || "-" }));
    return readDoc({ kind: "practice", look: "plain", title: t.title.replace(/^Lesson: /, ""), head: [], blocks: [...one("prompt"), { t: "break", text: "" }, { t: "h1", text: "Answers" }, ...one("answer")] });
  }
  return null;
}
export const fileName = (title: string, ext: string) => `${title.replace(/[\u0000-\u001f\\/:*?"<>|#%&{}$!'@+`=]/g, " ").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 80).trim() || "Untitled"}.${ext}`;
export async function build(t: Thing, as: As, png?: Buffer | null): Promise<{ buf: Buffer; name: string; note?: string } | { why: string }> {
  const title = t.title.replace(/^(?:Lesson|Resume): /, (m) => (m.startsWith("Resume") ? "Resume " : ""));
  if (as === "png") return png?.length && png.readUInt32BE(0) === 0x89504e47 ? { buf: png, name: fileName(title, "png") } : { why: "I couldn't turn that into a picture." };
  if (t.app === "slides") {
    const d = readDeck(t.data);
    if (!d) return { why: "I couldn't open those slides." };
    return as === "pdf" ? { buf: await deckPdf(d), name: fileName(title, "pdf") } : { buf: await pptxFile(d), name: fileName(title, "pptx") };
  }
  if (t.app === "sheet") {
    const g = readGrid(t.data);
    if (!g) return { why: "I couldn't open that table." };
    if (as === "csv") return { buf: csvFile(g), name: fileName(title, "csv") };
    if (as !== "pdf" && as !== "docx") return { buf: await xlsxFile(title, g), name: fileName(title, "xlsx") };
    const d = readDoc({ kind: "table", look: "plain", title, head: [], blocks: [{ t: "table", text: "", rows: [g.columns, ...g.rows.map((r, i) => r.map((v, j) => shown(v, g.cf?.[`${i},${j}`] ?? g.fmt?.[j])))] }] });
    return d ? { buf: as === "pdf" ? await docPdf(d) : await docxFile(d), name: fileName(title, as) } : { why: "I couldn't open that table." };
  }
  const d = asDoc(t);
  if (!d) return { why: "There is nothing in it to save." };
  if (d.look === "code") return { buf: Buffer.from(`${d.blocks[0].text}\n`, "utf8"), name: fileName(d.title, d.ext || "txt") };
  if (as === "txt") return { buf: Buffer.from(docWords(d), "utf8"), name: fileName(title, "txt") };
  if (as === "pdf") return { buf: await docPdf(d), name: fileName(title, "pdf") };
  const w = await wordOf(d);
  return { buf: w.buf, name: fileName(w.own ? `${title} (Milo copy)` : title, "docx"), ...(d.look === "own" && !w.own ? { note: " I don't have your original file any more, so this one has a plain look." } : {}) };
}
const saved = new Map<string, string>(); // (what was saved this time: only these can be opened from the page)
export async function saveMade(id: string, kind: string, as: unknown, png?: Buffer | null): Promise<{ ok: true; key: string; name: string; text: string } | { ok: false; text: string }> {
  const t = thingOf(id, kind);
  if (!t) return { ok: false, text: "That one was deleted." };
  try {
    const f = await build(t, AS.includes(as as As) ? (as as As) : "docx", png);
    if ("why" in f) return { ok: false, text: f.why };
    const dir = app.getPath("downloads"), ext = path.extname(f.name), stem = f.name.slice(0, -ext.length);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 1; i < 500; i++) {
      const at = path.join(dir, i > 1 ? `${stem} ${i}${ext}` : f.name);
      try {
        fs.writeFileSync(at, f.buf, { flag: "wx" }); // (never over a file that is there)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw e;
      }
      const key = `s${Date.now().toString(36)}${i}`;
      saved.set(key, at);
      bb("make", "saved", { as: ext.slice(1), kind: t.app, bytes: f.buf.length });
      return { ok: true, key, name: path.basename(at), text: `Saved to your Downloads.${f.note ?? ""}` };
    }
    return { ok: false, text: "There are too many files with that name in your Downloads." };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    bb("make", "save_failed", { as: String(as), error: code ?? (e as Error).name }); // (its message can hold the title)
    return { ok: false, text: code === "ENOSPC" ? "This Mac is full, so I couldn't save it." : code === "EPERM" || code === "EACCES" ? "This Mac won't let me save to Downloads. Allow it in System Settings, Privacy and Security, Files and Folders." : "I couldn't make that file. Try again." };
  }
}
export async function openSaved(key: unknown, show: boolean): Promise<{ ok: boolean; text?: string }> {
  const at = saved.get(String(key));
  if (!at || !fs.existsSync(at)) return { ok: false, text: "That file was moved or deleted. Save it again." };
  // a code file is shown, never run
  if (show || !/\.(?:docx|pptx|xlsx|csv|pdf|png|txt|md)$/i.test(at)) return shell.showItemInFolder(at), { ok: true };
  const bad = await shell.openPath(at);
  if (bad) shell.showItemInFolder(at);
  return bad ? { ok: true, text: "No app on this Mac opens that kind of file, so I showed you where it is." } : { ok: true };
}
export async function toGoogle(id: string, kind: string): Promise<{ ok: true; url: string; text: string } | { ok: false; connect?: true; text: string }> {
  const t = thingOf(id, kind);
  if (!t) return { ok: false, text: "That one was deleted." };
  if (!googleStatus().connected) return { ok: false, connect: true, text: "Google isn't connected yet. Connect it in Settings, then press this again. The Word file works in Google Docs too." };
  if (!canFile()) return { ok: false, connect: true, text: "Connect Google once more in Settings, so I'm allowed to put a file in your Drive." };
  try {
    const as = t.app === "slides" ? "pptx" : t.app === "sheet" ? "xlsx" : "docx", f = await build(t, as);
    if ("why" in f) return { ok: false, text: f.why };
    const r = await driveMake(t.title, f.buf, as), what = as === "pptx" ? "Google Slides" : as === "xlsx" ? "Google Sheets" : "Google Docs";
    did({ kind: "doc", title: `Made a Google ${as === "pptx" ? "Slides file" : as === "xlsx" ? "Sheet" : "Doc"}: ${t.title}`, link: r.url, noUndo: "Milo can't delete files in your Drive. Move it to the trash there if you don't want it." });
    void shell.openExternal(r.url);
    return { ok: true, url: r.url, text: `It's in ${what}. I opened it for you.` };
  } catch (e) {
    if (e instanceof GoogleNotConnected) return { ok: false, connect: true, text: "Google signed you out. Connect it again in Settings." };
    bb("make", "google_failed", { error: (e as Error).message.match(/^Google said \d+/)?.[0] ?? (e as Error).name });
    return { ok: false, text: "Google wouldn't take it. Try again in a moment, or save the file instead." };
  }
}
