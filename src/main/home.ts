// Home base: Milo's real app window (sidebar, Today, chat, classes). The same agent as the frog:
// what you type here runs through the overlay's command router, and what Milo does shows in both.

import { app, BrowserWindow, shell } from "electron";
import path from "node:path";
import { log as bb } from "./blackbox";
import { prefs, withEnv } from "./prefs";

let win: BrowserWindow | null = null;
export const homeWin = () => (win && !win.isDestroyed() ? win : null);

/** Send to Home base if it's open. */
export function toHome(channel: string, payload?: unknown) {
  const w = homeWin();
  if (w) w.webContents.send(channel, payload);
}

let onGone: () => void = () => {};
/** Home base closed or crashed: the on-screen Milo must know, or he would be drawn nowhere. */
export const whenHomeGone = (fn: () => void) => void (onGone = fn);

export function openHome(isDev: boolean) {
  const w = homeWin();
  if (w) {
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
    return w;
  }
  const next = !!withEnv(prefs()).newHome; // the new Home base works in half a screen too
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: next ? 480 : 980,
    minHeight: next ? 560 : 640,
    title: "Milo",
    show: false,
    backgroundColor: next ? "#0b0910" : "#0A0A0B",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // A real app while Home base is open (Dock icon, ⌘Tab); back to a quiet menu bar app when it closes.
  if (process.platform === "darwin") void app.dock?.show();
  win.once("ready-to-show", () => win?.show());
  win.webContents.on("render-process-gone", () => onGone());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.on("closed", () => {
    win = null;
    onGone();
    if (process.platform === "darwin") app.dock?.hide();
    bb("home", "closed", {});
  });
  if (isDev) void win.loadURL("http://127.0.0.1:5173/#home");
  else void win.loadFile(path.join(__dirname, "../renderer/index.html"), { hash: "home" });
  bb("home", "opened", {});
  return win;
}
