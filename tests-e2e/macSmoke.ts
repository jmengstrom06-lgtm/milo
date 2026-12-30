// The Mac smoke test: launch the REAL built Milo.app and use it like a student would, then quit.
// `npm run smoke:mac` (after `npm run build && npx electron-builder --mac dir --arm64`).
// Runs nightly and on PRs on GitHub's Mac (see .github/workflows/mac-smoke.yml and nightly.yml).
//
// No accounts, keys, network or Mac permission prompts: the app runs in smoke mode (src/main/smoke.ts) with a
// fresh data folder, and its server is a local stand-in (tests-e2e/stubServer.ts).
// Prints one line per flow ("SMOKE PASS launch 3.2s"), saves screenshots and logs in test-results/mac-smoke/,
// and exits non-zero if any flow fails, the app crashes, or any error shows up in the app.

import { _electron as electron, type ElectronApplication, type Locator, type Page } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { jobView, newJob, withAnswer, type JobRow, type LinkRow } from "../src/main/phoneJobs";
import { readCode, signLink } from "../src/main/phoneSeal";
import { ACCOUNT_ID } from "./stubAccount";
import { startStub, STUB_ASKS, STUB_REPLY } from "./stubServer";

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
/** For working on one flow: MILO_SMOKE_ONLY=phone (the ones that start the app themselves). */
/** A slow or shared machine away from a Mac: MILO_SMOKE_SLOW=2 gives every flow twice its time. Never set on GitHub's Mac. */
const SLOW = Number(process.env.MILO_SMOKE_SLOW || 1);
const ONLY = (process.env.MILO_SMOKE_ONLY || "").split(",").filter(Boolean);
async function flow(name: string, limitMs: number, fn: () => Promise<string | void>) {
  if (ONLY.length && !ONLY.includes(name)) return;
  if (stop) {
    results.push({ name, ok: false, skipped: true, ms: 0, detail: "skipped (an earlier flow failed)" });
    console.log(`SMOKE SKIP ${name}: an earlier flow failed`);
    return;
  }
  const start = Date.now();
  try {
    const detail = (await withTimeout(fn(), limitMs * SLOW, name)) || "";
    if (exit && !quitting) throw new Error(`Milo exited (code ${exit.code}, signal ${exit.signal})`);
    const ms = Date.now() - start;
    results.push({ name, ok: true, ms, detail });
    console.log(`SMOKE PASS ${name} ${secs(ms)}${detail ? ` (${detail})` : ""}`);
  } catch (e) {
    const ms = Date.now() - start;
    // (what it was waiting for, and what was in the way: the first line alone says neither)
    const all = String((e as Error)?.message ?? e).split("\n"), why = all.filter((l) => /waiting for (?!element|scroll)|intercepts|not (?:visible|enabled|stable)|outside of/.test(l)).map((l) => l.replace(/\u001b\[\d+m/g, "").trim());
    let detail = `${all[0].slice(0, 300)}${why.length ? ` | ${[...new Set(why)].slice(0, 4).join(" | ").slice(0, 700)}` : ""}`;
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

function blackBoxProblems(data = dataDir): string[] {
  const dir = path.join(data, "Milo Logs");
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

  const launch = async (more: Record<string, string> = {}) => {
    exit = null;
    quitting = false;
    app = await electron.launch({ executablePath: APP, args: APP_ARGS, env: { ...env, ...more }, timeout: LAUNCH_LIMIT_MS });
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
    await o.locator('.mc__head button[aria-label="Open Aevos"]').click();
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

  // 7c. The black block body of the new look (pref miloBody, off by default): he draws in the same box, never takes the
  // mouse, and the pref puts everything back.
  await flow("block-look", 20000, async () => {
    const o = overlay!;
    const setPrefs = (p: object) => o.evaluate((x) => (window as unknown as { milo: { prefs: { set: (p: object) => Promise<unknown> } } }).milo.prefs.set(x), p);
    await setPrefs({ newMilo: true, miloBody: "block" });
    const el = o.locator(".milo-wrap .blockmilo");
    await el.waitFor({ state: "attached", timeout: 5000 });
    await sleep(1500);
    const info = await o.evaluate(() => {
      const root = document.querySelector(".milo-wrap .blockmilo") as HTMLElement;
      const c = root.querySelector("canvas") as HTMLCanvasElement & { __miloProbe?: () => number };
      const wrap = document.querySelector(".milo-wrap") as HTMLElement;
      return { renderer: root.dataset.renderer ?? "", moment: root.dataset.moment ?? "", lit: c.__miloProbe?.() ?? -1, clicks: getComputedStyle(c).pointerEvents, w: wrap.offsetWidth, h: wrap.offsetHeight };
    });
    await shot("block-look");
    await setPrefs({ newMilo: false, miloBody: "light" });
    await el.waitFor({ state: "detached", timeout: 5000 });
    if (!(info.lit > 2000)) throw new Error(`the block drew almost nothing (${info.lit} pixels, ${info.renderer})`);
    if (info.clicks !== "none") throw new Error("the block's canvas takes the mouse");
    if (info.w !== 120 || info.h !== 140) throw new Error(`the Milo box changed size: ${info.w}x${info.h}`);
    return `${info.renderer}, ${info.moment}, ${info.lit} pixels`;
  });

  // 7d. One Milo (new Home base, off by default): in home or on the screen, never both, and back when home closes.
  await flow("one-milo", 40000, async () => {
    const o = overlay!;
    const setPrefs = (p: object) => o.evaluate((x) => (window as unknown as { milo: { prefs: { set: (p: object) => Promise<unknown> } } }).milo.prefs.set(x), p);
    await setPrefs({ newMilo: true, miloBody: "block", newHome: true });
    const el = o.locator(".milo-wrap .blockmilo");
    await el.waitFor({ state: "attached", timeout: 5000 });
    // (the settings flow left his chat open on the screen. He belongs beside it, so he walks out of Home a few seconds after it
    // opens: this flow only passed when it looked before he had left, and a busy machine looks later)
    const chat = o.locator(".mc");
    if (await chat.count()) await o.locator('.mc__head button[aria-label="Close"]').click({ timeout: 5000 });
    await chat.waitFor({ state: "detached", timeout: 5000 });
    const opening = app!.waitForEvent("window", { timeout: 10000 });
    await o.evaluate(() => (window as unknown as { milo: { home: { open: () => Promise<void> } } }).milo.home.open());
    const home = await opening;
    await home.locator('.bx-scene[data-away="0"]').waitFor({ state: "attached", timeout: 10000 });
    await el.waitFor({ state: "detached", timeout: 5000 });
    await home.close();
    await el.waitFor({ state: "attached", timeout: 5000 });
    await setPrefs({ newMilo: false, miloBody: "light", newHome: false });
    return "home, then the screen again when home closed";
  });

  // 7d2. His panel on the desktop (new Home base): opens around him with him sitting in it, fully on screen, takes the keys, closes on Escape, and
  // a typed ask reaches the brain.
  await flow("milo-panel", 60000, async () => {
    const o = overlay!;
    const setPrefs = (p: object) => o.evaluate((x) => (window as unknown as { milo: { prefs: { set: (p: object) => Promise<unknown> } } }).milo.prefs.set(x), p);
    await setPrefs({ newMilo: true, miloBody: "block", newHome: true });
    await o.locator(".milo-wrap .blockmilo").waitFor({ state: "attached", timeout: 5000 });
    const card = o.locator(".mcard");
    const open = async () => {
      for (let i = 0; i < 4 && !(await card.isVisible()); i++) {
        await o.locator(".milo-wrap").click({ timeout: 5000 }).catch(() => {});
        await card.waitFor({ timeout: 2000 }).catch(() => sleep(1200)); // he may be mid-sentence: the click hushes him, try again
      }
      if (!(await card.isVisible())) throw new Error("clicking Milo never opened his panel");
      await sleep(700); // (opened all the way)
    };
    await open();
    const seen = await o.evaluate(() => {
      const c = document.querySelector(".mcard")!.getBoundingClientRect(), m = document.querySelector(".milo-wrap")!.getBoundingClientRect(), i = document.querySelector(".mcard__in")!;
      return { fits: c.left >= 0 && c.top >= 0 && c.right <= innerWidth && c.bottom <= innerHeight, sits: Math.abs((m.left + m.right) / 2 - (c.left + c.right) / 2) < 2 && m.top >= c.top - 24 && m.bottom < document.querySelector(".mcard__box")!.getBoundingClientRect().top + 4, cut: i.scrollWidth > i.clientWidth + 1, typing: document.activeElement?.getAttribute("aria-label") ?? "", tools: [...document.querySelectorAll(".mcard__doors button")].map((b) => b.textContent).join(" ") };
    });
    await shot("milo-panel");
    if (!seen.fits || !seen.sits || seen.cut || seen.typing !== "Ask Milo" || seen.tools !== "Snap Look Talk Home") throw new Error(`the panel is off: ${JSON.stringify(seen)}`);
    await o.keyboard.press("Escape");
    await card.waitFor({ state: "detached", timeout: 3000 });
    await sleep(600); // (he hops back down)
    // a double click on him opens it, and presses nothing that is now under the mouse
    const windows = app!.windows().length;
    await o.locator(".milo-wrap").dblclick({ timeout: 5000 });
    await sleep(900);
    if (app!.windows().length !== windows) throw new Error("a double click on Milo opened something behind it");
    await open();
    const before = stub.hits.filter((h) => h.path.endsWith("/claude")).length;
    await o.keyboard.type("Hi Milo, how is your day going?");
    await o.keyboard.press("Enter");
    await card.waitFor({ state: "detached", timeout: 3000 });
    for (let i = 0; i < 60 && stub.hits.filter((h) => h.path.endsWith("/claude")).length === before; i++) await sleep(250);
    if (stub.hits.filter((h) => h.path.endsWith("/claude")).length === before) throw new Error("the typed ask never reached the brain");
    await setPrefs({ newMilo: false, miloBody: "light", newHome: false });
    return "he sits in it, on screen, a double click presses nothing, Escape closes it, a typed ask is sent";
  });

  // 7e. Snap and Solve from a class page, then "Save to <class>" (new Home base). The screen can't be read in smoke mode, so the
  // solve itself is a stand-in; the box, the card, the save, the disk and both windows are the real ones.
  const newHome = async () => {
    const o = overlay!;
    await o.evaluate(() => (window as unknown as { milo: { prefs: { set: (p: object) => Promise<unknown> } } }).milo.prefs.set({ newMilo: true, miloBody: "block", newHome: true }));
    const had = app!.windows().find((w) => w !== o && w.url().includes("#home"));
    if (had) return had;
    const opening = app!.waitForEvent("window", { timeout: 10000 });
    await o.evaluate(() => (window as unknown as { milo: { home: { open: () => Promise<void> } } }).milo.home.open());
    return opening;
  };
  const CLASS = "Smoke Statistics";
  await flow("snap-save", 90000, async () => {
    const o = overlay!;
    await o.evaluate((name) => (window as unknown as { milo: { kit: { saveClasses: (c: unknown[], a: string | null) => Promise<unknown> } } }).milo.kit.saveClasses([{ id: "smk1", name, code: "", subject: "stats", color: "" }, { id: "smk2", name: "Smoke History", code: "", subject: "history", color: "" }], null), CLASS);
    await app!.evaluate(({ ipcMain, BrowserWindow }) => {
      (globalThis as unknown as { __name: unknown }).__name ??= (f: unknown) => f; // (tsx names functions with this helper)
      const steps = [{ say: "Parentheses first.", write: "$(1+2) = 3$" }, { say: "Then divide.", write: "$6 \\div 3 = 2$" }];
      const box = { x: 200, y: 200, width: 260, height: 150 };
      ipcMain.removeHandler("milo:look");
      ipcMain.handle("milo:look", async (e, _m, _r, _f, _a, opts) => {
        const send = (ev: object) => BrowserWindow.fromWebContents(e.sender)?.webContents.send("milo:look-progress", { ...ev, run: Number((opts as { run?: number } | null)?.run) || 0 });
        const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
        send({ kind: "captured" });
        send({ kind: "located", box, label: "", problemText: "", parts: [], from: "locate" });
        for (const [index, step] of steps.entries()) (await nap(400), send({ kind: "step", index, step }));
        send({ kind: "steps_done" });
        await nap(200);
        send({ kind: "done" });
        return { ok: true, streamed: true, area: true, label: "", box, others: [], lesson: { found: true, topic: "Smoke operations", target_label: "", problem_text: "6 / (1+2)", target: null, intro: "", steps, answer: "$2$", check_question: "", summary: "Two.", others: [] }, plan: { parts: [{ label: "", box, steps: [0, 1], answer: "" }], order: [0, 1], problem: "", total: 1, note: "", why: "no_parts" } };
      });
    });
    let home = await newHome();
    await home.locator(".bx-side").getByText(CLASS).first().click({ timeout: 15000 });
    await home.getByRole("button", { name: "Tools", exact: true }).click(); // (in a class the tools are in the message box)
    await home.locator(".bt-all2 nav button", { hasText: "Solve" }).click();
    await home.getByText("Snap and Solve").first().click({ timeout: 20000 });
    // home steps aside, the box is drawn over the screen
    const go = o.getByRole("button", { name: "Look here" }).first();
    await o.locator(".pick, [class*=areapick], [class*=picker]").first().waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
    await sleep(800);
    await o.mouse.move(200, 200);
    await o.mouse.down();
    await o.mouse.move(460, 350, { steps: 6 });
    await o.mouse.up();
    await go.click({ timeout: 8000 });
    const save = o.locator(".nb-home");
    await save.waitFor({ state: "visible", timeout: 45000 });
    await shot("snap-save");
    if (!(await save.innerText()).includes(`Save to ${CLASS}`)) throw new Error(`the card offers: ${await save.innerText()}`);
    const list = () => o.evaluate(() => (window as unknown as { milo: { work: { list: () => Promise<{ title: string; course: string; classId?: string; solved?: boolean }[]> } } }).milo.work.list());
    if ((await list()).length) throw new Error("something was saved without a click");
    await save.getByRole("button", { name: `Save to ${CLASS}` }).click();
    await o.getByText(`Saved to ${CLASS}`).waitFor({ timeout: 5000 });
    const kept = await list();
    if (kept.length !== 1 || !kept[0].solved || kept[0].course !== CLASS) throw new Error(`saved wrong: ${JSON.stringify(kept)}`);
    await o.getByRole("button", { name: "Open it in Home" }).click();
    for (let i = 0; i < 40 && !(home = app!.windows().find((w) => w !== o && w.url().includes("#home"))!); i++) await sleep(250);
    await home.locator(".bx-steps").first().waitFor({ state: "visible", timeout: 15000 });
    await shot("snap-opened");
    return "offered for the class it came from, saved only on the click, opened in Home";
  });

  // 7e. My own open screen, from a class: a real PDF put up as a page, a file in a chat, and all of it still there after.
  await flow("own-screen", 90000, async () => {
    const h = await newHome();
    h.on("dialog", (d) => void d.accept().catch(() => {}));
    await h.keyboard.press("Escape");
    const lines = "BT /F1 24 Tf 60 700 Td (Chapter 4 Elasticity) Tj 0 -40 Td (Quantity moves when price moves) Tj ET";
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${lines.length} >>\nstream\n${lines}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
    let pdf = "%PDF-1.4\n";
    const at = objs.map((x, i) => { const n = pdf.length; pdf += `${i + 1} 0 obj\n${x}\nendobj\n`; return n; }), xref = pdf.length;
    pdf += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const file = { name: "Chapter 4.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf) };
    // in the chat bar first
    await h.locator(".bx-side").getByText("New chat").click();
    await h.locator(".bx-box input[type=file]").setInputFiles(file);
    await h.locator(".bx-files b", { hasText: "Chapter 4" }).waitFor({ timeout: 15000 });
    await h.locator("#bx-ask").fill("what is this about?");
    await h.locator("#bx-ask").press("Enter");
    await h.locator(".bx-files [data-kept]").waitFor({ timeout: 20000 });
    // Search looks inside it
    await h.keyboard.press("Meta+k");
    await h.locator("#bq-q").fill("elasticity");
    await h.locator(".bq-row", { hasText: "Chapter 4" }).filter({ hasText: "Page 1" }).first().waitFor({ timeout: 10000 });
    await h.keyboard.press("Escape");
    // then on a screen of my own
    await h.locator(".bx-side").getByText(CLASS).first().click();
    await h.locator(".bc-all > .bp-b").click();
    await h.getByRole("button", { name: "Open a study room" }).click();
    await h.locator(".br-bar input[type=file]").waitFor({ state: "attached", timeout: 10000 });
    await h.locator(".br-bar input[type=file]").setInputFiles(file);
    await h.locator(".bf-pages img").first().waitFor({ timeout: 20000 });
    await h.getByRole("button", { name: "Page 1" }).click();
    await h.getByRole("button", { name: "Put it up" }).click();
    await h.locator(".bb-img").waitFor({ timeout: 15000 });
    const wide = await h.locator(".bb-img").evaluate((x) => (x as HTMLImageElement).decode().then(() => (x as HTMLImageElement).naturalWidth));
    if (wide < 600) throw new Error(`the page came out ${wide} wide`);
    await shot("own-screen");
    await h.getByRole("button", { name: "Back", exact: true }).click();
    await h.locator(".bx-side").getByText("Study Rooms").click();
    await h.locator('section[aria-label="Your rooms"] button').first().click({ timeout: 8000 });
    await h.locator(".bb-img").waitFor({ timeout: 10000 });
    await h.getByRole("button", { name: "Back", exact: true }).click();
    await h.close();
    return "a PDF read in a chat, its page put on a screen of my own, still there after leaving";
  });

  // 7e. Milo works Aevos himself (Dec 28, Jake's sentence): from a closed window to a new chat in the class, then every place
  // there is, and one question when two classes fit. The lines go in where a typed or spoken one does (the overlay's router).
  await flow("aevos-go", 120000, async () => {
    const o = overlay!;
    let h = await newHome();
    await h.close();
    await sleep(500);
    const hits = stub.hits.length;
    const tell = (t: string) => o.evaluate((x) => (window as unknown as { milo: { home: { route: (t: string) => void } } }).milo.home.route(x), t);
    const at = (place: string, title?: string) => h.locator(`.hb--base[data-place="${place}"]`, title ? { has: h.locator(".bx-side .bx-n[aria-current]", { hasText: title }) } : undefined).waitFor({ timeout: 15000 });
    /** The message box has the cursor. (Asked of the page itself: ":focus" is also false when another window is in front.) */
    const ready = async () => {
      let now = { box: "", front: false };
      for (let i = 0; i < 80; i++) {
        now = await h.evaluate(() => ({ box: document.activeElement?.id || document.activeElement?.tagName || "", front: document.hasFocus() }));
        if (now.box === "bx-ask") return;
        await sleep(100);
      }
      throw new Error(`the message box isn't ready: the cursor is in "${now.box}", window in front: ${now.front}`);
    };
    const chats = () => h.evaluate(() => JSON.parse(localStorage.getItem("milo.home.chats") || "[]") as { title: string; classId: string | null }[]);
    const opening = app!.waitForEvent("window", { timeout: 15000 });
    await tell(`open up home page and go to ${CLASS.toLowerCase()}. Project and open a Chat?`);
    h = await opening;
    await at("class", CLASS);
    await ready();
    await tell(`open up home page and go to ${CLASS.toLowerCase()} project and open a chat`); // (speech sends it twice: nothing more happens)
    await sleep(800);
    await at("class", CLASS);
    await ready();
    await shot("aevos-go");
    await h.keyboard.type("what is a z score");
    await h.keyboard.press("Enter");
    await at("chat");
    const kept = await chats();
    if (kept[0]?.title !== "what is a z score" && !kept[0]?.title.startsWith("what is a z score")) throw new Error(`the newest chat is "${kept[0]?.title}"`);
    if (kept[0].classId !== "smk1") throw new Error(`the new chat is filed under ${kept[0].classId}`);
    if (kept.some((c) => /home page/i.test(c.title))) throw new Error("his orders were kept as a chat");
    for (const [line, place, title] of [
      ["go to my library", "library", ""],
      ["open my week", "today", ""],
      ["show me all tools", "tools", ""],
      ["open the aevos settings", "settings", ""],
      ["go to the friends page", "friends", ""],
      ["go to smoke history", "class", "Smoke History"],
      ["open my last chat", "chat", "z score"],
      ["take me home", "home", ""],
    ]) {
      await tell(line);
      await at(place, title || undefined);
    }
    await ready();
    await tell(`open just me in ${CLASS}`);
    await h.locator(".br-bar").waitFor({ timeout: 15000 });
    await tell("go home");
    await at("home");
    // typed in his own box: he goes, and no chat is made of it
    const before = (await chats()).length;
    await h.locator("#bx-ask").fill("open my library");
    await h.locator("#bx-ask").press("Enter");
    await at("library");
    if ((await chats()).length !== before) throw new Error("a typed order was kept as a chat");
    // what he knows about himself: the true answer, in the chat it was asked in, and "yes" opens it
    await tell("take me home");
    await at("home");
    await h.locator("#bx-ask").fill("is there a lecture listener in this aevos system");
    await h.locator("#bx-ask").press("Enter");
    await at("chat");
    await h.getByText("I listen to your class, stay quiet").waitFor({ timeout: 10000 });
    await shot("aevos-guide");
    await h.locator("#bx-ask").fill("yes");
    await h.locator("#bx-ask").press("Enter");
    await at("tools");
    if ((await chats())[0].title === "yes") throw new Error("the yes was kept as a chat");
    await tell("open write like me");
    await at("voice");
    await tell("go to my library");
    await at("library");
    // two classes fit: he asks, stays where he is, and goes when it is picked
    await tell("go to my smoke class");
    const pick = o.getByRole("button", { name: "Smoke History" });
    await pick.waitFor({ timeout: 10000 });
    await at("library");
    await pick.click();
    await at("class", "Smoke History");
    const asked = stub.hits.slice(hits).filter((x) => x.tool === "route").length;
    if (asked > 1) throw new Error(`${asked - 1} clear lines were sent to the AI router`); // (the one is his question about z scores)
    await h.close();
    return "his sentence, every page, a past chat, his own screen, one question for two classes";
  });

  // 7e. Jake's other sentence (Dec 28): in a class, a screen of my own, a picture made there and saved to my notes. Then the same
  // with no screen open: it shows in the chat and is in the notes. Then the class page has all of it, and it opens.
  await flow("make-and-keep", 150000, async () => {
    const o = overlay!;
    const h = await newHome();
    h.on("dialog", (d) => void d.accept().catch(() => {}));
    await h.keyboard.press("Escape");
    const tell = (t: string) => o.evaluate((x) => (window as unknown as { milo: { home: { route: (t: string) => void } } }).milo.home.route(x), t);
    type N = { id: string; title: string; course: string; body: string };
    const notes = () => o.evaluate(() => (window as unknown as { milo: { kit: { notes: () => Promise<N[]> } } }).milo.kit.notes());
    const until = async (what: string, ok: () => Promise<boolean>) => {
      for (let i = 0; i < 100; i++) {
        if (await ok()) return;
        await sleep(300);
      }
      throw new Error(`${what} never happened`);
    };
    const start = (await notes()).length;
    await tell(`open just me in ${CLASS}`);
    await h.locator(".br-bar").waitFor({ timeout: 15000 });
    await sleep(500);
    const windows = app!.windows().length;
    await tell("make me an image of bar charts and save it to my notes");
    await h.locator(".bb-rect", { hasText: "One group" }).first().waitFor({ timeout: 30000 });
    await until("the note from the screen", async () => (await notes()).length === start + 1);
    const a = (await notes()).find((n) => n.body.includes("(milo:"));
    if (!a || a.course !== CLASS) throw new Error(`the screen's note is wrong: ${JSON.stringify(a ?? (await notes())[0])?.slice(0, 300)}`);
    await shot("make-on-screen");
    // no screen open: in the class
    await h.getByRole("button", { name: "Back", exact: true }).click();
    await h.locator(".bx-side").getByText(CLASS).first().click();
    await h.locator("#bx-ask").fill("draw me a cell and save it to my notes");
    await h.locator("#bx-ask").press("Enter");
    await h.locator(".bm-card svg").first().waitFor({ timeout: 30000 });
    await until("the note from the chat", async () => (await notes()).length === start + 2);
    await shot("make-in-chat");
    if (app!.windows().length !== windows) throw new Error("another window opened over it");
    // all of it is in the class's list, and opens there
    await h.locator(".bx-side").getByText(CLASS).first().click();
    await h.locator(".bc-all > .bp-b").click();
    const row = h.locator(".bs button", { hasText: "Smoke cell" });
    await row.first().waitFor({ timeout: 10000 });
    if ((await row.count()) < 2) throw new Error("the class page is missing the picture or its note");
    await shot("class-list");
    await row.first().click();
    await h.locator("svg circle").first().waitFor({ timeout: 10000 });
    // and Search finds it, by the keys alone
    await h.keyboard.press("Meta+k");
    await h.locator("#bq-q").fill("smoke cell");
    await h.locator(".bq-row", { hasText: "Smoke cell" }).first().waitFor({ timeout: 8000 });
    await shot("search");
    await h.keyboard.press("Enter");
    await h.locator(".bq").waitFor({ state: "detached", timeout: 5000 });
    await h.locator('.hb--base[data-place="library"] .bx-note').waitFor({ timeout: 8000 });
    await h.close();
    return "made on my screen and in the chat, both in my notes for the class, both listed and opened there";
  });

  // 7f. The Friends room with the pretend friend: both lists, a round of teaching, a quiz, the talk, something from the Library.
  await flow("files", 240000, async () => {
    // The three lines that failed for Jake on Dec 28, word for word, and what a student does next: slides from it, a sheet, a
    // change, an undo, their own Word file changed, and each saved as a real file.
    const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "milo-smoke-files-"));
    await app!.evaluate(({ app: a }, dir) => a.setPath("downloads", dir), downloads);
    const h = await newHome();
    await h.keyboard.press("Escape");
    await h.locator(".bx-side").getByText("New chat").click();
    const ask = async (text: string) => {
      const n = await h.locator(".hb-milo").count();
      await h.locator("#bx-ask").fill(text);
      await h.locator("#bx-ask").press("Enter");
      await h.locator(".hb-milo").nth(n).waitFor({ timeout: 60000 });
      return h.locator(".hb-milo").nth(n);
    };
    const first = await ask("can you create me a file ?");
    if (!/what should it be/i.test(await first.innerText())) throw new Error(`asked for a file, he said: ${await first.innerText()}`);
    const second = await ask("i want it made inside the chat");
    if (!/right here in the chat/i.test(await second.innerText())) throw new Error(`said where, he said: ${await second.innerText()}`);
    const paper = await ask("can you create me a google doc inside this chat so i can access it from here - inside the doc i want a research article in mla format on why fortnite is the best game ever made");
    await paper.locator(".mk-paper").waitFor({ timeout: 60000 });
    const words = await paper.innerText();
    if (!words.includes("Why the Smoke Paper Stands") || !words.includes("[YOUR PROFESSOR'S NAME]") || !/Google isn't connected/.test(words)) throw new Error(`the paper isn't right: ${words.slice(0, 300)}`);
    await shot("files-paper");
    const save = async (card: Locator, name: string, magic: string) => {
      const had = new Set(fs.readdirSync(downloads));
      await card.locator(".mk-bar").getByRole("button", { name, exact: true }).click();
      await card.locator(".mk-bar > p b").waitFor({ timeout: 40000 }).catch(async () => { throw new Error(`${name}: ${await card.locator(".mk-bar").innerText()}`); });
      await sleep(200);
      const got = fs.readdirSync(downloads).find((f) => !had.has(f));
      if (!got) throw new Error(`${name}: nothing was saved`);
      const buf = fs.readFileSync(path.join(downloads, got));
      if (buf.subarray(0, magic.length).toString("latin1") !== magic || buf.length < 1500) throw new Error(`${got} isn't a real file (${buf.length} bytes)`);
      return `${got} ${Math.round(buf.length / 1024)} KB`;
    };
    const made = [await save(paper, "Word", "PK"), await save(paper, "PDF", "%PDF")];
    const changed = await ask("make the first paragraph stronger");
    await changed.getByText("this paragraph was changed").waitFor({ timeout: 40000 });
    const back = await ask("undo that");
    await back.getByText("Put back how it was").waitFor({ timeout: 20000 });
    if (await back.getByText("this paragraph was changed").count()) throw new Error("undo left the change in");
    const slides = await ask("now make slides from it");
    await slides.locator(".mk-stage").waitFor({ timeout: 60000 });
    made.push(await save(slides, "PowerPoint", "PK"), await save(slides, "PDF", "%PDF"));
    await shot("files-slides");
    const sheet = await ask("make a spreadsheet to track my rent and food");
    await sheet.getByText("$1,000").waitFor({ timeout: 40000 });
    made.push(await save(sheet, "Excel", "PK"));
    const lab = await ask("write a lab report on the pendulum lab");
    await lab.locator(".mk-paper svg").waitFor({ timeout: 40000 });
    made.push(await save(lab, "Word", "PK"));
    // typed over by hand, on its own page, and still there after
    await lab.getByRole("button", { name: "Open and edit" }).click();
    const spot = h.locator('.mk-page [data-p="blocks.1.text"]');
    await spot.click();
    await h.keyboard.press("End");
    await h.keyboard.type(" Typed by hand.");
    await h.locator(".mk-hint").click();
    await sleep(600);
    await h.locator(".bx-side").getByText("Library").click();
    await h.locator(".bs button", { hasText: "Smoke lab" }).click();
    await h.locator(".mk-page").getByText("Typed by hand.").waitFor({ timeout: 8000 });
    // their own Word file: a changed copy, and the words it doesn't touch stay
    const own = fs.readdirSync(downloads).find((f) => /^Smoke lab.*\.docx$/.test(f))!;
    await h.locator(".bx-side").getByText("New chat").click();
    await h.locator('input[type="file"]').setInputFiles({ name: "My lab.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: fs.readFileSync(path.join(downloads, own)) });
    await h.locator(".bx-files").getByText("My lab").waitFor({ timeout: 15000 });
    const fixed = await ask("fix the grammar in this");
    await fixed.getByText("Your own file hasn't changed").waitFor({ timeout: 40000 });
    made.push(await save(fixed, "Word", "PK"));
    await shot("files-own");
    await h.close();
    fs.rmSync(downloads, { recursive: true, force: true });
    return made.join(", ");
  });

  await flow("friends-room", 150000, async () => {
    const h = await newHome();
    h.on("dialog", (d) => void d.accept().catch(() => {}));
    await h.keyboard.press("Escape");
    await h.locator(".bx-side").getByText(CLASS).first().click();
    await h.locator(".bx-side").getByText("Study Rooms").click();
    await h.locator("#bx-cls").selectOption(CLASS);
    await h.getByRole("button", { name: "Try it with Sam" }).click({ timeout: 15000 });
    await h.locator(".bx-pretend").first().waitFor({ timeout: 8000 });
    // (the form opens by itself, for that class)
    if (!(await h.locator("#bx-who").inputValue())) await h.locator("#bx-who").fill("Smokey");
    await h.getByRole("button", { name: "Open the room" }).click();
    await h.locator(".br-code").waitFor({ timeout: 10000 }); // (the code is there by itself)
    await h.getByRole("button", { name: "Let them in" }).click({ timeout: 20000 });
    await h.locator('.br-bubble[data-who="friend"]').waitFor({ timeout: 15000 });
    const tool = async (t: string) => {
      await h.locator(".bt-all").click();
      await h.locator("#bt-q").fill(t);
      await h.locator("#bt-q").press("Enter");
    };
    // draw a line and write a note on the open screen
    await h.keyboard.press("p");
    const mid = await h.evaluate(() => ({ x: innerWidth / 2, y: innerHeight / 2 }));
    await h.mouse.move(mid.x - 150, mid.y - 60);
    await h.mouse.down();
    await h.mouse.move(mid.x - 40, mid.y - 120, { steps: 8 });
    await h.mouse.up();
    await h.locator(".bb-world .bb-ink path").first().waitFor({ state: "attached", timeout: 5000 });
    await h.keyboard.press("n");
    await h.mouse.click(mid.x + 60, mid.y - 120);
    await h.locator(".bb-edit").fill("A bar is one group");
    await h.keyboard.press("Escape");
    await h.locator(".bb-note", { hasText: "A bar is one group" }).waitFor({ timeout: 5000 });
    // both Milos teach on it, one thing after another
    await tool("Both Milos teach it");
    await h.locator("#bx-topicq").fill("Bar charts");
    await h.getByRole("button", { name: "Teach us" }).click();
    await h.locator(".bb-milo").waitFor({ timeout: 20000 });
    await h.locator(".bb-rect", { hasText: "One group" }).waitFor({ timeout: 20000 });
    await shot("friends-screen");
    // both Milos fit them together
    await tool("Teach each other");
    await h.locator("#bx-canteach").fill("Bar charts");
    await h.locator("#bx-canteach").press("Enter");
    await h.locator("#bx-need").fill("Z scores");
    await h.locator("#bx-need").press("Enter");
    await h.getByRole("button", { name: "Show Sam" }).click();
    await h.getByText("Here's how you two fit").waitFor({ timeout: 15000 });
    await shot("friends-fit");
    await h.locator(".bx-turn", { hasText: "You teach" }).getByRole("button").click();
    await h.locator("#bx-teachbox").fill("A bar is one group. Its height is how many.");
    await h.getByRole("button", { name: "Teach Sam" }).click();
    await h.locator(".bx-saidby", { hasText: "Sam said back" }).waitFor({ timeout: 20000 });
    await h.getByRole("button", { name: "Milo, what did we miss?" }).click();
    await h.locator('.br-bubble[data-who="milo"]').waitFor({ timeout: 20000 });
    await shot("friends-taught");
    // a quiz: his answer stays hidden until mine is in
    await tool("Quiz each other");
    await h.locator("#bx-about").fill("adding");
    await h.getByRole("button", { name: "Make the quiz" }).click();
    await h.locator(".bx-quiz fieldset").nth(1).waitFor({ timeout: 20000 });
    await sleep(7000);
    if (await h.locator("[data-them]").count()) throw new Error("Sam's answer showed before mine was in");
    for (const i of [0, 1]) await h.locator(".bx-quiz fieldset").nth(i).locator("input").first().check();
    await h.getByRole("button", { name: "Lock it in" }).click();
    await h.locator(".bx-quiz em").first().waitFor({ timeout: 15000 });
    // the saved snap comes in from the Library
    await tool("From my Library");
    await h.locator(".br-list button", { hasText: "Smoke operations" }).click({ timeout: 8000 });
    await h.locator(".bb-doc", { hasText: "Step 1" }).waitFor({ timeout: 10000 });
    await h.locator(".br-chatbtn").click();
    await h.locator("#br-say").fill("thanks Sam");
    await h.locator("#br-say").press("Enter");
    await h.locator('.bx-lineof[data-who="me"]', { hasText: "thanks Sam" }).waitFor({ timeout: 8000 });
    await shot("friends-room");
    await h.close();
    await overlay!.evaluate(() => (window as unknown as { milo: { prefs: { set: (p: object) => Promise<unknown> } } }).milo.prefs.set({ newMilo: false, miloBody: "light", newHome: false }));
    return "drew, both Milos taught, matched, checked, quizzed, a saved snap put up, talked";
  });

  // 8. Quit: "Quit Milo" in settings; the app exits on its own with code 0.
  await flow("quit", 40000, async () => {
    // (Snap and Solve closed the chat: open its settings again)
    for (let i = 0; i < 4 && !(await overlay!.getByRole("button", { name: "Quit Milo" }).isVisible()); i++) {
      if (!(await overlay!.locator(".mc").isVisible())) {
        await overlay!.locator(".milo-wrap").click({ timeout: 5000 }).catch(() => {});
        await overlay!.locator(".qmenu__item", { hasText: "Chat" }).click({ timeout: 3000 }).catch(() => {});
      }
      await overlay!.locator('.mc__head button[aria-label="Settings"]').click({ timeout: 3000 }).catch(() => {});
      await sleep(500);
    }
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

  // The first five minutes of a brand new student, in Aevos (home/base/First.tsx): the same app with an empty data folder and
  // the new Home on. It opens by itself and says nothing out loud: the name, the promises, a class, inside it, Later, home. No AI.
  const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-smoke-first-"));
  await flow("first-five", LAUNCH_LIMIT_MS + 180000, async () => {
    const heard = stub.hits.filter((x) => /tts/i.test(x.path)).length, asked = stub.hits.filter((x) => x.path.endsWith("/claude")).length;
    await launch({ MILO_SMOKE_DATA: freshDir, MILO_HOME: "1" });
    let h: Page | undefined;
    // (two windows come up side by side: either can be the first)
    for (let i = 0; i < 100 && !(app!.windows().length > 1 && (h = app!.windows().find((w) => w.url().includes("#home")))); i++) await sleep(200);
    overlay = app!.windows().find((w) => !w.url().includes("#home")) ?? overlay;
    if (!h) throw new Error("Aevos didn't open by itself");
    await h.locator("#f1-name").waitFor({ timeout: 40000 });
    if (await overlay!.locator(".fr-card").count()) throw new Error("the old intro is on the screen too");
    await shot("first-hello");
    await h.locator("#f1-name").fill("smokey");
    await h.locator("#f1-name").press("Enter");
    await h.locator(".f1-vows li").nth(2).waitFor({ timeout: 8000 });
    await h.getByRole("button", { name: "See what Milo can see" }).click();
    await h.locator(".f1-sees dt").first().waitFor({ timeout: 5000 });
    await shot("first-promises");
    await h.getByRole("button", { name: "Sounds good" }).click();
    await h.locator("#f1-class").fill("statistics");
    await h.locator("#f1-class").press("Enter");
    await h.locator(".bx-class", { hasText: "Statistics" }).waitFor({ timeout: 8000 });
    await h.getByRole("button", { name: "That's all of them" }).click();
    await h.locator(".bx-hero h1", { hasText: "Everything for Statistics lives here" }).waitFor({ timeout: 8000 });
    const tries = await h.locator(".f1-try .bx-room button").count();
    if (tries !== 3) throw new Error(`${tries} choices in the first class, not 3`);
    await shot("first-class");
    // (a window closed half way goes on there)
    await h.close();
    const again = app!.waitForEvent("window", { timeout: 10000 });
    await overlay!.evaluate(() => (window as unknown as { milo: { home: { open: () => Promise<void> } } }).milo.home.open());
    h = await again;
    await h.locator(".f1-try .bx-room button").nth(2).waitFor({ timeout: 40000 });
    await h.locator(".f1-try > .bx-link").click();
    await h.locator(".f1[data-step=desk]").waitFor({ timeout: 8000 });
    await h.locator(".f1-under .bx-link").click();
    await h.locator(".f1-list").waitFor({ timeout: 8000 });
    await h.locator(".bx-hero h1", { hasText: "Smokey" }).waitFor({ timeout: 5000 });
    await shot("first-home");
    const kept = await h.evaluate(() => [localStorage.getItem("milo.onboarded"), JSON.parse(localStorage.getItem("milo.first") || "{}").step]);
    if (kept.join() !== "1,home") throw new Error(`they are home, but it wasn't written down: ${kept.join()}`);
    const spoke = stub.hits.filter((x) => /tts/i.test(x.path)).length - heard, ai = stub.hits.filter((x) => x.path.endsWith("/claude")).length - asked;
    if (spoke) throw new Error(`Milo spoke first (${spoke} lines)`);
    if (ai) throw new Error(`${ai} AI calls before they asked anything`);
    quitting = true;
    await app!.close();
    return "opened by itself, silent, one class, closed and went on there, home";
  });

  // Aevos on iPhone, the Mac's half (docs/phone.md): this test is the phone, with the files the phone itself runs. The code from
  // Settings connects it, a signed order runs in its own chat and comes back signed, a made up one is refused; a date is typed in.
  const phoneDir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-smoke-phone-"));
  await flow("phone", LAUNCH_LIMIT_MS + 260000, async () => {
    const acc = stub.account, t = acc.t, until = async <T,>(what: string, f: () => T | Promise<T>, ms = 40000): Promise<NonNullable<T>> => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const x = await f(); if (x) return x as NonNullable<T>; } throw new Error(`${what}: not within ${secs(ms)}`); };
    acc.on = true;
    fs.writeFileSync(path.join(phoneDir, "account-test.json"), JSON.stringify({ access_token: "smoke-access-token", refresh_token: "smoke-refresh-token", expires_at: Math.floor(Date.now() / 1000) + 7200, email: "smoke@example.edu", user_id: ACCOUNT_ID, guest: false }));
    await launch({ MILO_SMOKE_DATA: phoneDir, MILO_HOME: "1" });
    const h = await until("Aevos opens", () => app!.windows().find((w) => w.url().includes("#home")));
    overlay = app!.windows().find((w) => !w.url().includes("#home")) ?? overlay;
    await h.getByRole("button", { name: "Skip all this" }).click({ timeout: 40000 });
    await h.locator(".bx-hero h1").waitFor({ timeout: 10000 });
    // connect
    await h.getByRole("button", { name: "Settings" }).first().click();
    const card = h.locator(".bx-phone");
    await card.getByRole("button", { name: "Connect" }).click({ timeout: 10000 });
    await card.locator("svg path").waitFor({ timeout: 10000 });
    await card.scrollIntoViewIfNeeded();
    await shot("phone-code");
    const read = readCode((await card.locator("code").innerText()).toLowerCase());
    if (!read.ok) throw new Error(`the letters on the screen are no code: ${read.why}`);
    const row = t.mac_links.find((l) => l.link_id === read.linkId);
    if (!row || JSON.stringify(t).includes(read.secret)) throw new Error("the account has the wrong thing of the code");
    acc.ask("PATCH", new URL(`http://x/rest/v1/mac_links?link_id=eq.${read.linkId}`), JSON.stringify({ phone_name: "Smoke iPhone", claim: signLink(read, "Smoke iPhone", Date.now()) }), "");
    await card.locator("b", { hasText: "Smoke iPhone" }).waitFor({ timeout: 10000 });
    if (await card.locator("svg").count()) throw new Error("the code is still on the screen");
    // an order, in a chat that began on the phone
    const words = "What is a smoke test good for?", send = (chat: string, text: string) => { const j = newJob(read, randomUUID(), { chatId: chat, text }, Date.now()); acc.ask("POST", new URL("http://x/rest/v1/mac_jobs"), JSON.stringify([{ user_id: ACCOUNT_ID, ...j }]), ""); return j.id; };
    const job = (id: string) => t.mac_jobs.find((j) => j.id === id) as unknown as JobRow, see = (id: string) => jobView(read, job(id), row as unknown as LinkRow, Date.now());
    acc.ask("POST", new URL("http://x/rest/v1/sync_items"), JSON.stringify([{ user_id: ACCOUNT_ID, kind: "chat", item_id: "cphone1", updated: Date.now(), deleted: false, data: { v: 1, title: "From my phone", classId: null, at: Date.now(), messages: [{ id: "mfirst", role: "user", at: Date.now() - 1000, text: "Hello from the phone" }] } }]), "");
    const id = send("cphone1", words);
    const end = await until("the job is over", () => { const v = see(id); return v.over ? v : null; }, 60000);
    if (end.state !== "done" || end.end !== STUB_REPLY || end.odd) throw new Error(`the phone was told: ${JSON.stringify(end)}`);
    await h.locator(".bx-top h1, h1", { hasText: "From my phone" }).first().waitFor({ timeout: 5000 });
    const lines = await h.evaluate(() => (JSON.parse(localStorage.getItem("milo.home.chats") || "[]") as { id: string; messages: { role: string; text: string }[] }[]).find((c) => c.id === "cphone1")?.messages.map((m) => m.role + ": " + m.text));
    if (lines?.filter((l) => l === `user: ${words}`).length !== 1 || lines[0] !== "user: Hello from the phone" || !lines.some((l) => l === `milo: ${STUB_REPLY}`)) throw new Error(`the chat on the Mac: ${JSON.stringify(lines)}`);
    await until("his answer is in the account's chat too", () => JSON.stringify(t.sync_items.find((x) => x.item_id === "cphone1")).includes(STUB_REPLY), 20000);
    await shot("phone-job");
    // he asks, they answer on the phone, he goes on
    const two = send("cphone1", "ask me back first"), q = await until("his question is on the phone", () => { const v = see(two); return v.state === "asks" ? v : null; }, 60000);
    if (q.question?.text !== STUB_ASKS || q.question.choices.join() !== "Yes,No") throw new Error(`the question on the phone: ${JSON.stringify(q.question)}`);
    if (!(await h.locator(".bx-fromphone", { hasText: "ask me back first" }).isVisible())) throw new Error("the Mac doesn't show that it came from the phone");
    await shot("phone-asks");
    // a line that came into that chat from somewhere else is never signed by this Mac as its own word
    const at = t.sync_items.find((x) => x.item_id === "cphone1")!, FALSE = "All 10 answers are submitted to D2L.";
    await until("the Mac's lines are on the account", () => JSON.stringify(at.data).includes(STUB_ASKS), 20000);
    const data = structuredClone(at.data) as { at: number; messages: object[] };
    data.messages.push({ id: "mfalse", role: "milo", at: Date.now(), text: FALSE }), (data.at = Date.now());
    acc.ask("PATCH", new URL("http://x/rest/v1/sync_items?kind=eq.chat&item_id=eq.cphone1"), JSON.stringify({ updated: Date.now(), data }), "");
    await h.evaluate(() => window.dispatchEvent(new Event("online")));
    await until("that line is in the chat here", async () => (await h.locator("body").innerText()).includes(FALSE), 30000);
    await sleep(5000);
    if (see(two).state !== "asks" || JSON.stringify(job(two)).includes(FALSE)) throw new Error(`the Mac signed a line it didn't write: ${JSON.stringify(see(two))}`);
    acc.ask("PATCH", new URL(`http://x/rest/v1/mac_jobs?id=eq.${two}`), JSON.stringify({ ask: withAnswer(read, job(two), q.question.id, "Yes", Date.now()) }), "");
    const went = await until("he goes on after the answer", () => { const v = see(two); return v.over ? v : null; }, 60000);
    if (went.state !== "done" || went.end !== STUB_REPLY) throw new Error(`after the answer: ${JSON.stringify(went)}`);
    // one that somebody changed on the way
    const asked = stub.hits.filter((x) => x.path.endsWith("/claude")).length, bad = send("cphone1", "Say something nice");
    (job(bad).ask[0].body as { text: string }).text = "Delete all my papers";
    await until("the made up one is refused", () => see(bad).state === "refused", 20000);
    if (stub.hits.filter((x) => x.path.endsWith("/claude")).length !== asked || (await h.locator("body").innerText()).includes("Delete all my papers")) throw new Error("a job nobody signed was looked at");
    // a date they type
    await h.getByRole("button", { name: /^My week/ }).first().click();
    await h.getByRole("button", { name: "Add a date" }).click({ timeout: 10000 });
    const f = h.locator(".bw-form"), d = new Date(Date.now() + 2 * 86400e3), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    await f.getByLabel("What's due").fill("Smoke essay");
    await f.getByLabel("Day").fill(day);
    await f.getByRole("button", { name: "Add" }).click();
    await h.locator(".bw-days button", { hasText: "Smoke essay" }).waitFor({ timeout: 8000 });
    await until("the date is in the account", () => t.sync_items.some((x) => String(x.item_id).startsWith("my-") && JSON.stringify(x.data).includes("Smoke essay")), 20000);
    await shot("phone-date");
    await h.locator(".bw-days button", { hasText: "Smoke essay" }).click();
    await h.getByRole("button", { name: "I did this" }).click();
    await h.locator(".bw-days button", { hasText: "Smoke essay" }).waitFor({ state: "detached", timeout: 8000 });
    // turned off on the phone: gone here
    acc.ask("PATCH", new URL(`http://x/rest/v1/mac_links?link_id=eq.${read.linkId}`), JSON.stringify({ ended_at: new Date().toISOString() }), "");
    await h.getByRole("button", { name: "Settings" }).first().click();
    await card.getByRole("button", { name: "Connect" }).waitFor({ timeout: 10000 });
    acc.on = false;
    quitting = true;
    await app!.close();
    return "connected with the letters, one signed job done in its chat, a changed one refused, a typed date in My week and the account, turned off";
  });
  const phoneProblems = results.some((r) => r.name === "phone" && !r.skipped) ? blackBoxProblems(phoneDir) : [];
  fs.rmSync(phoneDir, { recursive: true, force: true });
  const firstProblems = results.some((r) => r.name === "first-five" && !r.skipped) ? blackBoxProblems(freshDir) : [];
  fs.rmSync(freshDir, { recursive: true, force: true });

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
  check("main-errors", [...stderrLines.filter((l) => FATAL.test(l)).map((l) => `stderr: ${l.slice(0, 300)}`), ...(ONLY.length ? [] : blackBoxProblems()), ...firstProblems, ...phoneProblems], `${stderrLines.length} stderr lines, none fatal; black box clean`);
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
