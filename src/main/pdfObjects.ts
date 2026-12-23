// Reads the inside of a PDF: its objects, its streams and its pages. Used by pdfText.ts only. Pure: bytes in.
//
// pdf-lib is not used for this step on purpose. Its parser goes back over the same bytes again and again on a broken
// file (an 80 KB file of percent signs holds it for 14 seconds, a 12 MB one for days, with Milo frozen), and it
// unpacks object streams with no size limit. A course file is untrusted, so here every step costs from one budget
// (Meter), every unpacked stream has a size limit, and nothing is read twice.
import zlib from "node:zlib";

/** A name keeps its slash ("/Type"), so it can't be mistaken for a text (Str). */
export class Str { constructor(readonly s: string) {} }
export class Ref { constructor(readonly n: number) {} }
export class Op { constructor(readonly op: string) {} }
export type Dict = Map<string, Obj>;
export class Stream { constructor(readonly dict: Dict, readonly raw: Buffer) {} }
export type Obj = null | boolean | number | string | Str | Ref | Op | Stream | Dict | Obj[];
export const isDict = (o: Obj | undefined): o is Dict => o instanceof Map;

/** Thrown when a file costs more than any real one: caught in pdfPages, never by a caller of it. */
export class TooMuch extends Error {}
export const STREAM_MAX = 32e6;
/** What one file may cost: bytes parsed as objects, and bytes unpacked. */
export class Meter {
  constructor(public parse: number, public unpack: number) {}
  parsed(n: number) { if ((this.parse -= n) < 0) throw new TooMuch("parse"); }
  unpacked(n: number) { if ((this.unpack -= n) < 0) throw new TooMuch("unpack"); }
}

// ---------- the words of the file format ----------
const SPACE = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;
/** 1 = part of a word or a number (not a space, not one of ()<>[]{}/%). */
const WORD = new Uint8Array(256).fill(1);
for (let c = 0; c < 256; c++) if (SPACE[c]) WORD[c] = 0;
for (const c of "()<>[]{}/%") WORD[c.charCodeAt(0)] = 0;
const digit = (c: number) => c >= 48 && c <= 57;
const hexOf = (c: number) => (digit(c) ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1);
const DEPTH = 60;
const CLOSE = new Op("]");
const END = new Op(">>");

/** One pass over bytes, one object or operator at a time. `refs`: "5 0 R" is a reference (not so inside a page). */
export class Lexer {
  constructor(readonly b: Buffer, public p = 0, private readonly refs = false) {}
  skip() {
    const { b } = this;
    for (; this.p < b.length; this.p++) {
      const c = b[this.p];
      if (c === 37) while (this.p + 1 < b.length && b[this.p + 1] !== 10 && b[this.p + 1] !== 13) this.p++; // a comment
      else if (!SPACE[c]) return;
    }
  }
  /** The next thing, or undefined at the end. */
  read(depth = 0): Obj | undefined {
    if (depth > DEPTH) throw new TooMuch("nested");
    const { b } = this;
    for (;;) {
      this.skip();
      if (this.p >= b.length) return undefined;
      const c = b[this.p];
      if (digit(c) || c === 43 || c === 45 || c === 46) return this.number();
      if (c === 47) return this.name();
      if (c === 40) return this.text();
      if (c === 91) return this.list(depth);
      if (c === 93) return this.p++, CLOSE;
      if (c === 60) return b[this.p + 1] === 60 ? this.dict(depth) : this.hex();
      if (c === 62 && b[this.p + 1] === 62) return (this.p += 2), END;
      if (!WORD[c]) { this.p++; continue; } // a stray ) > { }
      const from = this.p;
      while (this.p < b.length && WORD[b[this.p]]) this.p++;
      const w = b.toString("latin1", from, Math.min(this.p, from + 40));
      return w === "true" ? true : w === "false" ? false : w === "null" ? null : new Op(w);
    }
  }
  private number(): number | Ref {
    const { b } = this;
    const from = this.p;
    let whole = true;
    let v = 0;
    for (; this.p < b.length; this.p++) {
      const c = b[this.p];
      if (digit(c)) v = v * 10 + c - 48;
      else if (c === 43 || c === 45 || c === 46) whole = false;
      else break;
    }
    if (!whole) {
      const n = parseFloat(b.toString("latin1", from, Math.min(this.p, from + 40)).replace(/^[-+]*-/, "-"));
      return Number.isFinite(n) ? n : 0;
    }
    if (!this.refs || v > 1e9) return Number.isFinite(v) ? v : 0;
    let q = this.p;
    const gap = () => { const s = q; while (q < s + 20 && SPACE[b[q]]) q++; return q > s; };
    if (!gap() || !digit(b[q])) return v;
    for (const s = q; q < s + 5 && digit(b[q]); ) q++;
    if (!gap() || b[q] !== 82 || (q + 1 < b.length && WORD[b[q + 1]])) return v;
    this.p = q + 1;
    return new Ref(v);
  }
  private name(): string {
    const { b } = this;
    const from = this.p++;
    while (this.p < b.length && WORD[b[this.p]]) this.p++;
    const s = b.toString("latin1", from, Math.min(this.p, from + 200));
    return s.includes("#") ? s.replace(/#([0-9a-fA-F]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16))) : s;
  }
  private text(): Str {
    const { b } = this;
    // where it ends first, so it is one buffer of the right size
    let end = this.p + 1;
    for (let deep = 1; end < b.length; end++) {
      if (b[end] === 92) end++;
      else if (b[end] === 40) deep++;
      else if (b[end] === 41 && --deep === 0) break;
    }
    const out = Buffer.allocUnsafe(Math.min(end, b.length) - this.p);
    let n = 0;
    for (this.p++; this.p < end && this.p < b.length; this.p++) {
      let c = b[this.p];
      if (c === 92) {
        c = b[++this.p];
        if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let k = 0; k < 2 && b[this.p + 1] >= 48 && b[this.p + 1] <= 55; k++) v = v * 8 + b[++this.p] - 48;
          c = v & 255;
        } else if (c === 13 || c === 10) {
          if (c === 13 && b[this.p + 1] === 10) this.p++;
          continue; // a line cut in two
        } else c = c === 110 ? 10 : c === 114 ? 13 : c === 116 ? 9 : c === 98 ? 8 : c === 102 ? 12 : c;
      }
      if (c !== undefined) out[n++] = c;
    }
    this.p = Math.min(end + 1, b.length);
    return new Str(out.toString("latin1", 0, n));
  }
  private hex(): Str {
    const { b } = this;
    const found = b.indexOf(62, this.p);
    const end = found < 0 ? b.length : found;
    const out = Buffer.allocUnsafe(((end - this.p) >> 1) + 1);
    let n = 0;
    let half = -1;
    for (let i = this.p + 1; i < end; i++) {
      const h = hexOf(b[i]);
      if (h < 0) continue;
      if (half < 0) half = h;
      else (out[n++] = half * 16 + h), (half = -1);
    }
    this.p = Math.min(end + 1, b.length);
    if (half >= 0) out[n++] = half * 16;
    return new Str(out.toString("latin1", 0, n));
  }
  private list(depth: number): Obj[] {
    const out: Obj[] = [];
    this.p++;
    for (;;) {
      const o = this.read(depth + 1);
      if (o === undefined || o === CLOSE) return out;
      if (o === END) return (this.p -= 2), out; // the ] is missing
      out.push(o);
    }
  }
  private dict(depth: number): Dict {
    const out: Dict = new Map();
    this.p += 2;
    for (;;) {
      const k = this.read(depth + 1);
      if (k === undefined || k === END) return out;
      if (typeof k !== "string") continue;
      const v = this.read(depth + 1);
      if (v === undefined || v === END) return out;
      out.set(k, v instanceof Op ? null : v);
    }
  }
}

// ---------- streams ----------
/** Zip data without its checksum: a file with a wrong or missing one (cut off by a bad writer) still reads. */
function inflate(b: Buffer, max: number): Buffer {
  const o = { maxOutputLength: max, finishFlush: zlib.constants.Z_SYNC_FLUSH };
  const head = b.length > 2 && (b[0] & 15) === 8 && ((b[0] << 8) | b[1]) % 31 === 0;
  return zlib.inflateRawSync(head ? b.subarray(2) : b, o);
}
function lzw(b: Buffer, early: number, max: number): Buffer {
  let out = Buffer.allocUnsafe(Math.min(max, Math.max(1024, b.length * 4)));
  let n = 0;
  // every code is a stretch of what was written before it: where it starts and how long it is
  const at = new Int32Array(4097);
  const len = new Int32Array(4097);
  let next = 258;
  let width = 9;
  let last = -1;
  let acc = 0;
  let bits = 0;
  for (let i = 0; ; ) {
    while (bits < width && i < b.length) (acc = ((acc << 8) | b[i++]) & 0xffffff), (bits += 8);
    if (bits < width) break;
    const code = (acc >>> (bits - width)) & ((1 << width) - 1);
    bits -= width;
    if (code === 257) break;
    if (code === 256) { (next = 258), (width = 9), (last = -1); continue; }
    const start = n;
    if (code > next || (code === next && last < 0)) break; // not a code this file can have
    const size = code < 256 ? 1 : code < next ? len[code] : n - last + 1;
    if (n + size > max) throw new TooMuch("stream");
    if (n + size > out.length) {
      const more = Buffer.allocUnsafe(Math.min(max, Math.max(n + size, out.length * 2)));
      out.copy(more, 0, 0, n);
      out = more;
    }
    if (code < 256) out[n++] = code;
    else for (let k = code < next ? at[code] : last, e = k + size; k < e; k++) out[n++] = out[k];
    if (last >= 0 && next < 4096) (at[next] = last), (len[next] = start - last + 1), next++;
    last = start;
    width = next + early >= 2048 ? 12 : next + early >= 1024 ? 11 : next + early >= 512 ? 10 : 9;
  }
  return out.subarray(0, n);
}
function ascii85(b: Buffer, max: number): Buffer {
  const out = Buffer.allocUnsafe(Math.min(max, b.length * 4) + 8);
  let v = 0;
  let n = 0;
  let to = 0;
  const put = (k: number) => {
    if (to + k > max) throw new TooMuch("stream");
    for (let i = 0; i < k; i++) out[to++] = Math.floor(v / 256 ** (3 - i)) & 255;
  };
  for (const c of b) {
    if (c === 126) break; // ~>
    if (c === 122 && n === 0) (v = 0), put(4); // z: four zeros
    if (c < 33 || c > 117) continue;
    v = v * 85 + c - 33;
    if (++n === 5) put(4), (v = 0), (n = 0);
  }
  if (n > 1) {
    for (let i = n; i < 5; i++) v = v * 85 + 84;
    put(n - 1);
  }
  return out.subarray(0, to);
}
function runLength(b: Buffer, max: number): Buffer {
  const parts: Buffer[] = [];
  let n = 0;
  for (let i = 0; i < b.length && b[i] !== 128; ) {
    const c = b[i++];
    const p = c < 128 ? b.subarray(i, i + c + 1) : Buffer.alloc(257 - c, b[i] ?? 0);
    i += c < 128 ? c + 1 : 1;
    if ((n += p.length) > max) throw new TooMuch("stream");
    parts.push(p);
  }
  return Buffer.concat(parts);
}
/** Undoes the "difference from the row above" step (the file's own tables are saved that way). */
function unpredict(b: Buffer, kind: number, colors: number, bits: number, columns: number): Buffer {
  const step = Math.max(1, (colors * bits) >> 3);
  const row = (columns * colors * bits + 7) >> 3;
  if (kind < 2 || !(row > 0 && row < 1e6)) return b;
  if (kind === 2) {
    if (bits !== 8) return b;
    const out = Buffer.from(b);
    for (let i = 0; i < out.length; i++) if (i % row >= step) out[i] = (out[i] + out[i - step]) & 255;
    return out;
  }
  const rows = Math.ceil(b.length / (row + 1));
  const out = Buffer.alloc(rows * row);
  for (let r = 0; r < rows; r++) {
    const f = b[r * (row + 1)];
    const at = r * row;
    for (let i = 0; i < row; i++) {
      const left = i >= step ? out[at + i - step] : 0;
      const up = r ? out[at + i - row] : 0;
      const corner = r && i >= step ? out[at + i - row - step] : 0;
      let add = 0;
      if (f === 1) add = left;
      else if (f === 2) add = up;
      else if (f === 3) add = (left + up) >> 1;
      else if (f === 4) {
        const p = left + up - corner;
        const [a, c, d] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        add = a <= c && a <= d ? left : c <= d ? up : corner;
      }
      out[at + i] = ((b[r * (row + 1) + 1 + i] ?? 0) + add) & 255;
    }
  }
  return out;
}

// ---------- the file ----------
type Place = { off: number } | { inside: number };
export type Page = { dict: Dict; res: Dict; box: number[] | null; rotate: number };
const num = (o: Obj | undefined, or = 0) => (typeof o === "number" ? o : or);
const PAGES_MAX = 50000;
const OBJECTS_MAX = 1e6;

export class PdfFile {
  private places = new Map<number, Place | null>();
  private kept = new Map<number, Obj>();
  private busy = new Set<number>();
  private packs = new Map<number, { b: Buffer; at: Map<number, number> } | null>();
  private rebuilt = false;
  private base = 0;
  private trailer: Dict = new Map();
  constructor(private readonly b: Buffer, readonly meter: Meter) {}

  /** Finds the file's objects. False: this is not a PDF that can be opened. */
  open(): boolean {
    this.base = this.b.subarray(0, 1024).indexOf("%PDF-");
    if (this.base < 0) return false;
    const tail = Math.max(0, this.b.length - 2048);
    const at = this.b.subarray(tail).lastIndexOf("startxref");
    try {
      if (at >= 0) this.table(num(new Lexer(this.b, tail + at + 9).read(), -1));
    } catch (e) {
      if (e instanceof TooMuch && this.meter.parse < 0) throw e;
    }
    if (!this.locked && !this.root()) this.rebuild();
    return this.locked || !!this.root();
  }
  get locked(): boolean {
    return isDict(this.get(this.trailer.get("/Encrypt")));
  }
  private root(): Dict | null {
    const cat = this.get(this.trailer.get("/Root"));
    const tree = isDict(cat) ? this.get(cat.get("/Pages")) : null;
    return isDict(tree) ? tree : null;
  }

  /** What a reference stands for (null when it's nowhere). */
  get(o: Obj | undefined): Obj {
    for (let hop = 0; o instanceof Ref; hop++) {
      if (hop > 10) return null;
      o = this.object(o.n);
    }
    return o ?? null;
  }
  dict(o: Obj | undefined): Dict | null {
    const d = this.get(o);
    return isDict(d) ? d : d instanceof Stream ? d.dict : null;
  }
  private object(n: number): Obj {
    const had = this.kept.get(n);
    if (had !== undefined) return had;
    if (this.busy.has(n)) return null; // an object that needs itself
    this.busy.add(n);
    try {
      let got = this.fetch(n);
      if (got === undefined && !this.rebuilt) this.rebuild(), (got = this.fetch(n));
      this.kept.set(n, got ?? null);
      return got ?? null;
    } finally {
      this.busy.delete(n);
    }
  }
  /** undefined: the table says it's here, and it isn't. */
  private fetch(n: number): Obj | undefined {
    const p = this.places.get(n);
    if (!p) return null;
    if ("off" in p) return this.parseAt(p.off, n);
    const pack = this.pack(p.inside);
    const at = pack?.at.get(n);
    if (!pack || at === undefined) return undefined;
    const lx = new Lexer(pack.b, at, true);
    const o = lx.read();
    this.meter.parsed(lx.p - at);
    return o instanceof Op ? null : o;
  }
  private parseAt(off: number, n: number): Obj | undefined {
    const b = this.b;
    if (!(off >= 0 && off < b.length)) return undefined;
    const lx = new Lexer(b, off, true);
    const [a, g, w] = [lx.read(), lx.read(), lx.read()];
    if (a !== n || typeof g !== "number" || !(w instanceof Op) || !w.op.startsWith("obj")) return this.meter.parsed(lx.p - off), undefined;
    if (w.op.length > 3) lx.p -= w.op.length - 3; // "obj" with nothing between it and the next word
    const o = lx.read();
    this.meter.parsed(lx.p - off);
    if (o === undefined || o instanceof Op) return null;
    if (!isDict(o)) return o;
    lx.skip();
    if (b.toString("latin1", lx.p, lx.p + 6) !== "stream") return o;
    let from = lx.p + 6;
    if (b[from] === 13 && b[from + 1] === 10) from += 2;
    else if (b[from] === 10 || b[from] === 13) from++;
    const len = num(this.get(o.get("/Length")), -1);
    let to = from + len;
    // the written length is right when "endstream" follows it; else look for that word
    if (len < 0 || to > b.length || !/^\s{0,4}end/.test(b.toString("latin1", to, to + 8))) {
      to = b.indexOf("endstream", from);
      if (to < 0) to = b.length;
      this.meter.parsed((to - from) >> 4); // (a native search: about 16 times cheaper than parsing)
    }
    return new Stream(o, b.subarray(from, to));
  }

  /** The table of where every object is, newest first. */
  private table(start: number) {
    const todo = [start];
    const seen = new Set<number>();
    while (todo.length && seen.size < 1000) {
      const off = todo.shift()!;
      if (!(off >= 0) || seen.has(off)) continue;
      seen.add(off);
      for (const base of this.base ? [0, this.base] : [0]) {
        const t = this.section(off + base);
        if (!t) continue;
        for (const [k, v] of t) if (!this.trailer.has(k)) this.trailer.set(k, v);
        if (typeof t.get("/XRefStm") === "number") todo.unshift(t.get("/XRefStm") as number);
        if (typeof t.get("/Prev") === "number") todo.push(t.get("/Prev") as number);
        break;
      }
    }
  }
  private place(n: number, p: Place | null) {
    if (this.places.size > OBJECTS_MAX) throw new TooMuch("objects");
    if (!this.places.has(n)) this.places.set(n, p);
  }
  private section(off: number): Dict | null {
    const b = this.b;
    if (off >= b.length) return null;
    const lx = new Lexer(b, off, true);
    const first = lx.read();
    if (first instanceof Op && first.op === "xref") {
      for (;;) {
        const a = lx.read();
        if (a instanceof Op && a.op === "trailer") {
          const t = lx.read();
          this.meter.parsed(lx.p - off);
          return t !== undefined && isDict(t) ? t : null;
        }
        const count = lx.read();
        if (typeof a !== "number" || typeof count !== "number") return this.meter.parsed(lx.p - off), null;
        for (let i = 0; i < count; i++) {
          const [at, gen, kind] = [lx.read(), lx.read(), lx.read()];
          if (typeof at !== "number" || typeof gen !== "number" || !(kind instanceof Op)) return this.meter.parsed(lx.p - off), null;
          this.place(a + i, kind.op === "n" ? { off: at + this.base } : null);
        }
      }
    }
    if (typeof first !== "number") return this.meter.parsed(lx.p - off), null;
    const s = this.parseAt(off, first);
    if (!(s instanceof Stream) || s.dict.get("/Type") !== "/XRef") return null;
    const data = this.bytes(s);
    const w = (s.dict.get("/W") as Obj[] | undefined) ?? [];
    if (!data || !Array.isArray(w) || w.length < 3) return null;
    const [w0, w1, w2] = w.map((x) => Math.min(8, Math.max(0, num(x) | 0)));
    const row = w0 + w1 + w2;
    if (!row) return null;
    const index = s.dict.get("/Index");
    const parts = Array.isArray(index) ? index.map((x) => num(x)) : [0, num(s.dict.get("/Size"))];
    const val = (p: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + data[p + i]; return v; };
    let p = 0;
    for (let k = 0; k + 1 < parts.length; k += 2) {
      for (let i = 0; i < parts[k + 1] && p + row <= data.length; i++, p += row) {
        const kind = w0 ? val(p, w0) : 1;
        const v = val(p + w0, w1);
        this.place(parts[k] + i, kind === 1 ? { off: v + this.base } : kind === 2 ? { inside: v } : null);
      }
    }
    return s.dict;
  }

  /** The table is missing or wrong: find every "12 0 obj" in the file instead. */
  private rebuild() {
    this.rebuilt = true;
    const b = this.b;
    this.places = new Map();
    this.kept.clear();
    this.packs.clear();
    const starts: { off: number; n: number }[] = [];
    for (let i = b.indexOf("obj"); i >= 0; i = b.indexOf("obj", i + 3)) {
      let p = i - 1;
      const back = (test: (c: number) => boolean, most: number) => { const s = p; while (p >= 0 && s - p < most && test(b[p])) p--; return s - p; };
      back((c) => !!SPACE[c], 20);
      if (!back(digit, 5) || !back((c) => !!SPACE[c], 20) || !back(digit, 10)) continue;
      const n = Number(b.toString("latin1", p + 1, p + 11).match(/^\d+/)![0]);
      if (starts.length >= OBJECTS_MAX) break;
      starts.push({ off: p + 1, n });
      this.places.set(n, { off: p + 1 }); // the last one written is the one that counts
    }
    const holder = (at: number) => {
      let lo = 0;
      let hi = starts.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m].off <= at) lo = m + 1; else hi = m; }
      return lo ? starts[lo - 1] : null;
    };
    const trailers: Dict[] = [];
    for (let i = b.indexOf("trailer"); i >= 0; i = b.indexOf("trailer", i + 7)) {
      const lx = new Lexer(b, i + 7, true);
      lx.skip();
      if (b[lx.p] !== 60) continue;
      const t = lx.read();
      this.meter.parsed(lx.p - i);
      if (t !== undefined && isDict(t)) trailers.push(t);
    }
    const each = (word: string, fn: (s: { off: number; n: number }) => void) => {
      let last = -1;
      for (let i = b.indexOf(word); i >= 0; i = b.indexOf(word, i + word.length)) {
        const s = holder(i);
        if (s && s.off !== last) (last = s.off), fn(s);
      }
    };
    each("/XRef", ({ off, n }) => { const s = this.parseAt(off, n); if (s instanceof Stream && s.dict.get("/Type") === "/XRef") trailers.push(s.dict); });
    const direct = new Set(this.places.keys());
    each("/ObjStm", ({ n }) => { for (const m of this.pack(n)?.at.keys() ?? []) if (!direct.has(m) && this.places.size < OBJECTS_MAX) this.places.set(m, { inside: n }); });
    this.trailer = new Map();
    for (const t of trailers) for (const k of ["/Root", "/Encrypt"]) if (t.has(k)) this.trailer.set(k, t.get(k)!);
    if (this.locked || this.root()) return;
    // no trailer that leads anywhere: the catalog itself
    const isCat = (n: number) => { const d = this.get(new Ref(n)); return isDict(d) && d.get("/Type") === "/Catalog" && isDict(this.get(d.get("/Pages"))); };
    each("/Catalog", ({ n }) => { if (isCat(n)) this.trailer.set("/Root", new Ref(n)); });
    if (!this.root()) for (const [n, p] of this.places) if (p && "inside" in p && isCat(n)) { this.trailer.set("/Root", new Ref(n)); break; }
  }

  /** A stream that holds other objects: its bytes, and where each object starts. */
  private pack(n: number) {
    const had = this.packs.get(n);
    if (had !== undefined) return had;
    this.packs.set(n, null); // (one that sits inside itself)
    const p = this.places.get(n);
    const s = p && "off" in p ? this.object(n) : null;
    if (!(s instanceof Stream) || s.dict.get("/Type") !== "/ObjStm") return null;
    const b = this.bytes(s);
    if (!b) return null;
    const first = num(this.get(s.dict.get("/First")));
    const count = Math.min(num(this.get(s.dict.get("/N"))), b.length / 2, 200000);
    const lx = new Lexer(b);
    const at = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      const [m, off] = [lx.read(), lx.read()];
      if (typeof m !== "number" || typeof off !== "number") break;
      at.set(m, first + off);
    }
    this.meter.parsed(lx.p);
    const pack = { b, at };
    this.packs.set(n, pack);
    return pack;
  }

  /** A stream unpacked, or null (a picture, a filter that isn't text, broken, or over the size limit). */
  bytes(s: Stream): Buffer | null {
    const list = (o: Obj) => (Array.isArray(o) ? o.map((x) => this.get(x)) : o == null ? [] : [o]);
    const filters = list(this.get(s.dict.get("/Filter") ?? s.dict.get("/F")));
    const parms = list(this.get(s.dict.get("/DecodeParms") ?? s.dict.get("/DP")));
    if (filters.length > 8) return null;
    let b = s.raw;
    try {
      for (let i = 0; i < filters.length; i++) {
        const f = filters[i];
        const d = parms[i];
        const parm = (k: string, or: number) => (d != null && isDict(d) ? num(this.get(d.get(k)), or) : or);
        if (f === "/FlateDecode" || f === "/Fl") b = inflate(b, STREAM_MAX);
        else if (f === "/LZWDecode" || f === "/LZW") b = lzw(b, parm("/EarlyChange", 1) ? 1 : 0, STREAM_MAX);
        else if (f === "/ASCII85Decode" || f === "/A85") b = ascii85(b, STREAM_MAX);
        else if (f === "/ASCIIHexDecode" || f === "/AHx") b = Buffer.from(b.toString("latin1", 0, b.indexOf(">") < 0 ? b.length : b.indexOf(">")).replace(/[^0-9a-fA-F]+/g, ""), "hex");
        else if (f === "/RunLengthDecode" || f === "/RL") b = runLength(b, STREAM_MAX);
        else return null;
        this.meter.unpacked(b.length);
        if (parm("/Predictor", 1) > 1) b = unpredict(b, parm("/Predictor", 1), parm("/Colors", 1), parm("/BitsPerComponent", 8), parm("/Columns", 1));
      }
      return b;
    } catch (e) {
      // over the limit once is a stream left out, and it costs a full one: a file full of them ends soon
      if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" || (e instanceof TooMuch && e.message === "stream")) this.meter.unpacked(STREAM_MAX);
      else if (e instanceof TooMuch) throw e;
      return null;
    }
  }

  /** Every page in order, with what it takes over from the tree above it. */
  pages(): Page[] {
    const out: Page[] = [];
    const root = this.root();
    if (!root) return out;
    type Up = { res: Obj; box: Obj; rotate: Obj };
    const todo: { o: Obj; up: Up }[] = [{ o: root, up: { res: null, box: null, rotate: null } }];
    const seen = new Set<Dict>();
    for (let steps = 0; todo.length && out.length < PAGES_MAX && steps < 4 * PAGES_MAX; steps++) {
      const { o, up } = todo.pop()!;
      const d = this.get(o);
      if (!isDict(d)) {
        out.push({ dict: new Map(), res: new Map(), box: null, rotate: 0 }); // a page that is gone keeps its number
        continue;
      }
      const mine = { res: d.get("/Resources") ?? up.res, box: d.get("/MediaBox") ?? up.box, rotate: d.get("/Rotate") ?? up.rotate };
      const kids = this.get(d.get("/Kids"));
      if (Array.isArray(kids) && d.get("/Type") !== "/Page") {
        if (seen.has(d)) continue;
        seen.add(d);
        for (let i = Math.min(kids.length, PAGES_MAX) - 1; i >= 0 && todo.length < 4 * PAGES_MAX; i--) todo.push({ o: kids[i], up: mine });
        continue;
      }
      if (d === root && d.get("/Type") !== "/Page") continue; // a tree with no pages
      const box = this.get(mine.box);
      const four = Array.isArray(box) ? box.slice(0, 4).map((x) => num(this.get(x), NaN)) : [];
      out.push({ dict: d, res: this.dict(mine.res) ?? new Map(), box: four.length === 4 && four.every(Number.isFinite) ? four : null, rotate: (((num(this.get(mine.rotate)) % 360) + 360) % 360) });
    }
    return out;
  }
}
