// The new Home base's own pieces: the sidebar, the top line, home itself, the message box with Deploy, the tools, and the
// library with the work Milo brought home. HomeApp.tsx keeps all the data and does everything; these only show it.
import MathText from "../../MathText";
import { pasted } from "./files";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from "react";
import type { WorkItem } from "../../../main/work";
import type { Sketch } from "../../kit/types";
import { Body, noteWords, pngOf, Ways, type Way } from "./Made";
import { FileBar, MadePage } from "./Paper";
import { classNamed, findRows, rowsOf, textOf, whatOf, type Made, type Row, type Shelf } from "./madeList";
import ShelfList from "./Shelf";
import { Speaking, useDictation, joined } from "./Dictate";
import { classOfChat, findChats, newest, type PastChat } from "./chats";
import { type Attached, type ChatFile, Tags } from "./Attach";
import Deploy from "./Deploy";
import { useDrop } from "./Drop";
import { deployWords } from "./homeLogic";
import { findTools, onlyTeach, GROUPS, IN_ROOM, TOOLS, TOOL_COUNT, workLine, workText, type Tool, type ToolGroup } from "./data";

export type Kind = "together" | "do" | "teach";
type Item = { title: string; course: string; due: string; due_iso?: string; kind?: string };
type Cls = { id: string; name: string; color?: string };

const P: Record<string, ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  find: (<><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></>),
  home: <path d="M4 11.500 12 5l8 6.500M6 10v9h12v-9" />,
  week: <path d="M4 6h16v13.500H4zM4 10.500h16M8.5 3.500V7M15.5 3.500V7" />,
  room: <path d="M3.5 4.500h17V15h-17zM8 19.5 9.6 15M16 19.5 14.4 15M7.5 11.500l2.6-3 2.2 2L16 7" />,
  solo: (<><circle cx="12" cy="8.5" r="3.5" /><path d="M5 19.500c.8-4 3.3-6 7-6s6.2 2 7 6" /></>),
  tools: <path d="M4.5 4.500h6v6h-6zM13.5 4.500h6v6h-6zM4.5 13.500h6v6h-6zM16.5 13.500v6M13.5 16.500h6" />,
  box: <path d="M4 8.500l8-4 8 4v7.500l-8 4-8-4zM4 8.500l8 4 8-4M12 12.500V20" />,
  down: <path d="M7 10l5 5 5-5" />,
  pen: <path d="M5 19l1-4L16.5 4.500l3 3L9 18z" />,
  solve: <path d="M5 7h6M8 4v6M14 7h5.500M5.5 14.500l5 5M10.5 14.500l-5 5M14 15.500h5.500M14 18.500h5.5" />,
  study: <path d="M12 6.500C10 5 7.5 4.5 4 4.500v13c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2v-13c-3.5 0-6 .5-8 2zM12 6.500v13" />,
  globe: (<><circle cx="12" cy="12" r="8" /><path d="M4 12h16M12 4c5 5 5 11 0 16M12 4c-5 5-5 11 0 16" /></>),
  lib: <path d="M5 4.500v15M10 4.500v15M14 5l4.600 14.200" />,
  did: (<><circle cx="12" cy="12" r="8" /><path d="M12 7.500V12l3 2" /></>),
  gear: (<><circle cx="12" cy="12" r="2.800" /><path d="M12 3.500v2.500M12 18v2.500M3.500 12H6M18 12h2.500M6 6l1.800 1.800M16.200 16.200 18 18M6 18l1.800-1.800M16.200 7.800 18 6" /></>),
  menu: <path d="M4 8h16M4 16h16" />,
  screen: <path d="M3.5 5h17v11.500h-17zM9 20h6M12 16.500V20" />,
  mic: (<><rect x="9" y="3.500" width="6" height="10.500" rx="3" /><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v2.500" /></>),
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  back: <path d="M15 5l-7 7 7 7" />,
  next: <path d="M9 5l7 7-7 7" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="M5 12.500l4.500 4.500L19 7.500" />,
  file: <path d="M19 11.500l-7.300 7.300a4.600 4.600 0 0 1-6.500-6.500l8-8a3.100 3.100 0 0 1 4.400 4.400l-8 8a1.500 1.500 0 0 1-2.200-2.200l7.300-7.300" />,
  dots: (<><circle cx="6" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18" cy="12" r="1" /></>),
  voice: <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />,
  talk: <path d="M4.5 5.500h15v11H10l-3.5 3.300v-3.300h-2z" />,
  present: <path d="M3.500 5h17v11h-17zM12 16v4M8.500 20h7M7.500 12.500l3-3 2.500 2 3.500-3.500" />,
  save: <path d="M12 4v11M7.500 11l4.500 4.500L16.500 11M5 19.500h14" />,
  page: <path d="M7 4h7l4 4v12H7zM14 4v4h4M10 12h5M10 15.500h5" />,
  cards: <path d="M4.500 8h11v11h-11zM8 8V5h11v11h-3.500" />,
  done: <path d="M5 4.500h14v15H5zM9 12l2.2 2.200L15.5 10" />,
  image: <path d="M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 4.5" />,
  grid: <path d="M4.500 5.500h15v13h-15zM4.500 10h15M10 5.500v13" />,
  duo: (<><circle cx="8.500" cy="9" r="3" /><circle cx="16.500" cy="10" r="2.400" /><path d="M3.500 19c.5-3.500 2.300-5 5-5s4.500 1.500 5 5M15.500 14.600c2.700-.4 4.500 1 5 4.400" /></>),
};
export const Icon = ({ k, size = 18, w = 1.7 }: { k: keyof typeof P; size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
    {P[k]}
  </svg>
);
const Mark = () => (
  <svg width="27" height="27" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M5 4H19V11.500H27V28H5Z" fill="#8f6bff" />
    <path d="M10 14.500L13.400 15V21H10ZM18.300 16.800L21.700 16.300V21H18.300Z" fill="#0b0910" />
    <path d="M21.500 4.500V9H26" fill="none" stroke="#e4d9ff" strokeWidth="2.2" />
  </svg>
);

// ---------- sidebar ----------
export type Place = "home" | "today" | "library" | "did" | "settings" | "chat" | "class" | "tools" | "milo" | "voice" | "friends";
/** One past chat. The dots open what you can do with it. */
function ChatRow({ c, on, classes, at, onOpen, onFile, onName, onDrop }: { c: PastChat; on: boolean; classes: Cls[]; at: string | null; onOpen: () => void; onFile: (classId: string | null) => void; onName: (t: string) => void; onDrop: () => void }) {
  const [menu, setMenu] = useState<"" | "main" | "class">("");
  const [name, setName] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: Event) => (e instanceof globalThis.KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) && setMenu("");
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", off);
    box.current?.querySelector<HTMLElement>(".bx-chatmenu")?.scrollIntoView({ block: "nearest" });
    return () => (document.removeEventListener("pointerdown", off), document.removeEventListener("keydown", off));
  }, [menu]);
  const save = () => {
    if (name?.trim()) onName(name.trim().slice(0, 80));
    setName(null);
  };
  if (name !== null) return <input className="bx-rename" aria-label="Name this chat" autoFocus value={name} maxLength={80} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => (e.key === "Enter" ? save() : e.key === "Escape" && setName(null))} />;
  return (
    <div className="bx-chat" ref={box}>
      <button className="bx-n" aria-current={on || undefined} title={c.title} onClick={onOpen}>
        <b>{c.title}</b>
      </button>
      <button className="bx-dots" aria-label={`More for ${c.title}`} aria-expanded={!!menu} onClick={() => setMenu(menu ? "" : "main")}>
        <Icon k="dots" size={16} />
      </button>
      {menu && (
        <div className="bx-chatmenu">
          {menu === "main" ? (
            <>
              <button onClick={() => setMenu("class")}>Move to a class</button>
              <button onClick={() => (setMenu(""), setName(c.title))}>Rename</button>
              <button onClick={() => (setMenu(""), window.confirm(`Delete "${c.title}"? It goes on all your devices. This can't be undone.`) && onDrop())}>Delete</button>
            </>
          ) : (
            <>
              {classes.map((k) => (
                <button key={k.id} aria-pressed={at === k.id} onClick={() => (setMenu(""), onFile(k.id))}>{k.name}</button>
              ))}
              <button aria-pressed={at === null} onClick={() => (setMenu(""), onFile(null))}>No class</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
const SHOWN = 3;
const openAtStart = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem("milo.side.open") || "{}") ?? {};
  } catch {
    return {};
  }
};
export function Side(p: {
  open: boolean;
  place: Place;
  classId: string | null;
  chatId: string | null;
  classes: Cls[];
  gradeOf: (name: string) => number | null;
  /** what a class has due next, in a word ("Friday"), or "" */
  dueIn: (id: string) => string;
  dueCount: number | null;
  /** someone is waiting to be let into a room */
  knock: boolean;
  chats: PastChat[];
  /** put a chat under a class (or none), give it a name, or delete it */
  onFile: (id: string, classId: string | null) => void;
  onName: (id: string, title: string) => void;
  onDrop: (id: string) => void;
  name: string;
  under: string;
  onNew: () => void;
  onFind: () => void;
  onGo: (v: "home" | "today" | "library" | "did" | "friends" | "settings") => void;
  onClass: (id: string) => void;
  onChat: (id: string) => void;
  /** a new class, typed or from the school */
  onAdd?: () => void;
}) {
  const row = (k: keyof typeof P, label: string, on: boolean, go: () => void, extra?: ReactNode) => (
    <button className="bx-n" aria-current={on || undefined} onClick={go}>
      <Icon k={k} />
      <b>{label}</b>
      {extra}
    </button>
  );
  // each class holds its own chats, like a project in Claude or ChatGPT; Recents still has all of them
  const [folds, setFolds] = useState<Record<string, boolean>>(openAtStart);
  const [all, setAll] = useState<Record<string, boolean>>({});
  const at = useMemo(() => new Map(p.chats.map((c) => [c.id, classOfChat(c, p.classes)])), [p.chats, p.classes]);
  const chats = useMemo(() => newest(p.chats), [p.chats]);
  const fold = (id: string, to: boolean) => {
    const next = { ...folds, [id]: to };
    setFolds(next);
    try {
      localStorage.setItem("milo.side.open", JSON.stringify(next));
    } catch {
      /* it just opens the usual way next time */
    }
  };
  const chatRow = (c: PastChat) => <ChatRow key={c.id} c={c} on={p.place === "chat" && p.chatId === c.id} classes={p.classes} at={at.get(c.id) ?? null} onOpen={() => p.onChat(c.id)} onFile={(k) => (p.onFile(c.id, k), k && fold(k, true))} onName={(t) => p.onName(c.id, t)} onDrop={() => p.onDrop(c.id)} />;
  return (
    <aside className={`bx-side ${p.open ? "open" : ""}`} aria-label="Aevos">
      <button className="bx-brand" onClick={() => p.onGo("home")} aria-label="Aevos, home">
        <Mark />
        Aevos
      </button>
      <nav aria-label="Main">
        {row("plus", "New chat", false, p.onNew)}
        {row("find", "Search", false, p.onFind, <kbd>⌘K</kbd>)}
        {row("home", "Home", p.place === "home" || p.place === "tools", () => p.onGo("home"))}
        {row("week", "My week", p.place === "today", () => p.onGo("today"), p.dueCount ? <i>{p.dueCount} due</i> : null)}
        {row("room", "Study Rooms", p.place === "friends", () => p.onGo("friends"), p.knock ? <i>knock knock</i> : null)}
        {row("lib", "Library", p.place === "library" || p.place === "did", () => p.onGo("library"))}
      </nav>
      <h2 className="bx-classes">Classes{p.onAdd && p.classes.length > 0 && <button aria-label="Add a class" title="Add a class" onClick={p.onAdd}><Icon k="plus" size={15} /></button>}</h2>
      <nav aria-label="Classes">
        {p.classes.map((c) => {
          const when = p.dueIn(c.id);
          const g = p.gradeOf(c.name);
          const mine = chats.filter((x) => at.get(x.id) === c.id), open = mine.length > 0 && (folds[c.id] ?? true), shown = all[c.id] ? mine : mine.slice(0, SHOWN);
          return (
            <div key={c.id} className="bx-class" style={c.color ? ({ "--c": c.color } as React.CSSProperties) : undefined}>
              <button className={`bx-n ${when ? "due" : ""}`} aria-current={(p.place === "class" && p.classId === c.id) || undefined} onClick={() => p.onClass(c.id)}>
                <span className="bx-tick" aria-hidden="true" />
                <b>{c.name}</b>
                {when ? <i>{when}</i> : g != null ? <em>{g.toFixed(1)}</em> : null}
              </button>
              {mine.length > 0 && (
                <button className="bx-fold" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} chats in ${c.name}`} onClick={() => fold(c.id, !open)}>
                  <Icon k="next" size={14} />
                </button>
              )}
              {open && (
                <div className="bx-inclass" role="group" aria-label={`Chats in ${c.name}`}>
                  {shown.map(chatRow)}
                  {mine.length > SHOWN && (
                    <button className="bx-more" onClick={() => setAll({ ...all, [c.id]: !all[c.id] })}>
                      {all[c.id] ? "Show less" : `${mine.length - SHOWN} more`}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!p.classes.length && (p.onAdd ? row("plus", "Add your classes", false, p.onAdd) : <p>Type them or connect your school.</p>)}
      </nav>
      {p.chats.length > 0 && <h2>Recents</h2>}
      <nav aria-label="Recent chats">
        {chats.slice(0, all.recents ? 40 : 8).map(chatRow)}
        {chats.length > 8 && (
          <button className="bx-more" onClick={() => setAll({ ...all, recents: !all.recents })}>
            {all.recents ? "Show less" : "Show more"}
          </button>
        )}
      </nav>
      <button className="bx-me" aria-current={p.place === "settings" || undefined} onClick={() => p.onGo("settings")} aria-label={`${p.name}, settings`}>
        <span aria-hidden="true">{p.name.slice(0, 1).toUpperCase()}</span>
        <div>
          {p.name}
          <small data-ok={p.under === "School connected" ? "" : undefined}>{p.under}</small>
        </div>
        <Icon k="gear" />
      </button>
    </aside>
  );
}

// ---------- home ----------
export type HomeLine = { head: string; text: string; action?: { label: string; go: () => void }; second?: { label: string; go: () => void } };
export function Greeting({ line, onMilo }: { line: HomeLine; onMilo: () => void }) {
  return (
    <div className="bx-hero" aria-live="polite">
      <h1>{line.head}</h1>
      <p>
        <span>{line.text}</span>
        {line.action && (
          <button className="bx-link" onClick={line.action.go}>
            {line.action.label}
          </button>
        )}
        {line.second && (
          <button className="bx-link" onClick={line.second.go}>
            {line.second.label}
          </button>
        )}
      </p>
      <button className="bx-poke" aria-label="Milo. Tell him what to do" onClick={onMilo} />
    </div>
  );
}

/** The next three things due, in every class, each one press from starting. Students work by what is due next, not class by class. */
export function NextDue({ items, onStart }: { items: (Item & { when: string })[]; onStart: (i: Item) => void }) {
  if (!items.length) return null;
  return (
    <div className="bx-nextdue" role="group" aria-label="Next due">
      {items.map((i, k) => (
        <button key={k} onClick={() => onStart(i)}>
          <b>{i.title}</b>
          <small>{i.course}</small>
          <span><i>{i.when}</i><em>{onlyTeach(i) ? "Get ready" : "Start"}<Icon k="next" size={13} w={2.2} /></em></span>
        </button>
      ))}
    </div>
  );
}
/** Which class a tool is for. */
export function ForClass({ classes, at, onPick }: { classes: Cls[]; at: string | null; onPick: (name: string | null) => void }) {
  if (!classes.length) return null;
  return (
    <label className="bx-for">
      For
      <select value={at ?? ""} onChange={(e) => onPick(e.target.value || null)}>
        <option value="">any class</option>
        {classes.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
      </select>
    </label>
  );
}

/** The five rooms, right under the message box wherever it is. A click opens the room's best tools as cards and the rest on one
 *  line; nothing else on the page moves away. */
export function Rooms({ open, onOpen, onUse, onAll, onLight, pick }: { open: ToolGroup | null; onOpen: (g: ToolGroup | null) => void; onUse: (t: Tool) => void; onAll: (g: ToolGroup | null) => void; onLight: (g: ToolGroup | null) => void; /** which class it is for, where that isn't known */ pick?: ReactNode }) {
  const close = useRef(onOpen);
  close.current = onOpen;
  useEffect(() => {
    if (!open) return;
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && !document.querySelector(".hb-scrim, .hb-voice") && close.current(null); // (a window on top closes first)
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  return (
    <div className="bx-rooms">
      <div className="bx-tools" onMouseLeave={() => onLight(open)}>
        {GROUPS.map((g) => (
          <button key={g} aria-expanded={open === g} aria-controls="bx-room" onClick={() => (onOpen(open === g ? null : g), onLight(open === g ? null : g))} onMouseEnter={() => onLight(g)}>
            {g}
          </button>
        ))}
        <button className="all" onClick={() => onAll(open)}>
          All tools
        </button>
      </div>
      {open && (
        <div id="bx-room" role="group" aria-label={open} key={open}>
          <div className="bx-room">
            {TOOLS[open].slice(0, IN_ROOM).map((t, i) => (
              <button key={t.name} className={i ? "" : "main"} onClick={() => onUse(t)}>
                <b>{t.name}</b>
                <small>{t.what}</small>
              </button>
            ))}
          </div>
          {(pick || TOOLS[open].length > IN_ROOM) && (
            <div className="bx-rest">
              {pick}
              <span className="bx-flex" />
              {TOOLS[open].slice(IN_ROOM).map((t) => <button key={t.name} title={t.what} onClick={() => onUse(t)}>{t.name}</button>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- the message box, and Deploy ----------
const HOW: [Kind, string][] = [["teach", "Teach me first"], ["together", "Do it with me"], ["do", "Do it for me"]];
export function AskBox(p: {
  boxRef: MutableRefObject<HTMLElement | null>;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  draft: string;
  setDraft: (t: string) => void;
  placeholder: string;
  onSend: (t: string) => void;
  /** files being added, and the ones this chat already uses */
  files: Attached;
  using: ChatFile[];
  onUnuse: (id: string) => void;
  onOpenFile: (id: string) => Promise<string>;
  onScreen: () => void;
  onVoice: () => void;
  M: Window["milo"];
  paused: boolean;
  /** the mic is open for dictation */
  onRecording: (on: boolean) => void;
  /** talking with Milo out loud, right here in the box */
  talking: { text: string; label: string; /** these are his words */ him: boolean; /** the button that opens the mic, or turns him on */ go: string; again: () => void; end: () => void } | null;
  deploy: boolean;
  setDeploy: (on: boolean) => void;
  /** the next real things due */
  items: Item[];
  picked: Item | null;
  onStart: (k: Kind, i: Item) => void;
  /** he is out already: what he is doing */
  out: string | null;
  onStop: () => void;
  /** the paper he is writing, to watch it grow */
  doc: (() => void) | null;
  /** how far along he is, 0 to 1, or null when nobody can say; and where to watch him */
  done: number | null;
  onWatch: (() => void) | null;
  /** the tools, in the box itself: in a class and in a chat. On Home they are the words under it */
  tools: { onUse: (t: Tool) => void; onAll: () => void; onLight: (g: ToolGroup | null) => void } | null;
}) {
  const [item, setItem] = useState<Item | null>(p.picked);
  const [picked, setHow] = useState<Kind | null>(null);
  const test = !!item && onlyTeach(item), how: Kind = picked && !(test && picked === "together") ? picked : test ? "teach" : "together"; // (a test starts at getting ready)
  const [had, setHad] = useState<string | null>(null); // the words that were in the box when they pressed an assignment: that one is meant, not them
  const own = p.deploy ? deployWords(p.draft, had) : p.draft.trim();
  const can = !!own || (!p.deploy && p.files.list.length > 0); // a file alone is a question too
  const d = useDictation(p.M, p.paused, (t) => (p.setDraft(joined(p.draft, t)), window.setTimeout(() => p.inputRef.current?.focus(), 30)), p.onRecording);
  const talk = !!p.talking;
  useEffect(() => {
    if (talk) d.cancel(); // (talking with him by the shortcut: one microphone at a time)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talk]);
  useEffect(() => {
    if (p.deploy) (setHow(null), setItem(p.picked ?? p.items[0] ?? null), setHad(p.picked ? p.draft : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.deploy, p.picked]);
  useEffect(() => {
    const el = p.inputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(30, Math.min(180, el.scrollHeight))}px`;
  }, [p.draft, p.deploy, p.inputRef]);
  const { deploy, setDeploy } = p;
  const close = useRef(setDeploy);
  close.current = setDeploy;
  useEffect(() => {
    if (!deploy) return;
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && close.current(false); // wherever the focus is
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [deploy]);
  const go = () => {
    if (own) p.onSend(own);
    else if (item) p.onStart(how, item);
    else return;
    p.setDeploy(false);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (p.deploy) go();
      else if (!p.files.reading) p.onSend(p.draft);
    }
  };
  if (p.talking)
    return (
      <section className="bx-box bx-talkbox" ref={(el) => void (p.boxRef.current = el)} aria-label="Talking with Milo">
        <p className={p.talking.him ? "milo" : ""} role="status">{p.talking.text}</p>
        <div className="bx-row bx-talkrow">
          <span className="bx-out">{p.talking.label}</span>
          <span className="bx-flex" />
          <button className="bx-quiet" onClick={p.talking.again}>{p.talking.go}</button>
          <button className="bx-go" onClick={p.talking.end}>End</button>
        </div>
      </section>
    );
  return (
    <section className="bx-box" ref={(el) => void (p.boxRef.current = el)} aria-label={p.deploy ? "Send Milo to do something" : "Message Milo"}>
      <div className="bx-in">
      {!p.deploy && <Tags a={p.files} using={p.using} onDrop={p.onUnuse} onOpen={p.onOpenFile} />}
      {p.files.input}
      <label htmlFor="bx-ask" className="hb-sr">
        Message Milo
      </label>
      <textarea id="bx-ask" ref={p.inputRef} rows={1} value={p.draft} placeholder={p.deploy ? "Or tell him in your own words" : p.placeholder} onChange={(e) => p.setDraft(e.target.value)} onPaste={(e) => !p.deploy && pasted(e.clipboardData).length > 0 && (e.preventDefault(), void p.files.add(pasted(e.clipboardData)))} onKeyDown={key} />
      {p.deploy && (
        <div className="bx-mission">
          {!own && (
            <div className="bx-pick" role="group" aria-label="What">
              <span>What</span>
              <div>
                {p.items.map((i) => (
                  <button key={`${i.course}|${i.title}`} aria-pressed={item?.title === i.title && item?.course === i.course} onClick={() => (setItem(i), setHow(null))}>
                    {i.title}
                    <small>{i.course}</small>
                  </button>
                ))}
                {!p.items.length && <p>Nothing due that I can see. Tell me what you need instead.</p>}
              </div>
            </div>
          )}
          {!own && p.items.length > 0 && (
            <div className="bx-pick" role="group" aria-label="How far">
              <span>How far</span>
              <div>
                {HOW.filter(([k]) => !test || k !== "together").map(([k, label]) => (
                  <button key={k} aria-pressed={how === k} onClick={() => setHow(k)}>
                    {test && k === "teach" ? "Get me ready" : label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="bx-end">
            <span>He works on your screen. You turn it in, never him.</span>
            <button className="bx-link" onClick={() => p.setDeploy(false)}>
              Not now
            </button>
            <button className="bx-go" disabled={!own && !item} onClick={go}>
              Send Milo
            </button>
          </div>
        </div>
      )}
      {d.note && !p.deploy && <p className="bx-micnote" role="alert">{d.note}</p>}
      </div>
      {!p.deploy && (d.on || d.busy) && <div className="bx-row"><Speaking d={d} /></div>}
      {!p.deploy && !d.on && !d.busy && (
        <div className="bx-row">
          <button className="bx-ic" onClick={p.files.pick} aria-label="Add files" title="Add files from your Mac, or drop them here">
            <Icon k="file" size={20} />
          </button>
          <button className="bx-ic" onClick={p.onScreen} aria-label="Look at my screen" title="Look at my screen">
            <Icon k="screen" size={20} />
          </button>
          {p.tools && <ToolsDrop {...p.tools} />}
          {p.out ? <span className="bx-out">{p.out}</span> : <span className="bx-flex" />}
          {p.out && p.doc && (
            <button className="bx-link" onClick={p.doc}>
              Open the doc
            </button>
          )}
          {p.out && (
            <button className="bx-link" onClick={p.onStop}>
              Stop him
            </button>
          )}
          <button className="bx-ic" onClick={d.start} aria-label="Speak into the box" title="Speak, and your words show up here">
            <Icon k="mic" size={20} />
          </button>
          {!p.out && (
            <>
              <span className="bx-cut" aria-hidden="true" />
              <button className="bx-withmilo" aria-label="Talk to Milo" onClick={p.onVoice} title="Talk with Milo out loud">
                <Icon k="voice" size={20} /> <span>Talk to Milo</span>
              </button>
            </>
          )}
          {can ? (
            <Deploy mood="type" done={null} label="Deploy: send this to Milo" title="Send this to Milo" onClick={() => p.onSend(p.draft)} disabled={p.files.reading > 0} />
          ) : p.out ? (
            <Deploy mood="work" done={p.done} label={p.onWatch ? "Working. Watch him" : "Working"} title={p.onWatch ? "Watch him work" : "He's working on your screen"} onClick={() => p.onWatch?.()} disabled={!p.onWatch} />
          ) : (
            <Deploy mood="rest" done={null} label="Deploy" title="Send Milo to do something" onClick={() => p.setDeploy(true)} />
          )}
        </div>
      )}
    </section>
  );
}

const TOOL_ICON: Record<ToolGroup, keyof typeof P> = { Solve: "solve", Write: "pen", Study: "study", Research: "globe", Plan: "week" };
/** Every tool from the message box: the five kinds on the left, the tools of one on the right. */
function ToolsDrop({ onUse, onAll, onLight }: { onUse: (t: Tool) => void; onAll: () => void; onLight: (g: ToolGroup | null) => void }) {
  const { open, setOpen, box } = useDrop();
  const [at, setAt] = useState<ToolGroup>("Study");
  const light = useRef(onLight);
  light.current = onLight;
  useEffect(() => {
    light.current(open ? at : null);
  }, [open, at]);
  return (
    <div className="bp bt-in" ref={box}>
      <button className="bx-withmilo bt-open" aria-label="Tools" title="Tools" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon k="tools" size={19} /> <span>Tools</span> <Icon k="down" size={15} w={2} />
      </button>
      {open && (
        <section className="bt-all2" aria-label="Tools">
          <nav aria-label="Kinds of tools">
            {GROUPS.map((g) => (
              <button key={g} aria-pressed={at === g} onMouseEnter={() => setAt(g)} onClick={() => setAt(g)}>
                <Icon k={TOOL_ICON[g]} size={19} /> {g} <i>{TOOLS[g].length}</i>
              </button>
            ))}
            <button className="all" onClick={() => (setOpen(false), onAll())}>See all {TOOL_COUNT}</button>
          </nav>
          <div role="group" aria-label={at}>
            {TOOLS[at].map((t) => (
              <button key={t.name} onClick={() => (setOpen(false), onUse(t))}>
                <b>{t.name}</b>
                <small>{t.what}</small>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

// ---------- all tools ----------
export function ToolsPage({ first, onUse, onLight, onBack, pick }: { pick?: ReactNode; first: ToolGroup | null; onUse: (t: Tool) => void; onLight: (g: ToolGroup | null) => void; onBack: () => void }) {
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const l = findTools(q);
    return first && !q ? [...l.filter(([g]) => g === first), ...l.filter(([g]) => g !== first)] : l;
  }, [q, first]);
  return (
    <div className="bx-page bx-toolpage">
      <div className="bx-libfind">
      <Icon k="find" size={19} />
      <label htmlFor="bx-find" className="hb-sr">
        Find a tool
      </label>
      <input id="bx-find" autoFocus value={q} placeholder="What do you need?" autoComplete="off" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => (e.key === "Escape" ? onBack() : e.key === "Enter" && found[0] && q ? onUse(found[0][1][0]) : undefined)} />
      {pick}
      </div>
      <div className="bx-cols" onMouseLeave={() => onLight(null)}>
        {found.map(([g, tools]) => (
          <section key={g} className={first === g && !q ? "first" : ""} onMouseEnter={() => onLight(g)}>
            <h2>{g}</h2>
            {tools.map((t) => (
              <button key={t.name} onClick={() => onUse(t)}>
                {t.name}
                <small>{t.what}</small>
              </button>
            ))}
          </section>
        ))}
        {!found.length && <p className="bx-none">No tool by that name. Just ask Milo for it.</p>}
      </div>
    </div>
  );
}

// ---------- library ----------
const day = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
/** What is open in the Library. */
export type Opened = { kind: "homework" | "note" | "item"; id: string };
/** Everything in one list, and each thing opened the same way: itself, then what can be done with it. */
export function LibraryPage({ onStart, M, shelf, opened, from, onOpen, onRow, onBack, onRemove, onLink, onChanged, waysFor, workWays, first }: { /** nothing here yet: to the message box */ onStart: () => void; /** typed over, or changed by him */ onChanged: () => void; /** the class it opens on, or null for all of them */ first: string | null; M: Window["milo"]; shelf: Shelf; opened: Opened | null; /** where they came from, when it wasn't the Library */ from: string; onOpen: (o: Opened | null) => void; /** something that opens on a page of its own */ onRow: (r: Row) => void; onBack: () => void; onRemove: (o: Opened) => void; onLink: (url: string) => void; waysFor: (m: Made) => Way[]; workWays: (w: WorkItem) => Way[] }) {
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<string | null>(first);
  const top = useRef<HTMLDivElement>(null);
  const { classes, chats, work, notes, items } = shelf;
  const nameOf = (id: string | null, fallback = "") => classes.find((c) => c.id === id)?.name ?? fallback;
  const rows = useMemo(() => rowsOf(shelf), [shelf]);
  const hits = useMemo(() => new Map((q.trim() ? findChats(chats.map((c) => ({ ...c, classId: classOfChat(c, classes) })), q, (id) => nameOf(id)) : []).map((f) => [f.chat.id, f])), [q, chats, classes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    top.current?.closest(".hb-scroll")?.scrollTo(0, 0);
  }, [opened?.id]);
  const w = opened?.kind === "homework" ? work.find((x) => x.id === opened.id) : undefined, note = opened?.kind === "note" ? notes.find((x) => x.id === opened.id) : undefined, item = opened?.kind === "item" ? items.find((x) => x.id === opened.id) : undefined;
  const title = (w?.title ?? note?.title ?? item?.title ?? "").trim() || "Untitled";
  const gone = { label: "Delete", go: () => void (opened && window.confirm(`Delete "${title}"? This can't be undone.`) && (onRemove(opened), onBack())) };
  const copy = (text: string): Way => ({ label: "Copy", go: () => navigator.clipboard.writeText(text).then(() => "Copied", () => "I couldn't copy it.") });
  if (opened && (w || note || item))
    return (
      <div className="bx-page" ref={top}>
        <button className="bx-link bx-back" onClick={onBack}>
          <Icon k="back" size={16} /> {from || "Library"}
        </button>
        {w ? (
          <WorkSheet item={w} course={nameOf(w.classId, w.course)}>
            <Ways list={[...workWays(w), copy(workText(w)), gone]} />
          </WorkSheet>
        ) : (
          <article className="bx-note">
            <h1>{title.replace(/^Lesson: /, "")}</h1>
            <p className="bx-sub">{[note ? note.course : nameOf(item!.classId), note ? "" : whatOf(item!.app, item!.data), day((note ?? item)!.updated)].filter(Boolean).join(", ")}</p>
            {item && ["doc", "slides", "sheet"].includes(item.app) ? <MadePage key={item.id} M={M} item={item} className={nameOf(item.classId)} onChanged={onChanged} /> : <div className="bm-body"><Body M={M} app={note ? "note" : item!.app} data={note ?? item!.data} onLink={onLink} /></div>}
            <FileBar M={M} id={(note ?? item!).id} app={note ? "note" : item!.app} data={note ?? item!.data} png={item?.app === "sketch" ? () => pngOf(item.data as Sketch) : undefined} />
            <Ways list={[...(note?.doc ? [{ label: "Open the Google Doc", go: () => onLink(note.doc!) }] : []), ...waysFor(note ? { id: note.id, app: "note", title: note.title, classId: classNamed(note.course, classes) } : { id: item!.id, app: item!.app, title: item!.title, classId: item!.classId }), copy(note ? noteWords(note.body) : textOf(item!.app, item!.data)), gone]} />
          </article>
        )}
      </div>
    );
  const found = findRows(only ? rows.filter((r) => r.classId === only) : rows, q, new Set(hits.keys()), (id) => nameOf(id));
  return (
    <div className="bx-page" ref={top}>
      {rows.length > 0 && (
        <div className="bx-libfind">
          <Icon k="find" size={18} />
          <label htmlFor="bx-libq" className="hb-sr">Search everything</label>
          <input id="bx-libq" type="search" value={q} placeholder="Search everything you've made" autoComplete="off" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => (e.key === "Escape" ? setQ("") : e.key === "Enter" && q.trim() && found[0] && openRow(found[0]))} />
          {q && <button className="bx-ic" aria-label="Clear" onClick={() => setQ("")}><Icon k="x" size={16} /></button>}
          {classes.length > 0 && (
            <label className="bx-pickone">
              <span className="hb-sr">Which class</span>
              <select value={only ?? ""} onChange={(e) => setOnly(e.target.value || null)}>
                <option value="">All classes</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      <ShelfList key={`${q ? "found" : "all"} ${only ?? ""}`} byDay={!q.trim()} rows={found} nameOf={(id) => nameOf(id)} hits={hits} first={q ? 40 : 24} onOpen={openRow} empty={q ? `Nothing with “${q.trim()}” in it${only ? " in this class" : ""}.` : only ? "Nothing in this class yet. What you and Milo make lands here by itself." : "What you and Milo make lands here by itself: chats, homework, notes, cards, papers, pictures and study rooms."} />
      {!q && !only && !found.length && <button className="bx-go" onClick={onStart}>Ask Milo for something</button>}
    </div>
  );
  function openRow(r: Row) {
    if (r.kind === "homework" || r.kind === "note") return onOpen({ kind: r.kind, id: r.id });
    if (r.kind === "cards" || r.kind === "picture" || r.kind === "table" || r.kind === "slides" || (r.kind === "paper" && !r.link)) return onOpen({ kind: "item", id: r.id });
    onRow(r);
  }
}

/** One homework, taken apart: every question on its own, the ones that need the student first in color. */
export function WorkSheet({ item, course, children }: { item: WorkItem; course: string; children?: ReactNode }) {
  const [open, setOpen] = useState<string | null>(item.lines.find((l) => l.check)?.label ?? null);
  const line = item.lines.find((l) => l.label === open) ?? null;
  const firstOf = (a: string) => a.split("\n").find((x) => x.trim())?.trim().slice(0, 80) ?? "";
  return (
    <article className="bx-work">
      <header>
        <div>
          <h1>{item.title}</h1>
          <p className="bx-sub">{[course, day(item.updated)].filter(Boolean).join(", ")}</p>
        </div>
        <strong>{workLine(item)}</strong>
      </header>
      {item.solved && (
        <div className="bx-steps">
          {item.lines.map((l) => (
            <section key={l.label} data-answer={l.label === "Answer" ? "" : undefined}>
              <h2>{l.label}</h2>
              <p className="bx-said"><MathText text={l.answer} /></p>
            </section>
          ))}
        </div>
      )}
      <div className="bx-tiles" hidden={item.solved}>
        {!item.solved && item.lines.map((l) => (
          <button key={l.label} className={l.check ? "ask" : ""} aria-pressed={open === l.label} onClick={() => setOpen(open === l.label ? null : l.label)}>
            {l.label}
            <b>{l.check ? "Needs your eye" : firstOf(l.answer)}</b>
          </button>
        ))}
      </div>
      {line && !item.solved && (
        <div className="bx-answer" aria-live="polite">
          <h2>{line.label}</h2>
          <p>{line.answer || "I couldn't answer this one. It's yours."}</p>
        </div>
      )}
      <footer>
        <span>Check it before you turn it in. Milo never turns anything in.</span>
        {children}
      </footer>
    </article>
  );
}
