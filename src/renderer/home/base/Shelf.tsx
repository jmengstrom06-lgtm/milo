// The one list of everything he made, with its filters. The class page shows a class's part of it, the Library all of it.
import { useState } from "react";
import { KINDS, type Kind, type Row } from "./madeList";
import { Icon } from "./Shell";

const ICON: Record<Kind, string> = { chat: "talk", note: "page", cards: "cards", homework: "done", paper: "page", picture: "image", table: "grid", screen: "screen" };
export const day = (t: number, now = Date.now()) => {
  const d = (x: number) => new Date(x).toDateString();
  return d(t) === d(now) ? "Today" : d(t) === d(now - 86400e3) ? "Yesterday" : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};
export default function ShelfList({ rows, nameOf, onOpen, first = 12, hits, empty, children }: { rows: Row[]; /** the class of a row, or "" where every row is of one class */ nameOf?: (id: string | null) => string; onOpen: (r: Row) => void; /** how many before "Show all" */ first?: number; /** the words around what a search matched, by row */ hits?: ReadonlyMap<string, { before: string; hit: string; after: string }>; empty: string; /** beside the filters */ children?: React.ReactNode }) {
  const [only, setOnly] = useState<Kind | null>(null), [all, setAll] = useState(false);
  const there = KINDS.filter(([k]) => rows.some((r) => r.kind === k)), at = only && there.some(([k]) => k === only) ? only : null;
  const list = at ? rows.filter((r) => r.kind === at) : rows, shown = all ? list : list.slice(0, first);
  return (
    <section className="bs" aria-label="Everything">
      <div className="bs-top">
        {there.length > 1 && (
          <div className="bs-kinds" role="group" aria-label="Show">
            <button aria-pressed={!at} onClick={() => setOnly(null)}>Everything</button>
            {there.map(([k, name]) => <button key={k} aria-pressed={at === k} onClick={() => (setOnly(k), setAll(false))}>{name}</button>)}
          </div>
        )}
        <span className="bx-flex" />
        {children}
      </div>
      {shown.map((r) => {
        const h = hits?.get(r.id);
        return (
          <button key={r.key} className="bs-row" data-class={nameOf ? "" : undefined} onClick={() => onOpen(r)}>
            <Icon k={ICON[r.kind]} size={17} />
            <b>{r.title.trim() || "Untitled"}</b>
            <span>{h && (h.before || h.hit) ? <>{h.before}<mark>{h.hit}</mark>{h.after}</> : r.what}</span>
            {nameOf && <i>{nameOf(r.classId) || r.course}</i>}
            <em>{day(r.at)}</em>
          </button>
        );
      })}
      {list.length > first && <button className="bx-more" onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${list.length}`}</button>}
      {!rows.length && <p className="bs-none">{empty}</p>}
    </section>
  );
}
