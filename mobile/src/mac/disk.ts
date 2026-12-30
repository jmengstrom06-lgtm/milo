// Where the phone keeps the student's things: the app's own folder on an iPhone (expo-file-system, which can read and write at once,
// as the Mac's files expect), and in the browser a copy in memory that IndexedDB keeps. Sign-ins and secrets never come here (secrets.ts).
import { native } from "./native";
export type Disk = {
  /** before anything is read */ ready: () => Promise<void>;
  /** everything is written down */ settled: () => Promise<void>;
  what: (p: string) => "file" | "dir" | null;
  size: (p: string) => number;
  text: (p: string) => string;
  bytes: (p: string) => Uint8Array;
  write: (p: string, d: string | Uint8Array) => void;
  move: (from: string, to: string) => void;
  remove: (p: string) => void;
  mkdir: (p: string) => void;
  list: (p: string) => string[];
  /** an address the phone can show and share it by */
  uri: (p: string) => string;
};
export const dirOf = (p: string) => p.replace(/\/[^/]*$/, "") || "/";
const nameOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);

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

/** The browser's: everything in memory, and written to IndexedDB behind it, in order. */
function browserDisk(): Disk {
  const m = new Map<string, Uint8Array | string>(), late = new Map<string, Uint8Array | string | null>();
  let db: IDBDatabase | null = null, busy: Promise<void> = Promise.resolve(), waits = false;
  const flush = () => new Promise<void>((done) => {
    waits = false;
    if (!db || !late.size) return done();
    const t = db.transaction("files", "readwrite"), s = t.objectStore("files");
    for (const [p, d] of late) d === null ? s.delete(p) : s.put(d, p);
    late.clear();
    t.oncomplete = t.onabort = t.onerror = () => done();
  });
  const keep = (p: string, d: Uint8Array | string | null) => {
    late.set(p, d);
    if (!waits) (waits = true), (busy = busy.then(flush));
  };
  const open = () => new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open("aevos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return memoryDisk(m, new Set(["/data"]), keep, {
    ready: async () => {
      if (typeof indexedDB === "undefined") return;
      db = await open().catch(() => null);
      if (!db) return;
      await new Promise<void>((done) => {
        const c = db!.transaction("files").objectStore("files").openCursor();
        c.onsuccess = () => (c.result ? (m.set(String(c.result.key), c.result.value as Uint8Array | string), c.result.continue()) : done());
        c.onerror = () => done();
      });
    },
    settled: async () => { await busy; await flush(); },
    uri: (p) => { const d = m.get(p); return d === undefined ? "" : URL.createObjectURL(new Blob([d as BlobPart])); },
  });
}

/** The iPhone's. "/data/x" is x in the app's documents. */
function phoneDisk(fs: typeof import("expo-file-system")): Disk {
  const root = `${fs.Paths.document.uri.replace(/\/$/, "")}/aevos`, uri = (p: string) => root + p.split("/").map(encodeURIComponent).join("/");
  const file = (p: string) => new fs.File(uri(p)), dir = (p: string) => new fs.Directory(uri(p));
  const what = (p: string) => (file(p).exists ? "file" as const : dir(p).exists ? "dir" as const : null);
  const list = (p: string) => dir(p).listAsRecords().map((x) => decodeURIComponent(nameOf(x.uri.replace(/\/$/, ""))));
  const d: Disk = {
    // Putting a new file in an old one's place is two steps here (the old one goes, the new one is named). A crash between them
    // leaves the new one under its working name: it is put in its place now.
    ready: async () => {
      dir("/data").create({ intermediates: true, idempotent: true });
      const mend = (at: string, deep: number) => {
        const l = list(at);
        for (const n of l) {
          if (n.endsWith(".tmp") && !l.includes(n.slice(0, -4))) d.move(`${at}/${n}`, `${at}/${n.slice(0, -4)}`);
          else if (deep && what(`${at}/${n}`) === "dir") mend(`${at}/${n}`, deep - 1);
        }
      };
      try { mend("/data", 2); } catch { /* it can't be listed: the readers say what is missing */ }
    },
    settled: async () => {},
    what,
    size: (p) => file(p).size ?? 0,
    text: (p) => file(p).textSync(),
    bytes: (p) => file(p).bytesSync(),
    write: (p, x) => { const f = file(p); if (!f.exists) f.create({ intermediates: true }); f.writeSync(x); },
    move: (a, b) => { const isDir = what(a) === "dir"; (isDir ? dir(a) : file(a)).moveSync(isDir ? dir(b) : file(b), { overwrite: true }); },
    remove: (p) => { const w = what(p); if (w) (w === "dir" ? dir(p) : file(p)).delete(); },
    mkdir: (p) => { if (!dir(p).exists) dir(p).create({ intermediates: true, idempotent: true }); },
    list, uri,
  };
  return d;
}
const mine = (globalThis as { __aevosDisk?: Disk }).__aevosDisk;
export const disk: Disk = mine ?? (native.files ? phoneDisk(native.files) : browserDisk());
