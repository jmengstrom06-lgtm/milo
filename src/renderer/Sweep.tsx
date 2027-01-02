import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { COULD_NOT } from "../main/noAnswer";
import MathText from "./MathText";
import { startScreenFeed } from "./screenFeed";
import { tagSpot } from "./tagPlace";
import { useCopy } from "./useCopy";
import { boxNow, watchTags, windowNow, type TagView } from "./tagWatch"; // (the lesson's BoxFollower and FeedFollower, on a region of their own)

export type SweepState = {
  items: SweepItem[];
  index: number; // current question (-1 while scanning)
  status: "scanning" | "working" | "scrolling" | "done" | "stopped" | "error";
  results: { label: string; answer: string; filled: boolean }[];
  message?: string;
  fill?: boolean; // typing answers in (true) or just showing them (false)
  left?: number; // of the lines on the card, how many have no answer yet
  live?: boolean; // showing answers: the card is up from the first one on, and grows
  line?: string; // what he is doing right now ("Reading page 3")
  window?: MiloBox; // the page's window: tags stay inside it
  card?: MiloBox; // where the card stands: chosen once, clear of the questions on the screen
};

const busy = (s: SweepState) => s.status === "scanning" || s.status === "working" || s.status === "scrolling";
const answers = (n: number) => `${n} answer${n === 1 ? "" : "s"}`;

/** Top-center progress bar: what Milo is doing and how far along he is. */
export function SweepHUD({ s, onStop, hover, onFill }: { s: SweepState; onStop: () => void; hover: (on: boolean) => void; onFill?: (fill: boolean) => void }) {
  const total = s.live ? 0 : s.results.length + (s.status === "working" ? s.items.length - s.index : 0);
  const doneCount = s.results.length;
  const cur = s.items[s.index];
  const label =
    s.status === "scanning"
      ? s.line ?? "Reading the page"
      : s.status === "scrolling"
        ? s.fill ? "Scrolling for more questions" : "Looking further down"
        : s.status === "working" && cur
          ? `Question ${cur.label}`
          : s.status === "done"
            ? "Worksheet complete"
            : s.status === "stopped"
              ? "Stopped"
              : s.message ?? "Something went wrong";
  return (
    <div className="hud" onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
      <span className={`hud-orb ${s.status === "done" ? "hud-orb--done" : s.status === "error" ? "hud-orb--err" : ""}`} />
      <div className="hud-text">
        <div className="hud-kicker">Worksheet{total > 0 ? ` · ${Math.min(doneCount + (s.status === "working" ? 1 : 0), total)} of ${total}` : s.live && doneCount > 0 ? ` · ${answers(doneCount - (s.left ?? 0))}` : ""}</div>
        <div className="hud-label">{label}</div>
      </div>
      {total > 0 && (
        <div className="hud-segs">
          {Array.from({ length: total }).map((_, i) => (
            <span key={i} className={i < doneCount ? "seg--done" : i === doneCount && s.status === "working" ? "seg--now" : ""} />
          ))}
        </div>
      )}
      {onFill && busy(s) && !s.live && (
        <button className="hud-stop hud-mode" title={s.fill ? "I'll show each answer and you type it" : "I'll type the answers in for you"} onClick={() => onFill(!s.fill)}>
          {s.fill ? "Just show me" : "Fill it in"}
        </button>
      )}
      {busy(s) && (
        <button className={`hud-stop ${s.live ? "hud-stop--end" : ""}`} onClick={onStop}>
          Stop
        </button>
      )}
    </div>
  );
}

/** The work for the current question, shown right next to it. */
export function WorkCard({ item, style }: { item: SweepItem; style: React.CSSProperties }) {
  return (
    <div className="workcard" style={style}>
      <div className="workcard-k">Question {item.label}</div>
      {item.work && <MathText className="workcard-work" text={item.work} />}
      <div className="workcard-ans">
        <span>Answer</span>
        <MathText text={item.answer} />
      </div>
    </div>
  );
}

// ---- the tags beside the questions ----
/** Small check (filled in) or answer tag (no field to type into). A long answer never goes on top of the page (it covered
 *  the next questions): a small tag, the full text is on the card. */
function TagFace({ item, filled }: { item: SweepItem; filled: boolean }) {
  if (filled) return <>✓</>;
  return item.answer.length <= 18 ? <MathText text={item.answer} /> : <>#{item.label} · on the card</>;
}
/** One tag: measured first, then put where tagSpot says, or nowhere. */
function Tag({ item, filled, box, win, others, onUp }: { item: SweepItem; filled: boolean; box: MiloBox; win: MiloBox; others: MiloBox[]; onUp: (label: string, at: MiloBox | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const width = ref.current?.offsetWidth ?? 0, height = ref.current?.offsetHeight ?? 0;
    setSize((z) => (z && z.width === width && z.height === height ? z : { width, height }));
  });
  const spot = size && tagSpot(box, size, win, others), left = spot?.left, top = spot?.top;
  useEffect(() => {
    onUp(item.label, size && left !== undefined && top !== undefined ? { x: left, y: top, ...size } : null);
    return () => onUp(item.label, null);
  }, [item.label, size, left, top, onUp]);
  const kind = filled ? "pin--check" : item.answer.length <= 18 ? "pin--ans" : "pin--tag";
  return (
    <div ref={ref} className={`pin ${kind}`} style={spot ?? { left: 0, top: 0, visibility: "hidden" }} title={filled ? `Filled in: ${item.answer}` : undefined}>
      <TagFace item={item} filled={filled} />
    </div>
  );
}
/** The tags of the questions on this screen (`items`, with their boxes when the AI read them). They are up only while the
 *  page stands still and their question is there. `show`: which of them have their answer by now. */
export function AnswerTags({ items, show, win, avoid = [], onUp, onView }: { items: SweepItem[]; show: (it: SweepItem) => { filled: boolean } | null; win?: MiloBox; /** no tag goes under these (the card) */ avoid?: MiloBox[]; /** the tags that are up, and where */ onUp?: (tags: Map<string, MiloBox>) => void; onView?: (v: TagView | null) => void }) {
  const [view, setView] = useState<TagView | null>(null);
  const report = useRef({ onUp, onView });
  report.current = { onUp, onView };
  const up = useRef(new Map<string, MiloBox>());
  const setUp = useRef((label: string, at: MiloBox | null) => {
    if (!at && !up.current.has(label)) return;
    at ? up.current.set(label, at) : up.current.delete(label);
    report.current.onUp?.(new Map(up.current));
  });
  useEffect(() => {
    if (!items.length) return;
    const stop = watchTags(items.map((it) => it.box), {
      set: (boxes) => window.milo.tagsSet(boxes),
      check: () => window.milo.regionCheck("tags").catch(() => null),
      clear: () => void window.milo.tagsSet([]),
      feed: async () => {
        const src = await window.milo.feedSource?.();
        const feed = src && (await startScreenFeed(src)), z = feed?.size();
        if (!src || !feed) return null;
        if (!z) return feed.stop(), null;
        return { feed, map: { k: z.w / src.ptWidth, offX: src.offX, offY: src.offY } };
      },
      show: (v) => (setView(v), report.current.onView?.(v)),
      log: (ev, d) => window.milo.log("app", ev, d),
    });
    const unpause = window.milo.pause.onChange((p) => void (p.on && stop()));
    return () => (stop(), unpause());
  }, [items]);
  if (!view) return null;
  const boxes = items.map((it, i) => boxNow(it.box, i, view));
  const frame = windowNow(win ?? { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, view);
  return (
    <>
      {items.map((it, i) => {
        const r = it.answer === COULD_NOT ? null : show(it), box = boxes[i];
        return r && box ? <Tag key={`${it.label}-${i}`} item={it} filled={r.filled} box={box} win={frame} others={[...avoid, ...boxes.filter((b, k): b is MiloBox => !!b && k !== i)]} onUp={setUp.current} /> : null;
      })}
    </>
  );
}

/** The card with the answers: while he works (it grows, and can be copied), and at the end what got done. */
export function SweepSummary({ s, style, onClose, hover, tags = [], onPlace }: { s: SweepState; /** where it is on the screen */ onPlace?: (at: MiloBox | null) => void; style: React.CSSProperties; onClose: () => void; hover: (on: boolean) => void; /** labels whose tag is up beside the question now */ tags?: string[] }) {
  const filled = s.results.filter((r) => r.filled).length, rest = s.results.length - filled, working = busy(s);
  const got = s.results.filter((r) => r.answer !== COULD_NOT).length; // (counted as an answer only when it is one)
  const [said, copying] = useCopy();
  const copyAll = () => void copying(() => window.milo.copy(s.results.map((r) => `${r.label}. ${r.answer}`).join("\n")));
  const ref = useRef<HTMLDivElement>(null), place = useRef(onPlace);
  place.current = onPlace;
  useLayoutEffect(() => {
    const b = ref.current?.getBoundingClientRect();
    place.current?.(b ? { x: b.left, y: b.top, width: b.width, height: b.height } : null);
    return () => place.current?.(null);
  }, [s.results.length, s.status, s.left, style.left, style.top]);
  return (
    <div ref={ref} className="rp rp--compact sweep-sum" style={style} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
      <div className="rp-inner">
        <div className="rp-head">
          <span className={`rp-orb ${working ? "rp-orb--on" : ""}`} />
          <div className="rp-title">
            <div className="rp-kicker">{working ? s.line ?? "Reading the page" : s.status === "done" ? "Worksheet complete" : "Stopped"}</div>
            <div className="rp-q">
              {working
                ? s.left === undefined ? `Working on it · ${answers(got)} so far` : `${s.results.length - s.left} of ${s.results.length} answered`
                : filled
                  ? `${s.results.length} questions · ${filled} filled in${rest > 0 ? ` · ${rest} on this card` : ""}`
                  : `${answers(got)}, ready to copy`}
            </div>
          </div>
          <div className="rp-tools">
            <button className="rp-icon" onClick={onClose} title={working ? "Stop and close" : "Close"}>
              <svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            </button>
          </div>
        </div>
        <div className="rp-body">
          <div className="sum-list">
            {s.results.map((r) => {
              const tag = r.filled ? "Filled in" : tags.includes(r.label) ? "On the page" : "";
              return (
                <div key={r.label} className="sum-row">
                  <span className="sum-label">{r.label}</span>
                  <MathText className="sum-ans" text={r.answer} />
                  {tag && <span className={`sum-tag ${r.filled ? "sum-tag--ok" : ""}`}>{tag}</span>}
                </div>
              );
            })}
          </div>
        </div>
        <div className="sum-foot rp-page__actions">
          <button onClick={copyAll} aria-live="polite">{said || "Copy all answers"}</button>
        </div>
      </div>
    </div>
  );
}
