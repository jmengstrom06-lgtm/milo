// The tools of the open screen: a short row at the top left, and everything else one click away in "Tools", with a search.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { STARTS, type Start } from "../../../main/roomBoard";
import type { Picked, ToolKind } from "./Board";
import { COLOR_NAMES, COLORS } from "./boardDraw";
import { has } from "./chats";
import { Icon } from "./Shell";

const G: Record<string, ReactNode> = {
  move: <path d="M6 3.500l12.500 8.300-5.600 1.100-3 5.300z" />,
  pen: <path d="M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM14 6.500l3.500 3.500" />,
  marker: <path d="M5 20h6M7 15l8.500-10 4 3.500L11 18H7z" />,
  highlighter: <path d="M4 20h16M8 13l7-8.500 4 3.500-7 8.500H8z" />,
  eraser: <path d="M9.500 19.500H20M4.500 14.500l8.500-9 6 5.500-8 8.500H8.500z" />,
  text: <path d="M5 6.500V5h14v1.500M12 5v14M9.500 19h5" />,
  note: <path d="M5 5h14v9l-5 5H5zM19 14h-5v5" />,
  rect: <rect x="4.500" y="6" width="15" height="12" rx="1.500" />,
  oval: <ellipse cx="12" cy="12" rx="8" ry="6.500" />,
  line: <path d="M5 18L19 6" />,
  arrow: <path d="M5 18L18.500 6.500M11 6h8v8" />,
  image: (<><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M4 16l4.500-4.500 4 4 2.500-2.500 5 4.500" /><circle cx="15" cy="9" r="1.200" /></>),
  file: <path d="M19 11.500l-7.300 7.300a4.600 4.600 0 0 1-6.500-6.500l8-8a3.100 3.100 0 0 1 4.400 4.400l-8 8a1.500 1.500 0 0 1-2.200-2.200l7.300-7.300" />,
  undo: <path d="M8 5L4 9l4 4M4 9h9.500a5.500 5.500 0 0 1 0 11H10" />,
  redo: <path d="M16 5l4 4-4 4M20 9h-9.500a5.500 5.500 0 0 0 0 11H14" />,
};
export const Glyph = ({ k, size = 20 }: { k: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{G[k]}</svg>
);
export const DRAWS: [ToolKind, string][] = [["pen", "Pencil"], ["marker", "Marker"], ["highlighter", "Highlighter"]];
const SHAPES: [ToolKind, string][] = [["rect", "Box"], ["oval", "Circle"], ["arrow", "Arrow"], ["line", "Line"]];

/** What the big menu can do. The room does it. */
export type Use = "teach" | "quiz" | "problem" | "cards" | "guide" | "any" | "show" | "duet" | "look" | "stuck" | "explain" | "wrap" | "chats" | "library" | "picture" | "timer" | "keep" | "copy" | { start: Start };
type Item = { use: Use; name: string; what: string; /** only makes sense with a friend */ two?: true; /** the words when nobody else is here */ alone?: [string, string] };
const ALL: { group: string; items: Item[] }[] = [
  { group: "Milo on the screen", items: [
    { use: "show", name: "Teach it to us", what: "Milo shows it, step by step", alone: ["Teach it to me", "Milo shows it, step by step"] },
    { use: "duet", name: "Both Milos teach it", what: "They take turns, then it's your turn", alone: ["Two Milos teach it", "One shows, one asks what you'd ask"] },
    { use: "look", name: "Look at our work", what: "What's right, and one spot to fix", alone: ["Look at my work", "What's right, and one spot to fix"] },
    { use: "stuck", name: "We're stuck", what: "The smallest hint", alone: ["I'm stuck", "The smallest hint"] },
    { use: "explain", name: "Teach it to Milo", what: "You explain, he asks the hard question" },
  ] },
  { group: "Study together", items: [
    { use: "teach", name: "Teach each other", what: "Your Milos match you up", two: true },
    { use: "quiz", name: "Quiz each other", what: "Both answer first", alone: ["Quiz me", "Five questions, then what you missed"] },
    { use: "problem", name: "Solve together", what: "One problem, both try it", alone: ["Try a problem", "Your answer first, then Milo's"] },
    { use: "cards", name: "Flashcards", what: "One set for both", alone: ["Flashcards", "On what you pick"] },
    { use: "guide", name: "Study guide", what: "One page for both", alone: ["Study guide", "One page"] },
    { use: "any", name: "Anything else", what: "Say it, Milo makes it" },
  ] },
  { group: "Bring something in", items: [
    { use: "picture", name: "From my Mac", what: "PDF, Word, slides, Excel, photos. Or drop it here" },
    { use: "chats", name: "From a past chat", what: "Pick one message" },
    { use: "library", name: "From my Library", what: "Notes, cards, solved work" },
  ] },
  { group: "Ready to fill in", items: STARTS.map((s) => ({ use: { start: s }, name: s, what: "" })) },
  { group: "The room", items: [
    { use: "wrap", name: "Wrap up", what: "Save where you left off for next time" },
    { use: "timer", name: "25 minutes together", what: "One timer for both", alone: ["25 minutes", "A timer to stay on it"] },
    { use: "keep", name: "Save a copy", what: "The words, in your Library" },
    { use: "copy", name: "Copy as a picture", what: "Paste it anywhere" },
  ] },
];

/** The six a student reaches for, first. Everything else is under More, or a word away in the search. */
export const FIRST: { alone: Use[]; two: Use[] } = { alone: ["show", "look", "quiz", "cards", "picture", "library"], two: ["duet", "look", "quiz", "teach", "picture", "library"] };
const ALONE: Record<string, string> = { "Study together": "Study", "The room": "This screen" };
export function ToolBar({ pick, setPick, onUse, onUndo, onRedo, canUndo, canRedo, off, alone }: { alone: boolean; pick: Picked; setPick: (p: Picked) => void; onUse: (u: Use) => void; onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean; /** what can't be used right now, and why */ off: (u: Use) => string }) {
  const [open, setOpen] = useState<"" | "draw" | "shape" | "all">("");
  const [q, setQ] = useState(""), [more, setMore] = useState(false);
  const [last, setLast] = useState<{ draw: ToolKind; shape: ToolKind }>({ draw: "pen", shape: "rect" });
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        setOpen("");
        el.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
      } else if (!el.current?.contains(e.target as Node)) setOpen("");
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", away, true);
    return () => (document.removeEventListener("pointerdown", away), document.removeEventListener("keydown", away, true));
  }, [open]);
  const take = (kind: ToolKind) => {
    setPick({ ...pick, kind });
    if (DRAWS.some(([k]) => k === kind)) setLast({ ...last, draw: kind });
    if (SHAPES.some(([k]) => k === kind)) setLast({ ...last, shape: kind });
  };
  const btn = (kind: ToolKind, name: string, key: string) => (
    <button key={kind} aria-label={name} title={`${name} (${key})`} aria-pressed={pick.kind === kind} onClick={() => (take(kind), setOpen(""))}><Glyph k={kind} /></button>
  );
  const colors = (
    <div className="bt-colors" role="group" aria-label="Color">
      {COLORS.map((c, i) => <button key={c} className="bb-dot" aria-label={COLOR_NAMES[i]} aria-pressed={pick.color === i} style={{ background: c }} onClick={() => setPick({ ...pick, color: i })} />)}
    </div>
  );
  const drawing = DRAWS.some(([k]) => k === pick.kind), shaping = SHAPES.some(([k]) => k === pick.kind);
  const found = ALL.map((g) => ({ ...g, items: g.items.filter((i) => (!alone || !i.two) && has(`${g.group} ${i.name} ${i.what} ${i.alone?.join(" ") ?? ""}`, q)) })).filter((g) => g.items.length);
  const use = (u: Use) => (setOpen(""), setQ(""), onUse(u));
  const items = ALL.flatMap((g) => g.items), short = !q.trim() && !more;
  const tool = (i: Item) => {
    const no = off(i.use);
    return <button key={i.name} disabled={!!no} onClick={() => use(i.use)}><b>{(alone && i.alone?.[0]) || i.name}</b>{(no || i.what) && <small>{no || (alone && i.alone?.[1]) || i.what}</small>}</button>;
  };
  return (
    <div className="bt" ref={el} role="toolbar" aria-label="Tools">
      <div className="bt-row">
        {btn("move", "Move", "V")}
        <button aria-label={`Draw: ${DRAWS.find(([k]) => k === last.draw)![1]}`} title="Draw (P)" aria-pressed={drawing} aria-expanded={open === "draw"} onClick={() => (take(drawing ? pick.kind : last.draw), setOpen(open === "draw" ? "" : "draw"))}>
          <Glyph k={drawing ? pick.kind : last.draw} />
          <i style={{ background: COLORS[pick.color] }} />
        </button>
        {btn("eraser", "Eraser", "E")}
        {btn("text", "Text", "T")}
        {btn("note", "Sticky note", "N")}
        <button aria-label="Shapes" title="Shapes (R)" aria-pressed={shaping} aria-expanded={open === "shape"} onClick={() => (take(shaping ? pick.kind : last.shape), setOpen(open === "shape" ? "" : "shape"))}><Glyph k={shaping ? pick.kind : last.shape} /></button>
        <button aria-label="Add a file or picture" title="Add a file or picture" onClick={() => use("picture")}><Glyph k="file" /></button>
        <span className="bt-gap" />
        <button aria-label="Undo" title="Undo (⌘Z)" disabled={!canUndo} onClick={onUndo}><Glyph k="undo" size={18} /></button>
        <button aria-label="Redo" title="Redo (⇧⌘Z)" disabled={!canRedo} onClick={onRedo}><Glyph k="redo" size={18} /></button>
        <span className="bt-gap" />
        <button className="bt-all" aria-expanded={open === "all"} onClick={() => (setQ(""), setMore(false), setOpen(open === "all" ? "" : "all"))}><Icon k="plus" size={17} /> Tools</button>
      </div>
      {open === "draw" && (
        <div className="bt-pop bt-small">
          {DRAWS.map(([k, n]) => <button key={k} aria-pressed={pick.kind === k} onClick={() => take(k)}><Glyph k={k} /> {n}</button>)}
          {colors}
        </div>
      )}
      {open === "shape" && (
        <div className="bt-pop bt-small">
          {SHAPES.map(([k, n]) => <button key={k} aria-pressed={pick.kind === k} onClick={() => take(k)}><Glyph k={k} /> {n}</button>)}
          {colors}
        </div>
      )}
      {open === "all" && (
        <div className="bt-pop bt-big" data-short={short ? "" : undefined}>
          <label htmlFor="bt-q" className="hb-sr">Find a tool</label>
          <input id="bt-q" autoFocus value={q} placeholder="What do you want to do?" autoComplete="off" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && q.trim() && found[0] && !off(found[0].items[0].use) && use(found[0].items[0].use)} />
          <div>
            {short ? (
              <section>
                {(alone ? FIRST.alone : FIRST.two).map((u) => tool(items.find((i) => i.use === u)!))}
                <button className="bt-more" onClick={() => setMore(true)}><b>More</b><small>Two Milos, a problem to try, timelines, a timer, save a copy</small></button>
              </section>
            ) : (
              found.map((g) => (
                <section key={g.group}>
                  <h3>{(alone && ALONE[g.group]) || g.group}</h3>
                  {g.items.map(tool)}
                </section>
              ))
            )}
            {!found.length && <p>No tool by that name. Just ask Milo for it below.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
