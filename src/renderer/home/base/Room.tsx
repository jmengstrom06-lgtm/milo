// A room for two: one open screen both of them draw and build on, their tools at the top left, the chat with the friend at the
// top right (open or closed), and one bar at the bottom to ask Milo, who shows things on the same screen.
// Why it is built this way is in claude/aevos-open-screen-dec27.md (the research) and roomLogic.ts (the rules).
import { Component, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Out, RoomThing, RoomView } from "../../../main/friends";
import { boundsOf, startShapes, type Shape } from "../../../main/roomBoard";
import { takeLanding, type ScreenAsk } from "../../landing";
import MathText from "../../MathText";
import type { Sketch } from "../../kit/types";
import Board, { type BoardHandle, type Picked } from "./Board";
import { around, pictureOf } from "./boardDraw";
import FilePanel, { docOf } from "./FilePanel";
import { blobOf, FILE_TYPES, pasted, readFile, type Ready } from "./files";
import { forgetBoard, newId, type Thing, useBoard } from "./boardSync";
import { Glyph, ToolBar, type Use } from "./BoardTools";
import { findChats, newest, has, type PastChat } from "./chats";
import { joined, Speaking, useDictation } from "./Dictate";
import { abouts, fitOf, fromPast, isTeach, leftOver, nudge, onStage, splitOn, talkOf, teaching, timerEnd, topicOf, twinOf, type About, type Turn } from "./roomLogic";
import { keepAsNote, pictureFrom } from "./Made";
import { jobStop, noteParts, noteWords, textOf as wordsOf, type Made } from "./madeList";
import { Icon } from "./Shell";
import TwoMilos, { MiloFigure } from "./TwoMilos";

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
const CLASS_KEY = "aevos.roomClass";
const classFor = (id: string): string | null => {
  try {
    return (JSON.parse(localStorage.getItem(CLASS_KEY) ?? "{}") as Record<string, string>)[id] ?? null;
  } catch {
    return null;
  }
};
const keepClass = (id: string, cls: string) => {
  try {
    localStorage.setItem(CLASS_KEY, JSON.stringify({ ...(JSON.parse(localStorage.getItem(CLASS_KEY) ?? "{}") as object), [id]: cls }));
  } catch {
    /* asked again next time */
  }
};
/** What they were writing in each room, if they step out to the list and back (this window only). */
const drafts = new Map<string, { ask: string; talk: string }>();
/** What they have written or picked on the shared screen and not sent yet. It is there again when they come back to it. */
type Desk = Map<string, unknown>;
const desks = new Map<string, Desk>();
export const forget = (room: string) => (drafts.delete(room), desks.delete(room), forgetBoard(room));
function useDesk<T>(desk: Desk, key: string, start: T): [T, (v: T | null) => void] {
  const [v, setV] = useState<T>(() => (desk.has(key) ? (desk.get(key) as T) : start));
  return [v, (x) => (x === null ? (desk.delete(key), setV(start)) : (desk.set(key, x), setV(x)))];
}
const teachKey = (t: RoomThing, step: string) => `teach ${topicOf(t).toLowerCase()} ${step}`;
/** If something in a room can't be shown, the rest of Home stays, and there is a way out. */
export class RoomGuard extends Component<{ children: ReactNode; /** my own screen: leaving would delete it */ alone: boolean; onLeave: () => void; onList: () => void }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError = () => ({ broke: true });
  render() {
    if (!this.state.broke) return this.props.children;
    return (
      <div className="bx-page bx-friends">
        <p className="bx-problem" role="alert">Something on this board can't be shown.</p>
        <footer className="bx-foot">
          <button className="bx-go" onClick={this.props.onList}>Back to my rooms</button>
          {!this.props.alone && <button className="bx-link" onClick={() => window.confirm("Leave this room for good?") && this.props.onLeave()}>Leave this room</button>}
        </footer>
      </div>
    );
  }
}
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
      <p className="bx-sub">Send this to {friend || "your friend"}. They open Study Rooms and put it in Join a friend.</p>
      {time ? (
        <>
          <strong aria-label={`Code ${c!.code.split("").join(" ")}`}>{shown}</strong>
          <footer>
            <button className="bx-go" onClick={() => void navigator.clipboard.writeText(shown!).then(() => (setWhy(""), setCopied(true), window.setTimeout(() => setCopied(false), 1800)), () => (setCopied(false), setWhy("I couldn't copy it.")))}>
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

type ClassName = { id: string; name: string };
/** What was right, once it is over, and what I missed on its way to my own study plan. Only mine: nobody else sees it. */
function Learned({ M, t, right, topics, mine, classes, classId, onClass }: { M: Milo; t: RoomThing; right: number[]; topics: string[]; mine: (number | undefined)[]; classes: ClassName[]; classId: string | null; onClass: (id: string) => void }) {
  const [had, setHad] = useState<ReadonlySet<number>>(new Set()); // "I had it right": Milo can be wrong
  const [done, setDone] = useState<"" | "busy" | "saved" | "before" | "failed">("");
  const sure = right.map((x, i) => ({ i, ok: x === mine[i] || had.has(i), known: x >= 0 && mine[i] !== undefined && !!topics[i] })).filter((x) => x.known);
  const missed = sure.filter((x) => !x.ok);
  if (!sure.length) return null;
  const save = async () => {
    setDone("busy");
    const x = await M.friends<{ added: number }>({ do: "learned", id: classId, results: sure.map((q) => ({ topic: topics[q.i], right: q.ok, item: `${t.id}:${q.i}` })) }).catch(() => null);
    setDone(x?.ok ? (x.added ? "saved" : "before") : "failed");
  };
  return (
    <section className="bx-split bx-learned">
      <p><b>{missed.length ? `Milo thinks you missed ${missed.length} of ${right.length}.` : "You got these."}</b> {missed.length > 0 && "Only you see this."}</p>
      {done !== "saved" && done !== "before" && missed.map((x) => (
        <p key={x.i}>{x.i + 1}. {topics[x.i]} <button className="bx-link bx-had" onClick={() => setHad(new Set([...had, x.i]))}>I had it right</button></p>
      ))}
      {done === "saved" || done === "before" ? (
        <p role="status">{done === "before" ? "Already in your study plan." : missed.length ? "In your study plan. Milo will bring them back." : "Noted in your study plan."}</p>
      ) : classId ? (
        <button className="bx-quiet" disabled={done === "busy"} onClick={() => void save()}>{missed.length ? "Add these to my study plan" : "Note it in my study plan"}</button>
      ) : classes.length > 0 ? (
        <>
          <label htmlFor={`cls-${t.id}`}>To add it to your study plan, which of your classes is this?</label>
          <select id={`cls-${t.id}`} value="" onChange={(e) => e.target.value && onClass(e.target.value)}>
            <option value="">Pick a class</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </>
      ) : null}
      {done === "failed" && <p className="bx-problem" role="alert">I couldn't add that. Try again.</p>}
    </section>
  );
}
function Quiz({ desk, left, t, friend, busy, thinking, paused, onAnswer, onOver, alone, right }: { /** nobody else is here */ alone: boolean; /** the right option of each, once Milo went over it */ right?: number[]; desk: Desk; /** the friend is gone for good */ left: boolean; t: RoomThing; friend: string; busy: boolean; thinking: boolean; paused: boolean; onAnswer: (a: unknown) => void; onOver: () => void }) {
  const qs = (Array.isArray(t.data.questions) ? t.data.questions : []) as { q?: unknown; options?: unknown }[];
  const mine = picksOf(t.myAnswer), theirs = picksOf(t.theirAnswer);
  const [picks, setPicks] = useDesk<Record<number, number>>(desk, `picks ${t.id}`, Object.fromEntries(mine.map((p, i) => [i, p])));
  const both = t.shown && t.myAnswer !== undefined; // (alone: as soon as I have)
  const text = textOf(t.myAnswer);
  const [own, setOwn] = useDesk(desk, `text ${t.id}`, text);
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
              <label key={j} data-right={both && right?.[i] === j ? "" : undefined} data-me={both && mine[i] === j ? "" : undefined} data-them={both && theirs[i] === j ? "" : undefined}>
                <input type="radio" name={`${t.id}-${i}`} checked={(both ? mine[i] : picks[i]) === j} onChange={() => setPicks({ ...picks, [i]: j })} />
                <MathText text={String(o ?? "")} />
                {both && (mine[i] === j || theirs[i] === j || right?.[i] === j) && <em>{[right?.[i] === j && "Right", [mine[i] === j && "You", theirs[i] === j && (friend || "Your friend")].filter(Boolean).join(" and ")].filter(Boolean).join(" · ")}</em>}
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
          {!alone && <p><small>{friend || "Your friend"}</small><MathText text={textOf(t.theirAnswer) || "No answer"} /></p>}
        </div>
      )}
      <footer>
        {both ? (
          <button className="bx-go" disabled={thinking || paused} onClick={onOver}>{thinking ? "Milo is thinking" : right ? "Go over it again" : problem ? "Milo, go over it" : "See what was right"}</button>
        ) : (
          <button className="bx-go" disabled={!ready || busy || same} onClick={() => onAnswer(problem ? { text: own.trim() } : { picks: qs.map((_, i) => picks[i]) })}>{t.myAnswer !== undefined ? "Change my answer" : "Lock it in"}</button>
        )}
        <span role="status">{alone ? (both ? "" : problem ? "Your own answer first. Then Milo goes over it." : "Answer them all, then see what was right.") : both ? "You both answered." : t.myAnswer !== undefined ? left ? "Your friend left, so this one stays unanswered." : `Waiting for ${friend || "your friend"}. You can still change yours.` : "Nobody sees an answer until you've both locked one in."}</span>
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
const friendCap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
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
        {value.length < 6 && <input id={id} value={t} maxLength={80} placeholder={value.length ? "Add one" : "Type a topic, then Enter"} onChange={(e) => setT(e.target.value)} onBlur={add} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), add())} />}
      </div>
    </div>
  );
}

/** Teach each other: each shows what they know and need, the two Milos fit them together, one round starts. */
function TeachStart({ M, desk, r, left, now, act, onQuiz, onOpen }: { desk: Desk; left: boolean; onOpen: (id: string) => void; M: Milo; r: RoomView; now: ReadonlySet<string>; act: Do; onQuiz: (topic: string) => void }) {
  const { mine, theirs } = abouts(r.things);
  const [me, setMeIn] = useState<About | null>((desk.get("about") as About) ?? null);
  const setMe = (v: About) => (desk.set("about", v), setMeIn(v)); // (theirs now: kept if the screen changes)
  const [edit, setEdit] = useState(false);
  const [filled, setFilled] = useState(false); // Milo wrote the first list, from their class
  const them = r.friend || "your friend";
  const shown = !!mine && !edit;
  useEffect(() => {
    if (me) return;
    if (mine) return setMeIn({ strong: mine.strong, weak: mine.weak });
    let over = false;
    void M.friends<About>({ do: "about_me", className: r.className }).then((x) => !over && (setMeIn(x.ok ? { strong: x.strong, weak: x.weak } : { strong: [], weak: [] }), setFilled(x.ok && x.strong.length + x.weak.length > 0)), () => !over && setMeIn({ strong: [], weak: [] }));
    return () => void (over = true);
  }, [M, r.className, mine?.id, me]);
  const show = async () => {
    if (!me || !(await act("add", { do: "mark", mark: "about", ...me }))) return;
    desk.delete("about"); // (the one shown before is taken off by itself)
    setEdit(false);
  };
  const going = (t: Turn) => r.things.find((x) => isTeach(x) && topicOf(x) === t.topic && teaching(x, r.things).step !== "done");
  const start = (t: Turn) => (going(t) ? onOpen(going(t)!.id) : void act("add", { do: "mark", mark: "teach", topic: t.topic, me: t.iTeach }));
  if (!shown)
    return (
      <div className="bx-fit">
        <h2>What can you teach, and what do you need?</h2>
        <p className="bx-sub">{filled && "Milo filled this in from your own studying. Take out anything you don't want to show. "}{friendCap(them)} sees only these words, and only when you press Show.</p>
        {me ? (
          <>
            <Topics id="bx-canteach" label="I can teach" value={me.strong} onChange={(strong) => setMe({ ...me, strong })} />
            <Topics id="bx-need" label="I want help with" value={me.weak} onChange={(weak) => setMe({ ...me, weak })} />
            <footer>
              <button className="bx-go" disabled={now.has("add")} onClick={() => void show()}>Show {them}</button>
              {edit && <button className="bx-link" onClick={() => (desk.delete("about"), mine && setMeIn({ strong: mine.strong, weak: mine.weak }), setEdit(false))}>Cancel</button>}
            </footer>
          </>
        ) : <p className="bx-sub" role="status">Looking at what you've studied</p>}
      </div>
    );
  if (!theirs)
    return (
      <div className="bx-fit">
        <h2 role="status">{r.friend ? `Waiting for ${r.friend} to show theirs` : left ? "Your friend left" : "Yours is ready"}</h2>
        <p className="bx-sub">{r.friend ? "Then your two Milos fit you together." : left ? "Start a new room to study with someone else." : "When a friend comes in and shows theirs, your two Milos fit you together."}</p>
        <button className="bx-link" onClick={() => setEdit(true)}>Change mine</button>
      </div>
    );
  const m = fitOf({ mine, theirs })!;
  const taught = (t: Turn) => r.things.some((x) => isTeach(x) && topicOf(x) === t.topic && teaching(x, r.things).step === "done");
  return (
    <div className="bx-fit">
      <h2>{m.turns.length ? "Here's how you two fit" : "Pick what to teach"}</h2>
      {m.turns.map((t) => (
        <section key={`${t.iTeach}${t.topic}`} className="bx-turn">
          <div>
            <b>{t.iTeach ? `You teach ${t.topic}` : `${them} teaches ${t.topic}`}</b>
            <small>{taught(t) ? "You two did this one" : t.asked ? (t.iTeach ? `${them} asked for this` : "You asked for this") : t.iTeach ? "You know this one" : `${them} knows this one`}</small>
          </div>
          <button className="bx-go" disabled={now.has("add") || left} onClick={() => start(t)}>{going(t) ? "Open" : taught(t) ? "Again" : "Start"}</button>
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
function Teach({ desk, left, t, r, now, paused, act, onCheck, onNext }: { desk: Desk; left: boolean; t: RoomThing; r: RoomView; now: ReadonlySet<string>; paused: boolean; act: Do; onCheck: () => void; onNext: () => void }) {
  const s = teaching(t, r.things), them = r.friend || "your friend";
  const [text, setText] = useDesk(desk, teachKey(t, s.step), "");
  const my = (s.step === "explain" && s.iTeach) || (s.step === "back" && !s.iTeach);
  const send = async () => {
    if (await act("add", { do: "mark", mark: s.step, item: t.id, text })) setText(null);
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
        <p className="bx-sub" role="status">{left ? "Your friend left before this one was finished." : s.step === "explain" ? `${them} is getting ready to teach you. Listen for one thing you didn't know.` : `${them} is saying it back to you.`}</p>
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
const ALONE: Record<keyof typeof MAKE, { title?: string; ask?: string; hint: string }> = {
  quiz: { title: "Quiz me", hint: "Answer them all, then see what was right. What you miss can go in your study plan." },
  problem: { title: "Try a problem", hint: "Your own answer first. Then Milo goes over it with you." },
  cards: { hint: "Milo makes a set for you." },
  guide: { hint: "One page." },
  any: { ask: "What should Milo make?", hint: "A table that compares two ideas, a memory trick, a practice plan. Say it in your own words." },
};
type Own = { id: string; title: string; what: string };
/** Something of theirs to put up: a past chat (one message of it), a note, solved work or a set of cards. Nothing leaves this Mac until they press it. */
function BringIn({ M, chats, start, them, busy, onText, onCards }: { M: Milo; chats: PastChat[]; start: { from: "chats" | "library"; q: string }; them: string; busy: boolean; onText: (title: string, text: string) => void; onCards: (id: string) => void }) {
  const [from, setFrom] = useState(start.from);
  const [q, setQ] = useState(start.q);
  const [own, setOwn] = useState<Own[] | null>(null);
  const [chat, setChat] = useState<PastChat | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => void M.friends<{ list: Own[] }>({ do: "mine" }).then((x) => setOwn(x.ok ? x.list : []), () => setOwn([])), [M]);
  const talks = q.trim() ? findChats(chats, q).map((f) => f.chat) : newest(chats), things = (own ?? []).filter((o) => has(`${o.title} ${o.what}`, q));
  const take = async (o: Own) => {
    if (o.id.startsWith("s:")) return onCards(o.id);
    const x = await M.friends<{ title: string; text: string }>({ do: "peek", id: o.id }).catch(() => null);
    if (x?.ok) onText(x.title, x.text);
    else setNote("I couldn't open that one.");
  };
  if (chat)
    return (
      <>
        <button className="bx-link" onClick={() => setChat(null)}><Icon k="back" size={14} /> Past chats</button>
        <h2>{chat.title}</h2>
        <p className="bx-sub">Pick what {them} should see. Only that goes up.</p>
        <div className="br-list br-msgs">
          {chat.messages.filter((m) => m.role !== "work" && m.text.trim()).map((m, i) => (
            <button key={i} disabled={busy} onClick={() => onText(chat.title, m.text)}>
              <small>{m.role === "user" ? "You" : "Milo"}</small>
              <span>{m.text.slice(0, 400).replace(/[*_#`$]+/g, "")}</span>
            </button>
          ))}
        </div>
      </>
    );
  return (
    <>
      <h2>Bring something in</h2>
      <p className="bx-sub">{friendCap(them)} sees only what you pick.</p>
      <div className="br-tabs" role="group" aria-label="From">
        <button aria-pressed={from === "chats"} onClick={() => setFrom("chats")}>Past chats</button>
        <button aria-pressed={from === "library"} onClick={() => setFrom("library")}>My Library</button>
      </div>
      <label htmlFor="br-q" className="hb-sr">Search</label>
      <input id="br-q" autoFocus value={q} placeholder="Search" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
      <div className="br-list">
        {from === "chats"
          ? talks.slice(0, 40).map((c) => <button key={c.id} onClick={() => setChat(c)}><b>{c.title}</b><small>{new Date(c.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</small></button>)
          : things.map((o) => <button key={o.id} disabled={busy} onClick={() => void take(o)}><b>{o.title}</b><small>{o.what}</small></button>)}
        {(from === "chats" ? !talks.length : own !== null && !things.length) && <p className="bx-sub">{q.trim() ? "Nothing with those words." : from === "chats" ? "No past chats yet." : "Nothing in your Library yet."}</p>}
      </div>
      {note && <p className="bx-problem" role="alert">{note}</p>}
    </>
  );
}

/** Something this screen is told to do from outside it: by Milo ("make me an image on my screen"), or by a click ("Put on my screen"). */
export type Job = { id: number; keep?: boolean; /** then the way to bring a friend in */ friend?: boolean } & ({ k: "ask"; how: ScreenAsk["how"]; text: string } | { k: "put"; made: Made } | { k: "words"; title: string; text: string });
/** Jobs a screen has taken: never done twice, even when they leave and come back. */
const TAKEN = new Set<number>();
export type JobDone = { id: number; ok: boolean; say: string };
type Panel = null | { k: "make"; kind: keyof typeof MAKE } | { k: "teach" } | { k: "bring"; from: "chats" | "library"; q: string } | { k: "topic"; how: "teach" | "duet" | "explain" } | { k: "files"; list: Ready[] } | { k: "wrap" } | { k: "invite" };
const CARD_W: Record<string, number> = { quiz: 520, problem: 480, cards: 420, guide: 460, teach: 480 };

export function Room({ M, id, paused, job, onJob, onHere, chats, classes, start, onBring, onGone, onList, onKnock, onRecording }: { M: Milo; id: string; job?: Job | null; onJob?: (d: JobDone) => void; /** this screen is up and can be used (null: not any more) */ onHere?: (r: { id: string; className: string; own: boolean } | null) => void; classes: ClassName[]; /** the first thing to do in here */ start?: "invite"; /** alone, and now a friend comes in: a room of the two of us, with these on its screen */ onBring: (r: RoomView, shapes: Shape[]) => Promise<string>; paused: boolean; /** my past chats, on this Mac: only what I pick goes in */ chats: PastChat[]; /** someone is at the door, or not any more */ onKnock: (on: boolean) => void; onGone: (why: string) => void; onList: () => void; onRecording: (on: boolean) => void }) {
  const [r, setR] = useState<RoomView | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [note, setNote] = useState("");
  const [lost, setLost] = useState(false);
  const [ask, setAsk] = useState(drafts.get(id)?.ask ?? "");
  const [talkText, setTalkText] = useState(drafts.get(id)?.talk ?? "");
  useEffect(() => void drafts.set(id, { ask, talk: talkText }), [id, ask, talkText]);
  const [now, setNow] = useState<Set<string>>(new Set()); // what is on its way. Milo thinking never stops the two of them.
  const [panel, setPanel] = useState<Panel>(null);
  const [about, setAbout] = useState("");
  const [pick, setPick] = useState<Picked>({ kind: "move", color: 0 });
  const [pic, setPic] = useState<{ src: string; w: number; h: number } | null>(null); // goes up with what they ask
  const [chatOpen, setChatOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [code, setCode] = useState(start === "invite");
  const [done, setDone] = useState("");
  const [gonePrompts, setGonePrompts] = useState<ReadonlySet<string>>(new Set());
  const [clock, setClock] = useState(Date.now());
  const [seenLines, setSeenLines] = useState(-1); // -1: nothing looked at yet, so what was there already isn't news
  const [shut, setShut] = useState(""); // the bubble of this line was closed
  if (!desks.has(id)) desks.set(id, new Map());
  const desk = desks.get(id)!;
  const board = useRef<BoardHandle>(null), file = useRef<HTMLInputElement>(null), bar = useRef<HTMLTextAreaElement>(null);
  const [rang, setRang] = useState(false);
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

  const sync = useBoard(M, id, !!r, setNote);
  const all = r ? onStage(r.things) : [];
  // Each quiz, set of cards or round sits on the screen where the one who made it put it. Nobody placed it: the first who can, does.
  const known = useRef<Set<string> | null>(null), firstSeen = useRef(new Map<string, number>());
  const [fresh, setFresh] = useState<{ item: string; text: string } | null>(null);
  const cardOf = (item: string) => sync.list.find((t) => t.data.t === "card" && t.data.item === item);
  /** About how tall it will be, with room for what shows up after both answered: so it lands on nothing. */
  const heightOf = (t: RoomThing) => {
    const l = (k: string) => (Array.isArray(t.data[k]) ? (t.data[k] as { options?: unknown[] }[]) : []);
    if (t.kind === "quiz") return 330 + l("questions").reduce((n, q) => n + 44 + 36 * (q.options?.length ?? 3), 0);
    return isTeach(t) ? 560 : t.kind === "problem" ? 520 : t.kind === "cards" ? 380 : 540;
  };
  const widthOf = (t: RoomThing) => CARD_W[isTeach(t) ? "teach" : t.kind] ?? 460;
  const syncRef = useRef(sync);
  syncRef.current = sync;
  useEffect(() => {
    if (!r || !sync.ready) return;
    const start = !known.current;
    known.current ??= new Set(all.map((t) => t.id));
    for (const t of all) {
      if (!firstSeen.current.has(t.id)) firstSeen.current.set(t.id, Date.now());
      const isNew = !start && !known.current.has(t.id);
      known.current.add(t.id);
      if (twinOf(t, r.things).id !== t.id) continue; // both pressed Start at once: only the older one is shown
      if (cardOf(t.id)) continue;
      const mine = t.mine && (isNew || start), late = Date.now() - firstSeen.current.get(t.id)! > 9000 || !r.friend;
      if (!mine && !late) continue;
      const w = widthOf(t), h = heightOf(t), at = board.current?.place(w, h) ?? { x: 0, y: 0 };
      syncRef.current.live(`c-${t.id}`, { t: "card", ...at, w, item: t.id });
      if (isNew && t.mine) (setPick((q) => ({ ...q, kind: "move" })), board.current?.show({ ...at, w, h }));
    }
    // a card whose thing was taken off goes too
    for (const t of sync.list) if (t.data.t === "card" && t.who === "me" && known.current.has(t.data.item) && !r.things.some((x) => x.id === (t.data as { item: string }).item)) sync.drop(t.id);
  }, [r, sync.ready, sync.list.length]);
  const told = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!r) return;
    const first = !told.current;
    told.current ??= new Set();
    for (const t of all) {
      if (!first && !told.current.has(t.id) && !t.mine) setFresh({ item: t.id, text: `${t.by} put up ${t.title}` });
      told.current.add(t.id);
    }
  }, [r]);
  // what is over and mine goes off the table by itself, once each: a room holds only so many things
  const tidied = useRef(new Set<string>());
  useEffect(() => {
    const x = r && leftOver(r.things, Date.now(), tidied.current);
    if (x) (tidied.current.add(x), void M.friends({ do: "take", room: id, item: x }).catch(() => null));
  }, [r, M, id]);
  // up and ready: said once, and what it was told to do from outside is done once
  const up = !!r && sync.ready, seenR = useRef(r);
  seenR.current = r;
  const here = useRef(onHere);
  here.current = onHere;
  useEffect(() => {
    if (!up) return;
    here.current?.({ id, className: seenR.current!.className, own: !!seenR.current!.alone });
    return () => here.current?.(null);
  }, [up, id]);
  const runJob = useRef<(j: Job) => Promise<void>>(async () => {});
  useEffect(() => {
    if (!up || !job || TAKEN.has(job.id)) return;
    TAKEN.add(job.id);
    if (!seenR.current!.alone || Date.now() - job.id > 60_000) return onJob?.({ id: job.id, ok: false, say: "I couldn't put that in your room. Ask me once more." }); // (only ever on their own, and never one from a while ago)
    void runJob.current(job);
  }, [up, job?.id]);
  const ends = r ? timerEnd(r.things, clock) : null, ran = useRef(0);
  useEffect(() => {
    if (ends) ran.current = Date.now() + ends.left;
    else if (ran.current) (setRang(Date.now() >= ran.current - 1500), (ran.current = 0));
  }, [ends?.id, !!ends]);
  const knocking = !!r?.waiting;
  useEffect(() => void (r && onKnock(knocking)), [knocking, !!r]);

  const talk = useRef<HTMLDivElement>(null);
  const said = useMemo(() => (r ? talkOf(r.lines, r.things, r.myName, r.friend) : []), [r]);
  const n = said.length, atEnd = useRef(true);
  useEffect(() => {
    const el = talk.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight; // (reading further up: it stays where they are)
  }, [n, now, chatOpen]);
  useEffect(() => {
    if (r && (chatOpen || seenLines < 0)) setSeenLines(n);
  }, [n, chatOpen, !!r]);
  const wasLast = useRef<string | null>(null); // the last line when they came in: no bubble for old news
  useEffect(() => {
    if (r && wasLast.current === null) wasLast.current = r.lines.at(-1)?.id ?? "";
  }, [!!r]);
  useEffect(() => {
    if (!menu) return;
    const off = (e: Event) => (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element)?.closest?.(".bx-menubox")) && setMenu(false);
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", off);
    return () => (document.removeEventListener("pointerdown", off), document.removeEventListener("keydown", off));
  }, [menu]);
  const [own, setOwn] = useState<Own[]>([]);
  useEffect(() => void M.friends<{ list: Own[] }>({ do: "mine" }).then((x) => x.ok && setOwn(x.list), () => {}), [M]);
  const d = useDictation(M, paused, (t) => (setAsk((a) => joined(a, t)), window.setTimeout(() => bar.current?.focus(), 30)), onRecording);
  // paste a picture anywhere in the room
  const [reading, setReading] = useState(0);
  const addFiles = async (files: File[], at?: { x: number; y: number }) => {
    const bad: string[] = [], ready: Ready[] = [];
    setNote("");
    setReading((n) => n + files.length);
    for (const f of files.slice(0, 10)) {
      const x = await readFile(M, f);
      setReading((n) => Math.max(0, n - 1));
      if (!live.current) return;
      if (!x.ok) bad.push(`${x.name}: ${x.why}`);
      else if (x.file.pic && (at || files.length > 1)) {
        const { src, w, h } = x.file.pic, p = at ? { x: at.x - w / 2, y: at.y - h / 2 } : board.current?.place(w, h) ?? { x: 0, y: 0 };
        syncRef.current.change([{ id: newId(), before: null, after: { t: "img", ...p, w, h, src } }]);
      } else if (x.file.pic) setPic(x.file.pic);
      else ready.push(x.file);
    }
    if (files.length > 10) bad.push("Ten files at a time."), setReading(0);
    if (ready.length) setPanel((p) => ({ k: "files", list: [...(p?.k === "files" ? p.list : []), ...ready] }));
    if (bad.length) setNote(bad.join(" "));
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const f = pasted(e.clipboardData);
      if (f.length) (e.preventDefault(), void addFiles(f));
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, []);

  // it goes away by itself once there was time to read it: the chat keeps it
  useEffect(() => {
    const t = note && window.setTimeout(() => setNote(""), 10_000);
    return () => window.clearTimeout(t || 0);
  }, [note]);
  const newLine = r?.lines.at(-1);
  useEffect(() => {
    if (!newLine) return;
    const t = window.setTimeout(() => setShut(newLine.id), Math.min(45_000, 12_000 + newLine.body.length * 60));
    return () => window.clearTimeout(t);
  }, [newLine?.id]);
  const [mapped, setMapped] = useState<string | null>(() => classFor(id));
  const [bringing, setBringing] = useState(false), wraps = useRef(0);
  const [recap, setRecap] = useState<{ text: string; busy: boolean }>({ text: "", busy: false });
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

  const friend = r.friend, alone = !!r.alone, them = friend || "your friend", us = alone ? "me" : "us";
  // which of my classes this is: by its name, or the one I picked for it (a friend can call it something else)
  const classId = classes.find((c) => c.name.trim().toLowerCase() === r.className.trim().toLowerCase())?.id ?? classes.find((c) => c.id === mapped)?.id ?? null;
  const memory = r.things.filter((t) => t.data.memory === true).at(-1);
  const left2 = !friend && !r.waiting && (r.lines.some((l) => l.who === "friend") || r.things.some((t) => !t.mine)); // they were here, and left
  const lists = abouts(r.things), fit = !!lists.mine && !!lists.theirs;
  const milos = (
    <TwoMilos
      facing={fit}
      mine={{ name: `${r.myName}'s Milo`, says: fit ? "Matched you up" : lists.mine ? "Has your list" : "Ready when you are", moment: now.has("milo") ? "think" : fit ? "offering" : "rest", here: true }}
      theirs={{ name: friend ? `${friend}'s Milo` : "Your friend's Milo", says: fit ? "Matched you up" : !friend && left2 ? "Left the room" : lists.theirs ? `Has ${friend || "your friend"}'s list` : friend ? `Waiting for ${friend}` : "Not here yet", moment: !friend ? "sleep" : now.has("milo") ? "think" : fit ? "offering" : "rest", here: !!friend }}
    />
  );
  const thinking = now.has("milo"), adding = now.has("add"), making = now.has("make");
  const timer = timerEnd(r.things, clock);
  // whose Milo is whose, the same on both screens: the server counts them in the order the two came in (the one who made the room first)
  const names: [string, string] = alone ? ["Milo", "The other Milo"] : !friend ? [`${r.myName}'s Milo`, `${r.myName}'s Milo`] : r.creator ? [`${r.myName}'s Milo`, `${friend || "Your friend"}'s Milo`] : [`${friend || "Your friend"}'s Milo`, `${r.myName}'s Milo`];
  const close = () => (setPanel(null), setAbout(""));
  const seeItem = (item: string) => {
    setPick((q) => ({ ...q, kind: "move" })); // a card is for clicking in, not for drawing over
    const t = r.things.find((x) => x.id === item), c = cardOf(t ? twinOf(t, r.things).id : item);
    if (c) board.current?.show({ ...boundsOf(c.data), h: t ? heightOf(t) : 420 });
    setFresh(null);
  };
  const putUp = (w: number, h: number, make: (x: number, y: number) => Shape[]) => {
    const p = board.current?.place(w, h) ?? { x: 0, y: 0 };
    sync.change(make(p.x, p.y).map((after) => ({ id: newId(), before: null, after })));
    board.current?.show({ ...p, w, h });
  };
  /** Ask Milo, with the screen as I see it. */
  const milo = async (how: string, item?: string) => {
    if (paused || doing.current.has("milo")) return;
    await sync.flush();
    const view = board.current?.view() ?? { x: 0, y: 0, w: 1200, h: 800 };
    // drawn by hand or a photo: that can't be said in words, so he gets a picture of what I'm looking at
    const picture = syncRef.current.list.some((t) => t.data.t === "ink" || t.data.t === "img") ? await pictureOf(syncRef.current.list, view).catch(() => undefined) : undefined;
    await act("milo", { do: "milo", how, view, ...(picture ? { picture } : {}), ...(item ? { item } : {}) });
  };
  const send = async () => {
    const text = ask.trim();
    if ((!text && !pic) || now.has("say") || thinking || paused) return;
    if (pic) {
      const x = pic;
      putUp(x.w, x.h, (px, py) => [{ t: "img", x: px, y: py, w: x.w, h: x.h, src: x.src }]);
      setPic(null);
    }
    // "... and save it to my notes", or only that: the screen can do it itself (he can't, from in here)
    const l = alone && !pic ? takeLanding(text) : null;
    if (l?.keep === "notes" || (l && !l.text && l.keep)) {
      setAsk("");
      return void runJob.current({ id: Date.now(), k: "ask", how: l.text ? "ask" : "keep", text: l.text, keep: true });
    }
    const words = text || "What do you see in this picture?";
    if (!(await act("say", { do: "say", text: /\bmilo\b/i.test(words) ? words : `Milo, ${words}` }))) return;
    setAsk((a) => (a.trim() === text ? "" : a)); // (what they typed since stays)
    await milo("ask");
  };
  const say = async () => {
    const text = talkText.trim();
    if (!text || now.has("say")) return;
    atEnd.current = true;
    if (await act("say", { do: "say", text })) setTalkText((t) => (t.trim() === text ? "" : t));
  };
  const makeIt = async (kind: keyof typeof MAKE) => {
    const ok = kind === "problem" ? await act("add", { do: "piece", kind, title: "", text: about }) : await act("make", { do: "make", kind: kind === "any" ? "guide" : kind, text: about, from: wordsHere().slice(0, 40_000), alone, className: r.className, topic: r.topic });
    if (ok) close();
  };
  /** What came up on the screen since `had`, once he is done putting it there. */
  const newOnes = async (had: ReadonlySet<string>) => {
    for (let i = 0; i < 100 && live.current; i++) {
      await new Promise((go) => setTimeout(go, 300));
      const l = syncRef.current.list.filter((t) => t.who === "milo" && !had.has(t.id));
      if ((l.length && !syncRef.current.coming) || (!l.length && i > 12)) return l;
    }
    return [];
  };
  runJob.current = async (j) => {
    const stopped = () => j.id <= jobStop.at;
    const over = (ok: boolean, say: string, saved = false) => {
      if (stopped() && !saved) return;
      if (!live.current && !saved) (ok = false), (say = `You left your room before I was done. Go back to it to see what came up.${j.keep ? " If it isn't in your notes, say “save it to my notes” there." : ""}`);
      if (ok && j.keep) flash(say);
      else if (!ok) setNote(say);
      if (j.friend && ok) setPanel(alone ? { k: "invite" } : null);
      onJob?.({ id: j.id, ok, say });
    };
    const cls = r.className;
    if (j.k === "words") return bring(j.title, j.text), over(true, "It's in your study room.");
    if (j.k === "put") {
      const m = j.made;
      if (m.app === "note") {
        const n = (await M.kit.notes().catch(() => [])).find((x: { id: string }) => x.id === m.id) as { title: string; body: string } | undefined;
        if (!n) return over(false, "I couldn't find that one.");
        if (noteWords(n.body)) bring(n.title, noteWords(n.body));
        let missing = 0, up = noteWords(n.body) ? 1 : 0;
        for (const p of noteParts(n.body)) if ("pic" in p) (await putPicture(p.pic)) ? up++ : missing++;
        if (!up) return over(false, "I couldn't put that one up. Its picture isn't in your Library any more.");
        return over(true, missing ? "The words are in your study room. A picture in it couldn't be found." : "It's in your study room.");
      }
      if (m.app === "sketch") return (await putPicture(m.id)) ? over(true, "It's in your study room.") : over(false, "I couldn't put that picture up.");
      const it = (await M.lib.list({ classId: "all", app: m.app }).catch(() => [])).find((x) => x.id === m.id);
      if (!it) return over(false, "I couldn't find that one.");
      if (m.app === "study" && (await act("add", { do: "share", id: `s:${m.id}` }))) return over(true, "It's in your study room.");
      setNote("");
      bring(it.title, wordsOf(m.app, it.data));
      return over(true, "It's in your study room.");
    }
    /** What came up, into the notes: the words, and a picture of it. */
    const toNotes = async (l: Thing[], said: string, fallback: string) => {
      const b = l.length ? around(l.map((t) => boundsOf(t.data))) : null, words = l.flatMap((t) => ("text" in t.data && t.data.text?.trim() ? [t.data.text] : [])).join("\n");
      const img = b ? await pictureOf(l, { x: b.x - 24, y: b.y - 24, w: b.w + 48, h: b.h + 48 }, 1100).catch(() => undefined) : undefined;
      const title = (l.find((t) => t.data.t === "text" && t.data.s >= 28)?.data as { text?: string } | undefined)?.text?.split("\n")[0] || fallback.slice(0, 1).toUpperCase() + fallback.slice(1, 80);
      const pic = img && img.length < 390_000 ? await M.lib.save({ app: "sketch", title, classId, data: { title, say: said, graph: null, svg: null, image_prompt: null, img } }).catch(() => null) : null;
      const n = stopped() || !live.current ? null : await keepAsNote(M, { title, className: classId ? cls : "", text: [said, words].filter(Boolean).join("\n\n"), ...(pic ? { pic: pic.id } : {}) });
      return n && { bare: !pic };
    };
    const notes = `your ${classId ? cls : "General"} notes`;
    if (j.how === "keep") {
      // what he showed last, or all of it when he showed nothing
      const l = syncRef.current.list, last = l.filter((t) => t.who === "milo" && t.m).at(-1)?.m?.batch, some = last ? l.filter((t) => t.m?.batch === last) : l.filter((t) => t.data.t !== "card");
      if (!some.length) return over(false, "There's nothing on the board to save yet.");
      const n = await toNotes(some, last ? seenR.current!.lines.filter((x) => x.who === "milo").at(-1)?.body ?? "" : "", r.topic || `${cls} board`);
      return over(!!n, n ? (n.bare ? `I saved the words to ${notes}, but not the picture.` : `Saved to ${notes}.`) : "I couldn't save it. Try again.", !!n);
    }
    if (paused) return over(false, "I'm paused right now.");
    const had = new Set(syncRef.current.list.map((t) => t.id)), things = new Set(seenR.current!.things.map((t) => t.id));
    if (j.how === "ask" || j.how === "teach") {
      // (one answer at a time: the last one may still be coming up)
      for (let i = 0; i < 40 && doing.current.has("milo"); i++) await new Promise((go) => setTimeout(go, 500));
      if (!(await act("say", { do: "say", text: `Milo, ${j.text}` }))) return over(false, "I couldn't do that on the board. Try again.");
      const lines = seenR.current!.lines.length;
      await milo(j.how);
      const said = seenR.current!.lines.slice(lines).filter((l) => l.who === "milo").at(-1)?.body ?? "";
      const l = await newOnes(had);
      if (!said && !l.length) return over(false, "I couldn't do that on the board. Try again.");
      if (!j.keep) return over(true, l.length ? "It's in your study room." : said);
      const n = await toNotes(l, said, j.text);
      return over(true, n ? (n.bare ? `It's in your study room. I saved the words in ${notes}, but not the picture.` : `It's in your study room, and saved in ${notes}.`) : "It's in your study room, but I couldn't save it to your notes. Try again.", !!n);
    }
    const kind = j.how, ok = await act("make", { do: "make", kind: kind === "any" ? "guide" : kind, text: j.text, from: wordsHere().slice(0, 40_000), alone, className: cls, topic: r.topic });
    const t = seenR.current!.things.find((x) => !things.has(x.id));
    if (!ok || !t) return over(false, "I couldn't make that just now. Try again.");
    if (!j.keep) return over(true, `${t.title} is in your study room.`);
    const cards = (Array.isArray(t.data.cards) ? t.data.cards : []) as { front?: string; back?: string }[], qs = (Array.isArray(t.data.questions) ? t.data.questions : []) as { q?: string; options?: string[] }[];
    const text = String(t.data.text ?? "") || cards.map((c) => `- ${c.front}: ${c.back}`).join("\n") || qs.map((x, i) => `${i + 1}. ${x.q}\n${(x.options ?? []).map((o) => `- ${o}`).join("\n")}`).join("\n\n");
    if (stopped() || !live.current) return over(true, "");
    const n = await keepAsNote(M, { title: t.title, className: classId ? cls : "", text });
    over(true, n ? `It's in your study room, and saved in ${notes}.` : "It's in your study room, but I couldn't save it to your notes. Try again.", !!n);
  };
  const putPicture = async (libId: string): Promise<boolean> => {
    const it = (await M.lib.list({ classId: "all", app: "sketch" }).catch(() => [])).find((x) => x.id === libId), p = it && (await pictureFrom(it.data as Sketch));
    if (!it || !p) return false;
    const w = Math.min(640, p.w), h = Math.round((p.h / p.w) * w);
    putUp(w, h, (x, y) => [{ t: "img", x, y, w, h, src: p.src, text: `${it.title}. ${wordsOf("sketch", it.data)}`.trim() }]);
    return true;
  };
  const flash = (t: string) => (setDone(t), window.setTimeout(() => setDone(""), 3000));
  const wordsHere = () => sync.list.flatMap((t) => (t.data.t === "doc" ? [`${t.data.title}\n${t.data.text}`] : "text" in t.data && t.data.text?.trim() ? [t.data.text] : [])).concat(all.filter((t) => t.kind === "guide" && !isTeach(t)).map((t) => `${t.title}\n${String(t.data.text ?? "")}`)).join("\n\n");
  const use = (u: Use) => {
    setNote("");
    if (typeof u === "object") {
      const l = startShapes(u.start, 0, 0).map(boundsOf), w = Math.max(...l.map((b) => b.x + b.w)), h = Math.max(...l.map((b) => b.y + b.h));
      return putUp(w, h, (x, y) => startShapes(u.start, x, y));
    }
    if (u === "show" || u === "duet") return (setAbout(fitOf(lists)?.turns[0]?.topic ?? r.topic), setPanel({ k: "topic", how: u === "duet" ? "duet" : "teach" }));
    if (u === "look" || u === "stuck") return void milo(u);
    if (u === "explain") return (setAbout(""), setPanel({ k: "topic", how: "explain" }));
    if (u === "wrap") return void wrap();
    if (u === "teach") return setPanel({ k: "teach" });
    if (u === "chats" || u === "library") return setPanel({ k: "bring", from: u, q: "" });
    if (u === "picture") return file.current?.click();
    if (u === "timer") return void act("add", { do: "mark", mark: "timer", minutes: 25 });
    if (u === "keep") {
      const text = wordsHere();
      return void (text ? act("keep", { do: "keep", title: `${r.topic || r.className}: our board`, className: r.className, text }).then((ok) => ok && flash("Saved to your Library")) : setNote("There are no words on the board yet."));
    }
    if (u === "copy") {
      const l = sync.list, b = l.map((t) => boundsOf(t.data));
      if (!l.length) return setNote("There's nothing on the board yet.");
      const x = Math.min(...b.map((q) => q.x)) - 30, y = Math.min(...b.map((q) => q.y)) - 30, a = { x, y, w: Math.max(...b.map((q) => q.x + q.w)) + 30 - x, h: Math.max(...b.map((q) => q.y + q.h)) + 30 - y };
      return void pictureOf(l, a, 2000, "image/png").then((src) => blobOf(src!)).then((blob) => navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])).then(() => flash("Copied. Paste it anywhere"), () => setNote("I couldn't copy it."));
    }
    (setAbout(""), setPanel({ k: "make", kind: u }));
  };
  const off = (u: Use) => (paused && typeof u === "string" && ["show", "duet", "look", "stuck", "explain", "quiz", "cards", "guide", "any"].includes(u) ? "Milo is paused" : thinking && typeof u === "string" && ["show", "duet", "look", "stuck", "explain"].includes(u) ? "Milo is thinking" : u === "timer" && timer ? "Already running" : "");
  const human = sync.list.filter((t) => t.who !== "milo" && t.data.t !== "card");
  const past = fromPast([r.topic, ...human.slice(-12).map((t) => ("text" in t.data ? t.data.text : ""))].join(" "), [...own.map((o) => ({ id: o.id, title: o.title, from: "library" as const })), ...chats.map((c) => ({ id: c.id, title: c.title, from: "chats" as const }))]);
  const tip = nudge({ lines: r.lines, things: r.things, friend, now: clock, busy: thinking || adding || !!ask.trim() || !!talkText.trim() || !!panel || !!timer || !!sync.playing, gone: gonePrompts, drawn: human.length, ...(past ? { past } : {}) });
  const drop = (k: string) => setGonePrompts((g) => new Set(g).add(k));
  const unread = Math.max(0, n - Math.max(0, seenLines));
  const lastLine = r.lines.at(-1), bubble = lastLine && !chatOpen && lastLine.who !== "me" && lastLine.id !== wasLast.current && lastLine.id !== shut ? lastLine : null;

  /** What is inside a card on the screen. */
  const card = (item: string): ReactNode => {
    const t = r.things.find((x) => x.id === item);
    if (!t) return null;
    const split = alone ? [] : splitOn(t), marks = sync.marks.get(t.id);
    return (
      <>
        <header className="bx-stagehead">
          <div>
            <h2>{isTeach(t) ? topicOf(t) : t.title}</h2>
            <p className="bx-sub">{isTeach(t) ? "Teaching each other" : t.data.memory === true ? `From ${new Date(t.at).toLocaleDateString("en-US", { month: "long", day: "numeric" })}` : alone ? KINDS[t.kind] ?? "" : `${KINDS[t.kind] ?? "Something"} from ${t.mine ? "you" : t.by}`}</p>
          </div>
          {t.mine && <button className="bx-ic" aria-label="Take it off the board" title="Take it off" disabled={now.has("take")} onClick={() => takeOff(t.id)}><Icon k="x" size={16} /></button>}
        </header>
        {isTeach(t) ? (
          <Teach key={`${t.id}${teaching(t, r.things).step}`} desk={desk} left={left2} t={t} r={r} now={now} paused={paused} act={act} onCheck={() => void milo("check", t.id)} onNext={() => setPanel({ k: "teach" })} />
        ) : t.kind === "quiz" || t.kind === "problem" ? (
          <>
            <Quiz key={`${t.id}${t.shown}`} desk={desk} left={left2} t={t} friend={friend} busy={now.has("answer")} thinking={thinking} paused={paused} onAnswer={(a) => void act("answer", { do: "answer", item: t.id, answer: a }).then((ok) => ok && (desk.delete(`picks ${t.id}`), desk.delete(`text ${t.id}`)))} onOver={() => void milo("over", t.id)} alone={alone} right={marks?.right} />
            {marks && t.kind === "quiz" && t.myAnswer !== undefined && <Learned M={M} t={t} right={marks.right} topics={marks.topics} mine={picksOf(t.myAnswer)} classes={classes} classId={classId} onClass={(c) => (keepClass(id, c), setMapped(c))} />}
            {split.length > 0 && (
              <section className="bx-split">
                <p><b>You two split on {split.length === 1 ? "one question" : `${split.length} questions`}.</b> Say why you picked yours, then both answer again.</p>
                <button className="bx-quiet" disabled={adding} onClick={() => void act("add", { do: "again", title: `Once more: ${t.title.replace(/^Once more: /, "")}`, questions: split })}>Answer those again</button>
              </section>
            )}
          </>
        ) : t.kind === "cards" ? (
          <Cards key={t.id} data={t.data} />
        ) : (
          <p className="bx-said" data-scroll><MathText text={String(t.data.text ?? "")} /></p>
        )}
      </>
    );
  };
  const takeOff = (item: string) => {
    const t = r.things.find((x) => x.id === item), c = cardOf(item);
    if (t && !t.mine) return setNote(`Only ${t.by} can take that off.`);
    if (!window.confirm(alone ? "Take this off your board?" : "Take this off the board for both of you?")) return;
    void act("take", { do: "take", item }).then((ok) => ok && c && syncRef.current.drop(c.id));
  };
  const bring = (title: string, all: string) => {
    const d = docOf(title, all);
    putUp(d.w, d.h, d.make);
    close();
  };
  /** The note for next time: Milo writes a first draft from what is here, the student reads it and saves it. */
  const wrap = async () => {
    const turn = ++wraps.current;
    setPanel({ k: "wrap" });
    const text = [wordsHere(), ...all.filter((t) => t.kind === "quiz").map((t) => `Quiz: ${t.title}. ${(sync.marks.get(t.id)?.topics ?? []).join(", ")}`), ...r.lines.slice(-60).map((l) => `${l.who === "milo" ? "Milo" : l.name}: ${l.body}`)].filter(Boolean).join("\n\n");
    if (!text.trim() || paused) return setRecap({ text: "", busy: false });
    setRecap({ text: "", busy: true });
    const x = await M.friends<{ text: string }>({ do: "recap", room: id, className: r.className, text: text.slice(-24_000) }).catch(() => null);
    if (live.current && turn === wraps.current) setRecap({ text: x?.ok ? x.text : "", busy: false });
  };
  const remember = async () => {
    const old = r.things.filter((t) => t.data.memory === true && t.mine);
    if (!(await act("add", { do: "mark", mark: "memory", text: recap.text }))) return;
    for (const t of old) await act("take", { do: "take", item: t.id });
    close();
    flash("Saved. You'll start from here next time");
  };
  const invite = async (carry: boolean) => {
    if (bringing) return;
    setBringing(true);
    const why = await onBring(r, carry ? sync.list.filter((t) => t.data.t !== "card").map((t) => t.data) : []);
    if (live.current) setBringing(false);
    if (why) setNote(why);
  };

  const inPanel = () => {
    if (!panel) return null;
    if (panel.k === "teach") return <>{milos}<TeachStart desk={desk} left={left2} onOpen={(x) => (close(), seeItem(x))} M={M} r={r} now={now} act={async (w, a) => { const ok = await act(w, a); if (ok && (a as { mark?: string }).mark === "teach") close(); return ok; }} onQuiz={(t) => (setPanel({ k: "make", kind: "quiz" }), setAbout(t))} /></>;
    if (panel.k === "bring") return <BringIn key={panel.from + panel.q} M={M} chats={chats} start={panel} them={them} busy={adding} onText={bring} onCards={(x) => void act("add", { do: "share", id: x }).then((ok) => ok && close())} />;
    if (panel.k === "files") {
      const [f, ...rest] = panel.list, next = () => (rest.length ? setPanel({ k: "files", list: rest }) : close());
      return <FilePanel key={f.key} M={M} file={f} classId={classId} className={r.className} them={alone ? "" : friendCap(them)} more={rest.length} onPut={(p) => putUp(p.w, p.h, p.make)} onDone={next} />;
    }
    if (panel.k === "wrap")
      return (
        <div className="bx-form">
          <h2>Where you left off</h2>
          <p className="bx-sub">{alone ? "Milo starts from this next time. Change anything." : `You and ${them} both see it, and Milo starts from it next time. Change anything.`}</p>
          <label htmlFor="br-recap" className="hb-sr">The note for next time</label>
          <textarea id="br-recap" rows={9} maxLength={3000} value={recap.busy ? "" : recap.text} disabled={recap.busy} placeholder={recap.busy ? "Milo is writing a first draft" : "What you got, what's still shaky, and what to do first next time"} onChange={(e) => setRecap({ text: e.target.value, busy: false })} />
          <footer><button className="bx-go" disabled={recap.busy || !recap.text.trim() || adding} onClick={() => void remember()}>Save it</button></footer>
        </div>
      );
    if (panel.k === "invite")
      return (
        <div className="bx-form">
          <h2>Study this with a friend</h2>
          <p className="bx-sub">You get a code to send. This room stays yours: the two of you get your own.</p>
          <footer>
            <button className="bx-go" disabled={bringing} onClick={() => void invite(true)}>Bring what's on it</button>
            <button className="bx-quiet" disabled={bringing} onClick={() => void invite(false)}>Start clean</button>
          </footer>
          <p className="bx-sub">If you bring it, your friend sees everything that's on this board now.</p>
        </div>
      );
    if (panel.k === "topic") {
      const both = panel.how === "duet", tell = panel.how === "explain", go = async () => {
        const t = about.trim();
        if (!t || thinking || paused) return;
        close();
        const line = tell ? `Milo, let me teach you: ${t}. Then ask me the one question that shows if I really get it.` : both ? `Both Milos, teach ${us} ${t}` : `Milo, teach ${us} ${t} on the screen`;
        if (await act("say", { do: "say", text: line })) await milo(tell ? "ask" : panel.how);
      };
      if (tell)
        return (
          <div className="bx-form">
            <h2>Teach it to Milo</h2>
            <p className="bx-sub">Explain it from memory, like he's new to it. He asks the one question that shows if you really have it.</p>
            <label htmlFor="bx-tellq" className="hb-sr">Your explanation</label>
            <textarea id="bx-tellq" autoFocus rows={7} maxLength={3000} value={about} placeholder="Inflation is when..." onChange={(e) => setAbout(e.target.value)} />
            <footer><button className="bx-go" disabled={!about.trim() || thinking || paused} onClick={() => void go()}>Tell him</button></footer>
          </div>
        );
      return (
        <div className="bx-form">
          {both && !alone && milos}
          <h2>{both ? (alone ? "Two Milos teach it" : "Both Milos teach it") : "Milo teaches it"}</h2>
          <p className="bx-sub">{both ? "They take turns on the board: one shows, the other asks what you'd ask. Then it's your turn." : "Step by step, on the board. You can stop and ask any time."}</p>
          <label htmlFor="bx-topicq">What should it be about?</label>
          <input id="bx-topicq" autoFocus maxLength={200} value={about} onChange={(e) => setAbout(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void go()} />
          <footer><button className="bx-go" disabled={!about.trim() || thinking || paused} onClick={() => void go()}>{alone ? "Teach me" : "Teach us"}</button></footer>
        </div>
      );
    }
    const m = { ...MAKE[panel.kind], ...(alone ? ALONE[panel.kind] : {}) }, big = panel.kind === "problem";
    const stop = (big ? adding : making) || (big || panel.kind === "any" ? !about.trim() : false) || (!big && paused);
    return (
      <div className="bx-form">
        <h2>{m.title}</h2>
        <p className="bx-sub">{m.hint}</p>
        <label htmlFor="bx-about">{m.ask}</label>
        {big ? <textarea id="bx-about" autoFocus rows={6} maxLength={8000} value={about} onChange={(e) => setAbout(e.target.value)} /> : <input id="bx-about" autoFocus maxLength={300} value={about} placeholder={panel.kind === "any" ? "" : wordsHere() ? "Leave it empty to use what's on the board" : r.topic || "Chapter 4, supply and demand"} onChange={(e) => setAbout(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && !stop && void makeIt(panel.kind)} />}
        <footer><button className="bx-go" disabled={stop} onClick={() => void makeIt(panel.kind)}>{big && adding ? "Putting it up" : !big && making ? "Milo is making it" : m.go}</button></footer>
      </div>
    );
  };
  const problem = note || (lost || sync.lost ? "I can't reach the room. Trying again." : "");

  return (
    <div className="br" data-chat={chatOpen ? "" : undefined}>
      <Board ref={board} sync={sync} pick={pick} setPick={setPick} friend={friend} card={card} milos={names} onEraseCard={takeOff} onFiles={(f, at) => void addFiles(f, at)} />

      <header className="br-top">
        <button className="br-back" aria-label="Back" title="Back" onClick={onList}><Icon k="back" size={18} /></button>
        <ToolBar pick={pick} setPick={setPick} onUse={use} onUndo={sync.undo} onRedo={sync.redo} canUndo={sync.canUndo} canRedo={sync.canRedo} off={off} alone={alone} />
        <h1 className="br-name">{r.className === "My screen" ? "My room" : r.className}{r.topic && <small>{r.topic}</small>}</h1>
        <div className="br-right">
          {timer &&
            (() => {
              const left = `${Math.floor(timer.left / 60000)}:${String(Math.floor(timer.left / 1000) % 60).padStart(2, "0")}`;
              return timer.mine ? (
                <button className="bx-timer" title="Stop the timer" disabled={now.has("take")} onClick={() => void act("take", { do: "take", item: timer.id })} aria-label={`${Math.ceil(timer.left / 60000)} minutes left. Stop the timer`}>{left}</button>
              ) : (
                <span className="bx-timer" role="timer" aria-label={`${Math.ceil(timer.left / 60000)} minutes left. ${them} started this`}>{left}</span>
              );
            })()}
          {alone && <button className="bx-quiet" onClick={() => setPanel({ k: "invite" })}>Bring a friend</button>}
          {!alone && !r.full && !left2 && <button className="bx-quiet" aria-expanded={code} onClick={() => setCode((c) => !c)}>{code ? "Hide the code" : "Invite a friend"}</button>}
          <span className="bx-menubox">
            <button className="br-ic" aria-label="Room" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon k="dots" size={18} /></button>
            {menu && (
              <span className="bx-menu2">
                <button
                  onClick={() => {
                    setMenu(false);
                    if (window.confirm(alone ? "Delete this room and everything in it? This can't be undone." : friend ? `Leave this room? ${friend} keeps it, and you can't come back in.` : "Leave this room? Everything in it is deleted.")) void act("leave", { do: "leave" }).then((ok) => ok && gone.current(""));
                  }}
                >
                  {alone ? "Delete this room" : "Leave the room"}
                </button>
                {r.creator && friend && <button onClick={() => (setMenu(false), window.confirm(`Delete this room for you and ${friend}? This can't be undone.`) && void act("leave", { do: "close" }).then((ok) => ok && gone.current("")))}>Delete it for both</button>}
              </span>
            )}
          </span>
          <button className="br-chatbtn" aria-expanded={chatOpen} onClick={() => setChatOpen(!chatOpen)}>
            {friend || (alone ? "Chat with Milo" : left2 ? "Friend left" : "Chat")}
            {unread > 0 && !chatOpen && <i aria-label={`${unread} new`}>{unread}</i>}
          </button>
        </div>
      </header>

      {chatOpen && (
        <aside className="br-chat" aria-label={alone ? "Chat with Milo" : `Chat with ${them}`}>
          <div className="bx-lines" ref={talk} onScroll={(e) => void (atEnd.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 60)} tabIndex={0} role="log" aria-label="What was said">
            {!said.length && <p className="bx-sub">{alone ? "What you ask Milo, and what he says, stays here." : friend ? `Say hi to ${friend}.` : "What you two write shows up here."}</p>}
            {said.map((l) =>
              l.who === "event" ? (
                <button key={l.id} className="bx-event" onClick={() => seeItem(l.open!)}><b>{l.name}</b> {l.body}</button>
              ) : (
                <div key={l.id} className="bx-lineof" data-who={l.who}>
                  <small>{l.name}</small>
                  <p className="bx-said"><MathText text={l.body} /></p>
                  {l.open === "teach" && <button className="bx-link" onClick={() => setPanel({ k: "teach" })}>Start</button>}
                </div>
              )
            )}
          </div>
          {!alone && <form onSubmit={(e: FormEvent) => (e.preventDefault(), void say())}>
            <label htmlFor="br-say" className="hb-sr">Write to {them}</label>
            <textarea id="br-say" rows={1} maxLength={4000} value={talkText} placeholder={friend ? `Write to ${friend}` : "Write something"} onChange={(e) => setTalkText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (e.preventDefault(), void say())} />
            <button type="submit" className="bx-ic bx-send" aria-label="Send" disabled={!talkText.trim() || now.has("say")}><Icon k="up" size={18} /></button>
          </form>}
        </aside>
      )}

      {r.waiting && (
        <section className="bx-knock br-knock" role="alert">
          <span><b>{r.waiting.name}</b> wants to come in. Is that your friend?</span>
          <button className="bx-go" disabled={now.has("let")} onClick={() => void act("let", { do: "let_in", id: r.waiting!.id, yes: true }).then((ok) => ok && setCode(false))}>Let them in</button>
          <button className="bx-link" disabled={now.has("let")} onClick={() => void act("let", { do: "let_in", id: r.waiting!.id, yes: false })}>No</button>
        </section>
      )}
      {code && !r.full && !left2 && !r.waiting && <div className="br-code"><Code M={M} room={id} friend="" /></div>}
      {panel && (
        <section className="br-panel" role="dialog" aria-label="Tool" key={panel.k} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}>
          <button className="bx-ic br-x" aria-label="Close" onClick={close}><Icon k="x" size={17} /></button>
          {inPanel()}
        </section>
      )}
      {sync.ready && !sync.list.length && !panel && pick.kind === "move" && (
        <div className="br-empty">
          <h2>{memory ? "Welcome back" : friend ? `This board is yours and ${friend}'s` : left2 ? "Your friend left. The board is still yours." : "Your board"}</h2>
          <p>Draw, write, drop in a file, or ask Milo to show you something.</p>
          <div>
            <button onClick={() => use("picture")}>Add a file</button>
            <button onClick={() => use("duet")} disabled={paused}>{alone ? "Have Milo teach it" : "Both Milos teach it"}</button>
            {alone ? <button onClick={() => use("quiz")} disabled={paused}>Quiz me</button> : <button onClick={() => use("teach")}>Teach each other</button>}
          </div>
        </div>
      )}

      <footer className="br-bar">
        {problem && <p className="bx-problem" role="alert">{problem}</p>}
        {done && <p className="br-tip" role="status">{done}</p>}
        {reading > 0 && <p className="br-tip" role="status">{reading > 1 ? `Reading ${reading} files` : "Reading your file"}</p>}
        {fresh && (
          <p className="br-tip" role="status">
            <span>{fresh.text}</span>
            <button className="bx-quiet" onClick={() => seeItem(fresh.item)}>Go to it</button>
            <button className="bx-link" onClick={() => setFresh(null)}>Later</button>
          </p>
        )}
        {rang && (
          <p className="br-tip" role="status">
            <span>Time's up. Good stopping point for a short break.</span>
            <button className="bx-link" onClick={() => setRang(false)}>Okay</button>
          </p>
        )}
        {bubble && !thinking && (
          <div className="br-bubble" data-who={bubble.who} role="status">
            <small>{bubble.who === "milo" ? "Milo" : bubble.name}</small>
            <div data-scroll><MathText text={bubble.body} /></div>
            {bubble.who === "friend" && <button className="bx-quiet" onClick={() => setChatOpen(true)}>Reply</button>}
            <button className="bx-ic" aria-label="Close" onClick={() => setShut(bubble.id)}><Icon k="x" size={15} /></button>
          </div>
        )}
        {tip && !rang && !bubble && !fresh && (
          <p className="br-tip" role="status">
            <span>{tip.text}</span>
            <button className="bx-quiet" onClick={() => (drop(tip.key), tip.does === "past" && past ? setPanel({ k: "bring", from: past.from, q: past.title }) : use(tip.does as Use))}>{tip.label}</button>
            <button className="bx-link" onClick={() => drop(tip.key)}>Not now</button>
          </p>
        )}
        <form className="br-ask" onSubmit={(e: FormEvent) => (e.preventDefault(), void send())}>
          <span className="br-milo"><MiloFigure moment={paused ? "sleep" : thinking ? "think" : d.on ? "listen" : tip ? "offering" : "rest"} w={64} h={50} unit={18} /></span>
          {d.on || d.busy ? (
            <Speaking d={d} />
          ) : (
            <>
              {pic && (
                <span className="br-pic">
                  <img src={pic.src} alt="The picture you're adding" />
                  <button type="button" aria-label="Take the picture out" onClick={() => setPic(null)}><Icon k="x" size={12} /></button>
                </span>
              )}
              <label htmlFor="bx-roomsay" className="hb-sr">{alone ? "Ask Milo" : "Ask Milo. You both see the answer"}</label>
              <textarea
                id="bx-roomsay"
                ref={bar}
                rows={1}
                maxLength={3900}
                value={ask}
                placeholder={paused ? alone ? "Milo is paused. You can keep going" : "Milo is paused. The two of you can keep going" : thinking ? "Milo is thinking" : "Ask Milo, or tell him what to show"}
                onChange={(e) => setAsk(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (e.preventDefault(), void send())}
              />
              <button type="button" className="bx-ic" aria-label="Add a file or picture" title="Add a file or picture" onClick={() => file.current?.click()}><Glyph k="file" /></button>
              <button type="button" className="bx-ic" aria-label="Speak into the box" title="Speak, and your words show up here" onClick={d.start}><Icon k="mic" size={20} /></button>
              <button type="submit" className="bx-ic bx-send" aria-label="Ask Milo" disabled={(!ask.trim() && !pic) || now.has("say") || thinking || paused}><Icon k="up" size={19} /></button>
            </>
          )}
        </form>
        {d.note && <p className="bx-micnote" role="alert">{d.note}</p>}
        <input ref={file} type="file" multiple accept={FILE_TYPES} hidden onChange={(e) => (e.target.files?.length && void addFiles([...e.target.files]), (e.target.value = ""))} />
      </footer>
    </div>
  );
}
