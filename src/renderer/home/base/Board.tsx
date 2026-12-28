// The open screen: both students draw, write and move things on it, and Milo shows things on it too. The tools are in
// BoardTools.tsx, what goes back and forth in boardSync.ts, the geometry in boardDraw.ts.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Point, type ReactNode } from "react";
import { boundsOf, over, type Area, type Shape } from "../../../main/roomBoard";
import MathText from "../../MathText";
import Rich, { isTable } from "./Rich";
import { around, COLOR_NAMES, COLORS, hits, inkPath, moved, plotLines, thin, type View } from "./boardDraw";
import { newId, type Board as Sync, type Change, type Thing } from "./boardSync";
import { MiloFigure } from "./TwoMilos";

export type ToolKind = "move" | "pen" | "marker" | "highlighter" | "eraser" | "text" | "note" | "rect" | "oval" | "line" | "arrow";
export type Picked = { kind: ToolKind; color: number };
export type BoardHandle = { view: () => Area; show: (a: Area) => void; place: (w: number, h: number) => { x: number; y: number }; boxes: () => Area[] };
const WIDE: Record<string, number> = { pen: 3, marker: 8, highlighter: 24 };
const TYPING = (e: EventTarget | null) => !!(e as Element | null)?.closest?.("input, textarea, select, [contenteditable]");
type Edit = { id: string; data: Shape; was: Shape | null };

export default forwardRef<BoardHandle, {
  sync: Sync;
  pick: Picked;
  setPick: (p: Picked) => void;
  friend: string;
  /** the inside of a quiz, cards or a round of teaching; null when it is gone */
  card: (item: string) => ReactNode;
  /** erased with the keyboard or the eraser: a card is taken off its own way */
  onEraseCard: (item: string) => void;
  milos: [string, string];
  /** files dropped on the screen, and where */
  onFiles: (f: File[], at: { x: number; y: number }) => void;
}>(function Board({ sync, pick, setPick, friend, card, onEraseCard, milos, onFiles }, ref) {
  const box = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null);
  const [v, setV] = useState<View>({ x: 0, y: 0, z: 1 });
  const vv = useRef(v);
  vv.current = v;
  const [size, setSize] = useState({ w: 1000, h: 700 });
  const [sel, setSel] = useState<string[]>([]);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [ghost, setGhost] = useState<Shape | null>(null); // being drawn
  const [shift, setShift] = useState<{ ids: Set<string>; dx: number; dy: number } | null>(null); // being moved
  const [grow, setGrow] = useState<{ id: string; data: Shape } | null>(null);
  const [lasso, setLasso] = useState<Area | null>(null);
  const [glide, setGlide] = useState(false);
  const space = useRef(false);
  const now = useRef(sync);
  now.current = sync;
  const list = sync.list;
  const byId = (id: string) => now.current.list.find((t) => t.id === id);

  useLayoutEffect(() => {
    const el = box.current!;
    const see = () => setSize({ w: el.clientWidth || 1, h: el.clientHeight || 1 });
    see();
    const o = new ResizeObserver(see);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  /** How big a thing really is (words can be taller than the guess). */
  const areaOf = useCallback((t: { id: string; data: Shape }): Area => {
    const b = boundsOf(t.data), el = ["text", "note", "card", "rect", "oval"].includes(t.data.t) ? world.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(t.id)}"]`) : null;
    return el ? { x: b.x, y: b.y, w: el.offsetWidth, h: el.offsetHeight } : b;
  }, []);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect(), c = vv.current;
    return { x: c.x + (e.clientX - r.left) / c.z, y: c.y + (e.clientY - r.top) / c.z };
  };
  const view = useCallback((): Area => ({ x: vv.current.x, y: vv.current.y, w: (box.current?.clientWidth ?? 1000) / vv.current.z, h: (box.current?.clientHeight ?? 700) / vv.current.z }), []);
  const show = useCallback((a: Area) => {
    const W = box.current?.clientWidth ?? 1000, H = box.current?.clientHeight ?? 700, z = Math.min(1, Math.max(0.2, Math.min((W - 120) / a.w, (H - 250) / a.h)));
    setGlide(true);
    window.setTimeout(() => setGlide(false), 420);
    setV({ z, x: a.x + a.w / 2 - W / z / 2, y: a.y + a.h / 2 - (H - 30) / z / 2 });
  }, []);
  useImperativeHandle(ref, () => ({
    view,
    show,
    boxes: () => now.current.list.map(areaOf),
    place: (w, h) => {
      // near the middle of what I'm looking at, and on nothing
      const a = view(), taken = now.current.list.map(areaOf), cx = a.x + (a.w - w) / 2, cy = a.y + (a.h - h) / 2 - 20;
      for (let r = 0; r < 40; r++)
        for (const [dx, dy] of r ? [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]] : [[0, 0]]) {
          const p = { x: Math.round(cx + dx * 60), y: Math.round(cy + dy * 50) };
          if (!taken.some((t) => over({ ...p, w, h }, t, 16))) return p;
        }
      return { x: cx, y: cy };
    },
  }), [areaOf, view, show]);

  // Milo is showing something: keep it in sight, unless I'm busy on the screen myself
  const touched = useRef(0);
  const step = sync.playing?.id;
  useEffect(() => {
    const t = now.current.playing;
    if (!t || Date.now() - touched.current < 4000) return;
    const a = areaOf(t), c = vv.current, W = size.w / c.z, H = size.h / c.z, m = { l: 120 / c.z, t: 90 / c.z, r: 40 / c.z, b: 170 / c.z };
    if (a.w > W - m.l - m.r || a.h > H - m.t - m.b) return show(a);
    // too small to read from here: closer, on all he has shown so far
    if (c.z < 0.75) return show(around(now.current.list.filter((o) => o.id.startsWith(t.id.replace(/[^-]*$/, ""))).map(areaOf)) ?? a);
    const x = Math.max(a.x + a.w + m.r - W, Math.min(c.x, a.x - m.l)), y = Math.max(a.y + a.h + m.b - H, Math.min(c.y, a.y - m.t));
    if (Math.abs(x - c.x) + Math.abs(y - c.y) < 2) return;
    setGlide(true);
    window.setTimeout(() => setGlide(false), 420);
    setV({ ...c, x, y });
  }, [step]);

  // the first look: what is there already, all of it
  const looked = useRef(false);
  useEffect(() => {
    if (looked.current || !sync.ready) return;
    looked.current = true;
    const a = around(list.map(areaOf));
    if (a) show(a);
  }, [sync.ready]);

  const zoom = (k: number, cx = size.w / 2, cy = size.h / 2) =>
    setV((c) => {
      const z = Math.min(3, Math.max(0.15, c.z * k));
      return { z, x: c.x + cx / c.z - cx / z, y: c.y + cy / c.z - cy / z };
    });
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      const inner = (e.target as Element).closest<HTMLElement>("[data-scroll]");
      if (inner && !e.ctrlKey && !e.metaKey && inner.scrollHeight > inner.clientHeight + 1) return; // (a long note scrolls by itself)
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setV((c) => ({ ...c, x: c.x + (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) / c.z, y: c.y + (e.shiftKey && !e.deltaX ? 0 : e.deltaY) / c.z }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const erase = (ids: string[]) => {
    const out: Change[] = [];
    for (const id of ids) {
      const t = byId(id);
      if (t?.data.t === "card") onEraseCard(t.data.item);
      else if (t) out.push({ id, before: t.data, after: null });
    }
    sync.change(out);
    setSel([]);
  };
  const begin = (id: string, data: Shape, was: Shape | null) => (setSel([]), setEdit({ id, data, was }));
  const done = () => {
    if (!edit) return;
    const e = edit;
    setEdit(null);
    const words = "text" in e.data ? (e.data.text ?? "").trim() : "x", empty = !words && (e.data.t === "text" || (e.data.t === "note" && !e.was));
    if (empty) return e.was ? sync.change([{ id: e.id, before: e.was, after: null }]) : undefined;
    if (JSON.stringify(e.was) !== JSON.stringify(e.data)) sync.change([{ id: e.id, before: e.was, after: e.data }]);
  };
  const doneRef = useRef(done);
  doneRef.current = done;

  // ---------- the mouse, pen or trackpad ----------
  const top = (x: number, y: number, inked = true) => [...now.current.list].reverse().find((t) => (inked || t.data.t !== "ink") && hits(t.data, x, y, 5 / vv.current.z, t.data.t === "ink" ? undefined : areaOf(t)));
  const drag = useRef<((e: PointerEvent, end: boolean) => void) | null>(null);
  const hold = (f: (e: PointerEvent, end: boolean) => void) => {
    drag.current = f;
    const move = (e: PointerEvent) => f(e, false);
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      drag.current = null;
      f(e, true);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const moveThem = (ids: string[], e: { clientX: number; clientY: number }) => {
    const from = at(e), set = new Set(ids);
    hold((m, end) => {
      const p = at(m), dx = p.x - from.x, dy = p.y - from.y;
      if (!end) return setShift({ ids: set, dx, dy });
      setShift(null);
      if (Math.hypot(dx, dy) * vv.current.z < 3) return;
      now.current.change(ids.flatMap((id) => {
        const t = byId(id);
        return t ? [{ id, before: t.data, after: moved(t.data, dx, dy) }] : [];
      }));
    });
  };
  const down = (e: Point<HTMLDivElement>) => {
    if ((e.target as Element).closest("[data-live]")) return; // a card's own buttons, a bar, the words being written
    if (edit) return void done();
    if (drag.current) return;
    const p = at(e), k = pick.kind;
    if (document.activeElement instanceof HTMLElement && TYPING(document.activeElement)) document.activeElement.blur();
    if (e.button === 1 || space.current || (k === "move" && e.button === 0 && !e.shiftKey && !top(p.x, p.y))) {
      setSel([]);
      let [x, y] = [e.clientX, e.clientY];
      return hold((m) => (setV((c) => ({ ...c, x: c.x - (m.clientX - x) / c.z, y: c.y - (m.clientY - y) / c.z })), ([x, y] = [m.clientX, m.clientY])));
    }
    if (e.button !== 0) return;
    if (k === "move") {
      const t = top(p.x, p.y);
      if (!t) {
        const s = p;
        return hold((m, end) => {
          const q = at(m), a = { x: Math.min(s.x, q.x), y: Math.min(s.y, q.y), w: Math.abs(q.x - s.x), h: Math.abs(q.y - s.y) };
          setLasso(end ? null : a);
          if (end) setSel(now.current.list.filter((x) => over(areaOf(x), a)).map((x) => x.id));
        });
      }
      const ids = e.shiftKey ? (sel.includes(t.id) ? sel.filter((x) => x !== t.id) : [...sel, t.id]) : sel.includes(t.id) ? sel : [t.id];
      setSel(ids);
      return moveThem(ids, e);
    }
    if (k === "eraser") {
      const gone = new Map<string, Shape>();
      let last = p;
      const rub = (q: { x: number; y: number }) => {
        const n = Math.max(1, Math.ceil((Math.hypot(q.x - last.x, q.y - last.y) * vv.current.z) / 6));
        for (let i = 1; i <= n; i++) {
          const x = last.x + ((q.x - last.x) * i) / n, y = last.y + ((q.y - last.y) * i) / n;
          for (const t of now.current.list) if (!gone.has(t.id) && t.data.t !== "card" && hits(t.data, x, y, 7 / vv.current.z, t.data.t === "ink" ? undefined : areaOf(t))) gone.set(t.id, t.data);
        }
        last = q;
        setGoing(new Set(gone.keys()));
      };
      rub(p);
      return hold((m, end) => {
        rub(at(m));
        if (end) (setGoing(new Set()), now.current.change([...gone].map(([id, before]) => ({ id, before, after: null }))));
      });
    }
    if (k === "text") return (e.preventDefault(), setPick({ ...pick, kind: "move" }), begin(newId(), { t: "text", x: p.x, y: p.y - 14, w: 320, c: pick.color, s: 22, text: "" }, null));
    if (k === "note") return (e.preventDefault(), setPick({ ...pick, kind: "move" }), begin(newId(), { t: "note", x: p.x - 100, y: p.y - 60, w: 200, h: 140, c: pick.color || 2, text: "" }, null));
    let id = newId();
    if (k === "pen" || k === "marker" || k === "highlighter") {
      let pts: [number, number][] = [[0, 0]], from = p;
      const w = WIDE[k] / Math.min(1.5, Math.max(0.5, vv.current.z));
      const make = (): Shape => ({ t: "ink", tool: k, x: from.x, y: from.y, c: pick.color, w: Math.round(w * 10) / 10, p: thin(pts, 1.2 / vv.current.z) });
      let sent = Date.now();
      setGhost(make());
      return hold((m, end) => {
        const all = m.getCoalescedEvents?.() ?? [];
        for (const q of all.length ? all : [m]) {
          const a = at(q);
          pts.push([a.x - from.x, a.y - from.y]);
        }
        const s = make();
        if (!end && s.t === "ink" && s.p.length > 12_000) {
          // a very long line (shading): this much is put down, and it goes on as a new one
          now.current.change([{ id, before: null, after: s }]);
          const [x, y] = pts[pts.length - 1];
          (from = { x: from.x + x, y: from.y + y }), (pts = [[0, 0]]), (id = newId()), (sent = Date.now());
          return setGhost(make());
        }
        if (end) (setGhost(null), now.current.change([{ id, before: null, after: s }]));
        else {
          setGhost(s);
          if (Date.now() - sent > 600) ((sent = Date.now()), now.current.live(id, s)); // the other one sees it while it's drawn
        }
      });
    }
    const make = (q: { x: number; y: number }): Shape =>
      k === "line" || k === "arrow"
        ? { t: k, x: p.x, y: p.y, x2: q.x, y2: q.y, c: pick.color, text: "" }
        : { t: k === "oval" ? "oval" : "rect", x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.max(12, Math.abs(q.x - p.x)), h: Math.max(12, Math.abs(q.y - p.y)), c: pick.color, text: "" };
    hold((m, end) => {
      const q = at(m), tiny = Math.hypot(q.x - p.x, q.y - p.y) * vv.current.z < 6;
      if (!end) return setGhost(make(q));
      setGhost(null);
      now.current.change([{ id, before: null, after: make(tiny ? { x: p.x + 180, y: p.y + (k === "line" || k === "arrow" ? 0 : 110) } : q) }]); // (one click is enough too)
      setPick({ ...pick, kind: "move" });
      setSel([id]);
    });
  };
  const [going, setGoing] = useState<Set<string>>(new Set()); // under the eraser
  const twice = (e: React.MouseEvent) => {
    if ((e.target as Element).closest("[data-live]") || pick.kind !== "move") return;
    const p = at(e), t = top(p.x, p.y, false);
    if (t && "text" in t.data && t.data.t !== "doc") begin(t.id, t.data, t.data);
    else if (!t) begin(newId(), { t: "text", x: p.x, y: p.y - 14, w: 320, c: pick.color, s: 22, text: "" }, null);
  };
  const resize = (t: Thing, e: Point) => {
    e.stopPropagation();
    const from = at(e), a = areaOf(t), s = t.data;
    const make = (p: { x: number; y: number }): Shape => {
      const w = Math.max(40, a.w + p.x - from.x), h = Math.max(30, a.h + p.y - from.y);
      if (s.t === "img") return { ...s, w, h: Math.round((w * s.h) / s.w) };
      if (s.t === "line" || s.t === "arrow") return { ...s, x2: s.x2 + p.x - from.x, y2: s.y2 + p.y - from.y };
      return "h" in s ? { ...s, w, h } : ({ ...s, w } as Shape);
    };
    hold((m, end) => {
      const after = make(at(m));
      setGrow(end ? null : { id: t.id, data: after });
      if (end) now.current.change([{ id: t.id, before: s, after }]);
    });
  };

  // ---------- the keyboard ----------
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.key === " " && !TYPING(e.target)) return void ((space.current = e.type === "keydown"), !(e.target as Element).closest("button") && e.preventDefault());
    if (e.type !== "keydown" || TYPING(e.target)) return;
    const cmd = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (cmd && k === "z") return void (e.preventDefault(), e.shiftKey ? sync.redo() : sync.undo());
    if (cmd && k === "a" && list.length) return void (e.preventDefault(), setPick({ ...pick, kind: "move" }), setSel(list.map((t) => t.id)));
    if (cmd && k === "d" && sel.length) return void (e.preventDefault(), copy());
    if (cmd || e.altKey) return;
    if ((e.key === "Backspace" || e.key === "Delete") && sel.length) return void (e.preventDefault(), erase(sel));
    if (e.key === "Escape") return void (sel.length ? setSel([]) : setPick({ ...pick, kind: "move" }));
    if (e.key.startsWith("Arrow") && !(e.target as Element).closest?.("button, [role=log]")) {
      e.preventDefault();
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
      if (sel.length) sync.change(sel.flatMap((id) => (byId(id) ? [{ id, before: byId(id)!.data, after: moved(byId(id)!.data, dx * 10, dy * 10) }] : [])));
      else setV((c) => ({ ...c, x: c.x + (dx * 80) / c.z, y: c.y + (dy * 80) / c.z }));
      return;
    }
    const to = ({ v: "move", p: "pen", m: "marker", h: "highlighter", e: "eraser", t: "text", n: "note", r: "rect", o: "oval", l: "line", a: "arrow" } as Record<string, ToolKind>)[k];
    if (to && !(e.target as Element).closest?.("button")) setPick({ ...pick, kind: to });
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", f);
    window.addEventListener("keyup", f);
    const left = () => void (space.current = false); // (the keyup went to another window)
    window.addEventListener("blur", left);
    return () => (window.removeEventListener("blur", left), window.removeEventListener("keydown", f), window.removeEventListener("keyup", f), doneRef.current());
  }, []);
  const copy = () => {
    const c = sel.flatMap((id): Change[] => {
      const t = byId(id);
      return t && t.data.t !== "card" ? [{ id: newId(), before: null, after: moved(t.data, 24, 24) }] : [];
    });
    sync.change(c);
    setSel(c.map((x) => x.id));
  };

  // ---------- what is on it ----------
  const shown = useMemo(() => list.filter((t) => t.id !== edit?.id).map((t) => {
    const d = grow?.id === t.id ? grow.data : shift?.ids.has(t.id) ? moved(t.data, shift.dx, shift.dy) : t.data;
    return d === t.data ? t : { ...t, data: d };
  }), [list, edit?.id, shift, grow]);
  const one = (t: { id: string; data: Shape; who?: string }, fresh = false): ReactNode => {
    const s = t.data, c = COLORS["c" in s ? s.c : 0], place = { left: s.x, top: s.y } as React.CSSProperties;
    const cls = `bb-t bb-${s.t}${going.has(t.id) ? " going" : ""}${fresh ? " fresh" : ""}`;
    switch (s.t) {
      case "text":
        return <div key={t.id} data-id={t.id} className={cls} style={{ ...place, width: s.w, color: c, fontSize: s.s }}><MathText text={s.text} /></div>;
      case "note":
        return <div key={t.id} data-id={t.id} className={cls} style={{ ...place, width: s.w, minHeight: s.h, background: c }}><MathText text={s.text} /></div>;
      case "rect":
      case "oval":
        return <div key={t.id} data-id={t.id} className={cls} style={{ ...place, width: s.w, minHeight: s.h, borderColor: c, background: s.text ? `color-mix(in srgb, ${c} 14%, #15111e)` : undefined }}>{s.text && <MathText text={s.text} />}</div>;
      case "img":
        return <img key={t.id} className={cls} style={{ ...place, width: s.w, height: s.h }} src={s.src} alt={t.who === "friend" ? `A picture ${friend || "your friend"} put up` : "A picture you put up"} draggable={false} />;
      case "doc":
        return (
          <div key={t.id} className={cls} style={{ ...place, width: s.w, height: s.h }}>
            <b>{s.title}</b>
            <div data-scroll>{isTable(s.text) ? <Rich text={s.text} onLink={() => {}} /> : <MathText text={s.text} />}</div>
          </div>
        );
      case "plot": {
        const l = plotLines(s), f = (n: number) => String(Math.round(n * 100) / 100);
        return (
          <div key={t.id} className={cls} style={{ ...place, width: s.w, height: s.h }}>
            <b>{s.title}</b>
            <svg width={s.w} height={s.h} role="img" aria-label={`Graph. ${s.title}. ${s.xl} by ${s.yl}`}>
              <path d={`M46,40 V${s.h - 40} H${s.w - 20}`} fill="none" stroke="#6d6385" strokeWidth="1.5" />
              {l.map((x, i) => <path key={i} d={x.d} fill="none" stroke={COLORS[(i + 1) % 6]} strokeWidth="2.5" strokeLinejoin="round" />)}
              {l.map((x, i) => <text key={i} x={Math.min(x.at[0], s.w - 60)} y={x.at[1] - 8} fill={COLORS[(i + 1) % 6]} textAnchor="end">{x.label}</text>)}
              <text x={46} y={s.h - 22}>{f(l.x![0])}</text><text x={s.w - 20} y={s.h - 22} textAnchor="end">{f(l.x![1])}</text>
              <text x={40} y={s.h - 42} textAnchor="end">{f(l.y![0])}</text><text x={40} y={52} textAnchor="end">{f(l.y![1])}</text>
              <text x={(s.w + 26) / 2} y={s.h - 6} textAnchor="middle">{s.xl}</text>
              <text transform={`translate(12 ${s.h / 2}) rotate(-90)`} textAnchor="middle">{s.yl}</text>
            </svg>
          </div>
        );
      }
      case "card": {
        const inside = card(s.item);
        return inside && (
          <section key={t.id} data-id={t.id} className={cls} style={{ ...place, width: s.w, pointerEvents: ["pen", "marker", "highlighter"].includes(pick.kind) ? "none" : undefined }}>
            <div className="bb-grip" title="Drag to move" onPointerDown={(e) => (e.stopPropagation(), e.preventDefault(), setSel([]), moveThem([t.id], e))} aria-hidden="true" data-live />
            <div data-live>{inside}</div>
          </section>
        );
      }
    }
    return null;
  };
  const strokes = (t: { id: string; data: Shape }) => {
    const s = t.data;
    if (s.t === "ink") return <path key={t.id} d={inkPath(s.p)} transform={`translate(${s.x} ${s.y})`} stroke={COLORS[s.c]} strokeWidth={s.w} opacity={going.has(t.id) ? 0.2 : s.tool === "highlighter" ? 0.35 : 1} />;
    if (s.t !== "line" && s.t !== "arrow") return null;
    const r = (Math.atan2(s.y2 - s.y, s.x2 - s.x) * 180) / Math.PI;
    return (
      <g key={t.id} stroke={COLORS[s.c]} strokeWidth="2.5" opacity={going.has(t.id) ? 0.2 : 1}>
        <path d={`M${s.x},${s.y} L${s.x2},${s.y2}`} />
        {s.t === "arrow" && <path d="M-12,-7 L0,0 L-12,7" transform={`translate(${s.x2} ${s.y2}) rotate(${r})`} />}
        {s.text && <text x={(s.x + s.x2) / 2} y={(s.y + s.y2) / 2 - 8} textAnchor="middle" fill={COLORS[s.c]} stroke="none">{s.text}</text>}
      </g>
    );
  };
  const chosen = shown.filter((t) => sel.includes(t.id)), frame = chosen.length ? around(chosen.map((t) => ({ ...areaOf(t), ...(shift || grow ? { x: boundsOf(t.data).x, y: boundsOf(t.data).y, ...(grow ? { w: boundsOf(t.data).w, h: boundsOf(t.data).h } : {}) } : {}) }))) : null;
  const only = chosen.length === 1 ? chosen[0] : null;
  const paint = (c: number) => sync.change(chosen.flatMap((t) => ("c" in t.data ? [{ id: t.id, before: t.data, after: { ...t.data, c } }] : [])));
  const bigger = (k: number) => only?.data.t === "text" && sync.change([{ id: only.id, before: only.data, after: { ...only.data, s: Math.round(Math.min(96, Math.max(12, only.data.s * k))), w: Math.round(only.data.w * k) } }]);
  const p = sync.playing, pa = p && areaOf(p);
  const seen = view();
  const [areas, setAreas] = useState<Area[]>([]); // measured once per change, not on every move of the mouse
  useLayoutEffect(() => setAreas(list.map(areaOf)), [list]);
  const all = around(areas), lostAll = all && !areas.some((a) => over(a, seen));

  // Milo stands left of what he's showing, or right of it when he'd be standing on something there
  const beside = (a: Area) => {
    const free = (x: number) => !list.some((t) => t.id !== p?.id && over({ x, y: a.y - 30, w: 96, h: 92 }, areaOf(t), 0));
    return free(a.x - 96) || !free(a.x + a.w + 6) ? a.x - 96 : a.x + a.w + 6;
  };
  const dots = 32 * v.z * 2 ** Math.max(0, Math.ceil(Math.log2(24 / (32 * v.z)))); // zoomed out: fewer dots, not a gray haze
  return (
    <div
      ref={box}
      onPointerDownCapture={() => void (touched.current = Date.now())}
      onWheelCapture={() => void (touched.current = Date.now())}
      className="bb"
      data-tool={pick.kind}
      role="group"
      aria-label="Your open screen. Both of you can draw and write on it."
      tabIndex={-1}
      style={{ backgroundPosition: `${-v.x * v.z}px ${-v.y * v.z}px`, backgroundSize: `${dots}px ${dots}px` }}
      onPointerDown={down}
      onPointerMove={(e) => friend && sync.point(at(e).x, at(e).y)}
      onDoubleClick={twice}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files], at(e));
      }}
    >
      <div ref={world} className={`bb-world${glide ? " glide" : ""}`} style={{ transform: `scale(${v.z}) translate(${-v.x}px, ${-v.y}px)` }}>
        {shown.map((t) => one(t, t.who === "milo" && sync.playing?.m?.batch === t.m?.batch && !!t.m))}
        {ghost && one({ id: "ghost", data: ghost })}
        <svg className="bb-ink" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
          {shown.map(strokes)}
          {ghost && strokes({ id: "ghost", data: ghost })}
        </svg>
        {edit && "text" in edit.data && (
          <textarea
            data-live
            autoFocus
            className={`bb-edit bb-${edit.data.t}`}
            aria-label="Write here"
            value={edit.data.text}
            maxLength={edit.data.t === "text" ? 6000 : edit.data.t === "note" ? 3000 : edit.data.t === "line" || edit.data.t === "arrow" ? 200 : 900}
            placeholder={edit.data.t === "note" ? "Write a note" : "Write"}
            style={{ left: edit.data.x, top: edit.data.y, width: "w" in edit.data ? edit.data.w : 160, minHeight: "h" in edit.data ? edit.data.h : undefined, ...(edit.data.t === "note" ? { background: COLORS[edit.data.c] } : { color: edit.data.t === "text" && "c" in edit.data ? COLORS[edit.data.c] : undefined }), fontSize: edit.data.t === "text" ? edit.data.s : edit.data.t === "note" ? 17 : 16 }}
            onChange={(e) => setEdit({ ...edit, data: { ...edit.data, text: e.target.value } as Shape })}
            onBlur={done}
            onKeyDown={(e) => (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) && (e.preventDefault(), e.stopPropagation(), done())}
          />
        )}
        {frame && !edit && <div className="bb-frame" style={{ left: frame.x - 6, top: frame.y - 6, width: frame.w + 12, height: frame.h + 12, borderWidth: 1.5 / v.z }} />}
        {only && frame && !["ink", "card"].includes(only.data.t) && !shift && !edit && <div data-live className="bb-size" title="Drag to resize" style={{ left: ("x2" in only.data ? only.data.x2 : frame.x + frame.w) - 8 / v.z + 6, top: ("y2" in only.data ? only.data.y2 : frame.y + frame.h) - 8 / v.z + 6, width: 16 / v.z, height: 16 / v.z }} onPointerDown={(e) => resize(byId(only.id) ?? only, e)} />}
        {lasso && <div className="bb-lasso" style={{ left: lasso.x, top: lasso.y, width: lasso.w, height: lasso.h }} />}
        {p && pa && (
          <div className="bb-milo" style={{ left: beside(pa), top: pa.y - 30 }} data-a={p.m?.a ?? 0}>
            <MiloFigure moment="offering" w={96} h={74} unit={26} />
            <small>{milos[p.m?.a ?? 0]}</small>
          </div>
        )}
        {sync.friendAt && friend && (
          <div className="bb-ptr" style={{ left: sync.friendAt.x, top: sync.friendAt.y, transform: `scale(${1 / v.z})` }} aria-hidden="true">
            <svg width="20" height="22" viewBox="0 0 20 22"><path d="M2 1l15 12-7 1-4 7z" fill="#ff9ac0" stroke="#15111e" strokeWidth="1.5" /></svg>
            <b>{friend}</b>
          </div>
        )}
      </div>
      {frame && !shift && !grow && !edit && (
        <div className="bb-bar" data-live style={{ left: Math.max(8, Math.min(size.w - 330, (frame.x - v.x) * v.z)), top: Math.max(70, (frame.y - v.y) * v.z - 58) }}>
          {chosen.some((t) => "c" in t.data) && COLORS.map((c, i) => <button key={c} className="bb-dot" aria-label={COLOR_NAMES[i]} aria-pressed={!!only && "c" in only.data && only.data.c === i} style={{ background: c }} onClick={() => paint(i)} />)}
          {only?.data.t === "text" && <><button aria-label="Smaller words" onClick={() => bigger(0.8)}>A−</button><button aria-label="Bigger words" onClick={() => bigger(1.25)}>A+</button></>}
          {only && "text" in only.data && only.data.t !== "doc" && <button onClick={() => begin(only.id, only.data, only.data)}>Write</button>}
          {chosen.some((t) => t.data.t !== "card") && <button onClick={copy}>Copy</button>}
          <button onClick={() => erase(sel)}>Erase</button>
        </div>
      )}
      <div className="bb-zoom" data-live>
        <button aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}>−</button>
        <button title="Show everything" aria-label={`${Math.round(v.z * 100)} percent. Show everything`} onClick={() => (all ? show(all) : setV({ x: 0, y: 0, z: 1 }))}>{Math.round(v.z * 100)}%</button>
        <button aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
      </div>
      {sync.coming ? <button className="bb-all" data-live onClick={sync.showAll}>Show it all now</button> : lostAll && !ghost && !edit ? <button className="bb-all" data-live onClick={() => show(all!)}>Back to what you made</button> : null}
    </div>
  );
});
