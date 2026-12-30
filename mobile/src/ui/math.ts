// Formulas as drawings, made on the phone: MathJax sets the type, and everything it draws becomes ONE path, so a formula costs
// the screen as little as an icon. No web page behind it. Units: 1000 to an em. null: it can't be set (the words are shown).
import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import type { LiteElement } from "mathjax-full/js/adaptors/lite/Element.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js";
import "mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js";
import "mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js";

export type Drawn = { d: string; /** width, and how far it goes over and under the line */ w: number; up: number; down: number };
type M = [number, number, number, number, number, number]; // a b c d e f, as in SVG
const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
let doc: ReturnType<typeof mathjax.document> | null = null;
const page = () => (doc ??= mathjax.document("", { InputJax: new TeX({ packages: ["base", "ams", "newcommand", "boldsymbol", "cancel", "mhchem", "textmacros"] }), OutputJax: new SVG({ fontCache: "none" }) }));

const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
function matrixOf(t: string): M {
  let m: M = [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of t.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a, b = name === "scale" ? a : 0, c = 0, d = 0, e = 0, f = 0] = args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (name === "rotate") { const r = (a * Math.PI) / 180; m = mul(m, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]); }
    else m = mul(m, name === "translate" ? [1, 0, 0, 1, a, b] : name === "scale" ? [a, 0, 0, b, 0, 0] : name === "matrix" ? [a, b, c, d, e, f] : [1, 0, 0, 1, 0, 0]);
  }
  return m;
}
const n1 = (v: number) => String(Math.round(v * 10) / 10);
/** A path's own letters, moved by the matrix. (H and V become L: after a turn they are neither.) */
function moved(d: string, m: M): string {
  let out = "", x = 0, y = 0, sx = 0, sy = 0;
  const at = (a: number, b: number) => `${n1(m[0] * a + m[2] * b + m[4])} ${n1(m[1] * a + m[3] * b + m[5])}`;
  for (const [, k, rest] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const v = (rest.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number), low = k !== k.toUpperCase(), K = k.toUpperCase();
    if (K === "Z") { out += "Z"; x = sx; y = sy; continue; }
    if (K === "H" || K === "V") { for (const a of v) { if (K === "H") x = low ? x + a : a; else y = low ? y + a : a; out += `L${at(x, y)}`; } continue; }
    const size = { M: 2, L: 2, T: 2, Q: 4, S: 4, C: 6 }[K];
    if (!size) throw new Error(`path ${k}`);
    for (let i = 0; i + size <= v.length; i += size) {
      const p: string[] = [];
      let nx = x, ny = y;
      for (let j = 0; j < size; j += 2) (nx = v[i + j] + (low ? x : 0)), (ny = v[i + j + 1] + (low ? y : 0)), p.push(at(nx, ny));
      x = nx; y = ny;
      if (K === "M" && !i) (sx = x), (sy = y);
      out += (K === "M" && i ? "L" : K) + p.join(" ");
    }
  }
  return out;
}
const box = (x: number, y: number, w: number, h: number) => `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
function walk(n: LiteElement, m: M, out: string[]) {
  for (const c of adaptor.childNodes(n) as LiteElement[]) {
    const a = (k: string) => adaptor.getAttribute(c, k) as string | undefined, num = (k: string) => parseFloat(a(k) ?? "0") || 0, kind = adaptor.kind(c);
    if (kind === "#text" || kind === "title" || kind === "defs") continue;
    if (kind === "text") throw new Error("a letter the type doesn't have");
    let t = a("transform") ? mul(m, matrixOf(a("transform")!)) : m;
    if (kind === "svg") {
      // (a tall bracket's middle: a stretched piece in a window of its own)
      const v = (a("viewBox") ?? "0 0 1 1").split(/\s+/).map(Number), w = num("width") || v[2], h = num("height") || v[3];
      t = mul(mul(t, [1, 0, 0, 1, num("x"), num("y")]), mul([w / v[2], 0, 0, h / v[3], 0, 0], [1, 0, 0, 1, -v[0], -v[1]]));
    }
    if (kind === "path") out.push(moved(a("d") ?? "", t));
    else if (kind === "rect" && num("width") && num("height")) {
      if (a("fill") !== "none") out.push(moved(box(num("x"), num("y"), num("width"), num("height")), t));
      else { const s = num("stroke-width") || 60, X = num("x"), Y = num("y"), W = num("width"), H = num("height"); for (const b of [box(X, Y, W, s), box(X, Y + H - s, W, s), box(X, Y, s, H), box(X + W - s, Y, s, H)]) out.push(moved(b, t)); }
    } else if (kind === "line") {
      const X = num("x1"), Y = num("y1"), dx = num("x2") - X, dy = num("y2") - Y, l = Math.hypot(dx, dy) || 1, s = (num("stroke-width") || 60) / 2, u = (-dy / l) * s, v = (dx / l) * s;
      out.push(moved(`M${X + u} ${Y + v}L${X + dx + u} ${Y + dy + v}L${X + dx - u} ${Y + dy - v}L${X - u} ${Y - v}Z`, t));
    }
    walk(c, t, out);
  }
}
const kept = new Map<string, Drawn | null>();
export function drawMath(tex: string, big = false): Drawn | null {
  const key = (big ? "D" : "I") + tex;
  if (kept.has(key)) return kept.get(key)!;
  let r: Drawn | null = null;
  try {
    const node = page().convert(tex, { display: big, em: 16, ex: 8, containerWidth: 1e6 }) as LiteElement;
    const svg = (adaptor.childNodes(node) as LiteElement[]).find((c) => adaptor.kind(c) === "svg")!, html = adaptor.outerHTML(svg);
    if (!/data-mml-node="merror"/.test(html)) {
      const [x, y, w, h] = adaptor.getAttribute(svg, "viewBox").split(/\s+/).map(Number), out: string[] = [];
      walk(svg, [1, 0, 0, 1, -x, 0], out);
      r = { d: out.join(""), w, up: -y, down: h + y };
    }
  } catch {
    /* (shown as it was written) */
  }
  if (kept.size > 600) kept.delete(kept.keys().next().value!);
  kept.set(key, r);
  return r;
}
