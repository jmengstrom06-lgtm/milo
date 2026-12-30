// Node's zlib, as far as the Office readers use it, with pako: raw data out of a zip, never more than was asked for.
import { deflateRaw, Inflate } from "pako";
export const constants = { Z_SYNC_FLUSH: 2, Z_FINISH: 4 };
type Opts = { maxOutputLength?: number; finishFlush?: number };
export function inflateRawSync(data: Uint8Array, o: Opts = {}): Buffer {
  const parts: Uint8Array[] = [], most = o.maxOutputLength ?? 200e6, full = Object.assign(new RangeError("Cannot create a Buffer larger than asked"), { code: "ERR_BUFFER_TOO_LARGE" }), z = new Inflate({ raw: true, chunkSize: 65536 });
  let n = 0;
  z.onData = (c: Uint8Array | string) => { const b = c as Uint8Array; if ((n += b.length) > most) throw full; parts.push(b); };
  z.onEnd = () => {};
  z.push(data, 2);
  if (z.err) throw Object.assign(new Error(z.msg || "bad zip data"), { code: "Z_DATA_ERROR" });
  return Buffer.concat(parts);
}
export const inflateRaw = (data: Uint8Array, o: Opts, done: (e: Error | null, b: Buffer) => void) => { setTimeout(() => { let b: Buffer; try { b = inflateRawSync(data, o); } catch (e) { return done(e as Error, Buffer.alloc(0)); } done(null, b); }, 0); };
export const deflateRawSync = (data: Uint8Array) => Buffer.from(deflateRaw(data));
const T = new Uint32Array(256).map((_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export const crc32 = (data: Uint8Array) => { let c = 0xffffffff; for (const b of data) c = T[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export default { constants, inflateRawSync, inflateRaw, deflateRawSync, crc32 };
