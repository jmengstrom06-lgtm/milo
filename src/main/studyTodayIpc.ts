// The channels of Today's 10 (registerKit calls this). As on the Exam Map's: only for the student's own classes.
import { ipcMain } from "electron";
import { log as bb } from "./blackbox";
import { classById, type Klass } from "./classes";
import { keepScore } from "./examScores";
import { scoreWords } from "./examWords";
import { goOn, lookToday, readyFor, startToday, type DueItem } from "./studyToday";

const NOT_YOURS = { ok: false as const, text: "I don't know that class." };
const ownClass = (id: unknown): Klass | null => (typeof id === "string" ? classById(id) : null);

/** What the window says is due, checked. Things already done take no time. */
function dueItems(raw: unknown): DueItem[] {
  return (Array.isArray(raw) ? raw.slice(0, 60) : []).flatMap((x: { title?: unknown; due_iso?: unknown; kind?: unknown; done?: unknown } | null) => {
    const dueAt = typeof x?.due_iso === "string" ? Date.parse(x.due_iso) : NaN;
    if (typeof x?.title !== "string" || !Number.isFinite(dueAt) || x.done === true) return [];
    return [{ title: x.title.slice(0, 300), dueAt, ...(typeof x.kind === "string" ? { kind: x.kind } : {}) }];
  });
}

export function registerStudyToday(): void {
  /** Today's plan, with the bars and the estimate of its class, and the exam whose score is still to be asked. */
  ipcMain.handle("kit:study-today", async (_e, _portal: unknown, due: unknown) => {
    try {
      return { ok: true as const, ...(await lookToday(dueItems(due))) };
    } catch (err) {
      bb("study_today", "look_failed", { error: (err as Error).message.slice(0, 120) });
      return { ok: false as const, text: "I couldn't plan today just now." };
    }
  });
  ipcMain.handle("kit:study-today-start", async (e, classId: unknown, size: unknown, on: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    // a set that is open: where the student is in it, so the next questions are made in time
    if (on && typeof on === "object") {
      const { id, at } = on as { id?: unknown; at?: unknown };
      if (typeof id === "string" && typeof at === "number") goOn(id, at);
      return { ok: true as const };
    }
    try {
      return await startToday(k.id, typeof size === "number" && Number.isFinite(size) ? size : undefined, (more) => {
        try {
          e.sender.send("kit:study-today-more", more);
        } catch {
          /* the window is gone */
        }
      });
    } catch (err) {
      bb("study_today", "start_failed", { error: (err as Error).message.slice(0, 120) });
      return { ok: false as const, text: "I couldn't get your questions ready. Try again." };
    }
  });
  /** How the exam went. null: the student skips it, and is never asked again. */
  ipcMain.handle("kit:study-score", (_e, classId: unknown, exam: unknown, score: unknown) => {
    const k = ownClass(classId);
    if (!k) return NOT_YOURS;
    // (over 100 is extra credit; one decimal at most)
    if (typeof exam !== "string" || !(score === null || (typeof score === "number" && score >= 0 && score <= 120 && Math.abs(score * 10 - Math.round(score * 10)) < 1e-6))) return { ok: false as const, text: "That doesn't look like a score. Try a number, like 78." };
    const kept = keepScore(k.id, exam, score ?? "skipped");
    return kept ? { ok: true as const, line: scoreWords(kept.said, score ?? "skipped") } : { ok: false as const, text: "I don't know that exam." };
  });
  /** The bars and the estimate of one class's next exam (the Exam Map card). */
  ipcMain.handle("kit:study-ready", (_e, classId: unknown) => {
    const k = ownClass(classId);
    return k ? { ok: true as const, ...readyFor(k) } : NOT_YOURS;
  });
}
