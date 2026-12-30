// The top line of a class and of its chats (Dec 28 2026): its name, code and grade, everything made in it, and what is due. The
// two lists drop from their buttons, so the page under them is only Milo and the message box.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ClassMemory } from "../../../main/classMemory";
import type { ExamMap } from "../../../main/examMap";
import { onlyTeach } from "./data";
import type { Due } from "./dueList";
import Drop from "./Drop";
import { findRows, type Row } from "./madeList";
import ShelfList from "./Shelf";
import { Icon } from "./Shell";

type Milo = Window["milo"];
/** "Today, 11:59 PM", "Thursday, 9:00 AM", "Jan 9", "Past due". (pure) */
export function whenDue(iso: string | undefined, now: number, plain = ""): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return plain;
  const d = new Date(iso), days = Math.round((new Date(d.toDateString()).getTime() - new Date(new Date(now).toDateString()).getTime()) / 86400e3);
  if (d.getTime() < now) return "Past due";
  if (days >= 7) return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${days === 0 ? "Today" : days === 1 ? "Tomorrow" : d.toLocaleDateString("en-US", { weekday: "long" })}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}
/** The first thing still to do, and the rest in order. What is past goes last. (pure) */
export function inOrder(due: Due[], now: number): Due[] {
  const at = (d: Due) => (d.due_iso ? Date.parse(d.due_iso) : NaN), late = (d: Due) => at(d) < now - 6 * 3600e3;
  return [...due].sort((a, b) => Number(late(a)) - Number(late(b)) || (at(a) || Infinity) - (at(b) || Infinity));
}
type Props = {
  M: Milo;
  cls: { id: string; name: string };
  code: string;
  grade: number | null;
  due: Due[];
  /** why the due dates can't be read right now, or "" */
  trouble: string;
  /** the dots by its name: rename, remove */
  menu?: ReactNode;
  /** "+ Add a date", in this class */
  add?: ReactNode;
  /** what puts that right */
  fix: { label: string; go: () => void } | null;
  /** how many of its dates the school is still being asked about */
  checking: number;
  now: number;
  rows: Row[];
  /** the chats that have these words in them */
  chatHits: (q: string) => ReadonlySet<string>;
  /** Teach me first, Do it with me, Do it for me */
  choice: (d: Due, done: () => void) => ReactNode;
  rules: ReactNode;
  /** on the class page itself, or in one of its chats */
  home: boolean;
  onClass: () => void;
  onRow: (r: Row) => void;
  onScreen: () => void;
  onAsk: (t: string) => void;
  /** this class in the Library */
  onAll: () => void;
};
/** What the button that connects a school says, and how this page knows there is none yet. */
export const NO_SCHOOL = "Connect my school";
export default function ClassTop(p: Props) {
  const { M, cls, now, checking, trouble } = p;
  const [about, setAbout] = useState<ClassMemory | null>(null), [map, setMap] = useState<ExamMap | null>(null);
  const again = useRef<() => void>(() => {});
  useEffect(() => {
    let over = false;
    const look = (again.current = () => {
      void M.classAbout(cls.id).then((a) => !over && setAbout(a), () => {});
      void M.kit.studyMap(cls.id).then((r) => !over && setMap(r?.ok ? r.map : null), () => {});
    });
    look();
    window.addEventListener("focus", look); // back from studying: read again
    return () => ((over = true), window.removeEventListener("focus", look));
  }, [M, cls.id]);
  const list = inOrder(p.due, now), top = list[0], noSchool = !top && p.fix?.label === NO_SCHOOL;
  return (
    <>
      <h1 className="bc-name" title={cls.name}>{p.home ? cls.name : <button onClick={p.onClass}>{cls.name}</button>}</h1>
      {p.menu}
      {p.code && <span className="bc-code">{p.code}</span>}
      {p.grade != null && <strong className="bc-grade" title="Your grade right now">{p.grade.toFixed(1)}%</strong>}
      <span className="bx-flex" />
      <Drop className="bc-all" label="In this class" name={`In this class, ${p.rows.length} things`} button={<><Icon k="box" size={17} /><span>In this class</span>{(p.rows.length > 0 || !noSchool) && <i>{p.rows.length}</i>}<Icon k="down" size={15} w={2} /></>}>
        {(close) => <InClass {...p} close={close} />}
      </Drop>
      <Drop className={noSchool ? "bc-due bc-quiet" : "bc-due"} label="What's due" button={<>{top ? <><b>{top.title}</b><span>{shortDue(top.due_iso, now, top.due)}</span></> : <span className="bc-state">{noSchool ? "Connect D2L for due dates" : trouble ? "Can't see due dates" : checking > 0 ? "Checking what's due" : "Nothing due right now"}</span>}<Icon k="down" size={15} w={2} /></>}>
        {(close) => <DueIn {...p} list={list} about={about} map={map} onOpen={again.current} close={close} />}
      </Drop>
    </>
  );
}
/** "Thu, 10:00 AM", for a small button. (pure) */
export const shortDue = (iso: string | undefined, now: number, plain = "") => whenDue(iso, now, plain).replace(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,/, (d) => `${d.slice(0, 3)},`);

function InClass({ rows, chatHits, onRow, onAll, onScreen, close }: Props & { close: () => void }) {
  const [q, setQ] = useState("");
  const found = findRows(rows, q, q.trim() ? chatHits(q) : new Set(), () => "");
  return (
    <>
      <div className="bx-libfind">
        <Icon k="find" size={18} />
        <label htmlFor="bc-q" className="hb-sr">Search this class</label>
        <input id="bc-q" type="search" autoFocus value={q} placeholder="Search this class" autoComplete="off" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && q.trim() && found[0] && (close(), onRow(found[0]))} />
      </div>
      <ShelfList key={q ? "found" : "all"} rows={found} first={6} onOpen={(r) => (close(), onRow(r))} more={q.trim() ? undefined : <></>} empty={q ? `Nothing with “${q.trim()}” in it.` : "Everything you and Milo make for this class shows up here: chats, notes, cards, homework, pictures and study rooms."} />
      <footer>
        {rows.length > 0 && <button onClick={() => (close(), onAll())}>See all {rows.length} in Library</button>}
        <span className="bx-flex" />
        <button onClick={() => (close(), onScreen())}><Icon k="room" size={16} /> Open a study room</button>
      </footer>
    </>
  );
}

function DueIn({ M, cls, add, list, now, trouble, fix, checking, choice, rules, onAsk, about, map, onOpen, close }: Props & { onOpen: () => void; list: Due[]; about: ClassMemory | null; map: ExamMap | null; close: () => void }) {
  const [pick, setPick] = useState<Due | null>(null), [part, setPart] = useState<"" | "test" | "know" | "rules">("");
  useEffect(() => onOpen(), [onOpen]); // (a quiz in the chat may have changed it)
  const top = list[0], rest = list.slice(1);
  const weak = about?.weak ?? [], strong = about?.strong ?? [], topics = map?.topics ?? [], exam = map?.exam?.name ?? (top && onlyTeach(top) ? top.title : "");
  const shaky = (name: string) => weak.some((w) => w.toLowerCase() === name.toLowerCase());
  const ask = (t: string) => (close(), onAsk(t));
  const start = (d: Due) => setPick(pick === d ? null : d);
  const line = (k: "test" | "know" | "rules", label: string, hint = "") => (
    <button className="bc-line" aria-expanded={part === k} onClick={() => setPart(part === k ? "" : k)}><b>{label}</b>{hint && <span>{hint}</span>}<Icon k="next" size={15} w={2} /></button>
  );
  return (
    <>
      {top ? (
        <div className="bc-big">
          <div>
            <small>{Date.parse(top.due_iso ?? "") < now ? "Still open" : "Next"}</small>
            <h2>{top.title}</h2>
            <p>{whenDue(top.due_iso, now, top.due)}.</p>
          </div>
          <button className="bx-go" aria-expanded={pick === top} onClick={() => start(top)}>{onlyTeach(top) ? "Get ready" : "Start"}</button>
        </div>
      ) : (
        <div className="bc-big">
          <div>
            <h2>{fix?.label === NO_SCHOOL ? "Due dates come from D2L" : trouble ? "I can't see your due dates" : checking > 0 ? "Still checking D2L" : "Nothing due right now"}</h2>
            {trouble && <p>{trouble}</p>}
          </div>
          {fix ? <button className="bx-go" onClick={() => (close(), fix.go())}>{fix.label}</button> : weak[0] && <button className="bx-go" onClick={() => ask(`For ${cls.name}, teach me ${weak[0]}`)}>Teach me {weak[0]}</button>}
        </div>
      )}
      {pick && pick === top && choice(top, close)}
      {top && trouble && <div className="bc-fix"><p>{trouble}</p>{fix && <button className="bx-quiet" onClick={() => (close(), fix.go())}>{fix.label}</button>}</div>}
      {rest.map((d, i) => (
        <div key={`${d.title} ${i}`}>
          <button className="bc-line" aria-expanded={pick === d} onClick={() => start(d)}><b>{d.title}</b><span>{shortDue(d.due_iso, now, d.due)}</span></button>
          {pick === d && choice(d, close)}
        </div>
      ))}
      {add}
      <hr />
      {(exam || topics.length > 0) && line("test", "What's on the test")}
      {part === "test" && (
        <div className="bc-test">
          {topics.length > 0 ? (
            <>
              <p>{[map?.exam?.name, map?.exam?.label].filter(Boolean).join(": ") || exam}{map && !map.confirmed ? ". This is what I read. Check it in Study." : ""}</p>
              <div>{topics.slice(0, 24).map((t) => <button key={t.key} data-weak={shaky(t.name) ? "" : undefined} onClick={() => ask(`For ${cls.name}, teach me ${t.name}`)}>{t.name}</button>)}</div>
            </>
          ) : (
            <>
              <p>I don't know what {exam || "it"} covers yet.</p>
              <div><button onClick={() => (close(), M.home.action({ kind: "study_today", classId: cls.id, size: 0 }))}>Find out</button></div>
            </>
          )}
        </div>
      )}
      {(weak.length > 0 || strong.length > 0 || !!about?.review) && line("know", "How I'm doing", weak.length ? `Work on: ${weak.slice(0, 2).join(", ")}` : about?.review ? `${about.review} ready to review` : "")}
      {part === "know" && (
        <div className="bc-test">
          {weak.length > 0 && <><p>Work on</p><div>{weak.map((t) => <button key={t} data-weak="" onClick={() => ask(`For ${cls.name}, teach me ${t}`)}>{t}</button>)}</div></>}
          {strong.length > 0 && <p>You know {strong.join(", ")}.</p>}
          {!!about?.review && <div><button onClick={() => ask(`Quiz me on what I'm shaky on in ${cls.name}`)}>{about.review} ready to review</button></div>}
        </div>
      )}
      <button className="bc-line" onClick={() => ask(`What do I need on the final in ${cls.name} for an A?`)}><b>What I need on the final</b><Icon k="next" size={15} w={2} /></button>
      {line("rules", "Syllabus rules on AI")}
      {part === "rules" && <div className="bc-rules">{rules}</div>}
    </>
  );
}
