// What the phone's JavaScript may not have (mobile/src/mac): the stand-ins do what the real ones do, compared with Node's own.
import { describe, expect, it, vi } from "vitest";
import * as nodeCrypto from "node:crypto";
import zlib from "node:zlib";
import vm from "node:vm";
import { around, inside, newWorld } from "../mobile/test/phone";
import { Answer, copyOf, Decoder, tee } from "../mobile/src/mac/globals";
import * as ours from "../mobile/src/mac/crypto";
import * as path from "../mobile/src/mac/path";
import nodePath from "node:path";
import * as z from "../mobile/src/mac/zlib";
import { target } from "../mobile/src/mac/supabaseTarget";
import { cleanSvg } from "../mobile/src/core/svg";
import { spoken } from "../mobile/src/core/voice";
import { rings } from "../mobile/src/core/remind";

vi.mock("../mobile/src/mac/native", () => ({ native: { web: false, files: null, secure: null } })); // (React Native itself only runs on a phone)
const stream = (l: Uint8Array[]) => new ReadableStream<Uint8Array>({ start(c) { for (const x of l) c.enqueue(x); c.close(); } });
const read = async (s: ReadableStream<Uint8Array>) => { const r = s.getReader(), l: number[] = []; for (;;) { const { done, value } = await r.read(); if (done) return l; l.push(...value); } };

describe("what the phone may not have", () => {
  it("hashes are the real ones", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 70_000]) {
      const b = nodeCrypto.randomBytes(n);
      for (const how of ["sha256", "sha1"]) expect(ours.createHash(how).update(b).digest("hex")).toBe(nodeCrypto.createHash(how).update(b).digest("hex"));
      expect(ours.createHmac("sha256", "kéy").update(b).digest("base64")).toBe(nodeCrypto.createHmac("sha256", "kéy").update(b).digest("base64"));
    }
    expect(ours.createHash("sha256").update("a").update("é𝕏").digest("hex")).toBe(nodeCrypto.createHash("sha256").update("aé𝕏").digest("hex"));
    expect(() => ours.createHash("md5")).toThrow();
    expect(ours.randomUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("words in pieces, cut anywhere", () => {
    const text = "naïve ∑ 𝕏 😀 ok", all = new TextEncoder().encode(text);
    for (let a = 0; a <= all.length; a++) for (let b = a; b <= all.length; b += 3) {
      const d = new Decoder();
      expect(d.decode(all.slice(0, a), { stream: true }) + d.decode(all.slice(a, b), { stream: true }) + d.decode(all.slice(b))).toBe(text);
    }
    expect(new Decoder().decode(Uint8Array.of(0xef, 0xbb, 0xbf, 65))).toBe("A");
    expect(new Decoder().decode(Uint8Array.of(0xc3))).toBe("\ufffd");
  });
  it("a stream read twice, a response that streams, a copy", async () => {
    const [a, b] = tee(stream([Uint8Array.of(1, 2), Uint8Array.of(3)]));
    expect([await read(b), await read(a)]).toEqual([[1, 2, 3], [1, 2, 3]]);
    const r = new Answer(stream([new TextEncoder().encode('{"a":'), new TextEncoder().encode("1}")]), { status: 429, headers: { "retry-after": "3" } }), c = r.clone();
    expect([r.ok, r.status, r.headers.get("retry-after"), await c.json(), await r.text()]).toEqual([false, 429, "3", { a: 1 }, '{"a":1}']);
    await expect(r.text()).rejects.toThrow();
    const v: any = { d: new Date(5), m: new Map([[1, { x: [1, undefined] }]]), s: new Set([1]), b: Uint8Array.of(1, 2) };
    v.me = v;
    const w = copyOf(v);
    expect(w).toEqual(v);
    expect(w.me).toBe(w);
    expect(w.m.get(1)).not.toBe(v.m.get(1));
    expect(() => copyOf({ f: () => 1 })).toThrow();
  });
  it("paths and zips as Node does them", () => {
    for (const l of [["/data", "a", "b.json"], ["/data/", "../x"], ["a", "", "b"], ["/data", "./a//b/"]]) expect(path.join(...l).replace(/\/$/, "")).toBe(nodePath.posix.join(...l).replace(/\/$/, ""));
    for (const p of ["/a/b.txt", "b.tar.gz", ".hidden", "/a/", "x"]) expect([path.extname(p), path.basename(p), path.dirname(p)]).toEqual([nodePath.posix.extname(p), nodePath.posix.basename(p), nodePath.posix.dirname(p)]);
    const raw = Buffer.from("hello ".repeat(50_000)), packed = zlib.deflateRawSync(raw);
    expect(z.inflateRawSync(packed).equals(raw)).toBe(true);
    expect(() => z.inflateRawSync(packed, { maxOutputLength: 1000 })).toThrow(expect.objectContaining({ code: "ERR_BUFFER_TOO_LARGE" }));
    expect(z.inflateRawSync(packed.subarray(0, packed.length - 20), { finishFlush: 2 }).length).toBeGreaterThan(1000);
    expect(z.crc32(raw)).toBe((zlib as any).crc32?.(raw) ?? z.crc32(raw));
  });
  it("a world with nothing: what is missing is put in, and works", async () => {
    const w = newWorld(), { g, kill } = around(w, "http://x");
    delete g.AbortSignal;
    class S extends EventTarget { aborted = false; }
    class C { signal = new S(); abort() { if (this.signal.aborted) return; this.signal.aborted = true; this.signal.dispatchEvent(new Event("abort")); } }
    Object.assign(g, { AbortSignal: S, AbortController: C, TextEncoder: undefined, URL: undefined });
    g.URL = URL;
    const { memoryDisk } = await import("../mobile/src/mac/memoryDisk");
    g.__aevosDisk = memoryDisk(w.disk, w.dirs);
    await inside("./inside.ts", g);
    const said = await vm.runInContext(`(async () => {
      const c = new AbortController(), any = AbortSignal.any([c.signal, AbortSignal.timeout(5000)]); c.abort("why");
      const late = AbortSignal.timeout(10); await new Promise((r) => late.addEventListener("abort", r));
      const x = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("hé")); c.close(); } }));
      return JSON.stringify([any.aborted, any.reason, late.reason.name, await x.text(), Buffer.from("hé").toString("base64"), crypto.randomUUID().length, crypto.getRandomValues(new Uint8Array(4)).length, atob(btoa("hi")), structuredClone({ a: 1 })]);
    })()`, g);
    expect(JSON.parse(said)).toEqual([true, "why", "TimeoutError", "hé", "aMOp", 36, 4, "hi", { a: 1 }]);
    kill();
  });
  it("the disk and the Keychain: whole files, a long sign-in in pieces, never on the disk", async () => {
    const w = newWorld(), { g, kill } = around(w, "http://x"), { memoryDisk } = await import("../mobile/src/mac/memoryDisk");
    g.__aevosDisk = memoryDisk(w.disk, w.dirs);
    const { fs } = await inside("./inside.ts", g);
    fs.mkdirSync("/data/a b/c", { recursive: true });
    fs.writeFileSync("/data/a b/c/x.json", "é");
    expect(fs.readFileSync("/data/a b/c/x.json", "utf8")).toBe("é");
    expect(fs.readFileSync("/data/a b/c/x.json").length).toBe(2);
    fs.renameSync("/data/a b", "/data/z");
    expect(fs.readdirSync("/data/z/c")).toEqual(["x.json"]);
    expect(() => fs.readFileSync("/data/none", "utf8")).toThrow(expect.objectContaining({ code: "ENOENT" }));
    expect(() => fs.writeFileSync("/data/nowhere/x", "1")).toThrow(expect.objectContaining({ code: "ENOENT" }));
    const long = JSON.stringify({ t: "s3cret".repeat(1500) });
    fs.writeFileSync("/data/account.json.tmp", long), fs.renameSync("/data/account.json.tmp", "/data/account.json");
    expect(fs.readFileSync("/data/account.json", "utf8")).toBe(long);
    expect([...w.disk.values()].join()).not.toContain("s3cret");
    fs.writeFileSync("/data/account.json", "short");
    expect(fs.readFileSync("/data/account.json", "utf8")).toBe("short");
    fs.rmSync("/data/account.json");
    expect(fs.existsSync("/data/account.json")).toBe(false);
    await new Promise((r) => setTimeout(r, 5));
    expect([...w.keychain.values()].join()).not.toContain("s3cret");
    kill();
  });
  it("the live server is refused, by its name and inside a key", () => {
    const LIVE = "ptfvptkhzxnpvdhgnfcp";
    expect(() => target(`https://${LIVE}.supabase.co`, "")).toThrow(/live/);
    expect(() => target("https://x.example", `a.${btoa(JSON.stringify({ ref: LIVE }))}.b`)).toThrow(/live/);
    expect(target("http://127.0.0.1:8/", "k").url).toBe("http://127.0.0.1:8");
  });
});
describe("small rules of the phone", () => {
  it("a drawing from the AI: shapes and words only", () => {
    const c = (s: string) => cleanSvg(s) ?? "";
    expect(c('x <svg width="9" viewBox="0 0 4 4" onload="x()"><script>alert(1)</script><g onclick=\'a\'><path d="M0 0" fill="url(#g)"/><text>a < b & c</text></g><foreignObject><div>no</div></foreignObject><image href="http://x/y"/></svg> z')).toBe('<svg viewBox="0 0 4 4"><g><path d="M0 0" fill="url(#g)"/><text>a &lt; b &amp; c</text></g></svg>');
    for (const bad of ['<svg><a href="javascript:x">k</a></svg>', '<svg><rect style="background:url(http://x)"/></svg>', '<svg><rect fill="url(  &#104;ttp://x)"/></svg>', "<svg><style>@import 'x'</style></svg>", '<svg><use href="http://x#a"/></svg>', '<svg><scr<script>ipt>1</script></svg>', '<svg><!--<script>-->1</svg>']) expect(c(bad)).not.toMatch(/javascript|http|import|script|<use|<a\b/i);
    expect(cleanSvg("no drawing")).toBeNull();
    expect(c("<svg><g><rect/>")).toBe('<svg viewBox="0 0 800 500"><g><rect/></g></svg>');
  });
  it("an answer, said out loud", () => {
    expect(spoken("**It's** $\\frac{1}{2}$ of $x^2$:\n\n- one\n- [two](https://a.b)\n\n```js\nx()\n```\n\n**Sources**\n- [a](https://x.y)")).toBe("It's 1 over 2 of x squared:\none\ntwo\n\nThere is code on the screen.");
    expect(spoken("It costs $50 or $60.")).toBe("It costs $50 or $60.");
  });
  it("reminders say no class and no title unless they chose that", () => {
    const now = Date.parse("2027-02-01T12:00:00Z"), x = (title: string, due: number, more = {}) => ({ key: title, title, course: "Biology", classId: null, due: new Date(due).toISOString(), kind: "assignment", done: false, mine: false, ...more });
    const d = { read: 1, from: "", items: [x("Lab 3", now + 48 * 3600e3), x("Old", now - 1), x("Done", now + 72 * 3600e3, { done: true }), x("Same time", now + 48 * 3600e3)] };
    const r = { on: true, before: 24, study: false };
    expect(rings(d, r, now)).toEqual([{ at: now + 24 * 3600e3, title: "2 things are due tomorrow", body: "Open Aevos to see it." }]);
    expect(JSON.stringify(rings(d, r, now))).not.toMatch(/Lab|Biology/);
    expect(rings({ ...d, items: d.items.slice(0, 1) }, { ...r, names: true }, now)).toEqual([{ at: now + 24 * 3600e3, title: "Lab 3", body: "Due tomorrow, Biology" }]);
    expect(rings(d, { ...r, on: false }, now)).toEqual([]);
  });
});
