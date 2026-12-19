// The Mac smoke test: launch the REAL built Milo.app and use it like a student would, then quit.
// `npm run smoke:mac` (after `npm run build && npx electron-builder --mac dir --arm64`).
// Runs nightly and on PRs on GitHub's Mac (see .github/workflows/mac-smoke.yml and nightly.yml).
//
// No accounts, keys, network or Mac permission prompts: the app runs in smoke mode (src/main/smoke.ts) with a
// fresh data folder, and its server is a local stand-in (tests-e2e/stubServer.ts).
// Prints one line per flow ("SMOKE PASS launch 3.2s"), saves screenshots and logs in test-results/mac-smoke/,
// and exits non-zero if any flow fails, the app crashes, or any error shows up in the app.

import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startStub, STUB_REPLY } from "./stubServer";

/** A short paper to paste into the chat (over 150 words, so Milo treats it as a whole paper). */
const SMOKE_PAPER = Array.from({ length: 12 }, (_, i) => `Sentence ${i + 1} of the smoke paper says that intrinsic motivation comes from the satisfaction of the work itself.`).join(" ");

const APP = path.resolve(process.env.MILO_SMOKE_APP || "release/mac-arm64/Milo.app/Contents/MacOS/Milo");
const OUT = path.resolve(process.env.MILO_SMOKE_OUT || "test-results/mac-smoke");
// For working on this test away from a Mac: MILO_SMOKE_APP=node_modules/.bin/electron MILO_SMOKE_APP_ARGS=. MILO_SMOKE_ANY_OS=1
const APP_ARGS = (process.env.MILO_SMOKE_APP_ARGS || "").split(" ").filter(Boolean);
const STATUS = process.env.MILO_SMOKE_STATUS; // nightly: write the one-line status here (status/mac-smoke.json)
const IDLE_MS = Number(process.env.MILO_SMOKE_IDLE_SECONDS || 60) * 1000;
const LAUNCH_LIMIT_MS = Number(process.env.MILO_SMOKE_LAUNCH_SECONDS || 30) * 1000;

// Main-process output that means something broke (Chromium's own chatter is saved, but not a failure).
const FATAL = /Uncaught|Unhandled(Promise)?Rejection|unhandled rejection|TypeError|ReferenceError|SyntaxError|RangeError|Cannot find module|FATAL|Segmentation fault|SIGSEGV|SIGABRT|EXC_BAD_ACCESS|Renderer process (crashed|gone)|render-process-gone/i;
// Black-box events that mean something broke.
const BAD_EVENTS = (src: string, ev: string) => (src === "main" && (ev === "uncaught" || ev === "unhandled_rejection")) || ev.endsWith("_crash") || (src === "renderer" && ev === "error");

type Result = { name: string; ok: boolean; skipped?: boolean; ms: number; detail: string };
const results: Result[] = [];
const t0 = Date.now();
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-smoke-"));

// ---- what we watch while the app runs ----
const pageErrors: string[] = [];
const consoleErrors: string[] = [];
const stderrLines: string[] = [];
const crashes: string[] = [];
let exit: { code: number | null; signal: string | null } | null = null;
let quitting = false;

let app: ElectronApplication | null = null;
let overlay: Page | null = null;

const watched = new WeakSet<Page>();
function watch(page: Page, label: string) {
  if (watched.has(page)) return;
  watched.add(page);
  page.on("pageerror", (e) => pageErrors.push(`[${label}] ${e.name}: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(`[${label}] ${m.text().slice(0, 400)}`);
  });
  page.on("crash", () => crashes.push(`[${label}] renderer crashed`));
}

async function shot(name: string) {
  for (const [i, w] of (app?.windows() ?? []).entries()) {
    await w.screenshot({ path: path.join(OUT, "shots", `${name}-${i}.png`), timeout: 5000 }).catch(() => {});
  }
}

async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(`${what} took over ${secs(ms)}`)), ms)));
  try {
    return await Promise.race([p, limit]);
  } finally {
    clearTimeout(timer);
  }
}

let stop = false; // an interactive flow failed: the rest can't run on a broken app
async function flow(name: string, limitMs: number, fn: () => Promise<string | void>) {
  if (stop) {
    results.push({ name, ok: false, skipped: true, ms: 0, detail: "skipped (an earlier flow failed)" });
    console.log(`SMOKE SKIP ${name}: an earlier flow failed`);
    return;
  }
  const start = Date.now();
  try {
    const detail = (await withTimeout(fn(), limitMs, name)) || "";
    if (exit && !quitting) throw new Error(`Milo exited (code ${exit.code}, signal ${exit.signal})`);
    const ms = Date.now() - start;
    results.push({ name, ok: true, ms, detail });
    console.log(`SMOKE PASS ${name} ${secs(ms)}${detail ? ` (${detail})` : ""}`);
  } catch (e) {
    const ms = Date.now() - start;
    let detail = String((e as Error)?.message ?? e).split("\n")[0].slice(0, 300);
    if (exit && !quitting) detail = `Milo exited (code ${exit.code}, signal ${exit.signal}): ${detail}`;
    results.push({ name, ok: false, ms, detail });
    console.log(`SMOKE FAIL ${name} ${secs(ms)}: ${detail}`);
    await shot(`FAIL-${name}`);
    stop = true;
  }
}

/** A check that runs at the end no matter what (crash reports, errors). */
function check(name: string, problems: string[], okDetail: string) {
  const ok = problems.length === 0;
  results.push({ name, ok, ms: 0, detail: ok ? okDetail : problems.slice(0, 5).join(" | ").slice(0, 600) });
  console.log(ok ? `SMOKE PASS ${name} (${okDetail})` : `SMOKE FAIL ${name}: ${problems.length} found`);
  if (!ok) for (const p of problems.slice(0, 20)) console.log(`  ${p}`);
}

const REPORTS = path.join(os.homedir(), "Library", "Logs", "DiagnosticReports");
function newCrashReports(since: number): string[] {
  const out: string[] = [];
  for (const dir of [REPORTS, path.join(REPORTS, "Retired")]) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of names) {
      if (!/^Milo/i.test(f)) continue;
      const p = path.join(dir, f);
      try {
        if (fs.statSync(p).mtimeMs >= since) out.push(p);
      } catch {
        /* gone */
      }
    }
  }
  return out;
}

function blackBoxProblems(): string[] {
  const dir = path.join(dataDir, "Milo Logs");
  const out: string[] = [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.startsWith("session-"));
  } catch {
    return ["no black-box log was written (did smoke mode start?)"];
  }
  for (const f of files) {
    fs.copyFileSync(path.join(dir, f), path.join(OUT, f));
    for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as { src: string; ev: string };
        if (BAD_EVENTS(e.src, e.ev)) out.push(line.slice(0, 400));
      } catch {
        /* partial line */
      }
    }
  }
  return out;
}

/** What the app's own log says about the last quit, in ms after the key press (so a slow quit says where it waited). */
function quitTimeline(pressedAt: number): string {
  const dir = path.join(dataDir, "Milo Logs");
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.startsWith("session-")).sort();
  } catch {
    return "no log";
  }
  const f = files.at(-1);
  if (!f) return "no log";
  const day = new Date(pressedAt).toISOString().slice(0, 11);
  const out: string[] = [];
  for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
    try {
      const e = JSON.parse(line) as { t: string; src: string; ev: string; slow?: string[] };
      if (!/^(quit_|control$|mic_live$|shutdown)/.test(e.ev)) continue;
      const at = Date.parse(`${day}${e.t}Z`) - pressedAt;
      if (at < -2000) continue;
      out.push(`${e.ev}${e.slow ? `(slow: ${e.slow.join("+")})` : ""}@${at}ms`);
    } catch {
      /* partial line */
    }
  }
  return out.join(", ") || "nothing logged";
}

async function main() {
  if (process.platform !== "darwin" && process.env.MILO_SMOKE_ANY_OS !== "1") {
    console.log("SMOKE FAIL setup: the Mac smoke test runs on macOS only");
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(APP)) {
    console.log(`SMOKE FAIL setup: no built app at ${APP} (run npm run build && npx electron-builder --mac dir --arm64)`);
    process.exitCode = 1;
    return finish();
  }
  const stub = await startStub();
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/(_API_KEY|_TOKEN|SECRET)$/i.test(k)) env[k] = v;
  Object.assign(env, { MILO_SMOKE: "1", MILO_SMOKE_DATA: dataDir, MILO_SUPABASE_URL: stub.url, MILO_NO_TELEMETRY: "1", MILO_NO_UPDATES: "1" });
  const started = Date.now();

  const launch = async () => {
    exit = null;
    quitting = false;
    app = await electron.launch({ executablePath: APP, args: APP_ARGS, env, timeout: LAUNCH_LIMIT_MS });
    const proc = app.process();
    proc.stderr?.on("data", (d: Buffer) => stderrLines.push(...d.toString().split("\n").filter(Boolean)));
    proc.stdout?.on("data", (d: Buffer) => fs.appendFileSync(path.join(OUT, "main-stdout.log"), d));
    proc.on("exit", (code, signal) => (exit = { code, signal }));
    app.on("window", (p) => watch(p, p.url().includes("#home") ? "home" : "window"));
    overlay = await app.firstWindow({ timeout: LAUNCH_LIMIT_MS });
    watch(overlay, "overlay");
    // (locator waits only: the app's security policy blocks Playwright's waitForFunction, which uses eval)
    await overlay.locator("#root > *").first().waitFor({ state: "attached", timeout: LAUNCH_LIMIT_MS });
    const n = app.windows().length;
    const ver = await app.evaluate(({ app: a }) => `${a.getVersion()} packaged=${a.isPackaged} name=${a.getName()}`);
    return `${n} window${n === 1 ? "" : "s"}, v${ver}`;
  };

  // 1. Launch: the app starts and Milo's window shows up with something in it.
  await flow("launch", LAUNCH_LIMIT_MS + 5000, launch);

  // 2. Milo renders: his art is on screen with a real size, and nothing has thrown yet.
  await flow("character", 20000, async () => {
    // first launch: the big Milo on the setup card (the frog in the corner is hidden until setup is done)
    const art = overlay!.locator(".fr-milo__art:visible, .milo-wrap .milo:visible").first();
    await art.waitFor({ state: "visible", timeout: 15000 });
    const box = await art.boundingBox();
    if (!box || box.width < 40 || box.height < 40) throw new Error(`Milo's art is too small: ${JSON.stringify(box)}`);
    // his pictures actually loaded (a missing file in the build shows up here)
    const imgs = art.locator("img");
    for (let i = 0; i < 100 && !(await imgs.evaluateAll((list) => list.every((x) => (x as HTMLImageElement).complete))); i++) await sleep(100);
    const broken = await imgs.evaluateAll((list) => list.filter((i) => !(i as HTMLImageElement).naturalWidth).map((i) => (i as HTMLImageElement).src.split("/").pop()));
    if (broken.length) throw new Error(`Milo's art did not load: ${broken.join(", ")}`);
    if (pageErrors.length) throw new Error(`renderer threw: ${pageErrors[0]}`);
    await shot("character");
    return `${Math.round(box.width)}x${Math.round(box.height)}, ${await imgs.count()} images loaded`;
  });

  // 2b. Math checker sandbox: its worker thread and WebAssembly engine load from inside the packaged app, it
  // computes real math, untrusted code finds nothing, and a long built-in is cut off while the app keeps running.
  await flow("math-sandbox", 20000, async () => {
    const r = await app!.evaluate(async () => {
      type Run = { ok: boolean; value?: unknown; error?: string };
      const m = (process as unknown as { mainModule: { require: (p: string) => { runMath: (c: string) => Promise<Run> } } }).mainModule.require("./mathcheck");
      const t = Date.now();
      const good = await m.runMath("const a = 1, b = -5, c = 6; const d = Math.sqrt(b * b - 4 * a * c); return [(-b + d) / (2 * a), (-b - d) / (2 * a)];");
      const ms = Date.now() - t;
      const blocked = await m.runMath('return Object.constructor("return process")().pid;');
      // the longest gap between 20 ms timer ticks: a stalled main thread shows up as a gap as long as the run
      let last = Date.now();
      let gap = 0;
      let ticks = 0;
      const iv = setInterval(() => {
        const now = Date.now();
        gap = Math.max(gap, now - last);
        last = now;
        ticks++;
      }, 20);
      const h0 = Date.now();
      const heavy = await m.runMath("const a = []; a.length = 2 ** 32 - 1; return a.indexOf(1);");
      const heavyMs = Date.now() - h0;
      clearInterval(iv);
      gap = Math.max(gap, Date.now() - last);
      return { good, ms, blocked, heavy, heavyMs, ticks, gap, pid: process.pid };
    });
    if (!r.good.ok || JSON.stringify(r.good.value) !== "[3,2]") throw new Error(`math sandbox did not compute: ${JSON.stringify(r.good)}`);
    if (r.blocked.ok && r.blocked.value === r.pid) throw new Error("math code reached the app");
    if (r.heavy.ok || r.heavyMs > 2000) throw new Error(`a long built-in was not stopped on time (${r.heavyMs}ms, ${JSON.stringify(r.heavy)})`);
    if (r.gap > 400) throw new Error(`the app's main thread stalled ${r.gap}ms during a math run`);
    return `quadratic [3,2] in ${r.ms}ms, nothing reachable (${r.blocked.error ?? "no access"}), long built-in stopped in ${r.heavyMs}ms, main thread never paused over ${r.gap}ms (${r.ticks} ticks)`;
  });

  // 2c. Web pages inside Milo: research pages and the school sign-in keep separate cookies, research keeps
  // nothing on disk, a web page gets no location, notifications, camera or mic, and Milo's own window keeps the mic.
  await flow("web-safety", 20000, async () => {
    const r = await app!.evaluate(async ({ BrowserWindow, session }) => {
      const req = (process as unknown as { mainModule: { require: (p: string) => any } }).mainModule.require;
      const { SCHOOL_PARTITION, WEB_PARTITION } = req("./partitions");
      const http = req("node:http");
      const srv = http.createServer((_q: unknown, s: { end: (b: string) => void }) => s.end("<!doctype html><title>t</title>"));
      await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
      const base = `http://127.0.0.1:${srv.address().port}/`;
      const ask = async (partition: string) => {
        const w = new BrowserWindow({ show: false, webPreferences: { partition, sandbox: true, contextIsolation: true } });
        try {
          await w.loadURL(base);
          return (await w.webContents.executeJavaScript(
            `Promise.all(["geolocation", "notifications", "camera", "microphone"].map((n) => navigator.permissions.query({ name: n }).then((s) => n + "=" + s.state).catch(() => n + "=error")))`
          )) as string[];
        } finally {
          w.destroy();
        }
      };
      const school = session.fromPartition(SCHOOL_PARTITION);
      const web = session.fromPartition(WEB_PARTITION);
      await school.cookies.set({ url: base, name: "smoke_school", value: "1", expirationDate: Math.floor(Date.now() / 1000) + 600 });
      const leaked = (await web.cookies.get({ name: "smoke_school" })).length;
      await school.cookies.remove(base, "smoke_school");
      const out = { webPersistent: web.isPersistent(), schoolPersistent: school.isPersistent(), leaked, web: await ask(WEB_PARTITION), school: await ask(SCHOOL_PARTITION) };
      srv.close();
      return out;
    });
    if (r.webPersistent) throw new Error("research pages keep data on disk");
    if (!r.schoolPersistent) throw new Error("the school sign-in would not survive a restart");
    if (r.leaked) throw new Error("research pages can see the school sign-in's cookies");
    const granted = [...r.web, ...r.school].filter((s) => !/=(denied|error)$/.test(s));
    if (granted.length) throw new Error(`web pages were allowed: ${granted.join(", ")}`);
    // ...while Milo's own window still gets the mic (and never the camera)
    const own = await overlay!.evaluate(() =>
      Promise.all(["microphone", "camera"].map((n) => navigator.permissions.query({ name: n as PermissionName }).then((s) => s.state).catch(() => "error")))
    );
    if (own[0] !== "granted") throw new Error(`Milo's own window can't use the mic (${own[0]})`);
    if (own[1] === "granted") throw new Error("Milo's own window was allowed the camera");
    return `separate cookies, research in memory only, web pages denied (${r.web.join(" ")}), Milo's mic ${own[0]}, camera ${own[1]}`;
  });

  // 3. First run: name, school (one we don't list), the "homework help is ready" page, done.
  await flow("first-run", 45000, async () => {
    const o = overlay!;
    await o.locator(".fr-big", { hasText: "Hey, I'm Milo." }).waitFor({ timeout: 10000 });
    const mute = o.locator(".fr-mute");
    if ((await mute.getAttribute("aria-label")) === "Mute Milo") await mute.click(); // quiet: no speakers on the test Mac
    await o.locator("#fr-name").fill("Smokey");
    await o.locator(".fr-go").click();
    await o.locator(".fr-big", { hasText: "Where do you go to school?" }).waitFor({ timeout: 10000 });
    const schools = await o.locator(".fr-school").count();
    if (schools < 1) throw new Error("the school list is empty");
    await shot("first-run-school");
    await o.getByRole("button", { name: "My school isn't here" }).click();
    await o.getByPlaceholder("Your school's name").fill("Smoke Test College");
    await o.getByRole("button", { name: "That's my school" }).click();
    await o.locator(".fr-big", { hasText: "Homework help is ready" }).waitFor({ timeout: 15000 });
    await o.getByRole("button", { name: "Got it" }).click();
    await o.locator(".fr").waitFor({ state: "detached", timeout: 20000 });
    await o.locator(".milo-wrap").waitFor({ state: "visible", timeout: 5000 });
    const done = await o.evaluate(() => localStorage.getItem("milo.onboarded"));
    if (done !== "1") throw new Error("setup ended but was not saved as done");
    await shot("first-run-done");
    return `${schools} schools listed`;
  });

  // 4. Chat: click Milo, pick Chat, type a message; the reply comes from the stand-in brain.
  await flow("chat", 40000, async () => {
    const o = overlay!;
    let opened = false;
    for (let i = 0; i < 4 && !opened; i++) {
      await o.locator(".milo-wrap").click({ timeout: 5000 }).catch(() => {});
      const item = o.locator(".qmenu__item", { hasText: "Chat" });
      opened = await item.waitFor({ timeout: 3000 }).then(() => true).catch(() => false);
      if (opened) await item.click();
      else await sleep(1500); // he may be mid-sentence: the click hushes him, try again
    }
    if (!opened) throw new Error("clicking Milo never showed his menu");
    const input = o.getByPlaceholder("Ask Milo anything…");
    await input.waitFor({ timeout: 5000 });
    const before = stub.hits.filter((h) => h.path.endsWith("/claude")).length;
    const sentAt = Date.now();
    await input.fill("Hi Milo, how is your day going?");
    await input.press("Enter");
    await o.locator(".mc__msg--user", { hasText: "how is your day going" }).waitFor({ timeout: 5000 });
    await o.locator(".mc__msg--assistant", { hasText: STUB_REPLY }).waitFor({ timeout: 30000 });
    const replyMs = Date.now() - sentAt;
    const calls = stub.hits.filter((h) => h.path.endsWith("/claude")).slice(before);
    if (!calls.some((h) => h.tool === "text")) throw new Error(`reply showed but the stand-in brain got no chat call: ${JSON.stringify(calls)}`);
    await shot("chat");
    return `reply on screen in ${secs(replyMs)}, AI calls: ${calls.map((h) => h.tool).join(", ")}`;
  });

  // 4b. The paper review panel beside the chat (Jake's Dec 2 screen: the review covered the chat and Milo, and its
  // paper card covered its own requirements line). A pasted paper opens the review; the chat is opened again on
  // top of it, like he did. Milo, the chat and the review never overlap; the review is fully on screen; its
  // header, middle and buttons each have their own space. Closing the review brings the chat back.
  await flow("review-panel", 60000, async () => {
    const o = overlay!;
    const openChat = async () => {
      for (let i = 0; i < 4 && !(await o.locator(".mc").isVisible()); i++) {
        await o.locator(".milo-wrap").click({ timeout: 5000 }).catch(() => {});
        const item = o.locator(".qmenu__item", { hasText: "Chat" });
        if (await item.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await item.click();
        else await sleep(1500);
      }
    };
    await openChat();
    const input = o.getByPlaceholder("Ask Milo anything…");
    await input.fill(`Fix the grammar in my paper: ${SMOKE_PAPER}`);
    await input.press("Enter");
    const panel = o.locator(".pp");
    await panel.locator(".wc__foot .wc__go").waitFor({ state: "visible", timeout: 45000 }); // the review is ready
    await openChat(); // the paper run closed the chat: open it again while the review is up
    await sleep(400); // let the pop-in animations settle
    const box = async (sel: string) => {
      const b = await o.locator(sel).first().boundingBox({ timeout: 3000 }).catch(() => null);
      if (!b) throw new Error(`${sel} has no box on screen`);
      return b;
    };
    type B = { x: number; y: number; width: number; height: number };
    const hits = (a: B, b: B) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
    const view = await o.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const pp = await box(".pp");
    const milo = await box(".milo-wrap");
    const problems: string[] = [];
    if (hits(pp, milo)) problems.push(`review ${JSON.stringify(pp)} covers Milo ${JSON.stringify(milo)}`);
    const chatShown = await o.locator(".mc").isVisible();
    const tucked = (await o.locator(".mc[data-tucked]").count()) > 0;
    if (chatShown) {
      const mc = await box(".mc");
      if (hits(pp, mc)) problems.push(`review ${JSON.stringify(pp)} covers the chat ${JSON.stringify(mc)}`);
      if (hits(mc, milo)) problems.push(`chat ${JSON.stringify(mc)} covers Milo`);
    } else if (!tucked) problems.push("the chat didn't open");
    if (pp.x < 0 || pp.y < 0 || pp.x + pp.width > view.w + 0.5 || pp.y + pp.height > view.h + 0.5) problems.push(`review is off screen: ${JSON.stringify(pp)} in ${view.w}x${view.h}`);
    // inside the review: header, middle, buttons stacked with no overlap, all inside the panel
    await shot("review-panel");
    const parts = await Promise.all([".pp > .wc__head", ".pp > .pp__mid", ".pp > .wc__foot"].map((sel) => box(sel).catch((e: Error) => (problems.push(e.message), null))));
    const [head, mid, foot] = parts;
    if (head && mid && foot) {
      if (hits(head, mid) || hits(mid, foot) || hits(head, foot)) problems.push(`review parts overlap: head ${JSON.stringify(head)} middle ${JSON.stringify(mid)} buttons ${JSON.stringify(foot)}`);
      if (foot.y + foot.height > pp.y + pp.height + 1) problems.push("the review's buttons are cut off");
    }
    if (problems.length) throw new Error(problems.join("; "));
    await panel.locator(".wc__x").click();
    await panel.waitFor({ state: "detached", timeout: 5000 });
    if (tucked) await o.locator(".mc").waitFor({ state: "visible", timeout: 5000 }); // it comes back
    return `${view.w}x${view.h}: review at ${Math.round(pp.x)},${Math.round(pp.y)} ${Math.round(pp.width)}x${Math.round(pp.height)}, Milo at ${Math.round(milo.x)},${Math.round(milo.y)}, chat ${chatShown ? "beside it" : "tucked away"}; nothing overlaps`;
  });

  // 5. Home base: its window opens and draws.
  await flow("home-base", 30000, async () => {
    const o = overlay!;
    const next = app!.waitForEvent("window", { timeout: 20000 });
    await o.locator('.mc__head button[aria-label="Open Home base"]').click();
    const home = await next;
    await home.locator(".hb").waitFor({ state: "visible", timeout: 20000 });
    await shot("home-base");
    await home.close();
    await sleep(500);
    return `${app!.windows().length} window(s) after closing it`;
  });

  // 6. Idle: Milo sits there for a minute without crashing or throwing.
  await flow("idle", IDLE_MS + 30000, async () => {
    const end = Date.now() + IDLE_MS;
    const errs = pageErrors.length;
    while (Date.now() < end) {
      await sleep(5000);
      if (exit) throw new Error(`Milo exited while idle (code ${exit.code}, signal ${exit.signal})`);
      if (crashes.length) throw new Error(crashes[0]);
      if (pageErrors.length > errs) throw new Error(`renderer threw while idle: ${pageErrors[errs]}`);
    }
    await overlay!.evaluate(() => document.title); // still answering
    return `${secs(IDLE_MS)} idle, still responsive`;
  });

  // 7. Settings: the gear in the chat opens Milo's settings list.
  await flow("settings", 20000, async () => {
    const o = overlay!;
    if (!(await o.locator(".mc").isVisible())) {
      await o.locator(".milo-wrap").click();
      await o.locator(".qmenu__item", { hasText: "Chat" }).click();
    }
    await o.locator('.mc__head button[aria-label="Settings"]').click();
    const panel = o.locator(".mc__more");
    await panel.waitFor({ state: "visible", timeout: 5000 });
    const rows = await panel.locator(".mc__row").allInnerTexts();
    for (const want of ["Hands-free", "Voice", "Character", "Your name"]) if (!rows.some((r) => r.includes(want))) throw new Error(`settings has no "${want}" row`);
    const nameNow = await panel.locator(".mc__row--name input").inputValue();
    if (nameNow !== "Smokey") throw new Error(`settings shows name "${nameNow}", expected the one typed in setup`);
    await panel.getByRole("switch", { name: /Sounds/ }).click(); // a real toggle, no crash
    await shot("settings");
    return `${rows.length} rows`;
  });

  // 7b. The new Milo look (preview): students can't see its switch while it's off; turned on the way the hidden
  // unlock does it (the prefs path), his canvas draws something (WebGL2, or the Canvas2D stand-in on a Mac with no
  // GPU), the Milo box keeps its size for clicks, the switch shows, and switching it off brings the frog back.
  await flow("new-look", 20000, async () => {
    const o = overlay!;
    const sw = o.locator(".mc__more").getByRole("switch", { name: /New Milo look/ });
    if (await sw.count()) throw new Error("students can see the new look's switch while it's off");
    await o.evaluate(() => (window as unknown as { milo: { prefs: { set: (p: object) => Promise<unknown> } } }).milo.prefs.set({ newMilo: true }));
    const el = o.locator(".milo-wrap .newmilo");
    await el.waitFor({ state: "attached", timeout: 5000 });
    await sleep(1000);
    const info = await o.evaluate(() => {
      const root = document.querySelector(".milo-wrap .newmilo") as HTMLElement;
      const c = root.querySelector("canvas") as HTMLCanvasElement & { __miloProbe?: () => number };
      const wrap = document.querySelector(".milo-wrap") as HTMLElement;
      return { renderer: root.dataset.renderer ?? "", moment: root.dataset.moment ?? "", lit: c.__miloProbe?.() ?? -1, clicks: getComputedStyle(c).pointerEvents, w: wrap.offsetWidth, h: wrap.offsetHeight };
    });
    if (!(info.lit > 200)) throw new Error(`the new look drew an empty canvas (${info.lit} pixels, ${info.renderer})`);
    if (info.clicks !== "none") throw new Error("the new look's canvas takes the mouse");
    if (info.w !== 120 || info.h !== 140) throw new Error(`the Milo box changed size: ${info.w}x${info.h}`);
    await shot("new-look");
    await sw.waitFor({ state: "visible", timeout: 5000 });
    await sw.click(); // back to the frog
    await el.waitFor({ state: "detached", timeout: 5000 });
    return `${info.renderer}, ${info.moment}, ${info.lit} pixels lit`;
  });

  // 8. Quit: "Quit Milo" in settings; the app exits on its own with code 0.
  await flow("quit", 20000, async () => {
    quitting = true;
    const start = Date.now();
    // the window can close before the click call itself returns: that's the quit working
    await overlay!
      .getByRole("button", { name: "Quit Milo" })
      .click()
      .catch((e) => {
        if (!/closed/i.test(String(e))) throw e;
      });
    while (!exit && Date.now() - start < 15000) await sleep(100);
    if (!exit) throw new Error("Milo did not quit within 15s");
    if (exit.code !== 0 || exit.signal) throw new Error(`Milo quit with code ${exit.code}, signal ${exit.signal}`);
    return `exit code 0 in ${secs(Date.now() - start)}`;
  });

  // 9. Start Milo again (setup is remembered), turn listening on, then Cmd+Q: he must be gone within 3s.
  // (Dec 3 2026: a student could not quit Milo while he was listening.)
  await flow("relaunch", LAUNCH_LIMIT_MS + 5000, async () => {
    const d = await launch();
    const name = await app!.evaluate(({ app: a }) => a.getName());
    if (name !== "Milo") throw new Error(`the app calls itself "${name}", not "Milo"`);
    return d;
  });
  await flow("listening", 30000, async () => {
    const o = overlay!;
    await o.locator(".milo-wrap").waitFor({ state: "visible", timeout: 15000 });
    if ((await o.locator(".mic-live").count()) > 0) throw new Error("the mic was on at launch (hands-free must be off until turned on)");
    const hitsBefore = stub.hits.length;
    let opened = false;
    for (let i = 0; i < 4 && !opened; i++) {
      await o.locator(".milo-wrap").click({ timeout: 5000 }).catch(() => {});
      const item = o.locator(".qmenu__item", { hasText: "Chat" });
      opened = await item.waitFor({ timeout: 3000 }).then(() => true).catch(() => false);
      if (opened) await item.click();
      else await sleep(1500);
    }
    if (!opened) throw new Error("clicking Milo never showed his menu");
    await o.locator('.mc__head button[aria-label="Settings"]').click();
    await o.locator(".mc__more").getByRole("switch", { name: /Hands-free/ }).click();
    // the mic is on, and it says so on screen
    await o.locator(".mic-live").waitFor({ state: "visible", timeout: 10000 });
    await sleep(4000); // the (fake) mic runs for a few seconds
    const streamed = stub.hits.slice(hitsBefore).filter((h) => /\/(stt|deepgram-token)$/.test(h.path));
    if (streamed.length) throw new Error(`audio went to the cloud with nobody saying "Milo": ${streamed.map((h) => h.path).join(", ")}`);
    await shot("listening");
    return `mic on, indicator shown, nothing sent to the cloud`;
  });
  await flow("cmd-q-while-listening", 15000, async () => {
    quitting = true;
    const start = Date.now();
    await overlay!.keyboard.press("Meta+q").catch((e) => {
      if (!/closed|Target/i.test(String(e))) throw e;
    });
    while (!exit && Date.now() - start < 10000) await sleep(50);
    const ms = Date.now() - start;
    // (Dec 11: the quit timeline goes in EVERY failure message: artifacts can't be read from the agents' sessions,
    // and the ~1 in 6 SIGKILL never showed where the shutdown stalls)
    const steps = quitTimeline(start);
    if (!exit) throw new Error(`Cmd+Q did not quit Milo while listening (still running after 10s): ${steps}`);
    if (exit.code !== 0 || exit.signal) throw new Error(`Milo quit with code ${exit.code}, signal ${exit.signal} after ${secs(ms)}: ${steps}`);
    if (ms > 3000) throw new Error(`Cmd+Q while listening took ${secs(ms)} (must be under 3s): ${steps}`);
    return `exit code 0 in ${secs(ms)}: ${steps}`;
  });

  // Always: make sure it's gone, then look for anything that went wrong along the way.
  if (app && !exit) {
    quitting = true;
    await (app as ElectronApplication).close().catch(() => {});
    await sleep(1000);
    if (!exit) (app as ElectronApplication).process().kill("SIGKILL");
  }
  await stub.close();
  await sleep(3000); // crash reports land a moment after the crash
  fs.writeFileSync(path.join(OUT, "main-stderr.log"), stderrLines.join("\n") + "\n");
  fs.writeFileSync(path.join(OUT, "stub-requests.json"), JSON.stringify(stub.hits, null, 1));
  const reports = newCrashReports(started);
  for (const r of reports) fs.copyFileSync(r, path.join(OUT, path.basename(r)));
  check("no-crash-reports", [...crashes, ...reports.map((r) => `crash report: ${path.basename(r)}`)], "none in DiagnosticReports");
  check("renderer-errors", [...pageErrors, ...consoleErrors], "no uncaught exceptions or console errors");
  check("main-errors", [...stderrLines.filter((l) => FATAL.test(l)).map((l) => `stderr: ${l.slice(0, 300)}`), ...blackBoxProblems()], `${stderrLines.length} stderr lines, none fatal; black box clean`);
  const offHost = stub.hits.length;
  console.log(`SMOKE INFO stand-in server got ${offHost} requests (${[...new Set(stub.hits.map((h) => h.path))].slice(0, 12).join(", ")})`);
  finish();
}

function finish() {
  const failed = results.filter((r) => !r.ok);
  const ok = failed.length === 0 && results.length > 0;
  const total = Date.now() - t0;
  const score = `${results.filter((r) => r.ok).length}/${results.length} flows`;
  const lines = results.map((r) => `${r.ok ? "PASS" : r.skipped ? "SKIP" : "FAIL"} ${r.name}${r.ms ? ` ${secs(r.ms)}` : ""}${r.detail ? `: ${r.detail}` : ""}`);
  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify({ ok, seconds: Math.round(total / 1000), results }, null, 2));
  if (STATUS) {
    fs.mkdirSync(path.dirname(path.resolve(STATUS)), { recursive: true });
    fs.writeFileSync(
      STATUS,
      JSON.stringify({ suite: "mac-smoke", ok, seconds: Math.round(total / 1000), score, fails: [
        ...failed.filter((r) => !r.skipped).map((r) => `FAIL ${r.name}: ${r.detail}`),
        ...(failed.some((r) => r.skipped) ? [`SKIP ${failed.filter((r) => r.skipped).map((r) => r.name).join(", ")} (an earlier flow failed)`] : []),
      ].slice(0, 15), tail: lines.join("\n") })
    );
  }
  console.log(`SMOKE ${ok ? "OK" : "FAILED"} ${score} in ${secs(total)}`);
  if (!ok) process.exitCode = 1;
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((e) => {
  console.log(`SMOKE FAIL runner: ${(e as Error)?.stack ?? e}`);
  results.push({ name: "runner", ok: false, ms: 0, detail: String((e as Error)?.message ?? e) });
  try {
    app?.process().kill("SIGKILL");
  } catch {
    /* already gone */
  }
  finish();
  process.exit(1);
});
