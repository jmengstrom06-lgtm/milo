// "Delete my account" on the server: the order of the steps, and never "done" when it isn't.
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
import * as core from "../backend/milo-account/accountCore";
const { deleteAccount, typedIt } = core;

const ME = "00000000-0000-4000-8000-0000000000a1", OTHER = "00000000-0000-4000-8000-0000000000a2";
function world(n = 3, over: Partial<core.Steps> = {}) {
  const w = { files: new Set<string>([`${OTHER}/f/original`, `${OTHER}/f/kept.json`]), user: true, did: [] as string[], clock: 0 };
  for (let i = 0; i < n; i++) w.files.add(`${ME}/f${i}/original`), i % 2 && w.files.add(`${ME}/f${i}/kept.json`);
  const steps: core.Steps = {
    keepSpend: async () => (w.did.push("spend"), true), wait: async () => {},
    now: () => w.clock,
    signOutOthers: async () => (w.did.push("out"), true),
    list: async (p, most) => (w.did.push("list"), [...new Set([...w.files].filter((f) => f.startsWith(`${p}/`)).map((f) => f.slice(p.length + 1).split("/")[0]))].slice(0, most)),
    remove: async (l) => (w.did.push("remove"), l.forEach((f) => w.files.delete(f)), true),
    deleteUser: async () => (w.did.push("user"), (w.user = false), true), ...over,
  };
  return { w, steps };
}
const mine = (w: { files: Set<string> }) => [...w.files].filter((f) => f.startsWith(ME)).length;

describe("delete my account", () => {
  it("only when the words were typed", () => {
    for (const t of ["delete my account", "Delete my account.", "  DELETE  MY ACCOUNT "]) expect(typedIt(t)).toBe(true);
    for (const t of ["delete", "", null, "delete my account now", "don't delete my account", 1]) expect(typedIt(t)).toBe(false);
  });
  it("signs out, empties the folder however full, then the user; another student's files stay", async () => {
    const { w, steps } = world(437);
    w.files.add(`${ME}/odd/deep.bin`), w.files.add(`${ME}/loose.txt`);
    expect(await deleteAccount(steps, ME)).toEqual({ ok: true });
    expect([mine(w), w.files.size, w.user]).toEqual([0, 2, false]);
    expect(w.did[0]).toBe("out");
    expect(w.did.lastIndexOf("remove")).toBeLessThan(w.did.indexOf("user"));
    expect(w.did.indexOf("spend")).toBe(w.did.indexOf("user") - 1);
  });
  it("the month's AI can't be written down: tried three times, then the account stays, and it says so. A stumble is no trouble", async () => {
    for (const fails of [async () => false, async () => { throw new Error("down"); }]) {
      let n = 0;
      const { w, steps } = world(1, { keepSpend: () => (n++, fails()) });
      expect(await deleteAccount(steps, ME)).toEqual({ ok: false, step: "account" });
      expect([n, w.user, w.did.includes("user")]).toEqual([3, true, false]);
      const twice = world(1, { keepSpend: () => (++n < 6 ? fails() : Promise.resolve(true)) });
      expect(await deleteAccount(twice.steps, ME)).toEqual({ ok: true });
    }
    expect(core.SAID.account).toMatch(/couldn't delete the account itself\. Try again/);
  });
  it("any step that fails: the user is still there, it says which, and asking again finishes it", async () => {
    for (const [step, over] of [["signins", { signOutOthers: async () => false }], ["files", { list: async () => null }], ["files", { remove: async () => false }], ["files", { remove: async () => true }], ["account", { deleteUser: async () => false }]] as const) {
      const { w, steps } = world(3, over as Partial<core.Steps>);
      expect(await deleteAccount(steps, ME)).toEqual({ ok: false, step });
      expect([w.user, w.did.includes("user")]).toEqual([true, false]);
      const fixed = world(0);
      fixed.w.files = w.files;
      expect(await deleteAccount(fixed.steps, ME)).toEqual({ ok: true });
      expect(mine(fixed.w)).toBe(0);
    }
  });
  it("too much for one go says so; no id is never everybody; a file that came in at the last moment goes too", async () => {
    const a = world(500);
    const list = a.steps.list;
    a.steps.list = async (p, m) => ((a.w.clock += 40_000), list(p, m));
    expect(await deleteAccount(a.steps, ME)).toEqual({ ok: false, step: "files", more: true });
    expect(a.w.user).toBe(true);
    for (const bad of ["", "x", "../", ME.toUpperCase() + "/"]) expect((await deleteAccount(world().steps, bad)).ok).toBe(false);
    const late = world(1);
    late.steps.deleteUser = async () => (late.w.files.add(`${ME}/late/original`), true);
    expect(await deleteAccount(late.steps, ME)).toEqual({ ok: true });
    expect(mine(late.w)).toBe(0);
  });
  it("the function itself: who asks, what they typed, and only their own id", async () => {
    const src = readFileSync(new URL("../backend/milo-account/index.ts", import.meta.url), "utf8"), js = transformSync(src.replace(/^import [^\n]*\n/gm, ""), { loader: "ts" }).code;
    let handler: (r: Request) => Promise<Response> = async () => new Response(), broken = false;
    const did: string[] = [], mark = await core.emailMark("x", "me@x.edu");
    const client = { auth: { getUser: async (t: string) => (t === "good" ? { data: { user: { id: ME, email: "me@x.edu" } }, error: null } : { data: null, error: { message: "no" } }), admin: { signOut: async (t: string, s: string) => (did.push(`out ${t} ${s}`), { error: null }), deleteUser: async (u: string) => (did.push(`user ${u}`), { error: broken ? { message: "fk", status: 500 } : null }) } }, rpc: async (n: string, a: Record<string, string>) => (did.push(`${n} ${a.p_user} ${a.p_who === mark}`), { error: null }), storage: { from: (b: string) => ({ list: async (p: string) => (did.push(`${b} ${p}`), { data: [], error: null }), remove: async () => ({ error: null }) }) } };
    new Function("Deno", "createClient", "deleteAccount", "SAID", "typedIt", "emailMark", "console", js)({ env: { get: () => "x" }, serve: (h: typeof handler) => void (handler = h) }, () => client, core.deleteAccount, core.SAID, core.typedIt, core.emailMark, { error: () => {} });
    const ask = async (body: unknown, t = "good", method = "POST") => { const r = await handler(new Request("http://x/milo-account", { method, headers: { Authorization: `Bearer ${t}` }, ...(method === "POST" ? { body: JSON.stringify(body) } : {}) })); return [r.status, await r.json()] as const; };
    const yes = { do: "delete", confirm: "delete my account" };
    expect((await ask(yes, "bad"))[0]).toBe(401);
    expect((await ask({ do: "delete" }))[0]).toBe(400);
    expect((await ask({ confirm: "delete my account" }))[0]).toBe(400);
    expect((await ask(yes, "good", "GET"))[0]).toBe(405);
    expect(did).toEqual([]);
    expect(await ask({ ...yes, user: OTHER, id: OTHER })).toEqual([200, { ok: true }]);
    expect(did).toEqual(["out good others", `chat-files ${ME}`, `spend_keep ${ME} true`, `user ${ME}`, `chat-files ${ME}`]);
    broken = true;
    expect(await ask(yes)).toMatchObject([503, { ok: false, step: "account" }]);
  });
});
