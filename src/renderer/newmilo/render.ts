// Draws one frame of the new Milo. WebGL2 at full Retina resolution: the line is a ribbon with analytic
// edge anti-aliasing (razor sharp at any size), the rim light is worked out per pixel from the line's
// up-facing edge and its distance to the orb, light is added up in linear colour, bloomed at half size,
// tone mapped and dithered so gradients never band. A Canvas2D version stands in when WebGL2 is missing.
import { LINE_HALF, N, normalAt, taper, type V } from "./geometry";
import type { Frame, LineDraw, Sprite } from "./motion";

export type Theme = "dark" | "light";
export type View = { /** where local (0,0) is, in canvas CSS px */ ox: number; oy: number; theme: Theme };
export interface MiloRenderer {
  kind: "webgl2" | "canvas2d";
  draw(f: Frame, view: View): void;
  /** Draw this frame and count the pixels that are not see-through (smoke tests and the render check). */
  probe(f: Frame, view: View): number;
  resize(cssW: number, cssH: number, dpr: number): void;
  dispose(): void;
  lost(): boolean;
}

// ---- colours (linear) ----
type C3 = [number, number, number];
const mix3 = (a: C3, b: C3, f: number): C3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
const ORB = {
  dark: { hot: [1, 0.96, 0.9] as C3, mid: [0.62, 0.45, 1] as C3, halo: [0.4, 0.24, 1] as C3 },
  light: { hot: [1, 0.95, 0.9] as C3, mid: [0.34, 0.16, 0.9] as C3, halo: [0.18, 0.05, 0.62] as C3 },
  amber: { hot: [1, 0.9, 0.7] as C3, mid: [1, 0.52, 0.16] as C3, halo: [1, 0.34, 0.06] as C3 },
  ember: { hot: [0.95, 0.42, 0.18] as C3, mid: [0.6, 0.16, 0.06] as C3, halo: [0.32, 0.1, 0.28] as C3 },
};
export function orbColors(f: Frame["orb"], theme: Theme) {
  const base = ORB[theme];
  let hot = mix3(base.hot, ORB.amber.hot, f.warmth * (1 - f.ember));
  let mid = mix3(base.mid, ORB.amber.mid, f.warmth * (1 - f.ember));
  let halo = mix3(base.halo, ORB.amber.halo, f.warmth * (1 - f.ember));
  hot = mix3(hot, ORB.ember.hot, f.ember);
  mid = mix3(mid, ORB.ember.mid, f.ember);
  halo = mix3(halo, ORB.ember.halo, f.ember);
  return { hot, mid, halo };
}
const SPRITE_COLOR: Record<Sprite["kind"], { dark: C3; light: C3 }> = {
  trail: { dark: [0.55, 0.42, 1], light: [0.26, 0.1, 0.8] },
  dust: { dark: [1, 0.9, 0.82], light: [0.36, 0.18, 0.85] },
  stitch: { dark: [1, 0.97, 0.9], light: [0.45, 0.25, 0.95] },
  reflect: { dark: [1, 0.78, 0.5], light: [0.9, 0.55, 0.2] },
};

// ---- shaders ----
const EDGE = `
uniform vec2 uRes; uniform float uDpr;
float edgeFade(){ vec2 p = gl_FragCoord.xy; vec2 e = min(p, uRes - p); return smoothstep(0.0, 22.0*uDpr, min(e.x, e.y)); }`;

const RIBBON_VS = `#version 300 es
layout(location=0) in vec2 aPos; layout(location=1) in float aAcross; layout(location=2) in float aHw;
layout(location=3) in vec2 aN; layout(location=4) in float aS; layout(location=5) in float aA;
uniform vec2 uRes;
out float vAcross; out float vHw; out vec2 vN; out float vS; out float vA;
void main(){ vAcross=aAcross; vHw=aHw; vN=aN; vS=aS; vA=aA; gl_Position=vec4(aPos/uRes*2.0-1.0,0.0,1.0); }`;

const RIBBON_FS = `#version 300 es
precision highp float;
in float vAcross; in float vHw; in vec2 vN; in float vS; in float vA;
uniform int uMode; uniform float uAlpha; uniform float uGlow;
uniform vec2 uOrb; uniform float uRimGain; uniform float uRimSigma; uniform float uCorona; uniform float uRimBase;
uniform vec4 uRipple; uniform float uLen;
${EDGE}
out vec4 o;
void main(){
  vec2 nrm = normalize(vN); // per pixel: the edge and its light follow the curve, not the segments
  float d = abs(vAcross);
  float a = vA * uAlpha * edgeFade();
  float cov = clamp(vHw - d + 0.5, 0.0, 1.0) * clamp(vHw * 1.6, 0.0, 1.0);
  if (uMode == 0) { // the faint glow behind the line (dark screens)
    float g = exp(-pow(max(0.0, d - vHw) / (4.5 * uDpr), 2.0));
    float ends = smoothstep(0.0, 22.0, vS) * smoothstep(0.0, 22.0, uLen - vS);
    float al = g * 0.12 * uGlow * a * ends;
    o = vec4(vec3(0.62, 0.48, 1.0) * al, al); return;
  }
  if (uMode == 1) { float al = cov * a; o = vec4(vec3(0.012, 0.008, 0.02) * al, al); return; }
  // rim light: a thin band just inside the up-facing edge
  float bw = 1.1 * uDpr;
  float b1 = clamp(1.0 - (vHw - vAcross) / bw, 0.0, 1.0) * smoothstep(0.05, 0.55, -nrm.y);
  float b2 = clamp(1.0 - (vHw + vAcross) / bw, 0.0, 1.0) * smoothstep(0.05, 0.55, nrm.y);
  float rim = max(b1, b2) * cov;
  float dist = length(gl_FragCoord.xy - uOrb) / uDpr;
  float near = exp(-dist * dist / (uRimSigma * uRimSigma));
  // the corona (mic off): on the edge that faces away from him, all along the lid
  vec2 away = gl_FragCoord.xy - uOrb; away.y = -away.y; away /= max(length(away), 1e-3);
  float out1 = smoothstep(0.0, 0.35, dot(nrm, away));
  float out2 = smoothstep(0.0, 0.35, -dot(nrm, away));
  float corona = max(clamp(1.0 - (vHw - vAcross) / bw, 0.0, 1.0) * out1, clamp(1.0 - (vHw + vAcross) / bw, 0.0, 1.0) * out2) * cov;
  float I = rim * (uRimBase + uRimGain * near * 1.7) + corona * uCorona * 0.85;
  float rr = abs(abs(vS - uRipple.x) - uRipple.y);
  I += exp(-rr * rr / 36.0) * uRipple.z * (rim * 1.6 + cov * 0.35);
  vec3 col = mix(vec3(1.0), vec3(1.0, 0.84, 0.62), near * 0.6 * (1.0 - uCorona));
  o = vec4(col * I * a, 0.0);
}`;

const QUAD_VS = `#version 300 es
layout(location=0) in vec2 aC; layout(location=1) in vec2 aR; layout(location=2) in vec4 aCol;
uniform vec2 uRes; uniform float uExt;
out vec2 vUv; out vec4 vCol;
void main(){
  vec2 q = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  vUv = q * uExt; vCol = aCol;
  gl_Position = vec4((aC + q * aR * uExt) / uRes * 2.0 - 1.0, 0.0, 1.0);
}`;
const SPRITE_FS = `#version 300 es
precision highp float;
in vec2 vUv; in vec4 vCol; out vec4 o;
void main(){ float r2 = dot(vUv, vUv); float g = exp(-r2 * 1.6) * (1.0 - smoothstep(6.0, 9.0, r2)); o = vec4(vCol.rgb * vCol.a * g, 0.0); }`;
const ORB_FS = `#version 300 es
precision highp float;
in vec2 vUv; in vec4 vCol; out vec4 o;
uniform vec3 uHot; uniform vec3 uMid; uniform vec3 uHalo; uniform float uBright;
void main(){
  float rho = length(vUv);
  float core = exp(-rho * rho * 4.2);
  float mid = exp(-rho * rho * 0.75);
  float halo = exp(-rho * 1.0) * (1.0 - smoothstep(3.6, 6.0, rho));
  vec3 c = uHot * core * 2.4 + mix(uHot, uMid, smoothstep(0.15, 1.3, rho)) * mid * 0.85 + uHalo * halo * 0.42;
  o = vec4(c * uBright * vCol.a, 0.0);
}`;
const FULL_VS = `#version 300 es
out vec2 vUv;
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const COPY_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uT; out vec4 o; void main(){ o = texture(uT, vUv); }`;
const BLUR_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uT; uniform vec2 uStep; out vec4 o;
void main(){
  vec4 s = texture(uT, vUv) * 0.2270270270;
  s += (texture(uT, vUv + uStep * 1.3846153846) + texture(uT, vUv - uStep * 1.3846153846)) * 0.3162162162;
  s += (texture(uT, vUv + uStep * 3.2307692308) + texture(uT, vUv - uStep * 3.2307692308)) * 0.0702702703;
  o = s;
}`;
const COMPOSITE_FS = `#version 300 es
precision highp float; in vec2 vUv;
uniform sampler2D uLight; uniform sampler2D uBloom; uniform float uExposure; uniform float uBloomK; uniform float uAlphaK;
${EDGE}
out vec4 o;
float bayer(vec2 p){ ivec2 i = ivec2(mod(p, 4.0)); int b[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return (float(b[i.y * 4 + i.x]) + 0.5) / 16.0; }
void main(){
  vec3 L = texture(uLight, vUv).rgb + texture(uBloom, vUv).rgb * uBloomK;
  vec3 T = 1.0 - exp(-L * uExposure);
  vec3 S = pow(T, vec3(1.0 / 2.2)) + (bayer(gl_FragCoord.xy) - 0.5) / 255.0;
  S = clamp(S, 0.0, 1.0);
  float a = clamp(max(S.r, max(S.g, S.b)) * uAlphaK, 0.0, 1.0);
  S = min(S, vec3(a));
  float e = edgeFade();
  o = vec4(S * e, a * e);
}`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("shader: " + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("program: " + gl.getProgramInfoLog(p));
  return p;
}

type Target = { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number };
const STRIDE = 8; // pos2 across hw n2 s alpha
const MAX_SPRITES = 600;

/** The ribbon's side direction at point i: a miter between the two segments, so a real corner (the check's V)
 *  stays a sharp point and the ribbon never folds over itself into spikes. `s` stretches the miter (capped). */
function miterAt(P: V[], i: number): { x: number; y: number; s: number } {
  const seg = (a: V, b: V): V | null => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    return l > 1e-6 ? { x: -(b.y - a.y) / l, y: (b.x - a.x) / l } : null;
  };
  const a = i > 0 ? seg(P[i - 1], P[i]) : null;
  const b = i < P.length - 1 ? seg(P[i], P[i + 1]) : null;
  if (!a || !b) {
    const n = a ?? b ?? normalAt(P, i);
    return { x: n.x, y: n.y, s: 1 };
  }
  const mx = a.x + b.x;
  const my = a.y + b.y;
  const ml = Math.hypot(mx, my);
  if (ml < 1e-3) return { x: a.x, y: a.y, s: 1 }; // the line turns right back on itself
  const m = { x: mx / ml, y: my / ml };
  return { x: m.x, y: m.y, s: Math.min(2.5, 1 / Math.max(0.4, m.x * a.x + m.y * a.y)) };
}
/** A softened copy of the line for the glow behind it: a sharp corner (the check's V) can't fold the wide glow
 *  ribbon into spikes. The glow is soft anyway, so the rounder path doesn't show. */
function softLine(line: LineDraw): LineDraw {
  let P = line.P;
  for (let pass = 0; pass < 80; pass++) P = P.map((p, i) => (i === 0 || i === P.length - 1 ? p : { x: (P[i - 1].x + 2 * p.x + P[i + 1].x) / 4, y: (P[i - 1].y + 2 * p.y + P[i + 1].y) / 4 }));
  return { ...line, P };
}
/** The line's length (for fading the glow out toward its ends). */
const lengthOf = (P: V[]) => P.reduce((s, p, i) => (i ? s + Math.hypot(p.x - P[i - 1].x, p.y - P[i - 1].y) : 0), 0);

/** Ribbon vertices (device px, GL y up) for one line. */
export function ribbon(out: Float32Array, line: LineDraw, ox: number, oy: number, dpr: number, hDev: number, pad: number, alphaK: number, clampInner = false): number {
  const P = line.P;
  let s = 0;
  for (let i = 0; i < N; i++) {
    if (i > 0) s += Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y);
    const n = miterAt(P, i);
    const hw = LINE_HALF * taper(i) * line.width * dpr;
    const e = hw + pad;
    const em = e * n.s;
    // the wide glow: on the inside of a bend, never reach past the bend's centre (it would fold over and
    // poke out the far side as spikes)
    let inPlus = em;
    let inMinus = em;
    if (clampInner && i > 0 && i < N - 1) {
      const A = P[i - 1];
      const B = P[i];
      const C = P[i + 1];
      const cross = (B.x - A.x) * (C.y - B.y) - (B.y - A.y) * (C.x - B.x);
      const ab = Math.hypot(B.x - A.x, B.y - A.y);
      const bc = Math.hypot(C.x - B.x, C.y - B.y);
      const ca = Math.hypot(A.x - C.x, A.y - C.y);
      const R = Math.abs(cross) > 1e-9 ? ((ab * bc * ca) / (2 * Math.abs(cross))) * dpr : Infinity;
      // the side the line turns toward is the inside: + side when the turn agrees with the normal
      const turn = Math.sign(n.x * (B.x - (A.x + C.x) / 2) + n.y * (B.y - (A.y + C.y) / 2)); // + side bulges out: > 0
      if (turn < 0) inPlus = Math.min(em, 0.9 * R);
      else if (turn > 0) inMinus = Math.min(em, 0.9 * R);
    }
    const px = (P[i].x + ox) * dpr;
    const py = (P[i].y + oy) * dpr;
    const a = (line.alpha[i] ?? 1) * alphaK;
    for (let side = 0; side < 2; side++) {
      const sg = side ? -1 : 1;
      const o = (i * 2 + side) * STRIDE;
      const reach = sg > 0 ? inPlus : inMinus;
      out[o] = px + n.x * reach * sg;
      out[o + 1] = hDev - (py + n.y * reach * sg);
      out[o + 2] = e * sg;
      out[o + 3] = hw;
      out[o + 4] = n.x;
      out[o + 5] = n.y;
      out[o + 6] = s;
      out[o + 7] = a;
    }
  }
  return N * 2;
}

export function createWebGL(canvas: HTMLCanvasElement): MiloRenderer | null {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: "low-power" }) as WebGL2RenderingContext | null;
  if (!gl) return null;
  let isLost = false;
  const onLost = (e: Event) => {
    e.preventDefault();
    isLost = true;
  };
  canvas.addEventListener("webglcontextlost", onLost);
  const float = !!gl.getExtension("EXT_color_buffer_float");
  gl.getExtension("OES_texture_float_linear");
  let progs: Record<string, WebGLProgram>;
  try {
    progs = {
      ribbon: compile(gl, RIBBON_VS, RIBBON_FS),
      sprite: compile(gl, QUAD_VS, SPRITE_FS),
      orb: compile(gl, QUAD_VS, ORB_FS),
      copy: compile(gl, FULL_VS, COPY_FS),
      blur: compile(gl, FULL_VS, BLUR_FS),
      comp: compile(gl, FULL_VS, COMPOSITE_FS),
    };
  } catch {
    return null;
  }
  const loc = new Map<string, WebGLUniformLocation | null>();
  const u = (p: string, name: string) => {
    const k = p + ":" + name;
    if (!loc.has(k)) loc.set(k, gl.getUniformLocation(progs[p], name));
    return loc.get(k)!;
  };

  // buffers
  const ribbonData = new Float32Array(N * 2 * STRIDE);
  const ribbonVao = gl.createVertexArray()!;
  const ribbonBuf = gl.createBuffer()!;
  gl.bindVertexArray(ribbonVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, ribbonBuf);
  gl.bufferData(gl.ARRAY_BUFFER, ribbonData.byteLength, gl.DYNAMIC_DRAW);
  const sizes = [2, 1, 1, 2, 1, 1];
  let off = 0;
  sizes.forEach((sz, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, sz, gl.FLOAT, false, STRIDE * 4, off * 4);
    off += sz;
  });
  const quadData = new Float32Array(MAX_SPRITES * 8);
  const quadVao = gl.createVertexArray()!;
  const quadBuf = gl.createBuffer()!;
  gl.bindVertexArray(quadVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, quadData.byteLength, gl.DYNAMIC_DRAW);
  [2, 2, 4].reduce((o2, sz, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, sz, gl.FLOAT, false, 8 * 4, o2 * 4);
    gl.vertexAttribDivisor(i, 1);
    return o2 + sz;
  }, 0);
  const emptyVao = gl.createVertexArray()!;
  gl.bindVertexArray(null);

  let W = 1;
  let H = 1;
  let dpr = 1;
  let light: Target | null = null;
  let bloomA: Target | null = null;
  let bloomB: Target | null = null;
  const target = (w: number, h: number): Target => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, float ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w, h };
  };
  const free = (t: Target | null) => {
    if (!t) return;
    gl.deleteFramebuffer(t.fb);
    gl.deleteTexture(t.tex);
  };

  const drawRibbon = (line: LineDraw, view: View, mode: number, alphaK: number, f: Frame) => {
    const pad = mode === 0 ? 8 * dpr : 1.5;
    const n = ribbon(ribbonData, mode === 0 ? softLine(line) : line, view.ox, view.oy, dpr, H, pad, 1, mode === 0);
    gl.useProgram(progs.ribbon);
    gl.uniform2f(u("ribbon", "uRes"), W, H);
    gl.uniform1f(u("ribbon", "uDpr"), dpr);
    gl.uniform1i(u("ribbon", "uMode"), mode);
    gl.uniform1f(u("ribbon", "uAlpha"), alphaK);
    gl.uniform1f(u("ribbon", "uGlow"), f.glowBehind);
    gl.uniform2f(u("ribbon", "uOrb"), (f.orb.x + view.ox) * dpr, H - (f.orb.y + view.oy) * dpr);
    gl.uniform1f(u("ribbon", "uRimGain"), f.rim.gain * f.orb.alpha);
    gl.uniform1f(u("ribbon", "uRimSigma"), Math.max(4, f.rim.sigma));
    gl.uniform1f(u("ribbon", "uCorona"), f.rim.corona);
    gl.uniform1f(u("ribbon", "uRimBase"), view.theme === "dark" ? 0.02 : 0);
    gl.uniform1f(u("ribbon", "uLen"), lengthOf(line.P));
    gl.uniform4f(u("ribbon", "uRipple"), f.ripple?.s0 ?? 0, f.ripple?.r ?? 0, f.ripple?.a ?? 0, 0);
    gl.bindVertexArray(ribbonVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, ribbonBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, ribbonData);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, n);
  };

  const pass = (prog: string, dst: Target | null, src: Target, setup: () => void) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst?.fb ?? null);
    gl.viewport(0, 0, dst?.w ?? W, dst?.h ?? H);
    gl.useProgram(progs[prog]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(u(prog, prog === "comp" ? "uLight" : "uT"), 0);
    setup();
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const render = (f: Frame, view: View) => {
    if (isLost || gl.isContextLost() || !light || !bloomA || !bloomB) return;
    const dark = view.theme === "dark";
    // 1. light, added up in linear colour
    gl.bindFramebuffer(gl.FRAMEBUFFER, light.fb);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (f.ghost) drawRibbon(f.ghost, view, 2, f.ghost.a, f);
    drawRibbon(f.line, view, 2, 1, f);
    // sprites: trail, dust, stitches, the warm reflection
    const sp = f.sprites.slice(0, MAX_SPRITES);
    if (sp.length) {
      sp.forEach((s, i) => {
        const c = SPRITE_COLOR[s.kind][view.theme];
        const o = i * 8;
        quadData[o] = (s.x + view.ox) * dpr;
        quadData[o + 1] = H - (s.y + view.oy) * dpr;
        quadData[o + 2] = s.r * dpr * 0.5;
        quadData[o + 3] = (s.ry ?? s.r) * dpr * 0.5;
        quadData[o + 4] = c[0];
        quadData[o + 5] = c[1];
        quadData[o + 6] = c[2];
        quadData[o + 7] = Math.max(0, s.a) * (dark ? 1 : s.kind === "reflect" ? 0.45 : 1.3); // warm light on white turns muddy: keep it faint
      });
      gl.useProgram(progs.sprite);
      gl.uniform2f(u("sprite", "uRes"), W, H);
      gl.uniform1f(u("sprite", "uExt"), 3);
      gl.bindVertexArray(quadVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, quadData, 0, sp.length * 8);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, sp.length);
    }
    // the orb
    const col = orbColors(f.orb, view.theme);
    const R = 9 * f.orb.scale * dpr;
    quadData.set([(f.orb.x + view.ox) * dpr, H - (f.orb.y + view.oy) * dpr, R, R, 1, 1, 1, Math.max(0, f.orb.alpha)], 0);
    gl.useProgram(progs.orb);
    gl.uniform2f(u("orb", "uRes"), W, H);
    gl.uniform1f(u("orb", "uExt"), 6);
    gl.uniform3fv(u("orb", "uHot"), col.hot);
    gl.uniform3fv(u("orb", "uMid"), col.mid);
    gl.uniform3fv(u("orb", "uHalo"), col.halo);
    gl.uniform1f(u("orb", "uBright"), f.orb.bright * (dark ? 1 : 1.25));
    gl.bindVertexArray(quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, quadData, 0, 8);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
    gl.disable(gl.BLEND);

    // 2. cheap bloom: half size, two separable passes
    pass("copy", bloomA, light, () => {});
    pass("blur", bloomB, bloomA, () => gl.uniform2f(u("blur", "uStep"), 1 / bloomA!.w, 0));
    pass("blur", bloomA, bloomB, () => gl.uniform2f(u("blur", "uStep"), 0, 1 / bloomB!.h));

    // 3. on screen: the line's body, then the light over it
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (dark) {
      if (f.ghost) drawRibbon(f.ghost, view, 0, f.ghost.a, f);
      drawRibbon(f.line, view, 0, 1, f);
    }
    if (f.ghost) drawRibbon(f.ghost, view, 1, f.ghost.a, f);
    drawRibbon(f.line, view, 1, 1, f);
    pass("comp", null, light, () => {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bloomA!.tex);
      gl.uniform1i(u("comp", "uBloom"), 1);
      gl.uniform1f(u("comp", "uExposure"), 1.15);
      gl.uniform1f(u("comp", "uBloomK"), 0.55);
      gl.uniform1f(u("comp", "uAlphaK"), dark ? 1 : 1.5);
      gl.uniform2f(u("comp", "uRes"), W, H);
      gl.uniform1f(u("comp", "uDpr"), dpr);
    });
    gl.disable(gl.BLEND);
  };

  return {
    kind: "webgl2",
    lost: () => isLost || gl.isContextLost(),
    resize(cssW, cssH, d) {
      const w = Math.max(1, Math.round(cssW * d));
      const h = Math.max(1, Math.round(cssH * d));
      if (w === W && h === H && light) return;
      W = w;
      H = h;
      dpr = d;
      canvas.width = w;
      canvas.height = h;
      free(light);
      free(bloomA);
      free(bloomB);
      light = target(w, h);
      bloomA = target(Math.max(1, w >> 1), Math.max(1, h >> 1));
      bloomB = target(Math.max(1, w >> 1), Math.max(1, h >> 1));
    },
    draw: render,
    probe(f, view) {
      render(f, view);
      const px = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let n = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 8) n++;
      return n;
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost);
      free(light);
      free(bloomA);
      free(bloomB);
      for (const p of Object.values(progs)) gl.deleteProgram(p);
      gl.deleteBuffer(ribbonBuf);
      gl.deleteBuffer(quadBuf);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Canvas2D stand-in (no WebGL2): the same frame, drawn with paths and gradients.
export function createCanvas2D(canvas: HTMLCanvasElement): MiloRenderer | null {
  const c = canvas.getContext("2d");
  if (!c) return null;
  let dpr = 1;
  let W = 1;
  let H = 1;
  const rgb = (k: C3, a: number) => `rgba(${Math.round(Math.pow(Math.min(1, k[0]), 1 / 2.2) * 255)},${Math.round(Math.pow(Math.min(1, k[1]), 1 / 2.2) * 255)},${Math.round(Math.pow(Math.min(1, k[2]), 1 / 2.2) * 255)},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  const edges = (line: LineDraw, ox: number, oy: number) => {
    const top: V[] = [];
    const bot: V[] = [];
    for (let i = 0; i < N; i++) {
      const n = normalAt(line.P, i);
      const w = LINE_HALF * taper(i) * line.width;
      top.push({ x: line.P[i].x + ox + n.x * w, y: line.P[i].y + oy + n.y * w });
      bot.push({ x: line.P[i].x + ox - n.x * w, y: line.P[i].y + oy - n.y * w });
    }
    return { top, bot };
  };
  const draw = (f: Frame, view: View) => {
    const dark = view.theme === "dark";
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const lines: [LineDraw, number][] = f.ghost ? [[f.ghost, f.ghost.a], [f.line, 1]] : [[f.line, 1]];
    const orb = { x: f.orb.x + view.ox, y: f.orb.y + view.oy };
    for (const [line, ak] of lines) {
      const { top, bot } = edges(line, view.ox, view.oy);
      // body, segment by segment so each part can fade
      for (let i = 0; i < N - 1; i++) {
        const a = ((line.alpha[i] + line.alpha[i + 1]) / 2) * ak;
        if (a < 0.01) continue;
        c.beginPath();
        c.moveTo(top[i].x, top[i].y);
        c.lineTo(top[i + 1].x, top[i + 1].y);
        c.lineTo(bot[i + 1].x, bot[i + 1].y);
        c.lineTo(bot[i].x, bot[i].y);
        c.closePath();
        c.fillStyle = `rgba(4,3,6,${a.toFixed(3)})`;
        if (dark && f.glowBehind > 0) {
          c.shadowColor = `rgba(160,125,255,${(0.25 * f.glowBehind * a).toFixed(3)})`;
          c.shadowBlur = 10;
        }
        c.fill();
        c.shadowBlur = 0;
      }
      // rim on the up-facing edge
      c.lineCap = "round";
      for (let i = 0; i < N - 1; i++) {
        const n = normalAt(line.P, i);
        const e = n.y < 0 ? top : bot;
        const up = Math.min(1, Math.abs(n.y) * 2);
        const d = Math.hypot(e[i].x - orb.x, e[i].y - orb.y);
        const near = Math.exp(-(d * d) / (f.rim.sigma * f.rim.sigma));
        const a = up * ((dark ? 0.03 : 0) + f.rim.gain * near * 0.9 * f.orb.alpha + f.rim.corona * 0.6) * line.alpha[i] * ak;
        if (a < 0.02) continue;
        c.strokeStyle = `rgba(255,${Math.round(255 - 30 * near)},${Math.round(255 - 70 * near)},${Math.min(1, a).toFixed(3)})`;
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(e[i].x, e[i].y);
        c.lineTo(e[i + 1].x, e[i + 1].y);
        c.stroke();
      }
    }
    c.globalCompositeOperation = dark ? "lighter" : "source-over";
    for (const s of f.sprites) {
      const col = SPRITE_COLOR[s.kind][view.theme];
      const x = s.x + view.ox;
      const y = s.y + view.oy;
      c.save();
      c.translate(x, y);
      c.scale(1, (s.ry ?? s.r) / s.r);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, s.r * 1.2);
      g.addColorStop(0, rgb(col, Math.min(1, s.a)));
      g.addColorStop(1, rgb(col, 0));
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, s.r * 1.2, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
    const col = orbColors(f.orb, view.theme);
    const R = 9 * f.orb.scale;
    const b = Math.min(1, f.orb.bright) * f.orb.alpha;
    const g = c.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, R * 5);
    g.addColorStop(0, rgb(col.hot, b));
    g.addColorStop(0.08, rgb(col.hot, 0.9 * b));
    g.addColorStop(0.25, rgb(col.mid, 0.55 * b));
    g.addColorStop(0.55, rgb(col.halo, (dark ? 0.16 : 0.3) * b));
    g.addColorStop(1, rgb(col.halo, 0));
    c.fillStyle = g;
    c.beginPath();
    c.arc(orb.x, orb.y, R * 5, 0, Math.PI * 2);
    c.fill();
    c.globalCompositeOperation = "source-over";
  };
  return {
    kind: "canvas2d",
    lost: () => false,
    resize(cssW, cssH, d) {
      dpr = d;
      W = cssW;
      H = cssH;
      canvas.width = Math.max(1, Math.round(cssW * d));
      canvas.height = Math.max(1, Math.round(cssH * d));
    },
    draw,
    probe(f, view) {
      draw(f, view);
      const px = c.getImageData(0, 0, canvas.width, canvas.height).data;
      let n = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 8) n++;
      return n;
    },
    dispose() {},
  };
}
