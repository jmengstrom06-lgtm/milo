// A file from the student's Mac, picked, dropped or pasted: read by the main process (words), and its pages drawn here as
// pictures when that is what they want to show. Adding it uploads nothing; once it is sent in a chat it is kept
// in the student's account too (src/main/chatFileSync.ts).
import type { FileWords, Part } from "../../../main/fileWords";
import { shrink } from "./boardDraw";

type Milo = Window["milo"];
export const FILE_TYPES = ".pdf,.doc,.docx,.rtf,.odt,.pptx,.xlsx,.csv,.txt,.md,.html,.htm,.py,.js,.java,.c,.cpp,.r,.sql,.json,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.tif,.tiff,.bmp";
export const IMAGE_NAME = /\.(png|jpe?g|webp|gif|heic|heif|tiff?|bmp)$/i;
const MAX = 40 * 1024 * 1024;
export type Ready = { key: string; file: File; title: string; kind: string; parts: Part[]; scan: boolean; cut: string; /** a picture: ready to show */ pic?: { src: string; w: number; h: number } };
export type Got = { ok: true; file: Ready } | { ok: false; name: string; why: string };
let n = 0;
/** One file, read. `wide`: how big its picture may be. */
export async function readFile(M: Milo, file: File, wide = 1400): Promise<Got> {
  const name = file.name || "Picture.png", no = (why: string): Got => ({ ok: false, name, why });
  if (file.size > MAX) return no("It's too big. 40 MB is the most I can read.");
  if (!file.size) return no("It's empty.");
  const bytes = await file.arrayBuffer().catch(() => null);
  if (!bytes) return no("I couldn't open it. If it's in iCloud, wait until it has downloaded."); // (or it was a folder)
  const r = await M.friends<FileWords & object>({ do: "file_read", name, bytes }).catch(() => null);
  if (!r?.ok) return no((r as { text?: string } | null)?.text ?? "I couldn't open it.");
  const w = r as Extract<FileWords, { ok: true }>, key = `f${++n}`;
  if (w.kind === "picture") {
    const pic = await shrink(w.src ? await blobOf(w.src) : new Blob([bytes], { type: file.type || "image/png" }), wide).catch(() => null);
    return pic ? { ok: true, file: { key, file, title: w.title, kind: "picture", parts: [], scan: false, cut: "", pic } } : no("I couldn't open that picture.");
  }
  return { ok: true, file: { key, file, title: w.title, kind: w.kind, parts: w.parts, scan: !!w.scan, cut: w.cut ?? "" } };
}
/** data: to a Blob, without fetch (the page may not load addresses). */
/** The files in a paste. Word and Excel put a picture of the words next to the words: then it is the words they want. */
export const pasted = (d: DataTransfer | null): File[] => (d && !(d.getData("text/plain").trim() && (d.types.includes("text/html") || d.types.includes("text/rtf"))) ? [...d.files] : []);
export async function blobOf(src: string): Promise<Blob> {
  const at = src.indexOf(","), raw = atob(src.slice(at + 1)), b = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) b[i] = raw.charCodeAt(i);
  return new Blob([b], { type: src.slice(5, src.indexOf(";")) });
}
export type Pages = { count: number; draw: (page: number, wide: number, most?: number) => Promise<{ src: string; w: number; h: number }>; close: () => void };
export const NO_SCAN = "I can't open this kind of scan. Take a screenshot of the page and add that.";
/** The pages of a PDF as pictures. The reader is only loaded when it is needed, and runs nothing that is inside the file. */
export async function pdfPictures(file: File): Promise<Pages> {
  const [lib, worker] = await Promise.all([import("pdfjs-dist/build/pdf.min.mjs"), import("pdfjs-dist/build/pdf.worker.min.mjs")]);
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker; // (in this window: a page opened from disk can't start a worker of its own)
  const bytes = new Uint8Array(await file.arrayBuffer());
  // JPEG 2000 scans need a decoder this page isn't allowed to run: their pages come out white, and that is said, never shown
  const jpx = new TextDecoder("latin1").decode(bytes).includes("/JPXDecode");
  const doc = await lib.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: true, disableFontFace: false, verbosity: 0 }).promise;
  return {
    count: doc.numPages,
    close: () => void doc.destroy(),
    draw: async (page, wide, most = 390_000) => {
      const p = await doc.getPage(page), one = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: Math.min(4, wide / one.width, (wide * 2.4) / one.height) });
      const c = document.createElement("canvas");
      (c.width = Math.round(v.width)), (c.height = Math.round(v.height));
      const g = c.getContext("2d")!;
      (g.fillStyle = "#fff"), g.fillRect(0, 0, c.width, c.height);
      await p.render({ canvasContext: g, viewport: v }).promise;
      p.cleanup();
      if (jpx) {
        const px = g.getImageData(0, 0, c.width, c.height).data;
        let ink = false;
        for (let i = 0; i < px.length && !ink; i += 4) ink = px[i] < 235;
        if (!ink) throw new Error("jpx");
      }
      let q = 0.86, src = c.toDataURL("image/jpeg", q);
      while (src.length > most && q > 0.3) src = c.toDataURL("image/jpeg", (q -= 0.14));
      return { src, w: c.width, h: c.height };
    },
  };
}
