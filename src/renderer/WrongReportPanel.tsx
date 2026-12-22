// "Milo got this wrong": one tap on a reply (or "that's wrong" out loud). Shows exactly what will be sent (the flagged
// exchange, already masked), an optional one-line "what should it have been?", and the one-time consent the first
// time. Also the student's own list of reports, where each one can be deleted.
import { useEffect, useMemo, useState } from "react";
import { CONSENT_TEXT, PREVIEW_NOTE, previewReport } from "../main/wrongReport";

export type WrongExchange = { student: string; milo: string; feature?: string; askedAt?: number | null; answeredAt?: number | null };

type View = "report" | "consent" | "list";
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }) : "unknown");

export default function WrongReportPanel({
  style,
  hover,
  onClose,
  onSay,
  exchange,
  correction: startCorrection,
  startOn,
}: {
  style: React.CSSProperties;
  hover: (on: boolean) => void;
  onClose: () => void;
  onSay: (t: string) => void;
  exchange: WrongExchange | null;
  correction?: string;
  startOn?: "list";
}) {
  const [view, setView] = useState<View>(startOn === "list" || !exchange ? "list" : "report");
  const [correction, setCorrection] = useState(startCorrection ?? "");
  const [consented, setConsented] = useState<boolean | null>(null);
  const [version, setVersion] = useState("");
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<MiloWrongSent[] | null>(null);
  const [listNote, setListNote] = useState("");

  useEffect(() => {
    void window.milo.wrongReport.consent().then((c) => {
      setConsented(c.consented);
      setVersion(c.version || "");
    });
  }, []);
  useEffect(() => {
    if (view !== "list") return;
    setList(null);
    void window.milo.wrongReport.list().then((r) => {
      setList(r.reports);
      setListNote(r.ok ? "" : r.text ?? "");
    });
  }, [view]);

  // exactly what goes, every field, uncut: same masking and trimming as the real send (main adds nothing else)
  const shown = useMemo(() => (exchange ? previewReport({ ...exchange, correction }, version) : null), [exchange, correction, version]);

  const send = async () => {
    if (!exchange || busy) return;
    if (!consented) return setView("consent");
    setBusy(true);
    const r = await window.milo.wrongReport.send({ ...exchange, correction });
    setBusy(false);
    if (r.needConsent) return setView("consent");
    onSay(r.text);
    if (r.ok) onClose();
  };
  const agree = async () => {
    const c = await window.milo.wrongReport.consent(true);
    setConsented(c.consented);
    setView("report");
    if (c.consented && exchange) {
      setBusy(true);
      const r = await window.milo.wrongReport.send({ ...exchange, correction });
      setBusy(false);
      onSay(r.text);
      if (r.ok) onClose();
    }
  };
  const remove = async (id: string) => {
    const r = await window.milo.wrongReport.remove(id);
    if (r.ok) setList((l) => (l ? l.filter((x) => x.id !== id) : l));
    else setListNote(r.text);
  };

  return (
    <div className="jb fb wr" style={style} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
      <div className="jb-head">
        <div className="jb-kicker">{view === "list" ? "Your reports" : "Milo got this wrong"}</div>
        <button className="gp-x" onClick={onClose} title="Close">
          ×
        </button>
      </div>

      {view === "consent" && (
        <div className="wr-consent">
          {CONSENT_TEXT.map((line, i) => (
            <p key={i} className={i === 0 ? "wr-consent__ask" : undefined}>
              {line}
            </p>
          ))}
          <div className="jb-actions">
            <button className="kit-btn kit-btn--sm kit-btn--primary" disabled={busy} onClick={() => void agree()}>
              Yes, send it
            </button>
            <button className="kit-btn kit-btn--sm" onClick={onClose}>
              Not now
            </button>
          </div>
        </div>
      )}

      {view === "report" && exchange && (
        <>
          <div className="wr-snip" aria-label="Exactly what will be sent" tabIndex={0}>
            <div>
              <b>You</b> {shown?.student_text || "(nothing)"}
            </div>
            <div>
              <b>Milo</b> {shown?.milo_text ?? ""}
            </div>
            <div>
              <b>Your note</b> {shown?.correction ?? "(none)"}
            </div>
            <div className="wr-snip__meta">
              <b>Also</b> app {shown?.app_version ?? ""}, feature {shown?.feature ?? ""}, asked {when(shown?.asked_at)}, answered {when(shown?.answered_at)}, duplicate key {shown?.fingerprint ?? ""}, hidden items {shown?.redactions ?? 0}
            </div>
          </div>
          <input
            className="fb-text wr-fix"
            autoFocus
            maxLength={300}
            placeholder="What should it have been? (optional)"
            value={correction}
            onChange={(e) => setCorrection(e.target.value.replace(/[\r\n]+/g, " "))}
            onKeyDown={(e) => {
              if (e.key === "Enter") void send();
            }}
          />
          <div className="fb-note">
            {PREVIEW_NOTE}
            {shown && shown.redactions ? ` Milo hid ${shown.redactions} thing${shown.redactions === 1 ? "" : "s"} above.` : ""}
          </div>
          <div className="jb-actions">
            <button className="kit-btn kit-btn--sm kit-btn--primary" disabled={busy || !shown} onClick={() => void send()}>
              {busy ? "Sending…" : "Send"}
            </button>
            <button className="kit-btn kit-btn--sm" onClick={() => setView("list")}>
              My reports
            </button>
          </div>
        </>
      )}

      {view === "list" && (
        <div className="wr-list">
          {list === null && <div className="fb-note">Loading…</div>}
          {list && list.length === 0 && !listNote && <div className="fb-note">No reports yet.</div>}
          {listNote && <div className="fb-note">{listNote}</div>}
          {list?.map((r) => (
            <div key={r.id} className="wr-row">
              <div className="wr-row__text">
                <small>{new Date(r.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</small> {r.student_text.length > 90 ? r.student_text.slice(0, 89) + "…" : r.student_text}
                {r.correction ? <em> → {r.correction}</em> : null}
              </div>
              <button className="kit-btn kit-btn--sm" title="Delete this report" onClick={() => void remove(r.id)}>
                Delete
              </button>
            </div>
          ))}
          <div className="jb-actions">
            {exchange && (
              <button className="kit-btn kit-btn--sm" onClick={() => setView("report")}>
                Back
              </button>
            )}
            {consented && (
              <button
                className="kit-btn kit-btn--sm"
                title="Milo asks again before the next report"
                onClick={() =>
                  void window.milo.wrongReport.consent(false).then((c) => {
                    setConsented(c.consented);
                    setListNote("Okay. I'll ask before sending another one.");
                  })
                }
              >
                Stop sending
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
