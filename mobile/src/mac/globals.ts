// What the Mac's files take for granted and the phone's JavaScript (Hermes, React Native) may not have, or not all of. Each one is
// tried first, and only put in when it is missing or doesn't do what it should. First import of core/index.ts, before anything
// else is loaded. (tests/phoneGlobals.test.ts)
import { Buffer as OurBuffer } from "buffer/";
import { native } from "./native";
const g = globalThis as unknown as Record<string, any>;
const put = (name: string, v: unknown) => { try { Object.defineProperty(g, name, { value: v, configurable: true, writable: true, enumerable: false }); } catch { g[name] = v; } };
const works = (f: () => boolean) => { try { return f() === true; } catch { return false; } };

export function install(): void {
  g.global ??= g;
  if (!g.Buffer) put("Buffer", OurBuffer);
  g.process ??= {};
  g.process.env ??= {};
  g.process.nextTick ??= (f: (...a: unknown[]) => void, ...a: unknown[]) => void Promise.resolve().then(() => f(...a));

  // ---- chance: the phone's own, never Math.random ----
  if (!works(() => g.crypto.getRandomValues(new Uint8Array(1)).length === 1)) {
    const real = () => { const r = native.random; if (!r) throw new Error("no source of chance on this device"); return r; };
    const c = { ...(g.crypto ?? {}), getRandomValues: (a: Uint8Array) => real().getRandomValues(a as never) };
    put("crypto", c);
  }
  if (typeof g.crypto.randomUUID !== "function") g.crypto.randomUUID = () => {
    const b = g.crypto.getRandomValues(new Uint8Array(16)) as Uint8Array;
    (b[6] = (b[6] & 15) | 64), (b[8] = (b[8] & 63) | 128);
    const x = Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
  };

  // ---- words and bytes ----
  if (!works(() => new g.TextEncoder().encode("é").length === 2)) put("TextEncoder", class { encoding = "utf-8"; encode(s = "") { return new Uint8Array(OurBuffer.from(String(s), "utf8")); } });
  // a letter cut in two between pieces of a stream has to come out whole
  if (!works(() => { const d = new g.TextDecoder(); return d.decode(Uint8Array.of(0xc3), { stream: true }) + d.decode(Uint8Array.of(0xa9)) === "é"; })) put("TextDecoder", Decoder);
  if (typeof g.atob !== "function") put("atob", (s: string) => OurBuffer.from(s, "base64").toString("latin1"));
  if (typeof g.btoa !== "function") put("btoa", (s: string) => OurBuffer.from(s, "latin1").toString("base64"));
  if (typeof g.structuredClone !== "function") put("structuredClone", clone);

  // ---- stopping ----
  const S = g.AbortSignal;
  if (S && !works(() => S.abort("x").reason === "x")) {
    if (typeof S.timeout !== "function" || typeof S.any !== "function" || !works(() => { const c = new g.AbortController(); c.abort("x"); return c.signal.reason === "x"; })) {
      const C = g.AbortController;
      const give = (s: any, why: unknown) => { if (s.reason === undefined) try { Object.defineProperty(s, "reason", { value: why, configurable: true }); } catch { s.reason = why; } };
      if (!works(() => { const c = new C(); c.abort("x"); return c.signal.reason === "x"; })) {
        const was = C.prototype.abort;
        C.prototype.abort = function (why?: unknown) { give(this.signal, why ?? named("AbortError", "This operation was aborted")); return was.call(this); };
      }
    }
  }
  if (S && typeof S.timeout !== "function") S.timeout = (ms: number) => { const c = new g.AbortController(), t = setTimeout(() => c.abort(named("TimeoutError", "The operation timed out")), ms) as { unref?: () => void }; t.unref?.(); return c.signal; };
  if (S && typeof S.any !== "function") S.any = (l: AbortSignal[]) => {
    const c = new g.AbortController(), stop = (s: AbortSignal) => { for (const x of l) x.removeEventListener("abort", ends.get(x)!); c.abort(s.reason); }, ends = new Map(l.map((s) => [s, () => stop(s)]));
    for (const s of l) if (s.aborted) return c.abort(s.reason), c.signal;
    for (const s of l) s.addEventListener("abort", ends.get(s)!);
    return c.signal;
  };
  if (S && typeof S.prototype.throwIfAborted !== "function") S.prototype.throwIfAborted = function () { if (this.aborted) throw this.reason ?? named("AbortError", "Aborted"); };

  // ---- streams ----
  if (g.ReadableStream && typeof g.ReadableStream.prototype.tee !== "function") g.ReadableStream.prototype.tee = function () { return tee(this); };
  if (g.ReadableStream && !works(() => { const r = new g.Response(new g.ReadableStream({ start(c: any) { c.close(); } }), { status: 201 }); return typeof r.body?.getReader === "function" && r.status === 201; })) put("Response", Answer);
}
const named = (name: string, text: string) => (g.DOMException ? new g.DOMException(text, name) : Object.assign(new Error(text), { name }));

/** UTF-8 in pieces. */
export class Decoder {
  encoding = "utf-8";
  private left: Uint8Array = new Uint8Array(0);
  private begun = false;
  constructor(as = "utf-8", private o: { ignoreBOM?: boolean } = {}) { if (!/^utf-?8$/i.test(as)) this.encoding = as.toLowerCase(); }
  decode(b?: ArrayBuffer | ArrayBufferView, o: { stream?: boolean } = {}): string {
    const now = b === undefined ? new Uint8Array(0) : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b);
    if (this.encoding !== "utf-8") return OurBuffer.from(now).toString("latin1");
    const all = new Uint8Array(this.left.length + now.length);
    all.set(this.left), all.set(now, this.left.length);
    let end = all.length;
    if (o.stream) {
      // up to three bytes at the end can be the start of a letter that goes on in the next piece
      for (let i = 1; i <= Math.min(3, all.length); i++) {
        const c = all[all.length - i];
        if ((c & 0xc0) === 0x80) continue;
        if (c >= 0xc0 && (c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2) > i) end = all.length - i;
        break;
      }
    }
    this.left = all.slice(end);
    let s = OurBuffer.from(all.buffer, 0, end).toString("utf8");
    if (!this.begun && s) (this.begun = true), !this.o.ignoreBOM && s.charCodeAt(0) === 0xfeff && (s = s.slice(1));
    if (!o.stream) (this.begun = false), (this.left = new Uint8Array(0));
    return s;
  }
}
function clone<T>(v: T, seen = new Map<unknown, unknown>()): T {
  if (typeof v === "function" || typeof v === "symbol") throw named("DataCloneError", "That can't be copied");
  if (v === null || typeof v !== "object") return v;
  if (seen.has(v)) return seen.get(v) as T;
  const keep = <X>(x: X) => (seen.set(v, x), x);
  if (Array.isArray(v)) { const l: unknown[] = keep([]); v.forEach((x, i) => (l[i] = clone(x, seen))); return l as T; }
  if (v instanceof Date) return keep(new Date(v.getTime())) as T;
  if (v instanceof Map) { const m = keep(new Map()); v.forEach((x, k) => m.set(clone(k, seen), clone(x, seen))); return m as T; }
  if (v instanceof Set) { const s = keep(new Set()); v.forEach((x) => s.add(clone(x, seen))); return s as T; }
  if (ArrayBuffer.isView(v)) return keep((v as unknown as Uint8Array).slice()) as unknown as T;
  if (v instanceof ArrayBuffer) return keep(v.slice(0)) as T;
  const o: Record<string, unknown> = keep({});
  for (const k of Object.keys(v)) o[k] = clone((v as Record<string, unknown>)[k], seen);
  return o as T;
}
export const copyOf = clone;
/** One stream, read twice: each reader gets every piece, whichever is first. */
export function tee(s: ReadableStream<Uint8Array>): [ReadableStream<Uint8Array>, ReadableStream<Uint8Array>] {
  const r = s.getReader(), to: { c: any; off: boolean }[] = [{ c: null, off: false }, { c: null, off: false }];
  let going: Promise<void> | null = null;
  const pull = () => (going ??= r.read().then(({ done, value }) => { for (const x of to) if (!x.off) done ? ((x.off = true), x.c.close()) : x.c.enqueue(value); }, (e) => { for (const x of to) if (!x.off) (x.off = true), x.c.error(e); }).finally(() => (going = null)));
  const one = (x: (typeof to)[0]) => new ReadableStream<Uint8Array>({ start: (c) => void (x.c = c), pull, cancel: (why) => { x.off = true; if (to.every((y) => y.off)) return r.cancel(why); } });
  return [one(to[0]), one(to[1])];
}
type BodyIn = string | Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | null | undefined;
/** Response with a body that streams (React Native's own only knows whole ones). */
export class Answer {
  readonly status: number; readonly statusText: string; readonly headers: Headers; readonly type = "default"; readonly url = "";
  bodyUsed = false;
  private s: ReadableStream<Uint8Array> | null;
  constructor(b?: BodyIn, o: { status?: number; statusText?: string; headers?: HeadersInit } = {}) {
    (this.status = o.status ?? 200), (this.statusText = o.statusText ?? ""), (this.headers = new Headers(o.headers));
    const whole = typeof b === "string" ? new TextEncoder().encode(b) : b instanceof ArrayBuffer ? new Uint8Array(b) : b instanceof Uint8Array ? b : null;
    if (typeof b === "string" && !this.headers.has("content-type")) this.headers.set("content-type", "text/plain;charset=UTF-8");
    this.s = whole ? new ReadableStream<Uint8Array>({ start: (c) => { if (whole.length) c.enqueue(whole); c.close(); } }) : ((b as ReadableStream<Uint8Array> | null | undefined) ?? null);
  }
  get ok() { return this.status >= 200 && this.status < 300; }
  get body() { return this.s; }
  private async all(): Promise<Uint8Array> {
    if (this.bodyUsed) throw new TypeError("Body has already been read");
    this.bodyUsed = true;
    if (!this.s) return new Uint8Array(0);
    const r = this.s.getReader(), l: Uint8Array[] = [];
    for (;;) { const { done, value } = await r.read(); if (done) break; l.push(value); }
    const out = new Uint8Array(l.reduce((n, x) => n + x.length, 0));
    let at = 0;
    for (const x of l) out.set(x, at), (at += x.length);
    return out;
  }
  async arrayBuffer() { return (await this.all()).buffer; }
  async text() { return new TextDecoder().decode(await this.all()); }
  async json() { return JSON.parse(await this.text()); }
  clone(): Answer {
    if (this.bodyUsed) throw new TypeError("Body has already been read");
    const o = { status: this.status, statusText: this.statusText, headers: this.headers };
    if (!this.s) return new Answer(null, o);
    const [a, b] = this.s.tee();
    this.s = a;
    return new Answer(b, o);
  }
}
install();
