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
const head = (k: string): { g: number; n: number } | null => { try { const h = JSON.parse(store().get(NAME(k)) ?? "null") as { g: number; n: number } | null; return h && Number.isInteger(h.n) ? h : null; } catch { return null; } };
export const secrets = {
  get(k: string): string | null {
    const h = head(k);
    if (!h) return null;
    const l = Array.from({ length: h.n }, (_, i) => store().get(`${NAME(k)}.${h.g}.${i}`));
    return l.includes(null) ? null : l.join("");
  },
  set(k: string, v: string): void {
    const h = head(k), g = (h?.g ?? 0) + 1, n = Math.max(1, Math.ceil(v.length / PIECE)), s = store();
    for (let i = 0; i < n; i++) s.set(`${NAME(k)}.${g}.${i}`, v.slice(i * PIECE, (i + 1) * PIECE));
    s.set(NAME(k), JSON.stringify({ g, n }));
    if (h) for (let i = 0; i < h.n; i++) s.cut(`${NAME(k)}.${h.g}.${i}`);
  },
  cut(k: string): void {
    const h = head(k), s = store();
    if (!h) return;
    s.set(NAME(k), "null"); // (gone at once, also when the rest takes a moment)
    for (let i = 0; i < h.n; i++) s.cut(`${NAME(k)}.${h.g}.${i}`);
  },
};
