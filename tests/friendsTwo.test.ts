// Two pretend students use Friends from start to finish: the app's own code, on the real server rules (a throwaway Postgres).
// A third student tries to get in everywhere. Nothing here touches a Supabase project or an AI.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Friends, RoomThing, RoomView } from "../src/main/friends";
import type { FriendAsk } from "../src/main/friendsAct";
import { teaching } from "../src/renderer/home/base/roomLogic";
import { pgBin, startRooms, uid } from "./helpers/roomsPg";

const has = !!pgBin();
it.runIf(!has && !!process.env.CI)("has Postgres in CI", () => expect(has).toBe(true));

describe.runIf(has)("two students in one room", () => {
  let pg: ReturnType<typeof startRooms>, ann: Friends, ben: Friends, cat: Friends;
  beforeAll(() => {
    pg = startRooms();
    [ann, ben, cat] = ["a", "b", "c"].map((n) => pg.friends(n)) as [Friends, Friends, Friends];
  }, 60_000);
  afterAll(() => pg?.stop());
  const act = async (f: Friends, a: FriendAsk) => (await pg.act(f, a)) as { ok: boolean; code?: string; text?: string } & Record<string, unknown>;
  const ok = async (f: Friends, a: FriendAsk) => {
    const r = await act(f, a);
    expect(r, `${a.do}: ${r.code}`).toMatchObject({ ok: true });
    return r;
  };
  const see = async (f: Friends, room: string) => (await ok(f, { do: "room", room })).room as RoomView;
  /** Ann makes a room, Ben comes in with the code. */
  const together = async (topic = "") => {
    const room = String((await ok(ann, { do: "create", className: "Microeconomics", topic, name: "Ann" })).id);
    const { code } = await ok(ann, { do: "invite", room });
    const p = await ok(ben, { do: "preview", code: String(code) });
    await ok(ben, { do: "join", code: String(code), name: "Ben", seen: p as never });
    await ok(ann, { do: "let_in", room, id: uid("b"), yes: true });
    return { room, code: String(code) };
  };
  const clear = async () => {
    for (const f of [ann, ben, cat]) for (const r of (await ok(f, { do: "list" })).rooms as { id: string }[]) await act(f, { do: "leave", room: r.id });
    await pg.sql("delete from public.study_room_code_tries"); // (ten minutes later)
  };

  it("teaching each other goes through the real rules, and what is shown is only what was sent", async () => {
    const { room } = await together();
    await ok(ann, { do: "mark", room, mark: "about", strong: ["Bonds"], weak: ["Leases"] });
    expect(await act(ann, { do: "mark", room, mark: "about" })).toMatchObject({ ok: false });
    await ok(ann, { do: "mark", room, mark: "teach", topic: "Bonds", me: true });
    const seen = (await see(ben, room)).things;
    expect(seen.map((t) => t.data)).toEqual([{ about: true, strong: ["Bonds"], weak: ["Leases"] }, { teach: true, topic: "Bonds", adderTeaches: true }]);
    const round = seen[1] as RoomThing;
    await ok(ann, { do: "mark", room, mark: "explain", item: round.id, text: "A bond is a loan." });
    await ok(ben, { do: "mark", room, mark: "back", item: round.id, text: "So they owe me." });
    const mine = (await see(ann, room)).things;
    expect(teaching(mine[1], mine)).toMatchObject({ iTeach: true, step: "done", said: "A bond is a loan.", back: "So they owe me." });
    expect(teaching(round, (await see(ben, room)).things)).toMatchObject({ iTeach: false, step: "done" });
    await ok(ben, { do: "again", room, title: "Once more", questions: [{ q: "Q", options: ["a", "b"], answer: 0 }] });
    expect(await act(cat, { do: "mark", room, mark: "teach", topic: "x", me: true })).toMatchObject({ ok: false });
    await clear();
  });

  it("the code: seen first, waits to be let in, works once, and wrong ones say so", async () => {
    const room = String((await ok(ann, { do: "create", className: "Microeconomics", topic: "Exam 2", name: "Ann" })).id);
    const { code } = (await ok(ann, { do: "invite", room })) as { code?: string } & object;
    expect((await ok(ann, { do: "invite", room })).code).toBe(code); // looked at again: the code she already sent still works
    const typed = `${String(code).slice(0, 3)}-${String(code).slice(3)} `.toLowerCase();
    expect(await act(ben, { do: "preview", code: "nope" })).toMatchObject({ code: "bad_code" });
    expect(await act(ben, { do: "preview", code: "ZZZ-ZZZ" })).toMatchObject({ code: "bad_code", text: expect.stringContaining("Ask for a new one") });
    const seen = await ok(ben, { do: "preview", code: typed });
    expect(seen).toMatchObject({ className: "Microeconomics", topic: "Exam 2", friend: "Ann" });
    expect(await act(ben, { do: "join", code: typed, name: "ann", seen: seen as never })).toMatchObject({ code: "name_taken" });
    await ok(ben, { do: "join", code: typed, name: "Ben", seen: seen as never });
    // waiting: he sees that he waits, and nothing of the room
    expect(await act(ben, { do: "room", room })).toMatchObject({ ok: true, room: null, waiting: true });
    expect((await ok(ben, { do: "list" })).rooms).toMatchObject([{ className: "Microeconomics", friend: "Ann", waiting: true }]);
    expect(await act(ben, { do: "say", room, text: "hi" })).toMatchObject({ ok: false });
    expect(await act(cat, { do: "join", code: typed, name: "Cat" })).toMatchObject({ code: "bad_code" }); // used
    expect((await ok(ann, { do: "list" })).rooms).toMatchObject([{ knock: "Ben" }]); // seen from outside the room too
    expect((await see(ann, room)).waiting).toEqual({ id: uid("b"), name: "Ben" });
    await ok(ann, { do: "let_in", room, id: uid("b"), yes: true });
    expect(await see(ben, room)).toMatchObject({ className: "Microeconomics", topic: "Exam 2", friend: "Ann", myName: "Ben", creator: false, waiting: null, full: true });
    expect(await act(ann, { do: "invite", room })).toMatchObject({ code: "room_full" });
    await clear();
  });
  it("turned away: out at once, and told", async () => {
    const room = String((await ok(ann, { do: "create", className: "Micro", topic: "", name: "Ann" })).id);
    const { code } = await ok(ann, { do: "invite", room });
    await ok(ben, { do: "join", code: String(code), name: "Ben" });
    await ok(ann, { do: "let_in", room, id: uid("b"), yes: false });
    expect(await act(ben, { do: "room", room })).toMatchObject({ code: "not_in_room" });
    expect((await ok(ann, { do: "invite", room })).code).not.toBe(code); // (that one was used)
    await clear();
  });
  it("they talk: each sees who said it, in order, once, however often they look", async () => {
    const { room } = await together();
    for (let i = 0; i < 4; i++) (await ok(ann, { do: "say", room, text: `a${i}` }), await ok(ben, { do: "say", room, text: `b${i}` }), await see(ben, room));
    const bodies = (v: RoomView) => v.lines.map((l) => `${l.who}:${l.body}`);
    expect(bodies(await see(ann, room))).toEqual(["me:a0", "friend:b0", "me:a1", "friend:b1", "me:a2", "friend:b2", "me:a3", "friend:b3"]);
    expect(bodies(await see(ben, room))).toEqual(["friend:a0", "me:b0", "friend:a1", "me:b1", "friend:a2", "me:b2", "friend:a3", "me:b3"]);
    expect(await act(ann, { do: "say", room, text: "   " })).toMatchObject({ code: "empty" });
    expect(await act(ann, { do: "say", room, text: "x".repeat(4001) })).toMatchObject({ code: "too_long" });
    await ok(ann, { do: "say", room, text: `it's "fine" \\ <b>bold</b> $x^2$ 🙂` });
    expect((await see(ben, room)).lines.at(-1)!.body).toBe(`it's "fine" \\ <b>bold</b> $x^2$ 🙂`);
    await clear();
  });
  it("a quiz: no answer is seen, or hinted at, before both have locked one in", async () => {
    const { room } = await together("Supply");
    await ok(ann, { do: "make", room, kind: "quiz", className: "Micro", text: "supply" });
    const quiz = async (f: Friends) => (await see(f, room)).things.find((t) => t.kind === "quiz") as RoomThing;
    const item = (await quiz(ben)).id;
    expect(await ok(ann, { do: "answer", item, answer: { picks: [0, 0] } })).toMatchObject({ shown: false });
    const bens = await quiz(ben);
    expect(bens.shown).toBe(false);
    expect(bens).not.toHaveProperty("theirAnswer");
    expect(JSON.stringify(bens)).not.toContain("picks");
    await ok(ann, { do: "answer", item, answer: { picks: [1, 0] } }); // she may still change hers
    expect((await quiz(ann)).myAnswer).toEqual({ picks: [1, 0] });
    expect(await act(ann, { do: "milo", room, how: "over", item })).toMatchObject({ code: "not_ready" }); // Milo doesn't give it away either
    expect(await ok(ben, { do: "answer", item, answer: { picks: [0, 1] } })).toMatchObject({ shown: true });
    expect(await quiz(ann)).toMatchObject({ shown: true, myAnswer: { picks: [1, 0] }, theirAnswer: { picks: [0, 1] } });
    expect(await quiz(ben)).toMatchObject({ shown: true, myAnswer: { picks: [0, 1] }, theirAnswer: { picks: [1, 0] } });
    expect(await act(ben, { do: "answer", item, answer: { picks: [1, 1] } })).toMatchObject({ code: "already_revealed" });
    await ok(ben, { do: "milo", room, how: "over", item });
    const last = pg.asked.at(-1)!.messages[0].content;
    expect(last).toContain('<answer by="Ann">{"picks":[1,0]}');
    expect(last).toContain('<answer by="Ben">{"picks":[0,1]}');
    expect((await see(ann, room)).lines.at(-1)).toMatchObject({ who: "milo", name: "Milo" });
    await clear();
  });
  it("the project: both add, each changes only their own, both can keep a copy", async () => {
    const { room } = await together();
    await ok(ann, { do: "piece", room, title: "Intro", text: "We looked at rent." });
    await ok(ben, { do: "piece", room, title: "Data", text: "Rent rose 12%." });
    const v = await see(ben, room), anns = v.things[0];
    expect(v.things.map((t) => [t.title, t.mine])).toEqual([["Intro", false], ["Data", true]]);
    await act(ben, { do: "take", room, item: anns.id });
    expect((await see(ann, room)).things).toHaveLength(2); // not his to take
    await ok(ann, { do: "take", room, item: anns.id });
    expect((await see(ben, room)).things.map((t) => t.title)).toEqual(["Data"]);
    await ok(ann, { do: "share", room, id: "n:1" });
    expect((await see(ben, room)).things.at(-1)).toMatchObject({ kind: "guide", title: "Lecture 9 notes", by: "Ann" });
    expect(await act(ann, { do: "share", room, id: "n:999" })).toMatchObject({ ok: false });
    await ok(ben, { do: "keep", title: "Our project", className: "Micro", text: "all of it" });
    expect(pg.kept.at(-1)).toEqual({ title: "Our project", course: "Micro", body: "all of it" });
    await clear();
  });
  it("a third student with the room's id gets nothing at all", async () => {
    const { room, code } = await together();
    await ok(ann, { do: "say", room, text: "secret" });
    await ok(ann, { do: "piece", room, title: "P", text: "secret" });
    for (const a of [{ do: "room", room }, { do: "say", room, text: "x" }, { do: "piece", room, text: "x" }, { do: "milo", room, how: "ask" }, { do: "leave", room }, { do: "close", room }, { do: "invite", room }, { do: "let_in", room, id: uid("c"), yes: true }] as FriendAsk[]) expect((await act(cat, a)).ok, a.do).toBe(false);
    expect(await act(cat, { do: "join", code, name: "Cat" })).toMatchObject({ code: "bad_code" });
    expect((await ok(cat, { do: "list" })).rooms).toEqual([]);
    await expect(pg.asUser("a", `insert into public.study_room_messages (room_id, kind, body) values ('${room}', 'milo', 'I am Milo')`)).rejects.toMatchObject({ code: "not_in_room" }); // nobody can pretend to be him
    await clear();
  });
  it("leaving: the one who stays is told, keeps the room, and nobody new gets in; a closed room is gone for both", async () => {
    const { room } = await together();
    await ok(ben, { do: "leave", room });
    expect(await act(ben, { do: "room", room })).toMatchObject({ code: "not_in_room" });
    expect(await see(ann, room)).toMatchObject({ friend: "", full: false });
    expect(await act(ann, { do: "invite", room })).toMatchObject({ code: "someone_left" });
    await clear();
    const two = await together();
    expect(await act(ben, { do: "close", room: two.room })).toMatchObject({ code: "not_creator" });
    await ok(ann, { do: "close", room: two.room });
    expect(await act(ben, { do: "room", room: two.room })).toMatchObject({ code: "not_in_room", text: expect.stringContaining("closed") });
    expect((await ok(ben, { do: "list" })).rooms).toEqual([]);
  });
  it("eleven wrong codes: he is told to wait", async () => {
    let last: { code?: string } = {};
    for (let i = 0; i < 11; i++) last = await act(cat, { do: "preview", code: "ZZZZZZ" });
    expect(last.code).toBe("too_many_tries");
  });
});
