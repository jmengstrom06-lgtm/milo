// The words of a PDF, page by page, on this Mac (tests/pdfText.test.ts). A course file is untrusted, and one made to
// hurt could keep the reader busy for minutes or eat all the memory. So the reader (pdfReader.ts) never runs in the main
// process: it runs in a worker thread with its own memory limit, and this side's clock ends that thread whatever it is
// doing. Each page is handed over when it is done, so a reading that is ended still gives the pages before.
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { StandardFontEmbedder, StandardFonts } from "pdf-lib";
import { useStdFonts, type StdFonts, type StdName } from "./pdfFonts";
import { usePako, type Pako } from "./pdfObjects";
import { PDF_LIMITS, readPages, whyOf, type OnPage, type PdfPages } from "./pdfReader";

export type { PdfPages } from "./pdfReader";
type Limits = { pages?: number; ms?: number; chars?: number };
/** The biggest file that is read (what fileBase64 downloads at most). */
const PDF_MAX = 12e6;
const AT_ONCE = 2;
/** Past its own time limit the reader gets this long to say so, then its thread is ended. */
const GRACE_MS = 500;
const MEMORY = { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 };

let fonts: StdFonts | null = null;
/** The widths and codes of the standard fonts, from pdf-lib, as plain numbers and names. */
function stdFonts(): StdFonts {
  if (fonts) return fonts;
  const out = {} as StdFonts;
  const names: Record<StdName, StandardFonts> = { Helvetica: StandardFonts.Helvetica, "Helvetica-Bold": StandardFonts.HelveticaBold, "Times-Roman": StandardFonts.TimesRoman, "Times-Bold": StandardFonts.TimesRomanBold, "Times-Italic": StandardFonts.TimesRomanItalic, Symbol: StandardFonts.Symbol, ZapfDingbats: StandardFonts.ZapfDingbats };
  for (const [name, id] of Object.entries(names) as [StdName, StandardFonts][]) {
    const f = StandardFontEmbedder.for(id as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);
    const e = f.encoding as unknown as { supportedCodePoints: number[]; encodeUnicodeCodePoint: (c: number) => { code: number; name: string } };
    const signs = e.supportedCodePoints.map((cp) => ({ cp, ...e.encodeUnicodeCodePoint(cp) }));
    const widths: Record<string, number> = {};
    for (const { name: n } of signs) widths[n] = Number(f.font.getWidthOfGlyph(n)) || 0;
    out[name] = { signs, widths };
  }
  return (fonts = out);
}

/** pako, which pdf-lib brings with it: one plain file. Looked for from pdf-lib, wherever that sits. */
const pakoFile = () => require.resolve("pako/dist/pako_inflate.js", { paths: [path.dirname(require.resolve("pdf-lib"))] });

/** The first `max` bytes of zip data, however much more it holds (Node's own zlib gives all or nothing). */
export function unzipStart(data: Buffer, max: number): Buffer {
  const { Inflate } = require(pakoFile()) as Pako;
  const parts: Uint8Array[] = [];
  let n = 0;
  const full = new Error("enough");
  const z = new Inflate({ raw: true, chunkSize: 65536 });
  z.onEnd = () => {};
  z.onData = (chunk) => {
    parts.push(chunk);
    if ((n += chunk.length) >= max) throw full;
  };
  try {
    z.push(data, 2);
  } catch (e) {
    if (e !== full) throw e;
  }
  return Buffer.concat(parts).subarray(0, max);
}

/** The reader itself, in this thread: what the worker runs, for the tests of words and pages. The app uses pdfPages. */
export async function readPdf(buf: Buffer, lim: Limits = {}): Promise<PdfPages> {
  useStdFonts(stdFonts());
  usePako(require(pakoFile()) as Pako);
  return readPages(buf, lim);
}

// ---------- the worker ----------
const FILES = ["pdfObjects", "pdfFonts", "pdfLayout", "pdfReader"];
let sources: Record<string, string> | null = null;
/** Our own code as text, read here (where Electron can read inside app.asar; a worker never touches the app's files). The
 *  built app has .js files next to this one. From source (tests, evals) there is only the .ts: esbuild turns it into js.
 *  It is a tool of the development setup and is never asked for in the built app. */
function code(): Record<string, string> {
  if (sources) return sources;
  const out: Record<string, string> = {};
  for (const name of FILES) {
    const js = path.join(__dirname, `${name}.js`);
    if (fs.existsSync(js)) out[name] = fs.readFileSync(js, "utf8");
    else {
      const { transformSync } = require("esbuild") as { transformSync: (s: string, o: object) => { code: string } };
      out[name] = transformSync(fs.readFileSync(path.join(__dirname, `${name}.ts`), "utf8"), { loader: "ts", format: "cjs", target: "es2022" }).code;
    }
  }
  out.pako = fs.readFileSync(pakoFile(), "utf8");
  return (sources = out);
}
/** Runs in the worker (our own code): loads the reader from the text it was given, which can reach nothing else,
 *  and says each page as it is done. */
const WORKER = `"use strict";
const { parentPort, workerData: d } = require("node:worker_threads");
const mods = Object.create(null);
function load(name) {
  const id = name.replace(/^\\.\\//, "");
  if (mods[id]) return mods[id].exports;
  if (!Object.prototype.hasOwnProperty.call(d.code, id)) throw new Error("blocked module " + name);
  const module = (mods[id] = { exports: {} });
  new Function("module", "exports", "require", d.code[id])(module, module.exports, load);
  return module.exports;
}
load("./pdfFonts").useStdFonts(d.fonts);
load("./pdfObjects").usePako(load("pako"));
load("./pdfReader").readPages(Buffer.from(d.file), d.lim, (m) => parentPort.postMessage(m)).then(
  (r) => parentPort.postMessage({ done: { total: r.total, why: r.why, cut: r.cut } }),
);
`;

let busy = 0;
const waiting: (() => void)[] = [];
/** Every page's words, in reading order, one line per printed line. Never throws. Past a limit it stops and gives what it
 *  has (`total` is still the real number of pages, `cut` says it was stopped). At most two files are read at a time; the
 *  time limit starts when a file's turn comes. */
export async function pdfPages(buf: Buffer, lim: Limits = {}): Promise<PdfPages> {
  if (!buf || buf.length > PDF_MAX) return { pages: [], total: 0, why: "broken" };
  if (busy >= AT_ONCE) await new Promise<void>((go) => waiting.push(go)); // (its place was handed over)
  else busy++;
  try {
    return await inWorker(buf, lim);
  } catch {
    return { pages: [], total: 0, why: "broken" };
  } finally {
    const next = waiting.shift();
    if (next) next();
    else busy--;
  }
}

function inWorker(buf: Buffer, lim: Limits): Promise<PdfPages> {
  const ms = lim.ms ?? PDF_LIMITS.ms;
  return new Promise<PdfPages>((resolve) => {
    const start = Date.now();
    const pages: string[] = [];
    let total = 0;
    let whole = 0;
    let over = false;
    let worker: Worker | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (r: PdfPages) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      const w = worker;
      worker = null;
      if (!w) return resolve(r);
      // the next file waits until this thread and its memory are really gone (but not for ever)
      const go = setTimeout(() => resolve(r), GRACE_MS / 2);
      go.unref();
      w.terminate().catch(() => {}).then(() => (clearTimeout(go), resolve(r)));
    };
    /** Ended before it was done: the pages that came. */
    const partly = (by: "time" | "size") => end({ pages, total, why: pages.length ? whyOf(pages) : "broken", cut: { by, read: whole } });
    try {
      const file = new Uint8Array(buf).buffer; // its own copy, given away to the worker
      worker = new Worker(WORKER, {
        eval: true,
        workerData: { code: code(), fonts: stdFonts(), file, lim },
        transferList: [file],
        env: {}, // no environment variables (no keys) in the worker
        execArgv: [],
        stdout: true, // (it prints nothing; what Node itself might say stays here. Not read: reading holds the app open)
        stderr: true,
        resourceLimits: MEMORY,
      });
      timer = setTimeout(() => partly("time"), ms + GRACE_MS);
      timer.unref();
      worker.on("message", (m: Parameters<OnPage>[0] | { done: Omit<PdfPages, "pages"> }) => {
        if (over) return;
        if ("done" in m) end({ pages, total: m.done.total, why: m.done.why, ...(m.done.cut ? { cut: m.done.cut } : {}) });
        else if ("total" in m) total = m.total;
        else {
          // (this side's clock counts too, page by page; what the reader had when its own time was up is welcome)
          if (Date.now() - start >= ms + GRACE_MS) return partly("time");
          pages.push(m.page);
          if (m.whole) whole++;
        }
      });
      // out of memory: the pages that came. Anything else before the first word from it: it never started.
      const gone = (e?: Error & { code?: string }) => (total || e?.code === "ERR_WORKER_OUT_OF_MEMORY" ? partly("size") : end({ pages: [], total: 0, why: "broken" }));
      worker.on("error", gone);
      worker.on("exit", () => gone());
      worker.unref(); // never keeps the app, or a test, alive (last: listening for messages would hold it again)
    } catch {
      end({ pages: [], total: 0, why: "broken" }); // no worker, no reading: never here in the main process
    }
  });
}
