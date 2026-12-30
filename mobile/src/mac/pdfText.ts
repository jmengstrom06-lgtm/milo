// The words of a PDF, on the phone: the Mac's own reader (pdfReader.ts), without a thread of its own. It gives way between its
// steps and stops by itself at its limits, which are lower here.
import * as pako from "pako";
import { StandardFontEmbedder, StandardFonts } from "pdf-lib";
import { useStdFonts, type StdFonts, type StdName } from "../../../src/main/pdfFonts";
import { usePako, type Pako } from "../../../src/main/pdfObjects";
import { readPages, type PdfPages } from "../../../src/main/pdfReader";
export type { PdfPages } from "../../../src/main/pdfReader";
let ready = false;
function start() {
  if (ready) return;
  const out = {} as StdFonts;
  for (const [name, id] of Object.entries({ Helvetica: StandardFonts.Helvetica, "Helvetica-Bold": StandardFonts.HelveticaBold, "Times-Roman": StandardFonts.TimesRoman, "Times-Bold": StandardFonts.TimesRomanBold, "Times-Italic": StandardFonts.TimesRomanItalic, Symbol: StandardFonts.Symbol, ZapfDingbats: StandardFonts.ZapfDingbats }) as [StdName, StandardFonts][]) {
    const f = StandardFontEmbedder.for(id as unknown as Parameters<typeof StandardFontEmbedder.for>[0]), e = f.encoding as unknown as { supportedCodePoints: number[]; encodeUnicodeCodePoint: (c: number) => { code: number; name: string } };
    const signs = e.supportedCodePoints.map((cp) => ({ cp, ...e.encodeUnicodeCodePoint(cp) }));
    out[name] = { signs, widths: Object.fromEntries(signs.map(({ name: n }) => [n, Number(f.font.getWidthOfGlyph(n)) || 0])) };
  }
  useStdFonts(out);
  usePako(pako as unknown as Pako);
  ready = true;
}
let line: Promise<unknown> = Promise.resolve();
/** One file at a time. Never throws. */
export function pdfPages(buf: Buffer, lim: { pages?: number; ms?: number; chars?: number } = {}): Promise<PdfPages> {
  const broken: PdfPages = { pages: [], total: 0, why: "broken" };
  const r = line.then(async () => (!buf || buf.length > 25e6 ? broken : (start(), await readPages(buf, { pages: 120, ms: 12_000, chars: 400_000, ...lim })))).catch(() => broken);
  line = r;
  return r;
}
export function unzipStart(data: Uint8Array, max: number): Buffer {
  const parts: Uint8Array[] = [], full = new Error("enough"), z = new pako.Inflate({ raw: true, chunkSize: 65536 });
  let n = 0;
  z.onEnd = () => {};
  z.onData = (c: Uint8Array | string) => { parts.push(c as Uint8Array); if ((n += c.length) >= max) throw full; };
  try { z.push(data, 2); } catch (e) { if (e !== full) throw e; }
  return Buffer.concat(parts).subarray(0, max);
}
