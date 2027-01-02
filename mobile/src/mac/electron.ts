// Electron, as the Mac's files know it. There are no other windows here: what the main process tells its window comes to `told`
// (core/sync.ts listens), and what a window would ask of it is called as a function.
const heard = new Set<(channel: string, ...a: unknown[]) => void>();
export const onTold = (f: (channel: string, ...a: unknown[]) => void) => void heard.add(f);
export class BrowserWindow {
  webContents = { send: (channel: string, ...a: unknown[]) => { for (const f of heard) f(channel, ...a); }, isDestroyed: () => false };
  isDestroyed() { return false; }
  static getAllWindows(): BrowserWindow[] { return [theWindow]; }
}
export const theWindow = new BrowserWindow();
export const app = { getPath: () => "/data", isPackaged: true, getAppPath: () => "/app", on: () => {}, getVersion: () => process.env.EXPO_PUBLIC_AEVOS_VERSION || "1.0.0", getName: () => "Aevos", whenReady: async () => {} };
export const ipcMain = { handle: () => {}, on: () => {}, removeHandler: () => {} };
const none = (): never => { throw new Error("not on a phone"); };
export const dialog = { showOpenDialog: none, showSaveDialog: none }, shell = { openPath: none, openExternal: none, showItemInFolder: none }, nativeImage = { createFromBuffer: none, createFromDataURL: none }, clipboard = { writeText: none }, ClipboardItem = none, net = {}, session = {}, screen = {}, systemPreferences = {};
export const safeStorage = { isEncryptionAvailable: () => false, encryptString: none, decryptString: none };
