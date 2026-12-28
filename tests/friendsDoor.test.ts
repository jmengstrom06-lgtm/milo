// Friends on the test server: only Friends goes there, with a guest account of its own, and a released app never does.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { doorStep, FRIENDS_TEST, friendsOnTest, guestDoor } from "../src/main/friendsDoor";
import { LIVE_URL, refFromKey, refFromUrl } from "../src/main/supabaseTarget";

const reply = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status });
/** a pretend server: guests are g1, g2, ... */
function server(o: { refresh?: number; down?: boolean; life?: number } = {}) {
  const calls: { url: string; auth: string }[] = [];
  let n = 0;
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), auth: String((init.headers as Record<string, string>).Authorization ?? "") });
    if (o.down) throw new Error("no wifi");
    const one = (id: string) => reply(200, { access_token: `t-${id}-${calls.length}`, refresh_token: `r-${id}`, expires_in: o.life ?? 3600, user: { id } });
    if (url.includes("/signup")) return one(`g${++n}`);
    if (url.includes("refresh_token")) return o.refresh ? reply(o.refresh, { error: "x" }) : one(`g${n || 1}`);
    return reply(200, [{ ok: 1 }]);
  }) as unknown as typeof fetch;
  return { f, calls };
}
const box = (v: string | null = null) => ({ v, read() { return this.v; }, write(s: string) { this.v = s; } });
const old = JSON.stringify({ access_token: "old", refresh_token: "r-g1", expires_at: 1, user_id: "g1" });

describe("which server Friends uses", () => {
  it("the test server only when run from the code, or in a build made for a friend", () => {
    expect(friendsOnTest({}, false)).toBe(true);
    expect(friendsOnTest({}, true)).toBe(false); // a released app
    expect(friendsOnTest({}, true, { friendsTest: true })).toBe(true);
    expect(friendsOnTest({}, true, { friendsTest: "true" })).toBe(false);
    for (const k of ["MILO_SMOKE", "MILO_TEST", "MILO_EVAL"]) expect(friendsOnTest({ [k]: "1" }, false)).toBe(false);
  });
  it("is the test copy and its public key, never live", () => {
    expect(refFromUrl(FRIENDS_TEST.url)).toBe("vtzzoadknvgwgqbnwxkm");
    expect(refFromKey(FRIENDS_TEST.anon)).toBe("vtzzoadknvgwgqbnwxkm");
    expect(JSON.parse(Buffer.from(FRIENDS_TEST.anon.split(".")[1], "base64").toString()).role).toBe("anon");
    expect(() => guestDoor({ url: LIVE_URL, anon: "k" }, box())).toThrow();
  });
  it("the package this repo ships is not a friend's build", () => {
    expect(JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8")).friendsTest).toBeUndefined();
  });
});

describe("when the guest account is made", () => {
  it("by something the student does with a friend, never by a look the app takes, or by what stays on this Mac", () => {
    expect(doorStep({ do: "list" }, false)).toBe("empty");
    for (const a of [{ do: "list", asked: true }, { do: "preview" }, { do: "create" }]) expect(doorStep(a, false)).toBe("account");
    for (const d of ["mine", "peek", "keep", "about_me", "learned", "recap"]) expect(doorStep({ do: d }, false)).toBe("go");
    for (const d of ["list", "say", "create"]) expect(doorStep({ do: d }, true)).toBe("go");
  });
});
describe("the guest account", () => {
  it("is made once, kept, and used again after a restart", async () => {
    const s = server(), b = box(), d = guestDoor(FRIENDS_TEST, b, s.f);
    expect(d.me()).toBeNull();
    expect(s.calls).toHaveLength(0); // nothing is asked until Friends is used
    expect(await Promise.all([d.ready(), d.ready(), d.ready()])).toEqual([true, true, true]);
    expect(s.calls.filter((c) => c.url.includes("/signup"))).toHaveLength(1);
    const s2 = server(), d2 = guestDoor(FRIENDS_TEST, b, s2.f);
    expect(d2.me()).toBe("g1");
    expect(await d2.restAs("study_rooms?select=id")).toEqual({ status: 200, data: [{ ok: 1 }] });
    expect(s2.calls).toHaveLength(1);
    expect(s2.calls.every((c) => c.url.startsWith(FRIENDS_TEST.url))).toBe(true);
  });
  it("two looks at once share one refresh (it works once)", async () => {
    const s = server(), d = guestDoor(FRIENDS_TEST, box(old), s.f);
    await Promise.all([d.restAs("a"), d.restAs("b"), d.backend("room", { body: "{}" })]);
    expect(s.calls.filter((c) => c.url.includes("refresh_token"))).toHaveLength(1);
    expect(s.calls.filter((c) => c.url.includes("/signup"))).toHaveLength(0);
  });
  it("a guest that is gone: a new one. No wifi: the same one is kept", async () => {
    const g = box(old), gs = server({ refresh: 400 }), gone = guestDoor(FRIENDS_TEST, g, gs.f);
    expect(await gone.ready()).toBe(true);
    expect(gs.calls.filter((c) => c.url.includes("/signup"))).toHaveLength(1);
    expect(g.v).not.toBe(old);
    const b = box(old), off = guestDoor(FRIENDS_TEST, b, server({ down: true }).f);
    expect(await off.restAs("a")).toEqual({ status: 0, data: null });
    expect(off.me()).toBe("g1");
    expect(b.v).toBe(old);
    const busy = box(old), s = server({ refresh: 503 });
    expect(await guestDoor(FRIENDS_TEST, busy, s.f).ready()).toBe(false);
    expect(s.calls.some((c) => c.url.includes("/signup"))).toBe(false); // (a server having a bad minute never costs them their rooms)
  });
  it("a broken file is no account, not a crash", async () => {
    for (const v of ["{", "[]", '{"access_token":1}']) expect(await guestDoor(FRIENDS_TEST, box(v), server().f).ready()).toBe(true);
  });
});
