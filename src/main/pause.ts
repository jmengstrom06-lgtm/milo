// "Pause Milo": one switch that really stops him. While paused he doesn't look at the screen,
// doesn't listen, and doesn't run anything. Saved on this Mac, so it survives a restart, and it can
// turn itself back on after a set time.

import { app, BrowserWindow } from "electron";
import path from "node:path";
import { log as bb } from "./blackbox";
import { readSafe, writeSafe } from "./safeFile";

export type PauseState = { on: boolean; since: number | null; until: number | null };

const file = () => path.join(app.getPath("userData"), "pause.json");
let state: PauseState = { on: false, since: null, until: null };
let loaded = false;
let timer: NodeJS.Timeout | null = null;

function load() {
  if (loaded) return;
  loaded = true;
  const s = readSafe<PauseState>(file); // (none: never paused)
  if (s && typeof s.on === "boolean") state = s;
  arm();
}
function save() {
  try {
    writeSafe(file(), JSON.stringify(state));
  } catch (e) {
    bb("pause", "save_failed", { error: (e as Error).message });
  }
}
let onChange: (on: boolean) => void = () => {};
/** He was paused, or turned back on (phoneIpc.ts). */
export const onPauseChange = (fn: (on: boolean) => void) => void (onChange = fn);
function broadcast() {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("milo:pause", state);
}
function arm() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (state.on && state.until) timer = setTimeout(() => setPause(false), Math.max(0, state.until - Date.now()));
}

export function pauseState(): PauseState {
  load();
  if (state.on && state.until && Date.now() >= state.until) setPause(false);
  return state;
}
export const isPaused = () => pauseState().on;

/** minutes: undefined or 0 = until turned back on. */
export function setPause(on: boolean, minutes?: number, onPause?: () => void): PauseState {
  load();
  state = on ? { on: true, since: Date.now(), until: minutes && minutes > 0 ? Date.now() + minutes * 60e3 : null } : { on: false, since: null, until: null };
  save();
  arm();
  bb("pause", on ? "on" : "off", { minutes: minutes ?? null });
  if (on) onPause?.();
  broadcast();
  onChange(on);
  return state;
}

export const PAUSED_TEXT = "I'm paused, so I'm not looking at your screen or listening. Turn me back on in Aevos whenever you want.";
