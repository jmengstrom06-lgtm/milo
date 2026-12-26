// Draws the Horizon (seaShader.ts) and the words in its water. One canvas behind everything on Home base.
import type { SeaWord } from "./data";
import { SEA_FRAG, SEA_VERT } from "./seaShader";

const TW = 4096;
const ROWS = 64;
const RH = 32;
const FONT = '500 18px "Instrument Sans", system-ui, sans-serif';
export type SeaFrame = { t: number; horizon: number; x: number; glow: number; dim: number; ripple: number; mouse: { x: number; y: number }; dt: number };
export type Sea = { resize(w: number, h: number): void; words(list: SeaWord[]): void; light(k: string | null): void; draw(f: SeaFrame): void; busy(): boolean; dispose(): void };

/** null = no WebGL2 here: the page keeps its plain dark background */
export function createSea(canvas: HTMLCanvasElement): Sea | null {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return null;
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, SEA_VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, SEA_FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const at = new Map<string, WebGLUniformLocation | null>();
  const u = (k: string) => (at.has(k) ? at.get(k)! : (at.set(k, gl.getUniformLocation(prog, k)), at.get(k)!));

  // the words, laid out once on a wide sheet; `lit` ones shine
  const sheet = document.createElement("canvas");
  sheet.width = TW;
  sheet.height = ROWS * RH;
  const c = sheet.getContext("2d")!;
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  let laid: { w: SeaWord; x: number; y: number; ink: number }[] = [];
  let key: string | null = null;
  let mix = 1;
  let cur = 0;
  const tex = [gl.createTexture()!, gl.createTexture()!];
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  tex.forEach((t, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  });
  const ink = () => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, TW, sheet.height);
    c.font = FONT;
    for (const e of laid) {
      c.fillStyle = `rgb(${e.ink},${key !== null && e.w.k === key ? 255 : 0},0)`;
      c.fillText(e.w.t, e.x, e.y);
    }
    cur ^= 1;
    gl.activeTexture(gl.TEXTURE0 + cur);
    gl.bindTexture(gl.TEXTURE_2D, tex[cur]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, sheet);
    gl.generateMipmap(gl.TEXTURE_2D);
    mix = 0;
  };
  const lay = (list: SeaWord[]) => {
    laid = [];
    if (!list.length) return;
    c.font = FONT;
    seed = 7;
    let bag: SeaWord[] = [];
    for (let r = 0; r < ROWS; r++) {
      const row: { w: SeaWord; wide: number }[] = [];
      let total = 0;
      for (;;) {
        if (!bag.length) bag = list.map((w) => ({ w, r: rand() })).sort((a, b) => a.r - b.r).map((x) => x.w);
        const w = bag[bag.length - 1];
        const wide = c.measureText(w.t).width;
        if (total + wide + 24 * (row.length + 1) > TW || row.length > 60) break;
        bag.pop();
        row.push({ w, wide });
        total += wide;
      }
      const gap = (TW - total) / Math.max(1, row.length);
      let x = gap / 2;
      for (const e of row) {
        laid.push({ w: e.w, x, y: r * RH + 22, ink: [150, 185, 185, 225, 255][(rand() * 5) | 0] });
        x += e.wide + gap;
      }
    }
  };
  gl.uniform1i(u("A"), 0);
  gl.uniform1i(u("B"), 1);
  seed = 11;
  const waves: number[] = [];
  for (let i = 0; i < 14; i++) {
    const k = 2.2 * Math.pow(1.28, i * 1.05) * (0.85 + 0.3 * rand());
    const th = Math.PI / 2 + (rand() - 0.5) * 1.7;
    waves.push(k * Math.cos(th), k * Math.sin(th), 0.0145 / Math.pow(k, 1.02), 6.283 * rand());
  }
  gl.uniform4fv(u("W"), waves);
  let W = 1;
  let D = 1;
  let lightIn = 0;
  return {
    resize(w, h) {
      W = Math.max(1, w);
      D = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(3e6 / Math.max(1, w * h))); // never more than 3 million pixels a frame
      canvas.width = Math.max(1, Math.round(w * D));
      canvas.height = Math.max(1, Math.round(h * D));
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    words(list) {
      lay(list);
      ink();
    },
    light(k) {
      if (k === key) return;
      key = k;
      window.clearTimeout(lightIn); // sliding along the tools doesn't redraw for each one
      lightIn = window.setTimeout(ink, 110);
    },
    draw(f) {
      mix = Math.min(1, mix + f.dt * 2.2);
      gl.uniform2f(u("uR"), canvas.width, canvas.height);
      gl.uniform2f(u("uM"), f.mouse.x, f.mouse.y);
      const set: [string, number][] = [["uD", canvas.width / W], ["uT", f.t], ["uH", f.horizon], ["uX", f.x], ["uG", f.glow], ["uDim", f.dim], ["uV", f.ripple], ["uMix", cur ? mix : 1 - mix]];
      for (const [k, v] of set) gl.uniform1f(u(k), v);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    busy: () => mix < 1,
    dispose() {
      window.clearTimeout(lightIn);
      tex.forEach((t) => gl.deleteTexture(t));
      gl.deleteProgram(prog);
    },
  };
}
