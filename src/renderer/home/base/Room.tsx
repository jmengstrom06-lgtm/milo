// A room for two: one big screen both of them use, their tools on top, the talk beside it, one bar to write in at the bottom.
// Why it is built this way is in claude/aevos-friends-design-dec27.md (the studies) and roomLogic.ts (the rules).
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Out, RoomThing, RoomView } from "../../../main/friends";
import MathText from "../../MathText";
import { abouts, isPiece, isTeach, matchUp, nudge, onStage, splitOn, talkOf, teaching, timerEnd, type About, type Turn } from "./roomLogic";
import { Icon } from "./Shell";
import TwoMilos from "./TwoMilos";

type Milo = Window["milo"];
const EVERY = 2500, HIDDEN = 12_000;
export const WHAT_THEY_SEE = "They see your name, what you write here, and what you put on the table. Never your grades, your files or your other chats.";
/** "4:05" left, or "" when the code is dead. (pure) */
export function left(until: string, now: number): string {
  const s = Math.floor((Date.parse(until) - now) / 1000);
  return Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "";
}
export const orderOf = (t: Pick<RoomThing, "data">) => (typeof t.data.n === "number" ? t.data.n : 0);
/** The parts of the project, in order: one that was changed keeps its place. (pure) */
export const projectParts = <T extends Pick<RoomThing, "kind" | "data">>(things: T[]): T[] => things.filter((t) => t.kind === "guide" && t.data.piece === true).sort((a, b) => orderOf(a) - orderOf(b));
/** The project as one text, to keep or copy. (pure) */
export const projectText = (things: Pick<RoomThing, "kind" | "title" | "data">[]) =>
  projectParts(things).map((t) => `${t.title}\n${String(t.data.text ?? "")}`).join("\n\n");
const picksOf = (a: unknown): number[] => (Array.isArray((a as { picks?: unknown })?.picks) ? (a as { picks: unknown[] }).picks.map(Number) : []);
const textOf = (a: unknown): string => (typeof (a as { text?: unknown })?.text === "string" ? (a as { text: string }).text : "");
/** What they were writing in each room, if they step out to the list and back (this window only). */
type Piece = { title: string; text: string; from?: string; n?: number };
export const drafts = new Map<string, { draft: string; piece: Piece | null }>();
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

type Do = (what: string, a: { do: Parameters<Milo["friends"]>[0]["do"] } & Record<string, unknown>) => Promise<boolean>;
/** What is on the big screen. */
type Stage = { k: "start" } | { k: "thing"; id: string } | { k: "project" } | { k: "teach" } | { k: "make"; kind: "quiz" | "cards" | "guide" | "problem" | "any" } | { k: "mine" };

/** Words they can add to and take from: what they show about themselves is always their own choice. */
function Topics({ id, label, value, onChange }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void }) {
  const [t, setT] = useState("");
  const add = () => {
    const x = t.trim().slice(0, 80);
    if (x && value.length < 6 && !value.includes(x)) onChange([...value, x]);
    setT("");
  };
  return (
    <div className="bx-topics">
      <label htmlFor={id}>{label}</label>
      <div>
        {value.map((x) => (
          <button key={x} type="button" className="bx-chip" aria-label={`Take out ${x}`} onClick={() => onChange(value.filter((y) => y !== x))}>{x} <span aria-hidden="true">×</span></button>
        ))}
        {value.length < 6 && <input id={id} value={t} maxLength={80} placeholder={value.length ? "Add one" : "Type a topic, then Enter"} onChange={(e) => setT(e.target.value)} onBlur={add} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} />}
      </div>
    </div>
  );
}

/** Teach each other: each shows what they know and need, the two Milos fit them together, one round starts. */
function TeachStart({ M, r, now, act, onQuiz }: { M: Milo; r: RoomView; now: ReadonlySet<string>; act: Do; onQuiz: (topic: string) => void }) {
  const { mine, theirs } = abouts(r.things);
  const [me, setMe] = useState<About | null>(null);
  const [edit, setEdit] = useState(false);
  const them = r.friend || "your friend";
  const shown = !!mine && !edit;
  useEffect(() => {
    if (me) return;
    if (mine) return setMe({ strong: mine.strong, weak: mine.weak });
    let over = false;
    void M.friends<About>({ do: "about_me", className: r.className }).then((x) => !over && setMe(x.ok ? { strong: x.strong, weak: x.weak } : { strong: [], weak: [] }), () => !over && setMe({ strong: [], weak: [] }));
    return () => void (over = true);
  }, [M, r.className, mine?.id, me]);
  const show = async () => {
    if (!me || !(await act("add", { do: "mark", mark: "about", ...me }))) return;
    if (mine) await act("add", { do: "take", item: mine.id });
    setEdit(false);
  };
  const start = (t: Turn) => void act("add", { do: "mark", mark: "teach", topic: t.topic, me: t.iTeach });
  if (!shown)
    return (
      <div className="bx-fit">
        <h2>What can you teach, and what do you need?</h2>
        <p className="bx-sub">{them} sees only these words, and only when you press Show.</p>
        {me ? (
          <>
            <Topics id="bx-canteach" label="I can teach" value={me.strong} onChange={(strong) => setMe({ ...me, strong })} />
            <Topics id="bx-need" label="I want help with" value={me.weak} onChange={(weak) => setMe({ ...me, weak })} />
            <footer>
              <button className="bx-go" disabled={now.has("add") || !(me.strong.length || me.weak.length)} onClick={() => void show()}>Show {them}</button>
              {edit && <button className="bx-link" onClick={() => setEdit(false)}>Cancel</button>}
            </footer>
          </>
        ) : null}
      </div>
    );
  if (!theirs)
    return (
      <div className="bx-fit">
        <h2 role="status">{r.friend ? `Waiting for ${r.friend} to show theirs` : "Yours is ready"}</h2>
        <p className="bx-sub">{r.friend ? "Then your two Milos fit you together." : "When a friend comes in and shows theirs, your two Milos fit you together."}</p>
        <button className="bx-link" onClick={() => setEdit(true)}>Change mine</button>
      </div>
    );
  const m = matchUp(mine, theirs);
  const taught = (t: Turn) => r.things.some((x) => isTeach(x) && x.data.topic === t.topic && teaching(x, r.things).step === "done");
  return (
    <div className="bx-fit">
      <h2>{m.turns.length ? "Here's how you two fit" : "Pick what to teach"}</h2>
      {m.turns.map((t) => (
        <section key={`${t.iTeach}${t.topic}`} className="bx-turn">
          <div>
            <b>{t.iTeach ? `You teach ${t.topic}` : `${them} teaches ${t.topic}`}</b>
            <small>{taught(t) ? "You two did this one" : t.asked ? (t.iTeach ? `${them} asked for this` : "You asked for this") : t.iTeach ? "You know this one" : `${them} knows this one`}</small>
          </div>
          <button className="bx-go" disabled={now.has("add")} onClick={() => start(t)}>{taught(t) ? "Again" : "Start"}</button>
        </section>
      ))}
      {!m.turns.length && <p className="bx-sub">Neither of you listed something to teach. Add one, or start with a quiz.</p>}
      <footer>
        {m.quiz && <button className="bx-quiet" onClick={() => onQuiz(m.quiz!)}>Quiz us on {m.quiz}</button>}
        <button className="bx-link" onClick={() => setEdit(true)}>Change mine</button>
      </footer>
    </div>
  );
}

/** One round: one explains from memory, the other says it back, then Milo says what was missing. */
function Teach({ t, r, now, paused, act, onCheck, onNext }: { t: RoomThing; r: RoomView; now: ReadonlySet<string>; paused: boolean; act: Do; onCheck: () => void; onNext: () => void }) {
  const s = teaching(t, r.things), them = r.friend || "your friend";
  const [text, setText] = useState("");
  const my = (s.step === "explain" && s.iTeach) || (s.step === "back" && !s.iTeach);
  const send = async () => {
    if (await act("add", { do: "mark", mark: s.step, item: t.id, text })) setText("");
  };
  return (
    <div className="bx-teach">
      <ol className="bx-stepper" aria-label="Steps">
        {(["explain", "back", "done"] as const).map((k, i) => (
          <li key={k} aria-current={s.step === k ? "step" : undefined}>{["Explain", "Say it back", "Check"][i]}</li>
        ))}
      </ol>
      {s.said !== null && (
        <section className="bx-saidby">
          <small>{s.iTeach ? "You taught" : `${them} taught`}</small>
          <p className="bx-said"><MathText text={s.said} /></p>
        </section>
      )}
      {s.back !== null && (
        <section className="bx-saidby">
          <small>{s.iTeach ? `${them} said back` : "You said back"}</small>
          <p className="bx-said"><MathText text={s.back} /></p>
        </section>
      )}
      {my ? (
        <div className="bx-form">
          <label htmlFor="bx-teachbox">{s.step === "explain" ? `Explain ${s.topic} from memory, like ${them} has never seen it` : "Say it back in your own words, without copying"}</label>
          <textarea id="bx-teachbox" rows={6} maxLength={6000} value={text} placeholder={s.step === "explain" ? "The main idea first, then one small example" : "So it means"} onChange={(e) => setText(e.target.value)} />
          <footer>
            <button className="bx-go" disabled={!text.trim() || now.has("add")} onClick={() => void send()}>{s.step === "explain" ? `Teach ${them}` : "Say it back"}</button>
          </footer>
        </div>
      ) : s.step !== "done" ? (
        <p className="bx-sub" role="status">{s.step === "explain" ? `${them} is getting ready to teach you. Listen for one thing you didn't know.` : `${them} is saying it back to you.`}</p>
      ) : (
        <footer className="bx-foot">
          <button className="bx-go" disabled={now.has("milo") || paused} onClick={onCheck}>{now.has("milo") ? "Milo is thinking" : "Milo, what did we miss?"}</button>
          <button className="bx-quiet" onClick={onNext}>Next one</button>
        </footer>
      )}
    </div>
  );
}

const MAKE: Record<"quiz" | "cards" | "guide" | "problem" | "any", { title: string; ask: string; hint: string; go: string }> = {
  quiz: { title: "Quiz each other", ask: "A quiz on what?", hint: "You both answer first. Nobody sees an answer until you've both locked one in.", go: "Make the quiz" },
  problem: { title: "Solve together", ask: "Type or paste the problem", hint: "You each try it first. Then you see both, and find where you split.", go: "Put it up" },
  cards: { title: "Flashcards", ask: "Flashcards on what?", hint: "Milo makes a set for both of you.", go: "Make them" },
  guide: { title: "Study guide", ask: "A study guide on what?", hint: "One page, for both of you.", go: "Make it" },
  any: { title: "Anything else", ask: "What should Milo make for you two?", hint: "A table that compares two ideas, a memory trick, a practice plan. Say it in your own words.", go: "Make it" },
};
const TOOLS: { k: "teach" | "quiz" | "problem" | "project"; name: string; what: string }[] = [
  { k: "teach", name: "Teach each other", what: "Take turns" },
  { k: "quiz", name: "Quiz each other", what: "Answer first" },
  { k: "problem", name: "Solve together", what: "One problem" },
  { k: "project", name: "Our project", what: "Build it" },
];

export function Room({ M, id, paused, onGone, onList, onKnock }: { M: Milo; id: string; paused: boolean; /** someone is at the door, or not any more */ onKnock: (on: boolean) => void; onGone: (why: string) => void; onList: () => void }) {
  const [r, setR] = useState<RoomView | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [note, setNote] = useState("");
  const [lost, setLost] = useState(false);
  const [draft, setDraft] = useState(drafts.get(id)?.draft ?? "");
  const [now, setNow] = useState<Set<string>>(new Set()); // what is on its way. Milo thinking never stops the two of them.
  const [piece, setPiece] = useState<Piece | null>(drafts.get(id)?.piece ?? null);
  useEffect(() => void drafts.set(id, { draft, piece }), [id, draft, piece]);
  const [stage, setStage] = useState<Stage>({ k: "start" });
  const [about, setAbout] = useState("");
  const [to, setTo] = useState<"friend" | "milo">("friend");
  const [menu, setMenu] = useState<"" | "more" | "room">("");
  const [code, setCode] = useState(false);
  const [own, setOwn] = useState<{ id: string; title: string; what: string }[] | null>(null);
  const [kept, setKept] = useState(false);
  const [put, setPut] = useState<{ id: string; text: string } | null>(null); // they put something up while I was in the middle of mine
  const [gonePrompts, setGonePrompts] = useState<ReadonlySet<string>>(new Set());
  const [clock, setClock] = useState(Date.now());
  const [side, setSide] = useState<"stage" | "talk">("stage"); // (narrow window: one at a time)
  const [seenLines, setSeenLines] = useState(0);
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

  useEffect(() => {
    const t = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Something new on the table opens for both. In the middle of writing something of mine, I'm told instead.
  const known = useRef<Set<string> | null>(null);
  const midway = useRef(false);
  midway.current = (stage.k === "make" && !!about.trim()) || (stage.k === "project" && !!piece?.text.trim()) || !!document.activeElement?.closest?.(".bx-stage textarea, .bx-stage input[type=text], .bx-stage input:not([type])");
  const all = r ? onStage(r.things) : [];
  const ids = all.map((t) => t.id).join();
  useEffect(() => {
    if (!r) return;
    if (!known.current) return void (known.current = new Set(all.map((t) => t.id)));
    const fresh = all.filter((t) => !known.current!.has(t.id));
    for (const t of all) known.current.add(t.id);
    const t = fresh.at(-1);
    if (!t) return;
    if (t.mine || !midway.current) (setStage({ k: "thing", id: t.id }), setPut(null));
    else setPut({ id: t.id, text: `${t.by} put up ${t.title}` });
  }, [ids, !!r]);

  const knocking = !!r?.waiting;
  useEffect(() => void (r && onKnock(knocking)), [knocking, !!r]);
  const talk = useRef<HTMLDivElement>(null);
  const said = useMemo(() => (r ? talkOf(r.lines, r.things, r.myName, r.friend) : []), [r]);
  const n = said.length, atEnd = useRef(true);
  useEffect(() => {
    const el = talk.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight; // (reading further up: it stays where they are)
  }, [n, now, side]);
  const narrow = useRef(false);
  narrow.current = window.innerWidth <= 860;
  useEffect(() => {
    if (!narrow.current || side === "talk") setSeenLines(n);
  }, [n, side]);
  const menuBox = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element)?.closest?.(".bx-menubox")) setMenu("");
    };
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", off);
    return () => (document.removeEventListener("pointerdown", off), document.removeEventListener("keydown", off));
  }, [menu]);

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

  const friend = r.friend, them = friend || "your friend";
  const lists = abouts(r.things), fit = !!lists.mine && !!lists.theirs;
  const milos = (
    <TwoMilos
      facing={fit}
      mine={{ name: `${r.myName}'s Milo`, says: fit ? "Matched you up" : lists.mine ? "Has your list" : "Ready when you are", moment: now.has("milo") ? "think" : fit ? "offering" : "rest", here: true }}
      theirs={{ name: friend ? `${friend}'s Milo` : "Your friend's Milo", says: fit ? "Matched you up" : lists.theirs ? `Has ${friend}'s list` : friend ? `Waiting for ${friend}` : "Not here yet", moment: !friend ? "sleep" : now.has("milo") ? "think" : fit ? "offering" : "rest", here: !!friend }}
    />
  );
  const thinking = now.has("milo"), adding = now.has("add");
  const left2 = !friend && !r.waiting && (r.lines.some((l) => l.who === "friend") || r.things.some((t) => !t.mine)); // they were here, and left
  const pieces = projectParts(r.things);
  const open = stage.k === "thing" ? r.things.find((t) => t.id === stage.id) : undefined;
  const at: Stage = stage.k === "thing" && !open ? { k: "start" } : stage; // (taken off while it was open)
  const timer = timerEnd(r.things, clock);
  const tip = nudge({ lines: r.lines, things: r.things, friend, now: clock, busy: thinking || adding || !!draft.trim() || midway.current || !!timer, gone: gonePrompts });
  const go = (s: Stage) => (setMenu(""), setPut(null), setSide("stage"), setStage(s), s.k === "make" && setAbout(""), s.k === "mine" && (setOwn(null), void M.friends<{ list: { id: string; title: string; what: string }[] }>({ do: "mine" }).then((x) => setOwn(x.ok ? x.list : []), () => setOwn([]))));
  const tool = (k: (typeof TOOLS)[number]["k"]) => go(k === "teach" ? { k: "teach" } : k === "project" ? { k: "project" } : { k: "make", kind: k });
  const lit = at.k === "teach" || (open && isTeach(open)) ? "teach" : at.k === "project" ? "project" : at.k === "make" ? at.kind : open?.kind === "quiz" ? "quiz" : open?.kind === "problem" ? "problem" : "";
  const send = async (words = draft, milo = to === "milo") => {
    const text = words.trim();
    if (!text || now.has("say")) return;
    atEnd.current = true;
    setSide("talk"); // (narrow window: see it land)
    if (!(await act("say", { do: "say", text }))) return;
    if (words === draft) setDraft((d) => (d.trim() === text ? "" : d)); // (what they typed since stays)
    if (milo) await act("milo", { do: "milo", how: "ask" });
  };
  const milo = (how: string, item?: string) => (atEnd.current = true, setSide("talk"), void act("milo", { do: "milo", how, ...(item ? { item } : {}) }));
  const makeIt = async (kind: keyof typeof MAKE) => {
    const ok = kind === "problem" ? await act("add", { do: "piece", kind, title: "", text: about }) : await act("add", { do: "make", kind: kind === "any" ? "guide" : kind, text: about, className: r.className, topic: r.topic });
    if (ok) setAbout("");
  };
  const savePiece = async () => {
    if (!piece) return;
    if (!(await act("add", { do: "piece", title: piece.title, text: piece.text, n: piece.n ?? Math.max(0, ...pieces.map(orderOf)) + 1 }))) return;
    if (piece.from) await act("add", { do: "take", item: piece.from }); // the old one goes only once the new one is there
    setPiece(null);
  };
  const split = open ? splitOn(open) : [];
  const unread = Math.max(0, n - seenLines);

  const head = (title: string, sub?: string, extra?: ReactNode) => (
    <header className="bx-stagehead">
      <div>
        <h2>{title}</h2>
        {sub && <p className="bx-sub">{sub}</p>}
      </div>
      {extra}
    </header>
  );
  const screen = () => {
    if (at.k === "teach")
      return (
        <>
          {milos}
          <TeachStart M={M} r={r} now={now} act={act} onQuiz={(t) => (go({ k: "make", kind: "quiz" }), setAbout(t))} />
        </>
      );
    if (at.k === "make") {
      const m = MAKE[at.kind], big = at.kind === "problem";
      const stop = adding || (big || at.kind === "any" ? !about.trim() : false) || (!big && paused);
      return (
        <>
          {head(m.title, m.hint)}
          <div className="bx-form">
            <label htmlFor="bx-about">{m.ask}</label>
            {big ? <textarea id="bx-about" autoFocus rows={6} maxLength={8000} value={about} onChange={(e) => setAbout(e.target.value)} /> : <input id="bx-about" autoFocus maxLength={300} value={about} placeholder={at.kind === "any" ? "" : r.topic || "Chapter 4, supply and demand"} onChange={(e) => setAbout(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && !stop && void makeIt(at.kind)} />}
            <footer>
              <button className="bx-go" disabled={stop} onClick={() => void makeIt(at.kind)}>{adding ? (big ? "Putting it up" : "Milo is making it") : m.go}</button>
              <button className="bx-link" onClick={() => go({ k: "start" })}>Cancel</button>
            </footer>
          </div>
        </>
      );
    }
    if (at.k === "mine")
      return (
        <>
          {head("Something of yours", `Pick one. ${them} will see all of it.`)}
          {own === null ? <p className="bx-sub" role="status">Looking in your Library</p> : !own.length ? <p className="bx-sub">Nothing in your Library yet.</p> : null}
          <div className="bx-addlist">
            {own?.map((o) => (
              <button key={o.id} disabled={adding} onClick={() => void act("add", { do: "share", id: o.id })}>
                <b>{o.title}</b>
                <small>{o.what}</small>
              </button>
            ))}
          </div>
        </>
      );
    if (at.k === "project")
      return (
        <>
          {head(
            "Our project",
            pieces.length ? undefined : "One thing you build together. Each of you adds parts, and Milo's answers can go in too.",
            pieces.length > 0 ? (
              <button className="bx-quiet" disabled={now.has("keep")} onClick={() => void act("keep", { do: "keep", title: `${r.topic || r.className}: our project`, className: r.className, text: projectText(r.things) }).then((ok) => ok && (setKept(true), window.setTimeout(() => setKept(false), 2500)))}>
                {kept ? "Saved to your Library" : "Keep a copy"}
              </button>
            ) : null
          )}
          {pieces.map((t) => (
            <article key={t.id} className="bx-piece">
              <h3>{t.title === "Untitled" ? "" : t.title}</h3>
              <p className="bx-said"><MathText text={String(t.data.text ?? "")} /></p>
              <footer>
                <span>{t.mine ? "You" : t.by}</span>
                {t.mine && <button className="bx-link" onClick={() => setPiece({ title: t.title === "Untitled" ? "" : t.title, text: String(t.data.text ?? ""), from: t.id, n: orderOf(t) })}>Change</button>}
                {t.mine && <button className="bx-link" disabled={now.has("take")} onClick={() => window.confirm("Take this part out?") && void act("take", { do: "take", item: t.id })}>Take out</button>}
              </footer>
            </article>
          ))}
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
            <footer className="bx-foot"><button className="bx-go" onClick={() => setPiece({ title: "", text: "" })}>Add a part</button></footer>
          )}
        </>
      );
    if (open)
      return (
        <>
          {head(
            isTeach(open) ? teaching(open, r.things).topic : open.title,
            isTeach(open) ? undefined : `${KINDS[open.kind] ?? "Something"} from ${open.mine ? "you" : open.by}`,
            open.mine ? <button className="bx-link" disabled={now.has("take")} onClick={() => window.confirm("Take this off the screen for both of you?") && void act("take", { do: "take", item: open.id })}>Take it off</button> : null
          )}
          {isTeach(open) ? (
            <Teach key={open.id} t={open} r={r} now={now} paused={paused} act={act} onCheck={() => milo("check", open.id)} onNext={() => go({ k: "teach" })} />
          ) : open.kind === "quiz" || open.kind === "problem" ? (
            <>
              <Quiz key={`${open.id}${open.shown}`} t={open} friend={friend} busy={now.has("answer")} thinking={thinking} paused={paused} onAnswer={(a) => void act("answer", { do: "answer", item: open.id, answer: a })} onOver={() => milo("over", open.id)} />
              {split.length > 0 && (
                <section className="bx-split">
                  <p><b>You two split on {split.length === 1 ? "one question" : `${split.length} questions`}.</b> Say why you picked yours, then both answer again.</p>
                  <button className="bx-quiet" disabled={adding} onClick={() => void act("add", { do: "again", title: `Once more: ${open.title.replace(/^Once more: /, "")}`, questions: split })}>Answer those again</button>
                </section>
              )}
            </>
          ) : open.kind === "cards" ? (
            <Cards key={open.id} data={open.data} />
          ) : (
            <p className="bx-said"><MathText text={String(open.data.text ?? "")} /></p>
          )}
        </>
      );
    return (
      <div className="bx-startstage">
        {milos}
        <h2>{friend ? "What do you two want to do?" : left2 ? "Your friend left. All of this is still yours." : "Get it ready, then invite a friend"}</h2>
        <button className="bx-bigone" onClick={() => tool("teach")}>
          <b>Let your Milos match you up</b>
          <small>You each show what you know and what you need. They fit you together.</small>
        </button>
        {all.length > 0 && (
          <section aria-label="Already here">
            <h3>Already here</h3>
            <div className="bx-addlist">
              {[...all].reverse().slice(0, 8).map((t) => (
                <button key={t.id} onClick={() => go({ k: "thing", id: t.id })}>
                  <b>{t.title}</b>
                  <small>
                    {isTeach(t) ? "Teaching" : KINDS[t.kind] ?? "Something"} from {t.mine ? "you" : t.by}
                    {t.kind === "quiz" || t.kind === "problem" ? (t.shown && t.myAnswer !== undefined ? ", both answered" : t.myAnswer !== undefined ? `, waiting for ${them}` : ", your turn") : ""}
                  </small>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  };

  return (
    <div className="bx-page bx-friends bx-inroom" data-side={side}>
      <header className="bx-roomtop">
        <button className="bx-link" onClick={onList}><Icon k="back" size={16} /> Friends</button>
        <div>
          <h1>{r.className}</h1>
          <p className="bx-sub">{[r.topic, friend ? `You and ${friend}` : left2 ? "Your friend left" : "Just you so far"].filter(Boolean).join(" · ")}</p>
        </div>
        {timer && (
          <button className="bx-timer" title={timer.mine ? "Stop the timer" : `${them} started this`} disabled={!timer.mine || now.has("take")} onClick={() => void act("take", { do: "take", item: timer.id })} aria-label={`${Math.ceil(timer.left / 60000)} minutes left${timer.mine ? ". Stop the timer" : ""}`}>
            {Math.floor(timer.left / 60000)}:{String(Math.floor(timer.left / 1000) % 60).padStart(2, "0")}
          </button>
        )}
        {!r.full && !left2 && <button className="bx-quiet" aria-expanded={code} onClick={() => setCode((c) => !c)}>{code ? "Hide the code" : "Invite a friend"}</button>}
        <span className="bx-menubox">
          <button className="bx-link" aria-expanded={menu === "room"} onClick={() => setMenu(menu === "room" ? "" : "room")}>Room</button>
          {menu === "room" && (
            <span className="bx-menu2">
              <button
                onClick={() => {
                  setMenu("");
                  if (window.confirm(friend ? `Leave this room? ${friend} keeps it, and you can't come back in.` : "Leave this room? Everything in it is deleted.")) void act("leave", { do: "leave" }).then((ok) => ok && gone.current(""));
                }}
              >
                Leave the room
              </button>
              {r.creator && friend && <button onClick={() => (setMenu(""), window.confirm(`Delete this room for you and ${friend}? This can't be undone.`) && void act("leave", { do: "close" }).then((ok) => ok && gone.current("")))}>Delete it for both</button>}
            </span>
          )}
        </span>
      </header>

      <nav className="bx-toolrow" aria-label="Tools" ref={menuBox}>
        {TOOLS.map((t) => (
          <button key={t.k} aria-pressed={lit === t.k} onClick={() => tool(t.k)}>
            <b>{t.name}</b>
            <small>{t.what}</small>
          </button>
        ))}
        <span className="bx-menubox">
          <button aria-expanded={menu === "more"} aria-pressed={at.k === "mine" || lit === "cards" || lit === "guide" || lit === "any"} onClick={() => setMenu(menu === "more" ? "" : "more")}>
            <b>More</b>
            <small>Everything else</small>
          </button>
          {menu === "more" && (
            <span className="bx-menu2">
              <button onClick={() => go({ k: "make", kind: "cards" })}>Flashcards</button>
              <button onClick={() => go({ k: "make", kind: "guide" })}>Study guide</button>
              <button onClick={() => go({ k: "mine" })}>Something from my Library</button>
              <button disabled={!!timer || adding} onClick={() => (setMenu(""), void act("add", { do: "mark", mark: "timer", minutes: 25 }))}>25 minutes together</button>
              <button onClick={() => go({ k: "make", kind: "any" })}>Anything else, just say it</button>
            </span>
          )}
        </span>
      </nav>

      {r.waiting && (
        <section className="bx-knock" role="alert">
          <span><b>{r.waiting.name}</b> wants to come in. Is that your friend?</span>
          <button className="bx-go" disabled={now.has("let")} onClick={() => void act("let", { do: "let_in", id: r.waiting!.id, yes: true }).then((ok) => ok && setCode(false))}>Let them in</button>
          <button className="bx-link" disabled={now.has("let")} onClick={() => void act("let", { do: "let_in", id: r.waiting!.id, yes: false })}>No</button>
        </section>
      )}
      {code && !r.full && !left2 && <Code M={M} room={id} friend="" />}
      {(note || lost) && <p className="bx-problem" role="alert">{note || "I can't reach the room. Trying again."}</p>}

      <div className="bx-sides" role="group" aria-label="Show">
        <button aria-pressed={side === "stage"} onClick={() => setSide("stage")}>Screen</button>
        <button aria-pressed={side === "talk"} onClick={() => setSide("talk")}>Talk{side === "stage" && unread ? ` (${unread})` : ""}</button>
      </div>
      <div className="bx-two">
        <section className="bx-stage" aria-label="Your shared screen">
          {put && (
            <p className="bx-putup" role="status">
              <span>{put.text}</span>
              <button className="bx-quiet" onClick={() => go({ k: "thing", id: put.id })}>Open it</button>
            </p>
          )}
          {at.k !== "start" && <button className="bx-link bx-backstage" onClick={() => go({ k: "start" })}><Icon k="back" size={14} /> Back</button>}
          {screen()}
        </section>
        <section className="bx-talkside" aria-label="Talk">
          <div className="bx-lines" ref={talk} onScroll={(e) => void (atEnd.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 60)} tabIndex={0} role="log" aria-label="What was said">
            {!said.length && <p className="bx-sub">{friend ? `Say hi to ${friend}.` : "What you two write shows up here."}</p>}
            {said.map((l) =>
              l.who === "event" ? (
                <button key={l.id} className="bx-event" onClick={() => go({ k: "thing", id: l.open! })}><b>{l.name}</b> {l.body}</button>
              ) : (
                <div key={l.id} className="bx-lineof" data-who={l.who}>
                  <small>{l.name}</small>
                  <p className="bx-said"><MathText text={l.body} /></p>
                  {l.who === "milo" && <button className="bx-link" onClick={() => (setPiece({ title: "", text: l.body }), go({ k: "project" }))}>Add to our project</button>}
                  {l.open === "teach" && <button className="bx-link" onClick={() => go({ k: "teach" })}>Start</button>}
                </div>
              )
            )}
            {thinking && <p className="bx-sub" role="status">Milo is thinking</p>}
          </div>
        </section>
      </div>

      <footer className="bx-bar">
        {tip && (
          <p className="bx-tip" role="status">
            <span>{tip.text}</span>
            <button className="bx-quiet" onClick={() => (setGonePrompts((g) => new Set(g).add(tip.key)), tool(tip.does === "solve" ? "problem" : tip.does))}>{tip.label}</button>
            <button className="bx-link" onClick={() => setGonePrompts((g) => new Set(g).add(tip.key))}>Not now</button>
          </p>
        )}
        <form onSubmit={(e: FormEvent) => (e.preventDefault(), void send())}>
          <div className="bx-to" role="group" aria-label="Write to">
            <button type="button" aria-pressed={to === "friend"} onClick={() => setTo("friend")}>{friend || "Friend"}</button>
            <button type="button" aria-pressed={to === "milo"} onClick={() => setTo("milo")}>Milo</button>
          </div>
          <label htmlFor="bx-roomsay" className="hb-sr">{to === "milo" ? "Ask Milo, you both see it" : `Write to ${them}`}</label>
          <textarea
            id="bx-roomsay"
            rows={1}
            maxLength={4000}
            value={draft}
            placeholder={to === "milo" ? (friend ? `Ask Milo. ${friend} sees it too` : "Ask Milo") : friend ? `Write to ${friend}` : "Write something"}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), !(to === "milo" && (thinking || paused)) && void send());
            }}
          />
          {to === "milo" && !draft.trim() && (
            <>
              <button type="button" className="bx-quiet" disabled={thinking || paused} onClick={() => milo("teach")}>Teach us</button>
              <button type="button" className="bx-quiet" disabled={thinking || paused} onClick={() => milo("stuck")}>We're stuck</button>
            </>
          )}
          <button type="submit" className="bx-go" disabled={!draft.trim() || now.has("say") || (to === "milo" && (thinking || paused))}>{to === "milo" ? "Ask" : "Send"}</button>
        </form>
        {paused && <p className="bx-sub">Milo is paused, so he won't answer here. You two can keep going.</p>}
      </footer>
    </div>
  );
}
