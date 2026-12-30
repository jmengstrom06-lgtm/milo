export const app = { getPath: () => "/data", isPackaged: true, getAppPath: () => "/app", on: () => {}, getVersion: () => "1" };
export const ipcMain = { handle: () => {}, on: () => {} };
export class BrowserWindow { static getAllWindows(): never[] { return []; } }
export const dialog = {}, shell = {}, nativeImage = {}, clipboard = {}, safeStorage = { isEncryptionAvailable: () => false };
