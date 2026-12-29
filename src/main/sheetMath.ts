// The sums in a spreadsheet Milo makes. He writes real formulas (=SUM(B2:B6)); this works them out so the table in the chat
// shows the answer, and the Excel file keeps the formula. Only sums and simple tests: anything that could fetch, link or run
// something isn't a formula here, it stays plain words. Pure (tests/sheetMath.test.ts).
export type Grid = { columns: string[]; rows: (string | number)[][]; /** "row,col" (from 0, without the header) to the formula, without its "=" */ f?: Record<string, string>; fmt?: Fmt[]; /** "row,col" of a cell that isn't written like its column: one 8% among plain numbers */ cf?: Record<string, Fmt> };
export type Fmt = "text" | "number" | "money" | "percent" | "date";
export const FMTS: Fmt[] = ["text", "number", "money", "percent", "date"];
const FN: Record<string, (v: number[], all: Val[]) => number> = {
  SUM: (v) => v.reduce((a, b) => a + b, 0),
  AVERAGE: (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN),
  MIN: (v) => (v.length ? Math.min(...v) : 0),
  MAX: (v) => (v.length ? Math.max(...v) : 0),
  COUNT: (v) => v.length,
  COUNTA: (_v, all) => all.filter((x) => x !== "").length,
  PRODUCT: (v) => v.reduce((a, b) => a * b, 1),
  MEDIAN: (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; },
  STDEV: (v) => { const m = v.reduce((a, b) => a + b, 0) / v.length; return v.length > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)) : NaN; },
  ABS: (v) => Math.abs(v[0]),
  SQRT: (v) => Math.sqrt(v[0]),
  ROUND: (v) => { const k = 10 ** (v[1] ?? 0); return (Math.sign(v[0]) * Math.round(Math.abs(v[0]) * k + 1e-9)) / k; },
};
type Val = number | string | boolean;
type Tok = { k: "n" | "s" | "id" | "op"; v: string };
function tokens(s: string): Tok[] | null {
  const out: Tok[] = [];
  for (let i = 0; i < s.length; ) {
    const r = s.slice(i), m = r.match(/^\s+/) ?? r.match(/^(\d+(?:\.\d+)?|\.\d+)/) ?? r.match(/^"((?:[^"]|"")*)"/) ?? r.match(/^\$?[A-Za-z]{1,8}\$?\d*/) ?? r.match(/^(?:<=|>=|<>|[-+*/^(),:<>=&%])/);
    if (!m) return null;
    const v = m[0];
    if (/^\s/.test(v)) void 0;
    else if (v[0] === '"') out.push({ k: "s", v: m[1].replace(/""/g, '"') });
    else if (/^[\d.]/.test(v)) out.push({ k: "n", v });
    else if (/^[$A-Za-z]/.test(v)) out.push({ k: "id", v: v.replace(/\$/g, "").toUpperCase() });
    else out.push({ k: "op", v });
    i += v.length;
  }
  return out;
}
const colOf = (s: string) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
/** What a cell holds as a number: "$1,200" and "85%" count, words don't. */
export function numberIn(v: Val | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const m = v.trim().match(/^(-?)\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?\s*(%?)$/);
  if (!m || (!m[2] && !m[3])) return null;
  const n = Number(`${m[1]}${(m[2] ?? "0").replace(/,/g, "")}${m[3] ?? ""}`);
  return m[4] ? n / 100 : n;
}
/** Is this a formula we can stand behind? */
export function formulaOk(src: string): boolean {
  if (!src.trim() || src.length >= 400) return false;
  try {
    work(src, () => 1); // (read to the end, with a 1 in every cell)
    return true;
  } catch (e) {
    return !(e instanceof Bad);
  }
}
/** Not a formula at all (and not just one with no answer, like 1/0). */
class Bad extends Error {}
/** How many things each one takes. */
const TAKES: Record<string, [number, number]> = { IF: [2, 3], ROUND: [2, 2], ABS: [1, 1], SQRT: [1, 1] };
/** The cells a formula looks at. */
export function cellsOf(src: string): [number, number][] {
  const out: [number, number][] = [], at = (s: string): [number, number] => { const m = s.replace(/\$/g, "").toUpperCase().match(/^([A-Z]+)(\d+)$/)!; return [Number(m[2]) - 2, colOf(m[1])]; };
  for (const m of src.replace(/"(?:[^"]|"")*"/g, "").matchAll(/(\$?[A-Za-z]{1,2}\$?\d{1,4})(?::(\$?[A-Za-z]{1,2}\$?\d{1,4}))?/g)) {
    const [r1, c1] = at(m[1]), [r2, c2] = m[2] ? at(m[2]) : [r1, c1];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2) && out.length < 20_000; r++) for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) out.push([r, c]);
  }
  return out;
}
function work(src: string, cell: (r: number, c: number) => Val): Val {
  const t = tokens(src);
  if (!t) throw new Bad();
  let i = 0, dry = false; // dry: the side of an IF that isn't taken is only read, so 1/0 in it is no error
  const is = (v: string) => t[i]?.k === "op" && t[i].v === v, eat = (v: string) => { if (!is(v)) throw new Bad(); i++; };
  const num = (v: Val): number => { const n = v === "" ? 0 : typeof v === "boolean" ? Number(v) : numberIn(v); if (n === null) { if (dry) return 1; throw new Error("words"); } return n; };
  const ref = (s: string): [number, number] => { const m = s.match(/^([A-Z]{1,2})([1-9]\d{0,3})$/); if (!m) throw new Bad(); return [Number(m[2]) - 1, colOf(m[1])]; };
  const args = (): (Val[] & { ref?: true })[] => {
    const out: (Val[] & { ref?: true })[] = [];
    eat("(");
    while (!is(")")) {
      if (t[i]?.k === "id" && t[i + 1]?.v === ":" && t[i + 2]?.k === "id") {
        const [r1, c1] = ref(t[i].v), [r2, c2] = ref(t[i + 2].v), l: Val[] = [];
        if ((Math.abs(r2 - r1) + 1) * (Math.abs(c2 - c1) + 1) > 20_000) throw new Error("big");
        for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) l.push(dry ? 1 : cell(r, c));
        i += 3;
        out.push(l);
      } else if (t[i]?.k === "id" && (t[i + 1]?.v === "," || t[i + 1]?.v === ")")) out.push(Object.assign([dry ? (ref(t[i++].v), 1) : cell(...ref(t[i++].v))], { ref: true as const }));
      else out.push([test()]);
      if (is(",")) i++;
      else if (!is(")")) throw new Bad();
    }
    eat(")");
    return out;
  };
  const atom = (): Val => {
    const x = t[i++];
    if (!x) throw new Bad();
    if (x.k === "n") return Number(x.v);
    if (x.k === "s") return x.v;
    if (x.k === "op" && x.v === "(") { const v = test(); eat(")"); return v; }
    if (x.k === "id" && x.v === "IF" && is("(")) {
      eat("(");
      const was = dry, yes = Boolean(test());
      eat(",");
      dry = was || !yes;
      const a = test();
      let b: Val = false;
      dry = was || yes;
      if (is(",")) (i++, (b = test()));
      dry = was;
      eat(")");
      return yes ? a : b;
    }
    if (x.k === "id" && is("(")) {
      const a = args(), [least, most] = TAKES[x.v] ?? [1, 30];
      if (a.length < least || a.length > most) throw new Bad();
      const f = FN[x.v];
      if (!f) throw new Bad();
      const all = a.flat(), nums = a.flatMap((g) => (g.length !== 1 || (g.ref && !(x.v in TAKES)) ? g.flatMap((v) => (typeof v === "boolean" ? [] : v === "" ? [] : numberIn(v) ?? [])) : g[0] === "" ? (x.v in TAKES ? [0] : []) : [num(g[0])])), v = f(nums, all);
      if (!Number.isFinite(v)) { if (dry) return 1; throw new Error("none"); }
      return v;
    }
    if (x.k === "id") { const at = ref(x.v); return dry ? 1 : cell(...at); }
    throw new Bad();
  };
  const post = (): Val => { let v = atom(); while (is("%")) (i++, (v = num(v) / 100)); return v; };
  const unary = (): Val => { if (is("-")) return i++, -num(unary()); if (is("+")) return i++, unary(); return post(); };
  const pow = (): Val => { let v = unary(); while (is("^")) (i++, (v = num(v) ** num(unary()))); return v; };
  const mul = (): Val => { let v = pow(); while (is("*") || is("/")) { const d = t[i++].v === "/", w = num(pow()); if (d && !w && !dry) throw new Error("div"); v = d ? num(v) / (w || 1) : num(v) * w; } return v; };
  const add = (): Val => { let v = mul(); while (is("+") || is("-")) v = t[i++].v === "+" ? num(v) + num(mul()) : num(v) - num(mul()); return v; };
  const cat = (): Val => { let v = add(); while (is("&")) (i++, (v = `${v}${add()}`)); return v; };
  const test = (): Val => {
    const a = cat();
    if (!["=", "<>", "<", ">", "<=", ">="].some(is)) return a;
    const o = t[i++].v, b = cat(), blank = (p: Val, q: Val) => (p === "" && typeof q === "number" ? 0 : numberIn(p)), x = blank(a, b), y = blank(b, a), l = x !== null && y !== null ? x - y : String(a).toLowerCase().localeCompare(String(b).toLowerCase());
    return o === "=" ? l === 0 : o === "<>" ? l !== 0 : o === "<" ? l < 0 : o === ">" ? l > 0 : o === "<=" ? l <= 0 : l >= 0;
  };
  const v = test();
  if (i !== t.length) throw new Bad();
  return v;
}
/** Every formula worked out, in place of what the cell showed. One that can't be shows a dash, never a made-up number. */
/** Does this cell's formula count itself, on its own or by way of others? */
export function loops(g: Grid, r: number, c: number): boolean {
  const me = `${r},${c}`, seen = new Set<string>(), next = (k: string): boolean => {
    if (seen.has(k)) return false;
    seen.add(k);
    const f = g.f?.[k];
    return f !== undefined && cellsOf(f).some(([a, b]) => `${a},${b}` === me || next(`${a},${b}`));
  };
  return next(me);
}
export function calc<T extends Grid>(g: T): T {
  if (!g.f || !Object.keys(g.f).length) return g;
  const rows = g.rows.map((r) => [...r]), done = new Map<string, Val>(), busy = new Set<string>();
  const cell = (r: number, c: number): Val => {
    if (r === 0) return g.columns[c] ?? "";
    const key = `${r - 1},${c}`, f = g.f![key];
    if (f === undefined) return rows[r - 1]?.[c] ?? "";
    if (done.has(key)) return done.get(key)!;
    if (busy.has(key)) throw new Error("circle");
    busy.add(key);
    try {
      const v = work(f, cell), out = typeof v === "number" ? Math.round(v * 1e10) / 1e10 : v;
      done.set(key, out);
      return out;
    } finally {
      busy.delete(key);
    }
  };
  for (const key of Object.keys(g.f)) {
    const [r, c] = key.split(",").map(Number);
    if (!rows[r]) continue;
    let v: Val;
    try { v = cell(r + 1, c); } catch { v = "-"; }
    rows[r][c] = typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v;
  }
  return { ...g, rows };
}
/** A cell as it is read: $1,240.50, 85%, 3.67. */
export function shown(v: string | number | undefined, fmt: Fmt | undefined): string {
  if (v === undefined || v === null) return "";
  const n = typeof v === "number" ? v : null;
  if (n === null) return String(v);
  if (fmt === "money") return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
  if (fmt === "percent") return `${+(n * 100).toFixed(1)}%`;
  return Math.abs(n) >= 10_000 ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : `${+n.toFixed(Math.abs(n) < 1 ? 4 : 2)}`;
}
/** A table from anywhere, checked: cells that start with "=" become formulas when they are ones we know, plain words when not. */
/** ROUND(x) is written ROUND(x,0): Excel wants both. */
function fixUp(s: string): string {
  if (s[0] !== "=") return s;
  for (let from = 0, m; (m = s.slice(from).match(/\bROUND\(/i)); ) {
    const at = from + m.index! + m[0].length;
    let deep = 1, comma = false, i = at;
    for (; i < s.length && deep; i++) { if (s[i] === "(") deep++; else if (s[i] === ")") deep--; else if (s[i] === "," && deep === 1) comma = true; }
    if (!deep && !comma) s = `${s.slice(0, i - 1)},0${s.slice(i - 1)}`;
    from = at;
  }
  return s;
}
/** The same formulas after a row was put in (1) or taken out (-1) at this place. (pure) */
export function shiftRows(f: Record<string, string>, at: number, by: 1 | -1): Record<string, string> {
  return Object.fromEntries(Object.entries(f).flatMap(([k, x]) => {
    const [r, c] = k.split(",").map(Number);
    if (by < 0 && r === at) return [];
    let bad = false;
    const move = (_a: string, col: string, d: string, n: string) => { const row = Number(n) - 2; if (by < 0 && row === at) bad = true; return `${col}${d}${row >= at && !(by < 0 && row === at) ? Number(n) + by : n}`; };
    // (the end of a range that was the row taken out moves up to the one before it)
    const now = x.split(/("(?:[^"]|"")*")/).map((s, i) => (i % 2 ? s : s.replace(/(\$?[A-Za-z]{1,2})(\$?)(\d{1,4}):(\$?[A-Za-z]{1,2})(\$?)(\d{1,4})/g, (_m, a, d, n, b, e, o) => { const p = Number(n) - 2, q = Number(o) - 2; if (by < 0 && p === at && q === at) bad = true; return by < 0 ? `${a}${d}${p > at ? Number(n) - 1 : n}\u0000${b}${e}${q >= at ? Number(o) - 1 : o}` : `${a}${d}${p >= at ? Number(n) + 1 : n}\u0000${b}${e}${q >= at ? Number(o) + 1 : o}`; }).split(/([^\s,()+*/^&=<>-]*\u0000[^\s,()+*/^&=<>-]*)/).map((u, j) => (j % 2 ? u.replace("\u0000", ":") : u.replace(/(\$?[A-Za-z]{1,2})(\$?)(\d{1,4})\b/g, move))).join(""))).join("");
    return bad ? [] : [[`${r + (r >= at ? by : 0)},${c}`, now]];
  }));
}
export function readGrid(v: unknown): Grid | null {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const columns = (Array.isArray(o.columns) ? o.columns : []).slice(0, 40).map((c) => String(c ?? "").replace(/\s+/g, " ").trim().slice(0, 120));
  if (!columns.length) return null;
  const f: Record<string, string> = {}, kept = (o.f && typeof o.f === "object" ? o.f : {}) as Record<string, unknown>;
  const rows = (Array.isArray(o.rows) ? o.rows : []).slice(0, 1000).map((r, i) =>
    columns.map((_, j): string | number => {
      const c = Array.isArray(r) ? r[j] : "", k = `${i},${j}`, had = typeof kept[k] === "string" ? fixUp(`=${kept[k]}`).slice(1) : undefined;
      if (typeof had === "string" && formulaOk(had)) f[k] = had;
      if (typeof c === "number") return Number.isFinite(c) ? c : "";
      const s = fixUp(String(c ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, 1000));
      if (s[0] === "=") return formulaOk(s.slice(1)) ? ((f[k] = s.slice(1)), 0) : s.replace(/^=+\s*/, "");
      return s;
    })
  );
  const fmt = columns.map((_, j) => { const x = (Array.isArray(o.fmt) ? o.fmt : [])[j] as Fmt; return FMTS.includes(x) ? x : "text"; });
  // "$1,200" and "85%" in a money or percent column are numbers, so the sums count them
  for (const r of rows) for (let j = 0; j < columns.length; j++) if (fmt[j] !== "text" && fmt[j] !== "date" && typeof r[j] === "string") { const n = numberIn(r[j]); if (n !== null) r[j] = n; }
  const cf: Record<string, Fmt> = {};
  for (const [k, x] of Object.entries((o.cf && typeof o.cf === "object" ? o.cf : {}) as Record<string, unknown>)) if (/^\d{1,4},\d{1,2}$/.test(k) && FMTS.includes(x as Fmt)) { const [r, c] = k.split(",").map(Number); if (typeof rows[r]?.[c] === "number") cf[k] = x as Fmt; }
  // a number written as words that a formula counts is a number, here and in Excel
  for (const [r, c] of Object.values(f).flatMap(cellsOf)) {
    const v = rows[r]?.[c];
    if (typeof v !== "string" || f[`${r},${c}`] !== undefined || fmt[c] === "date") continue;
    const n = numberIn(v);
    if (n === null) continue;
    rows[r][c] = n;
    if (fmt[c] === "text" && /[$%]/.test(v)) cf[`${r},${c}`] = v.includes("$") ? "money" : "percent";
  }
  // a whole column written one way is that way, sums and all; one odd cell in it is only itself
  for (let j = 0; j < columns.length; j++) {
    const nums = rows.flatMap((r, i) => (typeof r[j] === "number" && f[`${i},${j}`] === undefined ? [cf[`${i},${j}`]] : []));
    if (fmt[j] === "text" && nums[0] && nums.every((x) => x === nums[0])) { fmt[j] = nums[0]; for (let i = 0; i < rows.length; i++) delete cf[`${i},${j}`]; }
  }
  return calc({ columns, rows, ...(Object.keys(f).length ? { f } : {}), fmt, ...(Object.keys(cf).length ? { cf } : {}) });
}
