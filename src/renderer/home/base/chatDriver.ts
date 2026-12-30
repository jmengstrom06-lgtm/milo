// The window's half of keeping chats the same on every device (the other half: src/main/chatSync.ts). It says which chats it
// has, sends the ones it is asked for, and puts what comes in into the list. (tests/chatSyncPg.test.ts runs both halves.)
import type { ChatAsk, ChatSay } from "../../../main/chatSync";
import { stamp } from "../../../main/chatShape";
import { forgotAt, forgotWaits, setClock, setForgot, type PastChat } from "./chats";

const GONE = "milo.home.chats.gone";
/** The chats they deleted here that the account hasn't been told about yet. */
export const goneChats = (): string[] => {
  try {
    const l = JSON.parse(localStorage.getItem(GONE) || "[]") as unknown;
    return Array.isArray(l) ? l.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const setGone = (l: string[]) => {
  try {
    if (l.length) localStorage.setItem(GONE, JSON.stringify(l));
    else localStorage.removeItem(GONE);
  } catch {
    /* (full: it is a few letters, and the chats themselves make room) */
  }
};
export const noteGone = (ids: string[]) => ids.length && setGone([...new Set([...goneChats(), ...ids])]);

/** No room in the account: everything works as it did on this Mac. */
export const ROOM_LINE = "Your account is full, so some new things stay only on this Mac. Delete old chats to make room.";
/** Settings: where their chats are. Said only right after the account and this Mac had the same chats, with an email. */
export const keptLine = (s: ChatSay["state"] | ""): string =>
  s === "ok" ? "Your chats, the files in them, your notes, dates and saved homework are kept in your account, so they're on every device you sign in on. When you ask Milo something, the words go to the AI that answers. Delete a chat and it's gone everywhere." : "";

/** Time to look for something new? Every 20 seconds in the first 2 minutes after they came back or something changed, then once a
 *  minute; every 3 minutes while they work in another window. (pure) */
export const dueLook = (now: number, l: { used: number; last: number }, focused: boolean): boolean => now - l.last >= (!focused ? 180e3 : now - l.used <= 120e3 ? 20e3 : 60e3) - 1000;

export type Driver = { now: () => Promise<void>; changed: () => void; stop: () => void };
export function chatDriver(o: {
  ask: (a: ChatAsk) => Promise<ChatSay | null>;
  chats: () => PastChat[];
  /** how many chats are kept here, and the time of the oldest when there is no room for more (else 0) */
  room: () => { most: number; oldest: number };
  /** put these in and take those out, write the list down, and then call `done` */
  take: (down: PastChat[], gone: string[], done: () => void) => void;
  state?: (s: ChatSay["state"], full: boolean) => void;
  /** how far the server's clock is ahead of this one's, at every answer */
  clock?: (ahead: number) => void;
  wait?: number;
}): Driver {
  const stamps = new WeakMap<PastChat, string>();
  const of = (c: PastChat) => stamps.get(c) ?? (stamps.set(c, stamp(c)), stamps.get(c)!);
  let running = false, again = false, off = false, timer: ReturnType<typeof setTimeout> | null = null;
  const round = async () => {
    let want: string[] = [], ack = 0;
    for (let i = 0; i < 60 && !off; i++) {
      const l = o.chats(), asked = new Set(l.map((c) => c.id)), waits = forgotWaits(), told = waits ? 0 : forgotAt(), gone = goneChats(), out = new Set(gone), r = await o.ask({ have: Object.fromEntries(l.filter((c) => !out.has(c.id)).map((c) => [c.id, of(c)])), chats: l.filter((c) => want.includes(c.id) && !out.has(c.id)), gone, files: [...new Set(l.flatMap((c) => c.files?.map((f) => f.id) ?? []))], forgot: told, ...(ack ? { ack } : {}), ...o.room() }).catch(() => null);
      if (!r || off) return;
      o.state?.(r.state, !!r.full);
      if (r.ahead !== undefined) setClock(r.ahead), o.clock?.(r.ahead);
      if (r.forgot > forgotAt() || (r.state === "ok" && told && forgotAt() === told && r.forgot)) setForgot(r.forgot);
      if (r.goneOk.length) setGone(goneChats().filter((id) => !r.goneOk.includes(id)));
      ack = 0;
      if (r.down.length || r.gone.length) {
        const off2 = new Set([...goneChats(), ...r.goneOk]); // (deleted here while it was on its way)
        const done = await new Promise<boolean>((yes) => {
          const t = setTimeout(() => yes(false), 5000);
          const still = new Set(o.chats().map((c) => c.id)); // (one that left the full list meanwhile stays out: only what is new in it came)
          o.take(r.down.filter((c) => !off2.has(c.id) && (still.has(c.id) || !asked.has(c.id))), r.gone, () => (clearTimeout(t), setTimeout(() => yes(true), 0)));
        });
        if (!done) return;
        ack = r.ack;
      }
      want = r.want;
      if (r.state !== "ok" && !ack) return;
      if (!want.length && !r.more && !ack && !(waits && !forgotWaits() && r.state === "ok")) return;
    }
  };
  const now = async () => {
    if (off) return;
    if (running) return void (again = true);
    running = true;
    try {
      do ((again = false), await round());
      while (again && !off);
    } finally {
      running = false;
    }
  };
  return {
    now,
    changed: () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void now(), o.wait ?? 4000);
    },
    stop: () => ((off = true), timer && clearTimeout(timer), undefined),
  };
}
