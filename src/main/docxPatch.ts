// The student's own Word file, changed in place: only the words that changed are touched, inside the runs they stand in. Their
// fonts, margins, headers, footnotes, pictures, comments and links stay exactly as they were. A file is never rebuilt from
// scratch, and theirs is never written over: this gives a new one. Pure apart from the zip (tests/docxPatch.test.ts).
import JSZip from "jszip";
import { bare, readBlock, type Block } from "./docShape";
import { unxml, zipEntries } from "./officeText";

type Part = { k: "p" | "tbl" | "other"; xml: string };
const DOC = "word/document.xml", MOST = 40e6;
/** The body's own children, in order: paragraphs, tables, and the rest (left alone). null: not a Word body we can read. */
export function bodyParts(xml: string): { head: string; parts: Part[]; tail: string } | null {
  const open = xml.match(/<w:body(?:\s[^>]*)?>/), from = open ? open.index! + open[0].length : -1, to = xml.lastIndexOf("</w:body>");
  if (from < 0 || to < from) return null;
  const parts: Part[] = [], tag = /<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>/g;
  tag.lastIndex = from;
  let depth = 0, at = from, name = "";
  for (let m = tag.exec(xml); m && m.index < to; m = tag.exec(xml)) {
    if (!m[2]) continue;
    if (m[1]) {
      if (--depth < 0) return null;
      if (!depth) (parts.push({ k: name === "w:p" ? "p" : name === "w:tbl" ? "tbl" : "other", xml: xml.slice(at, tag.lastIndex) }), (at = tag.lastIndex));
    } else {
      if (!depth) {
        if (xml.slice(at, m.index).trim()) return null;
        (at = m.index), (name = m[2]);
      }
      if (!m[4]) depth++;
      else if (!depth) (parts.push({ k: name === "w:p" ? "p" : "other", xml: xml.slice(at, tag.lastIndex) }), (at = tag.lastIndex));
    }
  }
  return depth ? null : { head: xml.slice(0, from), parts, tail: xml.slice(at) };
}
// the pieces of a paragraph that are words: its own text, tabs and line breaks. (what was deleted with Track Changes is w:delText)
const WORDS = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:t(?:\s[^>]*)?\/>|<w:tab\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>/g;
type Piece = { at: number; end: number; text: string; kind: "t" | "mark" };
function pieces(p: string): Piece[] {
  // (a text box inside a paragraph has paragraphs of its own: those words aren't this paragraph's)
  const skip = [...p.matchAll(/<(w:txbxContent|mc:Fallback|w:pPr|w:rPr)(?:\s[^>]*[^\/>])?>[\s\S]*?<\/\1>/g)].map((m) => [m.index!, m.index! + m[0].length]);
  return [...p.matchAll(WORDS)].flatMap((m) => {
    if (skip.some(([a, b]) => m.index! >= a && m.index! < b) || (/^<w:br/.test(m[0]) && /w:type="(?:page|column)"/.test(m[0]))) return [];
    const mark = !/^<w:t[\s>/]/.test(m[0]);
    return [{ at: m.index!, end: m.index! + m[0].length, text: mark ? (/^<w:tab/.test(m[0]) ? "\t" : "\n") : unxml(m[1] ?? ""), kind: mark ? ("mark" as const) : ("t" as const) }];
  });
}
export const paraText = (p: string) => pieces(p).map((x) => x.text).join("");
const enc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const T = (s: string) => s.split(/(\n|\t)/).map((x) => (x === "\n" ? "<w:br/>" : x === "\t" ? "<w:tab/>" : x ? `<w:t xml:space="preserve">${enc(x)}</w:t>` : "")).join("");

/** What changed between two lines of words, as few and as small pieces as make sense. */
export function hunks(a: string, b: string): { from: number; to: number; text: string }[] {
  const cut = (s: string) => s.match(/\s+|[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu) ?? [], A = cut(a), B = cut(b);
  let lo = 0, hi = 0;
  while (lo < A.length && lo < B.length && A[lo] === B[lo]) lo++;
  while (hi < A.length - lo && hi < B.length - lo && A[A.length - 1 - hi] === B[B.length - 1 - hi]) hi++;
  const x = A.slice(lo, A.length - hi), y = B.slice(lo, B.length - hi), start = A.slice(0, lo).join("").length;
  if (!x.length && !y.length) return [];
  if (x.length * y.length > 4_000_000) return [{ from: start, to: start + x.join("").length, text: y.join("") }];
  const w = y.length + 1, L = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i * w + j] = x[i] === y[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  const out: { from: number; to: number; text: string }[] = [];
  let i = 0, j = 0, at = start, now: { from: number; to: number; text: string } | null = null;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      if (now) (out.push(now), (now = null));
      at += x[i].length;
      i++, j++;
    } else {
      now ??= { from: at, to: at, text: "" };
      if (j < y.length && (i >= x.length || L[i * w + j + 1] >= L[(i + 1) * w + j])) now.text += y[j++];
      else ((at += x[i++].length), (now.to = at));
    }
  }
  if (now) out.push(now);
  return out;
}
/** A paragraph with other words in it. Each change goes into the run it starts in, so it looks like the words around it. */
export function patchPara(p: string, text: string): string {
  const l = pieces(p), was = l.map((x) => x.text).join("");
  if (was === text) return p;
  if (!l.length) {
    // no words yet: they go in as a run of their own, before the paragraph closes
    const mark = p.match(/<w:pPr(?:\s[^>]*[^/>])?>[\s\S]*?<\/w:pPr>/)?.[0].match(/<w:rPr(?:\s[^>]*[^/>])?>[\s\S]*?<\/w:rPr>/)?.[0] ?? "", run = `<w:r>${mark}${T(text)}</w:r>`;
    return /\/>$/.test(p) && !/<\/w:p>$/.test(p) ? p.replace(/\/>$/, `>${run}</w:p>`) : p.replace(/<\/w:p>$/, `${run}</w:p>`);
  }
  const next = l.map((x) => ({ ...x, now: x.text })), starts: number[] = [];
  l.reduce((n, x, i) => ((starts[i] = n), n + x.text.length), 0);
  for (const h of hunks(was, text).reverse()) {
    // where it starts: the piece that holds the first changed letter; new words at a seam join the piece before them
    let first = l.findIndex((x, i) => h.from < starts[i] + x.text.length && h.from >= starts[i]);
    if (h.from === h.to || first < 0) { const before = l.findIndex((x, i) => x.kind === "t" && h.from > starts[i] && h.from <= starts[i] + x.text.length); if (before >= 0) first = before; }
    if (first < 0) first = l.length - 1;
    if (next[first].kind === "mark" && h.text) { const t = l.findIndex((x, i) => i > first && x.kind === "t"); if (t >= 0 && h.from === h.to) first = t; }
    for (let i = l.length - 1; i >= 0; i--) {
      const a = Math.max(h.from, starts[i]) - starts[i], b = Math.min(h.to, starts[i] + l[i].text.length) - starts[i], hit = b > a, put = i === first ? h.text : "";
      if (!hit && !put) continue;
      const s = Math.min(Math.max(h.from - starts[i], 0), l[i].text.length);
      next[i].now = hit ? next[i].now.slice(0, a) + (i === first ? put : "") + next[i].now.slice(b) : next[i].now.slice(0, s) + put + next[i].now.slice(s);
    }
  }
  let out = "", at = 0;
  for (const x of next) (out += p.slice(at, x.at) + (x.now === x.text ? p.slice(x.at, x.end) : T(x.now))), (at = x.end);
  return out + p.slice(at);
}
const styleOf = (p: string) => p.match(/<w:pStyle w:val="([^"]+)"/)?.[1] ?? "";
function typeOf(p: string, text: string): Block["t"] {
  const st = styleOf(p), h = st.match(/^heading\s*(\d)/i)?.[1];
  if (/^title$/i.test(st)) return "center";
  if (h) return h === "1" ? "h1" : h === "2" ? "h2" : "h3";
  if (/<w:numPr>/.test(p) || /^list/i.test(st)) return "li";
  const runs = [...p.replace(/<w:pPr(?:\s[^>]*[^/>])?>[\s\S]*?<\/w:pPr>/, "").matchAll(/<w:r\b[\s\S]*?<\/w:r>/g)].map((m) => m[0]).filter((r) => /<w:t[\s>]/.test(r));
  if (text.length < 90 && runs.length && runs.every((r) => /<w:b\/>|<w:b w:val="(?:1|true|on)"\/>/.test(r)) && !/[.!?]$/.test(text)) return /<w:jc w:val="center"/.test(p) ? "center" : "h2";
  return /<w:jc w:val="center"/.test(p) ? "center" : /<w:jc w:val="(?:right|end)"/.test(p) ? "right" : "p";
}
const cells = (tbl: string) => [...tbl.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((r) => [...r[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((c) => [...c[0].matchAll(/<w:p\b(?:[^>]*\/>|[\s\S]*?<\/w:p>)/g)].map((p) => paraText(p[0])).join(" ").trim()));
/** The file as blocks, each with the place it came from. */
export function docxBlocks(buf: Buffer): Block[] | null {
  const e = zipEntries(buf).get(DOC);
  if (!e) return null;
  const xml = inflate(e), b = xml ? bodyParts(xml) : null;
  if (!b) return null;
  return b.parts.flatMap((x, at): Block[] => {
    if (x.k === "p") { const text = paraText(x.xml).trim(); return text ? [{ t: typeOf(x.xml, text), text, at }] : []; }
    if (x.k === "tbl" && !/<w:tbl\b[\s\S]*<w:tbl\b/.test(x.xml)) { const rows = cells(x.xml), w = Math.max(0, ...rows.map((r) => r.length)); return rows.length && w ? [{ t: "table", text: "", rows: rows.map((r) => [...r, ...Array<string>(w - r.length).fill("")]), at }] : []; }
    return [];
  });
}
import zlib from "node:zlib";
type Zipped = { method: number; data: () => Buffer };
function inflate(e: Zipped): string | null {
  try {
    return (e.method === 0 ? e.data() : zlib.inflateRawSync(e.data(), { maxOutputLength: MOST })).toString("utf8");
  } catch {
    return null;
  }
}
/** The same file with these blocks in it. null: it couldn't be done safely. */
export async function patchDocx(buf: Buffer, blocks: Block[]): Promise<Buffer | null> {
  const e = zipEntries(buf).get(DOC), xml = e && inflate(e), b = xml ? bodyParts(xml) : null;
  if (!b) return null;
  const orig = new Map((docxBlocks(buf) ?? []).flatMap((x) => readBlock(x) ?? []).map((x) => [x.at!, x])), used = new Set(blocks.flatMap((x) => (x.at === undefined ? [] : [x.at])));
  // what has no words of its own (an empty line, a contents list, the page setup) stays behind what it stood behind
  const after = new Map<number, string>();
  let lead = "", last = -1, end = "";
  b.parts.forEach((x, i) => {
    if (orig.has(i)) return void (last = i);
    if (x.k === "other" && /^<w:sectPr\b/.test(x.xml)) return void (end += x.xml);
    if (last < 0) lead += x.xml;
    else after.set(last, (after.get(last) ?? "") + x.xml);
  });
  // a new paragraph takes its look from one of the same kind, and never a page break or a list number it wasn't given
  const like = (t: Block["t"], near: number): string => {
    const same = [...orig.values()].filter((o) => o.t === t && b.parts[o.at!].k === "p").sort((p, q) => Math.abs(p.at! - near) - Math.abs(q.at! - near))[0], any = same ?? [...orig.values()].filter((o) => o.t === "p").sort((p, q) => Math.abs(p.at! - near) - Math.abs(q.at! - near))[0];
    if (!any) return "<w:p></w:p>";
    const from = b.parts[any.at!].xml, ppr = (from.match(/<w:pPr(?:\s[^>]*[^/>])?>[\s\S]*?<\/w:pPr>/)?.[0] ?? "").replace(/<w:pageBreakBefore\b[^>]*\/>|<w:sectPr\b[\s\S]*?<\/w:sectPr>/g, "");
    const run = [...from.replace(/<w:pPr(?:\s[^>]*[^/>])?>[\s\S]*?<\/w:pPr>/, "").matchAll(/<w:r\b[\s\S]*?<\/w:r>/g)].map((m) => m[0]).find((r) => /<w:t[\s>]/.test(r));
    let rpr = run?.match(/<w:rPr(?:\s[^>]*[^/>])?>[\s\S]*?<\/w:rPr>/)?.[0] ?? "";
    if (!same && /^h\d$/.test(t)) rpr = rpr ? (/<w:b\/>/.test(rpr) ? rpr : rpr.replace(/<w:rPr(?:\s[^>]*)?>(?:<w:rStyle\b[^>]*\/>)?(?:<w:rFonts\b[^>]*\/>)?/, (m) => `${m}<w:b/>`)) : "<w:rPr><w:b/></w:rPr>";
    if (!same && t !== "p" && t !== "li") return `<w:p>${ppr.replace(/<w:ind\b[^>]*\/>/, "")}<w:r>${rpr}<w:t></w:t></w:r></w:p>`;
    return `<w:p>${ppr}<w:r>${rpr}<w:t></w:t></w:r></w:p>`;
  };
  const tableXml = (rows: string[][]) => `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join("")}</w:tblBorders></w:tblPr><w:tblGrid>${rows[0].map(() => `<w:gridCol w:w="${Math.floor(9360 / rows[0].length)}"/>`).join("")}</w:tblGrid>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:p><w:r>${T(bare(c))}</w:r></w:p></w:tc>`).join("")}</w:tr>`).join("")}</w:tbl><w:p/>`;
  let out = lead, near = 0;
  const dropped = [...orig.keys()].filter((k) => !used.has(k));
  // a paragraph that goes may hold the end of a section, or one end of a field: that stays, with no words in it
  const must = new Map(dropped.flatMap((k) => { const p = b.parts[k].xml, n = (t: string) => p.split(`w:fldCharType="${t}"`).length; return b.parts[k].k === "p" && (/<w:sectPr\b/.test(p) || n("begin") !== n("end")) ? [[k, patchPara(p, "")] as const] : []; }));
  const tails = (upTo: number) => { let s = ""; for (const k of dropped.filter((k) => k < upTo)) { s += (must.get(k) ?? "") + (after.has(k) ? strip(after.get(k)!) : ""); must.delete(k), after.delete(k); } return s; };
  const strip = (x: string) => x.replace(/<w:p(?:\s[^>]*)?\/>|<w:p(?:\s[^>]*[^/>])?>(?:<w:pPr(?:\s[^>]*[^/>])?>(?:(?!<w:sectPr\b)[\s\S])*?<\/w:pPr>)?<\/w:p>/g, "");
  for (const x of blocks) {
    if (x.at !== undefined && orig.has(x.at)) {
      const from = b.parts[x.at], o = orig.get(x.at)!;
      near = x.at;
      out += tails(x.at);
      if (from.k === "p") {
        const now = x.text === o.text ? o.text : bare(x.text), raw = paraText(from.xml);
        out += now === bare(o.text) || now === o.text ? from.xml : patchPara(from.xml, raw.replace(o.text, () => now));
      } else if (JSON.stringify(x.rows) === JSON.stringify(o.rows)) out += from.xml;
      else if (x.rows && o.rows && x.rows.length === o.rows.length && x.rows[0].length === o.rows[0].length) {
        let r = -1;
        out += from.xml.replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, (tr) => { r++; let c = -1; return tr.replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, (tc) => { c++; const now = bare(x.rows![r]?.[c] ?? ""); if (now === (o.rows![r]?.[c] ?? "")) return tc; let done = false; return tc.replace(/<w:p\b(?:[^>]*\/>|[\s\S]*?<\/w:p>)/g, (p) => { const t = done ? "" : now; done = true; return patchPara(p, t); }); }); });
      } else out += x.rows ? tableXml(x.rows) : from.xml;
      out += after.get(x.at) ?? "";
      after.delete(x.at);
    } else if (x.t === "table" && x.rows) out += tableXml(x.rows);
    else if (x.t === "break") out += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    else if (x.text) out += patchPara(like(x.t, near), bare(x.text));
  }
  out += tails(Infinity) + [...after.values()].join("") + end;
  const z = await JSZip.loadAsync(buf);
  z.file(DOC, b.head + out + b.tail);
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
