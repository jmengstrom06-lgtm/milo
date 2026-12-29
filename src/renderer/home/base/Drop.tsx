// A small window that drops from a button: what's due, what is in a class, the tools. One at a time, Escape or a click away
// closes it, and the button gets the focus back.
import { useEffect, useRef, useState, type ReactNode } from "react";

/** open, and a box to put around the button and its window */
export function useDrop() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".hb-scrim, .hb-voice")) return; // (a window on top closes first)
      setOpen(false);
      box.current?.querySelector<HTMLElement>("[aria-expanded]")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("pointerdown", away), document.removeEventListener("keydown", esc));
  }, [open]);
  return { open, setOpen, box };
}
export default function Drop({ className, label, name, button, children }: { className: string; /** the button's name, where its words can be hidden */ name?: string; /** the window's name */ label: string; button: ReactNode; children: (close: () => void) => ReactNode }) {
  const { open, setOpen, box } = useDrop();
  return (
    <div className={`bp ${className}`} ref={box}>
      <button className="bp-b" aria-label={name} aria-expanded={open} onClick={() => setOpen(!open)}>{button}</button>
      {open && <section className="bp-w" aria-label={label}>{children(() => setOpen(false))}</section>}
    </div>
  );
}
