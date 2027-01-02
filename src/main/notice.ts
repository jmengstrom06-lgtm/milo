// A notice in the corner of the Mac. Since Electron 42 macOS only shows them for a signed app, after the student allowed them:
// one that didn't come is written down, so a silent notice can be found in the log.
import { Notification, type NotificationConstructorOptions } from "electron";
import { log as bb } from "./blackbox";

export function notice(o: NotificationConstructorOptions, onClick?: () => void): void {
  const n = new Notification(o);
  if (onClick) n.on("click", onClick);
  n.on("failed", (_e, error) => bb("app", "notice_failed", { error: String(error).slice(0, 120) })); // (macOS's words, never the notice's)
  n.show();
}
