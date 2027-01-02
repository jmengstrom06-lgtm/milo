// Keeping Milo's two windows alive and where they belong: a page that crashed is loaded again, the see-through window
// follows the screen, and only Milo's own pages get the microphone and the screen, and may copy.
import type { BrowserWindow, Session, WebContents } from "electron";
import { log as bb } from "./blackbox";

const TRIES = 3;
const WITHIN_MS = 5 * 60e3;
/** The page of this window crashed: load it again, at most 3 times in 5 minutes (one that crashes at once is left alone). */
export function reloadOnCrash(w: BrowserWindow, name: string, first: () => void = () => {}, now: () => number = Date.now): void {
  let at: number[] = [];
  w.webContents.on("render-process-gone", (_e, d) => {
    bb("window", "crashed", { name, reason: d?.reason ?? "" });
    if (d?.reason === "clean-exit" || w.isDestroyed()) return;
    first();
    at = at.filter((t) => now() - t < WITHIN_MS);
    if (at.length >= TRIES) return;
    at.push(now());
    setTimeout(() => !w.isDestroyed() && w.webContents.reload(), 500);
  });
}

type Rect = { x: number; y: number; width: number; height: number };
type Screens = { getPrimaryDisplay: () => { workArea: Rect }; on: (ev: never, fn: () => void) => unknown };
/** Another screen, a new resolution, the Dock moved: the see-through window covers the main screen again. */
export function followScreen(screen: Screens, overlay: () => Pick<BrowserWindow, "isDestroyed" | "getBounds" | "setBounds"> | null, wait = 300): void {
  let t: ReturnType<typeof setTimeout> | null = null;
  const fit = () => {
    const w = overlay(), to = screen.getPrimaryDisplay().workArea;
    if (!w || w.isDestroyed()) return;
    const b = w.getBounds();
    if (b.x === to.x && b.y === to.y && b.width === to.width && b.height === to.height) return;
    w.setBounds({ x: to.x, y: to.y, width: to.width, height: to.height });
    bb("window", "fitted", { w: to.width, h: to.height });
  };
  const soon = () => {
    if (t) clearTimeout(t); // (one unplugged screen is several events)
    t = setTimeout(fit, wait);
  };
  for (const ev of ["display-metrics-changed", "display-added", "display-removed"]) screen.on(ev as never, soon);
}

/** Web pages Milo shows (research, D2L) get nothing: no camera, microphone, place or notices. */
export function denyAll(ses: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler">): void {
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
}
/** What Milo's own pages may have: the microphone, the live picture of the screen that a lesson's box follows (since Electron 45 asked
 *  for as "display-capture"; before, it was "media" too; macOS still asks the student for both), and to put something on the clipboard
 *  by a click (the Copy buttons). Never to read it: Chromium asks for that, and for a write without a click, as "clipboard-read". */
const OWN = new Set(["media", "display-capture", "clipboard-sanitized-write"]);
/** Milo's own pages get those, and nothing else gets anything. */
export function onlyMilo(ses: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler">, own: () => (WebContents | null | undefined)[]): void {
  const isOwn = (wc: WebContents | null) => !!wc && own().includes(wc);
  ses.setPermissionRequestHandler((wc, permission, cb, d) => cb(OWN.has(permission) && isOwn(wc) && d?.isMainFrame !== false));
  ses.setPermissionCheckHandler((wc, permission, _origin, d) => OWN.has(permission) && isOwn(wc) && d?.isMainFrame !== false);
}
