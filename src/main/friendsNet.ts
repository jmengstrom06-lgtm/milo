// The room's real server: Supabase, as the signed-in student (row-level security decides everything).
import { restAs, backend, userId } from "./account";
import type { Door } from "./friendsDoor";
import { askPath, RoomError, roomCode, type RoomServer } from "./friends";
import { ROOM_HOWS } from "./roomMilo";

/** The rooms, through one door: the student's own account, or the test server's (friendsDoor.ts). */
export function roomsThrough(door: Door): RoomServer {
  const call = async (path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<unknown> => {
    const r = await door.restAs(path, init);
    if (r.status < 200 || r.status > 299) throw new RoomError(roomCode(r.status, r.data));
    return r.data;
  };
  return {
    me: door.me,
    rpc: (name, args) => call(`rpc/${name}`, { method: "POST", body: args }),
    select: async (t, a) => {
      const r = await call(askPath(t, a));
      return Array.isArray(r) ? r : [];
    },
    insert: async (t, row) => void (await call(t, { method: "POST", body: row, prefer: "return=minimal" })),
    remove: async (id) => void (await call(`study_room_items?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" })),
    milo: async (room, how, item, look) => {
      if (!ROOM_HOWS.includes(how)) throw new RoomError("milo_failed");
      const res = await door.backend("room", { body: JSON.stringify({ room_id: room, how, ...(item ? { item_id: item } : {}), ...(look ? { view: look.view, picture: look.picture } : {}) }), signal: AbortSignal.timeout(60_000) }).catch(() => null);
      if (!res) throw new RoomError("offline");
      if (res.ok) return;
      const e = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "";
      throw new RoomError(e === "no_route" ? "milo_off" : e === "limit" ? "milo_limit" : e === "month_limit" ? "milo_month" : ["not_in_room", "too_many_messages", "not_ready"].includes(e) ? e : "milo_failed");
    },
  };
}
export const realRooms = roomsThrough({ me: userId, restAs, backend });
