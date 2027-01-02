import { useState } from "react";
import { paperJobOf, sizeLine } from "../main/monthWords";
import { openSpots, wordsWritten } from "../main/paperFormat";
import { ON_SCREEN } from "./onScreen";
import { useCopy } from "./useCopy";
import { useMonth } from "./useMonth";

// What Milo shows after working on the student's real writing: every edit (with undo), the sources he added,
// and a discussion post they can edit before anything is posted. Same look as the chat panel.

type Hover = (on: boolean) => void;

/** "Edit my paper": what changed, why, and undo for each (or all). */
export function EditsCard({ r, style, hover, onClose, onUndone }: { r: Extract<MiloEditResult, { ok: true }>; style: React.CSSProperties; hover: Hover; onClose: () => void; onUndone: (n: number) => void }) {
  const [gone, setGone] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(0);
  const undo = async (idx: number[]) => {
    setBusy(true);
    const res = await window.milo.paperUndo(r.docId, idx.map((i) => r.applied[i])).catch(() => ({ ok: false, undone: 0 }));
    setBusy(false);
    if (res.undone) {
      setGone((g) => new Set([...g, ...idx]));
      onUndone(res.undone);
    }
  };
  const left = r.applied.map((_, i) => i).filter((i) => !gone.has(i));
  const delta = r.wordsAfter - r.wordsBefore;
  return (
    <div className={ON_SCREEN.writing} style={style} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)} role="dialog" aria-label="Edits to your paper">
      <div className="wc__head">
        <div>
          <b>Changes to “{r.title}”</b>
          <small>
            {r.applied.length - gone.size} change{r.applied.length - gone.size === 1 ? "" : "s"} · {r.wordsBefore} → {r.wordsAfter} words{delta ? ` (${delta > 0 ? "+" : ""}${delta})` : ""}
            {r.rubric ? " · checked against your rubric" : ""}
          </small>
        </div>
        <button className="wc__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {r.summary && <p className="wc__sum">{r.summary}</p>}
      {(r.missing || r.cant) && <p className="wc__sum wc__warn">{r.missing ? `Not done yet: ${r.missing}` : ""}{r.missing && r.cant ? " " : ""}{r.cant ? `Can't do here: ${r.cant}` : ""}</p>}
      <ol className="wc__list">
        {r.applied.map((e, i) => (
          <li key={i} className={gone.has(i) ? "is-gone" : ""}>
            <button className="wc__row" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
              <span className={`wc__kind wc__kind--${e.kind ?? "clarity"}`}>{e.kind ?? "edit"}</span>
              <span className="wc__why">{gone.has(i) ? `Undone: ${e.why}` : e.why}</span>
            </button>
            {open === i && !gone.has(i) && (
              <div className="wc__diff">
                {e.op === "style" ? <ins>{`“${e.find.slice(0, 80)}” is now a ${(e.style ?? "").toLowerCase().replace("_", " ")}`}</ins> : <>
                  {e.find && <del>{e.find}</del>}
                  {e.replace && <ins style={{ whiteSpace: "pre-wrap" }}>{e.replace}</ins>}
                </>}
                <button disabled={busy} onClick={() => void undo([i])}>
                  Undo this one
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {r.notes.length > 0 && (
        <div className="wc__notes">
          <small>Only you can fix these</small>
          {r.notes.map((n, i) => (
            <p key={i}>• {n}</p>
          ))}
        </div>
      )}
      <div className="wc__foot">
        <button className="wc__ghost" disabled={busy || !left.length} onClick={() => void undo(left)}>
          Undo all
        </button>
        <button className="wc__go" onClick={onClose}>
          Keep it
        </button>
      </div>
    </div>
  );
}

/** "Find sources for my paper": what he added and where. */
export function SourcesCard({ r, style, hover, onClose }: { r: Extract<MiloCiteResult, { ok: true }>; style: React.CSSProperties; hover: Hover; onClose: () => void }) {
  return (
    <div className={ON_SCREEN.writing} style={style} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)} role="dialog" aria-label="Sources added">
      <div className="wc__head">
        <div>
          <b>{r.sources.length} real sources · {r.style}</b>
          <small>
            {r.placed} cited in your paper{r.addedList ? ` · ${r.style === "APA" ? "References" : "Works Cited"} added` : ""}
          </small>
        </div>
        <button className="wc__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <ol className="wc__list">
        {r.sources.map((s, i) => (
          <li key={i}>
            <a className="wc__src" href={s.url} target="_blank" rel="noreferrer" onClick={(e) => (e.preventDefault(), window.milo.openUrl(s.url))}>
              <b>{s.title}</b>
              <small>
                {[s.authors.slice(0, 2).join(", ") + (s.authors.length > 2 ? " et al." : ""), s.container || s.site, s.year ?? (s.date ?? "").slice(0, 4)].filter(Boolean).join(" · ")}
              </small>
              <em>{s.why}</em>
            </a>
          </li>
        ))}
      </ol>
      <div className="wc__foot">
        <span className="wc__fine">Every source is real: from a scholarly database or a page that loaded. Skim them before you submit.</span>
        <button className="wc__go" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

/** A discussion post (and replies) the student can edit. Nothing is posted until they press Post. */
export function DiscussionCard({
  r,
  style,
  hover,
  busy,
  onEdit,
  onChange,
  onPost,
  onClose,
}: {
  r: Extract<MiloDraftResult, { ok: true }>;
  style: React.CSSProperties;
  hover: Hover;
  busy: boolean;
  /** the student typed on the card: a spoken change starts from this */
  onEdit?: (d: MiloDraft) => void;
  onChange: (how: string, current: MiloDraft) => void;
  onPost: (d: MiloDraft) => void;
  onClose: () => void;
}) {
  const [d, keep] = useState<MiloDraft>(r.draft);
  const setD = (next: MiloDraft) => (keep(next), onEdit?.(next));
  const [sure, setSure] = useState(false);
  const n = wordsWritten(d.body); // (what stands in a spot is not written yet)
  const spots = openSpots(d);
  const wordsOk = !r.req.minWords || n >= r.req.minWords;
  const repliesOk = !r.req.replies || d.replies.filter((x) => x.body.trim()).length >= r.req.replies;
  const [said, copying] = useCopy();
  const copy = () => void copying(() => navigator.clipboard.writeText([d.body, ...d.replies.map((x) => `\n\nReply to ${x.to}:\n${x.body}`)].join("")));
  return (
    <div className={`${ON_SCREEN.writing} wc--tall`} style={style} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)} role="dialog" aria-label="Your discussion post">
      <div className="wc__head">
        <div>
          <b>
            {r.course}: {r.topic}
          </b>
          <small>
            {r.due ? `Due ${new Date(r.due).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · ` : ""}
            {r.voice ? "written in your voice (from your past posts)" : "draft"}
            {r.already ? " · you already posted here" : ""}
          </small>
        </div>
        <button className="wc__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="wc__checks">
        {!r.repliesOnly && (
          <span className={wordsOk ? "ok" : "no"}>
            {wordsOk ? "✓" : "!"} {n} words{r.req.minWords ? ` (needs ${r.req.minWords})` : ""}
          </span>
        )}
        {r.req.replies > 0 && (
          <span className={repliesOk ? "ok" : "no"}>
            {repliesOk ? "✓" : "!"} {d.replies.length} of {r.req.replies} replies
          </span>
        )}
        {spots > 0 && (
          <span className="no">
            ! {spots} spot{spots > 1 ? "s" : ""} to fill in
          </span>
        )}
        {d.checklist.slice(0, 3).map((c, i) => (
          <span key={i} className="ok" title={c}>
            ✓ {c.length > 38 ? c.slice(0, 36) + "…" : c}
          </span>
        ))}
      </div>
      {!r.repliesOnly && (
        <label className="wc__field">
          <small>Your post</small>
          <input value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} aria-label="Subject" />
          <textarea value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} rows={8} aria-label="Post" />
        </label>
      )}
      {d.replies.map((x, i) => (
        <label className="wc__field" key={i}>
          <small>
            Reply to {x.to}: <em>“{x.excerpt.slice(0, 90)}…”</em>
          </small>
          <textarea value={x.body} rows={4} onChange={(e) => setD({ ...d, replies: d.replies.map((y, k) => (k === i ? { ...y, body: e.target.value } : y)) })} aria-label={`Reply to ${x.to}`} />
        </label>
      ))}
      <div className="wc__tweak">
        {["Shorter", "More casual", "More detail", "Rewrite it"].map((t) => (
          <button key={t} disabled={busy} onClick={() => onChange(t, d)}>
            {t}
          </button>
        ))}
        <button onClick={copy} aria-live="polite">{said || "Copy"}</button>
      </div>
      <div className="wc__foot">
        <a className="wc__fine" href={r.url} onClick={(e) => (e.preventDefault(), window.milo.openUrl(r.url))}>
          Open the discussion
        </a>
        <button
          className="wc__go"
          disabled={busy || !(r.repliesOnly ? d.replies.some((x) => x.body.trim()) : d.body.trim())}
          onClick={() => {
            if (!sure) return setSure(true);
            onPost(d);
          }}
        >
          {sure ? (r.repliesOnly ? `Yes, post ${d.replies.length} repl${d.replies.length > 1 ? "ies" : "y"}` : `Yes, post${d.replies.length ? ` + ${d.replies.length} repl${d.replies.length > 1 ? "ies" : "y"}` : ""}`) : "Post to D2L"}
        </button>
      </div>
    </div>
  );
}

/** "Ask anything about my classes": Milo's answer, the D2L facts behind it, and a link to the page. */
export function ClassesCard({ r, style, hover, onClose }: { r: Extract<MiloClassesResult, { ok: true }>; style: React.CSSProperties; hover: Hover; onClose: () => void }) {
  return (
    <div className={ON_SCREEN.writing} style={style} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)} role="dialog" aria-label="Your classes">
      <div className="wc__head">
        <div>
          <b>{r.course || "Your classes"}</b>
          <small>from D2L, just now</small>
        </div>
        <button className="wc__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <p className="wc__sum">{r.answer}</p>
      {r.rows.length > 0 && (
        <ul className="wc__list">
          {r.rows.map((x, i) => (
            <li key={i} className="cc__row">
              <div className="cc__line">
                <span className="cc__label">{x.label}</span>
                <span className="cc__value">{x.value}</span>
              </div>
              {x.note && <small className="cc__note">{x.note}</small>}
            </li>
          ))}
        </ul>
      )}
      {r.url && (
        <div className="wc__foot">
          <a className="wc__fine" href={r.url} onClick={(e) => (e.preventDefault(), window.milo.openUrl(r.url!))}>
            Open it in D2L
          </a>
        </div>
      )}
    </div>
  );
}

/** Before Milo writes an assignment: what it requires (from the instructions + syllabus), the choices it leaves
 *  to the student, and what only they know (their real experiences). Blank answers = marked spots, never made up. */
export function QuestionsCard({
  name,
  spec,
  style,
  hover,
  onWrite,
  onClose,
}: {
  name: string;
  spec: MiloSpec;
  style: React.CSSProperties;
  hover: Hover;
  onWrite: (answers: Record<string, string | string[]>) => void;
  onClose: () => void;
}) {
  const [a, setA] = useState<Record<string, string | string[]>>({});
  const toggle = (id: string, opt: string, max: number) =>
    setA((x) => {
      const cur = (x[id] as string[] | undefined) ?? [];
      const next = cur.includes(opt) ? cur.filter((o) => o !== opt) : cur.length < max ? [...cur, opt] : cur;
      return { ...x, [id]: next };
    });
  const big = paperJobOf(spec.totalWords), size = sizeLine(useMonth(), big.kind, big.pages);
  const answered = spec.questions.filter((q) => String(a[q.id] ?? "").trim()).length;
  return (
    <div className={`${ON_SCREEN.writing} wc--tall`} style={style} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)} role="dialog" aria-label={`Before I write ${name}`}>
      <div className="wc__head">
        <div>
          <b>{name}</b>
          <small>
            {spec.parts.length} parts · about {spec.totalWords.toLocaleString()} words{spec.minSources ? ` · ${spec.minSources}+ ${spec.scholarly ? "peer-reviewed " : ""}sources` : ""}
            {spec.usedSyllabus ? " · from your syllabus" : ""}
          </small>
        </div>
        <button className="wc__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {spec.aiPolicy && <div className="wc__notes"><small>Your syllabus on AI: “{spec.aiPolicy.slice(0, 220)}”</small></div>}
      <div className="qc__body">
        <details className="qc__req">
          <summary>What it requires ({spec.checks.length})</summary>
          <ul>{spec.checks.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </details>
        {spec.choices.map((c) => (
          <div className="qc__q" key={c.id}>
            <b>{c.question}</b>
            <small>Pick {c.pick}, or leave it and I'll choose</small>
            <div className="qc__opts">
              {c.options.map((o) => {
                const on = ((a[c.id] as string[] | undefined) ?? []).includes(o);
                return (
                  <button key={o} className={`qc__opt ${on ? "is-on" : ""}`} onClick={() => toggle(c.id, o, c.pick)}>
                    {o}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {spec.questions.map((q) => (
          <label className="qc__q" key={q.id}>
            <b>{q.question}</b>
            <small>{q.hint}</small>
            <textarea rows={3} value={String(a[q.id] ?? "")} onChange={(e) => setA((x) => ({ ...x, [q.id]: e.target.value }))} placeholder="Your real experience, in your own words" />
          </label>
        ))}
      </div>
      <div className="wc__foot">
        <small className="wc__fine">{spec.questions.length ? (answered < spec.questions.length ? "Blank ones become marked spots for you. I never make up your experiences." : "All set.") : ""}{size && <span>{size}</span>}</small>
        <button className="wc__go" onClick={() => onWrite(a)}>
          Write it
        </button>
      </div>
    </div>
  );
}

export type Work = {
  phase: "reading" | "form" | "writing" | "done" | "cant";
  name: string;
  course: string;
  run: number;
  text: string;
  spec?: MiloSpec;
  parts?: MiloPartStatus[];
  url?: string;
  checks?: { ok: boolean; label: string }[];
  ok?: boolean;
};
const PART_ICON: Record<MiloPartStatus["status"], string> = { waiting: "○", sources: "◔", writing: "◑", done: "✓", short: "!", failed: "✕" };
/** Do it for me, step by step where the student can see it: reading, their input, each part, the check. */
export function WorkPanel({
  w,
  style,
  hover,
  onHelp,
  onTeach,
  onRetry,
  onClose,
}: {
  w: Work;
  style: React.CSSProperties;
  hover: Hover;
  onHelp: () => void;
  onTeach: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const steps: { label: string; state: "done" | "now" | "todo" }[] = [
    { label: "Read the assignment and syllabus", state: w.phase === "reading" ? "now" : "done" },
    { label: "Your input", state: w.phase === "reading" ? "todo" : w.phase === "form" ? "now" : "done" },
    { label: "Write every part", state: w.phase === "writing" ? "now" : w.phase === "done" ? "done" : "todo" },
    { label: "Check it against the requirements", state: w.phase === "done" ? "done" : "todo" },
  ];
  const doneParts = (w.parts ?? []).filter((p) => p.status === "done" || p.status === "short").length;
  return (
    <div className={`${ON_SCREEN.writing} wc--tall`} style={style} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)} role="dialog" aria-label={`Working on ${w.name}`}>
      <div className="wc__head">
        <div>
          <b>{w.name}</b>
          <small>{w.course}{w.spec ? ` · ${w.spec.parts.length} parts · about ${w.spec.totalWords.toLocaleString()} words` : ""}</small>
        </div>
        <button className="wc__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {w.phase !== "cant" && (
        <ol className="wp__steps">
          {steps.map((s) => (
            <li key={s.label} className={`wp__step is-${s.state}`}>
              <span>{s.state === "done" ? "✓" : s.state === "now" ? "●" : "○"}</span> {s.label}
            </li>
          ))}
        </ol>
      )}
      <p className="wc__sum">{w.text}</p>
      {w.parts && w.parts.length > 0 && (
        <ul className="wc__list">
          {w.parts.map((p, i) => (
            <li key={i} className={`wp__part is-${p.status}`}>
              <span className="wp__icon">{PART_ICON[p.status]}</span>
              <span className="wp__name">{p.heading}</span>
              <span className="wp__words">{p.words ? `${p.words.toLocaleString()} / ${p.target.toLocaleString()}` : p.status === "sources" ? "research" : p.status === "writing" ? "writing…" : ""}</span>
            </li>
          ))}
        </ul>
      )}
      {w.phase === "writing" && w.parts && <div className="wp__bar"><i style={{ width: `${Math.round((100 * doneParts) / Math.max(1, w.parts.length))}%` }} /></div>}
      {w.checks && (
        <div className="wc__checks">
          {w.checks.map((c, i) => (
            <span key={i} className={c.ok ? "ok" : "no"}>
              {c.ok ? "✓" : "!"} {c.label}
            </span>
          ))}
        </div>
      )}
      <div className="wc__foot">
        {w.phase === "cant" ? (
          <>
            <button className="wc__ghost" onClick={onTeach}>Teach me first</button>
            <button className="wc__go" onClick={onHelp}>Help me do it</button>
          </>
        ) : w.phase === "done" ? (
          <>
            {!w.ok ? <button className="wc__ghost" onClick={onRetry}>Write it again</button> : <span />}
            {w.url && (
              <button className="wc__go" onClick={() => window.milo.openUrl(w.url!)}>
                Open the doc
              </button>
            )}
          </>
        ) : (
          <>
            <small className="wc__fine">{w.phase === "writing" ? `${doneParts} of ${w.parts?.length ?? 0} parts` : "Working…"}</small>
            {w.phase === "writing" && w.url && (
              <button className="wc__ghost" onClick={() => window.milo.openUrl(w.url!)}>
                Watch it write
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
