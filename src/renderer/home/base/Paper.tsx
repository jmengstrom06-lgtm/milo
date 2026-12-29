// A document, a set of slides or a spreadsheet Milo made, as it will look when it is handed in: in the chat, and on a page of its
// own where the student types over anything, asks for a change, sees what changed, takes it back, and saves it as a real file.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cutSlides, deckPages, onePage } from "../../../main/deckLayout";
import { docHtml, LOOK_CSS, chartSvg, sheetOf, slideHtml } from "../../../main/docHtml";
import { bare, readDeck, readDoc, settle, spotsIn, typeOver, type Chart, type Deck, type Doc } from "../../../main/docShape";
import { formulaOk, loops, readGrid, shown, type Grid } from "../../../main/sheetMath";
import type { LibApp, LibItem, Table } from "../../kit/types";
import { Icon } from "./Shell";

type Milo = Window["milo"];
const Style = () => <style>{LOOK_CSS}</style>;

// ---------- typing over ----------
/** What was typed into a spot, back as words with their marks. An Enter they pressed is \u2029, a line break that was there is \n. */
export function marksOf(n: Node, bold = false, lean = false): string {
  let out = "";
  n.childNodes.forEach((c) => {
    if (c.nodeType === 3) return void (out += (c.textContent ?? "").replace(/\r?\n/g, "\u2029")); // (the browser writes an Enter as a plain new line)
    if (!(c instanceof HTMLElement)) return;
    if (c.tagName === "BR") return void (out += c.dataset.k === undefined ? "\u2029" : "\n");
    const w = c.style.fontWeight, b = !bold && (c.tagName === "B" || c.tagName === "STRONG" || w === "bold" || Number(w) >= 600), i = !lean && (c.tagName === "I" || c.tagName === "EM" || c.style.fontStyle === "italic"), t = marksOf(c, bold || b, lean || i);
    if (c.tagName === "DEL") return;
    const m = t.match(/^(\s*)([\s\S]*?)(\s*)$/)!, s = `${b ? "**" : ""}${i ? "*" : ""}`;
    out += `${/^(?:DIV|P)$/.test(c.tagName) && out ? "\u2029" : ""}${m[1]}${m[2] ? `${s}${m[2]}${[...s].reverse().join("")}` : ""}${m[3]}`;
  });
  return out;
}
/** What is being typed right now, for whoever has to take the page away under it. */
export type Live = { path: string; was: string; now: () => string; /** the page is going: nothing more is kept from it */ drop: () => void };
type Hands = {
  onType?: (path: string, text: string) => void;
  /** they stepped out of the page: paragraphs that became two are two now */
  onLeave?: () => void;
  live?: MutableRefObject<Live | null>;
};
const SAVE_AFTER = 900;
/** The page itself. While they type, what is on it is theirs: it is kept every second or so, and drawn again only when they step
 *  out of it. Until then no spot changes its number, so what they type can't land in another one. */
function Typed({ html, onType, onLeave, live, className, style }: { html: string; className?: string; style?: React.CSSProperties } & Hands) {
  const box = useRef<HTMLDivElement>(null), here = useRef(false), [draw, setDraw] = useState(0), page = useRef(html), waits = useRef<{ el: HTMLElement; t: number } | null>(null), call = useRef<Hands>({});
  if (!here.current) page.current = html;
  call.current = { onType, onLeave };
  const spot = (t: EventTarget | null) => (t instanceof Node ? (t instanceof HTMLElement ? t : t.parentElement)?.closest<HTMLElement>("[data-p]") ?? null : null);
  const keep = () => {
    const w = waits.current;
    if (!w) return;
    window.clearTimeout(w.t);
    waits.current = null;
    call.current.onType?.(w.el.dataset.p!, marksOf(w.el));
  };
  const leave = () => {
    if (!here.current) return;
    keep();
    here.current = false;
    if (live) live.current = null;
    call.current.onLeave?.();
  };
  useLayoutEffect(() => {
    window.addEventListener("pagehide", keep);
    return () => (window.removeEventListener("pagehide", keep), leave());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // (even when the words are the same: what the browser left behind while typing goes)
  useLayoutEffect(() => { if (draw && box.current && !here.current) box.current.innerHTML = page.current; }, [draw]);
  const shown = page.current;
  return (
    <div
      ref={box}
      className={className}
      style={style}
      dangerouslySetInnerHTML={useMemo(() => ({ __html: shown }), [shown])}
      onFocus={(e) => {
        const s = onType && spot(e.target);
        if (!s) return;
        here.current = true;
        if (live) live.current = { path: s.dataset.p!, was: marksOf(s), now: () => marksOf(s), drop: () => (waits.current && window.clearTimeout(waits.current.t), (waits.current = null), (here.current = false)) };
      }}
      onInput={(e) => {
        const s = onType && spot(e.target);
        if (!s) return;
        if (waits.current && waits.current.el !== s) keep();
        if (waits.current) window.clearTimeout(waits.current.t);
        waits.current = { el: s, t: window.setTimeout(keep, SAVE_AFTER) };
      }}
      onBlur={() => {
        keep();
        window.setTimeout(() => { if (!box.current?.contains(document.activeElement) && here.current) (leave(), setDraw((x) => x + 1)); }, 0);
      }}
      onPaste={(e) => { if (!spot(e.target)) return; e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); }}
      onDrop={(e) => spot(e.target) && e.preventDefault()}
      onKeyDown={(e) => {
        const s = spot(e.target);
        if (!s) return;
        if (!(e.metaKey || e.ctrlKey) || /^[biuzxcva]$/i.test(e.key)) e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey && !/^blocks\.\d+\.text$/.test(s.dataset.p!))) (e.preventDefault(), s.blur());
      }}
    />
  );
}

// ---------- a document ----------
/** As wide as there is room for, never wider than the real page. */
function useZoom(wide: number, most: number) {
  const el = useRef<HTMLDivElement>(null), [z, setZ] = useState(0);
  useLayoutEffect(() => {
    const at = el.current;
    if (!at) return;
    // (a scrollbar that comes makes it narrower, so shorter, so the scrollbar goes, and round again: that little bit is never taken back)
    let had = 0;
    const look = () => { const p = getComputedStyle(at), room = at.clientWidth - (parseFloat(p.paddingLeft) || 0) - (parseFloat(p.paddingRight) || 0); if (room <= 0 || (room > had && room - had < 24)) return; had = room; setZ(Math.min(most, room / wide)); };
    look();
    const o = new ResizeObserver(look);
    o.observe(at);
    return () => o.disconnect();
  }, [wide, most]);
  return [el, z] as const;
}
export function DocView({ doc, big, was, ...hands }: { doc: Doc; big?: boolean; was?: Pick<Doc, "blocks"> & Partial<Pick<Doc, "title" | "head">> } & Hands) {
  const { onType } = hands;
  const [el, z] = useZoom(816, big ? 1.05 : 0.86), s = useMemo(() => sheetOf(doc), [doc]), html = useMemo(() => docHtml(doc, { edit: !!onType && !was, was }), [doc, !!onType, was]);
  if (doc.look === "code") return <pre className="mk-codefile" tabIndex={0}>{doc.blocks[0].text}</pre>;
  return (
    <>
    {doc.look === "own" && <p className="mk-hint">Only the words are shown here. The Word file keeps your own look, pictures and page setup.</p>}
    <div className="mk-desk" ref={el} data-big={big ? "" : undefined}>
      <Style />
      {z > 0 && (
        <div className="mk-paper" style={{ zoom: z, padding: `${s.margin}in` }}>
          {s.top !== null && !s.skipFirst && <span className="mk-top" style={{ right: `${s.margin}in` }}>{s.top}1</span>}
          <Typed html={html} {...(was ? {} : hands)} />
        </div>
      )}
    </div>
    </>
  );
}

// ---------- slides ----------
export function DeckView({ deck, big, onNotes, turn = 0, ...hands }: { deck: Deck; big?: boolean; /** goes up when the slide under their hands was changed by someone else */ turn?: number; onNotes?: (slide: number, text: string) => void } & Hands) {
  const { onType } = hands;
  const n = deckPages(deck), [want, setAt] = useState(0), at = Math.min(want, n - 1), [stage, setStage] = useState(false), one = onePage(deck), notes = deck.slides[at]?.notes ?? "";
  const html = useMemo(() => slideHtml(deck, at, { edit: !!onType }), [deck, at, !!onType]), small = useMemo(() => (one ? [] : deck.slides.map((_, i) => slideHtml(deck, i))), [deck, one]);
  const cut = useMemo(() => (onType ? cutSlides(deck) : []), [deck, !!onType]);
  const strip = useRef<HTMLDivElement>(null), go = (i: number) => setAt(Math.max(0, Math.min(n - 1, i)));
  useEffect(() => { const c = strip.current?.children[at] as HTMLElement | undefined; if (c && strip.current) strip.current.scrollLeft = c.offsetLeft - strip.current.clientWidth / 2 + c.clientWidth / 2; }, [at]);
  return (
    <div className="mk-deck" data-one={one ? deck.kind : undefined} data-big={big ? "" : undefined}>
      <Style />
      <Typed key={`${at} ${turn}`} className="mk-stage" html={html} {...hands} />
      {!one && (
        <div className="mk-nav">
          <button aria-label="Slide before" disabled={!at} onClick={() => go(at - 1)}><Icon k="back" size={17} /></button>
          <span aria-live="polite">{at + 1} of {n}</span>
          <button aria-label="Next slide" disabled={at >= n - 1} onClick={() => go(at + 1)}><span className="mk-flip"><Icon k="back" size={17} /></span></button>
          <button className="mk-practice" onClick={() => setStage(true)}>Practice presenting</button>
        </div>
      )}
      {!one && n > 1 && (
        <div className="mk-strip" ref={strip} role="group" aria-label="Slides">
          {small.map((h, i) => <button key={i} aria-label={`Slide ${i + 1}: ${deck.slides[i].title}`} aria-current={i === at ? "true" : undefined} onClick={() => go(i)} dangerouslySetInnerHTML={{ __html: h }} />)}
        </div>
      )}
      {onType && cut.includes(at + 1) && <p className="mk-hint">There is more on this one than fits. {one ? "Ask Milo to make it shorter." : "All of it is in the notes of the PowerPoint. Ask Milo to split it into two slides."}</p>}
      {!one && (big || notes) && (
        <div className="mk-notes">
          <h3>What to say</h3>
          {onNotes ? <Notes key={`${at} ${turn}`} at={at} notes={notes} onNotes={onNotes} /> : <p>{notes}</p>}
        </div>
      )}
      {stage && <Practice deck={deck} from={at} onEnd={(i) => (setStage(false), go(i))} />}
    </div>
  );
}
/** What to say on a slide. Kept as they type. */
function Notes({ at, notes, onNotes }: { at: number; notes: string; onNotes: (slide: number, text: string) => void }) {
  const waits = useRef<{ text: string; t: number } | null>(null), call = useRef(onNotes);
  call.current = onNotes;
  const keep = () => { const w = waits.current; if (w) (window.clearTimeout(w.t), (waits.current = null), call.current(at, w.text)); };
  useLayoutEffect(() => (window.addEventListener("pagehide", keep), () => (window.removeEventListener("pagehide", keep), keep())), []); // eslint-disable-line react-hooks/exhaustive-deps
  return <textarea aria-label={`What to say on slide ${at + 1}`} defaultValue={notes} placeholder="Nothing written for this slide yet." onKeyDown={(e) => !(e.metaKey || e.ctrlKey) && e.stopPropagation()} onChange={(e) => { if (waits.current) window.clearTimeout(waits.current.t); waits.current = { text: e.target.value, t: window.setTimeout(keep, SAVE_AFTER) }; }} onBlur={keep} />;
}
/** A run through, alone: the slide, what to say, and the time. */
function Practice({ deck, from, onEnd }: { deck: Deck; from: number; onEnd: (at: number) => void }) {
  const [at, setAt] = useState(from), [s, setS] = useState(0), [peek, setPeek] = useState(true), n = deck.slides.length, el = useRef<HTMLDivElement>(null), html = useMemo(() => slideHtml(deck, at), [deck, at]);
  useEffect(() => { el.current?.focus(); const t = window.setInterval(() => setS((x) => x + 1), 1000); return () => window.clearInterval(t); }, []);
  const go = (d: number) => setAt((x) => Math.max(0, Math.min(n - 1, x + d)));
  return createPortal(
    <div className="mk-run" ref={el} role="dialog" aria-modal="true" aria-label="Practice presenting" tabIndex={-1} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") onEnd(at); else if (["ArrowRight", "PageDown"].includes(e.key) || (e.key === " " && (e.target as HTMLElement).tagName !== "BUTTON")) (e.preventDefault(), go(1)); else if (["ArrowLeft", "PageUp"].includes(e.key)) go(-1); else if (e.key === "Tab") {
      const l = [...el.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")], i = l.indexOf(document.activeElement as HTMLElement), to = e.shiftKey ? (i < 0 ? l.length - 1 : i - 1) : i + 1;
      (e.preventDefault(), l[(to + l.length) % l.length]?.focus());
    } }} onClick={() => el.current?.focus()}>
      <div className="mk-runslide" dangerouslySetInnerHTML={useMemo(() => ({ __html: html }), [html])} />
      <p className="mk-say" hidden={!peek}>{deck.slides[at].notes || "Nothing written for this slide."}</p>
      <div className="mk-nav">
        <button aria-label="Slide before" disabled={!at} onClick={() => go(-1)}><Icon k="back" size={17} /></button>
        <span>{at + 1} of {n}</span>
        <button aria-label="Next slide" disabled={at >= n - 1} onClick={() => go(1)}><span className="mk-flip"><Icon k="back" size={17} /></span></button>
        <time>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</time>
        <button onClick={() => setPeek(!peek)}>{peek ? "Hide the words" : "Show the words"}</button>
        <button onClick={() => onEnd(at)}>Done</button>
      </div>
    </div>,
    document.querySelector(".hb--base") ?? document.body
  );
}

// ---------- a spreadsheet ----------
/** The chart he picked for it, from its own columns. */
export function chartOf(g: Grid, c: Table["chart"]): Chart | null {
  if (!c || !["bar", "line", "pie"].includes(c.kind)) return null;
  const x = g.columns.indexOf(c.x ?? ""), y = g.columns.indexOf(c.y);
  if (y < 0) return null;
  const l = g.rows.filter((r) => typeof r[y] === "number" && !/^(?:grand |sub)?totals?\b/i.test(String(r[Math.max(0, x)]))).slice(0, 24);
  return l.length > 1 ? { type: c.kind as "bar", labels: l.map((r, i) => (x < 0 ? String(i + 1) : String(r[x]))), series: [{ name: c.y, values: l.map((r) => (g.fmt?.[y] === "percent" ? Math.round((r[y] as number) * 1000) / 10 : (r[y] as number))) }], ...(g.fmt?.[y] === "money" ? { unit: "$" } : g.fmt?.[y] === "percent" ? { unit: "%" } : {}) } : null;
}
export function SheetView({ data, onCell }: { data: Table; onCell?: (r: number, c: number, text: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const last = () => box.current?.contains(document.activeElement) && (document.activeElement as HTMLElement).blur(); window.addEventListener("pagehide", last); return () => window.removeEventListener("pagehide", last); }, []); // (quitting inside a cell keeps it)
  const g = useMemo(() => readGrid(data), [data]), chart = useMemo(() => g && chartOf(g, data.chart), [g, data]);
  const ids = useRef<{ g: Grid; l: number[]; next: number } | null>(null);
  if (!g) return <p className="bx-sub">There is nothing in this table.</p>;
  // (a row keeps its number while they type in it, its name too; a row put in or taken out moves the others with their numbers)
  if (ids.current?.g !== g) {
    const o = ids.current, n = g.rows.length;
    if (!o || o.g.rows.length === n) ids.current = { g, l: o?.l ?? g.rows.map((_, i) => i), next: o?.next ?? n };
    else {
      const eq = (i: number, j: number) => JSON.stringify(o.g.rows[i]?.[0]) === JSON.stringify(g.rows[j]?.[0]), m = o.g.rows.length;
      let top = 0, low = 0, next = o.next;
      while (top < Math.min(m, n) && eq(top, top)) top++;
      while (low < Math.min(m, n) - top && eq(m - 1 - low, n - 1 - low)) low++;
      ids.current = { g, l: g.rows.map((_, i) => (i < top ? o.l[i] : i >= n - low ? o.l[m - n + i] : next++)), next };
    }
  }
  const rowKey = ids.current!.l;
  const right = (j: number) => g.rows.some((r) => typeof r[j] === "number");
  return (
    <>
      <div className="bm-table mk-grid" ref={box}>
        <table>
          <thead><tr>{g.columns.map((c, i) => <th key={i} data-n={right(i) ? "" : undefined}>{c}</th>)}</tr></thead>
          <tbody>
            {g.rows.slice(0, 300).map((r, i) => (
              <tr key={rowKey[i]} data-sum={i === g.rows.length - 1 && /^(?:grand |sub)?totals?\b/i.test(String(r[0])) ? "" : undefined}>
                {g.columns.map((_, j) => {
                  const f = g.f?.[`${i},${j}`], t = shown(r[j], g.cf?.[`${i},${j}`] ?? g.fmt?.[j]);
                  return <td key={`${j} ${t}`} data-n={right(j) ? "" : undefined} title={f ? `=${f}` : undefined} {...(onCell ? { contentEditable: true, suppressContentEditableWarning: true, onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => (e.stopPropagation(), (e.key === "Enter" || e.key === "Escape") && (e.preventDefault(), e.currentTarget.blur())), onBlur: (e: React.FocusEvent<HTMLElement>) => { const v = (e.currentTarget.textContent ?? "").trim(); e.currentTarget.textContent = t; if (v !== t) onCell(i, j, v); }, "aria-label": `${typeof r[0] === "string" && r[0] && j ? r[0] : `Row ${i + 1}`}, ${g.columns[j]}: ${t || "empty"}` } : {})}>{t}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {g.rows.length > 300 && <p className="mk-hint">Showing the first 300 of {g.rows.length.toLocaleString("en-US")} rows. The Excel file has all of them.</p>}
      {chart && <><Style /><div className="mk-gridchart" dangerouslySetInnerHTML={{ __html: chartSvg(chart, { w: 7, h: 3.2, size: 11 }) }} /></>}
    </>
  );
}

// ---------- as a real file ----------
export type FileAs = { label: string; as: string };
/** What a thing can be saved as, the one a class asks for first. */
export function savesAs(app: LibApp | "note", data: unknown): FileAs[] {
  const W = { label: "Word", as: "docx" }, P = { label: "PDF", as: "pdf" };
  if (app === "slides") return [{ label: "PowerPoint", as: "pptx" }, P];
  if (app === "sheet") return [{ label: "Excel", as: "xlsx" }, { label: "CSV", as: "csv" }, P];
  if (app === "sketch") return [{ label: "Picture", as: "png" }];
  if (app === "study") return (data as { course?: unknown } | null)?.course ? [] : [W, P];
  if (app === "doc" && (data as Doc | null)?.look === "code") return [{ label: `.${(data as Doc).ext ?? "txt"} file`, as: "code" }];
  if (app === "doc" && (data as Doc | null)?.look === "own") return [W];
  return [W, P];
}
const GOOGLE: Partial<Record<LibApp | "note", string>> = { slides: "Google Slides", sheet: "Google Sheets", doc: "Google Docs", note: "Google Docs", planner: "Google Docs" };
export function FileBar({ M, id, app, data, png, children }: { M: Milo; id: string; app: LibApp | "note"; data: unknown; /** a drawing, as a picture */ png?: () => Promise<ArrayBuffer | null>; children?: ReactNode }) {
  const [busy, setBusy] = useState(""), [got, setGot] = useState<{ text: string; key?: string; name?: string } | null>(null), as = savesAs(app, data), code = app === "doc" && (data as Doc | null)?.look === "code";
  if (!as.length) return children ? <div className="mk-bar">{children}</div> : null;
  const save = async (a: FileAs) => {
    if (busy) return;
    setBusy(a.label), setGot(null);
    const bytes = a.as === "png" ? await png?.().catch(() => null) : undefined;
    const r = a.as === "png" && !bytes ? null : await M.friends<{ key: string; name: string; text: string }>({ do: "file_save", id, kind: app as never, as: a.as, ...(bytes ? { bytes } : {}) }).catch(() => null);
    setBusy("");
    setGot(r?.ok ? { text: r.text, key: r.key, name: r.name } : { text: (r as { text?: string } | null)?.text ?? "I couldn't make that file. Try again." });
  };
  const google = async () => {
    if (busy) return;
    setBusy("google"), setGot(null);
    const r = await M.friends<{ text: string }>({ do: "file_google", id, kind: app as never }).catch(() => null);
    setBusy("");
    setGot({ text: (r as { text?: string } | null)?.text ?? "Google wouldn't take it. Try again." });
  };
  const open = (show: boolean) => void M.friends<{ text?: string }>({ do: "file_open", id: got!.key, show }).then((r) => (r as { text?: string }).text && setGot({ ...got!, text: (r as { text: string }).text }), () => {});
  return (
    <div className="mk-bar" role="group" aria-label="Save it as a file">
      <Icon k="save" size={17} />
      {as.map((a) => <button key={a.as} disabled={!!busy} aria-busy={busy === a.label} onClick={() => void save(a)}>{busy === a.label ? "Making it" : a.label}</button>)}
      {GOOGLE[app] && !code && <button disabled={!!busy} aria-busy={busy === "google"} onClick={() => void google()}>{busy === "google" ? "Sending it" : GOOGLE[app]}</button>}
      {children}
      {got && (
        <p role="status">
          {got.name ? <><b>{got.name}</b> {got.text}</> : got.text}
          {got.key && <> <button onClick={() => open(false)}>{code ? "Show it" : "Open it"}</button> {!code && <button onClick={() => open(true)}>Show in Finder</button>}</>}
        </p>
      )}
    </div>
  );
}

// ---------- on a page of its own ----------
/** Open, big: type over anything, ask for a change, see what changed, take it back. Kept as you go. */
export function MadePage({ M, item, className, onChanged }: { M: Milo; item: LibItem; className: string; onChanged: () => void }) {
  const [data, setData] = useState(item.data), mine = useRef(item.updated), [show, setShow] = useState(false), [ask, setAsk] = useState(""), [say, setSay] = useState(""), [busy, setBusy] = useState(""), [turn, setTurn] = useState(0), [past, setPast] = useState<unknown[]>([]), alive = useRef(true), el = useRef<HTMLDivElement>(null);
  const read = (d: unknown): unknown => (item.app === "doc" ? readDoc(d) : item.app === "slides" ? readDeck(d) : d) ?? d;
  /** what is on the page now, with what is being typed; `kept`: how it was last saved; `touched`: the spots they typed in since */
  const now = useRef<unknown>(undefined), kept = useRef<unknown>(undefined), touched = useRef(new Set<string>()), spot = useRef(""), live = useRef<Live | null>(null), back = useRef(""), renumbered = useRef(0);
  /** typed before the paragraphs got other numbers, and not saved yet */
  const waiting = useRef<{ p: string; was: string; text: string }[]>([]);
  const edits = () => [...touched.current].flatMap((p) => { const was = at(kept.current, p), text = at(now.current, p); return typeof text === "string" && text !== was ? [{ p, was: String(was ?? ""), text }] : []; });
  if (now.current === undefined) kept.current = now.current = read(item.data);
  useEffect(() => ((alive.current = true), () => void (alive.current = false)), []);
  const at = (d: unknown, p: string): unknown => p.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], d);
  const title = (d: unknown) => (item.app !== "sheet" && !item.title.startsWith("Resume: ") ? String((d as { title?: string }).title ?? item.title) : item.title);
  /** It was changed somewhere else (in the chat, on another Mac): that is what is shown now, and what they typed that isn't in it yet
   *  goes where its words are. What has no place any more is said, never dropped without a word. */
  const absorb = (it: { data: unknown; updated: number }) => {
    if (it.updated <= mine.current) return;
    const l = live.current;
    if (l) {
      const next = item.app === "sheet" ? null : typeOver(now.current as Doc | Deck, l.path, l.now());
      if (next) ((now.current = next), touched.current.add(l.path));
      l.drop();
      live.current = null;
    }
    const all = [...waiting.current, ...edits()], lost: string[] = [];
    waiting.current = [];
    mine.current = it.updated;
    ((kept.current = now.current = read(it.data)), touched.current.clear(), (spot.current = ""), setPast([]));
    let caret = l && !all.some((e) => e.p === l.path) ? l.path : "";
    for (const { p, was, text } of all) {
      const same = (x: unknown) => typeof x === "string" && bare(x) === bare(was);
      const n = p.startsWith("blocks.") && /\.text$/.test(p) ? (now.current as Doc).blocks.findIndex((b) => same(b.text)) : -1, to = same(at(now.current, p)) ? p : n >= 0 ? `blocks.${n}.text` : "";
      const next = to ? typeOver(now.current as Doc | Deck, to, text) : null;
      if (next) ((now.current = next), touched.current.add(to));
      else if (at(now.current, to || p) !== text) lost.push(bare(text));
      if (l?.path === p) caret = to;
    }
    back.current = caret;
    if (lost.length) setSay(`This was changed somewhere else while you were typing. These words of yours aren't in it: ${lost.join(" / ")}`);
    (setData(now.current), setTurn((x) => x + 1));
    if (touched.current.size) put();
  };
  useEffect(() => absorb(item), [item.updated]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!back.current) return;
    const p = back.current;
    back.current = "";
    // (once the page is drawn again: the caret goes to the end of what they were typing)
    const t = window.setTimeout(() => {
      const s = el.current?.querySelector<HTMLElement>(`[data-p="${p}"][contenteditable]`);
      if (!s) return;
      s.focus();
      const r = document.createRange();
      (r.selectNodeContents(s), r.collapse(false));
      (window.getSelection()?.removeAllRanges(), window.getSelection()?.addRange(r));
    }, 30);
    return () => window.clearTimeout(t);
  }, [turn]);
  /** One save at a time, each on top of the last one, so an old page never writes over something newer. */
  const saving = useRef(false), again = useRef(false);
  const put = () => void ((again.current = true), saving.current || pump());
  const pump = async () => {
    saving.current = true;
    try {
      while (again.current) {
        again.current = false;
        const snap = now.current, sent = waiting.current.length, turnNo = renumbered.current, d = item.app === "sheet" ? snap : settle(snap as Doc | Deck), k = await M.lib.save({ id: item.id, app: item.app, title: title(d), data: d, base: mine.current }).catch(() => null);
        if (k) {
          mine.current = Math.max(mine.current, k.updated);
          waiting.current.splice(0, sent);
          if (turnNo === renumbered.current) kept.current = snap;
          else waiting.current = waiting.current.filter((e) => at(snap, e.p) !== e.text); // (they stepped out while it was on its way: what it held is kept)
          if (turnNo === renumbered.current) for (const p of [...touched.current]) if (at(snap, p) === at(now.current, p)) touched.current.delete(p);
          onChanged();
          continue;
        }
        const it = (await M.lib.list({ classId: "all", app: item.app }).catch(() => null))?.find((x: LibItem) => x.id === item.id);
        if (it && it.updated > mine.current) {
          if (item.app === "sheet") setSay("This was changed somewhere else, so your last cell isn't in it. Type it once more.");
          absorb(it);
        } else setSay(it ? "I couldn't save that change. It may be too big." : "This was deleted somewhere else, so it can't be saved. Copy what you need.");
      }
    } finally {
      saving.current = false;
    }
  };
  // the window goes while a save is on its way: the last words go at once
  useEffect(() => {
    const last = () => void (saving.current && again.current && M.lib.save({ id: item.id, app: item.app, title: title(now.current), data: item.app === "sheet" ? now.current : settle(now.current as Doc | Deck) }));
    window.addEventListener("pagehide", last);
    return () => window.removeEventListener("pagehide", last);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Kept at once, drawn later: the page belongs to whoever is typing on it. */
  const type = (path: string, text: string) => {
    const was = now.current as Doc | Deck, next = typeOver(was, path, text);
    if (!next) return;
    if (spot.current !== path) (setPast((l) => [...l.slice(-49), was]), (spot.current = path), setSay(""));
    now.current = next;
    touched.current.add(path);
    put();
  };
  const leave = () => {
    // (numbers move now, so what isn't saved yet is known by the new ones)
    const next = settle(now.current as Doc | Deck);
    if (JSON.stringify(next) !== JSON.stringify(now.current)) (waiting.current.push(...edits()), touched.current.clear(), (kept.current = next), renumbered.current++);
    now.current = next;
    spot.current = "";
    setData(next);
  };
  const notes = (i: number, t: string) => (type(`slides.${i}.notes`, t), setData(now.current));
  const cell = (r: number, c: number, text: string) => {
    const was = now.current, t = structuredClone(was) as Table & Grid, f = { ...(t.f ?? {}) }, how = t.cf?.[`${r},${c}`] ?? t.fmt?.[c];
    if (how === "percent" && /^\d+(?:\.\d+)?$/.test(text) && Number(text) >= 1) text += "%"; // (90 in a column of percents is 90%, as in Excel)
    delete f[`${r},${c}`];
    if (text[0] === "=" && !formulaOk(text.slice(1))) return setSay("That formula isn't finished, or I don't know it. Try one like =SUM(B2:B6). I left the cell as it was.");
    t.rows = t.rows.map((row, i) => (i === r ? row.map((v, j) => (j === c ? text : v)) : row));
    const g = readGrid({ ...t, f });
    if (!g) return;
    if (loops(g, r, c)) return setSay("That formula counts its own cell, so it never ends. I left the cell as it was.");
    (setPast((l) => [...l.slice(-49), was]), setSay(""));
    now.current = { ...t, ...g, f: g.f, cf: g.cf, hand: true };
    (setData(now.current), put());
  };
  const change = async () => {
    const text = ask.trim();
    if (!text || busy) return;
    setBusy("Working on it"), setSay("");
    const off = M.onPaperProgress((p) => p.stage === "writing" && alive.current && setBusy(p.text));
    const r = (await M.friends<{ say?: string; answer?: string; made?: { id: string } }>({ do: "file_change", from: item.id, text, className }).catch(() => null)) as { ok: boolean; say?: string; answer?: string; text?: string } | null;
    off();
    if (!alive.current) return onChanged(); // (they left this page: the lists still have to know)
    setBusy("");
    setSay(r?.ok ? r.say ?? r.answer ?? "Changed." : r?.text ?? "That didn't work. Try again.");
    if (r?.ok && !r.answer) (setAsk(""), await fresh());
  };
  const fresh = async () => {
    const it = (await M.lib.list({ classId: "all", app: item.app }).catch(() => [])).find((x: LibItem) => x.id === item.id);
    if (it) absorb(it);
    onChanged();
  };
  /** What they typed goes back first, one spot at a time, then what Milo changed. */
  const undo = async () => {
    setShow(false);
    if (past.length) {
      const was = past.at(-1);
      ((now.current = was), touched.current.clear(), (spot.current = ""), setPast(past.slice(0, -1)), setData(was), setTurn((x) => x + 1), put());
      return setSay("Took back the last thing you typed.");
    }
    const r = (await M.friends({ do: "file_undo", id: item.id }).catch(() => null)) as { ok: boolean; hand?: boolean; text?: string } | null;
    setSay(!r?.ok ? r?.text ?? "There is nothing to undo." : r.hand ? "Put back how it was before Milo's change. What you typed after it went too. Press Undo again to bring it all back." : "Put back how it was. Press it again to change your mind.");
    if (r?.ok) await fresh();
  };
  const doc = item.app === "doc" ? readDoc(data) : null, deck = item.app === "slides" ? readDeck(data) : null, was = (data as { was?: Doc } | null)?.was, spots = new Set(doc || deck ? spotsIn((doc ?? deck)!) : []).size, code = doc?.look === "code";
  const hands: Hands = busy ? {} : { onType: type, onLeave: leave, live };
  return (
    <div className="mk-page" ref={el}>
      {code ? <p className="mk-hint">Ask Milo for changes to the code, or save it and open it in your editor.</p> : <p className="mk-hint">{item.app === "sheet" ? "Click a cell to change it. The sums follow." : "Click any words to change them. It saves by itself."}{spots ? <b> {spots === 1 ? "One yellow spot is" : `${spots} yellow spots are`} yours to fill in.</b> : null}</p>}
      <button type="button" className="hb-sr" onClick={() => el.current?.parentElement?.querySelector<HTMLElement>(".mk-bar button")?.focus()}>Skip to saving it as a file</button>
      <form className="mk-ask" onSubmit={(e) => (e.preventDefault(), void change())}>
        <label className="hb-sr" htmlFor="mk-ask">Ask Milo to change it</label>
        <input id="mk-ask" value={ask} disabled={!!busy} autoComplete="off" placeholder={item.app === "slides" ? "Ask for a change: add a slide on the costs, make it 5 slides" : item.app === "sheet" ? "Ask for a change: add a column for tax" : code ? "Ask for a change: add comments, fix the error" : "Ask for a change: make the intro stronger, cut it to 2 pages"} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        {busy ? <button type="button" onClick={() => void M.paperStop()}>Stop</button> : <button disabled={!ask.trim()}>Change it</button>}
        {(was || past.length > 0) && !busy && <button type="button" onClick={() => void undo()}>Undo</button>}
        {was && doc && !code && !busy && <button type="button" aria-pressed={show} onClick={() => setShow(!show)}>{show ? "Hide changes" : "Show changes"}</button>}
      </form>
      {(busy || say) && <p className="mk-said" role="status">{busy ? `${busy}…` : say}</p>}
      {doc ? <DocView key={turn} doc={doc} big was={show ? was : undefined} {...hands} /> : deck ? <DeckView deck={deck} turn={turn} big {...hands} onNotes={busy ? undefined : notes} /> : <SheetView data={data as Table} onCell={busy ? undefined : cell} />}
    </div>
  );
}
