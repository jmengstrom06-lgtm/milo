// The extension test: Milo's own Chrome extension in a REAL Chromium, connected to the REAL built app, both over the
// socket they use on a student's Mac. `npm run smoke:extension` (after `npm run build`, and on a Mac
// `npx electron-builder --mac dir --arm64`). Runs on GitHub's Mac and on Linux (.github/workflows/extension.yml).
//
// Nothing between the two is a stand-in: no stubbed chrome.*, WebSocket or crypto, the connection files are the ones the
// app writes, and the extension is loaded from the folder the app serves it from. The app runs in smoke mode
// (src/main/smoke.ts): its own data folder, no keys, its server is tests-e2e/stubServer.ts. Chromium can reach this
// computer only. Steps 4 and 8 put a stand-in where the app would be, on purpose.
//
// MILO_SMOKE_BROWSER=chrome runs the same steps in the Google Chrome installed here. That one takes no --load-extension
// (since version 137), so the extension is loaded the way Chrome offers tests: Extensions.loadUnpacked over the browser's own
// pipe. Always with a new, empty profile.
// Steps 1 to 8 keep a debugger line to the extension's worker, and a worker with a debugger is never put to sleep. Steps 9 to
// 12 have a browser without one: nobody is attached to the worker, its coming and going is read from the browser's list.
//
// Prints one line per step (OK, FAIL or SKIP with the reason); the last line counts them, and any FAIL exits non-zero.
// NOTE: something that isn't the extension's but must be seen, such as an app that was killed while it quit, with the
// times of that quit. It doesn't turn the run red, and the last line counts it. In step 3, where the extension is connected, an
// unclean quit is a FAIL.
// SEEN: how each browser came up; when one comes up without the extension's worker, all that Chromium knows about it.
// A step that fails doesn't stop the next ones: each one brings about what it needs. Secrets are never printed.
//
// Away from a Mac (the electron binary itself, not the node_modules/.bin one):
//   MILO_SMOKE_APP=node_modules/electron/dist/electron MILO_SMOKE_APP_ARGS=. xvfb-run -a npm run smoke:extension
// On your own computer it won't start while Milo or Chrome is open: the test app uses the same connection file they do.
// MILO_SMOKE_CHROMIUM=<path> uses another Chromium than Playwright's own (or than the installed Chrome).

import { _electron as electron, chromium, type BrowserContext, type ElectronApplication, type Page } from "playwright";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { EXTENSION_OLD } from "../src/main/checkup";
import { startStub } from "./stubServer";

const APP = path.resolve(process.env.MILO_SMOKE_APP || "release/mac-arm64/Milo.app/Contents/MacOS/Milo");
const APP_ARGS = (process.env.MILO_SMOKE_APP_ARGS || "").split(" ").filter(Boolean);
const CHROME = process.env.MILO_SMOKE_BROWSER === "chrome"; // the installed Google Chrome, not Playwright's Chromium
const BROWSER_APP = process.env.MILO_SMOKE_CHROMIUM || (!CHROME ? chromium.executablePath() : process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/opt/google/chrome/chrome");
const OUT = path.resolve("test-results/extension", CHROME ? "chrome" : "chromium");
const REPO_EXT = path.resolve("extension");
const BRIDGE_FILE = path.join(os.homedir(), "Library", "Application Support", "Milo", "bridge.json"); // (src/main/bridge.ts)
const CI = process.env.CI === "true";
const PORT = 47321; // where the app listens first
/** The last commit whose extension is version 0.1.0. */
const OLD_COMMIT = "9ba4980ccc8151e0edbeaa39948a1bcb8a436f80";
const START_MS = 45_000; // for the app or the browser to come up
const LINK_MS = 30_000; // for the two to find each other: an awake extension looks every 2 s or so, and gives a try that hangs up after 5 s, then waits 1.5 s
const ANSWER_MS = 15_000;
const IDLE_MS = 30_000; // Chrome stops an extension's worker that did nothing for this long
const ALARM_MS = 30_000; // the extension's own alarm, counted from its worker's start
const WAKE_MS = ALARM_MS + 10_000; // for a sleeping worker to be back and connected with nobody touching Chrome

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "milo-ext-"));
const dataDir = path.join(tmp, "data");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// ---- steps, waits and what may be printed ----
const secrets = new Set<string>(); // every secret this run has seen in a connection file
/** Nothing that long and hex is printed: secrets, and the numbers and proofs made with them. */
const clean = (s: unknown) => (typeof s === "string" ? s : JSON.stringify(s) ?? String(s)).replace(/[0-9a-f]{32,}/gi, "<hex>");
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const count = { OK: 0, FAIL: 0, SKIP: 0, NOTE: 0 };
function say(what: keyof typeof count, name: string, detail: string) {
  if (ending && what !== "FAIL") return; // (the test is being stopped: what still runs has nothing to report)
  count[what]++;
  console.log(`EXTENSION ${what} ${name}${detail ? `: ${clean(detail)}` : ""}`);
}
/** What was seen, for whoever reads a failure. Not a verdict, so not counted. */
const seen = (text: string) => console.log(`EXTENSION SEEN ${clean(text)}`);
let ending = false;
/** The one way out: tidy up, the last line, the exit code. Also after an error nobody was waiting for. */
async function finish(problem?: { where: string; e: unknown }) {
  if (problem) say("FAIL", problem.where, String((problem.e as Error)?.stack ?? problem.e).split("\n").slice(0, 3).join(" | "));
  if (ending) return;
  ending = true;
  let late: NodeJS.Timeout | undefined;
  await Promise.race([(async () => tidy())(), new Promise((_, no) => (late = setTimeout(() => no(new Error("took over 30 s")), 30_000)))]).catch((e) => say("FAIL", "tidying up", String((e as Error)?.message ?? e)));
  clearTimeout(late);
  console.log(`EXTENSION ${count.FAIL ? "RED" : "GREEN"}: ${count.OK} OK, ${count.FAIL} FAIL, ${count.SKIP} SKIP, ${count.NOTE} NOTE`);
  process.exit(count.FAIL ? 1 : 0);
}
process.on("uncaughtException", (e) => void finish({ where: "the test itself", e }));
process.on("unhandledRejection", (e) => {
  // Playwright waits for several lines of a starting app at once. An app that dies at its start fails them all: the launch
  // itself reports it (startApp), the others come here.
  if (!/Process failed to launch/.test(String(e))) void finish({ where: "the test itself", e });
});
async function step(name: string, fn: () => Promise<string>) {
  const start = Date.now();
  try {
    const detail = await fn();
    say("OK", name, `${detail} (${secs(Date.now() - start)})`);
  } catch (e) {
    if (ending) return; // (it failed because the browser and the app are being put away)
    say("FAIL", name, `${String((e as Error)?.message ?? e).split("\n")[0].slice(0, 2000)} (${secs(Date.now() - start)})`);
    if (chrome && /extension's worker/.test(String(e))) await chrome.explain().catch((x) => seen(`no more to see: ${String(x).split("\n")[0]}`));
    if (bare) seen(`browser ${path.basename(bare.profile)}: ${bare.trail.join(", ")}`);
  }
}
/** Wait until `look` says done. Out of time: fails with the last thing it saw. */
async function until<T>(what: string, ms: number, look: () => Promise<{ done: boolean; saw: T }> | { done: boolean; saw: T }): Promise<T> {
  const end = Date.now() + ms;
  let saw: unknown = "nothing";
  for (;;) {
    try {
      const r = await look();
      if (r.done) return r.saw;
      saw = r.saw;
    } catch (e) {
      saw = `error: ${String((e as Error)?.message ?? e).split("\n")[0]}`; // (a window or a worker that is just coming or going)
    }
    if (Date.now() > end) throw new Error(`${what}: not within ${secs(ms)}. Saw ${clean(saw)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
function must(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error(why);
}

// ---- the app ----
type Conn = { v?: number; port: number; token: string };
let app: ElectronApplication | null = null;
let overlay: Page | null = null;
let pid = 0;
let gone: { code: number | null; signal: string | null } | null = null;
let debuggerWait = 0; // when the app, on its way out, began to wait for Playwright to let go
let env: Record<string, string> = {};
let extDir = ""; // where the app puts the extension's connection file
let port = PORT;

const configFile = () => path.join(extDir, "config.json");
const files = () => [configFile(), BRIDGE_FILE];
const readConn = (f: string): Conn | null => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8")) as Conn;
  } catch {
    return null;
  }
};
const alive = (p: number) => {
  try {
    return process.kill(p, 0);
  } catch {
    return false;
  }
};

const answers = (p: number) =>
  new Promise<boolean>((r) => {
    const s = net.connect(p, "127.0.0.1", () => (s.destroy(), r(true)));
    s.on("error", () => r(false));
  });
/** The app removes and writes the real connection file, and a browser of yours could join it through that. So on somebody's own
 *  computer the app only starts when nothing that uses the file is open. Looks, and touches nothing. */
async function safeHere() {
  if (CI) return;
  const open = new Set(execFileSync("ps", ["-axo", "comm="], { encoding: "utf8" }).split("\n").map((l) => path.basename(l.trim())));
  const quit = ["Milo", "Google Chrome", "Google Chrome Beta", "Brave Browser", "Microsoft Edge"].filter((n) => open.has(n) || open.has(n.slice(0, 15))); // (Linux keeps 15 letters)
  must(!quit.length, `${quit.join(" and ")} ${quit.length > 1 ? "are" : "is"} open. Quit ${quit.join(" and ")} first, then run this again`);
  if (!fs.existsSync(BRIDGE_FILE)) return;
  const c = readConn(BRIDGE_FILE);
  must(Number.isInteger(c?.port), `there is a connection file this test can't read, so it leaves it alone: ${BRIDGE_FILE}`);
  must(!(await answers(c!.port)), `a Milo is running (its connection file names port ${c!.port}, and that answers). Quit Milo first, then run this again`);
}
/** Remove the connection files, but only this run's own. */
const dropOurs = () => {
  for (const f of extDir ? files() : []) if (secrets.has(readConn(f)?.token ?? "")) fs.rmSync(f, { force: true });
};

/** Start the app, as tests-e2e/macSmoke.ts does, and wait for this run's connection file. */
async function startApp(): Promise<Conn> {
  await safeHere();
  const before = extDir ? readConn(configFile())?.token : undefined;
  gone = null;
  debuggerWait = 0;
  app = await electron.launch({ executablePath: APP, args: APP_ARGS, env, timeout: START_MS }).catch((e) => {
    // (Playwright doesn't pass on what the app itself said: start it once more the same way, only to hear that)
    const r = spawnSync(APP, ["--inspect=0", "--remote-debugging-port=0", ...APP_ARGS], { env, timeout: 10_000, killSignal: "SIGKILL", encoding: "utf8", maxBuffer: 1e8 });
    fs.appendFileSync(path.join(OUT, "app.log"), `${r.stdout}${r.stderr}`);
    const said = (r.stderr || r.stdout || String(r.error ?? "nothing")).trim().split("\n").slice(-8).join(" | ").slice(-1500);
    const end = (r.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT" ? "was still running after 10 s" : `ended with code ${r.status}, signal ${r.signal}`;
    throw new Error(`the app didn't start: ${String((e as Error)?.message ?? e).split("\n")[0]} Started once more it ${end}, and said: ${said}`);
  });
  app.process().stderr?.on("data", (d: Buffer) => {
    if (!debuggerWait && String(d).includes("Waiting for the debugger to disconnect")) debuggerWait = Date.now();
    fs.appendFileSync(path.join(OUT, "app.log"), d);
  });
  app.process().stdout?.on("data", (d: Buffer) => fs.appendFileSync(path.join(OUT, "app.log"), d));
  app.process().on("exit", (code, signal) => (gone = { code, signal }));
  overlay = await app.firstWindow({ timeout: START_MS });
  await overlay.locator("#root > *").first().waitFor({ state: "attached", timeout: START_MS });
  const at = await app.evaluate(({ app: a }) => ({ pid: process.pid, packaged: a.isPackaged, dir: a.getAppPath(), data: a.getPath("userData") }));
  pid = at.pid;
  extDir = at.packaged ? path.join(at.data, "Chrome Extension") : path.join(at.dir, "extension");
  const c = await until("the app's connection file", ANSWER_MS, () => {
    const now = readConn(configFile());
    return { done: !!now?.token && now.token !== before, saw: now ? `keys ${Object.keys(now)}${now.token === before ? ", the file from before" : ""}` : "no file" };
  }).then(() => readConn(configFile())!);
  secrets.add(c.token);
  port = c.port;
  return c;
}
const appRunning = () => !!app && !gone && alive(pid);

/** What the app's own log says about the quit, in ms after it was asked (the same lines tests-e2e/macSmoke.ts prints). */
function quitLog(asked: number): string[] {
  const dir = path.join(dataDir, "Milo Logs"), out: string[] = [];
  const f = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.startsWith("session-")).sort().at(-1) : undefined;
  if (!f) return ["no log"];
  const day = new Date(asked).toISOString().slice(0, 11);
  for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
    try {
      const e = JSON.parse(line) as { t: string; ev: string; slow?: string[]; error?: string };
      const at = Date.parse(`${day}${e.t}Z`) - asked;
      if (at >= -50 && /^(quit_|shutdown|uncaught|unhandled|extension_disconnected$|config_remove_failed$)/.test(e.ev)) out.push(`${e.ev}${e.slow ? `(slow: ${e.slow.join("+")})` : ""}@${at}ms`);
    } catch {
      /* partial line */
    }
  }
  return out.length ? out : ["nothing logged"];
}
/** How the two found each other, for a meeting that took long: each step the extension took, and what the app's log says about it, in ms after `from`. */
function meeting(from: number, b: { calls: { t: number; what: string }[] }): string {
  const all = b.calls.filter((c) => c.t >= from - 5000).map((c) => ({ t: c.t, what: `ext ${c.what}` }));
  const dir = path.join(dataDir, "Milo Logs");
  const f = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.startsWith("session-")).sort().at(-1) : undefined;
  for (const line of f ? fs.readFileSync(path.join(dir, f), "utf8").split("\n") : []) {
    try {
      const e = JSON.parse(line) as { t: string; src?: string; ev: string; why?: string };
      if (/^(trace_|listening|unproven_closed|rejected_connection|extension_|config_|server_error|native_host)/.test(e.ev)) all.push({ t: Date.parse(`${new Date(from).toISOString().slice(0, 11)}${e.t}Z`), what: `APP ${e.ev}${e.why ? ` (${e.why})` : ""}${(e as any).ms_ ? ` ${(e as any).ms_}ms` : ""}` });
    } catch {
      /* partial line */
    }
  }
  return all.sort((x, y) => x.t - y.t).map((x) => `${x.t - from} ${x.what}`).join(", ");
}
type Quit = { clean: boolean; times: string };
/** Quit the way the student's own Quit button does, and say how it went. An unclean end is a NOTE in the output, unless the step
 *  itself fails on it (`judged`). */
async function quitApp(name: string, judged = false): Promise<Quit> {
  const up = secs(await app!.evaluate(() => process.uptime() * 1000));
  const asked = Date.now();
  let filesGone = 0, over = 0;
  await overlay!.evaluate(() => (window as unknown as { milo: { quit: () => void } }).milo.quit()).catch((e) => {
    if (!/closed/i.test(String(e))) throw e; // (gone before the call came back: that is the quit working)
  });
  while (!over && Date.now() - asked < 20_000) {
    // (in this order: files that are gone with the app still there were removed by the app)
    if (!filesGone && files().every((f) => !fs.existsSync(f)) && alive(pid)) filesGone = Date.now();
    if (gone && !alive(pid)) over = Date.now();
    else await new Promise((r) => setTimeout(r, 10));
  }
  const how = gone as { code: number | null; signal: string | null } | null;
  const at = (t: number) => (t ? `${t - asked}ms` : "never");
  const times = [...quitLog(asked), `files gone while it ran@${at(filesGone)}`, `waits for the debugger@${at(debuggerWait)}`, `ended@${at(over)}`, `the app had been up ${up}`].join(", ");
  must(over, `the app doesn't quit: ${times}`);
  app = overlay = null;
  const clean = how?.code === 0 && !how.signal;
  const end = `the quit ended with code ${how?.code}, signal ${how?.signal}: ${times}`;
  if (!clean && judged) return { clean, times: end };
  if (!clean) say("NOTE", name, end);
  else if (over - asked > 3000) say("NOTE", name, `a slow quit, ${secs(over - asked)}: ${times}`); // (src/main/quit.ts: gone within 3 s)
  return { clean, times };
}
async function killApp() {
  if (!app) return;
  if (alive(pid)) process.kill(pid, "SIGKILL");
  await until("the killed app is gone", ANSWER_MS, () => ({ done: !alive(pid) && !!gone, saw: "still there" }));
  app = overlay = null;
}
/** What the app itself says about the extension: true, false, or "old" (the same answer its windows get). */
const appSays = () => overlay!.evaluate(() => (window as unknown as { milo: { bridgeStatus: () => Promise<boolean | "old"> } }).milo.bridgeStatus());
/** The app's own checkup, its line about Chrome. */
const checkup = async () => {
  const items = await overlay!.evaluate(() => (window as unknown as { milo: { checkup: () => Promise<{ id: string; ok: boolean | null; detail: string }[]> } }).milo.checkup());
  const c = items.find((i) => i.id === "chrome");
  must(c, `the checkup has no line about Chrome, only ${items.map((i) => i.id)}`);
  return { ok: c.ok, detail: c.detail };
};
/** Ask the extension through the app's own bridge: the module it has loaded, the `call` its web tasks import. */
const ask = <T>(cmd: string, args: Record<string, unknown>) =>
  app!.evaluate(({ app: a }, q) => {
    const { createRequire } = process.getBuiltinModule("module");
    return (createRequire(`${a.getAppPath()}/package.json`)("./dist/main/bridge.js") as { call: (c: string, x: unknown, ms: number) => Promise<unknown> }).call(q.cmd, q.args, q.ms);
  }, { cmd, args, ms: ANSWER_MS }) as Promise<T>;

// ---- the browser ----
/** What every browser here gets: its own log, and nothing but this computer to talk to. */
const shared = (profile: string) => ["--enable-logging", `--log-file=${path.join(profile, "chromium.log")}`, "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"];
/** The ids Chromium gives an extension loaded from this folder: made from its path (the real one: on a Mac /var is /private/var). */
const idsOf = (dir: string) => [...new Set([fs.realpathSync(dir), dir])].map((d) => [...createHash("sha256").update(d).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join(""));
/** Is this target the worker of the extension in `dir`? By its id: Chromium's own extensions can have a background.js too. */
const isWorker = (t: { type: string; url: string }, dir: string) => t.type === "service_worker" && idsOf(dir).some((id) => t.url === `chrome-extension://${id}/background.js`);

type Target = { targetId: string; type: string; url: string; attached: boolean };
/** A browser we start ourselves, with a new profile, and talk to over its own pipe (fds 3 and 4). It attaches to nothing: the
 *  extension's worker lives and sleeps as on a student's Mac, and `worker` follows it in the browser's list of targets. */
class Bare {
  worker: { id: string; since: number } | null = null; // running now
  slept = 0; // other workers that went away meanwhile (Chrome's own extensions have some)
  gone = "";
  trail: string[] = []; // what happened, in ms from the launch
  private dir = "";
  private id = 0;
  private rest = "";
  private born = Date.now();
  private others = new Set<string>();
  private asked = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  private constructor(readonly profile: string, private proc: ChildProcess) {
    proc.stdio[4]!.on("data", (d: Buffer) => {
      const all = (this.rest + d.toString("latin1")).split("\0"); // (cut at the zeros first: a letter can come in two halves)
      this.rest = all.pop()!;
      for (const m of all) this.heard(JSON.parse(Buffer.from(m, "latin1").toString("utf8")));
    });
    const over = (why: string) => {
      this.gone ||= why;
      for (const a of this.asked.values()) a.no(new Error(`the browser is gone (${why})`));
      this.asked.clear();
    };
    proc.stdio[3]!.on("error", () => {}); // (written to a browser that just ended: "exit" says so)
    proc.on("error", (e) => over(e.message));
    proc.on("exit", (code, signal) => over(`code ${code}, signal ${signal}`));
  }
  static extra: string[] = [];
  static async start(args: string[] = []): Promise<Bare> {
    const profile = fs.mkdtempSync(path.join(tmp, "profile-"));
    const all = [`--user-data-dir=${profile}`, "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-component-update", "--disable-background-networking", "--password-store=basic", "--use-mock-keychain", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), ...shared(profile), ...args, ...Bare.extra, "about:blank"];
    const b = new Bare(profile, spawn(BROWSER_APP, all, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }));
    try {
      b.note(`${((await b.send("Browser.getVersion", {}, START_MS)) as { product: string }).product} is up`);
      return b;
    } catch (e) {
      await b.close();
      const log = path.join(profile, "chromium.log");
      throw new Error(`${BROWSER_APP} doesn't come up: ${(e as Error).message}. Its log: ${fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").slice(-5).join(" | ").slice(-1000) : "none"}`);
    }
  }
  /** A browser with the extension in it, and nobody attached to anything. */
  static async open(dir: string): Promise<Bare> {
    const b = await Bare.start(CHROME ? [] : [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`]);
    try {
      b.dir = dir;
      await b.send("Target.setDiscoverTargets", { discover: true });
      if (CHROME) await b.load(dir);
      await until("the extension's worker in the browser's list", START_MS, () => ({ done: !!b.worker, saw: b.trail.at(-1) }));
      seen(`browser ${path.basename(b.profile)}, no debugger at the worker: ${b.trail.join(", ")}`);
      return b;
    } catch (e) {
      seen(`browser ${path.basename(b.profile)}: ${b.trail.join(", ")}`);
      await b.close();
      throw e;
    }
  }
  /** Load the extension as "Load unpacked" on chrome://extensions does. */
  async load(dir: string) {
    const { id } = await this.send<{ id: string }>("Extensions.loadUnpacked", { path: dir }).catch((e) => {
      throw new Error(`this browser doesn't load an extension for a test: ${(e as Error).message}`);
    });
    must(idsOf(dir).includes(id), `loaded as ${id}, expected ${idsOf(dir).join(" or ")}`);
    const on = await this.send<{ extensions: { id: string; enabled: boolean }[] }>("Extensions.getExtensions").then((r) => r.extensions.find((x) => x.id === id)?.enabled, () => undefined); // (newer than loadUnpacked)
    this.note(`the extension is loaded${on === undefined ? "" : on ? " and on" : ", but this browser keeps it OFF"}`);
  }
  send<T = unknown>(method: string, params: object = {}, ms = ANSWER_MS): Promise<T> {
    if (this.gone) return Promise.reject(new Error(`the browser is gone (${this.gone})`));
    const id = ++this.id;
    return new Promise<T>((ok, no) => {
      const late = setTimeout(() => (this.asked.delete(id), no(new Error(`${method}: no answer in ${secs(ms)}`))), ms);
      this.asked.set(id, { ok: (v) => (clearTimeout(late), ok(v)), no: (e) => (clearTimeout(late), no(e)) });
      (this.proc.stdio[3] as NodeJS.WritableStream).write(`${JSON.stringify({ id, method, params })}\0`);
    });
  }
  private note(text: string) {
    this.trail.push(`${Date.now() - this.born}ms ${text}`);
  }
  private heard(m: { id?: number; method?: string; params?: any; result?: unknown; error?: { message: string } }) {
    if (m.id) {
      const a = this.asked.get(m.id);
      this.asked.delete(m.id);
      return void (m.error ? a?.no(new Error(m.error.message)) : a?.ok(m.result));
    }
    if (/^Target\.target(Created|InfoChanged)$/.test(m.method ?? "")) {
      const t = m.params.targetInfo as Target;
      if (!this.dir || t.type !== "service_worker") return;
      if (!isWorker(t, this.dir)) return void this.others.add(t.targetId);
      if (this.worker?.id === t.targetId) return;
      this.worker = { id: t.targetId, since: Date.now() };
      this.note("its worker runs");
    }
    if (m.method === "Target.targetDestroyed") {
      if (this.others.delete(m.params.targetId)) this.slept++;
      if (this.worker?.id !== m.params.targetId) return;
      this.worker = null;
      this.note("its worker stopped");
    }
  }
  /** Stop the worker, as Chrome stops an idle one: through the browser, and only if nobody is attached to it. Just after its alarm
   *  went, so what follows is about the longest wait there is. */
  async sleep(): Promise<number> {
    await until("a moment just after the worker's alarm", ALARM_MS * 2, () => {
      const at = this.worker ? (Date.now() - this.worker.since) % ALARM_MS : -1;
      return { done: at > 2000 && at < 5000, saw: `${at}ms after it` };
    });
    const id = this.worker!.id;
    const t = (await this.send<{ targetInfos: Target[] }>("Target.getTargets")).targetInfos.find((x) => x.targetId === id);
    must(t && !t.attached, `a debugger holds the extension's worker awake: ${JSON.stringify(t)}`);
    await this.send("Target.closeTarget", { targetId: id });
    await until("the extension's worker stops", ANSWER_MS, () => ({ done: this.worker?.id !== id, saw: "still running" }));
    return Date.now();
  }
  async close() {
    await this.send("Browser.close", {}, 5000).catch(() => {});
    await until("the browser is gone", 10_000, () => ({ done: !!this.gone, saw: "still there" })).catch(() => this.proc.kill("SIGKILL"));
  }
}
/** A Chromium with one extension, and a debugger line of our own to its worker: what its badge says, and all it sends. */
class Browser {
  sent: string[] = []; // every address, header and message that left the worker, as Chromium's own network log has it
  frames = 0; // of those, socket messages
  calls: { t: number; what: string }[] = []; // each step of each try to reach the app, and when
  configReads = 0;
  lost = ""; // why our line to it is gone, if it is
  whole = true; // opened with no app to call, so nothing it sent is missing from the record
  private closing = false;
  private zero = 0;
  private worker = ""; // the session of its worker: the newest that is still attached
  private sessions: string[] = []; // all of them, oldest first
  private listed = new Map<string, number>(); // its workers in Chromium's own list of targets, and since when
  private trail: string[] = []; // what happened, in ms from the launch
  private id = 0;
  private asked = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();
  private constructor(readonly ctx: BrowserContext, private cdp: WebSocket, private dir: string, private profile: string, private born: number, private own: Bare | null) {}
  private ours = (t: { type: string; url: string }) => isWorker(t, this.dir);
  private note(text: string) {
    this.trail.push(`${Date.now() - this.born}ms ${text}`);
  }

  static async open(dir: string): Promise<Browser> {
    const born = Date.now();
    // (an installed Chrome: ours from the start, and Playwright joins over the port)
    const own = CHROME ? await Bare.start(["--remote-debugging-port=0"]) : null;
    const profile = own?.profile ?? fs.mkdtempSync(path.join(tmp, "profile-"));
    const where = () => until("Chromium's debugging port", START_MS, () => {
      const f = path.join(profile, "DevToolsActivePort"), text = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
      return { done: text.includes("/devtools/"), saw: text };
    }).then((t) => t.trim().split("\n")).then(([p, at]) => `ws://127.0.0.1:${p}${at}`);
    const ctx = own ? await where().then(async (at) => (await chromium.connectOverCDP(at, { timeout: START_MS })).contexts()[0]).catch(async (e) => {
      await own.close();
      throw e;
    }) : await chromium.launchPersistentContext(profile, {
      headless: false,
      executablePath: BROWSER_APP,
      timeout: START_MS,
      // (a debugging port beside Playwright's own line: Playwright 1.49 shows no network events of a worker)
      args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, "--remote-debugging-port=0", ...shared(profile)],
    });
    let b: Browser | undefined;
    const launched = Date.now() - born;
    try {
      const cdp = new WebSocket(await where());
      b = new Browser(ctx, cdp, dir, profile, born, own);
      const it = b;
      b.trail.push(`${launched}ms Playwright has the browser`);
      b.whole = !appRunning();
      cdp.on("message", (raw) => it.heard(JSON.parse(String(raw))));
      await new Promise((ok, no) => (cdp.once("open", ok), cdp.once("error", no)));
      cdp.on("error", (e) => (it.lost ||= e.message));
      cdp.on("close", () => void (it.closing || (it.lost ||= "closed")));
      b.note(`our line is open${b.whole ? "" : ", with the app running"}`);
      // (held at its start until we listen, so a worker that Chromium starts again is heard from its first word)
      b.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      b.send("Target.setDiscoverTargets", { discover: true });
      await own?.load(dir);
      await until("the extension's worker", START_MS, async () => {
        it.attachMissed();
        return { done: !!(await it.badge()), saw: "no worker" };
      });
      b.note("its worker answers");
      seen(`browser ${path.basename(profile)}: ${b.trail.join(", ")}`);
      return b;
    } catch (e) {
      await b?.explain().catch((x) => seen(`no more to see: ${String(x).split("\n")[0]}`));
      await (own ?? ctx).close().catch(() => {});
      throw e;
    }
  }

  private send(method: string, params: object, sessionId?: string) {
    const id = ++this.id;
    this.cdp.send(JSON.stringify({ id, method, params, sessionId }));
    return id;
  }
  /** Chromium lists the worker as a target, but attaching by itself it left it out: attach to it, and say so. */
  private attachMissed() {
    if (this.sessions.length) return;
    for (const [targetId, since] of this.listed) {
      if (Date.now() - since < 2000) continue;
      this.listed.delete(targetId);
      this.whole = false; // (it ran unheard until now)
      this.note("attaching to the worker by hand");
      say("NOTE", "the browser", "Chromium runs the extension's worker and lists it, but didn't attach us to it by itself: attached by hand");
      this.send("Target.attachToTarget", { targetId, flatten: true });
    }
  }
  /** Everything Chromium knows about the extension and its worker, for a browser where the worker can't be found. Waits for nothing long. */
  async explain() {
    const soon = <T>(what: string, p: Promise<T>) => {
      let t: NodeJS.Timeout | undefined;
      return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("no answer in 8 s")), 8000)))]).catch((e) => `${what}: ${String((e as Error)?.message ?? e).split("\n")[0]}`).finally(() => clearTimeout(t));
    };
    seen(`browser ${path.basename(this.profile)}: ${this.trail.join(", ")}`);
    seen(`folder ${this.dir} (real path ${fs.realpathSync(this.dir)}), files ${fs.readdirSync(this.dir).sort()}, id expected ${idsOf(this.dir).join(" or ")}`);
    const targets = await soon("targets", new Promise<unknown>((ok) => this.asked.set(this.send("Target.getTargets", {}), (m) => ok(((m.result as { targetInfos?: { type: string; url: string; attached: boolean }[] })?.targetInfos ?? []).map((t) => `${t.type} ${t.url} attached=${t.attached}`)))));
    seen(`Chromium's targets: ${JSON.stringify(targets)}`);
    seen(`workers Playwright has: ${JSON.stringify(this.ctx.serviceWorkers().map((w) => w.url()))}`);
    // its state before anything is touched: on the page that is open anyway (a new tab would wake a sleeping worker)
    const told: string[] = [];
    const versions = async () => (told.length = 0, await new Promise((ok) => setTimeout(ok, 1500)), JSON.stringify(told));
    await soon("ServiceWorker domain", (async () => {
      const c = await this.ctx.newCDPSession(this.ctx.pages()[0]);
      c.on("ServiceWorker.workerRegistrationUpdated", (e) => told.push(...e.registrations.map((x) => `registered ${x.scopeURL}${x.isDeleted ? " deleted" : ""}`)));
      c.on("ServiceWorker.workerVersionUpdated", (e) => told.push(...e.versions.map((x) => `${x.scriptURL} ${x.status}, ${x.runningStatus}`)));
      c.on("ServiceWorker.workerErrorReported", (e) => told.push(`ERROR ${e.errorMessage.errorMessage} at ${e.errorMessage.sourceURL}:${e.errorMessage.lineNumber}`));
      const first = versions();
      await c.send("ServiceWorker.enable");
      seen(`workers as Chromium has them: ${await first}`);
    })()).then((x) => typeof x === "string" && seen(x));
    const tab = await soon("a new tab", this.ctx.newPage());
    if (typeof tab === "string") seen(tab);
    else {
      const all = await soon("chrome://extensions", (async () => {
        await tab.goto("chrome://extensions");
        return tab.evaluate(async () => {
          type Ext = { id: string; name: string; version: string; state: string; path?: string; disableReasons: Record<string, boolean>; manifestErrors: { message: string }[]; runtimeErrors: { message: string }[]; views: { type: string; url: string }[] };
          const list = (await (globalThis as unknown as { chrome: { developerPrivate: { getExtensionsInfo: (o: object) => Promise<Ext[]> } } }).chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true }));
          return list.map((e) => ({ id: e.id, name: e.name, version: e.version, state: e.state, path: e.path, off: Object.keys(e.disableReasons).filter((k) => e.disableReasons[k]), errors: [...e.manifestErrors, ...e.runtimeErrors].map((x) => x.message), views: e.views.map((v) => `${v.type} ${v.url}`) }));
        });
      })());
      seen(`extensions as Chromium has them: ${JSON.stringify(all)}`);
      seen(`workers once a tab was opened (that wakes a sleeping one): ${await versions()}`);
    }
    seen(`since then: ${this.trail.slice(-6).join(", ")}`);
    const log = path.join(this.profile, "chromium.log"), lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
    fs.writeFileSync(path.join(OUT, `${path.basename(this.profile)}.log`), clean(lines.join("\n")));
    const matter = [...new Set(lines.filter((l) => /extension|worker|ERROR|FATAL/i.test(l) && !/dbus/i.test(l)).map((l) => l.replace(/^\[[\d:/.]+:/, "[")))]; // (without pid and time, each once; Linux without a dbus says so endlessly)
    seen(`Chromium's log, ${lines.length} lines, of ${matter.length} that matter the last 15: ${matter.slice(-15).map((l) => l.slice(0, 250)).join(" | ") || "none"}`);
    const ps = execFileSync("ps", ["-axww", "-o", "pid=,ppid=,etime=,args="], { encoding: "utf8", maxBuffer: 1e8 }).split("\n").filter((l) => l.includes("--user-data-dir=") && !l.includes("--type="));
    seen(`browsers running: ${ps.map((l) => `${l.trim().split(/\s+/).slice(0, 3).join(" ")} ${path.basename(/--user-data-dir=(.*?)(?= --|$)/.exec(l)?.[1] ?? "")}`).join(" | ") || "none"}`);
  }
  private heard(m: { id?: number; sessionId?: string; method?: string; params?: any; result?: unknown; error?: { message: string } }) {
    if (m.id) {
      if (m.error) this.note(`Chromium refused a command: ${m.error.message}`);
      return void (this.asked.get(m.id)?.(m), this.asked.delete(m.id));
    }
    const p = m.params;
    if (/^Target\.target(Created|InfoChanged)$/.test(m.method ?? "") && this.ours(p.targetInfo) && !this.listed.has(p.targetInfo.targetId)) {
      this.listed.set(p.targetInfo.targetId, Date.now());
      this.note("its worker is listed");
    }
    if (m.method === "Target.targetDestroyed" && this.listed.delete(p.targetId)) this.note("its worker is no longer listed");
    if (m.method === "Target.attachedToTarget") {
      if (this.ours(p.targetInfo)) {
        this.sessions.push((this.worker = p.sessionId));
        this.send("Network.enable", {}, p.sessionId);
        this.calls.push({ t: Date.now(), what: "its worker is there" });
        this.note(`attached to its worker, ${p.waitingForDebugger ? "held at its start" : "already running"}`);
      } else if (p.targetInfo.type === "service_worker") this.note(`another worker: ${p.targetInfo.url}`);
      this.send("Runtime.runIfWaitingForDebugger", {}, p.sessionId);
    }
    if (m.method === "Target.detachedFromTarget" && this.sessions.includes(p.sessionId)) {
      this.sessions = this.sessions.filter((x) => x !== p.sessionId);
      this.worker = this.sessions.at(-1) ?? "";
      this.calls.push({ t: Date.now(), what: "its worker is gone" });
      this.note(`detached from its worker, ${this.sessions.length} left`);
    }
    if (!m.sessionId || !this.sessions.includes(m.sessionId)) return;
    if (p?.wallTime) this.zero = p.wallTime - p.timestamp;
    const call = (what: string) => this.calls.push({ t: Math.round(this.zero && p?.timestamp ? (this.zero + p.timestamp) * 1000 : Date.now()), what: `${what}${this.zero && p?.timestamp ? ` (told ${Math.round(Date.now() - (this.zero + p.timestamp) * 1000)}ms later)` : ""}` });
    if (m.method === "Network.webSocketCreated") call("calls");
    if (m.method === "Network.webSocketWillSendHandshakeRequest") call("dials");
    if (m.method === "Network.webSocketHandshakeResponseReceived") call(`is let in (${p.response.status})`);
    if (m.method === "Network.webSocketFrameSent") call(`says ${Object.keys(JSON.parse(p.response.payloadData)).join("+")}`);
    if (m.method === "Network.webSocketFrameReceived") call("hears the app");
    if (m.method === "Network.webSocketFrameError") call(`error ${p.errorMessage}`);
    if (m.method === "Network.webSocketClosed") call("call over");
    if (m.method === "Network.requestWillBeSent" && p.request.url.endsWith("/config.json")) call("reads the file");
    if (m.method === "Network.webSocketCreated") this.sent.push(`address ${p.url}`);
    if (m.method === "Network.webSocketWillSendHandshakeRequest") this.sent.push(`headers ${JSON.stringify(p.request.headers)}`);
    if (m.method === "Network.webSocketFrameSent") (this.frames++, this.sent.push(`message ${p.response.payloadData}`));
    if (m.method === "Network.requestWillBeSent") {
      if (p.request.url.endsWith("/config.json")) this.configReads++;
      this.sent.push(`request ${p.request.url} ${JSON.stringify(p.request.headers)} ${p.request.postData ?? ""}`);
    }
  }
  /** The extension's own badge and title, and its version. */
  async badge(): Promise<{ badge: string; title: string; version: string }> {
    must(!this.lost, `the line to the browser is gone (${this.lost})`);
    must(this.worker, "the extension's worker isn't running");
    const expression = "(async () => ({ badge: await chrome.action.getBadgeText({}), title: await chrome.action.getTitle({}), version: chrome.runtime.getManifest().version }))()";
    const r = await new Promise<{ result?: unknown; error?: { message: string } }>((ok, no) => {
      const id = this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, this.worker);
      const late = setTimeout(() => (this.asked.delete(id), no(new Error("the extension's worker doesn't answer"))), 5000);
      this.asked.set(id, (m) => (clearTimeout(late), ok(m)));
    });
    const a = r.result as { result?: { value?: { badge: string; title: string; version: string } }; exceptionDetails?: { exception?: { description?: string } } } | undefined;
    const v = a?.result?.value;
    // (a worker that is only just starting has no chrome.* yet: an error, which those who wait try again)
    must(v && !a.exceptionDetails, `the extension's worker answered ${JSON.stringify(a?.exceptionDetails?.exception?.description ?? r.error ?? a).slice(0, 200)}`);
    return v;
  }
  async evalIn(expression: string): Promise<any> {
    return new Promise((ok) => {
      const late = setTimeout(() => ok("no answer in 10 s"), 10_000);
      this.asked.set(this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, this.worker), (m: any) => (clearTimeout(late), ok(m.result?.exceptionDetails?.exception?.description ?? m.result?.result?.value ?? m.error)));
    });
  }
  tabs = () => this.ctx.pages().map((p) => p.url());
  async close() {
    this.closing = true;
    this.cdp.close();
    await (this.own ?? this.ctx).close();
  }
}
let chrome: Browser | null = null; // steps 1 to 8
let bare: Bare | null = null; // steps 9 to 12
async function useBrowser(dir: string) {
  await chrome?.close().catch(() => {});
  chrome = null;
  return (chrome = await Browser.open(dir));
}

/** Wait until the app says the extension is connected, with no look at the extension itself. */
const appConnected = (ms: number) =>
  until("the app says the extension is connected", ms, async () => {
    const s = await appSays();
    return { done: s === true, saw: s };
  });
/** The app and today's extension, connected, in a browser with no debugger at the extension's worker. */
async function undisturbed(): Promise<Bare> {
  await chrome?.close().catch(() => {}); // (one browser at a time: two would take turns at the app)
  chrome = null;
  if (bare && !(appRunning() && (await appConnected(5000).catch(() => false)))) {
    await bare.close(); // (a worker that didn't come back is the step before's to report: this one gets a new browser)
    bare = null;
  }
  bare ??= await Bare.open(extDir);
  if (!appRunning()) await startApp();
  await appConnected(LINK_MS);
  return bare;
}

/** Any of this run's secrets in a text, as it is or in base64. */
const hasSecret = (text: string) => [...secrets].some((t) => [t, Buffer.from(t).toString("base64"), Buffer.from(t, "hex").toString("base64")].some((x) => text.toLowerCase().includes(x.toLowerCase())));
/** Nothing on record has it. Says so when the record may lack the browser's first call. */
function nothingSaidIt(): string {
  must(!chrome!.lost, `the line to the browser is gone (${chrome!.lost}), so the record of what it sent has a hole`);
  const bad = chrome!.sent.filter(hasSecret);
  must(!bad.length, `the extension sent the secret, ${bad.length} times, first in its ${bad[0]?.split(" ")[0]}`);
  return chrome!.whole ? "" : ". NOT on record: what this browser sent in its first moment, it was opened with the app already running";
}

const ON = { badge: "", title: "Milo: connected" };
const OFF = { badge: "off", title: "Milo: not running" };
const shows = (want: { badge: string; title: string }, ms: number) =>
  until(`the extension shows "${want.title}"`, ms, async () => {
    const b = await chrome!.badge();
    return { done: b.badge === want.badge && b.title === want.title, saw: b };
  });
/** Connected, on both sides. Gives how long the app waited for it; a long wait prints every step of it. */
const connected = async (): Promise<string> => {
  const from = Date.now();
  const long = () => chrome && seen(`how they met, in ms after the app was up: ${meeting(from, chrome)}`);
  await appConnected(LINK_MS).catch((e) => {
    long();
    throw e;
  });
  const took = Date.now() - from;
  if (took > 5000) long();
  await shows(ON, ANSWER_MS);
  return secs(took);
};
/** A browser with today's extension: the one that is open, if it still answers. */
const haveBrowser = async () => (chrome && !chrome.lost ? chrome : useBrowser(extDir));
let met: Browser | null = null; // the browser that has been connected to the app
/** The app and today's extension, running and connected, whatever the step before left. */
async function both() {
  await haveBrowser();
  if (!appRunning()) await startApp();
  await connected();
  met = chrome;
}

// ---- what stands where the app would be (steps 4 and 8) ----
type Caller = { sock: WebSocket; said: string[]; closed: boolean };
async function standIn(onHello: (c: Caller, n: string, i: number) => void) {
  const callers: Caller[] = [];
  const asked: string[] = []; // address and headers of each call
  const wss = new WebSocketServer({ host: "127.0.0.1", port });
  await new Promise((ok, no) => (wss.once("listening", ok as () => void), wss.once("error", no)));
  wss.on("connection", (sock, req) => {
    asked.push(`${req.url} ${JSON.stringify(req.headers)}`);
    const c: Caller = { sock, said: [], closed: false };
    const i = callers.push(c) - 1;
    sock.on("error", () => {});
    sock.on("close", () => (c.closed = true));
    sock.on("message", (raw) => {
      c.said.push(String(raw));
      if (c.said.length === 1) onHello(c, (JSON.parse(String(raw)) as { n: string }).n, i);
    });
  });
  return { callers, asked, close: () => (wss.clients.forEach((s) => s.terminate()), new Promise((r) => wss.close(r))) };
}

async function main() {
  if (!fs.existsSync(APP)) return say("FAIL", "0 setup", `no built app at ${APP}`);
  if (!fs.existsSync(BROWSER_APP)) return say("FAIL", "0 setup", `no browser at ${BROWSER_APP}`);
  if (CHROME) {
    const name = execFileSync(BROWSER_APP, ["--version"], { encoding: "utf8" }).trim();
    seen(`the browser: ${name}`);
    if (/for Testing|Chromium/.test(name)) {
      if (CI) return say("FAIL", "0 setup", `this should be the installed Google Chrome, it is ${name}`);
      say("NOTE", "0 setup", "a stand-in for the installed Google Chrome, loaded the same way: says nothing about the real one");
    }
  }
  try {
    await safeHere();
  } catch (e) {
    return say("FAIL", "0 setup", (e as Error).message);
  }
  if (await answers(PORT)) return say("FAIL", "0 setup", `something already listens on ${PORT}. Is Milo open? Quit him first`);

  const stub = await startStub();
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/(_API_KEY|_TOKEN|SECRET)$/i.test(k)) env[k] = v;
  Object.assign(env, { MILO_SMOKE: "1", MILO_SMOKE_DATA: dataDir, MILO_SUPABASE_URL: stub.url, MILO_NO_TELEMETRY: "1", MILO_NO_UPDATES: "1" });

  // the page the app opens: its words are made up now, so only the page itself can have said them
  const word = `wombat${randomBytes(6).toString("hex")}`;
  const hits: string[] = [];
  const site = http.createServer((req, res) => {
    hits.push(req.url ?? "");
    res.setHeader("Content-Type", "text/html").end(`<title>Extension test page</title><main><h1>Hello</h1><p>The word is ${word}.</p><button>Press me</button></main>`);
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const url = (p: string) => `http://127.0.0.1:${(site.address() as net.AddressInfo).port}${p}`;

  // The app once, by itself: it says where its extension folder is (an installed app makes that folder when it starts).
  let ready = false;
  await step("0 setup", async () => {
    await startApp();
    const differs = fs.readdirSync(REPO_EXT).filter((f) => f !== "config.json" && !(fs.existsSync(path.join(extDir, f)) && fs.readFileSync(path.join(extDir, f)).equals(fs.readFileSync(path.join(REPO_EXT, f)))));
    must(!differs.length, `the app's extension folder is not the repo's: ${differs}`);
    // (how it quits is for step 3 to judge; here an unclean end is a NOTE, and what it left goes)
    const q = await quitApp("0 setup");
    dropOurs();
    ready = true;
    return `the app starts, and serves the repo's extension${q.clean ? `. Its quit: ${q.times}` : ""}`;
  });
  if (!ready) return;

  let first: Conn | null = null;
  const WATCH = `(() => {
    const t = (self.__t = []), T = (w) => t.push([Date.now(), w]);
    let last = Date.now();
    setInterval(() => { const n = Date.now(); if (n - last > 400) T("worker stood still " + (n - last) + "ms"); last = n; }, 100);
    for (const k of ["importKey", "verify", "sign"]) { const o = crypto.subtle[k].bind(crypto.subtle); Object.defineProperty(crypto.subtle, k, { value: async (...a) => { const s = Date.now(); const r = await o(...a); T(k + " took " + (Date.now() - s) + "ms"); return r; } }); }
    const W = WebSocket;
    self.WebSocket = class extends W {
      constructor(u) { super(u); T("new socket"); this.addEventListener("open", () => T("socket open")); this.addEventListener("message", () => T("socket message")); this.addEventListener("close", () => T("socket close")); }
      send(d) { T("socket send"); super.send(d); }
    };
    const f = self.fetch; self.fetch = async (...a) => { const s = Date.now(); try { return await f(...a); } finally { T("fetch took " + (Date.now() - s) + "ms"); } };
    const n = chrome.runtime.sendNativeMessage; try { chrome.runtime.sendNativeMessage = (h, m, cb) => { const s = Date.now(); return n.call(chrome.runtime, h, m, (x) => { T("native took " + (Date.now() - s) + "ms"); cb(x); }); }; } catch (e) { T("native not watched"); }
    return "watching";
  })()`;
  const FRONT = ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling"];
  const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const mac = process.platform === "darwin";
  const top = () => { const r = spawnSync("ps", mac ? ["-Arcwwxo", "pcpu,pri,comm"] : ["-eo", "pcpu,pri,comm", "--sort=-pcpu"], { encoding: "utf8" }); return `load ${os.loadavg().map((x) => x.toFixed(1))}; ${r.stdout.trim().split("\n").slice(1, 11).map((l) => l.trim().replace(/\s+/g, " ")).join(" | ")}`; };
  // A: as step 1. B: the same, with the switches Playwright gives its own Chromium. C: nobody attached to the worker.
  // D: as C, and the browser has been open a minute.
  for (const [n, kind] of (process.env.TRACE || "A,C,B,C,A,D,B,A,C,B").split(",").entries()) await step(`trace ${n} ${kind}`, async () => {
    await chrome?.close().catch(() => {}); await bare?.close(); chrome = null; bare = null;
    await killApp(); dropOurs();
    seen(`trace ${n} before: ${top()}`);
    Bare.extra = kind === "B" ? FRONT : [];
    const t0 = Date.now();
    if (kind === "A" || kind === "B") { await useBrowser(extDir); seen(`trace ${n}: ${await chrome!.evalIn(WATCH)}`); const w = Date.now(); await shows(OFF, 60_000); seen(`trace ${n}: says off after ${Date.now() - w}ms`); }
    else { bare = await Bare.open(extDir); await nap(kind === "D" ? 60_000 : 3000); }
    await startApp();
    const from = Date.now(), tops: string[] = [];
    const look = setInterval(() => tops.length < 3 && tops.push(`${Date.now() - from}ms ${top()}`), 3000);
    const end = Date.now() + 70_000;
    let ok = false;
    while (!ok && Date.now() < end) { ok = (await appSays()) === true; await nap(50); }
    const took = Date.now() - from;
    clearInterval(look);
    await nap(300);
    const inside = chrome ? await (chrome as Browser).evalIn("JSON.stringify(self.__t)") : "[]";
    let ins: [number, string][] = [];
    try { ins = JSON.parse(inside); } catch { seen(`trace ${n} inside: ${inside}`); }
    seen(`trace ${n} ${kind} steps: ${meeting(from, { calls: [...(chrome ? (chrome as Browser).calls : []), ...ins.filter((x) => x[0] > from - 6000).map(([t, w]) => ({ t, what: `IN ${w}` }))] })}`);
    for (const x of tops) seen(`trace ${n} at ${x}`);
    must(ok, `not connected in 70 s`);
    return `connected ${took}ms after the app was up; the app up ${from - t0}ms after the browser began`;
  });
}

/** Leave nothing behind: no app, no browser, no connection file. */
async function tidy() {
  await chrome?.close().catch(() => {});
  await bare?.close().catch(() => {});
  await killApp().catch(() => {});
  dropOurs();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}

main().then(() => finish(), (e) => finish({ where: "the test itself", e }));
