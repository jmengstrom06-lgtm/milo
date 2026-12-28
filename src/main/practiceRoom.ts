// A room to try Friends in, on this Mac only, with a pretend friend named Sam. Nothing goes to a server and nobody else is
// in it. It keeps the same rules the real one has for what you can see here (wait to be let in, answers hidden until both
// have answered). Only offered while Friends isn't switched on.
import { randomUUID } from "node:crypto";
import { RoomError, type RoomServer } from "./friends";
import { ROOM_CODE_LETTERS } from "./roomCode";
import { boundsOf, fromMilo, freeSpot, type Placed, type Shape } from "./roomBoard";
import { roomLine, type RoomHow, type RoomSeen } from "./roomMilo";

const ME = "you", SAM = "sam";
/** Sam's own code, to try the other way in. */
export const SAMS_CODE = "SAM222";
type Row = Record<string, unknown>;
type Room = { room: Row; people: Row[]; lines: Row[]; items: Row[]; answers: Row[]; code: string; board: Map<string, Row>; rev: number; drew: number };

const HELLO = ["Hey! Ready when you are.", "Okay, that makes sense. Can you put it in your own words? I'll do the next one.", "Wait, how did you get that part?", "Let's quiz each other on it.", "Got it. Your turn."];

/** One room as it is kept on this Mac (ownScreens.ts). */
export type KeptRoom = Omit<Room, "board" | "code"> & { board: Row[] };
/** What a screen without a topic is about, for the list: the first file's name or first words on it. */
const firstWords = (things: unknown[]) => {
  const l = things as { title?: unknown; text?: unknown }[], hit = l.find((d) => typeof d?.title === "string" && d.title.trim())?.title ?? l.find((d) => typeof d?.text === "string" && d.text.trim())?.text;
  const line = String(hit ?? "").trim().split("\n")[0].replace(/[$*]/g, "");
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
};
/** Pictures on one screen, all together: about 100 pages. It is saved whole. */
const PICS_MOST = 40e6;
export type LocalRooms = RoomServer & { has: (id: string) => boolean; /** the open screens there are, newest first */ all: () => { id: string; className: string; topic: string; at: string; things: number }[] };

/** `alone`: no Sam. The same room as a student's own open screen, kept on this Mac: an answer is shown at once, since nobody waits. */
export function makePracticeRoom(o: { milo: (seen: RoomSeen, how: RoomHow, item?: string) => Promise<unknown>; later?: (f: () => void, ms: number) => void; now?: () => number; alone?: { start: KeptRoom[]; changed: (id: string, room: () => KeptRoom | null) => void } }): LocalRooms {
  const rooms = new Map<string, Room>((o.alone?.start ?? []).map((k) => [String(k.room.id), { ...k, code: "", board: new Map(k.board.map((x) => [String(x.id), x])) }]));
  const keep = (id: string) => {
    const r = rooms.get(id);
    if (r) r.room.used_at = new Date((o.now ?? Date.now)()).toISOString();
    o.alone?.changed(id, () => {
      const now = rooms.get(id);
      return now ? { room: now.room, people: now.people, lines: now.lines.slice(-1000), items: now.items, answers: now.answers, rev: now.rev, drew: now.drew, board: [...now.board.values()].filter((x) => !x.gone && !String(x.id).startsWith("ptr-")) } : null;
    });
  };
  const later = o.later ?? ((f, ms) => void setTimeout(f, ms));
  let tick = 0;
  const stamp = () => new Date((o.now ?? Date.now)()).toISOString().replace("Z", String(tick++ % 1000).padStart(3, "0") + "Z"); // always later than the one before
  const person = (id: string, u: string, name: string, status: string): Row => ({ room_id: id, user_id: u, display_name: name, status, joined_at: stamp() });
  const active = (r: Room, u: string) => r.people.some((p) => p.user_id === u && p.status === "active");
  const mine = (id: unknown) => {
    const r = rooms.get(String(id));
    if (!r || !active(r, ME)) throw new RoomError("not_in_room");
    return r;
  };
  const make = (cls: string, topic: string) => {
    const id = randomUUID();
    const r: Room = { room: { id, class_name: cls, topic: topic || null, created_by: ME, created_at: stamp() }, people: [], lines: [], items: [], answers: [], code: "", board: new Map(), rev: 0, drew: 0 };
    rooms.set(id, r);
    return r;
  };
  const line = (r: Room, kind: "student" | "milo", u: string | null, name: string, body: string) => void r.lines.push({ id: randomUUID(), room_id: r.room.id, author_id: u, author_name: name, kind, body, created_at: stamp() });
  const sam = (r: Room, body: string, ms: number) => later(() => rooms.has(String(r.room.id)) && active(r, SAM) && active(r, ME) && line(r, "student", SAM, "Sam", body), ms);
  const show = (r: Room, item: Row) => {
    const who = r.people.filter((p) => p.status === "active").map((p) => p.user_id);
    if ((who.length > 1 || o.alone) && who.every((u) => r.answers.some((a) => a.item_id === item.id && a.user_id === u))) item.revealed_at ??= stamp();
  };
  /** What Sam puts on the table himself. */
  const samPuts = (r: Room, title: string, data: Record<string, unknown>, ms: number) =>
    later(() => rooms.has(String(r.room.id)) && active(r, SAM) && r.items.push({ id: randomUUID(), room_id: r.room.id, added_by: SAM, added_by_name: "Sam", kind: "guide", title, data, created_at: stamp(), revealed_at: null }), ms);
  /** Sam plays along: he shows a list that fits yours, teaches when it's his turn, and says back what you taught. */
  const samJoins = (r: Room, item: Row) => {
    const d = (item.data ?? {}) as { about?: boolean; strong?: string[]; weak?: string[]; teach?: boolean; topic?: string; adderTeaches?: boolean; explain?: string };
    if (d.about && !r.items.some((i) => i.added_by === SAM && (i.data as { about?: boolean }).about)) samPuts(r, "About me", { about: true, strong: [d.weak?.[0] ?? "the big ideas"], weak: [d.strong?.[0] ?? "the hard problems"] }, 2500);
    if (d.teach && !d.adderTeaches) samPuts(r, "Taught", { explain: item.id, text: `Okay, ${d.topic}. (Sam is pretend, so this is a stand-in.) I start with what it means in plain words, then I do one small example, then I check it.` }, 5000);
    if (d.explain) samPuts(r, "Said back", { back: d.explain, text: "So you start with the main idea, then work it through step by step. I'm still not sure when you'd use it, though." }, 5000);
  };
  const draw = (r: Room, u: string | null, id: string, data: unknown) => {
    const had = r.board.get(id);
    if (data === null && (!had || had.gone)) return;
    const core = (d: unknown) => JSON.stringify({ ...(d as object), x: 0, y: 0, x2: 0, y2: 0, w: 0, h: 0, c: 0, m: 0 });
    const same = !!had && !had.gone && data !== null && core(had.data) === core(data), m = same ? (had!.data as { m?: unknown }).m : undefined; // (moved: whoever made it still made it)
    r.board.set(id, { room_id: r.room.id, id, added_by: had && !had.gone && (data === null || same) ? had.added_by : u, data: data === null ? {} : m ? { ...(data as object), m } : data, gone: data === null, rev: ++r.rev });
  };
  const placed = (r: Room): Placed[] => {
    const name = (u: unknown) => (u === null ? "Milo" : String(r.people.find((p) => p.user_id === u)?.display_name ?? "someone"));
    return [...r.board.values()].filter((x) => !x.gone).sort((a, b) => Number(a.rev) - Number(b.rev)).map((x) => ({ id: String(x.id), by: name(x.added_by), milo: x.added_by === null, data: x.data as Shape }));
  };
  /** Sam uses the screen too: he comes over to what you drew, and asks about it. */
  const samDraws = (r: Room, last: Shape) => {
    const n = ++r.drew, b = boundsOf(last), here = () => rooms.has(String(r.room.id)) && active(r, SAM);
    if (!active(r, SAM) || last.t === "ptr" || last.t === "card") return;
    const go = (ms: number, x: number, y: number) => later(() => here() && draw(r, SAM, "ptr-sam", { t: "ptr", x, y }), ms);
    go(900, b.x + b.w + 60, b.y + b.h + 40);
    if (n !== 2 && n % 8) return;
    go(2200, b.x + b.w + 20, b.y + b.h / 2);
    later(() => {
      if (!here()) return;
      const at = freeSpot({ w: 200, h: 110 }, placed(r).map((p) => boundsOf(p.data)), { x: b.x - 60, y: b.y - 90, w: b.w + 600, h: b.h + 500 });
      draw(r, SAM, `sam-${n}`, { t: "note", x: at.x, y: at.y, w: 200, h: 110, c: 4, text: n === 2 ? "Oh nice. Why does that part work?" : "Can you do one more like this?" });
    }, 3600);
  };
  const samAnswers = (r: Room, item: Row) =>
    later(() => {
      if (!r.items.includes(item) || !active(r, SAM) || r.answers.some((a) => a.item_id === item.id && a.user_id === SAM)) return;
      const qs = (item.data as { questions?: { options?: unknown[] }[] }).questions;
      r.answers.push({ item_id: item.id, user_id: SAM, answer: Array.isArray(qs) ? { picks: qs.map((q, i) => (i * 2 + 1) % Math.max(1, q.options?.length ?? 1)) } : { text: "I got as far as setting it up, but I'm not sure about the last step." } });
      show(r, item);
    }, 6000);

  const rpc: Record<string, (a: Record<string, string>) => unknown> = {
    study_room_draw: (a) => {
      const r = mine(a.p_room), l = a.p_shapes as unknown as { id: string; data: Shape | null }[];
      if (l.some((x) => x.data && !r.board.has(x.id)) && [...r.board.values()].filter((x) => !x.gone).length + l.length > 4000) throw new RoomError("screen_full");
      const pics = (x: unknown[]) => x.reduce((n: number, d) => n + (typeof (d as { src?: unknown } | null)?.src === "string" ? (d as { src: string }).src.length : 0), 0);
      if (pics(l.map((x) => (r.board.has(x.id) ? null : x.data))) && pics([...r.board.values()].map((x) => (x.gone ? null : x.data))) + pics(l.map((x) => x.data)) > PICS_MOST) throw new RoomError("screen_full");
      for (const x of l) {
        const fresh = !r.board.has(x.id);
        draw(r, ME, x.id, x.data);
        if (fresh && x.data) samDraws(r, x.data);
      }
      return null;
    },
    study_room_create: (a) => {
      const r = make(a.p_class_name, a.p_topic);
      r.people.push(person(String(r.room.id), ME, a.p_display_name, "active"));
      return r.room.id;
    },
    study_room_invite: (a) => {
      const r = mine(a.p_room);
      if (o.alone) throw new RoomError("off");
      if (r.people.length > 1) throw new RoomError("room_full");
      const code = Array.from({ length: 6 }, () => ROOM_CODE_LETTERS[Math.floor(Math.random() * ROOM_CODE_LETTERS.length)]).join("");
      r.code = code;
      later(() => rooms.has(String(r.room.id)) && r.code === code && r.people.length < 2 && void (r.code = "", r.people.push(person(String(r.room.id), SAM, "Sam", "waiting"))), 5000); // Sam "types it in"
      return { code, expires_at: new Date((o.now ?? Date.now)() + 15 * 60_000).toISOString() };
    },
    study_room_preview: (a) => (a.p_code === SAMS_CODE ? { ok: true, class_name: "Practice class", topic: "Supply and demand", inviter_name: "Sam" } : { ok: false, error: "bad_code" }),
    study_room_join: (a) => {
      if (a.p_code !== SAMS_CODE) return { ok: false, error: "bad_code" };
      const r = make("Practice class", "Supply and demand"), id = String(r.room.id);
      r.room.created_by = SAM;
      r.people.push(person(id, SAM, "Sam", "active"), person(id, ME, a.p_display_name, "waiting"));
      later(() => {
        const p = r.people.find((x) => x.user_id === ME);
        if (!p) return;
        p.status = "active";
        sam(r, HELLO[0], 1500);
      }, 4000);
      return { ok: true, room_id: id, status: "waiting" };
    },
    study_room_accept: (a) => {
      const r = mine(a.p_room), p = r.people.find((x) => x.user_id === a.p_user && x.status === "waiting");
      if (!p) throw new RoomError("not_waiting");
      p.status = "active";
      sam(r, HELLO[0], 1500);
      for (const i of r.items) if (i.kind === "quiz" || i.kind === "problem") samAnswers(r, i);
      return null;
    },
    study_room_decline: (a) => {
      const r = mine(a.p_room), n = r.people.length;
      r.people = r.people.filter((x) => !(x.user_id === a.p_user && x.status === "waiting"));
      if (r.people.length === n) throw new RoomError("not_waiting");
      return null;
    },
    study_room_leave: (a) => (rooms.delete(a.p_room), null),
    study_room_close: (a) => {
      if (mine(a.p_room).room.created_by !== ME) throw new RoomError("not_creator");
      return rooms.delete(a.p_room), null;
    },
    study_room_answer: (a) => {
      const r = [...rooms.values()].find((x) => x.items.some((i) => i.id === a.p_item)), item = r?.items.find((i) => i.id === a.p_item);
      if (!r || !item || !active(r, ME)) throw new RoomError("not_in_room");
      const had = r.answers.find((x) => x.item_id === item.id && x.user_id === ME);
      if (item.revealed_at && had) throw new RoomError("already_revealed");
      if (had) had.answer = a.p_answer;
      else r.answers.push({ item_id: item.id, user_id: ME, answer: a.p_answer });
      show(r, item);
      return !!item.revealed_at;
    },
  };
  /** What row-level security would let you read. */
  const readable = (t: string): Row[] => {
    const all = [...rooms.values()], open = all.filter((r) => active(r, ME));
    if (t === "study_rooms") return open.map((r) => r.room);
    if (t === "study_room_members") return all.flatMap((r) => (active(r, ME) ? r.people : r.people.filter((p) => p.user_id === ME)));
    if (t === "study_room_messages") return open.flatMap((r) => r.lines);
    if (t === "study_room_board") return open.flatMap((r) => [...r.board.values()]);
    if (t === "study_room_items") return open.flatMap((r) => r.items);
    return open.flatMap((r) => r.answers.filter((a) => a.user_id === ME || (r.items.find((i) => i.id === a.item_id)?.revealed_at && r.answers.some((x) => x.item_id === a.item_id && x.user_id === ME))));
  };
  return {
    has: (id) => rooms.has(id),
    all: () => [...rooms.values()].map((r) => ({ id: String(r.room.id), className: String(r.room.class_name), topic: String(r.room.topic || firstWords([...r.board.values()].filter((x) => !x.gone).map((x) => x.data))), at: String(r.room.used_at ?? r.room.created_at), things: [...r.board.values()].filter((x) => !x.gone && !String(x.id).startsWith("ptr-")).length + r.items.length + r.lines.length })).sort((a, b) => (a.at < b.at ? 1 : -1)),
    me: () => ME,
    rpc: async (name, args) => {
      const a = args as Record<string, string>, r = rpc[name](a);
      const shapes = (args as { p_shapes?: { id: string }[] }).p_shapes; // (where my pointer is, is nothing to keep)
      if (!shapes || shapes.some((x) => !x.id.startsWith("ptr-"))) keep(String(a.p_room ?? (name === "study_room_create" ? r : [...rooms.values()].find((x) => x.items.some((i) => i.id === a.p_item))?.room.id)));
      return r;
    },
    select: async (t, q) => {
      let l = readable(t).filter((x) => Object.entries(q.eq ?? {}).every(([k, v]) => x[k] === v) && Object.entries(q.in ?? {}).every(([k, v]) => v.includes(String(x[k]))) && Object.entries(q.gte ?? {}).every(([k, v]) => String(x[k]) >= v) && Object.entries(q.gt ?? {}).every(([k, v]) => Number(x[k]) > Number(v)));
      if (q.order) l = [...l].sort((a, b) => (typeof a[q.order!] === "number" ? Number(a[q.order!]) - Number(b[q.order!]) : String(a[q.order!]) < String(b[q.order!]) ? -1 : 1) * (q.desc ? -1 : 1));
      return l.slice(0, q.limit ?? l.length).map((x) => ({ ...x }));
    },
    insert: async (t, row) => {
      const r = mine(row.room_id), name = String(r.people.find((p) => p.user_id === ME)!.display_name);
      if (t === "study_room_messages") {
        line(r, "student", ME, name, String(row.body));
        if (!/\bmilo\b/i.test(String(row.body))) sam(r, HELLO[1 + (r.lines.filter((l) => l.author_id === ME).length % (HELLO.length - 1))], 3500);
      } else {
        const item: Row = { id: randomUUID(), added_by: ME, added_by_name: name, created_at: stamp(), revealed_at: null, ...row };
        r.items.push(item);
        if (active(r, SAM)) samJoins(r, item);
        if ((item.kind === "quiz" || item.kind === "problem") && active(r, SAM)) samAnswers(r, item);
      }
      keep(String(row.room_id));
    },
    remove: async (id) => {
      for (const r of rooms.values()) if (active(r, ME)) if (r.items.some((i) => i.id === id && i.added_by === ME)) (r.items = r.items.filter((i) => i.id !== id)), (r.answers = r.answers.filter((a) => a.item_id !== id)), keep(String(r.room.id));
    },
    milo: async (id, how, itemId, look) => {
      const r = mine(id), item = r.items.find((i) => i.id === itemId);
      const names = r.people.filter((p) => p.status === "active").map((p) => String(p.display_name));
      const board = placed(r), me = String(r.people.find((p) => p.user_id === ME)!.display_name);
      const got = await o.milo(
        {
          className: String(r.room.class_name),
          topic: String(r.room.topic ?? ""),
          names,
          board,
          asker: me,
          picture: look?.picture,
          lines: r.lines.slice(-40).map((l) => ({ by: String(l.author_name), milo: l.kind === "milo", body: String(l.body) })),
          things: r.items.map((i) => ({ id: String(i.id), by: String(i.added_by_name), kind: String(i.kind), title: String(i.title), data: i.data })),
          answers: item?.revealed_at ? r.answers.filter((a) => a.item_id === itemId).map((a) => ({ by: String(r.people.find((p) => p.user_id === a.user_id)?.display_name), answer: a.answer })) : [],
        },
        how,
        itemId
      );
      const did = fromMilo(got, board, { view: look?.view ?? { x: 0, y: 0, w: 1200, h: 800 }, batch: randomUUID().slice(0, 8), me: names[1] === me ? 1 : 0, both: how === "duet", ...(how === "over" && itemId ? { over: itemId } : {}) });
      if (!did.say && !did.shapes.length) throw new RoomError("milo_failed");
      if (!rooms.has(id)) return;
      for (const s of did.shapes) draw(r, null, s.id, s.data);
      line(r, "milo", null, "Milo", roomLine(did.say) || "It's on the screen.");
      keep(id);
    },
  };
}
