// The Mac's own "pick a file" window. Since Electron 43 it starts in Downloads every time unless it is told where to start;
// before that macOS started it where the student last picked. So the last folder is remembered here, while Milo is running.
import { dialog, type BrowserWindow, type OpenDialogOptions, type OpenDialogReturnValue } from "electron";
import path from "node:path";

let last: string | undefined;
export async function pickFiles(opts: OpenDialogOptions, win?: BrowserWindow | null): Promise<OpenDialogReturnValue> {
  const o = last ? { defaultPath: last, ...opts } : opts;
  const r = await (win ? dialog.showOpenDialog(win, o) : dialog.showOpenDialog(o));
  if (!r.canceled && r.filePaths[0]) last = path.dirname(r.filePaths[0]);
  return r;
}
