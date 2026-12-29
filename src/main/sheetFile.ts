// A spreadsheet the student added (Excel or CSV) as a table that can be changed here: its values, its money and percents, and
// the formulas Aevos can work out to the same answer. Every other formula comes in as the number it showed, and that is said,
// like everything that didn't fit. Their own file is never touched. Pure (tests/healthWork.test.ts).
import zlib from "node:zlib";
import { csvRows } from "./fileWords";
import { unxml, zipEntries } from "./officeText";
import { cellsOf, colName, numberIn, readGrid, type Fmt, type Grid } from "./sheetMath";

const ROWS = 1000, COLS = 40, OPEN = 60e6;
export type SheetIn = { grid: Grid; /** what is different from their file, in plain sentences. "" when nothing is */ said: string };

const colAt = (s: string) => [...s].reduce((k, l) => k * 26 + l.charCodeAt(0) - 64, 0) - 1;
/** A formula filled down or across is written once in the file: the same one, moved to another cell. "" when it can't be. (pure) */
export function moved(f: string, down: number, right: number): string {
  let bad = false;
  const out = f.split(/("(?:[^"]|"")*")/).map((s, i) => (i % 2 ? s : s.replace(/(?<![A-Za-z0-9_$.!])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(!])/g, (_m, a: string, col: string, b: string, row: string) => {
    const c = colAt(col) + (a ? 0 : right), r = Number(row) + (b ? 0 : down);
    if (c < 0 || r < 1) bad = true;
    return `${a}${colName(Math.max(0, c))}${b}${r}`;
  }))).join("");
  return bad ? "" : out;
}
/** Money, a percent, a date: what a number's own look in Excel says it is. */
function looks(styles: string): ("money" | "percent" | "date" | "")[] {
  const own = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [Number(/numFmtId="(\d+)"/.exec(m[0])?.[1]), unxml(/formatCode="([^"]*)"/.exec(m[0])?.[1] ?? "")]));
  return [...(/<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? "").matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(/numFmtId="(\d+)"/.exec(m[0])?.[1] ?? 0), code = (own.get(id) ?? "").replace(/"[^"]*"/g, (q) => (q.includes("$") ? "$" : "")).replace(/\[\$([^\]-]*)[^\]]*\]/g, "$1").replace(/\[[^\]]*\]|\\./g, "");
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[ymdhs]/i.test(code.replace(/general|red|e[+-]/gi, ""))) return "date";
    if (id === 9 || id === 10 || code.includes("%")) return "percent";
    return (id >= 5 && id <= 8) || id === 42 || id === 44 || code.includes("$") ? "money" : "";
  });
}
/** Excel counts days: 46385 is 12/29/2026, and what is after the point is the time. */
export function dayOf(n: number, from1904 = false): string {
  const d = new Date(Math.round((n + (from1904 ? 1462 : 0) - 25569) * 86400) * 1000), p = (x: number) => String(x).padStart(2, "0"), h = d.getUTCHours(), time = n % 1 ? `${h % 12 || 12}:${p(d.getUTCMinutes())} ${h < 12 ? "AM" : "PM"}` : "";
  return Number.isNaN(d.getTime()) ? String(n) : n < 1 ? time || "12:00 AM" : `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}${time ? ` ${time}` : ""}`;
}
/** The formulas that give here what they gave in Excel. The rest: the number that was there. */
function honest(raw: { columns: string[]; rows: (string | number)[][]; f: Record<string, string>; cf: Record<string, Fmt> }): { grid: Grid | null; plain: number } {
  const all = Object.keys(raw.f).length;
  let f = raw.f;
  for (let i = 0; i < 50; i++) {
    const g = readGrid({ columns: raw.columns, rows: raw.rows, f, cf: raw.cf });
    if (!g) return { grid: null, plain: 0 };
    const bad = Object.keys(f).filter((k) => {
      const [r, c] = k.split(",").map(Number), was = raw.rows[r][c], now = g.rows[r][c];
      return g.f?.[k] === undefined || !(typeof was === "number" && typeof now === "number" ? Math.abs(was - now) <= Math.max(1e-6, Math.abs(was) * 1e-9) : String(was) === String(now));
    });
    if (!bad.length) return { grid: g, plain: all - Object.keys(f).length };
    // (one that is only wrong because of another one is right again once that one is a number)
    const wrong = new Set(bad), first = bad.filter((k) => !cellsOf(f[k]).some(([r, c]) => wrong.has(`${r},${c}`))), out = new Set(first.length ? first : bad);
    f = Object.fromEntries(Object.entries(f).filter(([k]) => !out.has(k)));
  }
  return { grid: readGrid({ columns: raw.columns, rows: raw.rows, cf: raw.cf }), plain: all };
}
const n = (k: number, one: string) => `${k.toLocaleString("en-US")} ${one}${k === 1 ? "" : "s"}`;
const cutLine = (rows: number, cols: number) => [rows > ROWS ? `It has ${n(rows, "row")}, and I brought in the first ${ROWS.toLocaleString("en-US")}.` : "", cols > COLS ? `It has ${n(cols, "column")}, and I brought in the first ${COLS}.` : ""];
/** A date and a leading zero (a zip code, an ID) stay as they are written; what is plainly a number is one. */
const plainNumber = (s: string) => (/^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(s) ? Number(s) : null);

function fromCsv(buf: Buffer): SheetIn | null {
  const text = buf.toString("utf8").slice(0, 20e6), first = text.slice(0, 5000).split(/\r?\n/)[0], lines = (text.match(/\n/g)?.length ?? 0) + (/\n\s*$/.test(text) ? 0 : 1);
  const read = csvRows(text, first.includes("\t") && !first.includes(",") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",").filter((r) => r.some((c) => c.trim()));
  if (!read.length) return null;
  const wide = Math.max(...read.map((r) => r.length)), cf: Record<string, Fmt> = {};
  const rows = read.slice(1, ROWS + 1).map((r, i) => Array.from({ length: Math.min(wide, COLS) }, (_, j): string | number => {
    const s = (r[j] ?? "").trim(), v = plainNumber(s) ?? (/[$%]|\d,\d{3}/.test(s) ? numberIn(s) : null);
    if (v === null) return s;
    if (/[$%]/.test(s)) cf[`${i},${j}`] = s.includes("$") ? "money" : "percent";
    return v;
  }));
  // ("=..." in a CSV is somebody's words, not a formula to run)
  const grid = readGrid({ columns: Array.from({ length: Math.min(wide, COLS) }, (_, j) => read[0][j] ?? ""), rows: rows.map((r) => r.map((c) => (typeof c === "string" ? c.replace(/^=+\s*/, "") : c))), cf });
  // (the reader stops after 2,000 lines: past that the file's own lines are counted)
  return grid && { grid, said: cutLine(read.length > 1999 ? Math.max(read.length, lines) - 1 : read.length - 1, wide).filter(Boolean).join(" ") };
}
function fromXlsx(buf: Buffer): SheetIn | null {
  const files = zipEntries(buf);
  const read = (name: string) => { const e = files.get(name); if (!e) return ""; const raw = e.data(); return (e.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: OPEN })).toString("utf8"); };
  const attr = (x: string, a: string) => unxml(new RegExp(`\\s${a}="([^"]*)"`).exec(x)?.[1] ?? "");
  const words = (x: string) => [...x.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => unxml(m[1])).join("");
  const book = read("xl/workbook.xml"), where = new Map([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target").replace(/^\/?(?:xl\/)?/, "xl/")]));
  const sheets = [...book.matchAll(/<sheet\s[^>]*>/g)].map((m, i) => ({ name: attr(m[0], "name"), file: where.get(attr(m[0], "r:id")) ?? `xl/worksheets/sheet${i + 1}.xml` })).filter((s) => files.has(s.file));
  const shared = read("xl/sharedStrings.xml").split("</si>").map(words), kind = looks(read("xl/styles.xml")), old = /date1904="(?:1|true)"/.test(book);
  for (const [at, s] of sheets.entries()) {
    const xml = read(s.file), cells: { r: number; c: number; v: string | number; f?: string; look: "" | Fmt }[] = [], fills = new Map<string, { f: string; r: number; c: number }>();
    let rowNo = 0, most = 0, wide = 0, lost = 0;
    for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      rowNo = Number(attr(` ${row[1]}`, "r")) || rowNo + 1;
      let col = -1;
      for (const m of (row[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\sr="([A-Z]+)\d+"/.exec(` ${m[1]}`)?.[1], t = attr(` ${m[1]}`, "t"), body = m[2] ?? "", v = unxml(/<v(?:\s[^>]*)?>([^<]*)<\/v>/.exec(body)?.[1] ?? "");
        col = ref ? colAt(ref) : col + 1;
        const text = t === "s" ? shared[Number(v)] ?? "" : t === "inlineStr" ? words(body) : t === "b" ? (v === "1" ? "TRUE" : "FALSE") : v;
        const fx = /<f\b([^>]*?)(?:\/>|>([^<]*)<\/f>)/.exec(body), si = fx && /t="shared"/.test(fx[1]) ? attr(` ${fx[1]}`, "si") : "";
        if (!text.trim() && !fx) continue;
        (most = Math.max(most, rowNo)), (wide = Math.max(wide, col + 1));
        if (si && fx![2]) fills.set(si, { f: unxml(fx![2]), r: rowNo, c: col });
        if (rowNo > ROWS + 1 || col >= COLS) continue;
        const num = !t || t === "n" ? Number(text) : NaN, look = kind[Number(attr(` ${m[1]}`, "s")) || 0] ?? "", from = si ? fills.get(si) : undefined;
        const f = fx ? (/t="(?:array|dataTable)"/.test(fx[1]) ? "" : fx[2] ? unxml(fx[2]) : from ? moved(from.f, rowNo - from.r, col - from.c) : "") : undefined;
        if (f === "") lost++;
        const isNum = text.trim() !== "" && Number.isFinite(num);
        cells.push({ r: rowNo, c: col, v: isNum ? (look === "date" ? dayOf(num, old) : num) : text, ...(f ? { f } : {}), look: isNum && look !== "date" ? look : "" });
      }
    }
    if (!cells.length) continue;
    // (row 1 stays row 1, blank or not: the formulas count from there)
    const W = Math.min(wide, COLS), rows: (string | number)[][] = Array.from({ length: Math.min(most, ROWS + 1) - 1 }, () => Array<string | number>(W).fill("")), columns = Array<string>(W).fill(""), f: Record<string, string> = {}, cf: Record<string, Fmt> = {};
    for (const x of cells) {
      if (x.r === 1) { columns[x.c] = String(x.v); continue; }
      rows[x.r - 2][x.c] = x.v;
      if (x.f) f[`${x.r - 2},${x.c}`] = x.f;
      if (x.look) cf[`${x.r - 2},${x.c}`] = x.look;
    }
    // words that look like a formula are words
    for (const [i, r] of rows.entries()) r.forEach((v, j) => { if (typeof v === "string" && v[0] === "=" && !f[`${i},${j}`]) r[j] = v.replace(/^=+\s*/, ""); });
    const { grid, plain } = honest({ columns, rows, f, cf });
    if (!grid) return null;
    const gone = plain + lost, others = sheets.filter((_, i) => i !== at).length;
    return { grid, said: [...cutLine(most - 1, wide), others ? `Your file has ${sheets.length} sheets, and this is “${s.name}”.` : "", gone ? `${n(gone, "formula")} came in as the plain number ${gone === 1 ? "it" : "they"} showed.` : ""].filter(Boolean).join(" ") };
  }
  return null;
}
/** null: there is nothing in it that can be read as a table. */
export function sheetIn(buf: Buffer): SheetIn | null {
  try {
    return buf.length > 3 && buf.readUInt32BE(0) === 0x504b0304 ? fromXlsx(buf) : fromCsv(buf);
  } catch {
    return null; // (damaged, or far too big)
  }
}
