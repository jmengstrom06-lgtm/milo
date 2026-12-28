// A test build made for a friend (mac-smoke.yml, "friend_build": package.json says friendsTest). It opens as Aevos, sends Friends to the
// test server (friendsDoor.ts), and never swaps itself for the released Milo, which has no Friends. Nothing here runs in any other
// build. main.ts imports it right after smoke.ts, before anything reads these.
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { smokeOn } from "./smoke";

/** What package.json says of this build. */
export function builtFor(): { friendsTest?: unknown } {
  try {
    return JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8")) as { friendsTest?: unknown };
  } catch {
    return {};
  }
}
if (app.isPackaged && !smokeOn() && builtFor().friendsTest === true) {
  process.env.MILO_HOME = "1";
  process.env.MILO_NO_UPDATES = "1";
  process.env.MILO_NO_TELEMETRY = "1";
}
