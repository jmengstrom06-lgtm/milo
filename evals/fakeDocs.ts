// A tiny stand-in for Google Docs (used by the live-doc tests and the paper bench): the body as text,
// Docs index = position + 1, every range checked the way Google checks it.
import type { DocEl } from "../src/main/docEdit";
import type { LiveIO } from "../src/main/liveDoc";

export function fakeDocs() {
  let s = "\n";
  let firstText = 0;
  const check = (a: number, b: number) => {
    if (a < 1 || b > s.length + 1 || a > b) throw new Error(`bad range ${a}-${b} in ${s.length + 1}`);
  };
  const content = (): DocEl[] => {
    const out: DocEl[] = [];
    let at = 1;
    for (const line of s.split(/(?<=\n)/)) {
      out.push({ startIndex: at, endIndex: at + line.length, paragraph: { elements: [{ startIndex: at, textRun: { content: line } }] } });
      at += line.length;
    }
    return out;
  };
  const io: LiveIO = {
    create: async () => ({ id: "d1", url: "https://docs.google.com/document/d/d1/edit" }),
    read: async () => ({ content: content() }),
    wait: async () => {},
    batch: async (_id, reqs) => {
      for (const r of reqs as Record<string, any>[]) {
        if (r.insertText) {
          const i = r.insertText.location.index;
          check(i, i);
          s = s.slice(0, i - 1) + r.insertText.text + s.slice(i - 1);
        } else if (r.deleteContentRange) {
          const { startIndex: a, endIndex: b } = r.deleteContentRange.range;
          check(a, b);
          if (b >= s.length + 1) throw new Error("can't delete the body's last newline");
          s = s.slice(0, a - 1) + s.slice(b - 1);
        } else {
          const k = Object.keys(r)[0];
          const { startIndex: a, endIndex: b } = r[k].range;
          check(a, b);
        }
      }
      if (!firstText && /\n(?!Milo is writing)[^\n]{80,}\n/.test(s)) firstText = Date.now(); // a real paragraph showed up
    },
  };
  return { io, text: () => s, firstText: () => firstText };
}
