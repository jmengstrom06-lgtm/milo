// A thing the screens watch: it is changed here, and every screen that uses it draws again.
import { useSyncExternalStore } from "react";
export type Box<T> = { get: () => T; set: (v: T | ((was: T) => T)) => void; use: () => T; /** a part of it, by name: the same object until the whole changes */ part: <P>(key: string, of: (v: T) => P) => P; on: (f: () => void) => () => void };
export function box<T>(first: T, same: (a: T, b: T) => boolean = Object.is): Box<T> {
  let v = first, parts = new Map<string, unknown>();
  const subs = new Set<() => void>(), on = (f: () => void) => (subs.add(f), () => void subs.delete(f)), get = () => v;
  const pick = <P,>(key: string, of: (v: T) => P): P => (parts.has(key) || parts.set(key, of(v)), parts.get(key) as P);
  return {
    get, on,
    set: (n) => {
      const next = typeof n === "function" ? (n as (was: T) => T)(v) : n;
      if (same(next, v)) return;
      v = next;
      parts = new Map();
      for (const f of [...subs]) f();
    },
    use: () => useSyncExternalStore(on, get, get),
    part: (key, of) => useSyncExternalStore(on, () => pick(key, of), () => pick(key, of)),
  };
}
/** Is it the same, said as JSON? */
export const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
