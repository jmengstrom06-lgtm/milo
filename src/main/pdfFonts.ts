// What a PDF font's codes say and how wide each one is. Used by pdfText.ts only. Pure.
// Order of trust: the file's own map to letters (ToUnicode), then the font's encoding. A code neither one explains
// has no letters (null): it is marked as unknown, because a wrong letter is worse than a missing one, and a word that
// goes missing without a mark ("is not deductible") is as bad.
import { StandardFontEmbedder, StandardFonts } from "pdf-lib";
import { isDict, Lexer, Op, Ref, Str, Stream, type Dict, STEP, type Meter, type Obj, type PdfFile } from "./pdfObjects";

/** `t` null: no letters known; "": a code that shows nothing. `w`: width as a part of the font size. `gap`: the one-byte space (Tw counts for it). */
export type Glyph = { t: string | null; w: number; gap: boolean };
export type Font = {
  codes: (s: string) => number[];
  glyph: (code: number) => Glyph;
  /** The size of an em in text units (1, but for a font drawn by hand, whose own scale can be anything). */
  em: number;
};

// ---------- letters by code ----------
const fill = (from: number, chars: string) => [...chars].map((c, i) => [from + i, c] as const).filter(([, c]) => c !== "\0");
const ASCII = fill(32, Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join(""));
const LATIN = fill(0xa0, Array.from({ length: 96 }, (_, i) => String.fromCharCode(0xa0 + i)).join(""));
const WIN: ReadonlyMap<number, string> = new Map([
  // the unused codes are bullets by the PDF rules (reportlab writes its bullets as 7F)
  ...[0x7f, 0x81, 0x8d, 0x8f, 0x90, 0x9d].map((c) => [c, "•"] as const),
  ...ASCII,
  ...fill(0x80, "€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ"),
  ...LATIN,
]);
const MAC: ReadonlyMap<number, string> = new Map([...ASCII, ...fill(0x80, "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\0ÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ")]);
const STANDARD: ReadonlyMap<number, string> = new Map([
  ...ASCII,
  [0x27, "’"], [0x60, "‘"],
  ...fill(0xa1, "¡¢£⁄¥ƒ§¤'“«‹›ﬁﬂ\0–†‡·\0¶•‚„”»…‰\0¿\0`´ˆ˜¯˘˙¨\0˚¸\0˝˛ˇ—"),
  ...fill(0xe1, "Æ\0ª\0\0\0\0ŁØŒº\0\0\0\0\0æ\0\0\0ı\0\0łøœß"),
]);
/** TeX's two text alphabets, where they are not plain ASCII. */
const TEX_NEW: ReadonlyMap<number, string> = new Map([...ASCII, ...LATIN.filter(([c]) => c >= 0xc0), [0x27, "’"], [0x60, "‘"], ...fill(0, "`´ˆ˜¨˝˚ˇ˘¯˙¸˛‚‹›“”„«»–—"), ...fill(0x1b, "ﬀﬁﬂﬃﬄ"), [0x7f, "-"], [0xd7, "Œ"], [0xdf, "SS"], [0xf7, "œ"], [0xff, "ß"]]);
const TEX_OLD: ReadonlyMap<number, string> = new Map([...ASCII, [0x27, "’"], [0x60, "‘"], [0x22, "”"], [0x5c, "“"], [0x3c, "¡"], [0x3e, "¿"], ...fill(0, "ΓΔΘΛΞΠΣΥΦΨΩﬀﬁﬂﬃﬄıȷ`´ˇ˘¯˚¸ßæœøÆŒØ"), [0x7b, "–"], [0x7c, "—"], [0x7d, "˝"], [0x7e, "˜"], [0x7f, "¨"]]);
/** A LaTeX font kept as pictures of its letters names them by code only ("a65"). Letters and figures have the same code
 *  in all its alphabets; the other codes are read only in a font that is clearly one of running text (many small
 *  letters, and commas or full stops at their own code), because in a math font they are arrows and Greek. */
function texPictures(names: Map<number, string>): Map<number, string> | null {
  const has = (from: number, to: number) => { let n = 0; for (let c = from; c <= to; c++) if (names.has(c)) n++; return n; };
  for (const [c, n] of names) if (n !== `a${c}`) return null;
  if (has(97, 122) < 4 || !names.has(101)) return null;
  const all = has(11, 15) && !has(128, 255) ? TEX_OLD : TEX_NEW;
  const text = has(97, 122) >= 8 && (names.has(44) || names.has(46));
  return new Map([...all].filter(([, t]) => text || /^[A-Za-z0-9]$/.test(t)));
}
type Std = { font: { getWidthOfGlyph: (n: string) => number | void }; encoding: { supportedCodePoints: number[]; encodeUnicodeCodePoint: (c: number) => { code: number; name: string } } };
const stdKept = new Map<string, Std>();
/** One of the 14 fonts every PDF reader knows, from pdf-lib: its widths and its codes. */
function std(name: StandardFonts): Std {
  let f = stdKept.get(name);
  if (!f) stdKept.set(name, (f = StandardFontEmbedder.for(name as unknown as Parameters<typeof StandardFontEmbedder.for>[0]) as unknown as Std));
  return f;
}
const encodingOf = (name: StandardFonts) => {
  const e = std(name).encoding;
  return e.supportedCodePoints.map((cp) => ({ cp, ...e.encodeUnicodeCodePoint(cp) }));
};
const ownKept = new Map<string, Map<number, string>>();
/** The codes of Symbol and ZapfDingbats, which have letters of their own. */
function ownCodes(name: StandardFonts): Map<number, string> {
  let m = ownKept.get(name);
  if (!m) {
    m = new Map();
    for (const { cp, code } of encodingOf(name)) if (!m.has(code)) m.set(code, String.fromCodePoint(cp));
    ownKept.set(name, m);
  }
  return m;
}

// ---------- letters by glyph name ----------
const ACCENT: Record<string, string> = { grave: "\u0300", acute: "\u0301", circumflex: "\u0302", tilde: "\u0303", macron: "\u0304", breve: "\u0306", dotaccent: "\u0307", dieresis: "\u0308", ring: "\u030a", hungarumlaut: "\u030b", caron: "\u030c", cedilla: "\u0327", commaaccent: "\u0326", ogonek: "\u0328" };
/** Names the two lists in pdf-lib don't have: ligatures, TeX's math names, a few old ones. */
const MORE =
  "ff ff ffi ffi ffl ffl fi fi fl fl IJ IJ ij ij dotlessj j Ng Ŋ ng ŋ longs ſ Lslash Ł lslash ł dotlessi ı fraction ⁄ Euro € euro € nbspace \u00a0 nonbreakingspace \u00a0 sfthyphen - softhyphen - hyphenminus - minus − " +
  "quoteleft ‘ quoteright ’ visiblespace \u00a0 space \u00a0 periodcentered · middot · bulletoperator ∙ epsilon1 ε rho1 ρ pi1 ϖ phi1 ϕ omega1 ϖ sigma1 ς theta1 ϑ varepsilon ε vartheta ϑ varphi φ varrho ϱ " +
  "arrowright → arrowleft ← arrowdblright ⇒ arrowdblleft ⇐ arrowdblboth ⇔ arrowboth ↔ arrownortheast ↗ arrowsoutheast ↘ mapsto ↦ element ∈ owner ∋ integraltext ∫ integraldisplay ∫ summationtext ∑ summationdisplay ∑ producttext ∏ productdisplay ∏ " +
  "radicalbig √ radicalBig √ radicalbigg √ radicalBigg √ minusplus ∓ circlemultiply ⊗ circleplus ⊕ similarequal ≃ equivalence ≡ lessmuch ≪ greatermuch ≫ precedes ≺ follows ≻ similar ∼ approxequal ≈ proportional ∝ propersubset ⊂ propersuperset ⊃ " +
  "reflexsubset ⊆ reflexsuperset ⊇ asteriskmath ∗ diamondmath ⋄ openbullet ◦ bar | bardbl ‖ vector ⃗ prime ′ infinity ∞ universal ∀ existential ∃ logicalnot ¬ emptyset ∅ Rfractur ℜ Ifractur ℑ aleph ℵ perpendicular ⊥ latticetop ⊤ turnstileleft ⊢ " +
  "union ∪ intersection ∩ logicaland ∧ logicalor ∨ floorleft ⌊ floorright ⌋ ceilingleft ⌈ ceilingright ⌉ angbracketleft ⟨ angbracketright ⟩ backslash \\ nabla ∇ gradient ∇ lscript ℓ weierstrass ℘ partialdiff ∂ dagger † daggerdbl ‡ section § paragraph ¶ " +
  "parenleftbig ( parenrightbig ) parenleftBig ( parenrightBig ) parenleftbigg ( parenrightbigg ) parenleftBigg ( parenrightBigg ) bracketleftbig [ bracketrightbig ] bracketleftBig [ bracketrightBig ] bracketleftbigg [ bracketrightbigg ] bracketleftBigg [ bracketrightBigg ] " +
  "braceleftbig { bracerightbig } braceleftBig { bracerightBig } braceleftbigg { bracerightbigg } braceleftBigg { bracerightBigg } vextendsingle | mu1 µ middot · checkmark ✓ square □ blacksquare ■ triangle △ triangleright ▷ triangleleft ◁ star ⋆ slashmath / negationslash \u0338";
let names: Map<string, string> | null = null;
function nameTable(): Map<string, string> {
  if (names) return names;
  names = new Map();
  // the first letter of a name is the usual one ("Delta" is the Greek letter, not the increment sign)
  for (const f of [StandardFonts.Helvetica, StandardFonts.Symbol]) for (const { cp, name } of encodingOf(f)) if (!names.has(name)) names.set(name, String.fromCodePoint(cp));
  const m = MORE.split(" ");
  for (let i = 0; i + 1 < m.length; i += 2) names.set(m[i], m[i + 1]);
  return names;
}
/** The letters of a glyph name ("eacute", "f_f_i", "uni00E9", "one.oldstyle"), or null when it says nothing. (pure) */
export function nameText(name: string): string | null {
  const t = nameTable();
  const n = name.slice(0, 80);
  const hit = t.get(n);
  if (hit) return hit;
  const base = n.replace(/\..*$/, "");
  if (!base) return null;
  if (base !== n) return nameText(base);
  if (base.includes("_")) {
    const parts = base.split("_").map((p) => (p ? nameText(p) : null));
    return parts.every((p) => p !== null) ? parts.join("") : null;
  }
  const uni = base.match(/^uni((?:[0-9A-F]{4})+)$/i) ?? base.match(/^u([0-9A-F]{4,6})$/i);
  if (uni) {
    const cps = base[1].toLowerCase() === "n" ? uni[1].match(/.{4}/g)! : [uni[1]];
    return cps.map((h) => letter(parseInt(h, 16))).join("") || null;
  }
  const acc = base.match(/^([A-Za-z]|dotlessi|dotlessj|ae|AE)(grave|acute|circumflex|tilde|macron|breve|dotaccent|dieresis|ring|hungarumlaut|caron|cedilla|commaaccent|ogonek)$/);
  if (acc) return ((acc[1].startsWith("dotless") ? acc[1][7] : acc[1] === "ae" ? "æ" : acc[1] === "AE" ? "Æ" : acc[1]) + ACCENT[acc[2]]).normalize("NFC");
  const old = base.match(/^(.+?)(?:oldstyle|inferior|superior|small)$/);
  return old ? nameText(old[1]) : null;
}
const letter = (cp: number) => (cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : "");

// ---------- a map written in the file ----------
type CMap = { to: Map<number, string>; cid: { lo: number; hi: number; at: number }[]; space: { n: number; lo: number; hi: number }[] };
const MAP_MAX = 200000;
const value = (s: string) => { let v = 0; for (let i = 0; i < Math.min(4, s.length); i++) v = v * 256 + s.charCodeAt(i); return v; };
/** The letters a map gives: UTF-16, or one byte. */
const utf16 = (s: string) => {
  if (s.length === 1) return s;
  let out = "";
  for (let i = 0; i + 1 < Math.min(s.length, 200); i += 2) out += String.fromCharCode((s.charCodeAt(i) << 8) | s.charCodeAt(i + 1));
  return out;
};
/** How many things belong together in each part of a map. */
const GROUP: Record<string, number> = { begincodespacerange: 2, beginbfchar: 2, beginbfrange: 3, begincidrange: 3, begincidchar: 2 };
/** ToUnicode, or an encoding of the file's own. Read in one pass, nothing kept but the map itself, and the map stays
 *  bounded however big the ranges it names. */
async function readCMap(b: Buffer, m: Meter): Promise<CMap> {
  const out: CMap = { to: new Map(), cid: [], space: [] };
  const lx = new Lexer(b, m);
  let left = MAP_MAX; // counted by what is written, not by what is kept: the same big range can be named again and again
  const put = (code: number, t: string) => { if (left-- > 0 && (out.to.has(code) || m.keep())) out.to.set(code, t); };
  let kind = "";
  let a: Obj[] = [];
  for (let o = lx.read(); o !== undefined && left > 0; o = lx.read()) {
    if (m.late) await m.rest();
    if (o instanceof Op) { (kind = GROUP[o.op] ? o.op : ""), (a = []); continue; }
    if (!kind || a.push(o) < GROUP[kind]) continue;
    const [x, y, z] = a;
    a = [];
    if (!(x instanceof Str)) continue;
    const lo = value(x.s);
    if (kind === "beginbfchar") {
      if (y instanceof Str) put(lo, utf16(y.s));
      else if (typeof y === "string") put(lo, nameText(y.slice(1)) ?? "");
    } else if (kind === "begincidchar") {
      if (typeof y === "number" && out.cid.length < 5000) out.cid.push({ lo, hi: lo, at: y });
    } else if (y instanceof Str) {
      const hi = value(y.s);
      if (kind === "begincodespacerange") out.space.length < 100 && x.s && out.space.push({ n: Math.min(4, x.s.length), lo, hi });
      else if (kind === "begincidrange") typeof z === "number" && out.cid.length < 5000 && out.cid.push({ lo, hi, at: z });
      else {
        const n = Math.min(hi - lo, 65535);
        if (Array.isArray(z)) z.slice(0, n + 1).forEach((t, k) => t instanceof Str && put(lo + k, utf16(t.s)));
        else if (z instanceof Str) {
          const all = [...utf16(z.s)];
          const last = all.pop()?.codePointAt(0);
          if (last === undefined) continue;
          const head = all.join("");
          for (let k = 0; k <= n && left > 0; k++) put(lo + k, head + letter(last + k));
        }
      }
    }
  }
  out.cid.sort((p, q) => p.lo - q.lo);
  return out;
}
/** Many fonts can share one map: it is read once. */
const maps = new WeakMap<Stream, CMap | null>();
async function mapOf(f: PdfFile, o: Obj): Promise<CMap | null> {
  if (!(o instanceof Stream)) return null;
  let map = maps.get(o);
  if (map === undefined) {
    const b = await f.bytes(o);
    maps.set(o, (map = b ? await readCMap(b, f.m) : null));
  }
  return map;
}

// ---------- fonts ----------
const num = (o: Obj | undefined) => (typeof o === "number" && Number.isFinite(o) ? o : null);
/** Letters that are letters. "": a mark that shows nothing. Null: nothing in it says what letter it is (a control code, an
 *  "unknown" mark, a private code whose meaning isn't known). */
function clean(t: string | undefined | null, symbol: boolean): string | null {
  if (!t) return null;
  let out = "";
  let lost = false;
  for (const c of t) {
    const cp = c.codePointAt(0)!;
    if (cp >= 0xf000 && cp <= 0xf0ff) {
      // Word's bullets: the code of a Symbol or Wingdings letter, in the private range
      const low = cp & 0xff;
      out += symbol ? ownCodes(StandardFonts.Symbol).get(low) ?? "" : low === 0xb7 || low === 0xa7 || low === 0xd8 || low === 0x76 || low === 0x71 || low === 0x6c || low === 0x6e || low === 0xa8 ? "•" : low === 0xfc ? "✓" : low === 0xe0 ? "→" : low === 0x20 ? " " : "";
      if (!out) lost = true;
    } else if (cp === 0xad) out += "-";
    else if (cp === 9 || cp === 10 || cp === 13) out += " ";
    else if (cp === 0xfeff || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || cp === 0x2060) continue; // (nothing to see)
    else if (cp < 32 || (cp >= 0x7f && cp < 0xa0) || cp === 0xfffd || cp === 0xffff || (cp >= 0xe000 && cp <= 0xf8ff)) lost = true;
    else out += c;
  }
  return out || (lost ? null : "");
}
const namesKept = new Map<string, Map<string, string>>();
function glyphNames(name: StandardFonts): Map<string, string> {
  let m = namesKept.get(name);
  if (!m) namesKept.set(name, (m = new Map(encodingOf(name).map((e) => [String.fromCodePoint(e.cp), e.name]))));
  return m;
}
/** The width of a letter in the standard font this one is nearest to (for a font whose widths the file leaves out). */
function stdWidth(base: string, serif: boolean): (t: string | null) => number {
  const n = base.replace(/^[A-Z]{6}\+/, "").toLowerCase();
  if (/courier|mono|consol/.test(n)) return () => 0.6;
  const bold = /bold|black/.test(n);
  const own = /^symbol/.test(n) ? StandardFonts.Symbol : /zapf|dingbat/.test(n) ? StandardFonts.ZapfDingbats : null;
  const times = /times|serif|roman|georgia|garamond|palatino/.test(n) || serif;
  const f = std(own ?? (times ? (bold ? StandardFonts.TimesRomanBold : /ital/.test(n) ? StandardFonts.TimesRomanItalic : StandardFonts.TimesRoman) : bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica));
  const nameOf = glyphNames(own ?? StandardFonts.Helvetica);
  return (t) => (t ? [...t].reduce((w, c) => w + (Number(f.font.getWidthOfGlyph(nameOf.get(c) ?? "")) || 500), 0) / 1000 : 0.5);
}
const programs = new WeakMap<Stream, ReadonlyMap<number, string> | null>();
/** The encoding inside a Type 1 font program ("dup 65 /A put"): LaTeX's own fonts keep theirs only there. */
async function programCodes(f: PdfFile, desc: Dict | null): Promise<ReadonlyMap<number, string> | null> {
  const s = await f.get(desc?.get("/FontFile"));
  if (!(s instanceof Stream)) return null;
  const had = programs.get(s);
  if (had !== undefined) return had;
  const b = await f.bytes(s);
  let found: ReadonlyMap<number, string> | null = null;
  if (b) {
    const stop = b.subarray(0, 65536).indexOf("eexec");
    const head = b.toString("latin1", 0, stop < 0 ? 65536 : stop);
    const m = new Map<number, string>();
    if (/\/Encoding\s{1,5}StandardEncoding\b/.test(head)) found = STANDARD;
    else for (const x of head.matchAll(/\bdup\s{1,5}(\d{1,3})\s{0,5}\/([^\s/]{1,60})\s{1,5}put\b/g)) {
      const t = nameText(x[2]);
      if (t) m.set(Number(x[1]), t);
    }
    if (m.size) found = m;
  }
  programs.set(s, found);
  return found;
}

/** What a font takes to read, in bytes' worth of work, so a file of a million small fonts is not cheap. */
const FONT_COST = 50000;
export async function readFont(f: PdfFile, d: Dict): Promise<Font> {
  f.m.did(FONT_COST);
  if (f.m.late) await f.m.rest();
  const kind = await f.get(d.get("/Subtype"));
  const own = await mapOf(f, await f.get(d.get("/ToUnicode")));
  return kind === "/Type0" ? wideFont(f, d, own) : simpleFont(f, d, own, kind);
}
/** A list with its references looked up, at most `most` long. */
async function listOf(f: PdfFile, o: Obj | undefined, most: number): Promise<Obj[] | null> {
  const list = await f.get(o);
  if (!Array.isArray(list)) return null;
  const out = list.slice(0, most);
  for (let i = 0; i < out.length; i++) if (out[i] instanceof Ref) out[i] = await f.get(out[i]);
  return out;
}

async function simpleFont(f: PdfFile, d: Dict, own: CMap | null, kind: Obj): Promise<Font> {
  const drawn = kind === "/Type3";
  const desc = await f.dict(d.get("/FontDescriptor"));
  const base = String((await f.get(d.get("/BaseFont"))) ?? "").slice(1);
  const plain = base.replace(/^[A-Z]{6}\+/, "");
  const flags = num(await f.get(desc?.get("/Flags"))) ?? 0;
  const symbol = /^symbol/i.test(plain);
  const enc = await f.get(d.get("/Encoding"));
  const named = (o: Obj) => (o === "/WinAnsiEncoding" ? WIN : o === "/MacRomanEncoding" ? MAC : o === "/StandardEncoding" ? STANDARD : null);
  let codes: ReadonlyMap<number, string> | null = named(isDict(enc) ? await f.get(enc.get("/BaseEncoding")) : enc);
  if (!codes) {
    if (symbol) codes = ownCodes(StandardFonts.Symbol);
    else if (/zapfdingbats/i.test(plain)) codes = ownCodes(StandardFonts.ZapfDingbats);
    else if (!drawn) codes = (await programCodes(f, desc)) ?? (flags & 4 || desc?.has("/FontFile3") ? null : kind === "/TrueType" ? WIN : STANDARD);
  }
  const letters = new Map(codes ?? []);
  const diff = isDict(enc) ? await listOf(f, enc.get("/Differences"), 2000) : null;
  if (diff) {
    let at = 0;
    const unknown = new Map<number, string>();
    for (const x of diff) {
      if (typeof x === "number") at = x;
      else if (typeof x === "string") {
        const t = x === "/.notdef" ? "\u200b" : nameText(x.slice(1)); // (.notdef: this code shows nothing)
        if (t) letters.set(at, t);
        else letters.delete(at), unknown.set(at, x.slice(1)); // a name that says nothing: no letters, not the ones of the code it took over
        at++;
      }
    }
    const tex = drawn && unknown.size ? texPictures(unknown) : null;
    if (tex) for (const c of unknown.keys()) if (tex.has(c)) letters.set(c, tex.get(c)!);
  }
  const first = num(await f.get(d.get("/FirstChar"))) ?? 0;
  const widths = (await listOf(f, d.get("/Widths"), 256))?.map(num) ?? null;
  const missing = num(await f.get(desc?.get("/MissingWidth")));
  const m = drawn ? ((await listOf(f, d.get("/FontMatrix"), 6))?.map((x) => num(x) ?? 0) ?? null) : null;
  const unit = m ? Math.abs(m[0]) || Math.abs(m[1]) || 0.001 : 0.001;
  const guess = widths ? null : stdWidth(plain, !!(flags & 2));
  const glyphs: Glyph[] = [];
  for (let c = 0; c < 256; c++) {
    const t = clean(own?.to.get(c), symbol) ?? clean(letters.get(c), symbol) ?? (c === 32 ? " " : null);
    const w = widths ? widths[c - first] ?? missing : null;
    glyphs.push({ t, w: w !== null ? w * unit : guess ? guess(t) : 0, gap: c === 32 });
  }
  // a font drawn by hand: its em from its box, else from how wide its letters are
  let em = 1;
  if (m) {
    const box = (await listOf(f, d.get("/FontBBox"), 4))?.map((x) => num(x) ?? 0);
    const tall = box?.length === 4 ? Math.abs(box[3] - box[1]) * (Math.abs(m[3]) || unit) : 0;
    const some = glyphs.filter((g) => g.t && g.w > 0).map((g) => g.w).sort((a, b) => a - b);
    const wide = some.length ? some[some.length >> 1] * 2 : 0;
    em = wide && !(tall > wide * 0.4 && tall < wide * 2.5) ? wide : tall || wide || 1;
  }
  return { codes: (s) => { const out = new Array<number>(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }, glyph: (c) => glyphs[c], em };
}

async function wideFont(f: PdfFile, d: Dict, own: CMap | null): Promise<Font> {
  const kids = await f.get(d.get("/DescendantFonts"));
  const kid = await f.dict(Array.isArray(kids) ? kids[0] : kids);
  const symbol = /symbol/i.test(String((await f.get(d.get("/BaseFont"))) ?? ""));
  const enc = await f.get(d.get("/Encoding"));
  const map = await mapOf(f, enc);
  const name = typeof enc === "string" ? enc : "";
  // "UniJIS-UTF16-H" and its family: the codes are the letters themselves
  const direct = /^\/Uni.*-(UCS2|UTF16)-/.test(name);
  const space = map?.space.length ? map.space : /^\/Identity/.test(name) || direct || !own?.space.length ? null : own.space;
  const wide = (num(await f.get(kid?.get("/DW"))) ?? 1000) / 1000;
  const widths = new Map<number, number>();
  const list = await f.get(kid?.get("/W"));
  let left = MAP_MAX;
  const put = (c: number, w: number | null) => { if (left-- > 0 && (widths.has(c) || f.m.keep())) widths.set(c, (w ?? 1000) / 1000); };
  if (Array.isArray(list)) {
    for (let i = 0; i + 1 < list.length && left > 0; ) {
      f.m.did(STEP);
      if (f.m.late) await f.m.rest();
      const from = num(await f.get(list[i])) ?? 0;
      const next = await f.get(list[i + 1]);
      if (Array.isArray(next)) {
        for (let k = 0; k < next.length && left > 0; k++) put(from + k, num(next[k] instanceof Ref ? await f.get(next[k]) : next[k]));
        i += 2;
      } else {
        const w = num(await f.get(list[i + 2]));
        for (let c = from; c <= Math.min(num(next) ?? from, from + 65535) && left > 0; c++) put(c, w);
        i += 3;
      }
    }
  }
  const cidOf = (c: number) => {
    const r = map?.cid;
    if (!r?.length) return c;
    let lo = 0;
    let hi = r.length;
    while (lo < hi) { const k = (lo + hi) >> 1; if (r[k].lo <= c) lo = k + 1; else hi = k; }
    const x = r[lo - 1];
    return x && c <= x.hi ? x.at + c - x.lo : 0;
  };
  const kept = new Map<number, Glyph>();
  const make = (c: number): Glyph => ({ t: clean(own?.to.get(c) ?? (direct ? letter(c) : null), symbol), w: widths.get(cidOf(c)) ?? wide, gap: false });
  return {
    codes: (s) => {
      const out: number[] = [];
      if (!space) {
        for (let i = 0; i + 1 < s.length; i += 2) out.push((s.charCodeAt(i) << 8) | s.charCodeAt(i + 1));
        return out;
      }
      const short = Math.min(...space.map((r) => r.n)) || 1;
      for (let i = 0; i < s.length; ) {
        let took = short;
        for (let n = 1; n <= 4 && i + n <= s.length; n++) {
          const v = value(s.slice(i, i + n));
          if (space.some((r) => r.n === n && v >= r.lo && v <= r.hi)) { took = n; break; }
        }
        out.push(value(s.slice(i, i + took)));
        i += took;
      }
      return out;
    },
    glyph: (c) => {
      const had = kept.get(c);
      if (had) return had;
      const g = make(c);
      if (kept.size < 2000) kept.set(c, g);
      return g;
    },
    em: 1,
  };
}
