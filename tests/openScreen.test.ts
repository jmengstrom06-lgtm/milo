// The open screen two students share, on the app's side: what goes out, what comes in, Milo's things one after another, and the tips.
import { describe, expect, it } from "vitest";
import type { BoardThing, RoomThing } from "../src/main/friends";
import type { Shape } from "../src/main/roomBoard";
import { BoardStore, STEP_MS } from "../src/renderer/home/base/boardSync";
import { around, hits, moved, thin } from "../src/renderer/home/base/boardDraw";
import { fromPast, nudge } from "../src/renderer/home/base/roomLogic";

const note = (text: string, x = 0): Shape => ({ t: "note", x, y: 0, w: 200, h: 140, c: 2, text });
/** One server both screens talk to: a row each, a number that only grows. */
function server() {
  const rows = new Map<string, { data: Shape | null; by: string; rev: number; m?: BoardThing["m"] }>();
  let rev = 0, down = "";
  const put = (id: string, data: Shape | null, by: string, m?: BoardThing["m"]) => rows.set(id, { data, by, rev: ++rev, ...(m ? { m } : {}) });
  const meet = (me: string) => async (since: number, shapes: { id: string; data: Shape | null }[]) => {
    if (down) return { ok: false as const, code: down, text: "no" };
    for (const s of shapes) put(s.id, s.data, rows.get(s.id)?.by ?? me);
    const things = [...rows].filter(([, r]) => r.rev > since).map(([id, r]) => ({ id, who: r.by === me ? "me" : r.by === "milo" ? "milo" : "friend", data: r.data, ...(r.m ? { m: r.m } : {}) }) as BoardThing);
    return { ok: true as const, things, rev, more: false };
  };
  return { put, meet, forget: (id: string) => rows.delete(id), fail: (c: string) => (down = c) };
}

describe("two screens, one board", () => {
  it("what one puts up, moves or erases is on the other's", async () => {
    const s = server(), a = new BoardStore(s.meet("a")), b = new BoardStore(s.meet("b"));
    a.set("n", note("rent"));
    await a.look(), await b.look();
    expect(b.seen().list).toMatchObject([{ id: "n", who: "friend", data: { text: "rent" } }]);
    b.set("n", note("rent", 90));
    await b.look(), await a.look();
    expect(a.seen().list[0].data.x).toBe(90);
    a.set("n", null);
    await a.look(), await b.look();
    expect(b.seen().list).toEqual([]);
  });
  it("offline: mine stays on my screen and goes out later", async () => {
    const s = server(), a = new BoardStore(s.meet("a")), b = new BoardStore(s.meet("b"));
    s.fail("offline");
    a.set("n", note("x"));
    expect((await a.look()).code).toBe("offline");
    expect(a.seen().list).toHaveLength(1);
    s.fail("");
    await a.look(), await b.look();
    expect(b.seen().list).toHaveLength(1);
  });
  it("a full screen: it isn't left on mine as if they could see it", async () => {
    const s = server(), a = new BoardStore(s.meet("a"));
    s.fail("screen_full");
    a.set("n", note("x"));
    expect((await a.look()).why).toBe("no");
    expect(a.seen().list).toEqual([]);
  });
  it("the Mac slept: what was erased meanwhile is gone here too, even when nobody tells it any more", async () => {
    let t = 1000;
    const s = server(), a = new BoardStore(s.meet("a"), () => t);
    s.put("old", note("x"), "b"), s.put("keep", note("y"), "b");
    await a.look();
    s.forget("old");
    t += 10 * 60_000;
    await a.look();
    expect(a.seen().list.map((x) => x.id)).toEqual(["keep"]);
  });
  it("Milo's things come up one after another, and all at once for someone who comes in later", async () => {
    let t = 1000;
    const s = server(), a = new BoardStore(s.meet("a"), () => t);
    await a.look();
    for (const n of [0, 1, 2]) s.put(`m${n}`, note(`step ${n}`), "milo", { batch: "b", n, a: n % 2 } as BoardThing["m"]);
    await a.look();
    expect(a.seen().list.map((x) => x.id)).toEqual(["m0"]);
    t += STEP_MS;
    expect(a.seen()).toMatchObject({ playing: { id: "m1" } });
    t += STEP_MS;
    expect(a.seen().list).toHaveLength(3);
    const late = new BoardStore(s.meet("b"), () => t);
    await late.look();
    expect(late.seen()).toMatchObject({ next: 0, playing: null });
    expect(late.seen().list).toHaveLength(3);
  });
});

describe("the pen and the pointer", () => {
  it("a line is hit on the line, not beside it", () => {
    const ink: Shape = { t: "ink", tool: "pen", x: 100, y: 100, c: 0, w: 3, p: thin([[0, 0], [50, 0], [100, 0]], 1) };
    expect(hits(ink, 150, 102, 5)).toBe(true);
    expect(hits(ink, 150, 140, 5)).toBe(false);
    expect(hits(moved(ink, 0, 40), 150, 140, 5)).toBe(true);
  });
  it("around everything", () => expect(around([{ x: 0, y: 0, w: 10, h: 10 }, { x: 90, y: 40, w: 10, h: 10 }])).toEqual({ x: 0, y: 0, w: 100, h: 50 }));
});

describe("what my own Milo offers, on my screen only", () => {
  const o = { lines: [], things: [] as RoomThing[], friend: "Ben", now: 1e12, busy: false, gone: new Set<string>() };
  it("something of mine from before, only when it is really about this", () => {
    const mine = [{ id: "1", title: "Gym plan" }, { id: "2", title: "Study guide for the exam" }, { id: "3", title: "Adjusting entries explained" }];
    expect(fromPast("Chapter 3 adjusting entries", mine)?.id).toBe("3");
    expect(fromPast("exam 2 study guide", mine)).toBeNull(); // words every class has are not a match
    expect(fromPast("", mine)).toBeNull();
    const n = nudge({ ...o, past: mine[2] })!;
    expect(n).toMatchObject({ does: "past" });
    expect(nudge({ ...o, past: mine[2], gone: new Set([n.key]) })).toBeNull();
    expect(nudge({ ...o, past: mine[2], busy: true })).toBeNull();
  });
  it("a look at their work, once there is some", () => {
    expect(nudge({ ...o, drawn: 3 })).toBeNull();
    expect(nudge({ ...o, drawn: 9 })).toMatchObject({ does: "look" });
  });
});
