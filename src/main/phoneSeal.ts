// The seal between a student's phone and their own Mac (docs/phone.md, section 4). Every order from the phone, and everything the
// Mac says back, is signed with a secret only those two have: it goes from screen to camera and never to a server.
// Pure, with its own SHA-256: the same file runs in Node, in Chrome and on the phone (Hermes has no crypto.subtle).

// ---------- SHA-256 and HMAC ----------
const K = new Uint32Array(64), START = new Uint32Array(8);
{
  // the first 32 bits of the fractional parts of the cube and square roots of the first primes
  const frac = (x: number) => ((x - Math.floor(x)) * 4294967296) | 0;
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let i = 2; i * i <= p; i++) if (p % i === 0) { prime = false; break; }
    if (!prime) continue;
    if (n < 8) START[n] = frac(Math.sqrt(p));
    K[n++] = frac(Math.pow(p, 1 / 3));
  }
}
export function utf8(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    let c = ch.codePointAt(0)!;
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}
export function sha256(m: Uint8Array): Uint8Array {
  const h = Uint32Array.from(START), w = new Uint32Array(64), size = ((m.length + 72) >> 6) << 6, b = new Uint8Array(size), v = new DataView(b.buffer);
  b.set(m);
  b[m.length] = 0x80;
  v.setUint32(size - 8, Math.floor(m.length / 0x20000000));
  v.setUint32(size - 4, (m.length << 3) >>> 0);
  const r = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < size; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      w[i] = (w[i - 16] + (r(x, 7) ^ r(x, 18) ^ (x >>> 3)) + w[i - 7] + (r(y, 17) ^ r(y, 19) ^ (y >>> 10))) | 0;
    }
    let [a, bb, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    [a, bb, c, d, e, f, g, hh].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  const out = new Uint8Array(32), dv = new DataView(out.buffer);
  h.forEach((x, i) => dv.setUint32(i * 4, x));
  return out;
}
export function hmac(key: Uint8Array, m: Uint8Array): Uint8Array {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha256(key) : key);
  const pad = (x: number, rest: Uint8Array) => { const b = new Uint8Array(64 + rest.length); for (let i = 0; i < 64; i++) b[i] = k[i] ^ x; b.set(rest, 64); return sha256(b); };
  return pad(0x5c, pad(0x36, m));
}
export const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (s: string) => Uint8Array.from((s.match(/../g) ?? []).map((x) => parseInt(x, 16)));
/** The same text? Takes as long wherever they differ. */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------- signed envelopes ----------
/** Who says it: the phone's words can never be passed off as the Mac's, or the other way round. */
export type Sealer = "aevos-phone" | "aevos-mac";
export type Body = Record<string, unknown>;
export type Envelope = { v: 1; k: string; n: number; at: number; body: Body; sig: string };
/** Without what the database can't keep (a zero character, half of an emoji): it would come back other than it was signed. */
export const keepable = (s: string) => Array.from(s, (c) => (c === "\0" || (c.length === 1 && c >= "\ud800" && c <= "\udfff") ? "" : c)).join("");
/** Keys in order, everywhere in it, and nothing that isn't JSON. The account keeps keys in its own order. */
const sorted = (v: unknown): unknown =>
  typeof v === "string" ? keepable(v) : Array.isArray(v) ? v.map((x) => sorted(x === undefined ? null : x)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, sorted(x)])) : v;
export const canonical = (who: Sealer, linkId: string, jobId: string, k: string, n: number, at: number, body: Body): string => JSON.stringify([who, 1, linkId, jobId, k, n, at, sorted(body)]);
const sigOf = (secret: string, text: string) => toHex(hmac(fromHex(secret), utf8(text)));
const SECRET = /^[0-9a-f]{64}$/;
export type SealFor = { /** 64 hex letters */ secret: string; linkId: string; jobId: string };
export function sign(who: Sealer, f: SealFor, e: { k: string; n: number; at: number; body: Body }): Envelope {
  if (!SECRET.test(f.secret)) throw new Error("no secret");
  const body = sorted(e.body) as Body;
  return { v: 1, k: e.k, n: e.n, at: e.at, body, sig: sigOf(f.secret, canonical(who, f.linkId, f.jobId, e.k, e.n, e.at, body)) };
}
/** Really from that one, for this link and this job, and not a letter changed. Anything odd: no. */
export function verify(who: Sealer, f: SealFor, e: unknown): e is Envelope {
  const x = e as Envelope | null;
  if (!x || typeof x !== "object" || x.v !== 1 || typeof x.k !== "string" || !Number.isSafeInteger(x.n) || x.n < 0 || !Number.isSafeInteger(x.at) || !x.body || typeof x.body !== "object" || Array.isArray(x.body) || typeof x.sig !== "string" || !SECRET.test(f.secret)) return false;
  return same(x.sig, sigOf(f.secret, canonical(who, f.linkId, f.jobId, x.k, x.n, x.at, x.body)));
}

// ---------- the code on the Mac's screen ----------
// 56 letters: the secret (32 bytes) and 3 bytes that catch a typo. No I, L, O or U in it. The link's id is made from the secret,
// so it comes with the code; nobody can go from the id back to the secret.
const ABC = "0123456789ABCDEFGHJKMNPQRSTVWXYZ", TAG = "AEVOS1:";
export const CODE_LETTERS = 56, CODE_GOOD_MS = 5 * 60e3;
const check = (s: Uint8Array) => sha256(Uint8Array.from([...utf8("aevos-code"), ...s])).slice(0, 3);
export function linkIdOf(secret: string): string {
  const h = sha256(Uint8Array.from([...utf8("aevos-link"), ...fromHex(secret)])).slice(0, 16);
  h[6] = (h[6] & 15) | 0x80; // (a uuid of the "made from something" kind)
  h[8] = (h[8] & 63) | 0x80;
  const x = toHex(h);
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
export type Link = { secret: string; linkId: string };
/** From 32 random bytes: the secret, its link's id, the letters in groups of four, and what the square code says. */
export function newCode(random: Uint8Array): Link & { letters: string; qr: string } {
  if (random.length !== 32 || random.every((x) => x === random[0])) throw new Error("32 random bytes, please");
  const b = [...random, ...check(random)], secret = toHex(random);
  let s = "", have = 0, bits = 0;
  for (const x of b) for (have = (have << 8) | x, bits += 8; bits >= 5; ) (bits -= 5), (s += ABC[(have >> bits) & 31]), (have &= (1 << bits) - 1);
  return { secret, linkId: linkIdOf(secret), letters: s.match(/.{4}/g)!.join(" "), qr: TAG + s };
}
/** What the camera saw or the student typed: any case, spaces or dashes anywhere, O for 0 and I or L for 1. */
export function readCode(said: string): ({ ok: true } & Link) | { ok: false; why: "short" | "long" | "typo" | "not_ours" } {
  let s = String(said ?? "").toUpperCase().replace(/[\s\-–—_.]+/g, "");
  if (s.startsWith(TAG)) s = s.slice(TAG.length);
  s = s.replace(/O/g, "0").replace(/[IL]/g, "1");
  if (/[^0-9A-Z]/.test(s)) return { ok: false, why: "not_ours" };
  if (s.length !== CODE_LETTERS) return { ok: false, why: s.length < CODE_LETTERS ? "short" : "long" };
  const out: number[] = [];
  let have = 0, bits = 0;
  for (const c of s) {
    const i = ABC.indexOf(c);
    if (i < 0) return { ok: false, why: "typo" };
    (have = (have << 5) | i), (bits += 5);
    if (bits >= 8) (bits -= 8), out.push((have >> bits) & 255), (have &= (1 << bits) - 1);
  }
  const b = Uint8Array.from(out), raw = b.slice(0, 32), secret = toHex(raw);
  return same(toHex(b.slice(32)), toHex(check(raw))) ? { ok: true, secret, linkId: linkIdOf(secret) } : { ok: false, why: "typo" };
}
/** The phone says "it's me" once, signed: the Mac shows its name only when this is right. */
export const signLink = (l: Link, phoneName: string, at: number): Envelope => sign("aevos-phone", { ...l, jobId: l.linkId }, { k: "link", n: 0, at, body: { name: keepable(phoneName).trim().slice(0, 60) || "iPhone" } });
export function linkedName(l: Link, e: unknown): string | null {
  return verify("aevos-phone", { ...l, jobId: l.linkId }, e) && e.k === "link" && typeof e.body.name === "string" ? e.body.name.slice(0, 60) : null;
}
