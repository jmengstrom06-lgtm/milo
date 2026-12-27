// What each click on the Friends page does, with everything it needs from the app passed in (friendsIpc.ts wires it; the tests
// run it for two pretend students).
import { FAILED, SAYS, type Friends, type Out, type RoomKind } from "./friends";
import { ROOM_HOWS, type RoomHow } from "./roomMilo";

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

export type FriendAsk = { do: string; room?: string; id?: string; code?: string; name?: string; className?: string; topic?: string; seen?: { className: string; topic: string; friend: string }; yes?: boolean; text?: string; title?: string; kind?: RoomKind; data?: Record<string, unknown>; how?: RoomHow; item?: string; answer?: unknown; on?: boolean; n?: number };


export type ActDeps = {
  paused: () => boolean;
  /** the AI makes a quiz, cards or a guide from the class name and the words they typed: nothing Milo knows about this student */
  make: (kind: RoomKind, className: string, about: string) => Promise<{ ok: true; data: Made } | { ok: false; text: string }>;
  /** what the student could put on the table from their own Library, by name */
  mine: () => { id: string; title: string; what: string }[];
  pick: (id: string) => { kind: RoomKind; title: string; data: Record<string, unknown> } | null;
  keep: (n: { title: string; course: string; body: string }) => void;
};
export const no = (code: string): Out<never> => ({ ok: false, code, text: SAYS[code] ?? FAILED });

export async function friendAct(d: ActDeps, f: Friends, a: FriendAsk): Promise<unknown> {
  const room = str(a.room, 60);
  switch (a.do) {
    case "list":
      return f.list();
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
      return d.paused() ? no("paused") : ROOM_HOWS.includes(a.how!) ? f.milo(room, a.how!, str(a.item, 60) || undefined) : no("milo_failed");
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
      const r = await d.make(kind, str(a.className, 200), str(a.text, 600) || str(a.topic, 300) || "the basics of this class");
      const data = r.ok ? madeData(kind, r.data) : null;
      if (!data) return { ok: false, code: "failed", text: r.ok ? "I couldn't make that. Try other words." : r.text };
      return f.put(room, kind, str(r.ok && r.data.title, 120) || str(a.text, 120) || "Untitled", data);
    }
    case "mine": // names only, until they pick one
      return { ok: true, list: d.mine() };
    case "share": {
      const x = d.pick(str(a.id, 80));
      return x ? f.put(room, x.kind, x.title, x.data) : no("empty");
    }
    case "keep": {
      // my own copy, in my own Library
      const text = String(a.text ?? "").trim();
      if (!text) return no("empty");
      d.keep({ title: str(a.title, 200) || "From our room", course: str(a.className, 80), body: text });
      return { ok: true };
    }
    case "leave":
      return f.leave(room);
    case "close":
      return f.close(room);
  }
  return no("failed");
}

