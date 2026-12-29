// Home base: Milo's real app window (sidebar, Today, chat, classes). The same agent as the frog:
// what you type here runs through the overlay's command router, and what Milo does shows in both.

import { app, BrowserWindow, screen, shell } from "electron";
import path from "node:path";
import { log as bb } from "./blackbox";
import { prefs, withEnv } from "./prefs";
import { covers, needsPage } from "./aside";
import { reloadOnCrash } from "./windowCare";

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

let held: (() => void)[] | null = null; // asks that came while Home base was still moving away: they keep their order
/** The new Home base covers the page this ask is about: it goes to the Dock first (⌘⇧H brings it back), then `go`. */
export function asideFor(text: string, go: () => void) {
  if (held) return void held.push(go);
  const w = homeWin();
  if (!w || !withEnv(prefs()).newHome || w.isMinimized() || !w.isVisible() || !needsPage(text)) return go();
  // (snapping needs the page itself: any Home base on that display is in the way, however small)
  if (!covers(w.getBounds(), screen.getPrimaryDisplay().workArea, /^let me pick an area$/i.test(text.trim()) ? 0.02 : undefined)) return go(); // (he reads the main display: Home base on a second one hides nothing)
  bb("home", "aside", {});
  held = [go];
  let went = false;
  const once = () => {
    if (went) return;
    went = true;
    setTimeout(() => {
      const all = held ?? [];
      held = null;
      for (const f of all) f();
    }, 250); // the page behind is drawn again
  };
  const down = () => (w.isDestroyed() ? once() : (w.once("minimize", once), w.minimize()));
  if (w.isFullScreen()) (w.once("leave-full-screen", down), w.setFullScreen(false)); // (a full-screen window can't be minimized)
  else down();
  setTimeout(once, 2500); // whatever macOS does, the ask is never lost
}

/** In front, with the keyboard: the student asked for it. (A menu bar app that shows a window isn't always the active app
 *  on a Mac yet, and then what they type goes to the app behind it.) */
const toFront = (w: BrowserWindow | null) => {
  if (!w || w.isDestroyed()) return;
  w.show();
  if (process.platform === "darwin") app.focus({ steal: true });
  w.focus();
};
export function openHome(isDev: boolean) {
  const w = homeWin();
  if (w) {
    if (w.isMinimized()) w.restore();
    toFront(w);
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
  win.once("ready-to-show", () => toFront(win));
  win.webContents.on("render-process-gone", () => onGone());
  reloadOnCrash(win, "home");
  win.webContents.on("will-navigate", (e, url) => url.split("#")[0] !== win?.webContents.getURL().split("#")[0] && e.preventDefault()); // (a file dropped beside the box never replaces Home)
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
