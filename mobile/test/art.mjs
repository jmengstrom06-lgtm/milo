// Draws the phone's still pictures from the Mac app's own code (its sky, its Milo), so the two can never look different.
// Run: node mobile/test/art.mjs   (needs the repo's esbuild and playwright-core, and Chrome)
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const root = path.join(import.meta.dirname, "../.."), req = createRequire(path.join(root, "package.json"));
const esbuild = req("esbuild"), { chromium } = req("playwright-core");
const out = path.join(root, "mobile/assets/look"), icons = path.join(root, "mobile/assets/images"), r = path.join(root, "src/renderer");
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(icons, { recursive: true });
const { outputFiles } = await esbuild.build({
  stdin: { resolveDir: root, loader: "ts", contents: `
    import { createSea } from "${r}/home/base/sea"; import nebula from "${r}/assets/sky/nebula.webp?inline"; import { seaWords } from "${r}/home/base/data";
    import { createFigure } from "${r}/blockmilo/figure"; import { BlockMotion } from "${r}/blockmilo/pose";
    Object.assign(window, { nebula, createSea, seaWords, createFigure, BlockMotion });` },
  bundle: true, write: false, format: "iife", loader: { ".webp": "dataurl" }, plugins: [{ name: "inline", setup(b) { b.onResolve({ filter: /\?inline$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.replace("?inline", "")) })); } }], logLevel: "error",
});
const font = fs.readFileSync(path.join(r, "assets/instrument-sans.woff2")).toString("base64");
const b = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"] });
const p = await b.newPage({ viewport: { width: 1100, height: 1500 }, deviceScaleFactor: 1 });
p.on("console", (m) => m.type() === "error" && console.log(m.text()));
await p.setContent(`<style>@font-face{font-family:"Instrument Sans";src:url(data:font/woff2;base64,${font});font-weight:400 700}</style><p style="font:500 18px 'Instrument Sans'">x</p>`);
await p.addScriptTag({ content: outputFiles[0].text });
const save = (name, url) => fs.writeFileSync(path.join(out, name), Buffer.from(url.split(",")[1], "base64"));

// ---- the sky and the water: 440 wide, his line at 880, 1560 high (src/ui/Milo.tsx knows these numbers). The top 320 are the sky
// under them upside down, for a phone where he stands low. The nebula is a picture of its own: it stays in the top corner.
const sky = await p.evaluate(async () => {
  await document.fonts.load('500 18px "Instrument Sans"');
  const W = 440, H = 1240, LINE = 560, D = 2.5, shots = {};
  for (const [name, glow] of [["sky", 1.05]]) {
    const c = document.createElement("canvas"), real = c.getContext.bind(c);
    c.getContext = (k, o) => real(k, { ...o, preserveDrawingBuffer: true });
    Object.defineProperty(window, "devicePixelRatio", { value: D, configurable: true });
    const sea = window.createSea(c);
    sea.words(window.seaWords({ classes: [], due: [] }));
    sea.resize(W, H);
    c.width = W * D; c.height = H * D;
    const gl = real("webgl2"); gl.viewport(0, 0, c.width, c.height);
    const f = { sky: 1, nebula: null, t: 20, horizon: LINE, x: W / 2, glow, dim: 0, ripple: 0, mouse: { x: -999, y: -999 }, dt: 0.05 };
    for (let i = 0; i < 80; i++) { sea.draw(f); await new Promise((r) => setTimeout(r, 15)); }
    const UP = 320 * D, o = document.createElement("canvas"), x = o.getContext("2d");
    o.width = c.width; o.height = c.height + UP;
    x.save(); x.translate(0, UP); x.scale(1, -1); x.drawImage(c, 0, 0, c.width, UP, 0, 0, c.width, UP); x.restore();
    x.drawImage(c, 0, UP);
    shots[name] = o.toDataURL("image/webp", 0.86);
  }
  const im = new Image(); im.src = nebula; await im.decode();
  const n = document.createElement("canvas"), y = n.getContext("2d"), w = im.width / 2;
  n.width = 900; n.height = Math.round((900 * im.height) / w);
  y.drawImage(im, 0, 0, w, im.height, 0, 0, n.width, n.height);
  const px = y.getImageData(0, 0, n.width, n.height), v = px.data;
  for (let i = 0; i < v.length; i += 4) { const a = Math.max(v[i], v[i + 1], v[i + 2], 1); v[i] = (v[i] * 255) / a; v[i + 1] = (v[i + 1] * 255) / a; v[i + 2] = (v[i + 2] * 255) / a; v[i + 3] = a; }
  y.putImageData(px, 0, 0);
  shots.nebula = n.toDataURL("image/webp", 0.88);
  return shots;
});
for (const [k, v] of Object.entries(sky)) save(`${k}.webp`, v);

// ---- Milo: one picture for each small moment, with his reflection under his feet
const milo = await p.evaluate(async () => {
  const U = 138, W = 4.4 * U, UP = 3.4 * U, DOWN = 1.0 * U, H = UP + DOWN, shots = {};
  const c = document.createElement("canvas"), fig = window.createFigure(c);
  fig.resize(W, UP, 1);
  const shoot = (name, input, tweak = {}) => {
    const m = new window.BlockMotion(input.moment, () => 0.9), pose = { ...m.update(0.016, { ...input, reduced: true }), ...tweak };
    fig.draw(pose, { ox: W / 2, oy: UP - 4, unit: U });
    const o = document.createElement("canvas"); o.width = W; o.height = H;
    const x = o.getContext("2d");
    const r = document.createElement("canvas"); r.width = W; r.height = DOWN;
    const y = r.getContext("2d");
    y.translate(0, UP - 26); y.scale(1, -1); y.drawImage(c, 0, 0); y.setTransform(1, 0, 0, 1, 0, 0);
    const g = y.createLinearGradient(0, 0, 0, DOWN); g.addColorStop(0, "rgba(0,0,0,.36)"); g.addColorStop(1, "rgba(0,0,0,0)");
    y.globalCompositeOperation = "destination-in"; y.fillStyle = g; y.fillRect(0, 0, W, DOWN);
    x.drawImage(r, 0, UP - 4);
    fig.draw(pose, { ox: W / 2, oy: UP - 4, unit: U });
    x.drawImage(c, 0, 0);
    shots[name] = o.toDataURL("image/webp", 0.92);
  };
  const down = { x: -0.05, y: -0.75 };
  shoot("rest", { moment: "rest" });
  shoot("up", { moment: "rest", attend: true, look: { x: 0, y: 0 } });
  shoot("read", { moment: "rest", attend: true, look: down }, { nod: 0.1 });
  shoot("work1", { moment: "weave", look: down, progress: 0.4 }, { typeL: 1, typeR: 0 });
  shoot("work2", { moment: "weave", look: { x: 0.2, y: -0.75 }, progress: 0.4 }, { typeL: 0, typeR: 1 });
  shoot("done", { moment: "ink" });
  shoot("listen", { moment: "listen", look: { x: 0, y: 0 } });
  shoot("talk", { moment: "resonance", look: { x: 0, y: 0 }, speechLevel: 0.6 });
  shoot("sleep", { moment: "sleep" });
  return shots;
});
for (const [k, v] of Object.entries(milo)) save(`milo-${k}.webp`, v);

// ---- the app's icon, and the picture while it opens: the same Milo, close up, his light behind him
const big = await p.evaluate(() => {
  const S = 1024, c = document.createElement("canvas"), fig = window.createFigure(c), shots = {};
  fig.resize(S, S, 1);
  const put = (name, U, oy, back) => {
    const m = new window.BlockMotion("rest", () => 0.9), pose = { ...m.update(0.016, { moment: "rest", attend: true, look: { x: 0, y: 0 }, reduced: true }), yaw: -0.3, glow: 1.05 };
    const o = document.createElement("canvas"); o.width = o.height = S;
    const x = o.getContext("2d");
    if (back) {
      x.fillStyle = "#0a0714"; x.fillRect(0, 0, S, S);
      const g = x.createRadialGradient(600, 380, 40, 540, 520, 720);
      g.addColorStop(0, "#8f5cff"); g.addColorStop(0.35, "#5a2bcb"); g.addColorStop(0.75, "#28145f"); g.addColorStop(1, "#130a2c");
      x.fillStyle = g; x.fillRect(0, 0, S, oy);
      const w = x.createLinearGradient(0, oy, 0, S); w.addColorStop(0, "#3a2080"); w.addColorStop(1, "#0b0716");
      x.fillStyle = w; x.fillRect(0, oy, S, S - oy);
      const h = x.createLinearGradient(0, 0, S, 0); h.addColorStop(0, "rgba(205,182,255,.15)"); h.addColorStop(0.5, "#fff"); h.addColorStop(1, "rgba(205,182,255,.15)");
      x.fillStyle = h; x.fillRect(0, oy - 3, S, 6);
    }
    fig.draw(pose, { ox: S / 2 + (back ? -2 : 0), oy, unit: U });
    x.drawImage(c, 0, 0);
    shots[name] = o.toDataURL("image/png");
  };
  put("icon", 312, 786, true);
  put("splash", 250, 720, false);
  return shots;
});
for (const [k, v] of Object.entries(big)) {
  const q = await b.newPage({ viewport: { width: 1024, height: 1024 } });
  await q.setContent(`<style>body{margin:0;background:transparent}img{display:block}</style><img src="${v}">`);
  await q.screenshot({ path: path.join(icons, `${k}.png`), omitBackground: k !== "icon" });
  if (k === "icon") (await q.setViewportSize({ width: 96, height: 96 }), await q.addStyleTag({ content: "img{width:96px;border-radius:22px}" }), await q.screenshot({ path: path.join(icons, "favicon.png"), omitBackground: true }));
  await q.close();
}
await b.close();
console.log(execFileSync("ls", ["-la", out, icons]).toString());
