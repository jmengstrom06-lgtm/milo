// The open screen, kept the same on both sides: what I do shows here at once and goes out with the next look; what the other
// one (or Milo) did comes back with it. The last change to a thing wins.
import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardThing } from "../../../main/friends";
import type { MiloMark, Shape } from "../../../main/roomBoard";

type Milo = Window["milo"];
export type Thing = { id: string; who: "me" | "friend" | "milo"; data: Shape; m?: MiloMark };
export type Change = { id: string; before: Shape | null; after: Shape | null };
export type Marks = Extract<Shape, { t: "marks" }>;
export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const FAST = 700, SLOW = 2200, HIDDEN = 12_000, AWAKE = 20_000, BYTES = 900_000, GAP = 90_000;
/** How long between the things Milo puts up, so he can be followed. */
export const STEP_MS = 1500;
/** Same thing, only somewhere else or another size or color: whoever made it still made it. */
const sameWords = (a: Shape, b: Shape) => {
  const core = (s: Shape) => JSON.stringify({ ...s, x: 0, y: 0, x2: 0, y2: 0, w: 0, h: 0, c: 0 });
  return core(a) === core(b);
};

/** The other side of the hook, without React, so it can be tested. */
export class BoardStore {
  things = new Map<string, Thing>();
  dirty = new Map<string, Shape | null>();
  since = 0;
  first = true;
  /** when each of Milo's things may be seen: they come up one after another */
  due = new Map<string, number>();
  ptr: { x: number; y: number; at: number } | null = null;
  /** when a trip last worked. After a long gap (the Mac slept) everything is asked for again: what was erased meanwhile isn't told twice. */
  private met = 0;
  private again: Set<string> | null = null;
  going: Promise<{ why: string; code: string; changed: boolean; more: boolean }> | null = null;
  open = false;
  constructor(private meet: (since: number, shapes: { id: string; data: Shape | null }[]) => Promise<{ ok: true; things: BoardThing[]; rev: number; more: boolean; /** mine that can't go up */ refused?: string[]; say?: string } | { ok: false; code: string; text: string }>, private now: () => number = Date.now) {}
  set(id: string, data: Shape | null) {
    const had = this.things.get(id);
    if (data) this.things.set(id, had && sameWords(had.data, data) ? { ...had, data } : { id, who: "me", data });
    else this.things.delete(id);
    this.dirty.set(id, data);
  }
  /** One trip: mine out, theirs in. "" when fine, else why not. `changed`: something is different on the screen. */
  look() {
    return (this.going ??= this.trip().finally(() => (this.going = null)));
  }
  private async trip(): Promise<{ why: string; code: string; changed: boolean; more: boolean }> {
    if (this.met && this.now() - this.met > GAP) (this.since = 0), (this.again = new Set());
    const out: { id: string; data: Shape | null }[] = [];
    let size = 0;
    for (const [id, data] of this.dirty) {
      const n = data ? JSON.stringify(data).length : 10;
      if (out.length && (out.length >= 50 || size + n > BYTES)) break;
      (size += n), out.push({ id, data });
    }
    const r = await this.meet(this.since, out);
    if (!r.ok) {
      if (["screen_full", "bad_shapes", "bad_text", "failed"].includes(r.code) && out.length && r.code !== "failed") {
        for (const x of out) if (this.dirty.get(x.id) === x.data) (this.dirty.delete(x.id), this.things.delete(x.id)); // it can't go up: not left here as if it had
        this.since = 0; // (and what was there before comes back)
        return { why: r.text, code: r.code, changed: true, more: true };
      }
      return { why: r.text, code: r.code, changed: false, more: false };
    }
    for (const x of out) if (this.dirty.get(x.id) === x.data) this.dirty.delete(x.id);
    for (const id of r.refused ?? []) if (!this.dirty.has(id)) this.things.delete(id);
    this.met = this.now();
    let changed = false;
    for (const t of r.things) {
      this.again?.add(t.id);
      if (this.dirty.has(t.id)) continue; // I changed it again since: mine goes out next
      if (t.data?.t === "ptr") {
        if (t.who === "friend") (this.ptr = this.first ? null : { x: t.data.x, y: t.data.y, at: this.now() }), (changed = true);
        continue;
      }
      changed = true;
      if (!t.data) {
        this.things.delete(t.id);
        continue;
      }
      if (t.who === "milo" && t.m && !this.first && !this.things.has(t.id)) this.due.set(t.id, this.now() + t.m.n * STEP_MS);
      this.things.set(t.id, { id: t.id, who: t.who, data: t.data, ...(t.m ? { m: t.m } : {}) });
    }
    this.since = r.rev;
    if (!r.more) {
      this.first = false;
      if (this.again) for (const id of [...this.things.keys()]) if (!this.again.has(id) && !this.dirty.has(id)) (this.things.delete(id), (changed = true));
      this.again = null;
    }
    return { why: r.say ?? "", code: r.say ? "bad_shapes" : "", changed: changed || out.length > 0, more: r.more || this.dirty.size > 0 };
  }
  /** What can be seen now, and what Milo is about to put up. */
  seen(at = this.now()): { list: Thing[]; next: number; playing: Thing | null; marks: Map<string, Marks> } {
    let next = 0, playing: Thing | null = null, last = 0;
    const marks = new Map<string, Marks>();
    const list = [...this.things.values()].filter((t) => {
      if (t.data.t === "marks") return t.who === "milo" && marks.set(t.data.item, t.data), false; // (from anyone but Milo it means nothing; the newest counts)
      const d = this.due.get(t.id);
      if (d === undefined) return true;
      if (d > at) return (next = next ? Math.min(next, d) : d), false;
      if (at - d < STEP_MS * 1.6 && d >= last) (last = d), (playing = t);
      return true;
    });
    return { list, next, playing, marks };
  }
}

export type Board = {
  list: Thing[];
  friendAt: { x: number; y: number } | null;
  /** the thing Milo put up last, while he is at it */
  playing: Thing | null;
  coming: boolean;
  showAll: () => void;
  /** one change of mine: it can be undone */
  change: (c: Change[]) => void;
  /** the same change still going on (a stroke being drawn): sent, not remembered */
  live: (id: string, data: Shape) => void;
  /** a card whose thing was taken off: gone, and nothing to undo */
  drop: (id: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  point: (x: number, y: number) => void;
  /** everything of mine is with the other one */
  flush: () => Promise<void>;
  ready: boolean;
  lost: boolean;
  /** what was right in each quiz that is over, by its id */
  marks: Map<string, Marks>;
};
/** Screens left with something that hasn't gone out yet (no wifi, a big picture): kept here, and it goes when it can. */
const stores = new Map<string, BoardStore>();
export const forgetBoard = (room: string) => stores.delete(room);
async function drain(room: string, st: BoardStore) {
  await Promise.resolve(); // (words still in an open box are put down as the screen closes)
  for (let i = 0; i < 40 && st.dirty.size && stores.get(room) === st; i++) {
    const r = await st.look().catch(() => null);
    if (st.open) return;
    if (!r || r.why || r.code) await new Promise((go) => setTimeout(go, 15_000));
  }
  if (!st.dirty.size && !st.open && stores.get(room) === st) stores.delete(room);
}
export function useBoard(M: Milo, room: string, open: boolean, onWhy: (t: string) => void): Board {
  const store = useRef<BoardStore | null>(null);
  store.current ??= stores.get(room) ?? new BoardStore((since, shapes) => M.friends<{ things: BoardThing[]; rev: number; more: boolean; refused?: string[]; say?: string }>({ do: "board", room, since, shapes }).catch(() => ({ ok: false as const, code: "offline", text: "" })));
  const st = store.current;
  const [, setN] = useState(0);
  const draw = useCallback(() => setN((n) => n + 1), []);
  const [lost, setLost] = useState(false);
  const [ready, setReady] = useState(false);
  const past = useRef<Change[][]>([]), future = useRef<Change[][]>([]);
  const awake = useRef(0), timer = useRef(0), going = useRef<Promise<void> | null>(null), over = useRef(false);
  const pointed = useRef<{ x: number; y: number } | null>(null);
  const start = useRef<() => void>(() => {});
  const why = useRef(onWhy);
  why.current = onWhy;

  const trip = useCallback((): Promise<void> => {
    going.current ??= (async () => {
      if (pointed.current) (st.dirty.set("ptr-me", { t: "ptr", ...pointed.current }), (pointed.current = null));
      const r = await st.look();
      going.current = null;
      if (over.current) return;
      setLost(!!r.why && !["screen_full", "bad_shapes", "bad_text"].includes(r.code));
      if (r.why && ["screen_full", "bad_shapes", "bad_text"].includes(r.code)) why.current(r.why);
      if (!st.first) setReady(true); // (all of it is here, not just the first page)
      if (r.changed) (awake.current = Date.now()), draw();
      if (r.more && !r.why) void trip();
    })();
    return going.current;
  }, [st, draw]);
  useEffect(() => {
    if (!open) return;
    over.current = false;
    st.open = true;
    st.first = true; // (what came up while I was away doesn't play for me now)
    stores.set(room, st);
    // one trip after another: quick while someone is doing something, slower when it's quiet
    const run = () => {
      window.clearTimeout(timer.current);
      void trip().finally(() => {
        window.clearTimeout(timer.current);
        if (!over.current) timer.current = window.setTimeout(run, document.hidden ? HIDDEN : Date.now() - awake.current < AWAKE ? FAST : SLOW);
      });
    };
    start.current = run;
    run();
    const back = () => !document.hidden && run();
    document.addEventListener("visibilitychange", back);
    return () => {
      over.current = true;
      window.clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", back);
      st.open = false;
      st.dirty.set("ptr-me", null); // the last things go out, and my pointer goes away
      void drain(room, st);
    };
  }, [open, trip, st, room]);
  const wake = () => {
    const slept = Date.now() - awake.current > AWAKE;
    awake.current = Date.now();
    if (slept && !over.current) (window.clearTimeout(timer.current), (timer.current = window.setTimeout(() => start.current(), 150)));
  };
  const { list, next, playing, marks } = st.seen();
  useEffect(() => {
    if (!next && !playing) return;
    const t = window.setTimeout(draw, next ? Math.max(30, next - Date.now()) : STEP_MS);
    return () => window.clearTimeout(t);
  });
  const put = (c: Change[], to: "before" | "after") => {
    for (const x of c) st.set(x.id, x[to]);
    wake();
    draw();
  };
  return {
    list,
    friendAt: st.ptr && Date.now() - st.ptr.at < 15_000 ? st.ptr : null,
    playing,
    coming: !!next,
    showAll: () => (st.due.clear(), draw()),
    change: (c) => {
      if (!c.length) return;
      past.current = [...past.current.slice(-99), c];
      future.current = [];
      put(c, "after");
    },
    drop: (id) => (st.set(id, null), wake(), draw()),
    live: (id, data) => (st.set(id, data), wake()),
    undo: () => {
      const c = past.current.pop();
      if (c) (future.current.push(c), put(c, "before"));
    },
    redo: () => {
      const c = future.current.pop();
      if (c) (past.current.push(c), put(c, "after"));
    },
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    point: (x, y) => {
      pointed.current = { x: Math.round(x), y: Math.round(y) };
    },
    flush: async () => {
      for (let i = 0; i < 8 && st.dirty.size; i++) await trip();
    },
    ready,
    lost,
    marks,
  };
}
