// The panel when you click Milo (new Home base look): ask him anything, one click on what most people need, or one of his
// four tools. It is Home base's message box, out on the desktop: the same sky, light and Deploy button. Settings and quit
// are in the Mac menu bar; every other tool is in Home base.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type MutableRefObject } from "react";
import Deploy from "./home/base/Deploy";
import type { CardPlace } from "./panelLayout";
import "./miloCard.css";

export type CardDoor = "snap" | "look" | "talk" | "home";
export const DOORS: { id: CardDoor; name: string; does: string; d: string }[] = [
  { id: "snap", name: "Snap", does: "Box a problem", d: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M9 9h6v6H9z" },
  { id: "look", name: "Look", does: "Read this page", d: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" },
  { id: "talk", name: "Talk", does: "Say it out loud", d: "M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" },
  { id: "home", name: "Home", does: "Classes and work", d: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" },
];
/** One click asks, in words he already understands from the message box. */
export const ASKS = ["Check my work", "Explain this page", "Quiz me on this"];

/** What is due next, as the panel shows it. A test is never "Start": he only gets them ready for it. */
export type CardDue = { title: string; course: string; when: string; test: boolean };

type Spot = { x: number; y: number; w: number; h: number };
/** Arrow keys: the nearest button that way (-1 = none, stay). Left and right stay in the row. (pure) */
export function step(all: Spot[], from: number, key: string): number {
  const a = all[from];
  if (!a) return -1;
  const cx = a.x + a.w / 2, cy = a.y + a.h / 2;
  let best = -1, least = Infinity;
  all.forEach((b, i) => {
    if (i === from) return;
    const dx = b.x + b.w / 2 - cx, dy = b.y + b.h / 2 - cy;
    const row = b.y < a.y + a.h - 1 && a.y < b.y + b.h - 1;
    const ok = key === "ArrowRight" ? row && dx > 0 : key === "ArrowLeft" ? row && dx < 0 : key === "ArrowDown" ? !row && dy > 0 : key === "ArrowUp" ? !row && dy < 0 : false;
    if (!ok) return;
    // up and down: the next row first, then the closest in it (a wide row counts as right above or below)
    const off = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
    const far = row ? Math.abs(dx) : Math.abs(dy) * 1000 + off * 10 + Math.abs(b.x - a.x);
    if (far < least) (least = far), (best = i);
  });
  return best;
}

type Props = {
  place: CardPlace;
  /** his mic is open for a request: Talk turns it off */
  listening?: boolean;
  /** how loud they are, 0 to 1 */
  level?: number;
  /** something he says while the card is open */
  note?: string | null;
  due?: CardDue | null;
  /** what was typed, if the card had to step aside */
  draft: MutableRefObject<string>;
  hover: (on: boolean) => void;
  onAsk: (text: string) => void;
  onDoor: (d: CardDoor) => void;
  onDue?: () => void;
  onDrop?: (e: DragEvent) => void;
  /** where Milo should look: at the panel, and along the line as it is typed */
  onGaze?: (at: { x: number; y: number } | null) => void;
  /** where it is on the screen, so a file dragged over it lands on it; null when it closes */
  onPlace?: (at: { x: number; y: number; width: number; height: number } | null) => void;
  onClose: () => void;
};

export default function MiloCard({ place, note, listening, level = 0, due, draft, hover, onAsk, onDoor, onDue, onDrop, onGaze, onPlace, onClose }: Props) {
  const [text, setText] = useState(draft.current);
  draft.current = text;
  const typed = !!text.trim();
  const [over, setOver] = useState(false); // a file is held over it
  const input = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const now = useRef({ onClose, onDoor, onGaze, onPlace });
  now.current = { onClose, onDoor, onGaze, onPlace };
  useEffect(() => {
    const t = window.setTimeout(() => input.current?.focus(), 50);
    // first in line, and the only one: the same key also stops a homework run or closes a tool behind the card
    const key = (e: KeyboardEvent) => {
      if (e.isComposing) return void (e.key === "Escape" && e.stopImmediatePropagation()); // (it ends the accent being typed, nothing behind the card)
      const door = e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey ? DOORS["1234".indexOf(e.key)] : undefined;
      if (e.key !== "Escape" && !door) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (door) return e.repeat ? undefined : now.current.onDoor(door.id);
      draft.current = "";
      now.current.onClose();
    };
    // clicked into another app: the card steps aside, unless something is typed in it
    const blur = () => !input.current?.value.trim() && !root.current?.matches(":hover") && now.current.onClose();
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", blur);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", blur);
      now.current.onGaze?.(null);
    };
  }, []);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    // (its own size, not the one it has while it is still opening)
    const tell = () => now.current.onPlace?.({ x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
    tell();
    const size = new ResizeObserver(tell);
    size.observe(el);
    return () => size.disconnect();
  }, [place.side, place.style.left, place.style.top, place.style.bottom]);
  useEffect(() => () => now.current.onPlace?.(null), []);
  // the box grows with a long ask, then scrolls
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(96, el.scrollHeight)}px`;
  }, [text]);
  // he looks at the panel, and his eyes run along the line while it is typed
  const { side } = place;
  const along = typed ? ((text.length % 40) / 40) * 1.2 - 0.6 : 0;
  useEffect(() => {
    now.current.onGaze?.(side === "above" || side === "below" ? { x: along, y: side === "above" ? 0.85 : -0.7 } : { x: (side === "left" ? -0.75 : 0.75) + along * 0.3, y: 0.15 });
  }, [side, along]);

  const send = () => {
    const ask = text.trim();
    if (!ask) return void input.current?.focus();
    setText("");
    draft.current = "";
    onAsk(ask);
  };
  const arrows = (e: React.KeyboardEvent) => {
    if (!e.key.startsWith("Arrow") || e.metaKey || e.altKey || e.shiftKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    const box = input.current;
    // in the box the arrows move in the words; down leaves it from the end
    if (e.target === box && !(e.key === "ArrowDown" && box && box.selectionStart === box.value.length)) return;
    const all = [...(root.current?.querySelectorAll<HTMLElement>("textarea, button:not(:disabled)") ?? [])].filter((x) => x === box || !x.closest(".mcard__ask"));
    const next = step(all.map((x) => { const r = x.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }), all.indexOf(e.target as HTMLElement), e.key);
    if (next < 0) return;
    e.preventDefault();
    all[next].focus();
  };
  const upright = side === "above" || side === "below";
  const low = "bottom" in place.style; // it hangs from its bottom edge
  const near = upright ? { x: `${place.at}px`, y: side === "above" ? "100%" : "0%" } : { x: side === "left" ? "100%" : "0%", y: low ? `calc(100% - ${place.at}px)` : `${place.at}px` };
  const status = over ? "Drop it here" : note ?? (listening ? "I'm listening. Just say it." : null);
  return (
    <div
      ref={root}
      className="mcard"
      style={{ ...place.style, "--near-x": near.x, "--near-y": near.y, "--loud": Math.max(0, Math.min(1, level)) } as CSSProperties}
      data-listening={listening ? "" : undefined}
      data-over={over ? "" : undefined}
      role="dialog"
      aria-label="Milo"
      onMouseEnter={() => hover(true)}
      onMouseMove={() => hover(true)}
      onMouseLeave={() => hover(false)}
      onKeyDown={arrows}
      onDragOver={(e) => (e.preventDefault(), hover(true), setOver(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && (setOver(false), hover(false))}
      onDrop={(e) => (e.preventDefault(), setOver(false), onDrop?.(e))}
    >
      <div className="mcard__sky" aria-hidden="true"><i /><i /></div>
      <div className="mcard__in">
        <form className="mcard__ask" onSubmit={(e) => (e.preventDefault(), send())}>
          <textarea
            ref={input}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (!e.repeat) send();
            }}
            placeholder="What do you need?"
            aria-label="Ask Milo"
          />
          <Deploy mood={typed ? "type" : "rest"} done={null} label="Send to Milo" title={typed ? "Send (Enter)" : "Type what you need first"} onClick={() => {}} />
        </form>
        <div className="mcard__asks">
          {ASKS.map((a) => <button key={a} type="button" onClick={() => onAsk(a)}>{a}</button>)}
        </div>
        {due && (
          <button type="button" className="mcard__due" onClick={onDue} aria-label={`${due.test ? "Get ready for" : "Start"} ${due.title}${due.course ? `, ${due.course}` : ""}, ${due.when}`}>
            <i aria-hidden="true" />
            <span><b>{due.title}</b><small>{[due.course, due.when].filter(Boolean).join(" · ")}</small></span>
            <em>{due.test ? "Get ready" : "Start"}</em>
          </button>
        )}
        <div className="mcard__doors">
          {DOORS.map((d, i) => {
            const stop = d.id === "talk" && listening;
            return (
              <button key={d.id} type="button" aria-label={stop ? "Stop listening" : `${d.name}: ${d.does}`} aria-keyshortcuts={`Meta+${i + 1}`} data-on={stop ? "" : undefined} onClick={() => onDoor(d.id)}>
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={stop ? "M7 7h10v10H7z" : d.d} /></svg>
                <span><b>{stop ? "Stop" : d.name}</b><small>{stop ? "Turn my mic off" : d.does}</small></span>
                <kbd aria-hidden="true">⌘{i + 1}</kbd>
              </button>
            );
          })}
        </div>
        <div className="mcard__foot">
          {listening && !over && <span className="mcard__wave" aria-hidden="true">{[0.5, 0.85, 1, 0.7, 0.45].map((h, i) => <i key={i} style={{ "--h": h } as CSSProperties} />)}</span>}
          <p role="status">{status ?? <span>Or drop a file on me</span>}</p>
          <small aria-hidden="true"><kbd>{typed ? "return" : "esc"}</kbd>{typed ? "to send" : "to close"}</small>
        </div>
      </div>
    </div>
  );
}
