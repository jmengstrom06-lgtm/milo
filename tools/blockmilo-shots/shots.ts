// The black block Milo's render check: every moment, in 3D and flat, on a dark and a white screen, at the size he has
// on a student's screen, saved as 2x screenshots plus one contact sheet per background.
//   npx tsx tools/blockmilo-shots/shots.ts [out-dir]     (MILO_CHROMIUM=/path/to/chrome to pick a browser)
// Fails on a page error, a missing renderer, an empty picture or a figure cut off by the canvas edge. No network, no AI.
import { build } from "esbuild";
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const OUT = path.resolve(process.argv[2] || "test-results/blockmilo-shots");
const here = path.dirname(new URL(import.meta.url).pathname);
const SHOTS: [string, object, number][] = [
  ["rest", { moment: "rest" }, 2],
  ["sleep", { moment: "sleep" }, 2],
  ["listen", { moment: "listen", micLevel: 0.7 }, 2],
  ["think", { moment: "think" }, 2.2],
  ["work-start", { moment: "weave", progress: 0 }, 2],
  ["work-nearly-done", { moment: "weave", progress: 0.9 }, 2],
  ["read", { moment: "read" }, 2],
  ["talk", { moment: "resonance", speechLevel: 0.6 }, 2],
  ["needs-ok", { moment: "offering" }, 2],
  ["done-hop", { moment: "ink" }, 0.24],
  ["done", { moment: "ink", carry: true }, 2],
  ["mic-off", { moment: "eclipse" }, 2],
  ["leap-crouch", { moment: "dive", leap: { phase: "crouch", u: 1, dir: 1, height: 0.8 } }, 0.3],
  ["leap-air", { moment: "dive", leap: { phase: "air", u: 0.5, dir: 1, height: 0.95 } }, 0.5],
  ["walk", { moment: "dive", walk: 1 }, 0.9],
];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blockmilo-"));
  await build({ entryPoints: [path.join(here, "harness.ts")], bundle: true, outfile: path.join(dir, "harness.js"), format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error" });
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><meta charset="utf-8"><style>html,body{margin:0}#w{display:flex}#w>div{position:relative;width:300px;height:300px}</style><div id="w"><div id="3d"></div><div id="flat"></div></div><script src="harness.js"></script>`);
  const browser = await chromium.launch({ executablePath: process.env.MILO_CHROMIUM || undefined, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 600, height: 300 }, deviceScaleFactor: 2 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("file://" + path.join(dir, "index.html"));
  const kinds = await page.evaluate(() => (window as any).__bm.kinds());
  if (kinds.join() !== "webgl2,flat") throw new Error(`renderers: ${kinds}`);
  for (const [bg, color] of [["dark", "#15121c"], ["white", "#ffffff"]]) {
    await page.evaluate((c) => void (document.body.style.background = c), color);
    const made: string[] = [];
    for (const [name, input, secs] of SHOTS) {
      const lit = await page.evaluate(([i, s]) => (window as any).__bm.act(i, s), [input, secs] as const);
      for (const [k, n] of Object.entries(lit) as [string, number][]) if (!(n > 15000)) throw new Error(`${name} (${k}) drew almost nothing: ${n} pixels`);
      const file = path.join(OUT, `${name}-${bg}.png`);
      await page.screenshot({ path: file });
      made.push(file);
    }
    const sheet = await browser.newPage({ viewport: { width: 1840, height: 1000 }, deviceScaleFactor: 1 });
    await sheet.setContent(`<body style="margin:0;background:${color};color:${bg === "dark" ? "#fff" : "#000"};font:14px system-ui;display:grid;grid-template-columns:repeat(4,1fr)">${made.map((f) => `<figure style="margin:0;height:250px;overflow:hidden;position:relative"><img style="width:480px;margin-left:-20px" src="data:image/png;base64,${fs.readFileSync(f).toString("base64")}"><figcaption style="position:absolute;left:10px;top:8px">${path.basename(f, `-${bg}.png`)}</figcaption></figure>`).join("")}</body>`);
    await sheet.screenshot({ path: path.join(OUT, `sheet-${bg}.png`) });
    await sheet.close();
  }
  console.log("frame cost on this computer (no graphics card), ms:", await page.evaluate(() => (window as any).__bm.cost(60)));
  await browser.close();
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(`${SHOTS.length * 2} pictures in ${OUT}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
