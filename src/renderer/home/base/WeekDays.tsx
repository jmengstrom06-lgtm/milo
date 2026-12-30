// My week in Aevos: what to do first, seven days on one line with the time it is now, and the grades. Every row starts something.
import { Fragment, useState, type ReactNode } from "react";
import { onlyTeach } from "./data";
import { whenDue } from "./ClassTop";
import type { Due } from "./dueList";
import { Icon } from "./Shell";

const DAY = 86400e3;
/** The seven days from today, each with its own work, earliest first; and what comes after. (pure) */
export function daysOf(due: Due[], now: number): { days: { at: number; items: Due[] }[]; later: Due[] } {
  const start = new Date(new Date(now).toDateString()), day = (i: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i).getTime(); // (a day the clocks change is still one day)
  const l = due.filter((d) => d.due_iso && Date.parse(d.due_iso) >= Math.min(start.getTime(), now - 6 * 3600e3)).sort((a, b) => Date.parse(a.due_iso!) - Date.parse(b.due_iso!));
  const at = (d: Due) => Date.parse(d.due_iso!);
  return { days: Array.from({ length: 7 }, (_, i) => ({ at: day(i), items: l.filter((d) => (i === 0 || at(d) >= day(i)) && at(d) < day(i + 1)) })), later: l.filter((d) => at(d) >= day(7) && at(d) < now + 21 * DAY) };
}
/** Where a moment is on the line of seven days, 0 to 100. (pure) */
export function spot(t: number, now: number): number {
  const start = new Date(new Date(now).toDateString()), n = Math.max(0, Math.min(6, Math.round((new Date(new Date(t).toDateString()).getTime() - start.getTime()) / DAY)));
  const d = new Date(t), at = t < start.getTime() ? 0 : (d.getHours() + d.getMinutes() / 60) / 24;
  return ((n + at) / 7) * 100;
}
/** "December 28 to January 3". (pure) */
export function weekSpan(now: number): string {
  const f = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric" }), a = new Date(now), b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6);
  return `${f(a)} to ${f(b)}`;
}
const time = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export default function WeekDays({ due, trouble, pending, now, classes, choice, onClass, ahead, first, add, children }: { /** "+ Add a date" */ add?: ReactNode; /** null: not known yet */ due: Due[] | null; /** why the due dates can't be read right now, or "" */ trouble: string; /** how many dates the school is still being asked about */ pending: number; now: number; classes: { id: string; name: string; grade: number | null }[]; choice: (d: Due, done: () => void) => ReactNode; onClass: (id: string) => void; /** a week with nothing in it: what they could do instead */ ahead: { label: string; hint: string; go: () => void; /** a test: its two choices open under it */ due?: Due }[]; /** the one to do first */ first: Due | null; /** between the week and the grades */ children?: ReactNode }) {
  const [pick, setPick] = useState<string | null>(null), [more, setMore] = useState(false), [early, setEarly] = useState("");
  const { days, later } = daysOf(due ?? [], now), all = [...days.flatMap((d) => d.items), ...later], key = (d: Due) => `${d.course}|${d.title}|${d.due_iso}|${all.indexOf(d)}`, on = all.find((d) => key(d) === pick);
  const lead = first && days.flatMap((d) => d.items).find((d) => d.title === first.title && d.course === first.course && d.due_iso === first.due_iso);
  const graded = classes.flatMap((c) => (c.grade == null ? [] : [c.grade]));
  const n = days.reduce((k, d) => k + d.items.length, 0), known = !!due && pending === 0 && !trouble;
  const press = (d: Due) => setPick(pick === key(d) ? null : key(d));
  const here = spot(now, now);
  return (
    <div className="bw">
      {lead ? (
        <section className="bw-lead" aria-label="Do this first">
          <div>
            <small>Do this first</small>
            <h2>{lead.title}</h2>
            <p>{lead.course ? `${lead.course}. ` : ""}{Date.parse(lead.due_iso!) < now ? "Past due" : `Due ${dueWords(lead.due_iso!, now)}`}.</p>
          </div>
          <button className="bx-go" aria-expanded={pick === key(lead)} onClick={() => press(lead)}>{onlyTeach(lead) ? "Get ready" : "Start"}<Icon k="next" size={15} w={2.2} /></button>
        </section>
      ) : known && !n ? (
        <section className="bw-lead" aria-label="Nothing due">
          <div>
            <h2>You're clear for the next 7 days</h2>
            <p>Nothing is due in any class.</p>
          </div>
          <button className="bx-quiet" aria-expanded={more} onClick={() => setMore(!more)}>Help me get ahead</button>
        </section>
      ) : null}
      {more && !n && <div className="bw-ahead">{ahead.map((a) => <Fragment key={a.label}><button aria-expanded={a.due ? early === a.label : undefined} onClick={a.due ? () => setEarly(early === a.label ? "" : a.label) : a.go}><span>{a.label}</span><em>{a.hint}</em></button>{a.due && early === a.label && <div className="bw-pick">{choice(a.due, () => setEarly(""))}</div>}</Fragment>)}</div>}
      {on && !later.includes(on) && <div className="bw-pick"><b>{on.title}</b>{choice(on, () => setPick(null))}</div>}
      {add}
      {/* (nothing could be read: the card above says why, and what to do. Once is enough) */}
      {!(trouble && !n) && <section aria-label="The next seven days">
        <h2>{trouble && !n ? "I can't see your due dates" : !due ? "Checking what's due" : pending > 0 ? "What I've found so far" : n ? `${n} thing${n === 1 ? "" : "s"} due` : "Nothing due"}</h2>
        {trouble && <p className="bx-sub">{n ? `This may be out of date. ${trouble}` : trouble}</p>}
        {!(trouble && !n) && (
          <>
            <div className="bw-line" aria-hidden="true">
              <i className="past" style={{ width: `${here}%` }} />
              {Array.from({ length: 8 }, (_, i) => <i key={i} className="tick" style={{ left: `${(i / 7) * 100}%` }} />)}
              {days.flatMap((d) => d.items).map((d) => <i key={key(d)} className="mark" style={{ left: `${spot(Date.parse(d.due_iso!), now)}%` }} />)}
              <span className="now" style={{ left: `${here}%` }}><i /><b data-edge={here < 5 ? "" : undefined}>Now, {time(now)}</b></span>
            </div>
            <div className="bw-days" data-few={n ? undefined : ""}>
              {days.map((d, i) => (
                <div key={d.at} data-none={d.items.length ? undefined : ""} data-today={i ? undefined : ""}>
                  <h3>{i ? new Date(d.at).toLocaleDateString("en-US", { weekday: "short" }) : "Today"} <span>{new Date(d.at).getDate()}</span></h3>
                  {d.items.map((x) => (
                    <button key={key(x)} data-first={x === lead ? "" : undefined} aria-pressed={pick === key(x)} onClick={() => press(x)}>
                      <b>{x.title}</b>
                      <small>{x.course}</small>
                      <span>{Date.parse(x.due_iso!) < now ? "Past due" : x.allDay ? "End of day" : time(Date.parse(x.due_iso!))}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
      </section>}
      {classes.length > 0 && (
        <section className="bw-grades" aria-label="Grades">
          <h2>Grades{graded.length > 1 && <em>{(graded.reduce((a, b) => a + b, 0) / graded.length).toFixed(1)}% on average</em>}</h2>
          {classes.map((c) => (
            <button key={c.id} onClick={() => onClass(c.id)}>
              <span>{c.name}</span>
              <i aria-hidden="true"><u style={{ width: `${Math.max(0, Math.min(100, c.grade ?? 0))}%` }} /></i>
              <b data-no={c.grade == null ? "" : undefined}>{c.grade == null ? "No grade yet" : `${c.grade.toFixed(1)}%`}</b>
            </button>
          ))}
        </section>
      )}
      {children && <section>{children}</section>}
      {later.length > 0 && (
        <section className="bw-later" aria-label="After that">
          <h2>After that</h2>
          {later.map((d) => (
            <Fragment key={key(d)}>
              <button aria-pressed={pick === key(d)} onClick={() => press(d)}><span>{d.title}</span><small>{d.course}</small><b>{new Date(d.due_iso!).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</b></button>
              {on === d && <div className="bw-pick">{choice(d, () => setPick(null))}</div>}
            </Fragment>
          ))}
        </section>
      )}
    </div>
  );
}
/** "tomorrow at 11:59 PM", "Thursday at 9:00 AM", "Jan 9". (pure) */
export function dueWords(iso: string, now: number): string {
  const [d, t] = whenDue(iso, now).split(", ");
  return t ? `${/^To/.test(d) ? d.toLowerCase() : d} at ${t}` : d;
}
