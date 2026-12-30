// Node's crypto, as far as the Mac's files use it. Hashes are the real ones, written out (Hermes has no crypto.subtle); chance comes
// from the phone itself and is never made up.
import { hmac, sha256, toHex, utf8 } from "../../../src/main/phoneSeal";
export function sha1(m: Uint8Array): Uint8Array {
  const size = ((m.length + 72) >> 6) << 6, b = new Uint8Array(size), v = new DataView(b.buffer), w = new Uint32Array(80), h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  b.set(m);
  b[m.length] = 0x80;
  v.setUint32(size - 8, Math.floor(m.length / 0x20000000));
  v.setUint32(size - 4, (m.length << 3) >>> 0);
  const r = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let o = 0; o < size; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(o + i * 4);
    for (let i = 16; i < 80; i++) w[i] = r(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, bb, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(bb & c) | (~bb & d), 0x5a827999] : i < 40 ? [bb ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(bb & c) | (bb & d) | (c & d), 0x8f1bbcdc] : [bb ^ c ^ d, 0xca62c1d6], t = (r(a, 5) + f + e + k + w[i]) | 0;
      (e = d), (d = c), (c = r(bb, 30)), (bb = a), (a = t);
    }
    [a, bb, c, d, e].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  const out = new Uint8Array(20), dv = new DataView(out.buffer);
  h.forEach((x, i) => dv.setUint32(i * 4, x >>> 0));
  return out;
}
const HOW: Record<string, (b: Uint8Array) => Uint8Array> = { sha256, sha1 };
const raw = (d: string | Uint8Array) => (typeof d === "string" ? utf8(d) : d);
function give(b: Uint8Array, enc?: string): any { return enc === "hex" ? toHex(b) : enc ? Buffer.from(b).toString(enc as BufferEncoding) : Buffer.from(b); }
function gather(end: (b: Uint8Array) => Uint8Array) {
  const parts: Uint8Array[] = [];
  const o = {
    update: (d: string | Uint8Array) => (parts.push(raw(d)), o),
    digest: (enc?: string) => { const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) all.set(p, at), (at += p.length); return give(end(all), enc); },
  };
  return o;
}
const how = (name: string) => { const f = HOW[name.toLowerCase().replace("-", "")]; if (!f) throw new Error(`no ${name} on the phone`); return f; };
export const createHash = (name: string) => gather(how(name));
export const createHmac = (name: string, key: string | Uint8Array) => { if (how(name) !== sha256) throw new Error("only sha256"); return gather((b) => hmac(raw(key), b)); };
export const randomBytes = (n: number) => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
export const randomInt = (a: number, b?: number) => { const [lo, hi] = b === undefined ? [0, a] : [a, b]; return lo + (globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % (hi - lo)); };
export function randomUUID(): `${string}-${string}-${string}-${string}-${string}` {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  (b[6] = (b[6] & 15) | 64), (b[8] = (b[8] & 63) | 128);
  const x = toHex(b);
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a[i] ^ (b[i] ?? 0); return !d; };
const crypto = { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual };
export default crypto;
