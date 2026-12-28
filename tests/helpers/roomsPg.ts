// The real study room rules on a throwaway Postgres, and the app's own Friends code on top of it, one per pretend student.
// (The same way tests/studyRoomsSql.test.ts starts it. Never touches any Supabase project.)
import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeFriends, RoomError, roomCode, type RoomServer } from "../../src/main/friends";
import { friendAct, type ActDeps, type FriendAsk } from "../../src/main/friendsAct";
import { fromMilo, type Placed } from "../../src/main/roomBoard";
import { roomPrompt, type RoomSeen } from "../../src/main/roomMilo";

const ROOT = path.join(__dirname, "../..");
export function pgBin(): string | null {
  const fromPath = spawnSync("sh", ["-c", "command -v initdb"], { encoding: "utf8" }).stdout.trim();
  if (fromPath) return path.dirname(fromPath);
  const base = "/usr/lib/postgresql";
  const v = fs.existsSync(base) ? fs.readdirSync(base).filter((x) => fs.existsSync(path.join(base, x, "bin", "initdb"))).sort((a, b) => Number(b) - Number(a)) : [];
  return v.length ? path.join(base, v[0], "bin") : null;
}
const lit = (v: unknown) => (v === null || v === undefined ? "null" : `'${(typeof v === "string" ? v : JSON.stringify(v)).replace(/'/g, "''")}'`);
export const uid = (n: string) => `00000000-0000-4000-8000-0000000000${n.charCodeAt(0).toString(16)}`;

export function startRooms() {
  const bin = pgBin()!, dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-pg-two-")), root = process.getuid?.() === 0;
  if (root) execFileSync("chown", ["postgres", dir]);
  const as = (cmd: string, args: string[]) => (root ? ["runuser", ["-u", "postgres", "--", path.join(bin, cmd), ...args]] : [path.join(bin, cmd), args]) as [string, string[]];
  const run = (cmd: string, args: string[], input?: string) => execFileSync(...as(cmd, args), { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], cwd: dir });
  const port = String(56000 + Math.floor(Math.random() * 900)), data = path.join(dir, "data");
  run("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8", "--no-instructions"]);
  run("pg_ctl", ["-D", data, "-w", "-o", `-k ${dir} -p ${port} -c listen_addresses=''`, "-l", path.join(dir, "log"), "start"]);
  const PSQL = ["-h", dir, "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-X", "-q", "-A", "-t"];
  const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
  run("psql", PSQL, [read("supabase/tests/supabase-shim.sql"), "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;", read("supabase/migrations/20261226000000_study_rooms.sql"), read("supabase/migrations/20261228000000_study_room_board.sql"), ...["a", "b", "c"].map((n) => `insert into auth.users (id, email) values ('${uid(n)}', '${n}@x.edu');`)].join("\n"));

  const sql = (q: string) =>
    new Promise<string>((ok, no) => {
      const [c, a] = as("psql", PSQL);
      const p = execFile(c, a, { encoding: "utf8", cwd: dir, maxBuffer: 1e8 }, (e, out, err) => {
        if (!e) return ok(out.trim());
        const m = err.match(/ERROR:\s+(\w{5}): ([^\n]*)/);
        no(new RoomError(roomCode(m ? 400 : 500, m ? { code: m[1], message: m[2] } : {}))); // (as PostgREST hands it to the app)
      });
      p.stdin!.end(q);
    });
  /** As this student, exactly the way the real server runs it. */
  const asUser = (n: string, q: string, role = "authenticated") => sql(`set role ${role}; set request.jwt.claims = '${JSON.stringify({ sub: uid(n), role })}'; ${q};`);
  const rows = async (q: Promise<string>) => JSON.parse((await q) || "[]") as Record<string, unknown>[];

  /** What the AI was asked, each time. It answers with a fixed line. */
  const asked: { system: string; messages: { content: string | unknown[] }[] }[] = [];
  /** what the pretend AI shows on the screen, if a test wants it to */
  const shows: { next: unknown[] } = { next: [] };
  const server = (n: string): RoomServer => ({
    me: () => uid(n),
    rpc: async (name, args) => {
      const out = await asUser(n, `select coalesce(to_json(x), 'null'::json) from (select public.${name}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(", ")}) as x) s`);
      return out ? JSON.parse(out) : null;
    },
    select: (t, a) => {
      const w = [...Object.entries(a.eq ?? {}).map(([k, v]) => `${k} = ${lit(v)}`), ...Object.entries(a.in ?? {}).map(([k, v]) => `${k} in (${v.map(lit).join(",") || "null"})`), ...Object.entries(a.gte ?? {}).map(([k, v]) => `${k} >= ${lit(v)}`), ...Object.entries(a.gt ?? {}).map(([k, v]) => `${k} > ${lit(v)}`)];
      return rows(asUser(n, `select coalesce(json_agg(x), '[]') from (select ${a.cols.join(",")} from public.${t}${w.length ? ` where ${w.join(" and ")}` : ""}${a.order ? ` order by ${a.order} ${a.desc ? "desc" : "asc"}` : ""}${a.limit ? ` limit ${a.limit}` : ""}) x`));
    },
    insert: async (t, row) => void (await asUser(n, `insert into public.${t} (${Object.keys(row).join(",")}) values (${Object.values(row).map(lit).join(",")})`)),
    remove: async (id) => void (await asUser(n, `delete from public.study_room_items where id = ${lit(id)}`)),
    // the server's own part (backend/milo/index.ts "room"), with a pretend AI: read as the student, written as Milo
    milo: async (room, how, item, look) => {
      const people = await rows(asUser(n, `select coalesce(json_agg(x), '[]') from (select user_id, display_name from public.study_room_members where room_id = ${lit(room)} and status = 'active' order by joined_at) x`));
      if (!people.some((p) => p.user_id === uid(n))) throw new RoomError("not_in_room");
      const [r] = await rows(asUser(n, `select json_agg(x) from (select class_name, topic from public.study_rooms where id = ${lit(room)}) x`));
      const lines = await rows(asUser(n, `select coalesce(json_agg(x), '[]') from (select author_name, kind, body from public.study_room_messages where room_id = ${lit(room)} order by created_at) x`));
      const things = await rows(asUser(n, `select coalesce(json_agg(x), '[]') from (select id, added_by_name, kind, title, data, revealed_at from public.study_room_items where room_id = ${lit(room)}) x`));
      if (how === "over" && !things.find((t) => t.id === item)?.revealed_at) throw new RoomError("not_ready");
      const answers = item ? await rows(asUser(n, `select coalesce(json_agg(x), '[]') from (select user_id, answer from public.study_room_answers where item_id = ${lit(item)}) x`)) : [];
      const seen: RoomSeen = { className: String(r.class_name), topic: String(r.topic ?? ""), names: people.map((p) => String(p.display_name)), lines: lines.map((l) => ({ by: String(l.author_name), milo: l.kind === "milo", body: String(l.body) })), things: things.map((t) => ({ id: String(t.id), by: String(t.added_by_name), kind: String(t.kind), title: String(t.title), data: t.data })), answers: answers.map((a) => ({ by: String(people.find((p) => p.user_id === a.user_id)?.display_name), answer: a.answer })) };
      const board = (await rows(asUser(n, `select coalesce(json_agg(x), '[]') from (select id, added_by, data from public.study_room_board where room_id = ${lit(room)} and not gone order by rev) x`))).map((x) => ({ id: x.id, by: String(people.find((p) => p.user_id === x.added_by)?.display_name ?? "Milo"), milo: !x.added_by, data: x.data })) as Placed[];
      asked.push(roomPrompt({ ...seen, board, picture: look?.picture, asker: String(people.find((p) => p.user_id === uid(n))?.display_name) }, how, item));
      const did = fromMilo([{ type: "tool_use", name: "board", input: { say: "", show: shows.next } }], board, { view: look?.view ?? { x: 0, y: 0, w: 1200, h: 800 }, batch: Math.random().toString(36).slice(2, 10), me: people[1]?.user_id === uid(n) ? 1 : 0, both: how === "duet" });
      for (const s of did.shapes) await asUser(n, `insert into public.study_room_board (room_id, id, data) values (${lit(room)}, ${lit(s.id)}, ${lit(s.data)})`, "service_role");
      await asUser(n, `insert into public.study_room_messages (room_id, kind, body) values (${lit(room)}, 'milo', ${lit(`Milo (${how}): think of price as a signal. $Q_d = Q_s$ is where they meet.`)})`, "service_role");
    },
  });
  const kept: { title: string; course: string; body: string }[] = [];
  const deps: ActDeps = {
    paused: () => false,
    make: async (kind, _c, about) => ({ ok: true, data: { title: `${about} ${kind}`, questions: [{ q: "What happens to price when supply falls?", options: ["It rises", "It falls", "Nothing"] }, { q: "Where do the curves meet?", options: ["Equilibrium", "Surplus"] }], cards: [{ front: "Elastic?", back: "Buyers react a lot to price" }, { front: "Shortage?", back: "Price is below equilibrium" }], text: "Demand slopes down.\nSupply slopes up." } }),
    mine: () => [{ id: "n:1", title: "Lecture 9 notes", what: "Microeconomics" }],
    pick: (id) => (id === "n:1" ? { kind: "guide", title: "Lecture 9 notes", data: { text: "Price floors make a surplus." } } : null),
    keep: (n) => void kept.push(n),
    about: () => ({ strong: ["Adjusting entries", "Bank reconciliation"], weak: ["Depreciation"] }),
  };
  return {
    server,
    friends: (n: string) => makeFriends(() => server(n)),
    act: (f: ReturnType<typeof makeFriends>, a: FriendAsk) => friendAct(deps, f, a),
    asUser,
    sql,
    asked,
    shows,
    kept,
    stop: () => {
      try {
        run("pg_ctl", ["-D", data, "-m", "immediate", "stop"]);
      } catch {
        /* already down */
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
