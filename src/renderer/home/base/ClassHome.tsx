// A class, on one page (Dec 28 2026): what's next, what's on the test, everything made in it, and the message box below. It used
// to be eleven sections; nothing is gone, it is in the one list or behind the dots.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ClassMemory } from "../../../main/classMemory";
import type { ExamMap } from "../../../main/examMap";
import { onlyTeach } from "./data";
import type { Row } from "./madeList";
import ShelfList from "./Shelf";
import { Icon } from "./Shell";

type Milo = Window["milo"];
type Due = { title: string; course: string; due: string; due_iso?: string; kind?: string };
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
export default function ClassHome({ M, cls, code, grade, due, trouble, checking, now, rows, choice, rules, onRow, onReady, onScreen, onAsk }: { /** why the due dates can't be read right now, or "" */ trouble: string; /** a test: he gets them ready, at once */ onReady: (d: Due) => void; M: Milo; cls: { id: string; name: string }; code: string; grade: number | null; due: Due[]; /** how many of its dates the school is still being asked about */ checking: number; now: number; rows: Row[]; /** Teach me first, Do it with me, Do it for me */ choice: (d: Due, done: () => void) => ReactNode; rules: ReactNode; onRow: (r: Row) => void; onScreen: () => void; onAsk: (t: string) => void }) {
  const [menu, setMenu] = useState(false), [showRules, setShowRules] = useState(false), [more, setMore] = useState(false), [test, setTest] = useState(false), [know, setKnow] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [about, setAbout] = useState<ClassMemory | null>(null), [map, setMap] = useState<ExamMap | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let over = false;
    const look = () => {
      void M.classAbout(cls.id).then((a) => !over && setAbout(a), () => {});
      void M.kit.studyMap(cls.id).then((r) => !over && setMap(r?.ok ? r.map : null), () => {});
    };
    look();
    window.addEventListener("focus", look); // back from studying: read again
    return () => ((over = true), window.removeEventListener("focus", look));
  }, [M, cls.id]);
  useEffect(() => {
    if (!menu) return;
    const off = (e: Event) => (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) && setMenu(false);
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", off);
    return () => (document.removeEventListener("pointerdown", off), document.removeEventListener("keydown", off));
  }, [menu]);
  const list = inOrder(due, now), top = list[0], key = (d: Due) => `${d.title}|${d.due_iso ?? d.due}`;
  const weak = about?.weak ?? [], strong = about?.strong ?? [], topics = map?.topics ?? [], exam = map?.exam?.name ?? (top && onlyTeach(top) ? top.title : "");
  const shaky = (name: string) => weak.some((w) => w.toLowerCase() === name.toLowerCase());
  const row = (d: Due) => (
    <div key={`${key(d)} ${list.indexOf(d)}`} className="bc-due">
      <button aria-expanded={pick === key(d)} onClick={() => (onlyTeach(d) ? onReady(d) : setPick(pick === key(d) ? null : key(d)))}><b>{d.title}</b><span>{whenDue(d.due_iso, now, d.due)}</span></button>
      {pick === key(d) && choice(d, () => setPick(null))}
    </div>
  );
  return (
    <div className="bx-page bc">
      <header className="bc-head">
        <div>
          <h1>{cls.name}</h1>
          <p>{[code, grade == null ? "" : `${grade.toFixed(1)}%`].filter(Boolean).join(", ")}</p>
        </div>
        <div className="bx-menubox" ref={box}>
          <button className="bx-ic" aria-label="More for this class" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon k="dots" /></button>
          {menu && (
            <span className="bx-menu2">
              <button onClick={() => (setMenu(false), onAsk(`What do I need on the final in ${cls.name} for an A?`))}>What do I need on the final?</button>
              <button onClick={() => (setMenu(false), setShowRules(!showRules))}>{showRules ? "Hide the syllabus AI rules" : "Syllabus AI rules"}</button>
            </span>
          )}
        </div>
      </header>
      {showRules && <div className="bc-rules">{rules}</div>}
      <section className="bc-next" aria-label="Next in this class">
        <div className="bc-lead">
          <div>
            <h2>{top ? top.title : trouble && !list.length ? "I can't see your due dates" : checking > 0 ? "Still checking D2L…" : "Nothing due right now"}</h2>
            <p>{[trouble ? (top ? "This may be out of date" : trouble.replace(/\.$/, "")) : "", top ? whenDue(top.due_iso, now, top.due) : "", weak.length ? `Work on ${weak.slice(0, 2).join(" and ")}` : about?.review ? `${about.review} ready to review` : ""].filter(Boolean).join(". ") || "What Milo learns about you here shows up on this line."}</p>
          </div>
          {list.length > 1 && <button className="bx-link" aria-expanded={more} onClick={() => setMore(!more)}>{list.length - 1} more due</button>}
          {(exam || topics.length > 0) && <button className="bx-link" aria-expanded={test} onClick={() => setTest(!test)}>What's on the test</button>}
          {(weak.length > 0 || strong.length > 0) && <button className="bx-link" aria-expanded={know} onClick={() => setKnow(!know)}>How I'm doing</button>}
          {top ? (
            <button className="bx-go" aria-expanded={pick === key(top)} onClick={() => (onlyTeach(top) ? onReady(top) : setPick(pick === key(top) ? null : key(top)))}>{onlyTeach(top) ? "Get ready" : "Start"}</button>
          ) : weak[0] ? (
            <button className="bx-go" onClick={() => onAsk(`For ${cls.name}, teach me ${weak[0]}`)}>Teach me {weak[0]}</button>
          ) : null}
        </div>
        {top && pick === key(top) && choice(top, () => setPick(null))}
        {test && (
          <div className="bc-test">
            {topics.length > 0 ? (
              <>
                <p>{[map?.exam?.name, map?.exam?.label].filter(Boolean).join(": ") || exam}{map && !map.confirmed ? ". This is what I read. Check it in Study." : ""}</p>
                <div>{topics.slice(0, 24).map((t) => <button key={t.key} data-weak={shaky(t.name) ? "" : undefined} onClick={() => onAsk(`For ${cls.name}, teach me ${t.name}`)}>{t.name}</button>)}</div>
              </>
            ) : (
              <>
                <p>I don't know what {exam || "it"} covers yet.</p>
                <div><button onClick={() => M.home.action({ kind: "study_today", classId: cls.id, size: 0 })}>Find out</button></div>
              </>
            )}
          </div>
        )}
        {know && (
          <div className="bc-test">
            {weak.length > 0 && <><p>Work on</p><div>{weak.map((t) => <button key={t} data-weak="" onClick={() => onAsk(`For ${cls.name}, teach me ${t}`)}>{t}</button>)}</div></>}
            {strong.length > 0 && <p>You know {strong.join(", ")}.</p>}
            {!!about?.review && <div><button onClick={() => onAsk(`Quiz me on what I'm shaky on in ${cls.name}`)}>{about.review} ready to review</button></div>}
          </div>
        )}
        {more && list.slice(1).map(row)}
      </section>
      <ShelfList rows={rows} onOpen={onRow} first={8} empty="Everything you and Milo make for this class shows up here: chats, notes, cards, homework, pictures and screens.">
        <button className="bx-quiet" onClick={onScreen}><Icon k="screen" size={17} /> Open my screen</button>
      </ShelfList>
    </div>
  );
}
