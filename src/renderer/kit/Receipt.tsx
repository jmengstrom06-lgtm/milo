// Where a study item is from: a small chip under the question, and the page itself with the fact marked. A page gives the
// answer away, so it opens only after the student answered. What stands on a page comes from other people: text, never markup.

import { useEffect, useRef, useState } from "react";
import { placeOf } from "../../main/quoteMatch";
import { fileLink } from "./examMapText";
import type { StudyItem, StudyPage, StudySet } from "./types";

const FIRST = "Answer first, then I show you the page";
const GONE = "That page isn't on this Mac any more.";
const USED = "These are the words I used:";
const GENERAL = "General, not from your class files";
const UNCHECKED = "Not double-checked";
const CHECKED = { math: "Worked out a second time by the calculator", source: "Read a second time against this page", second: "Answered a second time", none: "" };

/** `wait`: why the page doesn't open yet, when it isn't the answer he waits for (a test that is still going). */
export default function Receipt({ item, classId, answered, wait = FIRST, inGeneral }: { item: Pick<StudyItem, "src" | "checked">; classId?: string | null; answered?: boolean; wait?: string; /** the set says it already (SetLine) */ inGeneral?: boolean }) {
  const [open, setOpen] = useState(false);
  const [told, setTold] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const src = item.src ?? null;
  if (!item.checked || inGeneral) return null; // (no `checked`: a set from before receipts)
  const at = src ? src.label.lastIndexOf(",") : -1;
  const showing = open && !!answered;
  return (
    <div className="rc">
      <div className="rc-row">
        {src ? (
          <button
            ref={chip}
            type="button"
            className={`rc-chip ${showing ? "rc-chip--on" : ""}`}
            aria-expanded={showing}
            title={answered ? CHECKED[item.checked] || undefined : wait}
            onClick={() => (answered ? setOpen(!showing) : setTold(true))}
          >
            <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden>
              <path d="M3.5 1.8h6l3 3v9.4h-9zM9.3 1.8v3.2h3.2M5.8 8h4.4M5.8 10.8h4.4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
            {/* the file's name may be cut short, the page never */}
            <span className="rc-file" title={src.label}>{at > 0 ? src.label.slice(0, at) : src.label}</span>
            {at > 0 && <span className="rc-page">{src.label.slice(at)}</span>}
          </button>
        ) : (
          <span className="rc-quiet">{GENERAL}</span>
        )}
        {item.checked === "none" && <span className="rc-quiet" title="I couldn't run my second check on this one.">{UNCHECKED}</span>}
      </div>
      {told && !answered && <div className="rc-wait" role="status">{wait}</div>}
      {showing && src && (
        <Page
          src={src}
          classId={classId ?? null}
          onClose={() => {
            setOpen(false);
            chip.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}

/** A set where no item is from the class's files and all were checked the same way: said once, not under every question. */
export const allGeneral = (set: Pick<StudySet, "items">): boolean => set.items.length > 0 && set.items.every((x) => !!x.checked && !x.src && (x.checked === "none") === (set.items[0].checked === "none"));
/** What there is to say about the whole set, once. */
export function SetLine({ set, note = set.note }: { set: StudySet; note?: string }) {
  const general = allGeneral(set) ? `${GENERAL}.${set.items[0].checked === "none" ? ` ${UNCHECKED}.` : ""}` : "";
  if (!general && !note) return null;
  return (
    <div className="sd-note">
      {note && <div>{note}</div>}
      {general && <div>{general}</div>}
    </div>
  );
}

/** The page from this Mac's index. Gone (another Mac, the files turned off): the words kept in the item itself. */
function Page({ src, classId, onClose }: { src: NonNullable<StudyItem["src"]>; classId: string | null; onClose: () => void }) {
  const [got, setGot] = useState<{ page: Omit<StudyPage, "ok">; link: string | null; gone: boolean } | null>(null);
  useEffect(() => {
    let here = true;
    const kit = window.milo.kit;
    void Promise.all([classId ? kit.studyPiece(classId, src.piece).catch(() => null) : null, classId ? kit.studyMap(classId).catch(() => null) : null]).then(([page, map]) => {
      if (!here) return;
      if (page?.ok) setGot({ page, link: fileLink(page.url, (map?.ok && map.site) || localStorage.getItem("milo.portal") || ""), gone: false });
      else setGot({ page: { title: src.label, label: src.label, text: "", url: "" }, link: null, gone: true });
    });
    return () => {
      here = false;
    };
  }, [classId, src]);
  return got && <ReceiptPanel page={got.page} quote={src.quote} link={got.link} gone={got.gone} onClose={onClose} />;
}

/** The passage, with the fact marked and in sight. When the words are not on it (any more) the kept ones stand above it; no
 *  words at all: no one sentence settles the question, so nothing is marked. `link`: where the file opens (null: nowhere, so nothing is offered). */
export function ReceiptPanel({ page, quote, link, gone, onClose }: { page: Omit<StudyPage, "ok">; quote: string; link?: string | null; gone?: boolean; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const w = words.current;
    if (w && mark.current) w.scrollTop = Math.max(0, mark.current.offsetTop - (w.clientHeight - mark.current.offsetHeight) / 2);
    box.current?.scrollIntoView({ block: "nearest" });
  }, [page, quote]);
  useEffect(() => {
    // Esc closes the page, not the whole Study app behind it
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const at = placeOf(page.text, quote);
  const moved = !at && !!quote;
  return (
    <div className="rc-panel" ref={box} role="region" aria-label={`From ${page.label}`}>
      <div className="rc-head">
        {(gone || moved) && <span className="rc-title">{[gone && GONE, moved && USED].filter(Boolean).join(" ")}</span>}
        {page.url && link !== null && (
          <button type="button" className="rc-open" onClick={() => link && window.milo.openUrl(link)}>
            Open the file
          </button>
        )}
        <button type="button" className="rc-x" onClick={onClose} aria-label="Close the page" title="Close (Esc)">
          <svg viewBox="0 0 16 16" width="9" height="9" aria-hidden><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </div>
      {moved && <div className="rc-used">{quote}</div>}
      {page.text && <div className="rc-words" ref={words} tabIndex={0}>
        {at ? (
          <>
            {page.text.slice(0, at.from)}
            <mark ref={mark}>{page.text.slice(at.from, at.to)}</mark>
            {page.text.slice(at.to)}
          </>
        ) : (
          page.text
        )}
      </div>}
    </div>
  );
}
