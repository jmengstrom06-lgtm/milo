// "Last time we stopped at ..., part 2 of 4.": on top of the Study page, from the lesson's own place in the library.
import { useEffect, useState } from "react";
import type { Resume } from "../../main/lessonPlace";

export default function LessonCard({ classId, onGo }: { classId: string | null; onGo: (id: string, over: boolean) => void }) {
  const [l, setL] = useState<Resume | null>(null);
  useEffect(() => {
    let here = true;
    const load = () => void window.milo.kit.studyLessonResume(classId).then((r) => here && setL(r.ok ? r.lesson : null)).catch(() => {});
    load();
    const off = window.milo.onSyncNow((changed) => changed.includes("library") && load());
    return () => {
      here = false;
      off();
    };
  }, [classId]);
  if (!l) return null;
  return (
    <section className="ls-card" aria-label="Your lesson">
      <div className="ls-line" aria-hidden>
        {Array.from({ length: l.of }, (_, k) => <span key={k} className={`ls-seg ${k < l.i ? "ls-seg--done" : k === l.i ? "ls-seg--now" : ""}`} />)}
      </div>
      {l.title !== l.section && <div className="ls-card__of" title={l.title}>{l.title}</div>}
      <p>{l.line}</p>
      <div className="sd-actions">
        <button className="kit-btn kit-btn--primary" onClick={() => onGo(l.id, false)}>Go on</button>
        <button className="kit-btn" onClick={() => onGo(l.id, true)}>Start over</button>
      </div>
    </section>
  );
}
