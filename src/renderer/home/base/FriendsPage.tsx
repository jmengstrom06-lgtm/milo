// Study Rooms: my own (kept on this Mac), and the ones I share with a friend by a code. Room.tsx is the board itself, the same
// for both. This is the way in, and the way from one to the other.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RoomRow } from "../../../main/friends";
import type { Shape } from "../../../main/roomBoard";
import type { PastChat } from "./chats";
import { newId } from "./boardSync";
import { roomName } from "./madeList";
import MiniBoard from "./MiniBoard";
import { day, Tile } from "./Shelf";
import { forget, type Job, type JobDone, Room, RoomGuard, WHAT_THEY_SEE } from "./Room";
export { left, projectText } from "./Room";

type Milo = Window["milo"];
const OTHER = "\u0000";
export type Screen = { id: string; className: string; topic: string; at: string; things: number };
export default function FriendsPage({ M, classes, name, paused, onKnock, wide, chats, onRecording, open, onOpened, job, onJob, onHere, slot }: { /** the right end of the top line: joining a friend goes there */ slot: HTMLElement | null; /** what the screen that opens is told to do */ job: Job | null; onJob: (d: JobDone) => void; onHere: (r: { id: string; className: string; own: boolean } | null) => void; /** a screen to go straight to: one that is there, or a new one for a class */ open: { id: string; own?: boolean } | { className: string; topic?: string } | null; onOpened: () => void; chats: PastChat[]; onRecording: (on: boolean) => void; M: Milo; classes: { id: string; name: string }[]; name: string; paused: boolean; /** what the sidebar should say */ onKnock: (on: boolean) => void; /** a room is open: it uses the whole width */ wide: (on: boolean) => void }) {
  const [rooms, setRooms] = useState<RoomRow[] | null>(null);
  const [off, setOff] = useState(false);
  const [practice, setPractice] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [mode, setMode] = useState<"" | "start" | "code">("");
  const [cls, setCls] = useState(classes[0]?.name ?? ""), [typed, setTyped] = useState(!classes.length); // (typed: a class that isn't in the list)
  const listed = classes[0]?.name ?? "";
  useEffect(() => {
    if (listed) setCls((c) => c || (setTyped(false), listed)); // (the list came after the page did)
  }, [listed]);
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
  const unreached = useRef(""); // what was said when the list couldn't be read: gone once it can
  const list = useCallback(async (asked = false) => {
    void M.friends<{ screens: Screen[] }>({ do: "screens" }).then((x) => x.ok && setScreens(x.screens), () => {});
    const r = await M.friends<{ rooms: RoomRow[]; practice: boolean }>({ do: "list", asked }).catch(() => null);
    if (r?.ok) (setNote((n) => (n === unreached.current ? "" : n)), setRooms(r.rooms), tell.current(r.rooms.some((x) => !!x.knock)), setPractice(r.practice), setOff(false));
    else (setRooms((x) => (r?.code === "off" ? [] : x ?? [])), r?.code === "off" && setPractice(false), setOff(r?.code === "off"), r?.code !== "off" && r?.code !== "signed_out" && setNote((unreached.current = r?.text ?? "I can't reach your rooms. Try again.")));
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
    void M.friends<{ id: string }>({ do: "screen", className: open.className, topic: open.topic ?? "" }).then((x) => (x.ok ? enter(x.id, "own") : setNote(x.text)), () => setNote("I couldn't open a room. Try again."));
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
    if (lost) window.setTimeout(() => window.alert(`${lost} things didn't come along. They are still in your own room.`), 300);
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
  const solo = screens.filter((x) => x.className.toLowerCase() === (cls.trim() || "My screen").toLowerCase()).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
  /** The room they have for this class, or a new one. Something typed to work on is always one of its own. */
  const openMine = (fresh = false) => {
    const same = topic.trim() ? screens.find((x) => x.className.toLowerCase() === cls.trim().toLowerCase() && x.topic.toLowerCase() === topic.trim().toLowerCase()) : solo;
    if (same && !fresh) return enter(same.id, "own");
    void run<{ id: string }>({ do: "screen", className: cls.trim() || "My screen", topic }).then((r) => r && enter(r.id, "own"));
  };
  const look = () => run<{ className: string; topic: string; friend: string }>({ do: "preview", code }).then((r) => r && (setSeen({ className: r.className, topic: r.topic, friend: r.friend }), setMode("code")));
  const all = [
    ...screens.map((x) => ({ id: x.id, own: true, title: x.topic || roomName(x.className), who: "Solo", className: x.className === "My screen" ? "" : x.className, at: Date.parse(x.at) || 0, hot: false })),
    ...(rooms ?? []).map((r) => ({ id: r.id, own: false, title: r.topic || roomName(r.className), who: r.knock ? `${r.knock} wants to come in` : r.waiting ? "Waiting to be let in" : r.friend ? `With ${r.friend}` : "Nobody has joined yet", className: r.className, at: Date.parse(r.at) || 0, hot: !!r.knock })),
  ].sort((a, b) => Number(b.hot) - Number(a.hot) || b.at - a.at);
  return (
    <div className="bx-page bf">
      {slot && !off && mode === "" && createPortal(
        <form className="bf-join" aria-label="Join a friend" onSubmit={(e) => (e.preventDefault(), code.trim() && !busy && void look())}>
          <label htmlFor="bx-codein">Join a friend</label>
          <input id="bx-codein" value={code} maxLength={16} placeholder="Their code" autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button disabled={busy}>Join</button>
        </form>,
        slot,
      )}
      {practice && (
        <p className="bx-pretend">
          Practice: Sam is pretend. To try the other way in, join with the code SAM-222. <button className="bx-link" onClick={() => pretend(false)}>End practice</button>
        </p>
      )}
      {mode === "" && (
        <>
          <p className="bf-say">Work through anything on one big board. Draw it, write it, drop in your notes and files, and Milo teaches, quizzes and helps right on it. Go solo, or bring a friend onto the same board live.</p>
          <div className="bf-for">
            <label htmlFor="bx-cls">Studying for</label>
            {typed ? (
              <input id="bx-cls" value={cls} maxLength={120} placeholder="Which class?" autoComplete="off" onChange={(e) => setCls(e.target.value)} />
            ) : (
              <select id="bx-cls" value={cls} onChange={(e) => (e.target.value === OTHER ? (setTyped(true), setCls("")) : setCls(e.target.value))}>
                {classes.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                <option value={OTHER}>Something else</option>
              </select>
            )}
            {typed && classes.length > 0 && <button className="bx-link" onClick={() => (setTyped(false), setCls(classes[0].name))}>Pick a class</button>}
            <label htmlFor="bx-topic">Working on</label>
            <input id="bx-topic" value={topic} maxLength={200} placeholder="Anything, you can skip this" autoComplete="off" onChange={(e) => setTopic(e.target.value)} />
          </div>
          {note && <p className="bx-problem" role="alert">{note}</p>}
          <div className="bf-two">
            <article>
              <MiniBoard />
              <div>
                <h2>Study solo</h2>
                <p>A private board. Just you and Milo.{solo && !topic.trim() && <> <button className="bx-link" disabled={busy} onClick={() => openMine(true)}>Start a new one</button></>}</p>
                <button className="bx-go" disabled={busy} onClick={() => openMine()}>Open my room</button>
              </div>
            </article>
            <article>
              <MiniBoard two />
              <div>
                <h2>Study with a friend</h2>
                {off ? <p>It isn't switched on yet. Try it now with a pretend friend named Sam. It all stays on this Mac, except what Milo is asked.</p> : <p>The same board, live. You get a code to send.</p>}
                {off ? <button className="bx-go" disabled={busy} onClick={() => pretend(true)}>Try it with Sam</button> : <button className="bx-go" disabled={busy || !cls.trim()} onClick={() => (setMode("start"), setNote(""))}>Start and get a code</button>}
              </div>
            </article>
          </div>
          {all.length > 0 && (
            <section className="bs" aria-label="Your rooms">
              <h2>Your rooms</h2>
              {all.map((x) => (
                <button key={`${x.own} ${x.id}`} className="bs-row" data-class="" data-hot={x.hot ? "" : undefined} onClick={() => enter(x.id, x.own ? "own" : undefined)}>
                  <Tile k={x.own ? "solo" : "duo"} />
                  <b>{x.title}</b>
                  <span>{x.who}</span>
                  <i>{x.className}</i>
                  <em>{x.at ? day(x.at) : ""}</em>
                </button>
              ))}
            </section>
          )}
        </>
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
          <h2>{typed ? "A room for the two of you" : `A room for ${cls}`}</h2>
          {typed && (
            <>
              <label htmlFor="bx-cls">Which class?</label>
              <input id="bx-cls" value={cls} maxLength={120} autoComplete="off" onChange={(e) => setCls(e.target.value)} />
            </>
          )}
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
      {mode === "code" && seen && (
        <form
          className="bx-work bx-form"
          aria-label="Join a friend"
          onSubmit={(e) => {
            e.preventDefault();
            void run<{ id: string }>({ do: "join", code, name: who, seen }).then((r) => r && (setMode(""), setSeen(null), setCode(""), enter(r.id)));
          }}
        >
          <h2>{seen.friend} invited you</h2>
          <p className="bx-sub">{[seen.className, seen.topic].filter(Boolean).join(" · ")}</p>
          {nameBox}
          <p className="bx-sub">{WHAT_THEY_SEE}</p>
          <footer>
            <button className="bx-go" disabled={busy || !who.trim()}>Join</button>
            <button type="button" className="bx-link" onClick={() => (setMode(""), setSeen(null))}>Cancel</button>
          </footer>
        </form>
      )}
      {note && mode !== "" && <p className="bx-problem" role="alert">{note}</p>}
    </div>
  );
}
