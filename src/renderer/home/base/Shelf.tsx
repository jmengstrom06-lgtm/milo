// The one list of everything he made, with its filters. The class page shows a class's part of it, the Library all of it.
import { Fragment, useState, type ReactNode } from "react";
import { KINDS, type Kind, type Row } from "./madeList";
import { Icon } from "./Shell";

export const ICON: Record<Kind, string> = { chat: "talk", note: "page", cards: "cards", homework: "done", paper: "page", slides: "present", picture: "image", table: "grid", screen: "room" };
export const day = (t: number, now = Date.now()) => {
  const d = (x: number) => new Date(x).toDateString();
  return d(t) === d(now) ? "Today" : d(t) === d(now - 86400e3) ? "Yesterday" : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};
/** "Today", "Yesterday", "Last 7 days", "Last 30 days", then the month. (pure) */
export function dayGroup(t: number, now: number): string {
  const start = new Date(new Date(now).toDateString()).getTime(), yesterday = new Date(start - 12 * 3600e3).toDateString();
  if (t >= start) return "Today";
  if (new Date(t).toDateString() === yesterday) return "Yesterday";
  if (t >= start - 7 * 86400e3) return "Last 7 days";
  if (t >= start - 30 * 86400e3) return "Last 30 days";
  return t > 0 ? new Date(t).toLocaleDateString("en-US", { month: "long", year: "numeric" }) : "Earlier";
}
const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const Tile = ({ k }: { k: string }) => <span className="bs-tile" aria-hidden="true"><Icon k={k} size={17} /></span>;
export default function ShelfList({ rows, nameOf, onOpen, first = 12, hits, empty, byDay, more }: { rows: Row[]; /** the class of a row, or none where every row is of one class */ nameOf?: (id: string | null) => string; onOpen: (r: Row) => void; /** how many before "Show all" */ first?: number; /** the words around what a search matched, by row */ hits?: ReadonlyMap<string, { before: string; hit: string; after: string }>; empty: string; /** under Today, Yesterday and so on */ byDay?: boolean; /** where the rest is, when it isn't opened right here */ more?: ReactNode }) {
  const [only, setOnly] = useState<Kind | null>(null), [all, setAll] = useState(false), now = Date.now();
  const there = KINDS.filter(([k]) => rows.some((r) => r.kind === k)), at = only && there.some(([k]) => k === only) ? only : null;
  const list = at ? rows.filter((r) => r.kind === at) : rows, shown = all ? list : list.slice(0, first);
  let last = "";
  return (
    <section className="bs" aria-label="Everything">
      {there.length > 1 && (
        <div className="bs-kinds" role="group" aria-label="Show">
          <button aria-pressed={!at} onClick={() => setOnly(null)}>Everything<i>{rows.length}</i></button>
          {there.map(([k, name]) => <button key={k} aria-pressed={at === k} onClick={() => (setOnly(k), setAll(false))}>{name}<i>{rows.filter((r) => r.kind === k).length}</i></button>)}
        </div>
      )}
      {shown.map((r) => {
        const h = hits?.get(r.id), g = byDay ? dayGroup(r.at, now) : "", head = g !== last ? g : "";
        last = g;
        return (
          <Fragment key={r.key}>
            {head && <h2 className="bs-day">{head}</h2>}
            <button className="bs-row" data-class={nameOf ? "" : undefined} onClick={() => onOpen(r)}>
              <Tile k={ICON[r.kind]} />
              <b>{r.title.trim() || "Untitled"}{h && (h.before || h.hit) ? <small>{h.before}<mark>{h.hit}</mark>{h.after}</small> : null}</b>
              <span>{r.what}</span>
              {nameOf && <i>{nameOf(r.classId) || r.course}</i>}
              <em>{g === "Today" || g === "Yesterday" || (!byDay && dayGroup(r.at, now) === "Today") ? clock(r.at) : day(r.at)}</em>
            </button>
          </Fragment>
        );
      })}
      {list.length > first && ((!at && more) || <button className="bx-more" onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${list.length}`}</button>)}
      {!rows.length && <p className="bs-none">{empty}</p>}
    </section>
  );
}
