// A drawing comes from the AI as SVG: only shapes and words get through, as in Drawing.tsx on the Mac (there with the browser's own
// reader, which a phone doesn't have). Pure (tests/phonePage.test.ts).
const ALLOWED = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "defs", "lineargradient", "radialgradient", "stop", "title"]);
const NAMES: Record<string, string> = { lineargradient: "linearGradient", radialgradient: "radialGradient" };
const safe = (t: string) => t.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d{1,6}|#x[\da-f]{1,6});)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plain = (v: string) => v.replace(/&#x([\da-f]+);?/gi, (_, h) => String.fromCodePoint(Math.min(0x10ffff, parseInt(h, 16)))).replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Math.min(0x10ffff, Number(d)))).replace(/[\s\u0000-\u001f]+/g, "").toLowerCase();
export function cleanSvg(raw: string): string | null {
  const src = raw.slice(raw.search(/<svg[\s>]/i)).replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g, "");
  if (!/^<svg[\s>]/i.test(src)) return null;
  const out: string[] = [], open: string[] = [];
  let skip = 0, i = 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i), text = src.slice(i, lt < 0 ? undefined : lt);
    if (!skip && text && open.length) out.push(safe(text));
    if (lt < 0) break;
    const m = /^<(\/?)([A-Za-z][\w:.-]*)((?:\s+|"[^"]*"|'[^']*'|[^"'>])*)>/.exec(src.slice(lt, lt + 200_000));
    if (!m) { if (!skip && open.length) out.push("&lt;"); i = lt + 1; continue; }
    i = lt + m[0].length;
    const name = m[2].toLowerCase(), self = /\/\s*$/.test(m[3]);
    if (m[1]) {
      if (skip) { skip--; continue; }
      const at = open.lastIndexOf(name);
      if (at < 0) continue;
      while (open.length > at) out.push(`</${NAMES[open[open.length - 1]] ?? open[open.length - 1]}>`), open.pop();
      if (!open.length) break;
      continue;
    }
    if (skip || !ALLOWED.has(name)) { if (!self) skip++; continue; }
    const attrs = [...m[3].matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].flatMap(([, k, a, b]) => {
      const n = k.toLowerCase(), v = a ?? b ?? "", said = plain(v);
      if (n.startsWith("on") || n === "src" || (/href$/.test(n) && !said.startsWith("#")) || (/url\(/.test(said) && !/^[^(]*url\(["']?#[\w-]+["']?\)[^(]*$/.test(said)) || /expression|javascript:|@import/.test(said)) return [];
      if (!open.length && (n === "width" || n === "height")) return [];
      return [` ${k}="${safe(v).replace(/"/g, "&quot;")}"`];
    });
    if (!open.length && !attrs.some((a) => /^ viewBox=/i.test(a))) attrs.push(' viewBox="0 0 800 500"');
    out.push(`<${NAMES[name] ?? name}${attrs.join("")}${self ? "/>" : ">"}`);
    if (!self) open.push(name);
  }
  while (open.length) out.push(`</${NAMES[open[open.length - 1]] ?? open[open.length - 1]}>`), open.pop();
  return out.length ? out.join("") : null;
}
