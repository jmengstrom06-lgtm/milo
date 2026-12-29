// My week in Aevos: seven days with what is due on each, and the grades beside them. Every row starts something.
import { useState, type ReactNode } from "react";
import { onlyTeach } from "./data";

type Due = { title: string; course: string; due: string; due_iso?: string; kind?: string };
const DAY = 86400e3;
/** The seven days from today, each with its own work, earliest first; and what comes after. (pure) */
export function daysOf(due: Due[], now: number): { days: { at: number; items: Due[] }[]; later: Due[] } {
  const start = new Date(new Date(now).toDateString()), day = (i: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i).getTime(); // (a day the clocks change is still one day)
  const l = due.filter((d) => d.due_iso && Date.parse(d.due_iso) >= Math.min(start.getTime(), now - 6 * 3600e3)).sort((a, b) => Date.parse(a.due_iso!) - Date.parse(b.due_iso!));
  const at = (d: Due) => Date.parse(d.due_iso!);
  return { days: Array.from({ length: 7 }, (_, i) => ({ at: day(i), items: l.filter((d) => (i === 0 || at(d) >= day(i)) && at(d) < day(i + 1)) })), later: l.filter((d) => at(d) >= day(7) && at(d) < now + 21 * DAY) };
}
export default function WeekDays({ due, trouble, pending, now, classes, choice, onReady, onClass, onPlan }: { /** null: not known yet */ due: Due[] | null; /** why the due dates can't be read right now, or "" */ trouble: string; /** how many dates the school is still being asked about */ pending: number; now: number; classes: { id: string; name: string; grade: number | null }[]; choice: (d: Due, done: () => void) => ReactNode; /** a test: he gets them ready */ onReady: (d: Due) => void; onClass: (id: string) => void; /** none while he is paused */ onPlan?: () => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const { days, later } = daysOf(due ?? [], now), all = [...days.flatMap((d) => d.items), ...later], key = (d: Due) => `${d.course}|${d.title}|${d.due_iso}|${all.indexOf(d)}`, on = all.find((d) => key(d) === pick);
  const graded = classes.flatMap((c) => (c.grade == null ? [] : [c.grade]));
  const n = days.reduce((k, d) => k + d.items.length, 0);
  const item = (d: Due) => (
    <button key={key(d)} aria-pressed={pick === key(d)} onClick={() => (onlyTeach(d) ? onReady(d) : setPick(pick === key(d) ? null : key(d)))}>
      <b>{d.title}</b>
      <small>{d.course}</small>
      <small>{Date.parse(d.due_iso!) < now ? "Past due" : new Date(d.due_iso!).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</small>
    </button>
  );
  return (
    <>
      <section className="bw" aria-label="The next seven days">
        <header>
          <h2>{trouble && !n ? "I can't see your due dates" : !due ? "Checking what's due" : pending > 0 ? "What I've found so far" : n ? `${n} thing${n === 1 ? "" : "s"} due` : "Nothing due in the next 7 days"}</h2>
          {onPlan && <button className="bx-quiet" onClick={onPlan}>Find me time for it</button>}
        </header>
        {trouble && <p className="bx-sub">{n ? `This may be out of date. ${trouble}` : trouble}</p>}
        <div className="bw-days" hidden={!!trouble && !n}>
          {days.map((d, i) => (
            <div key={d.at} data-none={d.items.length ? undefined : ""}>
              <h3>{i ? new Date(d.at).toLocaleDateString("en-US", { weekday: "short", day: "numeric" }) : "Today"}</h3>
              {d.items.map(item)}
            </div>
          ))}
        </div>
        {on && <div className="bw-pick"><b>{on.title}</b>{choice(on, () => setPick(null))}</div>}
      </section>
      <div className="bw-two">
        {classes.length > 0 && (
          <section aria-label="Grades">
            <h2>Grades{graded.length > 1 ? `, ${(graded.reduce((a, b) => a + b, 0) / graded.length).toFixed(1)}% on average` : ""}</h2>
            {classes.map((c) => <button key={c.id} onClick={() => onClass(c.id)}><span>{c.name}</span><b>{c.grade == null ? "No grade yet" : `${c.grade.toFixed(1)}%`}</b></button>)}
          </section>
        )}
        {later.length > 0 && (
          <section aria-label="After that">
            <h2>After that</h2>
            {later.map((d) => <button key={key(d)} aria-pressed={pick === key(d)} onClick={() => (onlyTeach(d) ? onReady(d) : setPick(pick === key(d) ? null : key(d)))}><span>{d.title}</span><b>{new Date(d.due_iso!).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</b></button>)}
          </section>
        )}
      </div>
    </>
  );
}
