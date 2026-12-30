// The phone link on a real Mac (phoneLink.ts has the rules): the secret in the Mac's safe storage, when to look, Aevos's own window
// to do the work in, and stepping aside when the student uses their Mac.
import { app, BrowserWindow, ipcMain, powerMonitor, powerSaveBlocker, safeStorage } from "electron";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { account, mine, onAccountChange, restAs, userId } from "./account";
import { log as bb } from "./blackbox";
import { nowThere, thisMac } from "./dueStore";
import { milosHands } from "./hands";
import { homeWin, openHome, toHome } from "./home";
import { isPaused, onPauseChange } from "./pause";
import type { StartBody } from "./phoneJobs";
import { makePhoneLink, type PhoneKept, type PhoneSaid } from "./phoneLink";
import { prefs, withEnv } from "./prefs";
import { setAside, writeSafe } from "./safeFile";
import { smokeOn } from "./smoke";

const file = () => path.join(app.getPath("userData"), "phone.bin");
const safe = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
const load = (): PhoneKept | null => {
  try {
    const raw = fs.readFileSync(file()), k = JSON.parse(smokeOn() ? raw.toString("utf8") : safeStorage.decryptString(raw)) as PhoneKept;
    return k?.v === 1 && typeof k.uid === "string" && k.log ? k : null;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") setAside(file()); // (then the phone has to be connected again)
    return null;
  }
};
const save = (k: PhoneKept | null): boolean => {
  if (!smokeOn() && !safe()) return false; // (never on the disk as it is)
  try {
    writeSafe(file(), smokeOn() ? JSON.stringify(k) : safeStorage.encryptString(JSON.stringify(k)));
    return true;
  } catch (e) {
    bb("phone", "save_failed", { error: (e as Error).message.slice(0, 80) });
    return false;
  }
};

let locked = false, asleep = false, miloBusy = false, onScreen = false, isDev = false;
/** The overlay says when he is at something. */
export const phoneMiloBusy = (on: boolean) => void (miloBusy = on);
const OPEN_MS = 45_000, NOT_OPEN = "I couldn't open Aevos on your Mac. Open it there and send this again.";
/** The job Aevos's window still has to take, and who waits for it. */
let start: { id: string; body: StartBody; ready: (ok: true | string) => void; taken: boolean } | null = null;
const cant = (): string => {
  if (!withEnv(prefs()).newHome) return "Aevos on your Mac has the old look, and I can't work from your phone there.";
  if (isPaused()) return "Milo is paused on your Mac. He starts when you turn him back on there.";
  if (locked || (process.platform === "darwin" && powerMonitor.getSystemIdleState(60) === "locked")) return "Your Mac is locked. I start when you unlock it.";
  if (miloBusy) return "I'm in the middle of something on your Mac. This is next.";
  return "";
};
export const phone = makePhoneLink({
  who: () => { const id = userId(); return id && mine() ? { id, guest: account().guest || !account().email } : null; },
  rest: (p, i) => restAs(p, i), now: nowThere, load, save, random: () => new Uint8Array(randomBytes(32)), macName: thisMac,
  here: () => !asleep && !isPaused(), cant,
  home: {
    start: (id, body) => new Promise((done) => {
      const t = setTimeout(() => ready(NOT_OPEN), OPEN_MS);
      const ready = (ok: true | string) => { if (start?.id !== id) return; clearTimeout(t); start = null; done(ok); };
      start = { id, body, ready, taken: false };
      if (!homeWin()) openHome(isDev); // (it asks for this itself, once it is drawn)
      else toHome("milo:phone-do", { do: "start" });
    }),
    answer: (id, to, text) => toHome("milo:phone-do", { do: "answer", id, to, text }),
    stop: (id) => (start?.id === id && start.ready("Stopped."), toHome("milo:phone-do", { do: "stop", id })),
  },
  changed: () => { const s = phone.said(); awake(!!s.job); homeWin()?.webContents.setBackgroundThrottling(!s.job); /* (Aevos can be behind the page he works on: it still has to tell the phone) */ if (!s.job) onScreen = false; for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("milo:phone-do", { do: "now", said: s }); },
  log: (what, d) => bb("phone", what, d),
});
let blocker: number | null = null;
/** The Mac doesn't fall asleep while he is at something from the phone. */
function awake(on: boolean) {
  if (on && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
  else if (!on && blocker !== null) powerSaveBlocker.stop(blocker), (blocker = null);
}

let timer: ReturnType<typeof setTimeout> | null = null, going = false;
/** Look now, and then as often as phoneLink.ts says. Nothing connected: not at all. */
export async function phoneLook() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (going) return;
  going = true;
  const next = await phone.tick().finally(() => (going = false));
  if (next !== null && !timer) timer = setTimeout(() => void phoneLook(), smokeOn() ? Math.min(next, 1000) : next);
}
type Ask = { do: "said" | "connect" | "cancel" | "off" | "take" } | { do: "ready"; id: string; ok: true | string } | { do: "say"; id: string; says: unknown; onScreen?: boolean } | { do: "stop"; id: string };
export function startPhone(dev: boolean) {
  isDev = dev;
  ipcMain.handle("milo:phone", async (e, a: Ask): Promise<{ said: PhoneSaid; start?: { id: string; body: StartBody } }> => {
    const fromHome = homeWin()?.webContents === e.sender;
    if (a?.do === "connect") await phone.connect(), void phoneLook();
    else if (a?.do === "cancel") await phone.cancel();
    else if (a?.do === "off") await phone.off();
    else if (a?.do === "stop") phone.end(String(a.id), "stopped", "You stopped it on your Mac.");
    else if (fromHome && a?.do === "take" && start && !start.taken) return (start.taken = true), { said: phone.said(), start: { id: start.id, body: start.body } };
    else if (fromHome && a?.do === "ready" && start?.id === a.id) start.ready(a.ok === true ? true : String(a.ok).slice(0, 300));
    else if (fromHome && a?.do === "say") (onScreen = a.onScreen === true), phone.hear(String(a.id), a.says);
    return { said: phone.said() };
  });
  powerMonitor.on("lock-screen", () => ((locked = true), hold("Your Mac locked itself, so I stopped. Unlock it and I'll go on.")));
  powerMonitor.on("unlock-screen", () => ((locked = false), void phoneLook()));
  powerMonitor.on("suspend", () => (asleep = true));
  powerMonitor.on("resume", () => ((asleep = false), void phoneLook()));
  onPauseChange((on) => (on ? phone.end(null, "stopped", "Milo was paused on your Mac, so he stopped.") : void phoneLook()));
  onAccountChange(() => void phoneLook());
  // they use their Mac while he works on its screen: he steps aside at once, and says so on the phone
  let from = 0;
  setInterval(() => {
    if (!onScreen) return void (from = 0);
    from ||= Date.now();
    const touched = Date.now() - powerMonitor.getSystemIdleTime() * 1000;
    if (touched > from + 3000 && touched > milosHands() + 2500) hold("You're using your Mac, so I stopped to stay out of your way. Want me to go on?");
  }, 1000);
  setTimeout(() => void phoneLook(), smokeOn() ? 500 : 8000);
}
const hold = (text: string) => { const j = phone.current(); if (j && onScreen) (onScreen = false), bb("phone", "hold", {}), toHome("milo:phone-do", { do: "hold", id: j.id, text }); };
/** Aevos's window closed: nobody sees any more how it goes. */
export const phoneHomeGone = () => phone.end(null, "failed", "Aevos was closed on your Mac, so I stopped.");
