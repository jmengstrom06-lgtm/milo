// A document, a set of slides or a spreadsheet Milo made, as it will look when it is handed in: in the chat, and on a page of its
// own where the student types over anything, asks for a change, sees what changed, takes it back, and saves it as a real file.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { deckPages, onePage } from "../../../main/deckLayout";
import { docHtml, LOOK_CSS, chartSvg, sheetOf, slideHtml } from "../../../main/docHtml";
import { readDeck, readDoc, spotsIn, typeOver, type Chart, type Deck, type Doc } from "../../../main/docShape";
import { formulaOk, readGrid, shown, type Grid } from "../../../main/sheetMath";
import type { LibApp, LibItem, Table } from "../../kit/types";
import { Icon } from "./Shell";

type Milo = Window["milo"];
const Style = () => <style>{LOOK_CSS}</style>;

// ---------- typing over ----------
/** What was typed into a spot, back as words with their marks. */
export function marksOf(n: Node, bold = false, lean = false): string {
  let out = "";
  n.childNodes.forEach((c) => {
    if (c.nodeType === 3) return void (out += c.textContent ?? "");
    if (!(c instanceof HTMLElement)) return;
    if (c.tagName === "BR") return void (out += "\n");
    const w = c.style.fontWeight, b = !bold && (c.tagName === "B" || c.tagName === "STRONG" || w === "bold" || Number(w) >= 600), i = !lean && (c.tagName === "I" || c.tagName === "EM" || c.style.fontStyle === "italic"), t = marksOf(c, bold || b, lean || i);
    if (c.tagName === "DEL") return;
    const m = t.match(/^(\s*)([\s\S]*?)(\s*)$/)!, s = `${b ? "**" : ""}${i ? "*" : ""}`;
    out += `${/^(?:DIV|P)$/.test(c.tagName) && out ? "\n" : ""}${m[1]}${m[2] ? `${s}${m[2]}${[...s].reverse().join("")}` : ""}${m[3]}`;
  });
  return out;
}
/** The page itself. While they type, what is on it is theirs: it is drawn again only when they step out of it. */
function Typed({ html, onType, className, style }: { html: string; onType?: (path: string, text: string) => boolean; className?: string; style?: React.CSSProperties }) {
  const box = useRef<HTMLDivElement>(null), here = useRef(false), was = useRef(""), [on, setOn] = useState(html);
  useEffect(() => { if (!here.current) setOn(html); }, [html]);
  const spot = (t: EventTarget | null) => (t instanceof HTMLElement ? t.closest<HTMLElement>("[data-p]") : null);
  const leave = (to: EventTarget | null) => {
    if (to instanceof Node && box.current?.contains(to)) return;
    here.current = false;
    setOn(latest.current);
  };
  const latest = useRef(html);
  latest.current = html;
  return (
    <div
      ref={box}
      className={className}
      style={style}
      dangerouslySetInnerHTML={useMemo(() => ({ __html: on }), [on])}
      onFocus={(e) => { const s = onType && spot(e.target); if (s) ((here.current = true), (was.current = s.innerHTML)); }}
      onBlur={(e) => {
        const s = onType && spot(e.target);
        if (!s) return;
        // (a paragraph that became two, or none, moves every number after it: then the page is drawn again at once)
        const moved = s.innerHTML !== was.current && onType(s.dataset.p!, marksOf(s));
        if (moved) (here.current = false), window.setTimeout(() => setOn(latest.current), 0);
        else window.setTimeout(() => leave(document.activeElement), 0);
      }}
      onPaste={(e) => { if (!spot(e.target)) return; e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); }}
      onDrop={(e) => spot(e.target) && e.preventDefault()}
      onKeyDown={(e) => {
        const s = spot(e.target);
        if (!s) return;
        e.stopPropagation();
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
    const look = () => at.clientWidth && setZ(Math.min(most, at.clientWidth / wide));
    look();
    const o = new ResizeObserver(look);
    o.observe(at);
    return () => o.disconnect();
  }, [wide, most]);
  return [el, z] as const;
}
export function DocView({ doc, big, was, onType }: { doc: Doc; big?: boolean; was?: Pick<Doc, "blocks">; onType?: (path: string, text: string) => boolean }) {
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
          <Typed html={html} onType={was ? undefined : onType} />
        </div>
      )}
    </div>
    </>
  );
}

// ---------- slides ----------
export function DeckView({ deck, big, onType, onNotes }: { deck: Deck; big?: boolean; onType?: (path: string, text: string) => boolean; onNotes?: (slide: number, text: string) => void }) {
  const n = deckPages(deck), [want, setAt] = useState(0), at = Math.min(want, n - 1), [stage, setStage] = useState(false), one = onePage(deck), notes = deck.slides[at]?.notes ?? "";
  const html = useMemo(() => slideHtml(deck, at, { edit: !!onType }), [deck, at, !!onType]), small = useMemo(() => (one ? [] : deck.slides.map((_, i) => slideHtml(deck, i))), [deck, one]);
  const strip = useRef<HTMLDivElement>(null), go = (i: number) => setAt(Math.max(0, Math.min(n - 1, i)));
  useEffect(() => { const c = strip.current?.children[at] as HTMLElement | undefined; if (c && strip.current) strip.current.scrollLeft = c.offsetLeft - strip.current.clientWidth / 2 + c.clientWidth / 2; }, [at]);
  return (
    <div className="mk-deck" data-one={one ? deck.kind : undefined} data-big={big ? "" : undefined}>
      <Style />
      <Typed key={at} className="mk-stage" html={html} onType={onType} />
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
      {!one && (big || notes) && (
        <div className="mk-notes">
          <h3>What to say</h3>
          {onNotes ? <textarea key={`${at} ${notes}`} aria-label={`What to say on slide ${at + 1}`} defaultValue={notes} placeholder="Nothing written for this slide yet." onKeyDown={(e) => e.stopPropagation()} onBlur={(e) => e.target.value.trim() !== notes && onNotes(at, e.target.value)} /> : <p>{notes}</p>}
        </div>
      )}
      {stage && <Practice deck={deck} from={at} onEnd={(i) => (setStage(false), go(i))} />}
    </div>
  );
}
/** A run through, alone: the slide, what to say, and the time. */
function Practice({ deck, from, onEnd }: { deck: Deck; from: number; onEnd: (at: number) => void }) {
  const [at, setAt] = useState(from), [s, setS] = useState(0), [peek, setPeek] = useState(true), n = deck.slides.length, el = useRef<HTMLDivElement>(null), html = useMemo(() => slideHtml(deck, at), [deck, at]);
  useEffect(() => { el.current?.focus(); const t = window.setInterval(() => setS((x) => x + 1), 1000); return () => window.clearInterval(t); }, []);
  const go = (d: number) => setAt((x) => Math.max(0, Math.min(n - 1, x + d)));
  return createPortal(
    <div className="mk-run" ref={el} role="dialog" aria-modal="true" aria-label="Practice presenting" tabIndex={-1} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") onEnd(at); else if (["ArrowRight", "PageDown", " "].includes(e.key) && (e.target as HTMLElement).tagName !== "BUTTON") (e.preventDefault(), go(1)); else if (["ArrowLeft", "PageUp"].includes(e.key)) go(-1); }}>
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
  const g = useMemo(() => readGrid(data), [data]), chart = useMemo(() => g && chartOf(g, data.chart), [g, data]);
  if (!g) return <p className="bx-sub">There is nothing in this table.</p>;
  const right = (j: number) => g.rows.some((r) => typeof r[j] === "number");
  return (
    <>
      <div className="bm-table mk-grid">
        <table>
          <thead><tr>{g.columns.map((c, i) => <th key={i} data-n={right(i) ? "" : undefined}>{c}</th>)}</tr></thead>
          <tbody>
            {g.rows.slice(0, 300).map((r, i) => (
              <tr key={i} data-sum={i === g.rows.length - 1 && /^(?:grand |sub)?totals?\b/i.test(String(r[0])) ? "" : undefined}>
                {g.columns.map((_, j) => {
                  const f = g.f?.[`${i},${j}`], t = shown(r[j], g.fmt?.[j]);
                  return <td key={`${j} ${t}`} data-n={right(j) ? "" : undefined} title={f ? `=${f}` : undefined} {...(onCell ? { contentEditable: true, suppressContentEditableWarning: true, onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => (e.stopPropagation(), (e.key === "Enter" || e.key === "Escape") && (e.preventDefault(), e.currentTarget.blur())), onBlur: (e: React.FocusEvent<HTMLElement>) => { const v = (e.currentTarget.textContent ?? "").trim(); if (v !== t) onCell(i, j, v); } } : {})}>{t}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
  const [data, setData] = useState(item.data), now = useRef(item.data), mine = useRef(item.updated), [show, setShow] = useState(false), [ask, setAsk] = useState(""), [say, setSay] = useState(""), [busy, setBusy] = useState(""), alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  // changed somewhere else (in the chat, on another Mac): that is what is shown
  useEffect(() => { if (item.updated > mine.current) ((mine.current = item.updated), (now.current = item.data), setData(item.data)); }, [item.updated]); // eslint-disable-line react-hooks/exhaustive-deps
  const put = (d: unknown) => {
    now.current = d;
    setData(d);
    const title = item.app !== "sheet" && !item.title.startsWith("Resume: ") ? String((d as { title?: string }).title ?? item.title) : item.title;
    void M.lib.save({ id: item.id, app: item.app, title, data: d }).then((k) => (k ? ((mine.current = k.updated), onChanged()) : setSay("I couldn't save that change. It may be too big.")), () => setSay("I couldn't save that change."));
  };
  const type = (path: string, text: string): boolean => {
    const was = item.app === "doc" ? readDoc(now.current) : readDeck(now.current), next = was && typeOver<Doc | Deck>(was, path, text);
    if (!next) return false;
    put(next);
    return "blocks" in next && next.blocks.length !== (was as Doc).blocks.length;
  };
  const cell = (r: number, c: number, text: string) => {
    const t = structuredClone(now.current) as Table & Grid, f = { ...(t.f ?? {}) };
    delete f[`${r},${c}`];
    if (text[0] === "=" && !formulaOk(text.slice(1))) return setSay("I don't know that formula. Try one like =SUM(B2:B6)."), setData(structuredClone(now.current));
    t.rows = t.rows.map((row, i) => (i === r ? row.map((v, j) => (j === c ? text : v)) : row));
    const g = readGrid({ ...t, f });
    if (g) put({ ...t, ...g, f: g.f });
  };
  const change = async () => {
    const text = ask.trim();
    if (!text || busy) return;
    setBusy("Working on it"), setSay("");
    const off = M.onPaperProgress((p) => p.stage === "writing" && alive.current && setBusy(p.text));
    const r = (await M.friends<{ say?: string; answer?: string; made?: { id: string } }>({ do: "file_change", from: item.id, text, className }).catch(() => null)) as { ok: boolean; say?: string; answer?: string; text?: string } | null;
    off();
    if (!alive.current) return;
    setBusy("");
    setSay(r?.ok ? r.say ?? r.answer ?? "Changed." : r?.text ?? "That didn't work. Try again.");
    if (r?.ok && !r.answer) (setAsk(""), await fresh());
  };
  const fresh = async () => {
    const it = (await M.lib.list({ classId: "all", app: item.app }).catch(() => [])).find((x: LibItem) => x.id === item.id);
    if (it) ((mine.current = it.updated), (now.current = it.data), setData(it.data));
    onChanged();
  };
  const undo = async () => {
    const r = await M.friends({ do: "file_undo", id: item.id }).catch(() => null);
    setShow(false);
    setSay(r?.ok ? "Put back how it was. Press it again to change your mind." : "There is nothing to undo.");
    if (r?.ok) await fresh();
  };
  const doc = item.app === "doc" ? readDoc(data) : null, deck = item.app === "slides" ? readDeck(data) : null, was = (data as { was?: Doc } | null)?.was, spots = new Set(doc || deck ? spotsIn((doc ?? deck)!) : []).size, code = doc?.look === "code";
  return (
    <div className="mk-page">
      {!code && <p className="mk-hint">{item.app === "sheet" ? "Click a cell to change it. The sums follow." : "Click any words to change them. It saves by itself."}{spots ? <b> {spots === 1 ? "One yellow spot is" : `${spots} yellow spots are`} yours to fill in.</b> : null}</p>}
      <form className="mk-ask" onSubmit={(e) => (e.preventDefault(), void change())}>
        <label className="hb-sr" htmlFor="mk-ask">Ask Milo to change it</label>
        <input id="mk-ask" value={ask} disabled={!!busy} autoComplete="off" placeholder={item.app === "slides" ? "Ask for a change: add a slide on the costs, make it 5 slides" : item.app === "sheet" ? "Ask for a change: add a column for tax" : "Ask for a change: make the intro stronger, cut it to 2 pages"} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        {busy ? <button type="button" onClick={() => void M.paperStop()}>Stop</button> : <button disabled={!ask.trim()}>Change it</button>}
        {was && !busy && <button type="button" onClick={() => void undo()}>Undo</button>}
        {was && doc && !code && !busy && <button type="button" aria-pressed={show} onClick={() => setShow(!show)}>{show ? "Hide changes" : "Show changes"}</button>}
      </form>
      {(busy || say) && <p className="mk-said" role="status">{busy ? `${busy}…` : say}</p>}
      {doc ? <DocView doc={doc} big was={show ? was : undefined} onType={busy ? undefined : type} /> : deck ? <DeckView deck={deck} big onType={busy ? undefined : type} onNotes={busy ? undefined : (i, t) => void type(`slides.${i}.notes`, t)} /> : <SheetView data={data as Table} onCell={busy ? undefined : cell} />}
    </div>
  );
}
