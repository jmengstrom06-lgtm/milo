// A homework that is a FILE in the student's class (Dec 24: a Word file in D2L in which six of the nine problems were
// pictures; he scrolled it, read it screen by screen and lost half of it). Here: which file the open tab shows, the file's
// words AND pictures in order, and what is in the data files its problems name. Pure: no network, no screen, no AI.

import zlib from "node:zlib";
import { unxml, zipEntries } from "./officeText";

/** The file of a class that an open D2L tab shows. */
export type Topic = { origin: string; course: number; topic: number };
const D2L = /(?:^|\.)(?:brightspace|d2l|desire2learn)\.com$/i;
export function topicOf(url: string): Topic | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.port || u.username || !D2L.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/d2l\/le\/lessons\/(\d+)\/topics\/(\d+)\/?$/i) ?? u.pathname.match(/^\/d2l\/le\/content\/(\d+)\/(?:fullscreen|viewContent)\/(\d+)\/View\/?$/i);
  return m ? { origin: u.origin, course: Number(m[1]), topic: Number(m[2]) } : null;
}

const XML_MOST = 20e6, PICTURE_MOST = 8e6, PICTURES_MOST = 40, WORDS_MOST = 120_000;
/** The part of a picture that Word shows, as shares of its sides (it can be cut there). null = all of it. */
export type Crop = { left: number; top: number; right: number; bottom: number };
export type Part = { text: string } | { picture: Buffer; type: "image/png" | "image/jpeg" | "image/gif"; crop: Crop | null };

function part(files: ReturnType<typeof zipEntries>, name: string, most: number): Buffer | null {
  const f = files.get(name);
  if (!f) return null;
  const data = f.data();
  if (f.method === 0) return data.length > most ? null : data;
  try {
    return zlib.inflateRawSync(data, { maxOutputLength: most });
  } catch {
    return null;
  }
}
const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return m ? unxml(m[1] ?? m[2] ?? "") : null;
};
/** Every tag and the words between them, in one pass. */
function* pieces(xml: string): Generator<{ tag: string; name: string; open: boolean; close: boolean } | { text: string }> {
  let at = 0;
  for (let i = xml.indexOf("<"); i >= 0; i = xml.indexOf("<", at)) {
    if (i > at) yield { text: xml.slice(at, i) };
    const end = xml.indexOf(">", i);
    if (end < 0) return;
    const tag = xml.slice(i, end + 1), close = tag[1] === "/";
    yield { tag, name: (tag.match(/^<\/?([^\s/>]+)/) ?? [])[1] ?? "", open: !close, close: close || tag.endsWith("/>") };
    at = end + 1;
  }
}

/** Letters and numbers Word writes before a paragraph of a list. */
type Level = { fmt: string; text: string; start: number };
function listLevels(xml: string): Map<string, Level[]> {
  const kinds = new Map<string, Level[]>(), out = new Map<string, Level[]>();
  let levels: Level[] | null = null, now: Level | null = null, num = "";
  for (const p of pieces(xml)) {
    if (!("tag" in p) || !p.open) continue;
    const val = attr(p.tag, "w:val") ?? "";
    if (p.name === "w:abstractNum") kinds.set(attr(p.tag, "w:abstractNumId") ?? "", (levels = [])), (num = "");
    else if (p.name === "w:num") (num = attr(p.tag, "w:numId") ?? ""), (levels = null), (now = null);
    else if (p.name === "w:abstractNumId" && num) out.set(num, kinds.get(val) ?? []);
    else if (p.name === "w:lvl" && levels) levels[Number(attr(p.tag, "w:ilvl")) || 0] = now = { fmt: "decimal", text: "", start: 1 };
    else if (now && p.name === "w:start") now.start = Number(val) || (val === "0" ? 0 : 1);
    else if (now && p.name === "w:numFmt") now.fmt = val;
    else if (now && p.name === "w:lvlText") now.text = val;
  }
  return out;
}
const roman = (n: number) => {
  let s = "";
  for (const [v, r] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) while (n >= v) (s += r), (n -= v);
  return s;
};
function written(n: number, fmt: string): string {
  if (/letter/i.test(fmt)) {
    const s = n > 0 ? String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26)) : String(n);
    return /^upper/.test(fmt) ? s.toUpperCase() : s;
  }
  if (/roman/i.test(fmt)) return /^upper/.test(fmt) ? roman(n).toUpperCase() : roman(n);
  return String(n);
}

/** What a picture really is, by its first bytes. null = nothing the AI can look at (a drawing of Windows, a photo format). */
function pictureType(b: Buffer): Extract<Part, { picture: Buffer }>["type"] | null {
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  return b.subarray(0, 4).toString("latin1") === "GIF8" ? "image/gif" : null;
}
const DOT = 230_000; // EMU, a quarter of an inch: a smaller picture is a stroke or a bullet

/** A Word file: its words and pictures, in the order they stand. null = there is something in it that cannot be shown this
 *  way (a formula, a chart, a sign of an old font): then it is not used half, the pages on the screen are read instead. */
export function docxParts(buf: Buffer): Part[] | null {
  let files: ReturnType<typeof zipEntries>;
  try {
    files = zipEntries(buf);
  } catch {
    return null;
  }
  const xml = part(files, "word/document.xml", XML_MOST)?.toString("utf8");
  if (!xml || /<(?:m:oMath|c:chart|dgm:relIds|w:object|o:OLEObject|wpc:wpc|w:altChunk|w:sym)[\s>/]/.test(withoutCopies(xml))) return null;
  const links = new Map<string, string>();
  for (const p of pieces(part(files, "word/_rels/document.xml.rels", 5e6)?.toString("utf8") ?? "")) if ("tag" in p && p.name === "Relationship") links.set(attr(p.tag, "Id") ?? "", attr(p.tag, "Target") ?? "");
  const lists = listLevels(part(files, "word/numbering.xml", 5e6)?.toString("utf8") ?? "");

  const out: Part[] = [], counts = new Map<string, number[]>();
  let words = "", skip = 0, textOn = false, odd = false, size = Infinity, turned = false, total = 0;
  let list: { num: string; level: number } | null = null, crop: Crop | null = null, link: string | null = null;
  const say = (s: string) => void (words += s);
  const flush = () => {
    const text = words.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text) out.push({ text });
    words = "";
  };
  const show = () => {
    if (!link) return;
    const target = links.get(link) ?? "", b = size < DOT ? null : part(files, target.startsWith("/") ? target.slice(1) : `word/${target.replace(/^\.\//, "")}`, PICTURE_MOST);
    link = null;
    if (size < DOT || (b && b.length < 400)) return; // (a stroke, a bullet)
    const type = b && pictureType(b);
    if (!b || !type || turned) return void (odd = true);
    flush();
    out.push({ picture: b, type, crop });
  };
  for (const p of pieces(xml)) {
    if ("text" in p) {
      if (textOn && !skip) say(unxml(p.text));
      continue;
    }
    const { name, open, close, tag } = p;
    // a text box stands in the file twice: once for this Word, once more for an old one. And what was deleted is gone.
    if (/^(?:mc:Fallback|w:del|w:moveFrom|w:rPrChange|w:pPrChange)$/.test(name)) {
      if (open && !tag.endsWith("/>")) skip++;
      else if (!open) skip--;
      continue;
    }
    if (skip) continue;
    if (name === "w:t") textOn = open && !close;
    else if (name === "w:tab") say("\t");
    else if (name === "w:noBreakHyphen") say("-");
    else if (name === "w:br" || name === "w:cr") say("\n");
    else if (name === "w:tc" && !open) say(" | ");
    else if ((name === "w:p" && !open) || (name === "w:tr" && !open)) say("\n");
    else if (name === "w:numPr" && open) list = { num: "", level: 0 };
    else if (name === "w:ilvl" && list) list.level = Number(attr(tag, "w:val")) || 0;
    else if (name === "w:numId" && list) list.num = attr(tag, "w:val") ?? "";
    else if (name === "w:pPr" && !open && list) {
      const levels = lists.get(list.num), it = levels?.[list.level];
      if (it && it.fmt !== "none") {
        const n = counts.get(list.num) ?? [];
        n[list.level] = (n[list.level] ?? it.start - 1) + 1;
        n.length = list.level + 1; // (what is deeper starts over)
        counts.set(list.num, n);
        say(`${"  ".repeat(list.level)}${it.fmt === "bullet" ? "-" : it.text.replace(/%(\d)/g, (_, k: string) => written(n[Number(k) - 1] ?? levels?.[Number(k) - 1]?.start ?? 1, levels?.[Number(k) - 1]?.fmt ?? "decimal"))} `);
      }
      list = null;
    } else if (name === "w:drawing" && open) (size = Infinity), (crop = null), (turned = false), (link = null);
    else if (name === "wp:extent") size = Math.max(Number(attr(tag, "cx")) || 0, Number(attr(tag, "cy")) || 0);
    else if (name === "a:xfrm" && open) turned = !!(Number(attr(tag, "rot")) || 0) || /[\s](?:flipH|flipV)="(?:1|true)"/.test(tag);
    else if (name === "a:blip" && open) (link = attr(tag, "r:embed")), (odd ||= !link && !!attr(tag, "r:link"));
    else if (name === "a:srcRect") {
      const side = (n: string) => Math.min(0.99, Math.max(0, (Number(attr(tag, n)) || 0) / 100_000)), c = { left: side("l"), top: side("t"), right: side("r"), bottom: side("b") };
      crop = Object.values(c).some((x) => x > 0) ? c : null;
    } else if (name === "pic:pic" && !open) show(), (size = Infinity);
    else if (name === "v:imagedata") (size = Infinity), (crop = null), (turned = false), (link = attr(tag, "r:id")), show();
    if (odd) return null;
  }
  flush();
  for (const p of out) total += "text" in p ? p.text.length : 0;
  return !out.length || total > WORDS_MOST || out.filter((p) => "picture" in p).length > PICTURES_MOST ? null : out;
}
const withoutCopies = (xml: string) => {
  const out: string[] = [];
  let at = 0;
  for (let i = xml.indexOf("<mc:Fallback"); i >= 0; i = xml.indexOf("<mc:Fallback", at)) {
    out.push(xml.slice(at, i));
    const end = xml.indexOf("</mc:Fallback>", i);
    if (end < 0) return out.join("");
    at = end + 14;
  }
  return out.join("") + xml.slice(at);
};

// ---- the data files a problem names ----------------------------------------------------------------
export type ClassFile = { Title: string; Url: string };
const plain = (s: string) => s.toLowerCase().replace(/\.(?:xlsx?|csv)$/, "").replace(/[^a-z0-9]/g, "");
/** A file with somebody's answers in it: never opened, never used. */
export const answersIn = (name: string) => /answer|solution|\bkeys?\b|(?:^|[_\s-])key(?=[_\s.-]|$)|solved/i.test(name);
/** The spreadsheet of the class with this name. Spaces, case and the ending do not matter. */
export function dataFile(name: string, files: ClassFile[]): ClassFile | null {
  const want = plain(name);
  if (want.length < 2 || answersIn(name)) return null;
  const last = (f: ClassFile) => decodeURIComponentSafe(f.Url.split(/[?#]/)[0].split("/").pop() ?? "");
  const sheets = files.filter((f) => /\.(?:xlsx|csv)$/i.test(f.Url.split(/[?#]/)[0]) && !answersIn(f.Title) && !answersIn(last(f)));
  return sheets.find((f) => plain(f.Title) === want || plain(last(f)) === want) ?? null;
}
/** The data files these questions need: the names the AI read, the name of a problem that has no number ("TimeWasted" is a
 *  file, also when the page does not say so), and what the page names and nobody claimed. `gone` = named, and not there. */
export function sheetsFor(some: Needs[], all: Needs[], text: string, files: ClassFile[]): { found: ClassFile[]; gone: string[] } {
  const sheet = (f: ClassFile) => plain(f.Title).length >= 6 && !/^(?:chapter|unit|week|homework|module|section|problem|exercise)s?\d*$/.test(plain(f.Title)) && dataFile(f.Title, files) === f;
  // ("Example Application Store_Layouts": the file is in the name of the problem)
  const inName = (name: string) => files.filter((f) => plain(name).includes(plain(f.Title)) && sheet(f)).map((f) => f.Title);
  const of = (q: Needs) => { const name = q.number ? "" : q.problem.replace(/^[^|]*\|#?/, ""); return name ? [...q.files, name, ...inName(name)] : q.files; };
  const found = new Set<ClassFile>(), gone = new Set<string>();
  for (const q of some) for (const name of of(q)) {
    const f = dataFile(name, files);
    if (f) found.add(f);
    else if (q.files.includes(name)) gone.add(name);
  }
  // (nobody's file goes only to questions that have none)
  if (some.every((q) => of(q).some((n) => dataFile(n, files)))) return { found: [...found], gone: [...gone] };
  const claimed = new Set(all.flatMap(of).map((n) => dataFile(n, files)?.Url)), page = plain(text);
  for (const f of files.filter((f) => !claimed.has(f.Url) && page.includes(plain(f.Title)) && sheet(f)).slice(0, 3)) found.add(f);
  return { found: [...found], gone: [...gone] };
}
type Needs = { files: string[]; number: string; problem: string };
const decodeURIComponentSafe = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

type Cell = string | number | null;
const ROWS = 20_000, COLS = 40;
/** The rows of the sheets of an .xlsx, as they are saved. */
function sheetRows(buf: Buffer): { name: string; rows: Cell[][] }[] {
  const files = zipEntries(buf), shared: string[] = [];
  let word = "", on = false, phon = 0;
  for (const p of pieces(part(files, "xl/sharedStrings.xml", XML_MOST)?.toString("utf8") ?? "")) {
    if ("text" in p) word += on && !phon ? unxml(p.text) : "";
    else if (p.name === "si") p.close && shared.push(word.trim()), (word = "");
    else if (p.name === "rPh") phon += p.open ? 1 : -1;
    else if (p.name === "t") on = p.open && !p.close;
  }
  const names = new Map<string, string>(), links = new Map<string, string>();
  for (const p of pieces(part(files, "xl/_rels/workbook.xml.rels", 2e6)?.toString("utf8") ?? "")) if ("tag" in p && p.name === "Relationship") links.set(attr(p.tag, "Id") ?? "", `xl/${(attr(p.tag, "Target") ?? "").replace(/^\/?(?:xl\/)?/, "")}`);
  for (const p of pieces(part(files, "xl/workbook.xml", 2e6)?.toString("utf8") ?? "")) if ("tag" in p && p.name === "sheet" && attr(p.tag, "state") !== "hidden" && attr(p.tag, "state") !== "veryHidden") names.set(links.get(attr(p.tag, "r:id") ?? "") ?? "", attr(p.tag, "name") ?? "");
  return [...names].flatMap(([file, name]) => {
    const xml = part(files, file, XML_MOST)?.toString("utf8");
    if (!xml) return [];
    const rows: Cell[][] = [];
    let row: Cell[] = [], col = 0, type = "", v = "", take = false;
    for (const p of pieces(xml)) {
      if ("text" in p) v += take ? p.text : "";
      else if (p.name === "row") {
        if (p.open) row = [];
        if (p.close && row.some((c) => c !== null && c !== undefined)) rows.push(Array.from({ length: Math.min(row.length, COLS) }, (_, i) => row[i] ?? null));
        if (rows.length >= ROWS) break;
      } else if (p.name === "c" && p.open) {
        const at = (attr(p.tag, "r") ?? "").match(/^[A-Z]+/)?.[0];
        col = at ? [...at].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : row.length;
        type = attr(p.tag, "t") ?? "";
        v = "";
      } else if (p.name === "v" || (p.name === "t" && type === "inlineStr")) take = p.open && !p.close;
      else if (p.name === "c" && col < COLS && v !== "") row[col] = type === "s" ? shared[Number(v)] ?? null : type === "b" ? (v === "1" ? "TRUE" : "FALSE") : type === "str" || type === "inlineStr" ? unxml(v).trim() : type === "e" ? null : Number(v);
    }
    return [{ name, rows }];
  });
}
function csvRows(text: string): Cell[][] {
  return text.replace(/^\ufeff/, "").split(/\r?\n/).slice(0, ROWS).filter((l) => l.trim()).map((l) =>
    (l.match(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g) ?? []).slice(0, -1).concat(/,$/.test(l) ? "" : []).slice(0, COLS).map((c) => {
      const s = c.replace(/,$/, "").trim().replace(/^"([\s\S]*)"$/, "$1").replace(/""/g, '"').trim(), n = Number(s.replace(/^\$/, "").replace(/,(?=\d{3}\b)/g, ""));
      return s === "" ? null : Number.isFinite(n) ? n : s;
    }),
  );
}
/** Whole lines only, and it says so: half a number at the end would be a wrong number. */
const cutAt = (s: string, most: number) => (s.length <= most ? s : `${s.slice(0, s.lastIndexOf("\n", most))}\n(There is more in this file than fits here.)`);
const short = (x: number) => (Number.isInteger(x) ? String(x) : String(Number(x.toPrecision(10))));
/** What is in a data file, counted here and not by the AI: for each column how many, mean, standard deviation and so on, or
 *  how often each word comes. A small one is written out as well. */
export function dataSummary(name: string, buf: Buffer): string | null {
  let sheets: { name: string; rows: Cell[][] }[];
  try {
    sheets = buf.subarray(0, 2).toString("latin1") === "PK" ? sheetRows(buf) : buf.readUInt32BE(0) === 0xd0cf11e0 ? [] : [{ name: "", rows: csvRows(buf.toString("utf8")) }];
  } catch {
    return null;
  }
  const told = sheets.flatMap(({ name: sheet, rows }) => {
    if (rows.length < 2) return [];
    // the names of the columns: the row with the most words right above the first one with a number (a title may stand above)
    const wide = Math.max(...rows.map((r) => r.length)), first = rows.findIndex((r, i) => i > 0 && r.some((c) => typeof c === "number"));
    let head = 0;
    for (let i = 0; i < (first < 0 ? 1 : first); i++) if (rows[i].filter((c) => typeof c === "string").length >= rows[head].filter((c) => typeof c === "string").length) head = i;
    if (rows[head].some((c) => typeof c === "number")) head = -1;
    const body = rows.slice(head + 1), numbers: { title: string; at: number }[] = [];
    const lines = Array.from({ length: wide }, (_, k) => {
      const all = body.map((r) => r[k] ?? null).filter((c): c is string | number => c !== null), xs = all.filter((c): c is number => typeof c === "number"), title = `"${(head < 0 ? null : rows[head][k]) ?? `column ${k + 1}`}"`;
      if (!all.length) return "";
      const count = new Map<string, number>();
      for (const c of all) if (typeof c === "string" || xs.length !== all.length) count.set(String(c), (count.get(String(c)) ?? 0) + 1);
      let s = `- ${title}:`;
      if (xs.length > 1 && xs.length >= all.length / 2) {
        const n = xs.length, sum = xs.reduce((a, b) => a + b, 0), mean = sum / n, sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)), up = [...xs].sort((a, b) => a - b);
        const q = (p: number) => { const i = (n - 1) * p, lo = Math.floor(i); return up[lo] + (up[Math.ceil(i)] - up[lo]) * (i - lo); };
        numbers.push({ title, at: k });
        s += ` ${n} numbers, mean ${short(mean)}, sample standard deviation ${short(sd)}, sum ${short(sum)}, min ${short(up[0])}, Q1 ${short(q(0.25))}, median ${short(q(0.5))}, Q3 ${short(q(0.75))}, max ${short(up[n - 1])}`;
        const few = new Set(xs);
        if (few.size <= 12) s += `; each value: ${[...few].sort((a, b) => a - b).map((x) => `${short(x)} (${xs.filter((y) => y === x).length} times)`).join(", ")}`;
      }
      if (count.size && count.size <= 40) s += `${xs.length > 1 ? "; also" : ""} ${all.length} entries: ${[...count].map(([w, n]) => `${w.slice(0, 60)} (${n} times)`).join(", ")}`;
      else if (count.size) s += ` ${all.length} entries, ${count.size} different ones`;
      return s;
    }).filter(Boolean);
    // most class files are long lists: a column says which group, another holds the number (Dec 25: 400 rows, "Successful?"
    // and the hours, and only the mean of all was told). So: every number column for each group, and groups against groups.
    const groups = Array.from({ length: wide }, (_, k) => {
      const all = body.map((r) => r[k] ?? null), some = all.filter((c): c is string | number => c !== null), kinds = [...new Set(some)];
      const title = `"${(head < 0 ? null : rows[head][k]) ?? `column ${k + 1}`}"`, most = some.every((c) => typeof c === "string") ? 12 : 6;
      return kinds.length >= 2 && kinds.length <= most && some.length >= 3 * kinds.length ? [{ at: k, title, kinds: typeof kinds[0] === "number" ? (kinds as number[]).sort((a, b) => a - b) : kinds }] : [];
    }).flat().slice(0, 5);
    for (const g of groups) {
      for (const x of numbers.filter((n) => n.at !== g.at).slice(0, 8))
        lines.push(`- ${x.title} by ${g.title}: ${g.kinds.map((kind) => {
          const xs = body.filter((r) => r[g.at] === kind).map((r) => r[x.at]).filter((c): c is number => typeof c === "number"), n = xs.length, mean = xs.reduce((a, b) => a + b, 0) / n;
          return `${kind}: ${n ? `n ${n}, mean ${short(mean)}${n > 1 ? `, sample standard deviation ${short(Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)))}` : ""}` : "no numbers"}`;
        }).join("; ")}`);
      for (const h of groups.slice(groups.indexOf(g) + 1)) lines.push(`- ${g.title} against ${h.title}, how many rows: ${g.kinds.map((a) => `${a}: ${h.kinds.map((b) => `${b} ${body.filter((r) => r[g.at] === a && r[h.at] === b).length}`).join(", ")}`).join("; ")}`);
    }
    for (let i = 0; i < numbers.length && numbers.length <= 6; i++)
      for (let j = i + 1; j < numbers.length; j++) {
        const pairs = body.map((r) => [r[numbers[i].at], r[numbers[j].at]]).filter((p): p is number[] => p.every((x) => typeof x === "number")), n = pairs.length;
        const mx = pairs.reduce((a, p) => a + p[0], 0) / n, my = pairs.reduce((a, p) => a + p[1], 0) / n;
        const xx = pairs.reduce((a, p) => a + (p[0] - mx) ** 2, 0), yy = pairs.reduce((a, p) => a + (p[1] - my) ** 2, 0), xy = pairs.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0);
        if (n > 2 && xx > 0 && yy > 0) lines.push(`- ${numbers[i].title} with ${numbers[j].title}: ${n} pairs, correlation ${short(xy / Math.sqrt(xx * yy))}, Sxx ${short(xx)}, Syy ${short(yy)}, Sxy ${short(xy)}`);
      }
    const table = rows.map((r) => r.map((c) => (c === null ? "" : typeof c === "number" ? short(c) : c.slice(0, 60))).join(" | ")).join("\n");
    return [`${sheet && sheets.length > 1 ? `Sheet "${sheet}", ` : ""}${body.length} rows:\n${lines.join("\n")}${table.length <= (groups.length ? 2500 : 4000) ? `\nAll of it:\n${table}` : ""}`];
  });
  return told.length ? `DATA FILE ${name}\n${cutAt(told.join("\n"), 20_000)}` : null;
}
