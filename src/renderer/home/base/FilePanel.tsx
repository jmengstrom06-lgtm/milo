// A file on its way to the screen: pick the pages or parts worth showing, as pictures or as words. Nothing goes up by itself.
import { isTable } from "./Rich";
import { useEffect, useRef, useState } from "react";
import type { Shape } from "../../../main/roomBoard";
import { NO_SCAN, type Pages, pdfPictures, type Ready } from "./files";
import { Icon } from "./Shell";

type Milo = Window["milo"];
export type PutUp = { w: number; h: number; make: (x: number, y: number) => Shape[] };
const MOST = 12, KEEPS = /^(pdf|slides|word|text)$/;
/** Pages side by side, three in a row. (pure) */
export function layPages(pics: { src: string; w: number; h: number; text: string }[]): PutUp {
  const cols = Math.min(3, pics.length), w = cols === 1 ? 560 : 420, gap = 24;
  const tall = pics.map((p) => Math.round((p.h / p.w) * w)), rows = Array.from({ length: Math.ceil(pics.length / cols) }, (_, r) => Math.max(...tall.slice(r * cols, r * cols + cols)));
  const top = (r: number) => rows.slice(0, r).reduce((n, h) => n + h + gap, 0);
  return { w: cols * w + (cols - 1) * gap, h: top(rows.length) - gap, make: (x, y) => pics.map((p, i) => ({ t: "img", x: x + (i % cols) * (w + gap), y: y + top(Math.floor(i / cols)), w, h: tall[i], src: p.src, ...(p.text.trim() ? { text: p.text.slice(0, 6000) } : {}) })) };
}
/** As tall as its words, then it scrolls. */
export const docOf = (title: string, all: string): PutUp => {
  const text = all.length > 19_900 ? `${all.slice(0, 19_900)}\n\n(It was longer. This is the first part.)` : all;
  const h = Math.min(420, 74 + text.split("\n").reduce((n, l) => n + (l.startsWith("|") ? (/^\|[ |-]+\|$/.test(l) ? 0.5 : 1.6) : Math.max(1, Math.ceil(l.length / 58))), 0) * 23);
  const w = isTable(all) ? Math.max(460, Math.min(860, 40 + all.split("\n").find((l) => l.startsWith("|"))!.split("|").length * 100)) : 460; // (a table needs its columns side by side)
  return { w, h, make: (x, y) => [{ t: "doc", x, y, w, h, title: title.slice(0, 200), text }] };
};
function Thumb({ pages, n, on, onPick, onBad }: { pages: Pages; n: number; on: boolean; onPick: () => void; onBad: () => void }) {
  const [src, setSrc] = useState(""), el = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let over = false;
    const io = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      io.disconnect();
      void pages.draw(n, 150, 60_000).then((p) => !over && setSrc(p.src), () => !over && onBad());
    });
    io.observe(el.current!);
    return () => ((over = true), io.disconnect());
  }, [pages, n]);
  return (
    <button ref={el} aria-pressed={on} aria-label={`Page ${n}`} onClick={onPick}>
      {src ? <img src={src} alt="" /> : <span />}
      <small>{n}</small>
    </button>
  );
}
export default function FilePanel({ M, file, classId, className, them, more, onPut, onDone }: { M: Milo; file: Ready; /** the class this screen is for, when it is one of mine */ classId: string | null; className: string; them: string; /** how many wait behind this one */ more: number; onPut: (p: PutUp) => void; onDone: () => void }) {
  const [as, setAs] = useState<"pages" | "words">(file.kind === "pdf" ? "pages" : "words");
  const [pages, setPages] = useState<Pages | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set(file.kind !== "pdf" && file.parts.length === 1 ? [0] : []));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(file.cut);
  const [kept, setKept] = useState("");
  useEffect(() => {
    if (file.kind !== "pdf") return;
    let got: Pages | null = null, over = false;
    pdfPictures(file.file).then((p) => (over ? p.close() : ((got = p), setPages(p))), () => !over && (file.parts.length ? setAs("words") : setNote("I couldn't draw its pages.")));
    return () => ((over = true), got?.close());
  }, [file]);
  const here = useRef(true);
  useEffect(() => ((here.current = true), () => void (here.current = false)), []);
  const flip = (i: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (!n.delete(i)) n.add(i);
      return n;
    });
  const choose = (x: "pages" | "words") => (setAs(x), setPicked(new Set()));
  const list = [...picked].sort((a, b) => a - b), full = as === "pages" && list.length > MOST;
  const put = async () => {
    setBusy(true);
    try {
      if (as === "words") onPut(docOf([file.title, list.length < file.parts.length && file.parts[list[0]]?.label && (list.length > 1 ? `${file.parts[list[0]].label} and ${list.length - 1} more` : file.parts[list[0]].label)].filter(Boolean).join(", "), list.map((i) => (list.length > 1 && file.parts[i].label ? `${file.parts[i].label}\n\n${file.parts[i].text}` : file.parts[i].text)).join("\n\n")));
      else {
        const pics = [];
        for (const i of list) pics.push({ ...(await pages!.draw(i + 1, 1300)), text: file.parts.find((p) => p.label === `Page ${i + 1}`)?.text ?? "" });
        if (!here.current) return; // (closed meanwhile: they changed their mind)
        onPut(layPages(pics));
      }
      onDone();
    } catch {
      if (!here.current) return;
      setNote(file.parts.length ? "I couldn't put that up. Try the words instead." : NO_SCAN);
      setBusy(false);
    }
  };
  const keep = async () => {
    setKept("busy");
    const r = await M.friends<{ title: string }>({ do: "file_class", id: classId, name: file.file.name, bytes: await file.file.arrayBuffer() }).catch(() => null);
    setKept(r?.ok ? "done" : "");
    if (!r?.ok) setNote(r?.text ?? "I couldn't save it to the class.");
  };
  const count = as === "pages" ? pages?.count ?? 0 : file.parts.length;
  return (
    <div className="bx-form bf">
      <h2>{file.title}</h2>
      <p className="bx-sub">{as === "pages" ? "Pick the pages to put up." : count > 1 ? "Pick the parts to put up." : "This goes on the screen."}{them && ` ${them} sees only what you put up.`}</p>
      {file.kind === "pdf" && file.parts.length > 0 && (
        <div className="br-tabs" role="group" aria-label="Show it as">
          <button aria-pressed={as === "pages"} onClick={() => choose("pages")}>Pages</button>
          <button aria-pressed={as === "words"} onClick={() => choose("words")}>Just the words</button>
        </div>
      )}
      {as === "pages" ? (
        <div className="bf-pages">{pages ? Array.from({ length: Math.min(300, count) }, (_, i) => <Thumb key={i} pages={pages} n={i + 1} on={picked.has(i)} onPick={() => flip(i)} onBad={() => setNote(file.parts.length ? "Some pages can't be shown. Just the words still works." : NO_SCAN)} />) : <p className="bx-sub">Opening it</p>}</div>
      ) : (
        <div className="br-list bf-parts">
          {file.parts.map((p, i) => (
            <button key={i} aria-pressed={picked.has(i)} onClick={() => flip(i)}>
              <b>{p.label || file.title}</b>
              <span>{p.text.slice(0, 260).replace(/\n\|[ |-]+\|\n/, "\n").replace(/ ?\| ?/g, "  ").trim()}</span>
            </button>
          ))}
        </div>
      )}
      {as === "pages" && count > 300 && <p className="bx-sub">The first 300 pages. For a later one, use Just the words.</p>}
      {note && <p className="bx-sub" role="status">{note}</p>}
      <footer>
        <button className="bx-go" disabled={!list.length || busy || full} onClick={() => void put()}>{busy ? "Putting it up" : full ? `${MOST} pages at a time` : list.length > 1 ? `Put up ${list.length} ${as === "pages" ? "pages" : "parts"}` : "Put it up"}</button>
        {count > 1 && as === "words" && list.length < count && <button className="bx-link" onClick={() => setPicked(new Set(file.parts.map((_, i) => i)))}>Pick all</button>}
        {more > 0 && <button className="bx-link" onClick={onDone}>Next file ({more})</button>}
      </footer>
      {classId && KEEPS.test(file.kind) && /\.(pdf|pptx|docx|txt|md|html?)$/i.test(file.file.name) && !file.scan && (
        <p className="bf-keep">
          {kept === "done" ? <><Icon k="check" size={15} /> Saved to {className}. Only you have it there.</> : <button className="bx-link" disabled={kept === "busy"} onClick={() => void keep()}>Also save it to {className}, just for me</button>}
        </p>
      )}
    </div>
  );
}
