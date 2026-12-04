// The new Milo's render check: bundle the harness page, open it in headless Chromium (WebGL2 through
// SwiftShader, so no GPU is needed), act out every moment on a dark and a white screen and save 2x screenshots.
//   npx tsx tools/newmilo-shots/shots.ts [out-dir]     (MILO_CHROMIUM=/path/to/chrome to pick a browser)
// Fails if the renderer is not WebGL2 or any moment draws an empty canvas. No network, no AI.
import { build } from "esbuild";
import { chromium, type Page } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const OUT = path.resolve(process.argv[2] || "test-results/newmilo-shots");
const here = path.dirname(new URL(import.meta.url).pathname);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "newmilo-"));
  await build({ entryPoints: [path.join(here, "harness.tsx")], bundle: true, outfile: path.join(dir, "harness.js"), format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error" });
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}</style></head><body><div id="root"></div><script src="harness.js"></script></body></html>`);
  // MILO_CHROMIUM: a Chromium to use when Playwright's own build isn't installed (e.g. /opt/pw-browsers/.../chrome)
  const browser = await chromium.launch({ executablePath: process.env.MILO_CHROMIUM || undefined, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 480, height: 340 }, deviceScaleFactor: 2 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("file://" + path.join(dir, "index.html"));
  await page.waitForFunction(() => !!(window as any).__nm?.renderer());
  const renderer = await page.evaluate(() => (window as any).__nm.renderer());
  const results: string[] = [];
  const nm = (fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any).__nm[f as string](...(a as unknown[])), [fn, args] as const);

  const shoot = async (name: string, theme: string) => {
    const lit = (await nm("probe")) as number;
    const file = path.join(OUT, `${name}-${theme}.png`);
    await page.screenshot({ path: file, clip: { x: 0, y: 0, width: 480, height: 340 } });
    results.push(`${name}-${theme}: ${lit} lit pixels`);
    if (!(lit > 800)) throw new Error(`${name} on ${theme} drew an empty canvas (${lit} pixels)`);
  };
  const act = async (page2: Page, theme: "dark" | "light") => {
    void page2;
    const set = (m: string) => nm("set", m, theme);
    await nm("place", 120);
    await nm("live", { micLevel: 0, stepsDone: 0, stepsTotal: 0 });
    for (const [m, ms] of [["rest", 1200], ["sleep", 1400], ["think", 1300], ["resonance", 900], ["offering", 1300], ["eclipse", 1300]] as const) {
      await set(m);
      await sleep(ms);
      await shoot(m, theme);
    }
    await nm("live", { micLevel: 0.75 });
    await set("listen");
    await sleep(1200);
    await shoot("listen", theme);
    await nm("live", { micLevel: 0 });
    await set("read");
    await sleep(1500);
    await shoot("read", theme);
    // the Weave: a stitch of light per finished step
    await nm("live", { stepsDone: 0, stepsTotal: 6 });
    await set("weave");
    await sleep(700);
    for (let i = 1; i <= 4; i++) {
      await nm("live", { stepsDone: i });
      await sleep(450);
    }
    await sleep(400);
    await shoot("weave-4-of-6", theme);
    // the Ink: draws, drops, one ripple, calm (the stitches flow into it)
    await set("ink");
    await sleep(300);
    await shoot("ink-1-drawing", theme);
    await sleep(470);
    await shoot("ink-2-ripple", theme);
    await sleep(1200);
    await shoot("ink-3-calm", theme);
    await nm("live", { stepsDone: 0, stepsTotal: 0 });
    // the Dive, frame by frame on a hand-stepped clock: settle, under (crest mid-travel), surfacing, resolved
    await set("rest");
    await nm("place", 0);
    await sleep(1000);
    await nm("manual", true);
    await nm("dive", 220);
    await nm("advance", 0.17);
    await shoot("dive-1-settle", theme);
    await nm("advance", 0.38);
    await shoot("dive-2-under", theme);
    await nm("advance", 0.22);
    await shoot("dive-3-surfacing", theme);
    await nm("advance", 1.6);
    await shoot("dive-4-resolved", theme);
    await nm("manual", false);
    await nm("place", 120);
  };
  for (const theme of ["dark", "light"] as const) await act(page, theme);
  // reduced motion: a cross-fade, no loop
  await page.emulateMedia({ reducedMotion: "reduce" });
  await nm("set", "rest", "dark");
  await sleep(800);
  await nm("set", "think", "dark");
  await sleep(150);
  await shoot("reduced-crossfade-mid", "dark");
  // close-ups at 4x: is every curve one smooth stroke (no flat stretches, no kinks, round tips)?
  const close = await browser.newPage({ viewport: { width: 480, height: 340 }, deviceScaleFactor: 4 });
  close.on("pageerror", (e) => errors.push(e.message));
  await close.goto("file://" + path.join(dir, "index.html"));
  await close.waitForFunction(() => !!(window as any).__nm?.renderer());
  for (const m of ["rest", "listen", "eclipse"]) {
    await close.evaluate((mo) => (window as any).__nm.set(mo, "dark"), m);
    await sleep(1400);
    const lit = (await close.evaluate(() => (window as any).__nm.probe())) as number;
    await close.screenshot({ path: path.join(OUT, `closeup-${m}-4x-dark.png`), clip: { x: 0, y: 0, width: 480, height: 340 } });
    results.push(`closeup-${m}-4x-dark: ${lit} lit pixels`);
    if (!(lit > 800)) throw new Error(`close-up ${m} drew an empty canvas`);
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "results.txt"), [`renderer: ${renderer}`, ...results, ...errors.map((e) => "ERROR " + e)].join("\n") + "\n");
  console.log(`renderer: ${renderer}\n${results.join("\n")}`);
  if (renderer !== "webgl2") throw new Error(`renderer was ${renderer}, not webgl2`);
  if (errors.length) throw new Error("page errors:\n" + errors.join("\n"));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
