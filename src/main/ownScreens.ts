// The student's own open screens: the same room as Friends, for one, kept on this Mac only (userData/screens, a file each).
// Nothing in it goes anywhere, except what Milo is asked about it.
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import type { RoomHow, RoomSeen } from "./roomMilo";
import { makePracticeRoom, type KeptRoom, type LocalRooms } from "./practiceRoom";

const NAME = /^[0-9a-f-]{36}\.json$/;
/** What is on the disk, checked: one bad file never takes the others with it. */
export function loadScreens(dir: string): KeptRoom[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => NAME.test(n));
  } catch {
    return []; // none yet
  }
  return names.flatMap((n) => {
    try {
      const k = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")) as KeptRoom;
      const ok = k?.room && String(k.room.id) === n.slice(0, -5) && [k.people, k.lines, k.items, k.answers, k.board].every(Array.isArray) && Number.isFinite(k.rev);
      if (ok) return [k];
      throw new Error("shape");
    } catch {
      bb("screens", "unreadable", {});
      try {
        fs.renameSync(path.join(dir, n), path.join(dir, `${n}.bad`)); // kept aside, never deleted
      } catch {
        /* next time */
      }
      return [];
    }
  });
}
/** The screens, and `flush` for when the app quits. */
export function ownScreens(o: { dir: () => string; milo: (seen: RoomSeen, how: RoomHow, item?: string) => Promise<unknown>; wait?: number }): LocalRooms & { flush: () => void } {
  const waiting = new Map<string, () => KeptRoom | null>();
  let timer: NodeJS.Timeout | null = null, writing: string | null = null, big = 0, flushed = 0;
  const known = new Map<string, () => KeptRoom | null>(); // (how to get each one, for the quit that comes while it is being written)
  /** The usual save: the disk never holds the app up. A screen full of pictures is written less often. */
  const save = async () => {
    timer = null;
    if (writing) return void later();
    big = 0;
    for (const [id, room] of [...waiting]) {
      waiting.delete(id);
      writing = id;
      const before = flushed;
      const file = path.join(o.dir(), `${id}.json`);
      try {
        const r = room();
        if (r) {
          const all = JSON.stringify(r);
          big = Math.max(big, all.length);
          await fs.promises.mkdir(o.dir(), { recursive: true });
          await fs.promises.writeFile(`${file}.part`, all, { mode: 0o600 });
          if (room() && before === flushed) fs.renameSync(`${file}.part`, file); // (all of it or none of it)
          else await fs.promises.rm(`${file}.part`, { force: true }); // (deleted, or saved at quit, while it was being written)
        } else await fs.promises.rm(file, { force: true });
      } catch (e) {
        bb("screens", "save_failed", { code: (e as NodeJS.ErrnoException).code ?? "" });
        if (!waiting.has(id)) waiting.set(id, room); // still waiting: tried again with the next change
      }
    }
    writing = null;
  };
  const later = () => void (timer ??= setTimeout(() => void save(), Math.max(o.wait ?? 1200, Math.min(5000, big / 2000))));
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    flushed++;
    if (writing && !waiting.has(writing)) waiting.set(writing, known.get(writing)!);
    for (const [id, room] of waiting) {
      const file = path.join(o.dir(), `${id}.json`);
      try {
        const r = room();
        if (r) {
          fs.mkdirSync(o.dir(), { recursive: true });
          fs.writeFileSync(`${file}.new`, JSON.stringify(r), { mode: 0o600 });
          fs.renameSync(`${file}.new`, file); // (all of it or none of it)
        } else fs.rmSync(file, { force: true });
        waiting.delete(id);
      } catch (e) {
        bb("screens", "save_failed", { code: (e as NodeJS.ErrnoException).code ?? "" }); // still waiting: tried again with the next change
      }
    }
  };
  const s = makePracticeRoom({
    milo: o.milo,
    alone: {
      start: loadScreens(o.dir()),
      changed: (id, room) => {
        waiting.set(id, room);
        known.set(id, room);
        later();
      },
    },
  });
  return { ...s, flush };
}
