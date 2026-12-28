// The new Home base's own pieces: the sidebar, the top line, home itself, the message box with Deploy, the tools, and the
// library with the work Milo brought home. HomeApp.tsx keeps all the data and does everything; these only show it.
import MathText from "../../MathText";
import { pasted } from "./files";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from "react";
import type { WorkItem } from "../../../main/work";
import type { LibItem, Note } from "../../kit/types";
import Rich, { isRich } from "./Rich";
import { Speaking, useDictation, joined } from "./Dictate";
import { classOfChat, findChats, has, newest, type PastChat } from "./chats";
import { type Attached, type ChatFile, Tags } from "./Attach";
import { findTools, onlyTeach, GROUPS, IN_ROOM, TOOLS, workLine, workText, type Tool, type ToolGroup } from "./data";

export type Kind = "together" | "do" | "teach";
type Item = { title: string; course: string; due: string; due_iso?: string; kind?: string };
type Cls = { id: string; name: string };

const P: Record<string, ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  find: (<><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></>),
  home: <path d="M4 11.500 12 5l8 6.500M6 10v9h12v-9" />,
  week: (<><rect x="4" y="5.500" width="16" height="14" rx="2.500" /><path d="M4 10h16M8.500 3.500v4M15.500 3.500v4" /></>),
  lib: <path d="M5 4.500v15M10 4.500v15M14 5l4.600 14.200" />,
  did: (<><circle cx="12" cy="12" r="8" /><path d="M12 7.500V12l3 2" /></>),
  gear: (<><circle cx="12" cy="12" r="2.800" /><path d="M12 3.500v2.500M12 18v2.500M3.500 12H6M18 12h2.500M6 6l1.800 1.800M16.200 16.200 18 18M6 18l1.800-1.800M16.200 7.800 18 6" /></>),
  menu: <path d="M4 8h16M4 16h16" />,
  screen: (<><rect x="3.500" y="5" width="17" height="11.500" rx="2" /><path d="M9 20h6" /></>),
  mic: (<><rect x="9" y="3.500" width="6" height="10.500" rx="3" /><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v2.500" /></>),
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  back: <path d="M15 5l-7 7 7 7" />,
  next: <path d="M9 5l7 7-7 7" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="M5 12.500l4.500 4.500L19 7.500" />,
  file: <path d="M19 11.500l-7.300 7.300a4.600 4.600 0 0 1-6.500-6.500l8-8a3.100 3.100 0 0 1 4.400 4.400l-8 8a1.500 1.500 0 0 1-2.200-2.200l7.300-7.300" />,
  dots: (<><circle cx="6" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18" cy="12" r="1" /></>),
  voice: <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />,
  duo: (<><circle cx="8.500" cy="9" r="3" /><circle cx="16.500" cy="10" r="2.400" /><path d="M3.500 19c.5-3.500 2.300-5 5-5s4.500 1.500 5 5M15.500 14.600c2.700-.4 4.500 1 5 4.400" /></>),
};
export const Icon = ({ k, size = 18 }: { k: keyof typeof P; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {P[k]}
  </svg>
);
const Mark = () => (
  <svg width="27" height="27" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M7 4H18Q19 4 19 5V11.500H26Q27 11.500 27 12.500V25Q27 28 24 28H8Q5 28 5 25V6Q5 4 7 4Z" fill="#8f6bff" />
    <path d="M10 14.500L13.400 15V21H10ZM18.300 16.800L21.700 16.300V21H18.300Z" fill="#0b0910" />
    <path d="M21.500 4.500V9H26" fill="none" stroke="#e4d9ff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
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
              <button onClick={() => (setMenu(""), window.confirm(`Delete "${c.title}"? This can't be undone.`) && onDrop())}>Delete</button>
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
        {row("plus", "New chat", false, p.onNew, <kbd>⌘N</kbd>)}
        {row("find", "Search", false, p.onFind, <kbd>⌘K</kbd>)}
        {row("home", "Home", p.place === "home" || p.place === "tools", () => p.onGo("home"))}
        {row("week", "My week", p.place === "today", () => p.onGo("today"), p.dueCount ? <i>{p.dueCount} due</i> : null)}
        {row("duo", "Friends", p.place === "friends", () => p.onGo("friends"), p.knock ? <i>knock knock</i> : null)}
        {row("lib", "Library", p.place === "library", () => p.onGo("library"))}
        {row("did", "What Milo did", p.place === "did", () => p.onGo("did"))}
      </nav>
      <h2>Classes</h2>
      <nav aria-label="Classes">
        {p.classes.map((c) => {
          const when = p.dueIn(c.id);
          const g = p.gradeOf(c.name);
          const mine = chats.filter((x) => at.get(x.id) === c.id), open = mine.length > 0 && (folds[c.id] ?? true), shown = all[c.id] ? mine : mine.slice(0, SHOWN);
          return (
            <div key={c.id} className="bx-class">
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
        {!p.classes.length && <p>Your classes show up here once your school is connected.</p>}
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
          <small>{p.under}</small>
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

/** The five rooms. A click opens the room's best tools right here; nothing else on the page moves away. */
export function Rooms({ open, onOpen, onUse, onAll, onLight }: { open: ToolGroup | null; onOpen: (g: ToolGroup | null) => void; onUse: (t: Tool) => void; onAll: (g: ToolGroup | null) => void; onLight: (g: ToolGroup | null) => void }) {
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
        <div className="bx-room" id="bx-room" role="group" aria-label={open} key={open}>
          {TOOLS[open].slice(0, IN_ROOM).map((t, i) => (
            <button key={t.name} className={i ? "" : "main"} onClick={() => onUse(t)}>
              <b>{t.name}</b>
              <small>{t.what}</small>
            </button>
          ))}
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
  onScreen: () => void;
  onVoice: () => void;
  M: Window["milo"];
  paused: boolean;
  /** the mic is open for dictation */
  onRecording: (on: boolean) => void;
  /** talking with Milo out loud, right here in the box */
  talking: { lines: { who: "you" | "milo"; text: string }[]; again: () => void; end: () => void } | null;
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
}) {
  const [item, setItem] = useState<Item | null>(p.picked);
  const [how, setHow] = useState<Kind>("together");
  const own = p.draft.trim();
  const can = !!own || (!p.deploy && p.files.list.length > 0); // a file alone is a question too
  const d = useDictation(p.M, p.paused, (t) => (p.setDraft(joined(p.draft, t)), window.setTimeout(() => p.inputRef.current?.focus(), 30)), p.onRecording);
  const talk = !!p.talking;
  useEffect(() => {
    if (talk) d.cancel(); // (talking with him by the shortcut: one microphone at a time)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talk]);
  useEffect(() => {
    if (p.deploy) setItem(p.picked ?? p.items[0] ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.deploy, p.picked]);
  useEffect(() => {
    const el = p.inputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(p.deploy ? 30 : 50, Math.min(180, el.scrollHeight))}px`;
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
  const last = p.talking?.lines.at(-1);
  if (p.talking)
    return (
      <section className="bx-box bx-talkbox" ref={(el) => void (p.boxRef.current = el)} aria-label="Talking with Milo">
        <p className={last?.who === "milo" ? "milo" : ""} role="status">{last ? (last.who === "you" ? `“${last.text}”` : last.text) : "Milo is listening. Just talk."}</p>
        <div className="bx-row">
          <span className="bx-out">{last?.who === "milo" ? "Milo" : "Listening"}</span>
          <span className="bx-flex" />
          <button className="bx-quiet" onClick={p.talking.again}>Talk again</button>
          <button className="bx-go" onClick={p.talking.end}>End</button>
        </div>
      </section>
    );
  return (
    <section className="bx-box" ref={(el) => void (p.boxRef.current = el)} aria-label={p.deploy ? "Send Milo to do something" : "Message Milo"}>
      {!p.deploy && <Tags a={p.files} using={p.using} onDrop={p.onUnuse} />}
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
                  <button key={`${i.course}|${i.title}`} aria-pressed={item?.title === i.title && item?.course === i.course} onClick={() => setItem(i)}>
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
                {HOW.filter(([k]) => k === "teach" || !item || !onlyTeach(item)).map(([k, label]) => (
                  <button key={k} aria-pressed={how === k || (!!item && onlyTeach(item))} onClick={() => setHow(k)}>
                    {label}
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
      {!p.deploy && (d.on || d.busy) && <Speaking d={d} />}
      {!p.deploy && !d.on && !d.busy && (
        <div className="bx-row">
          <button className="bx-ic" onClick={p.files.pick} aria-label="Add files" title="Add files from your Mac, or drop them here">
            <Icon k="file" size={20} />
          </button>
          <button className="bx-ic" onClick={p.onScreen} aria-label="Look at my screen" title="Look at my screen">
            <Icon k="screen" size={20} />
          </button>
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
          {!can && !p.out && (
            <button className="bx-withmilo" onClick={p.onVoice} title="Talk with Milo out loud">
              <Icon k="voice" size={18} /> Talk to Milo
            </button>
          )}
          {can ? (
            <button className="bx-ic bx-send" onClick={() => p.onSend(p.draft)} disabled={p.files.reading > 0} aria-label="Send">
              <Icon k="up" size={19} />
            </button>
          ) : (
            !p.out && (
              <button className="bx-go" onClick={() => p.setDeploy(true)}>
                Deploy
              </button>
            )
          )}
        </div>
      )}
    </section>
  );
}

// ---------- all tools ----------
export function ToolsPage({ first, onUse, onLight, onBack }: { first: ToolGroup | null; onUse: (t: Tool) => void; onLight: (g: ToolGroup | null) => void; onBack: () => void }) {
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const l = findTools(q);
    return first && !q ? [...l.filter(([g]) => g === first), ...l.filter(([g]) => g !== first)] : l;
  }, [q, first]);
  return (
    <div className="bx-page bx-toolpage">
      <label htmlFor="bx-find" className="hb-sr">
        Find a tool
      </label>
      <input id="bx-find" autoFocus value={q} placeholder="What do you need?" autoComplete="off" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => (e.key === "Escape" ? onBack() : e.key === "Enter" && found[0] && q ? onUse(found[0][1][0]) : undefined)} />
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
export function LibraryPage({ chats, onChat, onLink, work, notes, sets, classes, openId, onOpen, onRemove, onSay }: { chats: PastChat[]; onChat: (id: string) => void; onLink: (url: string) => void; work: WorkItem[]; notes: Note[]; sets: LibItem[]; classes: Cls[]; openId: string | null; onOpen: (id: string | null) => void; onRemove: (id: string) => void; onSay: (t: string) => void }) {
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [q, setQ] = useState("");
  const [every, setEvery] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const item = work.find((w) => w.id === openId) ?? null;
  const nameOf = (id: string | null, fallback = "") => classes.find((c) => c.id === id)?.name ?? fallback;
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start" }); // (newer Chromium returns a promise here: never hand it to React)
  }, [openId, note]);
  if (item)
    return (
      <div className="bx-page" ref={top}>
        <button className="bx-link bx-back" onClick={() => onOpen(null)}>
          <Icon k="back" size={16} /> Library
        </button>
        <WorkSheet item={item} course={nameOf(item.classId, item.course)}>
          <button className="bx-quiet" onClick={() => void navigator.clipboard.writeText(workText(item)).then(() => (setCopied(true), window.setTimeout(() => setCopied(false), 1800)))}>
            {copied ? "Copied" : "Copy all of it"}
          </button>
          <button
            className="bx-quiet"
            onClick={() => {
              if (window.confirm(`Delete "${item.title}" from your library? This can't be undone.`)) onRemove(item.id), onOpen(null);
            }}
          >
            Delete
          </button>
        </WorkSheet>
      </div>
    );
  if (note)
    return (
      <div className="bx-page" ref={top}>
        <button className="bx-link bx-back" onClick={() => setNote(null)}>
          <Icon k="back" size={16} /> Library
        </button>
        <article className="bx-note">
          <h1>{note.title}</h1>
          <p className="bx-sub">{[note.course, day(note.updated)].filter(Boolean).join(", ")}</p>
          {isRich(note.body) ? <Rich text={note.body} onLink={onLink} /> : <div>{note.body}</div>}
          <button className="bx-go" onClick={() => onSay(`Quiz me on my notes: ${note.title}`)}>
            Quiz me on this
          </button>
        </article>
      </div>
    );
  const none = !work.length && !notes.length && !sets.length && !chats.length;
  const find = q.trim(), at = new Map(chats.map((c) => [c.id, classOfChat(c, classes)]));
  const found = findChats(chats.map((c) => ({ ...c, classId: at.get(c.id) ?? null })), find, (id) => nameOf(id));
  const talks = find ? found : newest(chats).map((chat) => ({ chat, before: [...chat.messages].reverse().find((m) => m.role === "milo")?.text.replace(/[#*_\s]+/g, " ").trim().slice(0, 90) ?? "", hit: "", after: "" }));
  if (find) {
    work = work.filter((w) => has(`${w.title} ${nameOf(w.classId, w.course)} ${w.lines.map((l) => `${l.label} ${l.answer}`).join(" ")}`, find));
    notes = notes.filter((n) => has(`${n.title} ${n.course} ${n.body}`, find));
    sets = sets.filter((s) => has(`${s.title} ${nameOf(s.classId)}`, find));
  }
  const nothing = !!find && !talks.length && !work.length && !notes.length && !sets.length;
  return (
    <div className="bx-page" ref={top}>
      <h1>Library</h1>
      <p className="bx-sub">{none ? "Homework Milo answers, lecture notes and flashcards land here by themselves." : "Your past chats, and everything Milo brought home. Homework stays on this Mac."}</p>
      {!none && (
        <div className="bx-libfind">
          <Icon k="find" size={18} />
          <label htmlFor="bx-libq" className="hb-sr">Search your past chats and library</label>
          <input id="bx-libq" type="search" value={q} placeholder="Search your past chats, notes and homework" autoComplete="off" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => (e.key === "Escape" ? setQ("") : e.key === "Enter" && find && talks[0] && onChat(talks[0].chat.id))} />
          {q && <button className="bx-ic" aria-label="Clear" onClick={() => setQ("")}><Icon k="x" size={16} /></button>}
        </div>
      )}
      {nothing && <p className="bx-sub" role="status">Nothing with “{find}” in it.</p>}
      {talks.length > 0 && (
        <section className="bx-list" aria-label="Chats">
          <h2>Chats</h2>
          {talks.slice(0, every || find ? 100 : 6).map(({ chat: c, before, hit, after }) => (
            <button key={c.id} onClick={() => onChat(c.id)}>
              <b>{c.title}</b>
              <span>{before}<mark>{hit}</mark>{after}</span>
              <em>{[nameOf(at.get(c.id) ?? null), day(c.at)].filter(Boolean).join(", ")}</em>
            </button>
          ))}
          {!find && talks.length > 6 && <button className="bx-more" onClick={() => setEvery(!every)}>{every ? "Show less" : `Show all ${talks.length}`}</button>}
        </section>
      )}
      {work.length > 0 && (
        <section className="bx-list" aria-label="Homework">
          <h2>Homework</h2>
          {work.map((w) => (
            <button key={w.id} onClick={() => onOpen(w.id)}>
              <b>{w.title}</b>
              <span>{workLine(w)}</span>
              <em>{[nameOf(w.classId, w.course), day(w.updated)].filter(Boolean).join(", ")}</em>
            </button>
          ))}
        </section>
      )}
      {notes.length > 0 && (
        <section className="bx-list" aria-label="Notes">
          <h2>Notes</h2>
          {[...notes].sort((a, b) => b.updated - a.updated).slice(0, 60).map((n) => (
            <button key={n.id} onClick={() => setNote(n)}>
              <b>{n.title}</b>
              <span>{n.body.replace(/[#*_\s]+/g, " ").trim().slice(0, 90)}</span>
              <em>{[n.course, day(n.updated)].filter(Boolean).join(", ")}</em>
            </button>
          ))}
        </section>
      )}
      {sets.length > 0 && (
        <section className="bx-list" aria-label="Study sets">
          <h2>Study sets</h2>
          {sets.slice(0, 60).map((s) => (
            <button key={s.id} onClick={() => onSay(`Quiz me on ${s.title.replace(/^Lesson: /, "")}`)}>
              <b>{s.title}</b>
              <span>Click to get quizzed on it</span>
              <em>{[nameOf(s.classId), day(s.updated)].filter(Boolean).join(", ")}</em>
            </button>
          ))}
        </section>
      )}
    </div>
  );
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
