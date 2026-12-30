// A disk that is a map: the browser's (disk.ts writes it down behind) and the tests'.
import type { Disk } from "./disk";
export const dirOf = (p: string) => p.replace(/\/[^/]*$/, "") || "/";
/** A map from path to bytes, with folders. Also what the tests use. */
export function memoryDisk(m: Map<string, Uint8Array | string>, dirs: Set<string>, keep: (p: string, d: Uint8Array | string | null) => void = () => {}, more: Partial<Disk> = {}): Disk {
  const under = (p: string) => [...m.keys()].filter((k) => k.startsWith(`${p}/`)), under2 = (p: string) => [...dirs].filter((k) => k.startsWith(`${p}/`));
  const put = (p: string, d: Uint8Array | string) => (m.set(p, d), keep(p, d)), cut = (p: string) => (m.delete(p), keep(p, null));
  return {
    ready: async () => {}, settled: async () => {},
    what: (p) => (m.has(p) ? "file" : dirs.has(p) || under(p).length ? "dir" : null),
    size: (p) => { const d = m.get(p) ?? ""; return typeof d === "string" ? new TextEncoder().encode(d).length : d.length; },
    text: (p) => { const d = m.get(p)!; return typeof d === "string" ? d : new TextDecoder().decode(d); },
    bytes: (p) => { const d = m.get(p)!; return typeof d === "string" ? new TextEncoder().encode(d) : d; },
    write: (p, d) => put(p, typeof d === "string" ? d : d.slice()),
    move: (a, b) => { if (m.has(a)) { const d = m.get(a)!; cut(a); put(b, d); } else { for (const k of under(a)) { const d = m.get(k)!; cut(k); put(b + k.slice(a.length), d); } for (const k of [a, ...under2(a)]) if (dirs.delete(k)) dirs.add(b + k.slice(a.length)); } },
    remove: (p) => { if (m.has(p)) cut(p); for (const k of under(p)) cut(k); for (const k of [p, ...under2(p)]) dirs.delete(k); },
    mkdir: (p) => { for (let d = p; d && d !== "/"; d = dirOf(d)) dirs.add(d); },
    list: (p) => [...new Set([...under(p), ...under2(p)].map((k) => k.slice(p.length + 1).split("/")[0]))],
    uri: (p) => p,
    ...more,
  };
}
