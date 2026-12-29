// Search, on ⌘K: before a word is typed, the last things and where to go; after that, everything that has the words in it, also
// inside notes, chats, cards and files. The last row always hands the words to Milo.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FileHit } from "../../../main/fileFind";
import { around } from "../../../main/fileFind";
import { classOfChat, findChats } from "./chats";
import { findTools, type Tool, type ToolGroup } from "./data";
import { findRows, KINDS, rowsOf, type Kind, type Row, type Shelf } from "./madeList";
import { day, ICON, Tile } from "./Shelf";
import { Icon } from "./Shell";

export type Spot = { label: string; icon: string; go: () => void; /** other words for it */ also?: string };
type Hit = { key: string; tab: string; icon: string; title: string; under: ReactNode; end: string; go: () => void };
type Bit = { before: string; hit: string; after: string };
const lit = (b: Bit) => <>{b.before}<mark>{b.hit}</mark>{b.after}</>;
const plural = Object.fromEntries(KINDS) as Record<Kind, string>;
/** Does a name start with what they typed, or have a word that does? (pure) */
export const names = (label: string, q: string) => {
  const w = q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], l = ` ${(label.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")}`;
  return w.length > 0 && w.every((x) => l.includes(` ${x}`));
};
export default function Finder({ M, shelf, spots, acts, classes, onRow, onClass, onTool, onAsk, onChatFile, onClose }: { M: Window["milo"]; shelf: Shelf; /** the pages */ spots: Spot[]; /** what he can start right away */ acts: Spot[]; classes: { id: string; name: string; hint: string }[]; onRow: (r: Row) => void; onClass: (id: string) => void; onTool: (t: Tool) => void; onAsk: (t: string) => void; /** the chat that uses this file */ onChatFile: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState(""), [at, setAt] = useState(0), [tab, setTab] = useState(""), [files, setFiles] = useState<{ q: string; l: FileHit[] }>({ q: "", l: [] });
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => void window.setTimeout(() => { if (document.activeElement === document.body && from?.isConnected) from.focus(); }, 0), [from]); // (closed with nothing picked: back to where they were)
  const list = useRef<HTMLDivElement>(null), typed = q.trim();
  const nameOf = (id: string | null) => classes.find((c) => c.id === id)?.name ?? "";
  const rows = useMemo(() => rowsOf(shelf), [shelf]);
  useEffect(() => {
    if (typed.length < 2) return setFiles({ q: "", l: [] });
    let over = false;
    const ids = shelf.chats.flatMap((c) => c.files?.map((f) => f.id) ?? []);
    const t = window.setTimeout(() => void M.friends<{ files: FileHit[] }>({ do: "file_find", text: typed, ids }).then((r) => !over && r.ok && setFiles({ q: typed, l: r.files }), () => {}), 140);
    return () => ((over = true), window.clearTimeout(t));
  }, [M, typed, shelf.chats]);
  const rowHit = (r: Row, bit?: Bit): Hit => {
    const cls = nameOf(r.classId) || r.course || "";
    return { key: r.key, tab: plural[r.kind], icon: ICON[r.kind], title: r.title.trim() || "Untitled", under: bit && (bit.before || bit.hit) ? lit(bit) : [r.what, cls].filter(Boolean).join(", "), end: bit ? cls : day(r.at), go: () => onRow(r) };
  };
  const found = useMemo((): Hit[] => {
    if (!typed) return [];
    const chats = new Map(findChats(shelf.chats.map((c) => ({ ...c, classId: classOfChat(c, shelf.classes) })), typed, nameOf).map((f) => [f.chat.id, f]));
    const go = (s: Spot, tab: string): Hit => ({ key: `${tab} ${s.label}`, tab, icon: s.icon, title: s.label, under: tab === "Pages" ? "Page" : "Milo does it right away", end: "", go: s.go });
    const pages = spots.filter((s) => names(`${s.label} ${s.also ?? ""}`, typed)).map((s) => go(s, "Pages"));
    const cls = classes.filter((c) => names(c.name, typed)).map((c): Hit => ({ key: `class ${c.id}`, tab: "Classes", icon: "study", title: c.name, under: "Class", end: c.hint, go: () => onClass(c.id) }));
    const things = findRows(rows, typed, new Set(chats.keys()), nameOf).map((r) => rowHit(r, r.kind === "chat" ? chats.get(r.id) : around(r.words, typed) ?? undefined));
    const inFiles = (files.q === typed ? files.l : []).map((f): Hit => ({ key: `file ${f.key}`, tab: "Files", icon: "file", title: f.title, under: f.hit ? <>{f.where && `${f.where}: `}{lit(f)}</> : "File", end: nameOf(f.classId), go: () => (f.chatFile ? onChatFile(f.chatFile) : f.url ? M.openUrl(f.url) : onAsk(`What does ${f.title} say about ${typed}?${f.classId ? ` (for ${nameOf(f.classId)})` : ""}`)) }));
    const tools = [...acts.filter((s) => names(s.label, typed)).map((s) => go(s, "Tools")), ...findTools(typed).flatMap(([g, l]: [ToolGroup, Tool[]]) => l.filter((t) => names(`${t.name} ${t.what}`, typed)).map((t): Hit => ({ key: `tool ${t.name}`, tab: "Tools", icon: "tools", title: t.name, under: t.what, end: g, go: () => onTool(t) })))];
    // what has the words in its own name first, and that name alone before a longer one
    const near = (h: Hit) => (h.title.toLowerCase() === typed.toLowerCase() ? 0 : names(h.title, typed) ? 1 : 2);
    const made = [...things, ...inFiles].map((h, i) => ({ h, i, n: near(h) })).sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.h);
    return [...pages, ...cls, ...made, ...tools].filter((h, i, l) => l.findIndex((x) => x.key === h.key) === i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed, rows, files, shelf, classes]);
  const tabs = [...new Set(found.map((h) => h.tab))], on = tabs.includes(tab) ? tab : "";
  const shown = typed ? (on ? found.filter((h) => h.tab === on).slice(0, 40) : found.slice(0, 12)) : rows.slice(0, 4).map((r) => rowHit(r));
  const sel = Math.min(at, shown.length - (typed ? 0 : 1)); // (the row after the last one is Milo's)
  useEffect(() => {
    list.current?.querySelector("[data-on]")?.scrollIntoView({ block: "nearest" });
  }, [sel, shown.length]);
  const run = (go: () => void) => (onClose(), go());
  const ask = () => typed && run(() => onAsk(typed));
  const row = (h: Hit, i: number) => (
    <button key={h.key} id={`bq-${i}`} role="option" aria-selected={i === sel} className="bq-row" data-on={i === sel ? "" : undefined} onMouseMove={() => setAt(i)} onClick={() => run(h.go)}>
      <Tile k={h.icon} />
      <b>{h.title}<small>{h.under}</small></b>
      <em>{h.end}</em>
    </button>
  );
  return (
    <div className="hb-scrim bq-scrim" onMouseDown={onClose}>
      <div className="bq" role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const l = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button")], i = l.indexOf(document.activeElement as HTMLElement), to = i + (e.shiftKey ? -1 : 1);
        if (to < 0 || to >= l.length) (e.preventDefault(), l[(to + l.length) % l.length]?.focus()); // (it stays in this window)
      }}>
        <div className="bq-in">
          <Icon k="find" size={21} />
          <label htmlFor="bq-q" className="hb-sr">Search, or tell Milo what to do</label>
          <input
            id="bq-q"
            role="combobox"
            aria-expanded
            aria-controls="bq-l"
            aria-activedescendant={sel >= 0 ? `bq-${sel}` : undefined}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={q}
            placeholder="Find anything, or tell Milo what to do"
            onChange={(e) => (setQ(e.target.value), setAt(0))}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") (e.preventDefault(), setAt(Math.min(sel + 1, shown.length - (typed ? 0 : 1))));
              else if (e.key === "ArrowUp") (e.preventDefault(), setAt(Math.max(0, sel - 1)));
              else if (e.key === "Enter") (e.preventDefault(), e.metaKey || e.ctrlKey || !shown[sel] ? ask() : run(shown[sel].go));
            }}
          />
          <kbd>esc</kbd>
        </div>
        {typed && tabs.length > 1 && (
          <div className="bs-kinds" role="group" aria-label="Show">
            <button aria-pressed={!on} onClick={() => (setTab(""), setAt(0))}>All<i>{found.length}</i></button>
            {tabs.map((t) => <button key={t} aria-pressed={on === t} onClick={() => (setTab(t), setAt(0))}>{t}<i>{found.filter((h) => h.tab === t).length}</i></button>)}
          </div>
        )}
        <div className="bq-list" id="bq-l" role="listbox" aria-label="Results" ref={list}>
          {!typed && shown.length > 0 && <h3>Pick up where you left off</h3>}
          {typed && shown.length > 0 && !on && <h3>Best match</h3>}
          {shown.map((h, i) => (
            <div key={h.key}>
              {typed && !on && i === 1 && <h3>Everything else</h3>}
              {row(h, i)}
            </div>
          ))}
          {!typed && (
            <>
              <h3>Go to</h3>
              <div className="bq-go">{spots.map((s) => <button key={s.label} onClick={() => run(s.go)}><Icon k={s.icon} size={17} /> {s.label}</button>)}</div>
            </>
          )}
          {typed && (
            <>
              <h3>{shown.length ? "Not what you need?" : "Nothing has those words in it"}</h3>
              <button id={`bq-${shown.length}`} role="option" aria-selected={sel === shown.length} className="bq-row" data-on={sel === shown.length ? "" : undefined} onMouseMove={() => setAt(shown.length)} onClick={ask}>
                <span className="bq-milo" aria-hidden="true"><i /><i /></span>
                <b>Ask Milo about “{typed}”<small>Or tell him to do it</small></b>
                <em>⌘↵</em>
              </button>
            </>
          )}
        </div>
        <footer>
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> open</span>
          <span className="bx-flex" />
          <span>Searches inside your notes, chats and files</span>
        </footer>
      </div>
    </div>
  );
}
