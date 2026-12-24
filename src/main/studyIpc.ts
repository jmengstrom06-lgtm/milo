// The Exam Map's channels (registerKit calls this). Every one checks that the class is the student's own before anything
// is read, asked or kept.
import { BrowserWindow, dialog, ipcMain } from "electron";
import { log as bb } from "./blackbox";
import { classFilesOn, loadIndex, neverUsed } from "./classFiles";
import { classById, type Klass } from "./classes";
import { dayAt, mapLine, type ExamMap, type StudentSaid } from "./examMap";
import { isUses, loadMap, loadSaid, mapSite, refreshMap, remakeMap, saveSaid } from "./examMapStore";
import { pieceById, whereLabel } from "./materialIndex";
import { addOwnFile, OWN_KINDS, ownFiles, removeOwnFile } from "./ownFiles";

const NOT_YOURS = { ok: false as const, text: "I don't know that class." };
const ownClass = (id: unknown): Klass | null => (typeof id === "string" ? classById(id) : null);
/** The words of a topic's files that one request may carry. */
const WORDS = 12000;

/** What the student said, checked. Null: not something the card sends. */
function answer(raw: unknown): StudentSaid | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out: StudentSaid = {};
  for (const k of ["exam", "date", "covers"] as const) {
    if (r[k] === undefined) continue;
    if (typeof r[k] !== "string" || r[k].length > 300) return null;
    out[k] = r[k].trim();
  }
  if (out.date) {
    const day = dayAt(out.date);
    if (day === null || day < new Date().setHours(0, 0, 0, 0)) return null;
  }
  if (r.skip !== undefined) {
    if (!Array.isArray(r.skip) || r.skip.length > 60 || !r.skip.every((x) => typeof x === "string" && x.length <= 300)) return null;
    out.skip = r.skip;
  }
  for (const k of ["ok", "dayOk"] as const) {
    if (r[k] === undefined) continue;
    if (r[k] !== true) return null;
    out[k] = true;
  }
  for (const k of ["uses", "not"] as const) {
    if (r[k] === undefined) continue;
    if (!isUses(r[k])) return null;
    out[k] = r[k];
  }
  return Object.keys(out).length ? out : null;
}

export function registerStudyMap(): void {
  const reply = (k: Klass, map: ExamMap | null) => ({ ok: true as const, map, on: classFilesOn(k.id), first: neverUsed(k.id), line: map ? mapLine(map) : "", site: mapSite(k.id), mine: ownFiles(k.id), skipped: loadSaid(k.id).skip ?? [] });

  ipcMain.handle("kit:study-map", (_e, classId: unknown) => {
    const k = ownClass(classId);
    return k ? reply(k, loadMap(k.id)) : NOT_YOURS;
  });
  ipcMain.handle("kit:study-map-refresh", async (e, classId: unknown, portal: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    const progress = (done: number, total: number) => {
      try {
        e.sender.send("kit:study-index-progress", { classId: k.id, done, total });
      } catch {
        /* the window is gone: the reading goes on */
      }
    };
    try {
      const { offline, ...map } = await refreshMap(typeof portal === "string" ? portal : "", k, { progress });
      return { ...reply(k, offline ? loadMap(k.id) : map), ...(offline ? { offline } : {}) };
    } catch (err) {
      bb("exam_map", "failed", { class: k.id, error: (err as Error).message.slice(0, 120) });
      return { ok: false as const, text: "I couldn't check your exam just now. Try again." };
    }
  });
  /** The student's answer ("" takes one back), kept, and the map made again without D2L. */
  ipcMain.handle("kit:study-map-say", (_e, classId: unknown, raw: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    const said = answer(raw);
    if (!said) return { ok: false as const, text: "I couldn't use that. Try it shorter, or pick a day from today on." };
    if ((said.uses || said.not) && !classFilesOn(k.id)) return { ok: false as const, text: "Class files are off for this class." };
    const before = loadSaid(k.id);
    const all: StudentSaid = { ...before, ...said };
    for (const x of ["exam", "date", "covers"] as const) if (!all[x]) delete all[x];
    // (an earlier yes was about something else)
    if (said.covers !== undefined && !said.ok) delete all.ok;
    if (said.covers !== undefined || said.ok) delete all.since;
    if (said.exam !== undefined && !said.ok) delete all.ok, delete all.since, delete all.dayOk, delete all.day, delete all.uses, delete all.not;
    if (said.date !== undefined && !said.dayOk) delete all.dayOk;
    if (said.date !== undefined || said.dayOk) delete all.day;
    // one topic at a time: [] takes its files off again, {} all of them
    for (const x of ["uses", "not"] as const) {
      const mine = said[x];
      if (!mine) continue;
      const kept = Object.entries(Object.keys(mine).length ? { ...before[x], ...mine } : {}).filter(([, f]) => f.length);
      if (kept.length) all[x] = Object.fromEntries(kept);
      else delete all[x];
    }
    saveSaid(k.id, all);
    return reply(k, remakeMap(k.id));
  });
  /** The words of these pieces, whole ones, for one request about one topic. Nothing when the files are off. */
  ipcMain.handle("kit:study-pieces", (_e, classId: unknown, ids: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    const ix = classFilesOn(k.id) ? loadIndex(k.id) : null;
    let text = "";
    for (const id of ix && Array.isArray(ids) ? [...new Set(ids.slice(0, 60))] : []) {
      const got = typeof id === "string" ? pieceById(ix!, id) : null;
      if (!got || got.file.source === "syllabus") continue;
      const part = `${text ? "\n\n" : ""}[${whereLabel(ix!, id as string)}]\n${got.piece.text}`;
      if (text.length + part.length <= WORDS) text += part;
    }
    return { ok: true as const, text };
  });
  /** The Mac's own file dialog: a path never comes from the window. */
  ipcMain.handle("kit:study-file-add", async (e, classId: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    const added: string[] = [];
    const problems: { name: string; why: string }[] = [];
    if (!classFilesOn(k.id)) return { ok: false as const, text: "Class files are off for this class." };
    const opts: Electron.OpenDialogOptions = { title: `Add a file for ${k.name}`, buttonLabel: "Add", properties: ["openFile", "multiSelections"], filters: [{ name: "Class files", extensions: [...OWN_KINDS, "htm"] }] };
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
    for (const f of r.canceled ? [] : r.filePaths) {
      const x = await addOwnFile(k.id, f);
      if (x.ok) added.push(x.title);
      else problems.push({ name: x.name, why: x.why });
    }
    if (added.length) remakeMap(k.id);
    return { ok: true as const, added, problems };
  });
  ipcMain.handle("kit:study-file-remove", (_e, classId: unknown, key: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    if (typeof key !== "string" || !removeOwnFile(k.id, key)) return { ok: false as const, text: "I couldn't find that file." };
    remakeMap(k.id);
    return { ok: true as const };
  });
}
