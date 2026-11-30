// "Watch it write": the paper's Google Doc opens right away with its title and every heading, and each part
// appears in it paragraph by paragraph the moment it's written. At the end the whole doc is laid out properly in
// one go (format, highlights, references), so what the student keeps is exactly what the one-shot doc would be.
// Every write is queued (one at a time) and finds its spot by the part's placeholder line, never by a remembered
// position, so the student scrolling or clicking in the doc doesn't break anything.

import { log as bb } from "./blackbox";
import type { DocEl } from "./docEdit";
import { docRequests, type Para, type Style } from "./paperFormat";

/** The line that holds a part's place until it's written. Unique per part. (pure) */
export const placeholderText = (i: number, n: number) => `Milo is writing this part (${i + 1} of ${n})…`;

/** Where a paragraph whose text is exactly `text` sits, and where the body ends. (pure) */
export function findPara(content: DocEl[], text: string): { start: number; end: number; bodyEnd: number } | null {
  let bodyEnd = 1;
  let hit: { start: number; end: number } | null = null;
  for (const el of content) {
    if (typeof el.endIndex === "number") bodyEnd = Math.max(bodyEnd, el.endIndex);
    if (!el.paragraph || hit) continue;
    const t = (el.paragraph.elements ?? []).map((r) => r.textRun?.content ?? "").join("").replace(/\n$/, "");
    if (t === text && typeof el.startIndex === "number" && typeof el.endIndex === "number") hit = { start: el.startIndex, end: el.endIndex };
  }
  return hit ? { ...hit, bodyEnd } : null;
}

/** A part's text as the paragraphs it's revealed in. (pure) */
export const revealParas = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((x) => x.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);

/** Requests that put one paragraph in just before a part's placeholder (in the paper's look, not the placeholder's). (pure) */
export function insertBefore(at: number, para: string): unknown[] {
  const text = `${para}\n`;
  return [
    { insertText: { location: { index: at }, text } },
    // the new text takes on the placeholder's grey italic: clear that back to the paper's plain text
    { updateTextStyle: { range: { startIndex: at, endIndex: at + para.length }, textStyle: {}, fields: "italic,foregroundColor" } },
  ];
}

/** Requests that remove a part's placeholder once the part is in. The body's last newline can't go, so a
 *  placeholder at the very end takes the newline before it instead. (pure) */
export function removePara(p: { start: number; end: number; bodyEnd: number }): unknown[] {
  if (p.end >= p.bodyEnd) return p.start > 1 ? [{ deleteContentRange: { range: { startIndex: p.start - 1, endIndex: p.end - 1 } } }] : [];
  return [{ deleteContentRange: { range: { startIndex: p.start, endIndex: p.end } } }];
}

export type LiveIO = {
  create: (title: string) => Promise<{ id: string; url: string }>;
  batch: (id: string, requests: unknown[]) => Promise<void>;
  read: (id: string) => Promise<{ content: DocEl[] }>;
  wait?: (ms: number) => Promise<void>;
};
export type LiveDoc = {
  /** Make the doc with the title, headings and a placeholder for every part. */
  start: (title: string, skeleton: Para[], style: Style) => Promise<{ url: string }>;
  /** Part i is written: reveal it paragraph by paragraph in place of its placeholder. Never throws. */
  show: (i: number, n: number, text: string) => void;
  /** Everything's done: replace the whole doc with the finished, formatted paper. */
  finish: (paras: Para[], style: Style) => Promise<{ url: string }>;
};

/** The skeleton the student sees first: header, title, each heading with its placeholder. (pure) */
export function skeletonOf(header: Para[], title: string, headings: string[]): Para[] {
  return [...header, { text: title, role: "title" }, ...headings.flatMap((h, i): Para[] => [{ text: h, role: "heading" }, { text: placeholderText(i, headings.length), role: "body" }])];
}

/** Placeholders look like a note, not like the paper: grey italic. (pure) */
function placeholderStyle(paras: Para[], start: number): unknown[] {
  const out: unknown[] = [];
  let at = start;
  for (const p of paras.filter((x) => x.text.trim())) {
    const len = p.text.replace(/\r?\n+/g, " ").trim().length + 1;
    if (/^Milo is writing this part \(\d+ of \d+\)…$/.test(p.text)) out.push({ updateTextStyle: { range: { startIndex: at, endIndex: at + len - 1 }, textStyle: { italic: true, foregroundColor: { color: { rgbColor: { red: 0.45, green: 0.42, blue: 0.55 } } } }, fields: "italic,foregroundColor" } });
    at += len;
  }
  return out;
}

export function liveDoc(io: LiveIO): LiveDoc {
  let id = "";
  let url = "";
  let queue: Promise<void> = Promise.resolve();
  let broken = false;
  const wait = io.wait ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const later = (job: () => Promise<void>) => {
    queue = queue.then(async () => {
      if (broken || !id) return;
      try {
        await job();
      } catch (e) {
        broken = true; // the finished doc is rewritten whole anyway, so a missed reveal costs nothing
        bb("assignment", "live_failed", { error: (e as Error).message.slice(0, 120) });
      }
    });
  };
  const writeAll = async (paras: Para[], style: Style, first: unknown[] = []) => {
    let at = 1;
    let pre = first;
    if (!paras.some((p) => p.text.trim()) && pre.length) await io.batch(id, pre);
    for (let i = 0; i < paras.length; i += 40) {
      const chunk = paras.slice(i, i + 40);
      const { requests, next } = docRequests(chunk, at, style);
      // plain text first (inserted text takes on its neighbour's look), then grey italic only on placeholders
      const plain = next > at + 1 ? [{ updateTextStyle: { range: { startIndex: at, endIndex: next - 1 }, textStyle: {}, fields: "italic,foregroundColor" } }] : [];
      await io.batch(id, [...pre, ...requests, ...plain, ...placeholderStyle(chunk, at)]);
      pre = [];
      at = next;
    }
  };
  return {
    async start(title, skeleton, style) {
      const d = await io.create(title);
      id = d.id;
      url = d.url;
      await writeAll(skeleton, style);
      bb("assignment", "live_doc", { parts: skeleton.filter((p) => p.role === "heading").length });
      return { url };
    },
    show(i, n, text) {
      const ph = placeholderText(i, n);
      const paras = revealParas(text);
      paras.forEach((para, k) =>
        later(async () => {
          const at = findPara((await io.read(id)).content, ph);
          if (!at) throw new Error(`placeholder ${i + 1} not found`);
          await io.batch(id, insertBefore(at.start, para));
          if (k === paras.length - 1) {
            const p2 = findPara((await io.read(id)).content, ph);
            if (p2) await io.batch(id, removePara(p2));
          }
          await wait(250); // paragraph by paragraph, so it reads like it's being typed
        })
      );
    },
    async finish(paras, style) {
      await queue;
      if (!id) throw new Error("no live doc");
      const content = (await io.read(id)).content;
      const end = content.reduce((m, el) => Math.max(m, el.endIndex ?? 1), 1);
      await writeAll(paras, style, end - 1 > 1 ? [{ deleteContentRange: { range: { startIndex: 1, endIndex: end - 1 } } }] : []);
      return { url };
    },
  };
}
