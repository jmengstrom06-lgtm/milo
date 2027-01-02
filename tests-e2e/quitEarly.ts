// Only for finding out why a quit soon after the very first start hangs on a Mac. See .github/workflows/quit-early.yml.
import { _electron } from "playwright";
import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startStub } from "./stubServer";

const APPS = { new: path.resolve("release/mac-arm64/Milo.app"), old: path.resolve("release-old/mac-arm64/Milo.app") };
const OUT = path.resolve("test-results/quit-early");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// (never spawnSync while the app quits: Playwright lives in this process, and the app waits for it to let go)
const bg = (cmd: string, args: string[]) => new Promise<string>((r) => execFile(cmd, args, (_e, out, err) => r(out + err)));
const sh = (c: string) => spawnSync("/bin/sh", ["-c", c], { encoding: "utf8" }).stdout.trim();

type How = "playwright" | "direct" | "open";
type Case = { how: How; wait: number; fresh: boolean; dog: boolean; look?: boolean; app: "old" | "new"; kill?: number; slow?: boolean };
let n = 0;

/** A copy no Mac has seen: other path, other signature, no keychain item, nothing of it in the disk cache. */
function freshCopy(i: number, from: string) {
  const dir = path.join(os.tmpdir(), `fresh-${i}`), to = path.join(dir, "Milo.app");
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("ditto", [from, to]);
  fs.writeFileSync(path.join(to, "Contents/Resources/fresh.txt"), `${i} ${Date.now()}`);
  spawnSync("codesign", ["--force", "--deep", "--sign", "-", to]);
  sh(`security delete-generic-password -s "Milo Safe Storage"; sync; sudo purge`);
  return to;
}
const logOf = (data: string) => {
  const d = path.join(data, "Milo Logs");
  const f = fs.existsSync(d) ? fs.readdirSync(d).filter((x) => x.startsWith("session-")).sort().at(-1) : undefined;
  return f ? fs.readFileSync(path.join(d, f), "utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l) as { t: string; src: string; ev: string }]; } catch { return []; } }) : [];
};

// The Mac's voice services, held still: a Mac on which the voice list takes long, every time. (Names printed below.)
const VOICES = "speechsynthesisd|axassetsd|AXAssets|mobileassetd|TextToSpeech|siriinferenced|SiriTTS|voicebankingd";
const hold = (on: boolean) => sh(`sudo pkill -${on ? "STOP" : "CONT"} -f '${VOICES}'`);

async function one(c: Case, url: string) {
  const i = ++n, tag = `#${i} ${c.app.toUpperCase()} ${c.how} ${c.wait}s ${c.fresh ? "FRESH" : "warm"} ${c.dog ? "" : "no-watchdog"}${c.look === false ? " unsampled" : ""}`;
  const appDir = c.fresh ? freshCopy(i, APPS[c.app]) : APPS[c.app], exe = path.join(appDir, "Contents/MacOS/Milo");
  sh(`security delete-generic-password -s "Milo Safe Storage"; rm -rf "$(getconf DARWIN_USER_CACHE_DIR)"app.milo.desktop* "$(getconf DARWIN_USER_CACHE_DIR)"com.apple.metal*`); // (no shaders kept from the run before)
  const reports = () => Number(sh(`ls ~/Library/Logs/DiagnosticReports /Library/Logs/DiagnosticReports 2>/dev/null | grep -ci milo`)) || 0;
  const crashesBefore = reports();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "milo-early-"));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/(_API_KEY|_TOKEN|SECRET)$/i.test(k)) env[k] = v;
  const own = { MILO_SMOKE: "1", MILO_SMOKE_DATA: data, MILO_SUPABASE_URL: url, MILO_NO_TELEMETRY: "1", MILO_NO_UPDATES: "1" };
  Object.assign(env, own);
  if (c.slow) hold(true);
  const t0 = Date.now();
  let saved = "";
  const MARK = `v${i}${Date.now()}`;
  let pid = 0, gone = 0, end = "", said = "", quit: () => unknown, signIn: null | (() => Promise<void>) = null;
  const watch = (p: ChildProcess) => {
    p.stderr?.on("data", (d) => (said += `[${Date.now() - t0}] ${d}`));
    p.on("exit", (code, signal) => ((gone = Date.now()), (end = `code ${code} signal ${signal}`)));
  };
  if (c.how === "playwright") {
    const app = await _electron.launch({ executablePath: exe, env, timeout: 90_000 });
    watch(app.process());
    const w = await app.firstWindow({ timeout: 60_000 });
    await w.locator("#root > *").first().waitFor({ state: "attached", timeout: 60_000 });
    pid = await app.evaluate(() => process.pid);
    signIn = async () => {
      await app.evaluate(async ({ session }, v) => {
        const c = { url: "https://d2l.school.example", value: v };
        await session.fromPartition("persist:milo-research").cookies.set({ ...c, name: "kept", expirationDate: Date.now() / 1000 + 86400 });
        await session.fromPartition("persist:milo-research").cookies.set({ ...c, name: "visit" }); // (a session cookie: keepSignedIn gives it a date)
      }, MARK);
      await w.evaluate((v) => localStorage.setItem("quit-mark", v), MARK);
    };
    quit = () => w.evaluate(() => (window as unknown as { milo: { quit: () => void } }).milo.quit()).catch(() => {});
  } else if (c.how === "direct") {
    const p = spawn(exe, [], { env, stdio: ["ignore", "pipe", "pipe"] });
    watch(p);
    pid = p.pid!;
    quit = () => process.kill(pid, "SIGTERM"); // (Electron turns it into app.quit(): before-quit and all)
  } else {
    spawnSync("open", ["-n", ...Object.entries(own).flatMap(([k, v]) => ["--env", `${k}=${v}`]), appDir]);
    for (let k = 0; k < 600 && !pid; k++) (pid = Number(sh(`pgrep -f '${path.basename(path.dirname(appDir))}/Milo.app/Contents/MacOS/Milo$' | head -1`)) || 0), await sleep(50);
    quit = () => process.kill(pid, "SIGTERM");
  }
  if (!(pid > 1)) throw new Error("no pid"); // (kill(0) would end the whole runner)
  const shown = Date.now() - t0;
  // (counted from when his own code runs, not from the click: a cold start takes seconds by itself)
  while (!logOf(data).length && Date.now() - t0 < 60_000) await sleep(20);
  const code = Date.now() - t0;
  await sleep(c.wait * 1000);
  if (signIn) await (signIn as () => Promise<void>)();
  const asked = Date.now();
  void quit();
  let hung = 0, stopped = 0, dogGone = false;
  const has = (ev: string) => logOf(data).some((e) => e.ev === ev);
  const samples: string[] = [];
  const day = new Date(asked).toISOString().slice(0, 11);
  const seen = new Map<string, [number, number]>();
  let polling = true;
  const poll = (async () => {
    while (polling && alive(pid)) {
      const now = Date.now() - asked;
      for (const l of (await bg("ps", ["-axo", "pid,ppid,command"])).split("\n")) {
        const [q, pp] = l.trim().split(/\s+/);
        if (Number(pp) !== pid) continue;
        const k = `${/utility-sub-type=(\w+)/.exec(l)?.[1] ?? /--type=([\w-]+)/.exec(l)?.[1] ?? (/say/.test(l) ? "say" : "other")}:${q}`;
        seen.set(k, [seen.get(k)?.[0] ?? now, now]);
      }
      await sleep(30);
    }
  })();
  while (alive(pid) && Date.now() - asked < 150_000) {
    if (!c.dog && !dogGone && has("quit_start")) (dogGone = true), await sleep(150), await bg("pkill", ["-9", "-f", "milo-quit-watchdog"]);
    const will = logOf(data).find((e) => e.ev === "quit_will_quit");
    const since = will ? Date.now() - Date.parse(`${day}${will.t}Z`) : 0;
    if (since > 500) hung ||= Date.now() - asked;
    if (c.kill !== undefined && will && since >= c.kill) process.kill(pid, "SIGKILL"); // (the watchdog's worst case, on purpose)
    // (stopped while it is looked at: a stack is what it was doing at that moment, however slow the looking is)
    if (since > 400 && !c.dog && c.look !== false && samples.length < 4) {
      const at = Date.now() - asked, k = samples.length;
      const kids = (await bg("/bin/sh", ["-c", `ps -axo pid,ppid,command | awk '$2==${pid}'`])).split("\n").filter((l) => /--type=|milo-hands|say|osascript/.test(l));
      const all = [String(pid), ...kids.map((l) => l.trim().split(/\s+/)[0])];
      for (const q of all) try { process.kill(Number(q), "SIGSTOP"); } catch { /* gone */ }
      console.log(`  ${tag}: still there ${since} ms after will-quit (${at} ms after the ask). Children: ${kids.map((l) => l.trim().split(/\s+/)[0] + " " + (/utility-sub-type=(\S+)/.exec(l)?.[1] ?? /--type=(\S+)/.exec(l)?.[1] ?? l.slice(0, 120))).join(", ")}`);
      for (const q of all) {
        const l = kids.find((x) => x.trim().startsWith(q)) ?? "", kind = /utility-sub-type=(\w+)/.exec(l)?.[1] ?? /--type=([\w-]+)/.exec(l)?.[1] ?? (l ? "child" : "main");
        const o = await bg("sample", [q, "1", "100", "-file", path.join(OUT, `${i}-${k}-${kind}-sample.txt`)]);
        if (!/Sample analysis/.test(o)) console.log("  no sample:", kind, o.slice(-200));
      }
      samples.push("x");
      for (const q of all) try { process.kill(Number(q), "SIGCONT"); } catch { /* gone */ }
      stopped += Date.now() - asked - at;
      await sleep(600);
    }
    await sleep(20);
  }
  await sleep(100);
  if (c.slow) hold(false);
  const over = (gone || Date.now()) - asked;
  if (stopped) console.log(`  (stopped for ${stopped} ms of that)`);
  if (alive(pid)) process.kill(pid, "SIGKILL");
  polling = false;
  await poll;
  console.log(`  helpers last seen (ms after the ask): ${[...seen].map(([k, [a, b]]) => `${k} ${a}..${b}`).join(", ")}`);
  const w = logOf(data).find((e) => e.ev === "quit_will_quit");
  const will = w ? Date.parse(`${day}${w.t}Z`) - asked : NaN;
  await sleep(1500);
  const left = sh(`sleep 0; pgrep -fl '${path.basename(path.dirname(appDir))}/Milo.app/Contents' | cut -c1-200`);
  if (signIn) {
    const app = await _electron.launch({ executablePath: exe, env, timeout: 90_000 });
    const w2 = await app.firstWindow({ timeout: 60_000 });
    const jar = await app.evaluate(async ({ session }) => (await session.fromPartition("persist:milo-research").cookies.get({ domain: "d2l.school.example" })).map((k) => `${k.name}=${k.value}`));
    const local = await w2.evaluate(() => localStorage.getItem("quit-mark"));
    saved = ` | cookies kept: ${["kept", "visit"].map((k) => `${k} ${jar.includes(`${k}=${MARK}`) ? "yes" : "NO"}`).join(", ")}; localStorage ${local === MARK ? "yes" : "NO"}`;
    const gone2 = new Promise((r) => app.process().once("exit", r));
    app.process().kill("SIGKILL");
    await gone2;
    await sleep(1000);
  }
  console.log(`AB ${c.app} | ${c.how} ${c.wait}s ${c.fresh ? "fresh" : "warm"}${c.slow ? " SLOW VOICES" : ""}${c.kill !== undefined ? ` KILLED ${c.kill} ms after will-quit` : ""} | after will-quit ${over - will} ms | ${end || "ended"} | left behind: ${left.replace(/ .*/s, "") || "nothing"} | new crash reports: ${reports() - crashesBefore}${saved}`);
  const line = logOf(data).filter((e) => e.src !== "ipc" && !/^(prefs-get|kit:|lib:)/.test(e.ev)).map((e) => `${e.src}.${e.ev}@${Date.parse(`${day}${e.t}Z`) - asked}`).join(" ");
  console.log(`EARLY ${tag}: ${hung || /SIGKILL/.test(end) ? "HUNG" : "clean"} ended@${over}ms ${end} | asked@${asked - t0} shown@${shown} code@${code}`);
  console.log(`  box: ${line}`);
  console.log(`  stderr: ${said.replace(/\n/g, " / ").slice(0, 900)}`);
  fs.rmSync(data, { recursive: true, force: true });
  if (c.fresh) fs.rmSync(path.dirname(appDir), { recursive: true, force: true });
}

void (async () => {
  const stub = await startStub();
  const say = () => { const t = Date.now(); spawnSync("say", ["-v", "?"], { timeout: 25_000 }); return Date.now() - t; };
  console.log(`VOICES first ${say()} ms, again ${say()} ms`);
  console.log(sh(`ps -axo pid,user,command | grep -iE 'speech|voice|tts|asset|siri|accessib' | grep -v grep | cut -c1-160`));
  hold(true);
  console.log(`VOICES held ${say()} ms`);
  hold(false);
  console.log(`VOICES let go ${say()} ms`);
  const plan: Case[] = JSON.parse(fs.readFileSync("tests-e2e/quitEarly.json", "utf8"));
  for (const c of plan) await one(c, stub.url).catch((e) => console.log(`EARLY error ${JSON.stringify(c)}: ${String(e).slice(0, 500)}`));
  process.exit(0);
})();
