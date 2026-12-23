// Reads the inside of a PDF: its objects, its streams and its pages. Used by pdfText.ts only. Pure: bytes in.
//
// pdf-lib is not used for this step on purpose. Its parser goes back over the same bytes again and again on a broken
// file (an 80 KB file of percent signs holds it for 14 seconds, a 12 MB one for days, with Milo frozen), and it
// unpacks object streams with no size limit. A course file is untrusted, so here every step costs from one budget
// (Meter), which also looks at the clock and lets the rest of Milo have a turn, however the cost is hidden: in
// numbers no step uses, in one endless list, in a stream many pages share.

/** A name keeps its slash ("/Type"), so it can't be mistaken for a text (Str). */
export class Str { constructor(readonly s: string) {} }
export class Ref { constructor(readonly n: number) {} }
export class Op { constructor(readonly op: string) {} }
export type Dict = Map<string, Obj>;
export class Stream { constructor(readonly dict: Dict, readonly raw: Buffer) {} }
export type Obj = null | boolean | number | string | Str | Ref | Op | Stream | Dict | Obj[];
export const isDict = (o: Obj | undefined): o is Dict => o instanceof Map;

/** Thrown when a file costs more than any real one: caught in pdfPages, never by a caller of it. "object" and "stream"
 *  are about one thing in the file, which is then left out; the others end the reading. */
export class TooMuch extends Error {
  constructor(readonly what: "time" | "work" | "object" | "stream") { super(what); }
}
/** One stream unpacked: the usual kind, and the ones written here. */
export const STREAM_MAX = 16e6;
const SLOW_MAX = 8e6;
/** Bytes, numbers and names in one object or one list. */
const OBJECT_PARTS = 200000;
const TOKEN_MAX = 1e6;
/** How long one stretch of work may hold Milo up before others get their turn. */
const TURN_MS = 12;
/** A look at the clock after this much work: 1 MB read, or 4,096 numbers, names and steps. */
const LOOK = 1e6;
export const STEP = 256;

/** What one file may cost, and the clock. */
export class Meter {
  private work = 0;
  private looked = 0;
  private now: number;
  private turn: number;
  constructor(
    private readonly stop: number,
    /** bytes read as objects, bytes read as drawing steps or maps, bytes unpacked */
    private readonly left: { objects: number; steps: number; unpacked: number },
    /** things remembered for the whole file (letters of a map, widths, places) */
    private room = 600000,
  ) {
    this.now = this.turn = Date.now();
  }
  spend(what: "objects" | "steps" | "unpacked", n: number) {
    if ((this.left[what] -= n) < 0) throw new TooMuch("work");
  }
  /** False: there is no room to remember one more thing. */
  keep(): boolean { return --this.room >= 0; }
  /** `n` bytes' worth of work was done. Throws when the time is over. */
  did(n: number) {
    this.work += n;
    if (this.work - this.looked < LOOK) return;
    this.looked = this.work;
    this.now = Date.now();
    if (this.now >= this.stop) throw new TooMuch("time");
  }
  /** Time to let others have a turn: `if (meter.late) await meter.rest()`. */
  get late(): boolean { return this.now - this.turn > TURN_MS; }
  async rest() {
    await new Promise<void>((r) => setImmediate(r));
    this.turn = this.now = Date.now();
  }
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
const looksRef = (b: Buffer, q: number) => b[q] === 82 && (q + 1 >= b.length || !WORD[b[q + 1]]);
const CLOSE = new Op("]");
const END = new Op(">>");

/** One pass over bytes, one object or operator at a time. `refs`: "5 0 R" is a reference (not so inside a page). */
export class Lexer {
  private parts = 0;
  constructor(readonly b: Buffer, readonly m: Meter, public p = 0, private readonly refs = false) {}
  private cost(bytes: number) {
    this.m.spend(this.refs ? "objects" : "steps", this.refs ? bytes : bytes + 6);
    this.m.did(bytes + STEP);
  }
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
    if (!depth) this.parts = 0;
    if (depth > DEPTH || ++this.parts > OBJECT_PARTS) throw new TooMuch("object");
    const from = this.p;
    const o = this.next(depth);
    // (a list has paid for what is in it, but it takes far more memory than its few bytes, as does every other thing)
    this.cost(o instanceof Map ? 200 : Array.isArray(o) ? 60 : this.p - from + (typeof o === "object" ? 20 : 0));
    return o;
  }
  private next(depth: number): Obj | undefined {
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
    if (!gap() || !looksRef(b, q)) return v;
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
    if (end - this.p > TOKEN_MAX) this.tooLong(end);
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
  private tooLong(end: number): never {
    this.cost(end - this.p);
    throw new TooMuch("object");
  }
  private hex(): Str {
    const { b } = this;
    const found = b.indexOf(62, this.p);
    const end = found < 0 ? b.length : found;
    if (end - this.p > TOKEN_MAX) this.tooLong(end);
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
/** What is used of pako, zlib written in JavaScript. Node's own zlib is never used here: a thread that is ended while it is
 *  inside takes the whole app down with it ("close before init"), and this one is made to be ended. */
export type Pako = { Inflate: new (o: { raw: boolean; chunkSize: number }) => { push(data: Uint8Array, mode: number): boolean; onData: (chunk: Uint8Array) => void; onEnd: (status: number) => void; err: number } };
let pako: Pako | null = null;
/** Handed in (pdfText.ts), because this file runs where no package can be loaded. */
export function usePako(p: Pako): void {
  pako ??= p;
}
const SYNC_FLUSH = 2; // zlib's name for "give me all there is so far"
/** Zip data without its checksum: a file with a wrong or missing one, or cut off by a bad writer, still reads. Unpacked
 *  piece by piece, so a small file that holds gigabytes stops at the limit. */
function inflate(b: Buffer, max: number, m: Meter): Buffer {
  if (!pako) throw new Error("no pako");
  if (!b.length) return b;
  const head = b.length > 2 && (b[0] & 15) === 8 && ((b[0] << 8) | b[1]) % 31 === 0;
  const parts: Uint8Array[] = [];
  let n = 0;
  const z = new pako.Inflate({ raw: true, chunkSize: Math.min(65536, Math.max(1024, b.length * 4)) });
  z.onData = (chunk) => {
    if ((n += chunk.length) > max) throw new TooMuch("stream");
    m.did(chunk.length / 4);
    parts.push(chunk);
  };
  let failed = 0;
  z.onEnd = (status) => void (failed = status);
  z.push(head ? b.subarray(2) : b, SYNC_FLUSH);
  if (failed) throw new Error("not zip data");
  return parts.length === 1 ? Buffer.from(parts[0].buffer, parts[0].byteOffset, n) : Buffer.concat(parts, n);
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
  if (kind < 2) return b;
  if (b.length > SLOW_MAX) throw new TooMuch("stream");
  const step = Math.max(1, (colors * bits) >> 3);
  const row = (columns * colors * bits + 7) >> 3;
  if (!(row > 0 && row < 1e6)) return b;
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

/** Hex figures as bytes, up to ">". */
function asciiHex(b: Buffer): Buffer {
  const out = Buffer.allocUnsafe((b.length >> 1) + 1);
  let n = 0;
  let half = -1;
  for (const c of b) {
    if (c === 62) break;
    const h = hexOf(c);
    if (h < 0) continue;
    if (half < 0) half = h;
    else (out[n++] = half * 16 + h), (half = -1);
  }
  if (half >= 0) out[n++] = half * 16;
  return out.subarray(0, n);
}

// ---------- the file ----------
type Place = { off: number } | { inside: number };
export type Page = { dict: Dict; res: Obj; box: Obj; rotate: Obj };
const num = (o: Obj | undefined, or = 0) => (typeof o === "number" ? o : or);
const PAGES_MAX = 50000;
const OBJECTS_MAX = 300000;
/** Unpacked object streams kept at one time. */
const PACKS_MAX = 40e6;
const EMPTY: Dict = new Map();

export class PdfFile {
  private places = new Map<number, Place | null>();
  private kept = new Map<number, Obj>();
  private busy = new Set<number>();
  private packs = new Map<number, { b: Buffer; at: Map<number, number> } | null>();
  private packed = 0;
  private rebuilt = false;
  private base = 0;
  private trailer: Dict = new Map();
  constructor(private readonly b: Buffer, readonly m: Meter) {}

  /** Finds the file's objects: "ok", "locked", or "broken" when this is not a PDF that can be opened. */
  async open(): Promise<"ok" | "locked" | "broken"> {
    this.base = this.b.subarray(0, 1024).indexOf("%PDF-");
    if (this.base < 0) return "broken";
    const tail = Math.max(0, this.b.length - 2048);
    const at = this.b.subarray(tail).lastIndexOf("startxref");
    try {
      if (at >= 0) await this.table(num(new Lexer(this.b, this.m, tail + at + 9).read(), -1));
    } catch (e) {
      if (!(e instanceof TooMuch) || e.what === "time" || e.what === "work") throw e;
    }
    if (await this.locked()) return "locked";
    if (!(await this.root()) && !this.rebuilt) await this.rebuild();
    return (await this.locked()) ? "locked" : (await this.root()) ? "ok" : "broken";
  }
  private async locked(): Promise<boolean> {
    return isDict(await this.get(this.trailer.get("/Encrypt")));
  }
  private async root(): Promise<Dict | null> {
    const cat = await this.get(this.trailer.get("/Root"));
    const tree = isDict(cat) ? await this.get(cat.get("/Pages")) : null;
    return isDict(tree) ? tree : null;
  }

  /** What a reference stands for (null when it's nowhere). */
  get(o: Obj | undefined): Obj | Promise<Obj> {
    return o instanceof Ref ? this.follow(o) : o ?? null;
  }
  private async follow(o: Obj): Promise<Obj> {
    for (let hop = 0; o instanceof Ref; hop++) {
      if (hop > 10) return null;
      o = await this.object(o.n);
    }
    return o;
  }
  async dict(o: Obj | undefined): Promise<Dict | null> {
    const d = await this.get(o);
    return isDict(d) ? d : d instanceof Stream ? d.dict : null;
  }
  private async object(n: number): Promise<Obj> {
    const had = this.kept.get(n);
    if (had !== undefined) return had;
    if (this.busy.has(n)) return null; // an object that needs itself
    this.busy.add(n);
    try {
      let got = await this.fetch(n);
      if (got === undefined && !this.rebuilt) await this.rebuild(), (got = await this.fetch(n));
      this.kept.set(n, got ?? null);
      return got ?? null;
    } catch (e) {
      if (!(e instanceof TooMuch) || e.what === "time" || e.what === "work") throw e;
      this.kept.set(n, null); // an object no real file has: it is nothing
      return null;
    } finally {
      this.busy.delete(n);
    }
  }
  /** undefined: the table says it's here, and it isn't. */
  private async fetch(n: number): Promise<Obj | undefined> {
    const p = this.places.get(n);
    if (!p) return null;
    if ("off" in p) return this.parseAt(p.off, n);
    const pack = await this.pack(p.inside);
    const at = pack?.at.get(n);
    if (!pack || at === undefined) return undefined;
    const o = new Lexer(pack.b, this.m, at, true).read();
    return o instanceof Op ? null : o;
  }
  private async parseAt(off: number, n: number): Promise<Obj | undefined> {
    const b = this.b;
    if (!(off >= 0 && off < b.length)) return undefined;
    if (this.m.late) await this.m.rest();
    const lx = new Lexer(b, this.m, off, true);
    const [a, g, w] = [lx.read(), lx.read(), lx.read()];
    if (a !== n || typeof g !== "number" || !(w instanceof Op) || !w.op.startsWith("obj")) return undefined;
    if (w.op.length > 3) lx.p -= w.op.length - 3; // "obj" with nothing between it and the next word
    const o = lx.read();
    if (o === undefined || o instanceof Op) return null;
    if (!isDict(o)) return o;
    lx.skip();
    if (b.toString("latin1", lx.p, lx.p + 6) !== "stream") return o;
    let from = lx.p + 6;
    if (b[from] === 13 && b[from + 1] === 10) from += 2;
    else if (b[from] === 10 || b[from] === 13) from++;
    const len = num(await this.get(o.get("/Length")), -1);
    let to = from + len;
    // the written length is right when "endstream" follows it; else look for that word
    if (len < 0 || to > b.length || !/^\s{0,4}end/.test(b.toString("latin1", to, to + 8))) {
      to = b.indexOf("endstream", from);
      if (to < 0) to = b.length;
      // (a native search: about 16 times cheaper than reading)
      this.m.spend("objects", (to - from) >> 4);
      this.m.did((to - from) >> 4);
    }
    return new Stream(o, b.subarray(from, to));
  }

  /** The table of where every object is, newest first. */
  private async table(start: number) {
    const todo = [start];
    const seen = new Set<number>();
    while (todo.length && seen.size < 1000) {
      const off = todo.shift()!;
      if (!(off >= 0) || seen.has(off)) continue;
      seen.add(off);
      for (const base of this.base ? [0, this.base] : [0]) {
        const t = await this.section(off + base);
        if (!t) continue;
        for (const [k, v] of t) if (!this.trailer.has(k)) this.trailer.set(k, v);
        if (typeof t.get("/XRefStm") === "number") todo.unshift(t.get("/XRefStm") as number);
        if (typeof t.get("/Prev") === "number") todo.push(t.get("/Prev") as number);
        break;
      }
    }
  }
  private place(n: number, p: Place | null) {
    if (this.places.size > OBJECTS_MAX) throw new TooMuch("object");
    if (!this.places.has(n)) this.places.set(n, p);
  }
  private async section(off: number): Promise<Dict | null> {
    const b = this.b;
    if (off >= b.length) return null;
    const lx = new Lexer(b, this.m, off);
    const first = lx.read();
    if (first instanceof Op && first.op === "xref") {
      for (;;) {
        const a = lx.read();
        if (a instanceof Op && a.op === "trailer") {
          const t = new Lexer(b, this.m, lx.p, true).read();
          return t !== undefined && isDict(t) ? t : null;
        }
        const count = lx.read();
        if (typeof a !== "number" || typeof count !== "number") return null;
        for (let i = 0; i < count; i++) {
          const [at, gen, kind] = [lx.read(), lx.read(), lx.read()];
          if (typeof at !== "number" || typeof gen !== "number" || !(kind instanceof Op)) return null;
          this.place(a + i, kind.op === "n" ? { off: at + this.base } : null);
          if (this.m.late) await this.m.rest();
        }
        if (this.m.late) await this.m.rest();
      }
    }
    if (typeof first !== "number") return null;
    const s = await this.parseAt(off, first);
    if (!(s instanceof Stream) || s.dict.get("/Type") !== "/XRef") return null;
    const data = await this.bytes(s);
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
        this.m.did(row + 16);
        if (this.m.late) await this.m.rest();
      }
    }
    return s.dict;
  }

  /** The table is missing or wrong: find every "12 0 obj" in the file instead. */
  private async rebuild() {
    this.rebuilt = true;
    const { b, m } = this;
    this.places = new Map();
    this.kept.clear();
    this.packs.clear();
    const starts: { off: number; n: number }[] = [];
    for (let i = b.indexOf("obj"); i >= 0; i = b.indexOf("obj", i + 3)) {
      m.did(STEP);
      if (m.late) await m.rest();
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
      while (lo < hi) { const k = (lo + hi) >> 1; if (starts[k].off <= at) lo = k + 1; else hi = k; }
      return lo ? starts[lo - 1] : null;
    };
    /** Something here may be one of those no real file has: it is passed over. */
    const tried = async <T,>(fn: () => T | Promise<T>): Promise<T | null> => {
      try {
        return await fn();
      } catch (e) {
        if (!(e instanceof TooMuch) || e.what === "time" || e.what === "work") throw e;
        return null;
      }
    };
    const trailers: Dict[] = [];
    const note = (t: Dict) => { const few: Dict = new Map(); for (const k of ["/Root", "/Encrypt"]) if (t.has(k)) few.set(k, t.get(k)!); if (few.size && trailers.length < 10000) trailers.push(few); };
    for (let i = b.indexOf("trailer"); i >= 0; i = b.indexOf("trailer", i + 7)) {
      m.did(STEP);
      if (m.late) await m.rest();
      const lx = new Lexer(b, m, i + 7, true);
      lx.skip();
      if (b[lx.p] !== 60) continue;
      const t = await tried(() => lx.read());
      if (t && isDict(t)) note(t);
    }
    const each = async (word: string, fn: (s: { off: number; n: number }) => Promise<void>) => {
      let last = -1;
      for (let i = b.indexOf(word); i >= 0; i = b.indexOf(word, i + word.length)) {
        m.did(STEP);
        if (m.late) await m.rest();
        const s = holder(i);
        if (s && s.off !== last) (last = s.off), await fn(s);
      }
    };
    await each("/XRef", async ({ off, n }) => { const s = await tried(() => this.parseAt(off, n)); if (s instanceof Stream && s.dict.get("/Type") === "/XRef") note(s.dict); });
    const direct = new Set(this.places.keys());
    await each("/ObjStm", async ({ n }) => { for (const k of (await tried(() => this.pack(n)))?.at.keys() ?? []) if (!direct.has(k) && this.places.size < OBJECTS_MAX) this.places.set(k, { inside: n }); });
    this.trailer = new Map();
    for (const t of trailers) for (const [k, v] of t) this.trailer.set(k, v);
    if ((await this.locked()) || (await this.root())) return;
    // no trailer that leads anywhere: the catalog itself
    const isCat = async (n: number) => { const d = await this.get(new Ref(n)); return isDict(d) && d.get("/Type") === "/Catalog" && isDict(await this.get(d.get("/Pages"))); };
    await each("/Catalog", async ({ n }) => { if (await isCat(n)) this.trailer.set("/Root", new Ref(n)); });
    if (!(await this.root())) for (const [n, p] of this.places) if (p && "inside" in p && (await isCat(n))) { this.trailer.set("/Root", new Ref(n)); break; }
  }

  /** A stream that holds other objects: its bytes, and where each object starts. */
  private async pack(n: number) {
    const had = this.packs.get(n);
    if (had !== undefined) return had;
    this.packs.set(n, null); // (one that sits inside itself)
    const p = this.places.get(n);
    const s = p && "off" in p ? await this.object(n) : null;
    if (!(s instanceof Stream) || s.dict.get("/Type") !== "/ObjStm") return null;
    const b = await this.bytes(s);
    if (!b) return null;
    const first = num(await this.get(s.dict.get("/First")));
    const count = Math.min(num(await this.get(s.dict.get("/N"))), b.length / 2);
    const lx = new Lexer(b, this.m);
    const at = new Map<number, number>();
    for (let i = 0; i < count && this.m.keep(); i++) {
      const [k, off] = [lx.read(), lx.read()];
      if (typeof k !== "number" || typeof off !== "number") break;
      at.set(k, first + off);
      if (this.m.late) await this.m.rest();
    }
    const pack = { b, at };
    if ((this.packed += b.length) > PACKS_MAX) this.packs.clear(), (this.packed = b.length);
    this.packs.set(n, pack);
    return pack;
  }

  /** A stream unpacked, or null (a picture, a filter that isn't text, broken, or over the size limit). */
  async bytes(s: Stream): Promise<Buffer | null> {
    const list = async (o: Obj) => { const out: Obj[] = []; for (const x of Array.isArray(o) ? o.slice(0, 9) : o == null ? [] : [o]) out.push(await this.get(x)); return out; };
    const filters = await list(await this.get(s.dict.get("/Filter") ?? s.dict.get("/F")));
    const parms = await list(await this.get(s.dict.get("/DecodeParms") ?? s.dict.get("/DP")));
    if (filters.length > 8) return null;
    let b = s.raw;
    for (let i = 0; i < filters.length; i++) {
      const f = filters[i];
      const d = parms[i];
      const parm = async (k: string, or: number) => (d != null && isDict(d) ? num(await this.get(d.get(k)), or) : or);
      const early = (await parm("/EarlyChange", 1)) ? 1 : 0;
      const row = [await parm("/Predictor", 1), await parm("/Colors", 1), await parm("/BitsPerComponent", 8), await parm("/Columns", 1)] as const;
      // each step is one stretch nobody can interrupt, so there is a turn for others in between
      if (this.m.late) await this.m.rest();
      try {
        const slow = b.length > SLOW_MAX;
        if (f === "/FlateDecode" || f === "/Fl") b = inflate(b, STREAM_MAX, this.m);
        else if (slow) throw new TooMuch("stream");
        else if (f === "/LZWDecode" || f === "/LZW") b = lzw(b, early, SLOW_MAX);
        else if (f === "/ASCII85Decode" || f === "/A85") b = ascii85(b, SLOW_MAX);
        else if (f === "/ASCIIHexDecode" || f === "/AHx") b = asciiHex(b);
        else if (f === "/RunLengthDecode" || f === "/RL") b = runLength(b, SLOW_MAX);
        else return null;
      } catch (e) {
        // over the limit is a stream left out, and it costs a full one: a file full of them ends soon
        if (!(e instanceof TooMuch)) return null;
        if (e.what === "time") throw e;
        this.m.spend("unpacked", STREAM_MAX);
        this.m.did(STREAM_MAX / 4);
        return null;
      }
      this.m.spend("unpacked", b.length);
      if (f !== "/FlateDecode" && f !== "/Fl") this.m.did(b.length / 4);
      if (row[0] > 1) {
        if (this.m.late) await this.m.rest();
        try {
          b = unpredict(b, ...row);
        } catch {
          return null;
        }
        this.m.did(b.length);
      }
    }
    return b;
  }

  /** Every page in order, with what it takes over from the tree above it. */
  async pages(): Promise<Page[]> {
    const out: Page[] = [];
    const root = await this.root();
    if (!root) return out;
    type Up = { res: Obj; box: Obj; rotate: Obj };
    const todo: { o: Obj; up: Up }[] = [{ o: root, up: { res: null, box: null, rotate: null } }];
    const seen = new Set<Dict>();
    for (let steps = 0; todo.length && out.length < PAGES_MAX && steps < 4 * PAGES_MAX; steps++) {
      this.m.did(STEP);
      if (this.m.late) await this.m.rest();
      const { o, up } = todo.pop()!;
      const d = await this.get(o);
      if (!isDict(d)) {
        out.push({ dict: EMPTY, res: null, box: null, rotate: null }); // a page that is gone keeps its number
        continue;
      }
      const mine = { res: d.get("/Resources") ?? up.res, box: d.get("/MediaBox") ?? up.box, rotate: d.get("/Rotate") ?? up.rotate };
      const kids = await this.get(d.get("/Kids"));
      if (Array.isArray(kids) && d.get("/Type") !== "/Page") {
        if (seen.has(d)) continue;
        seen.add(d);
        for (let i = Math.min(kids.length, PAGES_MAX) - 1; i >= 0 && todo.length < 4 * PAGES_MAX; i--) todo.push({ o: kids[i], up: mine });
        continue;
      }
      if (d === root && d.get("/Type") !== "/Page") continue; // a tree with no pages
      out.push({ dict: d, ...mine });
    }
    return out;
  }
}
