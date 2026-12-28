// Friends: a code opens one room for two students (Room.tsx is the room itself). This is the way in: start one, enter a code,
// or go back to one.
import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomRow } from "../../../main/friends";
import type { PastChat } from "./chats";
import { forget, Room, RoomGuard, WHAT_THEY_SEE } from "./Room";
export { left, projectText } from "./Room";

type Milo = Window["milo"];
export default function FriendsPage({ M, classes, name, start, onStarted, paused, onKnock, wide, chats, onRecording }: { chats: PastChat[]; onRecording: (on: boolean) => void; M: Milo; classes: { id: string; name: string }[]; name: string; /** the class "Study with a friend" was pressed in */ start: string | null; onStarted: () => void; paused: boolean; /** what the sidebar should say */ onKnock: (on: boolean) => void; /** a room is open: it uses the whole width */ wide: (on: boolean) => void }) {
  const [rooms, setRooms] = useState<RoomRow[] | null>(null);
  const [off, setOff] = useState(false);
  const [practice, setPractice] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [mode, setMode] = useState<"" | "start" | "code">(start ? "start" : "");
  const [cls, setCls] = useState(start ?? "");
  const [topic, setTopic] = useState("");
  const [who, setWho] = useState(name === "You" ? "" : name);
  const [code, setCode] = useState("");
  const [seen, setSeen] = useState<{ className: string; topic: string; friend: string } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const began = useRef(onStarted);
  began.current = onStarted;
  useEffect(() => {
    if (start) (setAt(null), setMode("start"), setCls(start), began.current());
  }, [start]);
  const tell = useRef(onKnock);
  tell.current = onKnock;
  const list = useCallback(async () => {
    const r = await M.friends<{ rooms: RoomRow[]; practice: boolean }>({ do: "list" }).catch(() => null);
    if (r?.ok) (setRooms(r.rooms), tell.current(r.rooms.some((x) => !!x.knock)), setPractice(r.practice), setOff(false));
    else (setRooms((x) => x ?? []), setOff(r?.code === "off"), r?.code !== "off" && setNote(r?.text ?? "I can't reach your rooms. Try again."));
  }, [M]);
  useEffect(() => {
    if (!at) void list();
    wide(!!at);
    const t = at || off ? 0 : window.setInterval(() => !document.hidden && void list(), 5000); // (someone may be knocking)
    return () => window.clearInterval(t);
  }, [at, off, list, wide]);
  useEffect(() => () => wide(false), [wide]);

  if (at)
    return (
      <>
        {practice && <p className="bx-pretend">Practice: Sam is pretend. Nothing here leaves this Mac except what Milo is asked.</p>}
        <RoomGuard key={at} onList={() => setAt(null)} onLeave={() => void M.friends({ do: "leave", room: at }).then((x) => (x.ok ? forget(at) : setNote(x.text), setAt(null)), () => setAt(null))}>
        <Room chats={chats} onRecording={onRecording} M={M} id={at} paused={paused} onKnock={(on) => tell.current(on)} onList={() => (setNote(""), setAt(null))} onGone={(why) => (forget(at), setNote(why), setAt(null))} />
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
  const pretend = (on: boolean) => void run({ do: "practice", on }).then(() => list());
  const nameBox = (
    <>
      <label htmlFor="bx-who">Your name, as your friend will see it</label>
      <input id="bx-who" value={who} maxLength={40} autoComplete="off" onChange={(e) => setWho(e.target.value)} />
    </>
  );
  return (
    <div className="bx-page bx-friends">
      <h1>Friends</h1>
      <p className="bx-sub">One code, one room. You, a friend, and Milo ready to teach you both.</p>
      {off ? (
        <section className="bx-work">
          <h2>Not switched on yet</h2>
          <p className="bx-sub">You can try it now with a pretend friend named Sam. It all stays on this Mac, except what Milo is asked.</p>
          <footer><button className="bx-go" disabled={busy} onClick={() => pretend(true)}>Try it with Sam</button></footer>
        </section>
      ) : (
        <>
          {practice && (
            <p className="bx-pretend">
              Practice: Sam is pretend. To try the other way in, enter the code SAM-222. <button className="bx-link" onClick={() => pretend(false)}>End practice</button>
            </p>
          )}
          {mode === "" && (
            <div className="bx-ways">
              <button onClick={() => (setMode("start"), setNote(""))}>
                <b>Start a room</b>
                <small>Get a code to send a friend</small>
              </button>
              <button onClick={() => (setMode("code"), setNote(""))}>
                <b>Enter a code</b>
                <small>A friend sent you one</small>
              </button>
            </div>
          )}
          {mode === "start" && (
            <form
              className="bx-work bx-form"
              aria-label="Start a room"
              onSubmit={(e) => {
                e.preventDefault();
                void run<{ id: string }>({ do: "create", className: cls, topic, name: who }).then((r) => r && (setMode(""), setAt(r.id)));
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
                else void run<{ id: string }>({ do: "join", code, name: who, seen }).then((r) => r && (setMode(""), setSeen(null), setCode(""), setAt(r.id)));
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
              <h2>Your rooms</h2>
              {rooms.map((r) => (
                <button key={r.id} onClick={() => setAt(r.id)}>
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
