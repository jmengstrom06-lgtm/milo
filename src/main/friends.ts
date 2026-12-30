// Friends: two students, one room, one Milo. This is one student's side of it. Every rule (who may read, one use per code,
// answers hidden until both have answered) is the server's (supabase/migrations/20261226000000_study_rooms.sql); this only
// asks, and says plainly what came back. The server is passed in, so tests run it against the real rules on a throwaway
// Postgres (tests/friendsTwo.test.ts), and a student can try it with a pretend friend (practiceRoom.ts).
import { cleanShape, markOfMilo, type MiloMark, type Shape } from "./roomBoard";
import { ROOM_LINE_MAX, type RoomHow, type RoomLook } from "./roomMilo";
import { tidyRoomCode } from "./roomCode";
import { nextMonth, resetsAt } from "./limitWords";

export type Table = "study_rooms" | "study_room_members" | "study_room_messages" | "study_room_items" | "study_room_answers" | "study_room_board";
export type Ask = { cols: string[]; eq?: Record<string, string>; in?: Record<string, string[]>; gte?: Record<string, string>; gt?: Record<string, string>; order?: string; desc?: boolean; limit?: number };
export type RoomServer = {
  /** the signed-in student, or null */
  me: () => string | null;
  rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  select: (t: Table, q: Ask) => Promise<Record<string, unknown>[]>;
  insert: (t: "study_room_messages" | "study_room_items", row: Record<string, unknown>) => Promise<void>;
  remove: (id: string) => Promise<void>;
  milo: (room: string, how: RoomHow, item?: string, look?: RoomLook) => Promise<void>;
};
/** A failure with the server's own word for it. */
export class RoomError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

const q = (v: string) => encodeURIComponent(v);
/** One look as a PostgREST address. (pure) */
export function askPath(t: string, a: Ask): string {
  const p = [`select=${a.cols.join(",")}`];
  for (const [k, v] of Object.entries(a.eq ?? {})) p.push(`${k}=eq.${q(v)}`);
  for (const [k, v] of Object.entries(a.in ?? {})) p.push(`${k}=in.(${v.map((x) => q(`"${x.replace(/["\\]/g, "")}"`)).join(",")})`);
  for (const [k, v] of Object.entries(a.gte ?? {})) p.push(`${k}=gte.${q(v)}`);
  for (const [k, v] of Object.entries(a.gt ?? {})) p.push(`${k}=gt.${q(v)}`);
  if (a.order) p.push(`order=${a.order}.${a.desc ? "desc" : "asc"}`);
  if (a.limit) p.push(`limit=${a.limit}`);
  return `${t}?${p.join("&")}`;
}
/** What went wrong, in one word the app knows. (pure) */
export function roomCode(status: number, data: unknown): string {
  const d = (data ?? {}) as { code?: string; message?: string };
  if (status === 0) return "offline";
  if (status === 401) return "signed_out";
  if (d.code === "PGRST202" || d.code === "PGRST205" || d.code === "42P01" || d.code === "42883") return "off"; // the tables or functions aren't there
  if (d.code === "P0001" && /^[a-z_]{3,40}$/.test(d.message ?? "")) return d.message!; // raised by the rules
  if (d.code === "42501") return "not_in_room"; // refused by row-level security
  return "failed";
}

export type RoomKind = "guide" | "cards" | "quiz" | "problem";
export type RoomLine = { id: string; who: "me" | "friend" | "milo"; name: string; body: string; at: string };
/** What a friend's app sent, as plain data: words, numbers, lists. Nothing that can break the page that shows it. (pure) */
export function tame(v: unknown, deep = 0): unknown {
  if (typeof v === "string") return v.slice(0, 100_000);
  if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return v;
  if (!v || typeof v !== "object" || deep > 5) return null;
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => tame(x, deep + 1));
  return Object.fromEntries(Object.entries(v).filter(([k]) => !/^(toString|valueOf|toJSON|constructor|__proto__|then|\$\$typeof)$/.test(k)).slice(0, 50).map(([k, x]) => [k, tame(x, deep + 1)]));
}
export type RoomThing = { id: string; kind: RoomKind; title: string; data: Record<string, unknown>; mine: boolean; by: string; at: string; shown: boolean; myAnswer?: unknown; theirAnswer?: unknown };
export type RoomView = { id: string; className: string; topic: string; myName: string; friend: string; waiting: { id: string; name: string } | null; creator: boolean; full: boolean; /** my own screen, on this Mac: nobody else is ever in it */ alone?: true; lines: RoomLine[]; things: RoomThing[] };
/** One thing on the open screen. data null: erased. */
export type BoardThing = { id: string; rev: number; who: "me" | "friend" | "milo"; data: Shape | null; m?: MiloMark };
export type RoomRow = { id: string; className: string; topic: string; friend: string; waiting: boolean; /** someone with my code wants to come in */ knock: string; at: string };
export type Out<T> = ({ ok: true } & T) | { ok: false; code: string; text: string };

/** The server's words, in Milo's. */
export const SAYS: Record<string, string> = {
  paused: "Milo is paused. Turn him back on first.",
  off: "Friends isn't switched on yet.",
  offline: "I can't reach the room. Check your wifi.",
  signed_out: "Sign in first, so your friend knows it's you.",
  bad_code: "That code doesn't work. They last 15 minutes and work once. Ask for a new one.",
  too_many_tries: "That's a lot of tries. Wait 10 minutes and ask for a new code.",
  already_in_room: "You're already in that room.",
  too_many_rooms: "You're in 10 rooms already. Leave one first.",
  name_taken: "Your friend has the same name. Add an initial to yours.",
  bad_name: "I need a name with letters in it, up to 40. No emoji or email, and not Milo.",
  bad_text: "That has a character I can't use, or it's too long.",
  someone_left: "Someone left this room, so nobody new can come in. Start a new one.",
  room_full: "This room is full.",
  not_waiting: "They aren't waiting any more.",
  not_in_room: "This room is closed, or you're not in it any more.",
  not_creator: "Only the one who started the room can close it.",
  too_many_messages: "This room is full of messages. Start a new one.",
  too_many_items: "There are 200 things in this room. Take some off first.",
  screen_full: "This screen is full. Erase some things, or start a new one.",
  bad_shapes: "That can't go on the screen.",
  already_revealed: "You both answered already.",
  bad_answer: "That answer is too long.",
  too_long: "That's too long for one message. Send it in two.",
  too_big: "That's too big to share. Try a shorter one.",
  empty: "There's nothing in it yet.",
  not_ready: "You both have to answer first.",
  milo_off: "Milo can't talk in rooms yet.",
  get milo_month() { return `You've used up this month's AI, so Milo can't answer here. He's back ${nextMonth()}.`; },
  get milo_limit() { return `Milo is out of answers for today. He's back at ${resetsAt()}.`; },
  milo_failed: "Milo couldn't answer. Ask him again.",
};
export const FAILED = "That didn't work. Try again.";
const sayOf = (code: string) => SAYS[code] ?? FAILED;

const LINES = 200, BOARD_ROWS = 400, OFF_REST = 24 * 3600_000;
const COLS = {
  room: ["id", "class_name", "topic", "created_by", "created_at"],
  member: ["room_id", "user_id", "display_name", "status", "joined_at"],
  line: ["id", "room_id", "author_id", "author_name", "kind", "body", "created_at"],
  item: ["id", "room_id", "added_by", "added_by_name", "kind", "title", "data", "created_at", "revealed_at"],
  answer: ["item_id", "user_id", "answer"],
};
const str = (v: unknown) => (typeof v === "string" ? v : "");
const byTime = (a: { at: string; id: string }, b: { at: string; id: string }) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1);

type Kept = { lines: Map<string, RoomLine>; last: string; items: Map<string, Record<string, unknown>>; answers: Map<string, Map<string, unknown>> };

export function makeFriends(server: () => RoomServer) {
  // what this Mac already has of each room (memory only): a look every few seconds asks for what is new
  const kept = new Map<string, Kept>();
  const seenWaiting = new Map<string, { className: string; topic: string; friend: string }>(); // a room I wait at shows me nothing yet: from its preview
  const codes = new Map<string, { code: string; until: string }>(); // the code I already sent: asking again for a new one would kill it
  let offAt = 0; // the server said Friends isn't on: the looks the app makes by itself stop asking (Dec 28: 19 times in 20 minutes)
  const forget = (id: string) => (kept.delete(id), codes.delete(id), void seenWaiting.delete(id));

  async function out<T extends object>(f: (s: RoomServer, me: string) => Promise<T>): Promise<Out<T>> {
    try {
      const s = server(), me = s.me();
      if (!me) throw new RoomError("signed_out");
      const r = await f(s, me);
      offAt = 0;
      return { ok: true, ...r };
    } catch (e) {
      const code = e instanceof RoomError ? e.code : "failed";
      if (code === "off") offAt = Date.now();
      return code === "known_off" ? { ok: false, code: "off", text: sayOf("off") } : { ok: false, code, text: sayOf(code) };
    }
  }
  /** {ok:false, error} is how the code calls say no. */
  const good = (r: unknown): Record<string, unknown> => {
    const o = (r ?? {}) as Record<string, unknown>;
    if (o.ok === false) throw new RoomError(str(o.error) || "failed");
    return o;
  };

  return {
    /** The rooms I'm in or waiting at, newest first. `asked`: the student opened Friends. Any other look, while it is known
     *  to be off, is answered here: the server is asked once, then again when they come to look (or tomorrow). */
    list: (asked = false) =>
      out(async (s, me) => {
        if (!asked && offAt && Date.now() - offAt < OFF_REST) throw new RoomError("known_off");
        const mine = await s.select("study_room_members", { cols: COLS.member, eq: { user_id: me } });
        const ids = mine.filter((m) => m.status === "active").map((m) => str(m.room_id));
        const [rooms, people] = ids.length ? await Promise.all([s.select("study_rooms", { cols: COLS.room, in: { id: ids } }), s.select("study_room_members", { cols: COLS.member, in: { room_id: ids } })]) : [[], []];
        for (const p of people) if (p.user_id !== me) codes.delete(str(p.room_id)); // (used)
        for (const id of kept.keys()) if (!ids.includes(id)) kept.delete(id);
        const rows: RoomRow[] = mine.map((m) => {
          const id = str(m.room_id), r = rooms.find((x) => x.id === id), w = seenWaiting.get(id);
          const friend = people.find((p) => p.room_id === id && p.user_id !== me && p.status === "active");
          return { id, className: str(r?.class_name) || w?.className || "A room", topic: str(r?.topic) || w?.topic || "", friend: str(friend?.display_name) || w?.friend || "", waiting: m.status === "waiting", knock: str(people.find((p) => p.room_id === id && p.status === "waiting")?.display_name), at: str(m.joined_at) };
        });
        return { rooms: rows.sort((a, b) => (a.at < b.at ? 1 : -1)) };
      }),
    create: (className: string, topic: string, name: string) => out(async (s) => ({ id: str(await s.rpc("study_room_create", { p_class_name: className, p_topic: topic, p_display_name: name })) })),
    invite: (room: string) =>
      out(async (s) => {
        const had = codes.get(room);
        if (had && Date.parse(had.until) - Date.now() > 60_000) return had;
        const r = good(await s.rpc("study_room_invite", { p_room: room })), c = { code: str(r.code), until: str(r.expires_at) };
        codes.set(room, c);
        return c;
      }),
    /** Whose code is it? Nothing is joined yet. */
    preview: (typed: string) =>
      out(async (s) => {
        const code = tidyRoomCode(typed);
        if (!code) throw new RoomError("bad_code"); // (can't be one: it isn't counted as a try)
        const r = good(await s.rpc("study_room_preview", { p_code: code }));
        return { className: str(r.class_name), topic: str(r.topic), friend: str(r.inviter_name) };
      }),
    join: (typed: string, name: string, seen: { className: string; topic: string; friend: string }) =>
      out(async (s) => {
        const code = tidyRoomCode(typed);
        if (!code) throw new RoomError("bad_code");
        const id = str(good(await s.rpc("study_room_join", { p_code: code, p_display_name: name })).room_id);
        seenWaiting.set(id, { className: str(seen?.className).slice(0, 120), topic: str(seen?.topic).slice(0, 200), friend: str(seen?.friend).slice(0, 40) });
        return { id };
      }),
    letIn: (room: string, user: string, yes: boolean) => out(async (s) => (codes.delete(room), await s.rpc(yes ? "study_room_accept" : "study_room_decline", { p_room: room, p_user: user }), {})),
    leave: (room: string) => out(async (s) => (await s.rpc("study_room_leave", { p_room: room }), forget(room), {})),
    close: (room: string) => out(async (s) => (await s.rpc("study_room_close", { p_room: room }), forget(room), {})),
    say: (room: string, body: string) =>
      out(async (s) => {
        const b = body.trim();
        if (!b) throw new RoomError("empty");
        if (b.length > ROOM_LINE_MAX) throw new RoomError("too_long");
        await s.insert("study_room_messages", { room_id: room, body: b });
        return {};
      }),
    /** Something of mine on the table. Both can read all of it, so nothing hidden may be in it. */
    put: (room: string, kind: RoomKind, title: string, data: Record<string, unknown>) =>
      out(async (s) => {
        if (new TextEncoder().encode(JSON.stringify(data)).length > 90_000) throw new RoomError("too_big");
        await s.insert("study_room_items", { room_id: room, kind, title: title.replace(/\s+/g, " ").trim().slice(0, 200) || "Untitled", data });
        return {};
      }),
    take: (room: string, item: string) => out(async (s) => (await s.remove(item), kept.get(room)?.items.delete(item), {})),
    answer: (item: string, answer: unknown) => out(async (s) => ({ shown: (await s.rpc("study_room_answer", { p_item: item, p_answer: answer })) === true })),
    milo: (room: string, how: RoomHow, item?: string, look?: RoomLook) => out(async (s) => (await s.milo(room, how, item, look), {})),
    /** What changed on the open screen since the last look, and what I changed. One trip for both. */
    board: (room: string, since: number, mine: { id: string; data: unknown }[]) =>
      out(async (s, me) => {
        const refused: string[] = []; // (told, so it is never left on my screen as if it were up)
        const put = mine.slice(0, 60).flatMap((x) => {
          const data = x.data === null ? null : cleanShape(x.data);
          const id = x.id.startsWith("ptr-") ? `ptr-${me}`.slice(0, 40) : x.id; // one pointer each, however often the room is opened
          if (/^[A-Za-z0-9_-]{1,40}$/.test(id) && (data || x.data === null)) return [{ id, data }];
          return refused.push(x.id), [];
        });
        if (put.length) await s.rpc("study_room_draw", { p_room: room, p_shapes: put });
        const rows = await s.select("study_room_board", { cols: ["id", "added_by", "data", "gone", "rev"], eq: { room_id: room }, gt: { rev: String(Math.max(0, Math.floor(since) || 0)) }, order: "rev", limit: BOARD_ROWS });
        const things = rows.map((x): BoardThing => {
          const who = x.added_by === null ? "milo" : x.added_by === me ? "me" : "friend", m = who === "milo" ? markOfMilo(x.data) : null; // (nobody but the server can make something Milo's)
          return { id: str(x.id), rev: Number(x.rev), who, data: x.gone ? null : cleanShape(x.data), ...(m ? { m } : {}) };
        });
        return { things, rev: things.at(-1)?.rev ?? since, more: rows.length === BOARD_ROWS, ...(refused.length ? { refused, say: SAYS.bad_shapes } : {}) };
      }),

    /** Everything in the room, as it is now. */
    room: (id: string) =>
      out(async (s, me): Promise<{ room: RoomView | null; waiting?: true }> => {
        const [rooms, people] = await Promise.all([s.select("study_rooms", { cols: COLS.room, eq: { id } }), s.select("study_room_members", { cols: COLS.member, eq: { room_id: id } })]);
        const mine = people.find((p) => p.user_id === me), r = rooms[0];
        if (people.length > 1) codes.delete(id); // (used: it works once)
        if (mine?.status === "waiting") return { room: null, waiting: true };
        if (!mine || !r) throw (forget(id), new RoomError("not_in_room"));
        const k: Kept = kept.get(id) ?? { lines: new Map(), last: "", items: new Map(), answers: new Map() };
        kept.set(id, k);
        const [lines, items] = await Promise.all([
          k.last ? s.select("study_room_messages", { cols: COLS.line, eq: { room_id: id }, gte: { created_at: k.last }, order: "created_at", limit: LINES }) : s.select("study_room_messages", { cols: COLS.line, eq: { room_id: id }, order: "created_at", desc: true, limit: LINES }),
          s.select("study_room_items", { cols: ["id", "revealed_at"], eq: { room_id: id }, order: "created_at" }),
        ]);
        for (const l of lines) {
          // told apart by kind and id, never by name
          const who = l.kind === "milo" ? "milo" : l.author_id === me ? "me" : "friend";
          k.lines.set(str(l.id), { id: str(l.id), who, name: str(l.author_name), body: str(l.body), at: str(l.created_at) });
          if (str(l.created_at) > k.last) k.last = str(l.created_at);
        }
        const ids = items.map((i) => str(i.id)), fresh = ids.filter((x) => !k.items.has(x));
        if (fresh.length) for (const x of await s.select("study_room_items", { cols: COLS.item, in: { id: fresh } })) k.items.set(str(x.id), x);
        for (const x of [...k.items.keys()]) if (!ids.includes(x)) (k.items.delete(x), k.answers.delete(x));
        for (const i of items) if (k.items.has(str(i.id))) k.items.get(str(i.id))!.revealed_at = i.revealed_at;
        // answers still missing here: mine, and (once shown) everyone's
        const open = ids.filter((x) => {
          const it = k.items.get(x), a = k.answers.get(x);
          return it && (it.kind === "quiz" || it.kind === "problem") && (!a?.has(me) || !it.revealed_at || a.size < 2);
        });
        if (open.length) {
          const got = await s.select("study_room_answers", { cols: COLS.answer, in: { item_id: open } });
          for (const x of open) k.answers.set(x, new Map(got.filter((g) => g.item_id === x).map((g) => [str(g.user_id), g.answer])));
        }
        const friend = people.find((p) => p.user_id !== me && p.status === "active"), waits = people.find((p) => p.status === "waiting");
        const things = ids
          .map((x) => k.items.get(x))
          .filter((x): x is Record<string, unknown> => !!x)
          .map((x): RoomThing => {
            const a = k.answers.get(str(x.id)), theirs = [...(a ?? [])].find(([u]) => u !== me);
            const data = x.data && typeof x.data === "object" && !Array.isArray(x.data) ? (tame(x.data) as Record<string, unknown>) : {};
            return { id: str(x.id), kind: x.kind as RoomKind, title: str(x.title), data, mine: x.added_by === me, by: str(x.added_by_name), at: str(x.created_at), shown: !!x.revealed_at, ...(a?.has(me) ? { myAnswer: a.get(me) } : {}), ...(x.revealed_at && theirs ? { theirAnswer: tame(theirs[1]) } : {}) };
          });
        return {
          room: {
            id,
            className: str(r.class_name),
            topic: str(r.topic),
            myName: str(mine.display_name),
            friend: str(friend?.display_name),
            waiting: waits ? { id: str(waits.user_id), name: str(waits.display_name) } : null,
            creator: r.created_by === me,
            full: people.length > 1,
            lines: [...k.lines.values()].sort(byTime),
            things: things.sort(byTime),
          },
        };
      }),
  };
}
export type Friends = ReturnType<typeof makeFriends>;
