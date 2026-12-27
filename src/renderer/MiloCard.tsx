// The one small card when you click Milo (new Home base look): ask, or one of four doors. Settings and quit are in the
// Mac menu bar; every other tool is in Home base.
import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from "react";
import "./miloCard.css";

export type CardDoor = "snap" | "look" | "talk" | "home";
export const DOORS: { id: CardDoor; name: string; does: string; d: string }[] = [
  { id: "snap", name: "Snap", does: "Drag a box around what you need", d: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M9 9h6v6H9z" },
  { id: "look", name: "Look", does: "I look at this page and offer help", d: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" },
  { id: "talk", name: "Talk", does: "Say it out loud", d: "M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" },
  { id: "home", name: "Home", does: "Your classes, tools and saved work", d: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" },
];

export default function MiloCard({ style, note, listening, draft, hover, onAsk, onDoor, onClose }: { style: CSSProperties; /** his mic is open for a request: Talk turns it off */ listening?: boolean; /** something he says while the card is open */ note?: string | null; /** what was typed, if the card had to step aside */ draft: MutableRefObject<string>; hover: (on: boolean) => void; onAsk: (text: string) => void; onDoor: (d: CardDoor) => void; onClose: () => void }) {
  const [text, setText] = useState(draft.current);
  draft.current = text;
  const [tip, setTip] = useState<CardDoor | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const t = window.setTimeout(() => input.current?.focus(), 50);
    // first in line, and the only one: the same key also stops a homework run or closes a tool behind the card
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      draft.current = "";
      close.current();
    };
    // clicked into another app: the card steps aside, unless something is typed in it
    const blur = () => !input.current?.value.trim() && !root.current?.matches(":hover") && close.current();
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", blur);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return (
    <div ref={root} className="mcard" style={style} role="dialog" aria-label="Milo" onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
      <form
        className="mcard__ask"
        onSubmit={(e) => {
          e.preventDefault();
          const ask = text.trim();
          if (!ask) return;
          setText("");
          draft.current = "";
          onAsk(ask);
        }}
      >
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="What do you need?" aria-label="Ask Milo" />
        <button type="submit" aria-label="Send" data-on={text.trim() ? "" : undefined}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d="M12 19V5M6 11l6-6 6 6" />
          </svg>
        </button>
      </form>
      <div className="mcard__doors">
        {DOORS.map((d) => (
          <button key={d.id} type="button" aria-label={d.id === "talk" && listening ? "Stop listening" : `${d.name}: ${d.does}`} data-on={d.id === "talk" && listening ? "" : undefined} onMouseEnter={() => setTip(d.id)} onMouseLeave={() => setTip(null)} onFocus={() => setTip(d.id)} onBlur={() => setTip(null)} onClick={() => onDoor(d.id)}>
            <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
              <path d={d.d} />
            </svg>
            {d.id === "talk" && listening ? "Stop" : d.name}
          </button>
        ))}
      </div>
      <p className="mcard__tip" role={note ? "status" : undefined} aria-hidden={note ? undefined : true}>{note ?? (tip === "talk" && listening ? "Turn my mic off" : null) ?? DOORS.find((d) => d.id === tip)?.does ?? "Or drop a file on me"}</p>
    </div>
  );
}
