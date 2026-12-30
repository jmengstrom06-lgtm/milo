// `npm run dev:test`: the app as Jake runs it, on the TEST server, with a sign-in and a data folder of its own (approved by Jake,
// Dec 30 2026). Nothing here runs in any other start, and never in a released app. main.ts imports it before anything reads a file,
// a server's address or a key. The address itself is fixed in supabaseTarget.ts: with this on, nothing else can choose the server.
import { app } from "electron";
import path from "node:path";
import { onTestServer } from "./supabaseTarget";

if (app.isPackaged) delete process.env.MILO_DEV_TEST;
export const devTest = () => onTestServer();
if (devTest()) {
  process.env.MILO_HOME = "1";
  process.env.MILO_NO_UPDATES = "1";
  process.env.MILO_NO_TELEMETRY = "1";
  process.env.MILO_AUTH_PORT ||= "47423"; // (the real one may be open too)
  app.setPath("userData", path.join(app.getPath("appData"), "Aevos on the test server"));
  process.env.MILO_LOGS = path.join(app.getPath("userData"), "Milo Logs");
}
