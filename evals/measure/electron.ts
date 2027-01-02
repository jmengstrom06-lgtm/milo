// Electron during `npm run eval:measure`: the usual test stub, a temp folder as the app's data folder, and its doors kept.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as stub from "../../tests/stubs/electron";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-measure-"));
type Door = (e: unknown, ...a: unknown[]) => unknown;
/** What the app answers, by name ("milo:own-voice"). */
export const doors = new Map<string, Door>();
const over = (o: object, more: Record<string, unknown>) => new Proxy(o, { get: (t, k) => (k in more ? more[k as string] : Reflect.get(t, k)) });
export const app = over(stub.app, { getPath: () => dir, isPackaged: false });
export const ipcMain = over(stub.ipcMain, { handle: (name: string, f: Door) => void doors.set(name, f), on: () => {} });
export const { BrowserWindow, shell, net, Notification, safeStorage, session, nativeImage, Tray, Menu, screen, globalShortcut, powerSaveBlocker, clipboard, ClipboardItem, desktopCapturer, systemPreferences, dialog, protocol, webContents, nativeTheme, powerMonitor, contextBridge, ipcRenderer, autoUpdater, crashReporter } = stub;
export default stub.default;
