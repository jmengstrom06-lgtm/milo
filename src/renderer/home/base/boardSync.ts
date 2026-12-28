// The open screen, kept the same on both sides: what I do shows here at once and goes out with the next look; what the other
// one (or Milo) did comes back with it. The last change to a thing wins.
import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardThing } from "../../../main/friends";
import type { MiloMark, Shape } from "../../../main/roomBoard";

type Milo = Window["milo"];
export type Thing = { id: string; who: "me" | "friend" | "milo"; data: Shape; m?: MiloMark };
export type Change = { id: string; before: Shape | null; after: Shape | null };
export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const FAST = 700, SLOW = 2200, HIDDEN = 12_000, AWAKE = 20_000, BYTES = 900_000;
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
  constructor(private meet: (since: number, shapes: { id: string; data: Shape | null }[]) => Promise<{ ok: true; things: BoardThing[]; rev: number; more: boolean } | { ok: false; code: string; text: string }>, private now: () => number = Date.now) {}
  set(id: string, data: Shape | null) {
    const had = this.things.get(id);
    if (data) this.things.set(id, had && sameWords(had.data, data) ? { ...had, data } : { id, who: "me", data });
    else this.things.delete(id);
    this.dirty.set(id, data);
  }
  /** One trip: mine out, theirs in. "" when fine, else why not. `changed`: something is different on the screen. */
  async look(): Promise<{ why: string; code: string; changed: boolean; more: boolean }> {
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
    let changed = false;
    for (const t of r.things) {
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
    if (!r.more) this.first = false;
    return { why: "", code: "", changed: changed || out.length > 0, more: r.more || this.dirty.size > 0 };
  }
  /** What can be seen now, and what Milo is about to put up. */
  seen(at = this.now()): { list: Thing[]; next: number; playing: Thing | null } {
    let next = 0, playing: Thing | null = null, last = 0;
    const list = [...this.things.values()].filter((t) => {
      const d = this.due.get(t.id);
      if (d === undefined) return true;
      if (d > at) return (next = next ? Math.min(next, d) : d), false;
      if (at - d < STEP_MS * 1.6 && d >= last) (last = d), (playing = t);
      return true;
    });
    return { list, next, playing };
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
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  point: (x: number, y: number) => void;
  /** everything of mine is with the other one */
  flush: () => Promise<void>;
  ready: boolean;
  lost: boolean;
};
export function useBoard(M: Milo, room: string, open: boolean, onWhy: (t: string) => void): Board {
  const store = useRef<BoardStore | null>(null);
  store.current ??= new BoardStore((since, shapes) => M.friends<{ things: BoardThing[]; rev: number; more: boolean }>({ do: "board", room, since, shapes }).catch(() => ({ ok: false as const, code: "offline", text: "" })));
  const st = store.current;
  const [, setN] = useState(0);
  const draw = useCallback(() => setN((n) => n + 1), []);
  const [lost, setLost] = useState(false);
  const [ready, setReady] = useState(false);
  const past = useRef<Change[][]>([]), future = useRef<Change[][]>([]);
  const awake = useRef(0), timer = useRef(0), going = useRef<Promise<void> | null>(null), over = useRef(false);
  const me = useRef(`ptr-${newId()}`), pointed = useRef<{ x: number; y: number } | null>(null);
  const start = useRef<() => void>(() => {});
  const why = useRef(onWhy);
  why.current = onWhy;

  const trip = useCallback((): Promise<void> => {
    going.current ??= (async () => {
      if (pointed.current) (st.dirty.set(me.current, { t: "ptr", ...pointed.current }), (pointed.current = null));
      const r = await st.look();
      going.current = null;
      if (over.current) return;
      setLost(!!r.why && !["screen_full", "bad_shapes", "bad_text"].includes(r.code));
      if (r.why && ["screen_full", "bad_shapes", "bad_text"].includes(r.code)) why.current(r.why);
      if (!r.why) setReady(true);
      if (r.changed) (awake.current = Date.now()), draw();
      if (r.more && !r.why) void trip();
    })();
    return going.current;
  }, [st, draw]);
  useEffect(() => {
    if (!open) return;
    over.current = false;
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
      st.dirty.set(me.current, null);
      void st.look().catch(() => null); // the last things go out, and my pointer goes away
    };
  }, [open, trip, st]);
  const wake = () => {
    const slept = Date.now() - awake.current > AWAKE;
    awake.current = Date.now();
    if (slept && !over.current) (window.clearTimeout(timer.current), (timer.current = window.setTimeout(() => start.current(), 150)));
  };
  const { list, next, playing } = st.seen();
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
  };
}
