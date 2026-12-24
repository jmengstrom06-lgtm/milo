// The road the app really takes for a spoken answer to "which class?": the real "milo:classes-ask" handler in
// src/main/main.ts (withRecentClass, readClasses and its narrowing by matchCourse, syllabusTurn). Only the edges are
// stood in for: Electron, telemetry, the D2L reads, the syllabus files and the AI answerer (which echoes what it was
// handed). No network, no paid AI. Used by tests/classAnswers*.test.ts.
import { vi } from "vitest";

export type Course = { id: number; name: string; code: string; short: string; subject: string };

const state = vi.hoisted(() => ({ handlers: {} as Record<string, (e: unknown, q: unknown) => Promise<unknown>>, list: [] as unknown[] }));

vi.mock("electron", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => "" : noop), apply: () => noop, construct: () => noop });
  const dir = fs.mkdtempSync(`${os.tmpdir()}/milo-class-answers-`);
  const app: any = new Proxy({ getPath: () => dir, getAppPath: () => dir, getVersion: () => "0.0.0", getName: () => "Milo", whenReady: () => new Promise(() => {}), isPackaged: false } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : noop) });
  const ipcMain = { handle: (n: string, f: any) => void (state.handlers[n] = f), on: () => {}, once: () => {}, removeHandler: () => {} };
  const names = ["BrowserWindow", "shell", "net", "Notification", "safeStorage", "session", "nativeImage", "Tray", "Menu", "screen", "globalShortcut", "powerSaveBlocker", "clipboard", "desktopCapturer", "systemPreferences", "dialog", "protocol", "webContents", "nativeTheme", "powerMonitor", "contextBridge", "ipcRenderer", "autoUpdater", "MenuItem", "crashReporter", "utilityProcess", "webUtils"];
  return { default: noop, ...Object.fromEntries(names.map((n) => [n, noop])), app, ipcMain };
});
vi.mock("../src/main/telemetry", async (o) => ({ ...(await o<object>()), startTelemetry: () => {}, track: () => {} }));
vi.mock("../src/main/blackbox", async (o) => ({ ...(await o<object>()), log: () => {} }));
vi.mock("../src/main/d2l", async (o) => ({ ...(await o<object>()), courses: async () => state.list, d2lGet: async () => null, d2lStatus: async () => null, myUserId: async () => 1, calendarDue: async () => [] }));
vi.mock("../src/main/syllabusStore", () => ({
  loadSyllabus: (id: number) => ({ title: `syllabus ${id}`, text: `Syllabus ${id}.\nLate policy: late work loses 10% per day.`, from: "d2l" }),
  saveSyllabus: () => {},
}));
vi.mock("../src/main/syllabus", () => ({ syllabusSource: async () => null }));
vi.mock("../src/main/classesAsk", async (o) => ({
  ...(await o<object>()),
  answerClasses: async (ask: string, _snap: unknown, _now: number, parts: { course: string }[] = []) => ({ ok: true, data: { answer: `ANSWER ${ask} ${parts.length}${parts.map((p) => ` [${p.course}]`).join("")}`, rows: [], course: "", needMore: false, action: { kind: "none" } } }),
}));

export const Q = "read the syllabus and tell me the late policy";
export const T0 = 1_800_000_000_000;

let forget: () => void;
let shortNameOf: (name: string, code?: string) => string;
export async function loadApp() {
  shortNameOf = (await import("../src/main/d2l")).shortName;
  await import("../src/main/main");
  forget = (await import("../src/main/classPick")).forgetClassContext;
  if (!state.handlers["milo:classes-ask"]) throw new Error("main.ts registered no milo:classes-ask handler");
}

/** A class list from [name, code] pairs, built the way courses() builds it from D2L's enrollments. */
export const listOf = (base: number, rows: [string, string][]): Course[] =>
  rows.map(([name, code], i) => ({ id: base + i, name, code: `2026FallREG ${code} 0${i + 1}0`, short: shortNameOf(name, `2026FallREG ${code} 0${i + 1}0`), subject: (code.match(/^([A-Z]{3,5})\d/) ?? [])[1] ?? "" }));

/** Sign-out then this class list: nothing kept, nothing cached, no class talked about. */
export function fresh(list: Course[]) {
  state.list = list;
  forget();
  vi.setSystemTime(T0);
}
export const signOut = () => forget();

export async function say(line: string, at = 0, portal = "p") {
  vi.setSystemTime(T0 + at);
  const r = (await state.handlers["milo:classes-ask"]({}, { ask: line, portal })) as { ok: boolean; answer?: string; text?: string; action?: { kind: string } };
  if (!r.ok) throw new Error(`classes-ask failed for ${JSON.stringify(line)}: ${r.text}`);
  return { answer: r.answer ?? "", action: r.action?.kind ?? "" };
}
/** Milo was asked a syllabus question with no class: it is now waiting for "which class?". */
export async function keep(list: Course[]) {
  fresh(list);
  const r = await say(Q);
  if (r.answer !== `ANSWER ${Q} 0`) throw new Error(`the question was not asked cleanly: ${r.answer}`);
}
/** What the answerer is handed when the kept question is used for this class. */
export const usedFor = (c: Course) => `ANSWER ${Q} (${c.short}) 1 [${c.short}]`;
export const wasUsed = (answer: string) => answer.startsWith(`ANSWER ${Q} (`);
