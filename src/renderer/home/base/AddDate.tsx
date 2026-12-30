// "+ Add a date": something due that the school doesn't list, or for a student with no school connected. A title, a class, a day
// and a time if there is one. The same small form changes one they typed. It is in their account, so it is on the phone too.
import { useState, type ReactNode } from "react";
import type { DueSaid } from "../../../main/dueStore";
import { kindOfTitle, momentOf, type Due } from "./dueList";
import { Icon } from "./Shell";

const pad = (n: number) => String(n).padStart(2, "0"), dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const NOT_SAVED = "I couldn't save that on this Mac. Try again.";
type Bridge = Pick<Window["milo"], "due">;
type Props = { M: Bridge; classes: { id: string; name: string }[]; classId?: string | null; /** the one to change */ was?: Due; onSaid: (s: DueSaid) => void; onDone: () => void };
export default function DateForm({ M, classes, classId, was, onSaid, onDone }: Props) {
  const at = was?.due_iso ? new Date(was.due_iso) : null;
  const [title, setTitle] = useState(was?.title ?? ""), [cls, setCls] = useState(was ? was.classId ?? "" : classId ?? ""), [day, setDay] = useState(at ? dayOf(at) : ""), [time, setTime] = useState(at && !was?.allDay ? `${pad(at.getHours())}:${pad(at.getMinutes())}` : "");
  const [say, setSay] = useState(""), [busy, setBusy] = useState(false);
  const save = async () => {
    const when = momentOf(day, time), t = title.trim();
    if (!t) return setSay("What's due?");
    if (!when) return setSay("Which day is it due?");
    setBusy(true);
    const typed = { title: t, classId: cls || null, ...when, kind: kindOfTitle(t) };
    const r = await M.due.do(was?.key ? { do: "edit", id: was.key, typed } : { do: "add", typed }).catch(() => null);
    setBusy(false);
    if (!r?.ok) return setSay(NOT_SAVED);
    onSaid(r.said);
    onDone();
  };
  return (
    <form className="bw-form" aria-label={was ? "Change this date" : "Add a date"} onSubmit={(e) => (e.preventDefault(), void save())} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onDone())}>
      <label><span>What's due</span><input autoFocus value={title} maxLength={200} placeholder="Essay draft" onChange={(e) => setTitle(e.target.value)} /></label>
      <label><span>Class</span><select value={cls} onChange={(e) => setCls(e.target.value)}><option value="">No class</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label><span>Day</span><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
      <label><span>Time, if you know it</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
      <div>
        <button className="bx-go" type="submit" disabled={busy}>{was ? "Save" : "Add"}</button>
        <button className="bx-quiet" type="button" onClick={onDone}>Cancel</button>
        {say && <span role="alert">{say}</span>}
      </div>
    </form>
  );
}
/** The button, and the form in its place while it is open. */
export function AddDate(p: Omit<Props, "onDone" | "was"> & { className?: string }) {
  const [open, setOpen] = useState(false);
  return open ? <DateForm {...p} onDone={() => setOpen(false)} /> : <button className={p.className ?? "bw-add"} onClick={() => setOpen(true)}><Icon k="plus" size={15} w={2} /> Add a date</button>;
}
/** Under the ways to start something: tick it off; change or delete one they typed. */
export function DueMore({ M, d, classes, onSaid, onDone, children }: { M: Bridge; d: Due; classes: { id: string; name: string }[]; onSaid: (s: DueSaid) => void; onDone: () => void; children: ReactNode }) {
  const [edit, setEdit] = useState(false), [say, setSay] = useState("");
  const go = async (a: Parameters<Bridge["due"]["do"]>[0]) => {
    const r = await M.due.do(a).catch(() => null);
    if (!r?.ok) return setSay(NOT_SAVED);
    onSaid(r.said);
    onDone();
  };
  if (edit) return <DateForm M={M} classes={classes} was={d} onSaid={onSaid} onDone={() => (setEdit(false), onDone())} />;
  return (
    <>
      {children}
      {d.key && (
        <div className="bw-more">
          <button onClick={() => void go({ do: "tick", key: d.key!, done: true })}><Icon k="check" size={14} w={2.2} /> I did this</button>
          {d.typed && <button onClick={() => setEdit(true)}>Edit</button>}
          {d.typed && <button onClick={() => void go({ do: "drop", id: d.key! })}>Delete</button>}
          {say && <span role="alert">{say}</span>}
        </div>
      )}
    </>
  );
}
