// Friends: a code opens one room for two students. They talk, build one project, quiz each other, and Milo helps both.
// It shows what the server says is there (src/main/friends.ts); every word from the other student is shown as plain text.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Out, RoomRow, RoomThing, RoomView } from "../../../main/friends";
import MathText from "../../MathText";
import { Icon } from "./Shell";

type Milo = Window["milo"];
const EVERY = 2500, HIDDEN = 12_000;
export const WHAT_THEY_SEE = "They see your name, what you write here, and what you put on the table. Never your grades, your files or your other chats.";
/** "4:05" left, or "" when the code is dead. (pure) */
export function left(until: string, now: number): string {
  const s = Math.floor((Date.parse(until) - now) / 1000);
  return Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "";
}
const orderOf = (t: Pick<RoomThing, "data">) => (typeof t.data.n === "number" ? t.data.n : 0);
/** The parts of the project, in order: one that was changed keeps its place. (pure) */
export const projectParts = <T extends Pick<RoomThing, "kind" | "data">>(things: T[]): T[] => things.filter((t) => t.kind === "guide" && t.data.piece === true).sort((a, b) => orderOf(a) - orderOf(b));
/** The project as one text, to keep or copy. (pure) */
export const projectText = (things: Pick<RoomThing, "kind" | "title" | "data">[]) =>
  projectParts(things).map((t) => `${t.title}\n${String(t.data.text ?? "")}`).join("\n\n");
const picksOf = (a: unknown): number[] => (Array.isArray((a as { picks?: unknown })?.picks) ? (a as { picks: unknown[] }).picks.map(Number) : []);
const textOf = (a: unknown): string => (typeof (a as { text?: unknown })?.text === "string" ? (a as { text: string }).text : "");
/** What they were writing in each room, if they step out to the list and back (this window only). */
type Piece = { title: string; text: string; from?: string; n?: number };
const drafts = new Map<string, { draft: string; piece: Piece | null }>();
const KINDS: Record<string, string> = { guide: "Study guide", cards: "Flashcards", quiz: "Quiz", problem: "Problem" };

function Code({ M, room, friend }: { M: Milo; room: string; friend: string }) {
  const [c, setC] = useState<{ code: string; until: string } | null>(null);
  const [why, setWhy] = useState("");
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState(false);
  const get = useCallback(async () => {
    setWhy("");
    const r = await M.friends<{ code: string; until: string }>({ do: "invite", room }).catch(() => null);
    if (r?.ok) setC(r);
    else setWhy(r?.text ?? "That didn't work. Try again.");
  }, [M, room]);
  const once = useRef(false);
  useEffect(() => {
    if (!once.current) (once.current = true), void get(); // (a new code kills the old one: never two asks for one look)
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [get]);
  const time = c && left(c.until, now), shown = c && `${c.code.slice(0, 3)}-${c.code.slice(3)}`;
  return (
    <section className="bx-work bx-code" aria-label="Your code">
      <p className="bx-sub">Send this to {friend || "your friend"}. They press Friends, then Enter a code.</p>
      {time ? (
        <>
          <strong aria-label={`Code ${c!.code.split("").join(" ")}`}>{shown}</strong>
          <footer>
            <button className="bx-go" onClick={() => void navigator.clipboard.writeText(shown!).then(() => (setCopied(true), window.setTimeout(() => setCopied(false), 1800)), () => setWhy("I couldn't copy it."))}>
              {copied ? "Copied" : "Copy it"}
            </button>
            <span>Works once. Good for {time}.</span>
          </footer>
        </>
      ) : c || why ? (
        <button className="bx-go" onClick={() => void get()}>
          {c ? "That code ran out. Get a new one" : "Try again"}
        </button>
      ) : null}
      {why && <p className="bx-problem" role="alert">{why}</p>}
    </section>
  );
}

function Quiz({ t, friend, busy, thinking, paused, onAnswer, onOver }: { t: RoomThing; friend: string; busy: boolean; thinking: boolean; paused: boolean; onAnswer: (a: unknown) => void; onOver: () => void }) {
  const qs = (Array.isArray(t.data.questions) ? t.data.questions : []) as { q?: unknown; options?: unknown }[];
  const mine = picksOf(t.myAnswer), theirs = picksOf(t.theirAnswer);
  const [picks, setPicks] = useState<Record<number, number>>(() => Object.fromEntries(mine.map((p, i) => [i, p])));
  const both = t.shown && t.myAnswer !== undefined;
  const text = textOf(t.myAnswer);
  const [own, setOwn] = useState(text);
  const problem = t.kind === "problem";
  const ready = problem ? !!own.trim() : qs.length > 0 && qs.every((_, i) => picks[i] !== undefined);
  const same = problem ? own.trim() === text : t.myAnswer !== undefined && qs.every((_, i) => picks[i] === mine[i]);
  return (
    <div className="bx-quiz">
      {problem && <p className="bx-said"><MathText text={String(t.data.text ?? "")} /></p>}
      {!problem &&
        qs.map((q, i) => (
          <fieldset key={i} disabled={both}>
            <legend>
              {i + 1}. <MathText text={String(q?.q ?? "")} />
            </legend>
            {(Array.isArray(q?.options) ? q.options : []).map((o, j) => (
              <label key={j} data-me={both && mine[i] === j ? "" : undefined} data-them={both && theirs[i] === j ? "" : undefined}>
                <input type="radio" name={`${t.id}-${i}`} checked={(both ? mine[i] : picks[i]) === j} onChange={() => setPicks((p) => ({ ...p, [i]: j }))} />
                <MathText text={String(o ?? "")} />
                {both && (mine[i] === j || theirs[i] === j) && <em>{[mine[i] === j && "You", theirs[i] === j && (friend || "Your friend")].filter(Boolean).join(" and ")}</em>}
              </label>
            ))}
          </fieldset>
        ))}
      {problem && !both && (
        <>
          <label htmlFor={`a-${t.id}`} className="hb-sr">Your answer</label>
          <textarea id={`a-${t.id}`} rows={4} value={own} maxLength={4000} placeholder="Your own answer first" onChange={(e) => setOwn(e.target.value)} />
        </>
      )}
      {problem && both && (
        <div className="bx-both">
          <p><small>You</small><MathText text={text} /></p>
          <p><small>{friend || "Your friend"}</small><MathText text={textOf(t.theirAnswer) || "No answer"} /></p>
        </div>
      )}
      <footer>
        {both ? (
          <button className="bx-go" disabled={thinking || paused} onClick={onOver}>{thinking ? "Milo is thinking" : "Milo, go over it with us"}</button>
        ) : (
          <button className="bx-go" disabled={!ready || busy || same} onClick={() => onAnswer(problem ? { text: own.trim() } : { picks: qs.map((_, i) => picks[i]) })}>{t.myAnswer !== undefined ? "Change my answer" : "Lock it in"}</button>
        )}
        <span role="status">{both ? "You both answered." : t.myAnswer !== undefined ? `Waiting for ${friend || "your friend"}. You can still change yours.` : "Nobody sees an answer until you've both locked one in."}</span>
      </footer>
    </div>
  );
}

function Cards({ data }: { data: Record<string, unknown> }) {
  const cards = (Array.isArray(data.cards) ? data.cards : []) as { front?: unknown; back?: unknown }[];
  const [i, setI] = useState(0);
  const [back, setBack] = useState(false);
  const c = cards[i];
  if (!c) return <p className="bx-sub">Nothing in it.</p>;
  const go = (n: number) => (setI((i + n + cards.length) % cards.length), setBack(false));
  return (
    <div className="bx-flip">
      <button onClick={() => setBack((b) => !b)} aria-label={back ? "Show the question" : "Show the answer"}>
        <small>{back ? "Answer" : "Question"}</small>
        <MathText text={String((back ? c.back : c.front) ?? "")} />
      </button>
      <footer>
        <button className="bx-quiet" onClick={() => go(-1)}>Back</button>
        <span>{i + 1} of {cards.length}</span>
        <button className="bx-quiet" onClick={() => go(1)}>Next</button>
      </footer>
    </div>
  );
}

function Room({ M, id, paused, onGone, onList }: { M: Milo; id: string; paused: boolean; onGone: (why: string) => void; onList: () => void }) {
  const [r, setR] = useState<RoomView | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [note, setNote] = useState("");
  const [lost, setLost] = useState(false);
  const [draft, setDraft] = useState(drafts.get(id)?.draft ?? "");
  const [now, setNow] = useState<Set<string>>(new Set()); // what is on its way. Milo thinking never stops the two of them.
  const [tab, setTab] = useState<"project" | "table">("project");
  const [open, setOpen] = useState<string | null>(null);
  const [code, setCode] = useState(false);
  const [add, setAdd] = useState<null | "pick" | "quiz" | "cards" | "guide" | "problem" | "mine">(null);
  const [about, setAbout] = useState("");
  const [own, setOwn] = useState<{ id: string; title: string; what: string }[]>([]);
  const [piece, setPiece] = useState<Piece | null>(drafts.get(id)?.piece ?? null);
  useEffect(() => void drafts.set(id, { draft, piece }), [id, draft, piece]);
  const [kept, setKept] = useState(false);
  const gone = useRef(onGone);
  gone.current = onGone;
  const live = useRef(true);
  const looking = useRef<Promise<void> | null>(null);

  const look = useCallback((): Promise<void> => {
    // one look at a time; a click's own look waits for the one on its way, then sees what the click did
    const go = async () => {
      const x = await M.friends<{ room: RoomView | null; waiting?: true }>({ do: "room", room: id }).catch(() => null);
      if (!live.current) return;
      if (x?.ok) {
        setLost(false);
        setWaiting(!!x.waiting);
        setR(x.room);
      } else if (x && ["not_in_room", "signed_out", "off"].includes(x.code)) gone.current(x.text);
      else setLost(true);
    };
    const p = (looking.current ?? Promise.resolve()).then(go);
    looking.current = p;
    void p.finally(() => looking.current === p && (looking.current = null));
    return p;
  }, [M, id]);
  useEffect(() => {
    live.current = true;
    let t = 0, over = false; // (its own flag: a look still on its way must not start this loop again after it ended)
    const loop = () =>
      void look().finally(() => {
        window.clearTimeout(t); // (never two loops)
        if (!over) t = window.setTimeout(loop, document.hidden ? HIDDEN : EVERY);
      });
    loop();
    const back = () => !document.hidden && (window.clearTimeout(t), loop());
    document.addEventListener("visibilitychange", back);
    return () => ((over = true), (live.current = false), window.clearTimeout(t), document.removeEventListener("visibilitychange", back));
  }, [look]);

  const doing = useRef(new Set<string>());
  /** One click. True when it really happened. */
  const act = async (what: string, a: { do: Parameters<Milo["friends"]>[0]["do"] } & Record<string, unknown>): Promise<boolean> => {
    if (doing.current.has(what)) return false;
    doing.current.add(what);
    setNow(new Set(doing.current));
    setNote("");
    const x: Out<object> | null = await M.friends({ room: id, ...a }).catch(() => null);
    if (!live.current) return (doing.current.delete(what), !!x?.ok);
    if (!x?.ok) setNote(x?.text ?? "That didn't work. Try again.");
    await look();
    doing.current.delete(what);
    if (live.current) setNow(new Set(doing.current));
    return !!x?.ok;
  };

  const talk = useRef<HTMLDivElement>(null);
  const n = r?.lines.length ?? 0, atEnd = useRef(true);
  useEffect(() => {
    const el = talk.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight; // (reading further up: it stays where they are)
  }, [n, now]);

  if (waiting)
    return (
      <div className="bx-page bx-friends">
        <h1>Waiting to be let in</h1>
        <p className="bx-sub" role="status">Your friend has to press Let them in. This opens by itself.</p>
        <footer className="bx-foot">
          <button className="bx-link" onClick={() => void act("leave", { do: "leave" }).then((ok) => ok && gone.current(""))}>Stop waiting</button>
        </footer>
        {(note || lost) && <p className="bx-problem" role="alert">{note || "I can't reach the room. Trying again."}</p>}
      </div>
    );
  if (!r) return <div className="bx-page bx-friends">{lost ? <p className="bx-problem" role="alert">I can't reach the room. Trying again.</p> : <p className="bx-sub" role="status">Opening the room</p>}</div>;

  const send = async (toMilo: boolean) => {
    const text = draft.trim();
    if (!text || now.has("say")) return;
    atEnd.current = true;
    if (!(await act("say", { do: "say", text }))) return;
    setDraft((d) => (d.trim() === text ? "" : d)); // (what they typed since stays)
    if (toMilo) await act("milo", { do: "milo", how: "ask" });
  };
  const milo = (how: string, item?: string) => (atEnd.current = true, void act("milo", { do: "milo", how, ...(item ? { item } : {}) }));
  const pieces = projectParts(r.things), table = r.things.filter((t) => !(t.kind === "guide" && t.data.piece === true));
  const friend = r.friend, them = friend || "your friend";
  const thinking = now.has("milo"), adding = now.has("add"), miloOff = thinking || paused;
  const left2 = !friend && !r.waiting && (r.lines.some((l) => l.who === "friend") || r.things.some((t) => !t.mine)); // they were here, and left
  const put = async () => {
    const ok = add === "problem" ? await act("add", { do: "piece", kind: "problem", title: "", text: about }) : await act("add", { do: "make", kind: add, text: about, className: r.className, topic: r.topic });
    if (ok) (setAdd(null), setAbout(""));
  };
  const savePiece = async () => {
    if (!piece) return;
    if (!(await act("add", { do: "piece", title: piece.title, text: piece.text, n: piece.n ?? Math.max(0, ...pieces.map(orderOf)) + 1 }))) return;
    if (piece.from) await act("add", { do: "take", item: piece.from }); // the old one goes only once the new one is there
    setPiece(null);
  };
  return (
    <div className="bx-page bx-friends bx-inroom">
      <header className="bx-roomtop">
        <button className="bx-link" onClick={onList}><Icon k="back" size={16} /> Friends</button>
        <div>
          <h1>{r.className}</h1>
          <p className="bx-sub">{[r.topic, friend ? `You and ${friend}` : left2 ? "Your friend left" : "Just you so far"].filter(Boolean).join(" · ")}</p>
        </div>
        {!r.full && !left2 && <button className="bx-quiet" aria-expanded={code} onClick={() => setCode((c) => !c)}>{code ? "Hide the code" : "Invite a friend"}</button>}
        <button
          className="bx-link"
          onClick={() => {
            if (window.confirm(friend ? `Leave this room? ${friend} keeps it, and you can't come back in.` : "Leave this room? Everything in it is deleted.")) void act("leave", { do: "leave" }).then((ok) => ok && gone.current(""));
          }}
        >
          Leave
        </button>
        {r.creator && friend && (
          <button className="bx-link" onClick={() => window.confirm(`Delete this room for you and ${friend}? This can't be undone.`) && void act("leave", { do: "close" }).then((ok) => ok && gone.current(""))}>
            Delete room
          </button>
        )}
      </header>
      {r.waiting && (
        <section className="bx-knock" role="alert">
          <span><b>{r.waiting.name}</b> wants to come in. Is that your friend?</span>
          <button className="bx-go" disabled={now.has("let")} onClick={() => void act("let", { do: "let_in", id: r.waiting!.id, yes: true }).then((ok) => ok && setCode(false))}>Let them in</button>
          <button className="bx-link" disabled={now.has("let")} onClick={() => void act("let", { do: "let_in", id: r.waiting!.id, yes: false })}>No</button>
        </section>
      )}
      {code && !r.full && !left2 && <Code M={M} room={id} friend="" />}
      {(note || lost) && <p className="bx-problem" role="alert">{note || "I can't reach the room. Trying again."}</p>}
      <div className="bx-two">
        <section className="bx-talkside" aria-label="Talk">
          <div className="bx-lines" ref={talk} onScroll={(e) => void (atEnd.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 60)} tabIndex={0} role="log" aria-label="What was said">
            {!r.lines.length && <p className="bx-sub">{friend ? `Say hi to ${friend}, or ask Milo to teach you both.` : "Invite a friend, or start building. They see it all when they come in."}</p>}
            {r.lines.map((l) => (
              <div key={l.id} className="bx-lineof" data-who={l.who}>
                <small>{l.who === "milo" ? "Milo" : l.who === "me" ? "You" : l.name}</small>
                <p className="bx-said"><MathText text={l.body} /></p>
                {l.who === "milo" && <button className="bx-link" onClick={() => (setTab("project"), setPiece({ title: "", text: l.body }))}>Add to our project</button>}
              </div>
            ))}
            {thinking && <p className="bx-sub" role="status">Milo is thinking</p>}
          </div>
          <div className="bx-jobs" role="group" aria-label="Milo">
            <button className="bx-quiet" disabled={miloOff} onClick={() => milo("teach")}>Teach us</button>
            <button className="bx-quiet" disabled={miloOff} onClick={() => milo("stuck")}>We're stuck</button>
            <button className="bx-quiet" onClick={() => (setTab("table"), setAdd("quiz"))}>Quiz us</button>
          </div>
          <form className="bx-saybox" onSubmit={(e: FormEvent) => (e.preventDefault(), void send(false))}>
            <label htmlFor="bx-roomsay" className="hb-sr">Write to {them}</label>
            <textarea
              id="bx-roomsay"
              rows={2}
              maxLength={4000}
              value={draft}
              placeholder={friend ? `Write to ${friend}` : "Write something"}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send(false));
              }}
            />
            <button type="button" className="bx-quiet" disabled={!draft.trim() || miloOff} onClick={() => void send(true)}>Ask Milo</button>
            <button type="submit" className="bx-go" disabled={!draft.trim() || now.has("say")}>Send</button>
          </form>
        </section>

        <section className="bx-tableside" aria-label="What you're working on">
          <div className="bx-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "project"} onClick={() => setTab("project")}>Our project{pieces.length ? ` (${pieces.length})` : ""}</button>
            <button role="tab" aria-selected={tab === "table"} onClick={() => setTab("table")}>On the table{table.length ? ` (${table.length})` : ""}</button>
          </div>
          {tab === "project" ? (
            <div className="bx-tab" role="tabpanel">
              {pieces.map((t) => (
                <article key={t.id} className="bx-piece">
                  <h2>{t.title === "Untitled" ? "" : t.title}</h2>
                  <p className="bx-said"><MathText text={String(t.data.text ?? "")} /></p>
                  <footer>
                    <span>{t.mine ? "You" : t.by}</span>
                    {t.mine && <button className="bx-link" onClick={() => setPiece({ title: t.title === "Untitled" ? "" : t.title, text: String(t.data.text ?? ""), from: t.id, n: orderOf(t) })}>Change</button>}
                    {t.mine && <button className="bx-link" disabled={now.has("take")} onClick={() => window.confirm("Take this part out?") && void act("take", { do: "take", item: t.id })}>Take out</button>}
                  </footer>
                </article>
              ))}
              {!pieces.length && !piece && <p className="bx-sub">Build one thing together. Each of you adds parts, and Milo's answers can go in too.</p>}
              {piece ? (
                <div className="bx-form">
                  <label htmlFor="bx-pt" className="hb-sr">Name of this part</label>
                  <input id="bx-pt" value={piece.title} maxLength={200} placeholder="Name this part" onChange={(e) => setPiece({ ...piece, title: e.target.value })} />
                  <label htmlFor="bx-pb" className="hb-sr">This part</label>
                  <textarea id="bx-pb" rows={8} value={piece.text} maxLength={20000} placeholder="Write it here" onChange={(e) => setPiece({ ...piece, text: e.target.value })} />
                  <footer>
                    <button className="bx-go" disabled={!piece.text.trim() || adding} onClick={() => void savePiece()}>{piece.from ? "Save it" : "Add it"}</button>
                    <button className="bx-link" onClick={() => setPiece(null)}>Cancel</button>
                  </footer>
                </div>
              ) : (
                <footer className="bx-foot">
                  <button className="bx-go" onClick={() => setPiece({ title: "", text: "" })}>Add a part</button>
                  {pieces.length > 0 && (
                    <button className="bx-quiet" disabled={now.has("keep")} onClick={() => void act("keep", { do: "keep", title: `${r.topic || r.className}: our project`, className: r.className, text: projectText(r.things) }).then((ok) => ok && (setKept(true), window.setTimeout(() => setKept(false), 2500)))}>
                      {kept ? "Saved to your Library" : "Keep a copy"}
                    </button>
                  )}
                </footer>
              )}
            </div>
          ) : (
            <div className="bx-tab" role="tabpanel">
              {table.map((t) => (
                <article key={t.id} className="bx-piece">
                  <button className="bx-thing" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>
                    <b>{t.title}</b>
                    <small>
                      {KINDS[t.kind] ?? "Something"} from {t.mine ? "you" : t.by}
                      {t.kind === "quiz" || t.kind === "problem" ? (t.shown && t.myAnswer !== undefined ? ", both answered" : t.myAnswer !== undefined ? `, waiting for ${them}` : ", your turn") : ""}
                    </small>
                  </button>
                  {open === t.id && (
                    <>
                      {t.kind === "quiz" || t.kind === "problem" ? (
                        <Quiz key={`${t.id}${t.shown}`} t={t} friend={friend} busy={now.has("answer")} thinking={thinking} paused={paused} onAnswer={(a) => void act("answer", { do: "answer", item: t.id, answer: a })} onOver={() => milo("over", t.id)} />
                      ) : t.kind === "cards" ? (
                        <Cards data={t.data} />
                      ) : (
                        <p className="bx-said"><MathText text={String(t.data.text ?? "")} /></p>
                      )}
                      {t.mine && <button className="bx-link" disabled={now.has("take")} onClick={() => window.confirm("Take this off the table for both of you?") && void act("take", { do: "take", item: t.id })}>Take it off</button>}
                    </>
                  )}
                </article>
              ))}
              {!table.length && !add && <p className="bx-sub">Put something here for both of you: a quiz, flashcards, a guide or a problem.</p>}
              {add === "pick" ? (
                <div className="bx-addlist">
                  {([["quiz", "Quiz us", "Milo writes it, you both answer"], ["cards", "Flashcards", "Milo makes a set"], ["guide", "Study guide", "Milo writes one page"], ["problem", "A problem", "You both try it first"], ["mine", "Something of mine", "From your Library"]] as const).map(([k, a, b]) => (
                    <button key={k} onClick={() => (setAdd(k), k === "mine" && void M.friends<{ list: typeof own }>({ do: "mine" }).then((x) => x.ok && setOwn(x.list), () => {}))}>
                      <b>{a}</b>
                      <small>{b}</small>
                    </button>
                  ))}
                  <button className="bx-link" onClick={() => setAdd(null)}>Cancel</button>
                </div>
              ) : add === "mine" ? (
                <div className="bx-addlist">
                  <p className="bx-sub">{own.length ? "Pick one. They'll see all of it." : "Nothing in your Library yet."}</p>
                  {own.map((o) => (
                    <button key={o.id} disabled={adding} onClick={() => void act("add", { do: "share", id: o.id }).then((ok) => ok && setAdd(null))}>
                      <b>{o.title}</b>
                      <small>{o.what}</small>
                    </button>
                  ))}
                  <button className="bx-link" onClick={() => setAdd(null)}>Cancel</button>
                </div>
              ) : add ? (
                <div className="bx-form">
                  <label htmlFor="bx-about">{add === "problem" ? "Type or paste the problem" : `${KINDS[add]} on what?`}</label>
                  {add === "problem" ? <textarea id="bx-about" autoFocus rows={5} maxLength={8000} value={about} onChange={(e) => setAbout(e.target.value)} /> : <input id="bx-about" autoFocus maxLength={300} value={about} placeholder={r.topic || "Chapter 4, supply and demand"} onChange={(e) => setAbout(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !adding && !paused && void put()} />}
                  <footer>
                    <button className="bx-go" disabled={adding || (add === "problem" ? !about.trim() : paused)} onClick={() => void put()}>{adding ? (add === "problem" ? "Adding" : "Milo is making it") : add === "problem" ? "Put it on the table" : "Make it"}</button>
                    <button className="bx-link" onClick={() => setAdd(null)}>Cancel</button>
                  </footer>
                </div>
              ) : (
                <footer className="bx-foot"><button className="bx-go" onClick={() => setAdd("pick")}>Add something</button></footer>
              )}
            </div>
          )}
        </section>
      </div>
      {paused && <p className="bx-sub">Milo is paused, so he won't answer here. You two can keep going.</p>}
    </div>
  );
}

export default function FriendsPage({ M, classes, name, start, onStarted, paused, onKnock, wide }: { M: Milo; classes: { id: string; name: string }[]; name: string; /** the class "Study with a friend" was pressed in */ start: string | null; onStarted: () => void; paused: boolean; /** what the sidebar should say */ onKnock: (on: boolean) => void; /** a room is open: it uses the whole width */ wide: (on: boolean) => void }) {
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
        <Room key={at} M={M} id={at} paused={paused} onList={() => (setNote(""), setAt(null))} onGone={(why) => (drafts.delete(at), setNote(why), setAt(null))} />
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
