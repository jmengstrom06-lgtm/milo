// The panel when you click Milo (new Home base look): a small piece of Home base, opened where he stands. The same scene in the
// same order: the sky with him on the light, the one message box with Deploy, his tools as plain words, and what is due.
// Settings and quit are in the Mac menu bar; every other tool is in Home base.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type MutableRefObject } from "react";
import Deploy from "./home/base/Deploy";
import "./miloCard.css";

export type CardDoor = "snap" | "look" | "talk" | "home";
export const DOORS: { id: CardDoor; name: string; does: string; d: string }[] = [
  { id: "snap", name: "Snap", does: "Draw a box around a problem", d: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M9 9h6v6H9z" },
  { id: "look", name: "Look", does: "I read this page and offer help", d: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" },
  { id: "talk", name: "Talk", does: "Say it out loud", d: "M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" },
  { id: "home", name: "Home", does: "Your classes and saved work", d: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" },
];
/** What is due next, as the panel shows it. A test says "Get ready": then he asks how, and doing it is one of the two. */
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

export type CardAt = { x: number; y: number; width: number; height: number; /** where his feet go: the middle of the light he sits on */ seat: { x: number; y: number } | null };

type Props = {
  style: CSSProperties;
  /** he is on the screen, so he sits in it (not while he is in Home base) */
  seated?: boolean;
  /** his mic is open for a request: Talk turns it off */
  listening?: boolean;
  /** how loud they are, 0 to 1 */
  level?: number;
  /** his mic or "Watching" sign is up: it hangs at his feet, so the box makes room */
  signs?: boolean;
  /** what he says or hears while the card is open */
  note?: string | null;
  due?: CardDue | null;
  /** what was typed, if the card had to step aside */
  draft: MutableRefObject<string>;
  hover: (on: boolean) => void;
  onAsk: (text: string) => void;
  onDoor: (d: CardDoor) => void;
  onDue?: () => void;
  onDrop?: (e: DragEvent) => void;
  /** a click on him */
  onMilo?: () => void;
  /** where Milo looks: at you, and down along the line as it is typed */
  onGaze?: (at: { x: number; y: number } | null) => void;
  /** where it is on the screen and where he sits in it; null when it closes */
  onPlace?: (at: CardAt | null) => void;
  onClose: () => void;
};

export default function MiloCard({ style, seated, signs, note, listening, level = 0, due, draft, hover, onAsk, onDoor, onDue, onDrop, onMilo, onGaze, onPlace, onClose }: Props) {
  const [text, setText] = useState(draft.current);
  draft.current = text;
  const typed = !!text.trim();
  const [over, setOver] = useState(false); // a file is held over it
  const [tip, setTip] = useState<CardDoor | null>(null);
  // it opens under the mouse that clicked him: the second half of a double click presses nothing, and a tool lights up only
  // once the mouse really moves on it
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setAwake(true), 450);
    return () => window.clearTimeout(t);
  }, []);
  const input = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLButtonElement>(null);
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
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    // (its own size, not the one it has while it is still opening)
    const tell = () => {
      const l = light.current;
      now.current.onPlace?.({ x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight, seat: l && { x: el.offsetLeft + l.offsetLeft + l.offsetWidth / 2, y: el.offsetTop + l.offsetTop + l.offsetHeight } });
    };
    tell();
    const size = new ResizeObserver(tell);
    size.observe(el);
    if (light.current) size.observe(light.current);
    if (input.current) size.observe(input.current); // (a long ask moves things without changing how big the panel is)
    return () => size.disconnect();
  }, [style.left, style.top, style.bottom, seated, signs, !!note]);
  useEffect(() => () => now.current.onPlace?.(null), []);
  // the box grows with a long ask, then scrolls
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(96, el.scrollHeight)}px`;
  }, [text]);
  // he sits right above the box: he looks at you, and down along the line while it is typed
  const along = typed ? ((text.length % 40) / 40) * 1.4 - 0.7 : 0;
  useEffect(() => now.current.onGaze?.({ x: along, y: typed ? -0.75 : 0 }), [typed, along]);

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
    const all = [...(root.current?.querySelectorAll<HTMLElement>("textarea, button:not(:disabled)") ?? [])].filter((x) => x === box || !x.closest(".mcard__box, .mcard__sky"));
    const next = step(all.map((x) => { const r = x.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }), all.indexOf(e.target as HTMLElement), e.key);
    if (next < 0) return;
    e.preventDefault();
    all[next].focus();
  };
  const door = DOORS.find((d) => d.id === tip);
  const status = over ? "Drop it here" : listening ? (tip === "talk" ? "Turn my mic off" : "I'm listening. Just say it.") : null;
  return (
    <div
      ref={root}
      className="mcard"
      style={{ ...style, "--loud": Math.max(0, Math.min(1, level)) } as CSSProperties}
      data-over={over ? "" : undefined}
      data-awake={awake ? "" : undefined}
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
      <div className="mcard__in">
        <div className="mcard__sky">
          <div className="mcard__stars" aria-hidden="true"><i /><i /></div>
          <p className="mcard__note" role="status">{note}</p>
          {seated && <button ref={light} type="button" className="mcard__seat" tabIndex={-1} aria-label="Close" onClick={onMilo ?? onClose} />}
        </div>
        <div className="mcard__sea" data-signs={signs && seated ? "" : undefined}>
          <form className="mcard__box" onSubmit={(e) => (e.preventDefault(), send())}>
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
            <div className="mcard__row">
              {listening && !over && <span className="mcard__wave" aria-hidden="true">{[0.5, 0.85, 1, 0.7, 0.45].map((h, i) => <i key={i} style={{ "--h": h } as CSSProperties} />)}</span>}
              {/* one line for everything he has to tell: what is going on, else what the tool under the mouse does */}
              <p>{status ? <b role="status">{status}</b> : door ? <span aria-hidden="true">{door.does}<kbd>⌘{DOORS.indexOf(door) + 1}</kbd></span> : <span>{typed ? "Return to send" : "Or drop a file on me"}</span>}</p>
              <Deploy mood={typed ? "type" : "rest"} done={null} label="Send to Milo" title={typed ? "Send (Return)" : "Type what you need first"} onClick={() => {}} />
            </div>
          </form>
          <div className="mcard__doors">
            {DOORS.map((d, i) => {
              const stop = d.id === "talk" && listening;
              return (
                <button key={d.id} type="button" aria-label={stop ? "Stop listening" : `${d.name}: ${d.does}`} aria-keyshortcuts={`Meta+${i + 1}`} data-on={stop ? "" : undefined} data-tip={tip === d.id ? "" : undefined} onMouseMove={(e) => (e.movementX || e.movementY) && setTip(d.id)} onMouseLeave={() => setTip(null)} onFocus={() => setTip(d.id)} onBlur={() => setTip(null)} onClick={() => onDoor(d.id)}>
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={stop ? "M7 7h10v10H7z" : d.d} /></svg>
                  {stop ? "Stop" : d.name}
                </button>
              );
            })}
          </div>
          {due && (
            <button type="button" className="mcard__due" onClick={onDue} title={[due.title, due.course].filter(Boolean).join(" · ")} aria-label={`${due.test ? "Get ready for" : "Start"} ${due.title}${due.course ? `, ${due.course}` : ""}, ${due.when}`}>
              <span><b>{due.title}</b><small>{[due.course, due.when].filter(Boolean).join(" · ")}</small></span>
              <em>{due.test ? "Get ready" : "Start"}<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></em>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
