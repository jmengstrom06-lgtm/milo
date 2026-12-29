// The open screens: my own (kept on this Mac), and the rooms I share with a friend by a code. Room.tsx is the screen itself,
// the same for both. This is the way in, and the way from one to the other.
import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomRow } from "../../../main/friends";
import type { Shape } from "../../../main/roomBoard";
import type { PastChat } from "./chats";
import { newId } from "./boardSync";
import { forget, type Job, type JobDone, Room, RoomGuard, WHAT_THEY_SEE } from "./Room";
export { left, projectText } from "./Room";

type Milo = Window["milo"];
const when = (at: string) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export type Screen = { id: string; className: string; topic: string; at: string; things: number };
export default function FriendsPage({ M, classes, name, paused, onKnock, wide, chats, onRecording, open, onOpened, job, onJob, onHere }: { /** what the screen that opens is told to do */ job: Job | null; onJob: (d: JobDone) => void; onHere: (r: { id: string; className: string; own: boolean } | null) => void; /** a screen to go straight to: one that is there, or a new one for a class */ open: { id: string; own?: boolean } | { className: string; topic?: string } | null; onOpened: () => void; chats: PastChat[]; onRecording: (on: boolean) => void; M: Milo; classes: { id: string; name: string }[]; name: string; paused: boolean; /** what the sidebar should say */ onKnock: (on: boolean) => void; /** a room is open: it uses the whole width */ wide: (on: boolean) => void }) {
  const [rooms, setRooms] = useState<RoomRow[] | null>(null);
  const [off, setOff] = useState(false);
  const [practice, setPractice] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [mode, setMode] = useState<"" | "start" | "code" | "alone">("");
  const [cls, setCls] = useState("");
  const [topic, setTopic] = useState("");
  const [who, setWho] = useState(name === "You" ? "" : name);
  const [code, setCode] = useState("");
  const [seen, setSeen] = useState<{ className: string; topic: string; friend: string } | null>(null);
  const [note, setNote] = useState("");
  const [screens, setScreens] = useState<Screen[]>([]);
  const [first, setFirst] = useState<"invite" | undefined>(undefined);
  const [mine, setMine] = useState(false); // the one that is open is my own
  const enter = (id: string | null, then?: "invite" | "own") => (setMine(then === "own"), setFirst(then === "invite" ? then : undefined), setAt(id));
  const [busy, setBusy] = useState(false);
  const tell = useRef(onKnock);
  tell.current = onKnock;
  const list = useCallback(async (asked = false) => {
    void M.friends<{ screens: Screen[] }>({ do: "screens" }).then((x) => x.ok && setScreens(x.screens), () => {});
    const r = await M.friends<{ rooms: RoomRow[]; practice: boolean }>({ do: "list", asked }).catch(() => null);
    if (r?.ok) (setRooms(r.rooms), tell.current(r.rooms.some((x) => !!x.knock)), setPractice(r.practice), setOff(false));
    else (setRooms((x) => x ?? []), setOff(r?.code === "off"), r?.code !== "off" && r?.code !== "signed_out" && setNote(r?.text ?? "I can't reach your rooms. Try again."));
  }, [M]);
  const came = useRef(true);
  useEffect(() => {
    if (!at) void list(came.current);
    came.current = !!at; // (the server is asked when they come here, not again because it said no)
    wide(!!at);
    const t = at || off ? 0 : window.setInterval(() => !document.hidden && void list(), 5000); // (someone may be knocking)
    return () => window.clearInterval(t);
  }, [at, off, list, wide]);
  useEffect(() => () => wide(false), [wide]);
  const opened = useRef(onOpened);
  opened.current = onOpened;
  useEffect(() => {
    if (!open) return;
    opened.current();
    if ("id" in open) return enter(open.id, open.own ? "own" : undefined);
    void M.friends<{ id: string }>({ do: "screen", className: open.className, topic: open.topic ?? "" }).then((x) => (x.ok ? enter(x.id, "own") : setNote(x.text)), () => setNote("I couldn't open a screen. Try again."));
  }, [open, M]);
  /** From my own screen to one with a friend: a new room, with what I chose to bring. "" when it worked. */
  const bringFriend = async (r: { className: string; topic: string; myName: string }, shapes: Shape[]): Promise<string> => {
    const x = await M.friends<{ id: string }>({ do: "create", className: r.className, topic: r.topic, name: who.trim() || r.myName }).catch(() => null);
    if (!x?.ok) return x?.code === "off" ? "Studying with a friend isn't switched on yet. To try it with a pretend friend, go back and press Try it with Sam first." : x?.text ?? "That didn't work. Try again.";
    let batch: { id: string; data: Shape }[] = [], size = 0, lost = 0;
    const go = async () => {
      if (batch.length && !(await M.friends({ do: "board", room: x.id, since: 1e15, shapes: batch }).catch(() => null))?.ok) lost += batch.length;
      (batch = []), (size = 0);
    };
    for (const data of shapes) {
      const n = JSON.stringify(data).length;
      if (batch.length >= 50 || size + n > 900_000) await go();
      batch.push({ id: newId(), data }), (size += n);
    }
    await go();
    enter(x.id, "invite");
    if (lost) window.setTimeout(() => window.alert(`${lost} things didn't come along. They are still on your own screen.`), 300);
    return "";
  };

  const own = mine || screens.some((x) => x.id === at);
  if (at)
    return (
      <>
        {practice && !own && <p className="bx-pretend">Practice: Sam is pretend. Nothing here leaves this Mac except what Milo is asked.</p>}
        <RoomGuard key={at} alone={own} onList={() => setAt(null)} onLeave={() => void M.friends({ do: "leave", room: at }).then((x) => (x.ok ? forget(at) : setNote(x.text), setAt(null)), () => setAt(null))}>
        <Room job={own ? job : null} onJob={onJob} onHere={onHere} classes={classes} start={first} onBring={bringFriend} chats={chats} onRecording={onRecording} M={M} id={at} paused={paused} onKnock={(on) => tell.current(on)} onList={() => (setNote(""), setAt(null))} onGone={(why) => (forget(at), setNote(why), setAt(null))} />
        </RoomGuard>
      </>
    );
  const run = async <T extends object>(a: Parameters<Milo["friends"]>[0]) => {
    setBusy(true);
    setNote("");
    const r = await M.friends<T>(a).catch(() => null);
    setBusy(false);
    if (!r?.ok) setNote(r?.text ?? "That didn't work. Try again.");
    return r?.ok ? r : null;
  };
  const pretend = (on: boolean) => void run({ do: "practice", on }).then((r) => (list(), r && on && setMode("start"))); // (Sam is there: straight on to the room)
  const nameBox = (
    <>
      <label htmlFor="bx-who">Your name, as your friend will see it</label>
      <input id="bx-who" value={who} maxLength={40} autoComplete="off" onChange={(e) => setWho(e.target.value)} />
    </>
  );
  return (
    <div className="bx-page bx-friends">
      <h1>Screens</h1>
      <p className="bx-sub">One big screen to draw, write and drop files on, with Milo on it. Use it alone, or with a friend.</p>
      {mode === "" && (
        <div className="bx-ways">
          <button onClick={() => (setMode("alone"), setNote(""))}>
            <b>Just me</b>
            <small>A screen of your own. Bring a friend in any time</small>
          </button>
          {!off && (
            <button onClick={() => (setMode("start"), setNote(""))}>
              <b>With a friend</b>
              <small>Get a code to send</small>
            </button>
          )}
          {!off && (
            <button onClick={() => (setMode("code"), setNote(""))}>
              <b>Enter a code</b>
              <small>A friend sent you one</small>
            </button>
          )}
        </div>
      )}
      {mode === "alone" && (
        <form
          className="bx-work bx-form"
          aria-label="A screen of my own"
          onSubmit={(e) => {
            e.preventDefault();
            void run<{ id: string }>({ do: "screen", className: cls, topic }).then((r) => r && (setMode(""), enter(r.id, "own")));
          }}
        >
          <label htmlFor="bx-cls">Which class?</label>
          <input id="bx-cls" value={cls} maxLength={120} list="bx-clslist" placeholder="Pick one or type it" autoComplete="off" autoFocus onChange={(e) => setCls(e.target.value)} />
          <datalist id="bx-clslist">{classes.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          <label htmlFor="bx-topic">What are you working on? (you can skip this)</label>
          <input id="bx-topic" value={topic} maxLength={200} placeholder="Exam 2, or chapter 4" autoComplete="off" onChange={(e) => setTopic(e.target.value)} />
          <footer>
            <button className="bx-go" disabled={busy || !cls.trim()}>Open it</button>
            <button type="button" className="bx-link" onClick={() => setMode("")}>Cancel</button>
          </footer>
        </form>
      )}
      {!!screens.length && mode === "" && (
        <section className="bx-list" aria-label="Your screens">
          <h2>Just you</h2>
          {screens.map((x) => (
            <button key={x.id} onClick={() => enter(x.id)}>
              <b>{x.className}</b>
              <span>{x.topic || "No topic yet"}</span>
              <em>{when(x.at)}</em>
            </button>
          ))}
        </section>
      )}
      {off && mode === "alone" ? null : off ? (
        <section className="bx-work">
          <h2>Studying with a friend</h2>
          <p className="bx-sub">It isn't switched on yet. You can try it now with a pretend friend named Sam. It all stays on this Mac, except what Milo is asked.</p>
          <footer><button className="bx-go" disabled={busy} onClick={() => pretend(true)}>Try it with Sam</button></footer>
        </section>
      ) : (
        <>
          {practice && (
            <p className="bx-pretend">
              Practice: Sam is pretend. To try the other way in, enter the code SAM-222. <button className="bx-link" onClick={() => pretend(false)}>End practice</button>
            </p>
          )}
          {mode === "start" && (
            <form
              className="bx-work bx-form"
              aria-label="Start a room"
              onSubmit={(e) => {
                e.preventDefault();
                void run<{ id: string }>({ do: "create", className: cls, topic, name: who }).then((r) => r && (setMode(""), enter(r.id, "invite")));
              }}
            >
              <label htmlFor="bx-cls">Which class?</label>
              <input id="bx-cls" value={cls} maxLength={120} list="bx-clslist" placeholder="Pick one or type it" autoComplete="off" onChange={(e) => setCls(e.target.value)} />
              <datalist id="bx-clslist">{classes.map((c) => <option key={c.id} value={c.name} />)}</datalist>
              <label htmlFor="bx-topic">What are you working on? (you can skip this)</label>
              <input id="bx-topic" value={topic} maxLength={200} placeholder="Exam 2, or our group project" autoComplete="off" onChange={(e) => setTopic(e.target.value)} />
              {nameBox}
              <p className="bx-sub">{WHAT_THEY_SEE}</p>
              <footer>
                <button className="bx-go" disabled={busy || !cls.trim() || !who.trim()}>Open the room</button>
                <button type="button" className="bx-link" onClick={() => setMode("")}>Cancel</button>
              </footer>
            </form>
          )}
          {mode === "code" && (
            <form
              className="bx-work bx-form"
              aria-label="Enter a code"
              onSubmit={(e) => {
                e.preventDefault();
                if (!seen) void run<{ className: string; topic: string; friend: string }>({ do: "preview", code }).then((r) => r && setSeen({ className: r.className, topic: r.topic, friend: r.friend }));
                else void run<{ id: string }>({ do: "join", code, name: who, seen }).then((r) => r && (setMode(""), setSeen(null), setCode(""), enter(r.id)));
              }}
            >
              {!seen ? (
                <>
                  <label htmlFor="bx-codein">The code your friend sent</label>
                  <input id="bx-codein" className="bx-codein" autoFocus value={code} maxLength={16} placeholder="ABC-DEF" autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} />
                </>
              ) : (
                <>
                  <h2>{seen.friend} invited you</h2>
                  <p className="bx-sub">{[seen.className, seen.topic].filter(Boolean).join(" · ")}</p>
                  {nameBox}
                  <p className="bx-sub">{WHAT_THEY_SEE}</p>
                </>
              )}
              <footer>
                <button className="bx-go" disabled={busy || (seen ? !who.trim() : !code.trim())}>{seen ? "Join" : "Next"}</button>
                <button type="button" className="bx-link" onClick={() => (setMode(""), setSeen(null))}>Cancel</button>
              </footer>
            </form>
          )}
          {!!rooms?.length && mode === "" && (
            <section className="bx-list" aria-label="Your rooms">
              <h2>With a friend</h2>
              {rooms.map((r) => (
                <button key={r.id} onClick={() => enter(r.id)}>
                  <b>{r.className}</b>
                  <span>{r.topic || "No topic yet"}</span>
                  <em>{r.knock ? `${r.knock} wants to come in` : r.waiting ? "Waiting to be let in" : r.friend ? `With ${r.friend}` : "Just you"}</em>
                </button>
              ))}
            </section>
          )}
        </>
      )}
      {note && <p className="bx-problem" role="alert">{note}</p>}
    </div>
  );
}
