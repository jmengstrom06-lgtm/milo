// The student's sign-in and the secret they share with their Mac: in the iPhone's Keychain, only on this phone, never in a backup.
// (In the browser, which is only for building and testing the app: beside the rest.) A long one is cut in pieces, and the new
// pieces are all there before the old ones are let go.
import { native } from "./native";
const PIECE = 1800, NAME = (k: string) => `aevos.${k.replace(/[^A-Za-z0-9._-]/g, "_")}`;
const browser: Storage | undefined = (() => { try { return globalThis.localStorage; } catch { return undefined; } })(); // (the real one: core/store.ts puts another in its place)
const store = () => {
  const s = native.secure;
  if (!s) return { get: (k: string) => browser?.getItem(k) ?? null, set: (k: string, v: string) => browser?.setItem(k, v), cut: (k: string) => browser?.removeItem(k) };
  const o = { keychainAccessible: s.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  return { get: (k: string) => s.getItem(k, o), set: (k: string, v: string) => s.setItem(k, v, o), cut: (k: string) => void s.deleteItemAsync(k, o).catch(() => {}) };
};
// The Keychain can say no: before the phone's first unlock, or in a build without a signature. That is never "there is nothing": what
// couldn't be read is remembered as unread, what couldn't be written is kept in memory and written later (retry), and nothing here throws.
const waits = new Map<string, string | null>(), unread = new Set<string>();
/** (throws when the Keychain does) */
const head = (k: string): { g: number; n: number } | null => { const t = store().get(NAME(k)); try { const h = JSON.parse(t ?? "null") as { g: number; n: number } | null; return h && Number.isInteger(h.n) ? h : null; } catch { return null; } };
function read(k: string): string | null {
  const h = head(k);
  if (!h) return null;
  const l = Array.from({ length: h.n }, (_, i) => store().get(`${NAME(k)}.${h.g}.${i}`));
  return l.includes(null) ? null : l.join("");
}
function write(k: string, v: string | null): void {
  const h = head(k), s = store();
  if (v === null) {
    if (h) s.set(NAME(k), "null"); // (gone at once, also when the rest takes a moment)
  } else {
    const g = (h?.g ?? 0) + 1, n = Math.max(1, Math.ceil(v.length / PIECE));
    for (let i = 0; i < n; i++) s.set(`${NAME(k)}.${g}.${i}`, v.slice(i * PIECE, (i + 1) * PIECE));
    s.set(NAME(k), JSON.stringify({ g, n }));
  }
  if (h) for (let i = 0; i < h.n; i++) s.cut(`${NAME(k)}.${h.g}.${i}`);
}
const put = (k: string, v: string | null) => { try { write(k, v); waits.delete(k); } catch { waits.set(k, v); } unread.delete(k); };
export const secrets = {
  get(k: string): string | null {
    if (waits.has(k)) return waits.get(k)!;
    try { const v = read(k); unread.delete(k); return v; } catch { unread.add(k); return null; }
  },
  set: (k: string, v: string): void => put(k, v),
  cut: (k: string): void => put(k, null),
  /** The Keychain didn't let it be read: nobody knows if it is there. */
  unread: (k: string): boolean => (secrets.get(k), unread.has(k)),
  /** Does it keep things right now? */
  works(): boolean { try { write("try", "1"); return read("try") === "1"; } catch { return false; } },
  /** Something isn't written down yet, or couldn't be read. */
  behind: (): boolean => waits.size > 0 || unread.size > 0,
  /** Try all of it once more. True: nothing is behind now. */
  retry(): boolean {
    for (const [k, v] of [...waits]) put(k, v);
    for (const k of [...unread]) secrets.get(k);
    return !secrets.behind();
  },
};
