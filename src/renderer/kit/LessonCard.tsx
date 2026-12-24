// "Last time we stopped at ..., part 2 of 4.": on top of the Study page, from the lesson's own place in the library. Only a
// press on it goes on with the lesson.
import { useEffect, useState } from "react";
import { resumeOf, type Resume } from "../../main/lessonPlace";

/** `want`: the lesson the student asked for by name; else the newest one of the class. */
export default function LessonCard({ classId, want, onGo }: { classId: string | null; want?: string | null; onGo: (id: string, over: boolean) => void }) {
  const [l, setL] = useState<Resume | null>(null);
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    let here = true;
    const newest = () => window.milo.kit.studyLessonResume(classId).then((r) => (r.ok ? r.lesson : null));
    const load = () => void (want ? window.milo.lib.list({ classId: "all", app: "study" }).then((xs) => resumeOf(xs.filter((x) => x.id === want), Date.now()) ?? newest()) : newest()).then((r) => here && setL(r)).catch(() => {});
    load();
    const off = window.milo.onSyncNow((changed) => changed.includes("library") && load());
    return () => {
      here = false;
      off();
    };
  }, [classId, want]);
  if (!l) return null;
  return (
    <section className="ls-card" aria-label="Your lesson">
      <div className="ls-line" aria-hidden>
        {Array.from({ length: l.of }, (_, k) => <span key={k} className={`ls-seg ${k < l.i ? "ls-seg--done" : k === l.i ? "ls-seg--now" : ""}`} />)}
      </div>
      {l.title !== l.section && <div className="ls-card__of" title={l.title}>{l.title}</div>}
      <p role={ask ? "status" : undefined}>{ask ? "Start this lesson over?" : l.line}</p>
      <div className="sd-actions">
        <button className="kit-btn kit-btn--primary" onClick={() => onGo(l.id, ask)}>{ask ? "Start over" : "Go on"}</button>
        <button className="kit-btn" onClick={() => setAsk(!ask)}>{ask ? "Keep my place" : "Start over"}</button>
      </div>
    </section>
  );
}
