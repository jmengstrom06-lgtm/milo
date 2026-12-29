// What each click on the Friends page does, with everything it needs from the app passed in (friendsIpc.ts wires it; the tests
// run it for two pretend students).
import { FAILED, SAYS, type Friends, type Out, type RoomKind } from "./friends";
import { PICTURE, ROOM_HOWS, viewOf, type RoomHow } from "./roomMilo";

export type Made = { title?: unknown; questions?: unknown; text?: unknown; cards?: unknown };
const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
/** What the AI made, checked, or null when it isn't one. (pure) */
export function madeData(kind: RoomKind, m: Made): Record<string, unknown> | null {
  if (kind === "quiz") {
    const questions = (Array.isArray(m.questions) ? m.questions : [])
      .map((x) => ({ q: str(x?.q, 600), options: (Array.isArray(x?.options) ? x.options : []).map((o: unknown) => str(o, 300)).filter(Boolean).slice(0, 5) }))
      .filter((x) => x.q && x.options.length >= 2)
      .slice(0, 10);
    return questions.length ? { questions } : null;
  }
  if (kind === "cards") {
    const cards = (Array.isArray(m.cards) ? m.cards : []).map((c) => ({ front: str(c?.front, 400), back: str(c?.back, 800) })).filter((c) => c.front && c.back).slice(0, 40);
    return cards.length ? { cards } : null;
  }
  const text = str(m.text, 12_000);
  return text ? { text } : null;
}
/** One of the student's own study sets, as it goes on the table: the cards only, none of their scores. (pure) */
export function sharedSet(data: unknown): Record<string, unknown> | null {
  const items = (data as { items?: unknown })?.items;
  return madeData("cards", { cards: (Array.isArray(items) ? items : []).map((i) => ({ front: i?.prompt ?? i?.front ?? i?.q, back: i?.answer ?? i?.back ?? i?.a })) });
}

export type FriendAsk = { do: string; /** file_make: his last answer in the chat, when that is what it is made from */ said?: string; /** list: the student opened Friends (not a look the app makes by itself) */ asked?: boolean; room?: string; id?: string; code?: string; name?: string; className?: string; topic?: string; seen?: { className: string; topic: string; friend: string }; yes?: boolean; text?: string; title?: string; kind?: RoomKind; /** making and saving files (friendsIpc.ts) */ as?: unknown; show?: unknown; classId?: unknown; what?: unknown; data?: Record<string, unknown>; how?: RoomHow; item?: string; answer?: unknown; on?: boolean; n?: number; mark?: string; strong?: string[]; weak?: string[]; me?: boolean; minutes?: number; questions?: unknown; since?: number; shapes?: unknown; view?: unknown; picture?: unknown; results?: unknown; bytes?: unknown; ids?: unknown; parts?: unknown; pics?: unknown; history?: unknown; from?: unknown; alone?: unknown };


export type ActDeps = {
  paused: () => boolean;
  /** the AI makes a quiz, cards or a guide from the class name and the words they typed: nothing Milo knows about this student */
  make: (kind: RoomKind, className: string, about: string, /** what is on their screen, when they want it made from that */ from?: string, alone?: boolean) => Promise<{ ok: true; data: Made } | { ok: false; text: string }>;
  /** what the student could put on the table from their own Library, by name */
  mine: () => { id: string; title: string; what: string }[];
  pick: (id: string) => { kind: RoomKind; title: string; data: Record<string, unknown> } | null;
  /** null: it couldn't be saved */
  keep: (n: { title: string; course: string; body: string }) => unknown;
  /** what this Mac knows the student knows and doesn't, for them to look at: nothing is sent until they press Show */
  about: (className: string) => { strong: string[]; weak: string[] };
  /** right or wrong, into the student's own study plan on this Mac. How many were new. */
  learned?: (classId: string, l: { topic: string; right: boolean; item: string }[]) => number;
  /** a first draft of what to remember from this session, for the student to read and change */
  recap?: (className: string, text: string) => Promise<string | null>;
};
const topics = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => str(x, 80).replace(/\s+/g, " ")).filter(Boolean).slice(0, 6);
/** The small marks the room's screen is made of (src/renderer/home/base/roomLogic.ts reads them). Only these shapes go out. (pure) */
export function markOf(a: { mark?: unknown; strong?: unknown; weak?: unknown; topic?: unknown; me?: unknown; item?: unknown; text?: unknown; minutes?: unknown }, now = Date.now()): { title: string; data: Record<string, unknown> } | null {
  const text = str(a.text, 6000), item = str(a.item, 60), topic = str(a.topic, 120);
  if (a.mark === "about") {
    const strong = topics(a.strong), weak = topics(a.weak);
    return strong.length || weak.length ? { title: "About me", data: { about: true, strong, weak } } : null;
  }
  if (a.mark === "teach") return topic ? { title: `Teach: ${topic}`, data: { teach: true, topic, adderTeaches: a.me === true } } : null;
  if (a.mark === "explain" || a.mark === "back") return text && item ? { title: a.mark === "explain" ? "Taught" : "Said back", data: { [a.mark]: item, text } } : null;
  if (a.mark === "memory") return text ? { title: "Where you left off", data: { memory: true, text } } : null;
  if (a.mark === "timer") return { title: "Timer", data: { timer: true, until: new Date(now + Math.min(90, Math.max(5, Number(a.minutes) || 25)) * 60_000).toISOString() } };
  return null;
}
export const no = (code: string): Out<never> => ({ ok: false, code, text: SAYS[code] ?? FAILED });

export async function friendAct(d: ActDeps, f: Friends, a: FriendAsk): Promise<unknown> {
  const room = str(a.room, 60);
  switch (a.do) {
    case "list":
      return f.list(a.asked === true);
    case "create":
      return f.create(str(a.className, 200), str(a.topic, 300), str(a.name, 80));
    case "invite":
      return f.invite(room);
    case "preview":
      return f.preview(str(a.code, 60));
    case "join":
      return f.join(str(a.code, 60), str(a.name, 80), a.seen ?? { className: "", topic: "", friend: "" });
    case "let_in":
      return f.letIn(room, str(a.id, 60), a.yes === true);
    case "room":
      return f.room(room);
    case "say":
      return f.say(room, String(a.text ?? ""));
    case "milo":
      return d.paused() ? no("paused") : ROOM_HOWS.includes(a.how!) ? f.milo(room, a.how!, str(a.item, 60) || undefined, { view: viewOf(a.view), ...(typeof a.picture === "string" && PICTURE.test(a.picture) ? { picture: a.picture } : {}) }) : no("milo_failed");
    case "board":
      return f.board(room, Number(a.since) || 0, (Array.isArray(a.shapes) ? a.shapes : []).filter((x) => typeof x?.id === "string"));
    case "answer":
      return f.answer(str(a.item, 60), a.answer);
    case "take":
      return f.take(room, str(a.item, 60));
    case "piece": {
      // one part of the project they build together, or a problem for both to try
      const text = String(a.text ?? "").trim();
      if (!text) return no("empty");
      return a.kind === "problem" ? f.put(room, "problem", str(a.title, 200) || "A problem to try", { text }) : f.put(room, "guide", str(a.title, 200) || "Untitled", { piece: true, text, n: Number.isFinite(a.n) ? Number(a.n) : 0 });
    }
    case "make": {
      if (d.paused()) return no("paused");
      const kind: RoomKind = a.kind === "cards" || a.kind === "guide" ? a.kind : "quiz";
      const r = await d.make(kind, str(a.className, 200), str(a.text, 600) || (str(a.from, 40_000) ? "what is on the screen" : str(a.topic, 300)) || "the basics of this class", str(a.from, 40_000), a.alone === true);
      const data = r.ok ? madeData(kind, r.data) : null;
      if (!data) return { ok: false, code: "failed", text: r.ok ? "I couldn't make that. Try other words." : r.text };
      return f.put(room, kind, str(r.ok && r.data.title, 120) || str(a.text, 120) || str(a.topic, 120) || "Untitled", data);
    }
    case "about_me":
      return { ok: true, ...d.about(str(a.className, 200)) };
    case "mark": {
      const m = markOf(a);
      return m ? f.put(room, "guide", m.title, m.data) : no("empty");
    }
    case "again": {
      // the questions they split on, once more, after they talked
      const data = madeData("quiz", { questions: a.questions });
      return data ? f.put(room, "quiz", str(a.title, 160) || "Once more", { ...data, again: true }) : no("empty");
    }
    case "mine": // names only, until they pick one
      return { ok: true, list: d.mine() };
    case "peek": {
      // the words of one thing of mine, for my own screen: it goes to the friend only when I put it up
      const x = d.pick(str(a.id, 80));
      return x && typeof x.data.text === "string" ? { ok: true, title: x.title, text: x.data.text.slice(0, 20_000) } : no("empty");
    }
    case "share": {
      const x = d.pick(str(a.id, 80));
      return x ? f.put(room, x.kind, x.title, x.data) : no("empty");
    }
    case "learned": {
      const l = (Array.isArray(a.results) ? (a.results as { topic?: unknown; right?: unknown; item?: unknown }[]) : []).slice(0, 12).flatMap((x) => (str(x?.topic, 80) && typeof x?.right === "boolean" && str(x?.item, 60) ? [{ topic: str(x.topic, 80), right: x.right, item: str(x.item, 60) }] : []));
      return l.length && str(a.id, 80) && d.learned ? { ok: true, added: d.learned(str(a.id, 80), l) } : no("empty");
    }
    case "recap": {
      if (d.paused()) return no("paused");
      const text = str(a.text, 24_000);
      const r = text && d.recap ? await d.recap(str(a.className, 200), text) : null;
      return r ? { ok: true, text: r } : no(text ? "milo_failed" : "empty");
    }
    case "keep": {
      // my own copy, in my own Library
      const text = String(a.text ?? "").trim();
      if (!text) return no("empty");
      return d.keep({ title: str(a.title, 200) || "From our room", course: str(a.className, 80), body: text }) === null ? { ok: false, code: "failed", text: "I couldn't save that on this Mac. It may be full." } : { ok: true };
    }
    case "leave":
      return f.leave(room);
    case "close":
      return f.close(room);
  }
  return no("failed");
}

