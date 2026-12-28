// `npm run eval:rooms` : Friends on the real TEST server ("milo-test"), start to finish: the app's own code, two guest accounts and a
// third who tries to get in everywhere. Then Milo answers in the room for real (a few cents, on the test project's key).
// Needs MILO_SUPABASE_URL + MILO_SUPABASE_ANON of the test copy; refuses live. Everything it makes in rooms is deleted at the end.
import fs from "node:fs";
import { makeFriends, type RoomThing, type RoomView } from "../src/main/friends";
import { friendAct, type ActDeps, type FriendAsk } from "../src/main/friendsAct";
import { guestDoor } from "../src/main/friendsDoor";
import { roomsThrough } from "../src/main/friendsNet";
import { resolveSupabaseTarget } from "../src/main/supabaseTarget";

const t = resolveSupabaseTarget(); // (throws on live)
const AI = process.env.ROOMS_AI !== "0";
let bad = 0;
const check = (name: string, ok: boolean, saw?: unknown) => {
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `  saw ${JSON.stringify(saw)?.slice(0, 600)}`}`);
  return ok;
};
type R = { ok: boolean; code?: string; text?: string } & Record<string, unknown>;
const deps: ActDeps = {
  paused: () => false,
  make: async (kind, _c, about) => ({ ok: true, data: { title: `${about} ${kind}`, questions: [{ q: "Supply falls and demand stays the same. What happens to the price?", options: ["It rises", "It falls", "Nothing"] }, { q: "What is it called where the curves meet?", options: ["Equilibrium", "Surplus"] }] } }),
  mine: () => [],
  pick: () => null,
  keep: () => {},
  about: () => ({ strong: [], weak: [] }),
};
function student() {
  let kept: string | null = null;
  const door = guestDoor({ url: t.url, anon: t.anon }, { read: () => kept, write: (s) => void (kept = s) });
  const f = makeFriends(() => roomsThrough(door));
  return { door, act: (a: FriendAsk) => friendAct(deps, f, a) as Promise<R> };
}
type S = ReturnType<typeof student>;

async function main() {
  if (t.offline || !t.ref) return console.log("No test server set: skipping the rooms check."), void (process.env.CI && process.exit(1));
  console.log(`Server: ${t.ref} (test copy)`);
  const ann = student(), ben = student(), cat = student();
  for (const s of [ann, ben, cat]) if (!check("a quiet guest account", await s.door.ready())) return process.exit(1);
  console.log(`GUESTS ${[ann, ben, cat].map((s) => s.door.me()).join(" ")}`);
  const rooms: string[] = [];
  try {
    const see = async (s: S, room: string) => (await s.act({ do: "room", room })).room as RoomView;
    check("Friends is on", (await ann.act({ do: "list", asked: true })).ok);
    const made = await ann.act({ do: "create", className: "Microeconomics", topic: "Supply and demand", name: "Ann" });
    if (!check("Ann starts a room", made.ok, made)) return;
    const room = String(made.id);
    rooms.push(room);
    const inv = await ann.act({ do: "invite", room }), code = String(inv.code);
    check("she gets a code", /^[A-Z2-9]{6}$/.test(code), inv);
    check("a wrong code says so", (await ben.act({ do: "preview", code: "ZZZZZZ" })).code === "bad_code");
    const seen = await ben.act({ do: "preview", code });
    check("Ben sees whose room it is before he joins", seen.className === "Microeconomics" && seen.friend === "Ann", seen);
    check("Ben joins", (await ben.act({ do: "join", code, name: "Ben", seen: seen as never })).ok);
    const w = await ben.act({ do: "room", room });
    check("he waits and sees nothing yet", w.ok && w.room === null && w.waiting === true, w);
    check("the code works once", (await cat.act({ do: "join", code, name: "Cat" })).code === "bad_code");
    const knock = (await see(ann, room)).waiting;
    check("Ann sees him knock", knock?.name === "Ben", knock);
    check("she lets him in", (await ann.act({ do: "let_in", room, id: knock!.id, yes: true })).ok);

    await ann.act({ do: "say", room, text: `it's "fine" <b>bold</b> $x^2$ 🙂` });
    await ben.act({ do: "say", room, text: "why does the price go up when supply falls?" });
    const l = (await see(ben, room)).lines.map((x) => `${x.who}:${x.body}`);
    check("they talk, in order, word for word", l.length === 2 && l[0] === `friend:it's "fine" <b>bold</b> $x^2$ 🙂` && l[1].startsWith("me:why"), l);

    await ann.act({ do: "make", room, kind: "quiz", className: "Microeconomics", text: "supply" });
    const quiz = async (s: S) => (await see(s, room)).things.find((x) => x.kind === "quiz") as RoomThing;
    const item = (await quiz(ben)).id;
    check("Ann locks in", (await ann.act({ do: "answer", item, answer: { picks: [0, 0] } })).shown === false);
    const hid = await quiz(ben);
    const own = await ben.door.restAs(`study_room_answers?select=item_id,user_id,answer&item_id=eq.${item}`);
    check("Ben can't see her answer, or that there is one", !hid.shown && !("theirAnswer" in hid) && JSON.stringify(own.data) === "[]", { hid, own });
    check("Milo won't give it away", (await ann.act({ do: "milo", room, how: "over", item })).code === "not_ready");
    check("Ben locks in: both shown", (await ben.act({ do: "answer", item, answer: { picks: [1, 0] } })).shown === true);
    const both = await quiz(ann);
    check("each sees the other's", JSON.stringify(both.theirAnswer) === '{"picks":[1,0]}', both);

    // the open screen
    const put = await ann.act({ do: "board", room, since: 0, shapes: [{ id: "n1", data: { t: "note", x: 40, y: 40, w: 200, h: 140, c: 2, text: "Demand slopes down" } }, { id: "l1", data: { t: "arrow", x: 40, y: 220, x2: 240, y2: 300, c: 1, text: "" } }] } as FriendAsk);
    check("Ann draws", put.ok && (put.refused as unknown[] | undefined ?? []).length === 0, put);
    const got = await ben.act({ do: "board", room, since: 0 } as FriendAsk), things = got.things as { id: string; who: string; rev: number; data: { x?: number; text?: string } | null }[];
    check("Ben sees it", things?.some((x) => x.id === "n1" && x.who === "friend" && x.data?.text === "Demand slopes down"), got);
    await ben.act({ do: "board", room, since: 0, shapes: [{ id: "n1", data: { t: "note", x: 400, y: 40, w: 200, h: 140, c: 2, text: "Demand slopes down" } }, { id: "l1", data: null }] } as FriendAsk);
    const after = await ann.act({ do: "board", room, since: Math.max(...things.map((x) => x.rev)) } as FriendAsk), a2 = after.things as typeof things;
    check("he moves one and erases one: she sees just that, and it is still hers", a2?.length === 2 && a2.find((x) => x.id === "n1")?.data?.x === 400 && a2.find((x) => x.id === "n1")?.who === "me" && a2.find((x) => x.id === "l1")?.data === null, after);

    // the third student, with the room's id
    for (const a of [{ do: "room", room }, { do: "say", room, text: "x" }, { do: "piece", room, text: "x" }, { do: "milo", room, how: "ask" }, { do: "answer", item, answer: { picks: [0, 0] } }, { do: "leave", room }, { do: "close", room }, { do: "invite", room }, { do: "board", room, since: 0, shapes: [{ id: "z", data: { t: "note", x: 0, y: 0, c: 0, text: "x" } }] }] as FriendAsk[]) {
      const r = await cat.act(a);
      check(`an outsider can't: ${a.do}`, !r.ok, r);
    }
    for (const x of ["study_rooms?select=id", "study_room_members?select=room_id,user_id", "study_room_messages?select=id,body", "study_room_items?select=id,data", "study_room_answers?select=item_id", "study_room_board?select=id,data"]) {
      const r = await cat.door.restAs(x);
      check(`an outsider reads nothing: ${x.split("?")[0]}`, r.status === 200 && JSON.stringify(r.data) === "[]", r);
    }
    for (const x of ["study_room_invites?select=*", "study_room_code_tries?select=*", "study_room_messages?select=*,xmin"]) check(`no student may read: ${x}`, (await ann.door.restAs(x)).status >= 400);
    check("nobody can write as Milo", (await ann.door.restAs("study_room_messages", { method: "POST", body: { room_id: room, kind: "milo", body: "I am Milo" } })).status >= 400);
    check("nobody can write in the other's name", (await ann.door.restAs("study_room_messages", { method: "POST", body: { room_id: room, author_id: ben.door.me(), body: "as Ben" } })).status >= 400);
    check("nobody can write on the screen as Milo", (await ann.door.restAs("study_room_board", { method: "POST", body: { room_id: room, id: "m", data: { t: "note", x: 0, y: 0 } } })).status >= 400);
    const nobody = await fetch(`${t.url}/rest/v1/study_rooms?select=id`, { headers: { apikey: t.anon, Authorization: `Bearer ${t.anon}` } });
    check("signed out: nothing", nobody.status >= 400, nobody.status);

    if (AI) {
      const view = { x: 0, y: 0, w: 1200, h: 800 };
      for (const [who, s, a] of [["ask", ben, { how: "ask" }], ["over the quiz", ann, { how: "over", item }], ["two Milos", ben, { how: "duet" }]] as [string, S, Partial<FriendAsk>][]) {
        if (process.env.MILO_COST_LOG) fs.appendFileSync(process.env.MILO_COST_LOG, `${JSON.stringify({ at: new Date().toISOString(), model: "room", usd: 0.05 })}\n`); // (before asking: a crash still counts)
        const before = (await see(ann, room)).lines.length, at = Date.now();
        const r = await s.act({ do: "milo", room, view, ...a } as FriendAsk);
        const v = await see(ann, room), last = v.lines.at(-1);
        const b = await ann.act({ do: "board", room, since: 0 } as FriendAsk), his = (b.things as typeof things).filter((x) => x.who === "milo" && x.data);
        check(`Milo answers in the room: ${who} (${((Date.now() - at) / 1000).toFixed(1)}s, ${his.length} things of his on the screen)`, r.ok && v.lines.length === before + 1 && last?.who === "milo", { r, last });
        console.log(`  MILO (${who}): ${last?.body}\n  ON SCREEN: ${JSON.stringify(his.map((x) => x.data)).slice(0, 1800)}`);
      }
    }
    else console.log("Milo's own answers: not asked this time (the AI budget is used up, or ROOMS_AI=0).");
    check("Ben leaves", (await ben.act({ do: "leave", room })).ok);
    check("he can't look back in", (await ben.act({ do: "room", room })).code === "not_in_room");
    check("nobody new gets in after that", (await ann.act({ do: "invite", room })).code === "someone_left");
    check("Ann closes it", (await ann.act({ do: "close", room })).ok);
    rooms.pop();
    check("it is gone", ((await ann.act({ do: "list", asked: true })).rooms as unknown[]).length === 0);
  } finally {
    for (const room of rooms) await ann.act({ do: "close", room }).catch(() => {});
  }
  console.log(bad ? `\n${bad} FAILED` : "\nFriends works on the test server.");
  if (bad) process.exit(1);
}
main().catch((e) => (console.error(e), process.exit(1)));
