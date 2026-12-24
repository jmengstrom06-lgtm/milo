// The words of a PDF, page by page: bytes in, words out. Pure. It runs in a worker thread (pdfText.ts), handed over as
// source text, so it and the three files it stands on may import nothing but each other. Nor may they
// call into Node's own machinery (zlib above all): a thread that is ended inside it can take the whole app down.
//   pdfObjects.ts  the file: objects, streams, pages, with limits on what a file may cost
//   pdfFonts.ts    what a font's codes say and how wide they are
//   pdfLayout.ts   letters on a page into lines and words
//   here           a page's drawing steps, followed for their text only
import { readFont, type Font } from "./pdfFonts";
import { PageLetters } from "./pdfLayout";
import { isDict, Lexer, Meter, Op, PdfFile, Ref, STEP, Str, Stream, TooMuch, type Dict, type Obj, type Page } from "./pdfObjects";

export type PdfPages = {
  pages: string[];
  total: number;
  why: "" | "locked" | "scanned" | "broken";
  /** Not all of it was read. "time": another try may read more. "size": too many pages, letters or bytes, however
   *  often it is read. `read`: whole pages. */
  cut?: { by: "time" | "size"; read: number };
};
export const PDF_LIMITS = { pages: 300, ms: 20000, chars: 600000 };
/** The least letters a page has on average, or it is a picture of a page. */
const SCANNED = 20;
/** Drawing steps on one page (a real page has a few thousand). */
const STEPS_MAX = 2e6;
/** Letters on one page (a full page of small print has about 10,000). */
const PAGE_LETTERS = 60000;
/** Bytes a whole file may unpack, and bytes of drawing steps it may take us through (a form drawn again counts again). */
const UNPACK_MAX = 200e6;
const DRAW_MAX = 400e6;
/** Bytes of drawing steps on one page. */
const PAGE_BYTES = 24e6;
const FONTS_KEPT = 300;

type Matrix = [number, number, number, number, number, number];
const times = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
/** Text in a font the page doesn't have: nothing says what it says, so its letters are unknown ones, half an em wide. */
const NO_FONT: Font = { codes: (s) => Array.from(s, (c) => c.charCodeAt(0)), glyph: (c) => ({ t: c === 32 ? " " : null, w: 0.5, gap: c === 32 }), em: 1 };
type State = { ctm: Matrix; font: Font | null; size: number; tc: number; tw: number; th: number; tl: number; rise: number };
/** The page is given up on: too many steps or letters. What it has so far is kept. */
class Enough extends Error {}

/** Told as the reading goes on: how many pages there are, then each page. */
export type OnPage = (m: { total: number } | { page: string; whole: boolean }) => void;
/** "scanned" when what was read holds next to no letters. */
export function whyOf(pages: string[]): "" | "scanned" {
  const letters = pages.reduce((n, p) => n + (p.match(/\p{L}/gu)?.length ?? 0), 0);
  return letters / pages.length < SCANNED ? "scanned" : "";
}

/** Every page's words, in reading order, one line per printed line. Never throws. Past a limit it stops and gives what
 *  it has (`total` is still the real number of pages, `cut` says it was stopped). */
export async function readPages(buf: Buffer, lim: Partial<typeof PDF_LIMITS>, tell: OnPage = () => {}): Promise<PdfPages> {
  const max = { ...PDF_LIMITS, ...Object.fromEntries(Object.entries(lim).filter(([, v]) => v !== undefined)) } as typeof PDF_LIMITS;
  const pages: string[] = [];
  let total = 0;
  let cut: PdfPages["cut"];
  let whole = 0;
  try {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    const stop = Date.now() + max.ms;
    const meter = new Meter(stop, { objects: b.length * 6 + 16e6, steps: DRAW_MAX, unpacked: UNPACK_MAX });
    const file = new PdfFile(b, meter);
    const opened = await file.open();
    if (opened !== "ok") return { pages: [], total: 0, why: opened };
    const list = await file.pages();
    total = list.length;
    tell({ total });
    const reader = new PageReader(file);
    let left = max.chars;
    for (const p of list) {
      await meter.rest();
      if (pages.length >= max.pages || left <= 0) { cut = { by: "size", read: whole }; break; }
      if (Date.now() >= stop) { cut = { by: "time", read: whole }; break; }
      const got = await reader.read(p, left);
      const text = got.text.slice(0, left);
      const full = !got.stopped && got.text.length <= left;
      pages.push(text);
      tell({ page: text, whole: full });
      if (!full) { cut = { by: got.stopped ?? "size", read: whole }; break; }
      left -= text.length;
      whole++;
    }
  } catch (e) {
    // a file that costs too much before its first page, or one broken in a way nothing above expects: what was read stays
    if (e instanceof TooMuch) cut = { by: e.what === "time" ? "time" : "size", read: whole };
  }
  return { pages, total, why: pages.length ? whyOf(pages) : "broken", ...(cut ? { cut } : {}) };
}

class PageReader {
  private fonts = new Map<number | Dict, Font>();
  private forms = new Map<Stream, Buffer | null>();
  private formBytes = 0;
  private steps = 0;
  private shown = 0;
  private out = new PageLetters();
  private room = 0;
  private box = [0, 0, 0, 0];
  constructor(private readonly f: PdfFile) {}

  /** `stopped`: the whole file's time or work ran out on this page. */
  async read(p: Page, room: number): Promise<{ text: string; stopped: "time" | "size" | null }> {
    const { f } = this;
    this.out = new PageLetters();
    this.steps = this.shown = 0;
    this.room = Math.min(room + 2000, PAGE_LETTERS);
    let stopped: "time" | "size" | null = null;
    try {
      const spin = await f.get(p.rotate);
      const rotate = typeof spin === "number" ? ((spin % 360) + 360) % 360 : 0;
      const turn: Matrix = rotate === 90 ? [0, -1, 1, 0, 0, 0] : rotate === 180 ? [-1, 0, 0, -1, 0, 0] : rotate === 270 ? [0, 1, -1, 0, 0, 0] : [1, 0, 0, 1, 0, 0];
      const box = await f.get(p.box);
      const four: number[] = [];
      if (Array.isArray(box)) for (const x of box.slice(0, 4)) { const v = await f.get(x); if (typeof v === "number") four.push(v); }
      this.box = this.edges(four.length === 4 ? four : null, turn);
      const parts = await this.contents(p.dict.get("/Contents"));
      await this.run(parts, [(await f.dict(p.res)) ?? new Map()], { ctm: turn, font: null, size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 }, new Set());
    } catch (e) {
      if (e instanceof TooMuch) stopped = e.what === "time" ? "time" : e.what === "work" ? "size" : null;
      else if (!(e instanceof Enough)) throw e;
    }
    return { text: await this.out.text(() => f.m.rest()), stopped };
  }
  /** Where the page ends, turned as it is shown, with a little room: words drawn off the page aren't on it. */
  private edges(box: number[] | null, m: Matrix): number[] {
    if (!box || box[0] === box[2] || box[1] === box[3]) return [-1e7, -1e7, 1e7, 1e7];
    const at = (x: number, y: number) => [x * m[0] + y * m[2], x * m[1] + y * m[3]];
    const [a, b] = [at(box[0], box[1]), at(box[2], box[3])];
    return [Math.min(a[0], b[0]) - 2, Math.min(a[1], b[1]) - 2, Math.max(a[0], b[0]) + 2, Math.max(a[1], b[1]) + 2];
  }
  /** One page's drawing can be cut over several streams, even in the middle of a line. */
  private async contents(o: Obj | undefined): Promise<Buffer> {
    const c = await this.f.get(o);
    const parts: Buffer[] = [];
    let size = 0;
    for (const x of Array.isArray(c) ? c.slice(0, 5000) : [c]) {
      const s = await this.f.get(x);
      const b = s instanceof Stream ? await this.f.bytes(s) : null;
      if (!b) continue;
      if ((size += b.length) > PAGE_BYTES) break;
      parts.push(b, Buffer.from("\n"));
    }
    return parts.length === 2 ? parts[0] : Buffer.concat(parts);
  }
  /** A font by its name: the form's own, else (as every reader does) one of what the form is drawn in. */
  private async font(res: Dict[], name: Obj | undefined): Promise<Font> {
    let at: Obj | undefined;
    let d: Dict | null = null;
    if (typeof name === "string") for (let i = 0; i < res.length && !d; i++) {
      at = (await this.f.dict(res[i].get("/Font")))?.get(name);
      d = await this.f.dict(at);
    }
    if (!d) return NO_FONT;
    const key = at instanceof Ref ? at.n : d;
    let font = this.fonts.get(key);
    if (font === undefined) {
      if (this.fonts.size >= FONTS_KEPT) this.fonts.clear();
      this.fonts.set(key, (font = await readFont(this.f, d)));
    }
    return font;
  }

  private async run(b: Buffer, resources: Dict[], start: State, inside: Set<Stream>): Promise<void> {
    const { m: meter } = this.f;
    const [res] = resources;
    const lx = new Lexer(b, meter);
    let s: State = { ...start };
    const saved: State[] = [];
    let lost = 0; // saves past the limit, so their restores are skipped too
    let tm: Matrix = [1, 0, 0, 1, 0, 0];
    let line: Matrix = tm;
    let a: Obj[] = [];
    // words a span says itself (/ActualText): they replace the letters drawn in it
    const spans: ({ t: string; at: Parameters<PageLetters["add"]> | null; end: number } | null)[] = [];
    let said: (typeof spans)[number] = null;
    const n = (i: number) => (typeof a[i] === "number" ? (a[i] as number) : 0);
    const move = (x: number, y: number) => (tm = line = times([1, 0, 0, 1, x, y], line));
    const show = (text: string) => {
      const { font, size, th } = s;
      if (!font) return;
      const m = times([size * th, 0, 0, size, 0, s.rise], times(tm, s.ctm));
      const along = Math.hypot(m[0], m[1]);
      // the height of the letters, square to their line (a slanted font is not a taller one)
      const tall = along ? Math.abs(m[0] * m[3] - m[1] * m[2]) / along : 0;
      const [sx, sy] = along && size && th ? [m[0] / (size * th), m[1] / (size * th)] : [0, 0];
      let far = 0;
      if ((this.shown += text.length) > 5 * PAGE_LETTERS) throw new Enough();
      meter.did((text.length + 1) * STEP);
      for (const c of font.codes(text)) {
        const g = font.glyph(c);
        const x = m[4] + sx * far;
        const y = m[5] + sy * far;
        const wide = g.w * size * th;
        const loose = s.tc * th;
        if (x >= this.box[0] && x <= this.box[2] && y >= this.box[1] && y <= this.box[3]) {
          const scale = along / Math.abs(size * th);
          // letters set apart on purpose (Tc) are still one word: the room after a letter counts as part of it
          const to: Parameters<PageLetters["add"]> = [g.t, x, y, m[0], m[1], (Math.abs(wide) + Math.max(0, loose * Math.sign(size * th))) * scale, along * font.em, tall * font.em];
          if (!said) this.out.add(...to);
          else if (!said.at) (said.at = to), (said.end = to[5]);
          else said.end = Math.max(said.end, Math.hypot(x - said.at[1], y - said.at[2]) + to[5]);
        }
        far += wide + loose + (g.gap ? s.tw * th : 0);
      }
      tm = times([1, 0, 0, 1, far, 0], tm);
      if (this.out.chars > this.room) throw new Enough();
    };
    for (let o = lx.read(); o !== undefined; o = lx.read()) {
      if (meter.late) await meter.rest();
      if (!(o instanceof Op)) {
        if (a.length < 64) a.push(o);
        continue;
      }
      if (++this.steps > STEPS_MAX) throw new Enough();
      switch (o.op) {
        case "q": if (saved.length < 500) saved.push(s), (s = { ...s }); else lost++; break;
        case "Q": if (lost) lost--; else s = saved.pop() ?? s; break;
        case "cm": s.ctm = times([n(0), n(1), n(2), n(3), n(4), n(5)], s.ctm); break;
        case "BT": tm = line = [1, 0, 0, 1, 0, 0]; break;
        case "Tf": (s.font = await this.font(resources, a[0])), (s.size = n(1)); break;
        case "Tc": s.tc = n(0); break;
        case "Tw": s.tw = n(0); break;
        case "Tz": s.th = n(0) / 100; break;
        case "TL": s.tl = n(0); break;
        case "Ts": s.rise = n(0); break;
        case "Td": move(n(0), n(1)); break;
        case "TD": (s.tl = -n(1)), move(n(0), n(1)); break;
        case "Tm": tm = line = [n(0), n(1), n(2), n(3), n(4), n(5)]; break;
        case "T*": move(0, -s.tl); break;
        case "Tj": if (a[0] instanceof Str) show(a[0].s); break;
        case "'": move(0, -s.tl); if (a[0] instanceof Str) show(a[0].s); break;
        case '"': (s.tw = n(0)), (s.tc = n(1)), move(0, -s.tl); if (a[2] instanceof Str) show(a[2].s); break;
        case "TJ":
          if (Array.isArray(a[0])) for (const x of a[0]) {
            if (meter.late) await meter.rest();
            if (x instanceof Str) show(x.s);
            else if (typeof x === "number") tm = times([1, 0, 0, 1, (-x / 1000) * s.size * s.th, 0], tm);
          }
          break;
        case "BMC": case "BDC": {
          const d = o.op === "BDC" ? (typeof a[1] === "string" ? await this.f.dict((await this.f.dict(res.get("/Properties")))?.get(a[1])) : a[1]) : null;
          const t = isDict(d ?? undefined) ? await this.f.get((d as Dict).get("/ActualText")) : null;
          const own: (typeof spans)[number] = t instanceof Str && !said ? { t: words(t.s), at: null, end: 0 } : null;
          if (spans.length < 500) spans.push(own);
          if (own) said = own;
          break;
        }
        case "EMC": {
          const top = spans.pop();
          if (top && top === said) {
            said = null;
            if (top.at) this.out.add(top.t || null, ...(top.at.slice(1, 5) as [number, number, number, number]), top.end, top.at[6], top.at[7]);
          }
          break;
        }
        case "BI": skipPicture(lx); if (meter.late) await meter.rest(); break;
        case "Do": {
          const x = typeof a[0] === "string" ? await this.f.get((await this.f.dict(res.get("/XObject")))?.get(a[0])) : null;
          if (!(x instanceof Stream) || (await this.f.get(x.dict.get("/Subtype"))) !== "/Form" || inside.has(x) || inside.size >= 20) break;
          const body = await this.form(x);
          if (!body) break;
          const own: Matrix = [1, 0, 0, 1, 0, 0];
          const m = await this.f.get(x.dict.get("/Matrix"));
          if (Array.isArray(m) && m.length === 6) for (let k = 0; k < 6; k++) { const v = await this.f.get(m[k]); own[k] = typeof v === "number" ? v : 0; }
          inside.add(x);
          this.steps += 20; // (a form that draws nothing still costs something)
          const its = await this.f.dict(x.dict.get("/Resources"));
          await this.run(body, its ? [its, ...resources] : resources, { ...s, ctm: times(own, s.ctm) }, inside);
          inside.delete(x);
          break;
        }
      }
      a = [];
    }
  }
  /** A form's drawing, unpacked once: a header is on every page. */
  private async form(x: Stream): Promise<Buffer | null> {
    const had = this.forms.get(x);
    if (had !== undefined) return had;
    const b = await this.f.bytes(x);
    if ((this.formBytes += b?.length ?? 0) > 20e6) this.forms.clear(), (this.formBytes = b?.length ?? 0);
    this.forms.set(x, b);
    return b;
  }
}

/** Text the file says in its own words: UTF-16 with a mark in front, else one byte a letter. */
function words(s: string): string {
  if (s.startsWith("\xfe\xff")) {
    let out = "";
    for (let i = 2; i + 1 < Math.min(s.length, 4002); i += 2) out += String.fromCharCode((s.charCodeAt(i) << 8) | s.charCodeAt(i + 1));
    return out;
  }
  if (s.startsWith("\xef\xbb\xbf")) return Buffer.from(s.slice(3, 4003), "latin1").toString("utf8");
  return s.slice(0, 2000);
}

/** What can stand after a picture: the steps a page is drawn with. */
const STEPS = new Set("q Q cm BT ET Tf Td TD Tm T* Tj TJ ' \" Tc Tw Tz TL Ts Tr Do re m l c v y h S s f F f* B B* b b* n W W* gs cs CS sc scn SC SCN g G rg RG k K w J j M d ri i BI BMC BDC EMC MP DP sh d0 d1 BX EX".split(" "));
const COLORS: Record<string, number> = { "/G": 1, "/DeviceGray": 1, "/CalGray": 1, "/RGB": 3, "/DeviceRGB": 3, "/CalRGB": 3, "/CMYK": 4, "/DeviceCMYK": 4 };
/** A picture written inside the page: its bytes are not drawing steps. When it isn't packed its size says where it ends;
 *  else it ends at the first EI that has a drawing step after it, whatever bytes that step holds. */
function skipPicture(lx: Lexer) {
  const { b, m } = lx;
  const about = new Map<string, Obj>();
  let key: string | null = null;
  for (let i = 0; ; i++) {
    const o = lx.read();
    if (o === undefined) return;
    if (o instanceof Op) { if (o.op === "ID") break; continue; }
    if (i > 200) return; // no picture after all: what follows is read as steps
    if (key === null) key = typeof o === "string" ? o : null;
    else about.set(key, o), (key = null);
  }
  const from = lx.p + 1;
  const of = (...names: string[]) => names.map((n) => about.get(n)).find((x) => x !== undefined);
  const blank = (c: number | undefined) => c === undefined || c === 32 || (c >= 9 && c <= 13) || c === 0;
  const [w, h, bits, cs] = [of("/W", "/Width"), of("/H", "/Height"), of("/BPC", "/BitsPerComponent"), of("/CS", "/ColorSpace")];
  const mask = of("/IM", "/ImageMask") === true;
  const colors = mask ? 1 : Array.isArray(cs) ? 1 : typeof cs === "string" ? COLORS[cs] : undefined;
  if (of("/F", "/Filter") === undefined && typeof w === "number" && typeof h === "number" && colors && (mask || typeof bits === "number")) {
    let end = from + Math.ceil((w * colors * (mask ? 1 : (bits as number))) / 8) * h;
    for (let k = 0; k < 3 && blank(b[end]); k++) end++;
    if (Number.isSafeInteger(end) && end >= from && end < b.length && b[end] === 69 && b[end + 1] === 73 && blank(b[end + 2])) return void (lx.p = end + 2);
  }
  let first = -1;
  for (let p = b.indexOf("EI", from); p >= 0; p = b.indexOf("EI", p + 2)) {
    m.did(STEP); // (counted by the piece: a picture can hold millions of these)
    m.spend("steps", 60);
    if (!blank(b[p + 2])) continue;
    if (first < 0 && blank(b[p - 1])) first = p;
    if (stepAfter(b.subarray(p + 2, p + 402), m)) return void (lx.p = p + 2);
  }
  m.did((b.length - from) >> 4);
  lx.p = first < 0 ? b.length : first + 2;
}
/** Does a page go on here? The first word that isn't a number, a name or a text is one of the steps, or there is no more. */
function stepAfter(b: Buffer, m: Meter): boolean {
  const lx = new Lexer(b, m);
  try {
    for (let i = 0; i < 12; i++) {
      const o = lx.read();
      if (o === undefined) return b.length < 400;
      if (o instanceof Op) return STEPS.has(o.op);
    }
  } catch (e) {
    if (!(e instanceof TooMuch) || e.what !== "object") throw e;
  }
  return false;
}
