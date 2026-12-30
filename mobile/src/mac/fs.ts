// Node's fs, as far as the Mac's files use it, on the phone's own disk (disk.ts). The sign-in goes to the Keychain instead (secrets.ts).
import { dirOf, disk } from "./disk";
import { secrets } from "./secrets";
const no = (code: string, p: string) => Object.assign(new Error(`${code}: ${p}`), { code });
const norm = (p: unknown) => String(p).replace(/\/{2,}/g, "/").replace(/(.)\/$/, "$1");
/** "account.json" and its working copy: never on the disk. */
const secret = (p: string) => /^\/data\/account(?:-test)?\.json(?:\.tmp)?$/.test(p);
const held = new Map<string, string>(); // (a secret's working copy)
const open = new Map<number, string>();
let fds = 10;
type Enc = string | { encoding?: string | null } | null | undefined;
const str = (d: unknown) => (typeof d === "string" ? d : Buffer.from(d as Uint8Array).toString("utf8"));
const kindOf = (p: string) => (secret(p) ? ((p.endsWith(".tmp") ? held.has(p) : secrets.get(p.slice(6)) !== null) ? "file" : null) : disk.what(p));

export function existsSync(f: string): boolean { return kindOf(norm(f)) !== null; }
export function readFileSync(f: string | number, enc?: Enc): any {
  const p = typeof f === "number" ? open.get(f)! : norm(f), e = typeof enc === "string" ? enc : enc?.encoding;
  if (secret(p)) {
    const t = p.endsWith(".tmp") ? held.get(p) ?? null : secrets.get(p.slice(6));
    if (t === null) throw no("ENOENT", p);
    return e ? t : Buffer.from(t);
  }
  const w = disk.what(p);
  if (w !== "file") throw no(w ? "EISDIR" : "ENOENT", p);
  if (e && /^utf-?8$/i.test(e)) return disk.text(p);
  const b = Buffer.from(disk.bytes(p));
  return e ? b.toString(e as BufferEncoding) : b;
}
export function writeFileSync(f: string | number, d: string | Uint8Array, _o?: unknown): void {
  const p = typeof f === "number" ? open.get(f)! : norm(f);
  if (secret(p)) return void (p.endsWith(".tmp") ? held.set(p, str(d)) : secrets.set(p.slice(6), str(d)));
  if (disk.what(dirOf(p)) !== "dir") throw no("ENOENT", p);
  disk.write(p, typeof d === "string" ? d : new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
}
export function appendFileSync(f: string, d: string): void { writeFileSync(f, (existsSync(f) ? (readFileSync(f, "utf8") as string) : "") + d); }
export function renameSync(a: string, b: string): void {
  const from = norm(a), to = norm(b);
  if (secret(from) || secret(to)) { const t = readFileSync(from, "utf8") as string; writeFileSync(to, t); return rmSync(from, { force: true }); }
  if (!disk.what(from) || disk.what(dirOf(to)) !== "dir") throw no("ENOENT", from);
  if (from !== to) disk.move(from, to);
}
export function rmSync(f: string, o: { force?: boolean; recursive?: boolean } = {}): void {
  const p = norm(f), w = kindOf(p);
  if (!w) { if (o.force) return; throw no("ENOENT", p); }
  if (secret(p)) return void (p.endsWith(".tmp") ? held.delete(p) : secrets.cut(p.slice(6)));
  if (w === "dir" && !o.recursive) throw no("EISDIR", p);
  disk.remove(p);
}
export const unlinkSync = (f: string) => rmSync(f);
export function mkdirSync(f: string, o: { recursive?: boolean } = {}): void {
  const p = norm(f), w = disk.what(p);
  if (w === "dir" && o.recursive) return;
  if (w) throw no("EEXIST", p);
  if (!o.recursive && disk.what(dirOf(p)) !== "dir") throw no("ENOENT", p);
  disk.mkdir(p);
}
const entry = (p: string, name: string) => { const w = kindOf(`${p}/${name}`); return { name, isDirectory: () => w === "dir", isFile: () => w === "file", isSymbolicLink: () => false }; };
export function readdirSync(f: string, o?: { withFileTypes?: boolean }): any {
  const p = norm(f);
  if (disk.what(p) !== "dir") throw no("ENOENT", p);
  const l = disk.list(p).sort();
  return o?.withFileTypes ? l.map((n) => entry(p, n)) : l;
}
export function statSync(f: string) {
  const p = norm(f), w = kindOf(p);
  if (!w) throw no("ENOENT", p);
  return { size: w === "file" && !secret(p) ? disk.size(p) : 0, isDirectory: () => w === "dir", isFile: () => w === "file", mtimeMs: 0 };
}
export const copyFileSync = (a: string, b: string) => writeFileSync(b, readFileSync(a) as Buffer);
export function openSync(f: string, how = "r"): number {
  const p = norm(f);
  if (how.startsWith("w")) writeFileSync(p, "");
  else if (!existsSync(p)) throw no("ENOENT", p);
  open.set(++fds, p);
  return fds;
}
export const fsyncSync = (_fd: number) => {};
export const closeSync = (fd: number) => void open.delete(fd);
export const chmodSync = () => {};
const later = <A extends unknown[], R>(f: (...a: A) => R) => async (...a: A) => f(...a);
export const promises = { readFile: later(readFileSync), writeFile: later(writeFileSync), rm: later(rmSync), mkdir: later(mkdirSync), readdir: later(readdirSync), stat: later(statSync), rename: later(renameSync), mkdtemp: async (p: string) => { const d = `/data/tmp/${p.split("/").pop()}${Math.random().toString(36).slice(2, 8)}`; mkdirSync(d, { recursive: true }); return d; } };
const fs = { existsSync, readFileSync, writeFileSync, appendFileSync, renameSync, rmSync, unlinkSync, mkdirSync, readdirSync, statSync, copyFileSync, openSync, fsyncSync, closeSync, chmodSync, promises };
export default fs;
