// A thing he made, as a whole page of HTML to show or to print. Papers, slides and graphs are drawn by the same code as on the Mac.
// Nothing in it runs and nothing is fetched: the page says so itself (its Content-Security-Policy).
import { createElement } from "react";
import Graph from "../../../src/renderer/kit/Graph";
import { deckPages, onePage, sizeOf } from "../../../src/main/deckLayout";
import { docHtml, esc, LOOK_CSS, slideHtml } from "../../../src/main/docHtml";
import { readDeck, readDoc } from "../../../src/main/docShape";
import { readGrid, shown } from "../../../src/main/sheetMath";
import type { GraphSpec } from "../../../src/main/kit";
import type { LibItem } from "./api";
import { cleanSvg } from "./svg";

export type Print = boolean;
const page = (title: string, css: string, body: string, bg = "#fff") => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>html,body{margin:0;background:${bg};-webkit-text-size-adjust:100%;-webkit-print-color-adjust:exact;print-color-adjust:exact}${css}</style></head><body>${body}</body></html>`;
// (src/renderer/kit/draw.css, standing still)
const GRAPH = `body{font-family:-apple-system,"Inter",sans-serif;padding:16px;box-sizing:border-box}.graph,svg{width:100%;height:auto;display:block}.graph text{fill:rgba(255,255,255,.55);font:11px -apple-system,"Inter",sans-serif}.gr-grid{stroke:rgba(255,255,255,.06)}.gr-axis{stroke:rgba(255,255,255,.3)}.gr-zero{stroke:rgba(255,255,255,.22);stroke-dasharray:3 4}.graph .gr-label{fill:rgba(255,255,255,.7);font-weight:500}.gr-line{fill:none;stroke:#a78bfa;stroke-width:2.6;stroke-linejoin:round;stroke-linecap:round}.gr-shade{fill:rgba(56,189,248,.28)}.gr-marker line{stroke:#38bdf8;stroke-width:1.5}.graph .gr-marker text{fill:#7dd3fc;font-weight:700}.gr-dash{stroke:rgba(255,255,255,.35);stroke-dasharray:4 4}.graph .gr-area{fill:#67e8f9;font-size:13px;font-weight:700}.graph .gr-legend{font-weight:600}.gr-point circle{fill:#f472b6}.graph .gr-point text{fill:#f9a8d4;font-weight:600}.gr-dot{fill:#a78bfa}.gr-bar rect,rect.gr-bar{fill:#8b5cf6}.graph .gr-bar text,.graph .gr-count{fill:rgba(255,255,255,.75);font-weight:600}.gr-mean{stroke:#fbbf24;stroke-width:2}.gr-median{stroke:#34d399;stroke-width:2;stroke-dasharray:5 4}.graph .gr-key{font-size:12px;font-weight:600}.gr-key-mean{fill:#fbbf24}.gr-key-median{fill:#34d399}.gr-box line{stroke:#c4b5fd;stroke-width:2}.gr-box rect{fill:rgba(139,92,246,.35);stroke:#a78bfa;stroke-width:2}.gr-box line.gr-box-med{stroke:#fbbf24;stroke-width:3}.gr-outlier{fill:#f472b6;stroke:#fff}.graph .gr-box-labels text,.graph .gr-pie-key text{fill:rgba(255,255,255,.8);font-size:12px;font-weight:600}.gr-slice path{stroke:#17131f;stroke-width:2}.graph .gr-slice-pct{fill:#17131f;font-size:13px;font-weight:800}`;
const DARK = "#17131f";
let markup: typeof import("react-dom/server.browser")["renderToStaticMarkup"] | null = null;
/** React's own way to write HTML. Loaded when it is needed: it makes a MessageChannel as it loads, which an iPhone doesn't have (and
 *  this way of writing never uses). */
function toHtml(el: import("react").ReactNode): string {
  if (!markup) {
    const g = globalThis as { MessageChannel?: unknown }, had = "MessageChannel" in g;
    if (!had) g.MessageChannel = class { port1 = { onmessage: null }; port2 = { postMessage() {} }; };
    try { markup = (require("react-dom/server.browser") as typeof import("react-dom/server.browser")).renderToStaticMarkup; } finally { if (!had) delete g.MessageChannel; }
  }
  return markup(el);
}
/** A graph, as an SVG by itself (its look comes from the page). */
export const graphHtml = (g: GraphSpec): string => { try { return toHtml(createElement(Graph, { spec: g })); } catch { return ""; } };
/** `print`: for a PDF, so in inches and page by page; else to read on the phone. */
export function pageOf(it: Pick<LibItem, "app" | "title" | "data">, print: Print = false): string {
  if (it.app === "doc") {
    const d = readDoc(it.data);
    if (d) return page(d.title, `${LOOK_CSS}@page{size:Letter;margin:1in}.mk-break{break-before:page}.mk-keep{break-after:avoid}.mk-l{orphans:2;widows:2}.mk-table tr,.mk-pic,.mk-chart{break-inside:avoid}${print ? "" : "body{padding:22px 18px 60px;font-size:17px}.mk-doc,.mk-doc p{max-width:100%}.mk-doc{padding:0!important;width:auto!important}"}`, docHtml(d));
  }
  if (it.app === "slides") {
    const d = readDeck(it.data);
    if (d) {
      const { w, h } = sizeOf(d), l = Array.from({ length: deckPages(d) }, (_, i) => i);
      return print
        ? page(d.title, `${LOOK_CSS}@page{size:${w}in ${h}in;margin:0}.pg{width:${w}in;height:${h}in;overflow:hidden;break-after:page}.pg:last-child{break-after:auto}`, l.map((i) => `<div class="pg">${slideHtml(d, i)}</div>`).join(""))
        : page(d.title, `${LOOK_CSS}body{padding:14px;box-sizing:border-box}.pg{margin:0 0 6px;border-radius:10px;overflow:hidden;box-shadow:0 1px 8px rgba(0,0,0,.18)}.say{font:14px/1.45 -apple-system,sans-serif;color:#555;margin:0 4px 18px}`, l.map((i) => `<div class="pg">${slideHtml(d, i)}</div>${!onePage(d) && d.slides[i].notes ? `<p class="say">${esc(d.slides[i].notes!)}</p>` : ""}`).join(""), "#f2f2f5");
    }
  }
  if (it.app === "sheet") {
    const g = readGrid(it.data);
    if (g) return page(it.title, `body{font:15px/1.4 -apple-system,sans-serif;color:#111;padding:14px}table{border-collapse:collapse}th,td{border:1px solid #d5d8de;padding:7px 10px;text-align:left;white-space:nowrap}th{background:#eef0f4}td.n{text-align:right;font-variant-numeric:tabular-nums}@page{size:Letter;margin:.7in}`, `<table><tr>${g.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>${g.rows.map((r, i) => `<tr>${r.map((v, j) => { const f = g.cf?.[`${i},${j}`] ?? g.fmt?.[j]; return `<td${typeof v === "number" || (f && f !== "text" && f !== "date") ? ' class="n"' : ""}>${esc(shown(v, f))}</td>`; }).join("")}</tr>`).join("")}</table>`);
  }
  if (it.app === "sketch") {
    const s = it.data as { graph?: GraphSpec | null; svg?: string | null; img?: string } | null, img = s?.img && /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(s.img) ? `<img alt="" src="${s.img}" style="width:100%">` : "", d = s?.graph ? graphHtml(s.graph) : img || (s?.svg ? cleanSvg(s.svg) : "");
    return page(it.title, GRAPH, d || `<p style="color:#cfcfe6">That drawing came out garbled. Ask me to draw it again.</p>`, DARK);
  }
  return page(it.title, "body{font:17px -apple-system,sans-serif;padding:20px}", `<p>${esc(it.title)}</p>`);
}
