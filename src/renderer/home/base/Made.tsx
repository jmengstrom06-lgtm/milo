// What Milo made, shown the same everywhere: in the chat it was asked in, on the class page and in the Library. And the same
// next steps under all of it. Only what the student clicks happens.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { lessonIn } from "../../../main/lessonPlace";
import Drawing, { cleanSvg } from "../../kit/Drawing";
import Graph, { svgToPng } from "../../kit/Graph";
import type { LibApp, LibItem, Note, Plan, Sketch, Table } from "../../kit/types";
import MathText from "../../MathText";
import { shrink } from "./boardDraw";
import { blobOf } from "./files";
import { noteParts, noteWords, picLine, setOf, textOf, whatOf, type Made } from "./madeList";
import { DeckView, DocView, FileBar, SheetView } from "./Paper";
import Rich, { isRich } from "./Rich";
import { readDeck, readDoc } from "../../../main/docShape";

type Milo = Window["milo"];

/** The thing behind a mark in a chat, read from this Mac. undefined: still looking. null: it was deleted, or it is on another device. */
export function useMade(M: Milo, m: Made | null, again = 0): LibItem | Note | null | undefined {
  const [it, setIt] = useState<LibItem | Note | null | undefined>(undefined);
  useEffect(() => {
    if (!m) return setIt(undefined);
    let over = false;
    const got = m.app === "note" ? M.kit.notes().then((l) => l.find((n: Note) => n.id === m.id) ?? null) : M.lib.list({ classId: "all", app: m.app }).then((l) => l.find((i: LibItem) => i.id === m.id) ?? null);
    void got.then((x) => !over && setIt(x), () => !over && setIt(null));
    return () => void (over = true);
  }, [M, m?.id, m?.app, again]);
  return it;
}

function Pic({ M, id, title }: { M: Milo; id: string; title: string }) {
  const it = useMade(M, { id, app: "sketch", title, classId: null }) as LibItem | null | undefined;
  return it ? <Body M={M} app="sketch" data={it.data} onLink={() => {}} /> : it === null ? <p className="bx-sub">The picture “{title}” was deleted.</p> : null;
}
function Flips({ data }: { data: unknown }) {
  const items = setOf(data)?.items ?? [], [on, setOn] = useState<ReadonlySet<number>>(new Set()), [all, setAll] = useState(false);
  const turn = (i: number) => setOn((o) => { const s = new Set(o); if (!s.delete(i)) s.add(i); return s; });
  return (
    <>
      <div className="bm-cards">
        {items.slice(0, all ? 200 : 8).map((x, i) => (
          <button key={x.id ?? i} aria-expanded={on.has(i)} onClick={() => turn(i)}>
            <MathText text={x.prompt} />
            {on.has(i) ? <span className="bm-a"><MathText text={x.answer} /></span> : <small>Show the answer</small>}
          </button>
        ))}
      </div>
      {items.length > 8 && <button className="bx-more" onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${items.length}`}</button>}
    </>
  );
}
/** The thing itself. */
export function Body({ M, app, data, onLink }: { M: Milo; app: LibApp | "note"; data: unknown; onLink: (url: string) => void }): ReactNode {
  if (app === "note")
    return noteParts(String((data as Note).body ?? "")).map((p, i) => ("pic" in p ? <Pic key={i} M={M} id={p.pic} title={p.title} /> : isRich(p.text) ? <Rich key={i} text={p.text} onLink={onLink} /> : <div key={i} className="bm-words">{p.text}</div>));
  if (app === "sketch") {
    const s = data as Sketch;
    return <div className="bm-pic">{s.graph ? <Graph spec={s.graph} interactive /> : s.svg ? <Drawing svg={s.svg} /> : s.img ? <img src={s.img} alt={s.title || "Picture"} /> : <p className="bx-sub">There is no picture in this one.</p>}</div>;
  }
  if (app === "sheet") return <SheetView data={data as Table} />;
  if (app === "doc" || app === "slides") {
    const doc = app === "doc" ? readDoc(data) : null, deck = app === "slides" ? readDeck(data) : null;
    return doc ? <DocView doc={doc} /> : deck ? <DeckView deck={deck} /> : <p className="bx-sub">I couldn't open this one.</p>;
  }
  if (app === "planner")
    return (
      <div className="bm-plan">
        {((data as Plan).days ?? []).map((d) => (
          <section key={d.date + d.label}>
            <h3>{d.label}</h3>
            <ul>{(d.tasks ?? []).map((t, i) => <li key={i}>{t.text}{t.minutes ? <small> {t.minutes} min</small> : null}</li>)}</ul>
          </section>
        ))}
      </div>
    );
  return <Flips data={data} />;
}

/** What can be done with anything he made, in the same order everywhere. A step that gives words back says them in place. */
export type Way = { label: string; go: () => void | Promise<string | void> };
export function Ways({ list, lead }: { list: Way[]; lead?: ReactNode }) {
  const [say, setSay] = useState(""), [busy, setBusy] = useState("");
  useEffect(() => {
    if (!say) return;
    const t = window.setTimeout(() => setSay(""), 6000);
    return () => window.clearTimeout(t);
  }, [say]);
  const run = async (w: Way) => {
    if (busy) return;
    setBusy(w.label);
    const r = await Promise.resolve(w.go()).catch(() => "That didn't work. Try again.");
    setBusy("");
    if (r) setSay(r);
  };
  return (
    <div className="bm-ways" role="group" aria-label="What next">
      {(say || lead) && <span role={say ? "status" : undefined}>{say || lead}</span>}
      {list.map((w) => <button key={w.label} disabled={!!busy} onClick={() => void run(w)}>{w.label}</button>)}
    </div>
  );
}

/** Something he made, in the chat it was asked in. */
export function MadeCard({ M, made, className, ways, onLink, again, onReady }: { /** it is drawn: the chat has grown */ onReady?: () => void; M: Milo; made: Made; className: string; ways: Way[]; onLink: (u: string) => void; again: number }) {
  const it = useMade(M, made, again), ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    if (it) ready.current?.();
  }, [!!it]);
  if (it === null) return <p className="bx-sub">{made.app === "note" ? `“${made.title}” isn't here. It was deleted, or it's on the computer it was made on.` : `“${made.title}” isn't here. It was deleted, or it's still on its way from your other device.`}</p>;
  if (!it) return <div className="bm-card" aria-busy="true"><header><h2>{made.title}</h2></header></div>;
  const data = made.app === "note" ? it : (it as LibItem).data;
  const doc = made.app === "note" ? (it as Note).doc : undefined;
  return (
    <section className="bm-card" aria-label={it.title}>
      <header><h2>{it.title}</h2><small>{whatOf(made.app, data)}</small></header>
      <div className="bm-body" data-long={["note", "doc", "sheet"].includes(made.app) ? "" : undefined} data-paper={made.app === "doc" || made.app === "slides" ? "" : undefined}><Body M={M} app={made.app} data={data} onLink={onLink} /></div>
      <FileBar M={M} id={made.id} app={made.app} data={data} png={made.app === "sketch" ? () => pngOf(data as Sketch) : undefined} />
      <Ways lead={`Saved in ${className || "your Library"}`} list={doc ? [{ label: "Open the Google Doc", go: () => onLink(doc) }, ...ways] : ways} />
    </section>
  );
}
export const isLesson = (it: LibItem) => !!lessonIn(it.data);

// ---------- as a picture ----------
const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = no;
    i.src = src;
  });
/** A drawing or a graph as a picture small enough for a screen. null: it can't be shown. */
export async function pictureFrom(s: Sketch): Promise<{ src: string; w: number; h: number } | null> {
  try {
    if (s.img) return await shrink(await blobOf(s.img), 1200);
    if (s.svg && !s.graph) {
      const clean = cleanSvg(s.svg);
      if (!clean) return null;
      const box = (clean.match(/viewBox="([^"]+)"/)?.[1] ?? "0 0 800 500").trim().split(/[\s,]+/).map(Number), w = box[2] > 0 ? box[2] : 800, h = box[3] > 0 ? box[3] : 500, k = 1200 / Math.max(w, h);
      const i = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean.replace(/^<svg/, `<svg width="${w * k}" height="${h * k}"`))}`);
      const c = document.createElement("canvas");
      (c.width = Math.round(w * k)), (c.height = Math.round(h * k));
      const g = c.getContext("2d")!;
      g.fillStyle = "#17131f";
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(i, 0, 0, c.width, c.height);
      return await shrink(await blobOf(c.toDataURL("image/png")), 1200);
    }
    if (!s.graph) return null;
    // the graph is drawn once out of sight, with its own styles
    const at = document.createElement("div");
    at.style.cssText = "position:fixed;left:-4000px;top:0;width:900px";
    document.body.append(at);
    const root = createRoot(at);
    try {
      root.render(<Graph spec={s.graph} animate={false} />);
      for (let i = 0; i < 40 && !at.querySelector("svg"); i++) await new Promise((r) => setTimeout(r, 25));
      const svg = at.querySelector("svg");
      return svg ? await shrink(await blobOf(await svgToPng(svg, s.title)), 1200) : null;
    } finally {
      root.unmount();
      at.remove();
    }
  } catch {
    return null;
  }
}

/** A drawing as a PNG file: to put in a paper or on a slide. */
export async function pngOf(s: Sketch): Promise<ArrayBuffer | null> {
  const p = await pictureFrom(s);
  if (!p) return null;
  const i = await load(p.src), c = document.createElement("canvas");
  (c.width = i.naturalWidth), (c.height = i.naturalHeight);
  c.getContext("2d")!.drawImage(i, 0, 0);
  const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  return b ? b.arrayBuffer() : null;
}

/** A copy in their notes: the words, and the drawing itself when there is one. Gives the note, or null when it wasn't saved. */
export async function keepAsNote(M: Milo, n: { title: string; className: string; text: string; /** a drawing already in the library */ pic?: string }): Promise<Note | null> {
  const body = [n.text.trim(), n.pic ? picLine(n.title, n.pic) : ""].filter(Boolean).join("\n\n");
  if (!body) return null;
  return (await M.kit.saveNote({ title: n.title.slice(0, 200) || "Note", course: n.className || "General", body }).catch(() => null)) as Note | null;
}
/** Anything he made, into the notes. */
export const madeToNote = (M: Milo, app: LibApp, it: LibItem, className: string) => keepAsNote(M, { title: it.title, className, text: textOf(app, it.data), ...(app === "sketch" ? { pic: it.id } : {}) });
export { noteWords };
