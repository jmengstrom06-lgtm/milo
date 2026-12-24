// Today's plan on the Study page, when the student asked for it in words: what it would be, and buttons. Nothing starts
// until one is pressed.
import type { Look } from "../../main/studyToday";
import { checkWords, NO_PLAN, todayWords } from "./todayText";
import type { Klass } from "./types";

export default function PlanCard({ plan, check, classes, onStart, onLater }: Pick<Look, "plan" | "check"> & { classes: Klass[]; onStart: (classId: string, size: number) => void; onLater: () => void }) {
  const color = classes.find((c) => c.id === (plan ?? check)?.classId)?.color ?? "#a78bfa";
  return (
    <section className="em" aria-label="Today's plan">
      <div className="em-kicker">
        <span className="cls-dot" style={{ background: color }} />
        <span>Today</span>
        <span className="em-status" />
        <button className="em-quiet" onClick={onLater}>Not now</button>
      </div>
      {plan ? (
        <>
          <div className="em-title">{plan.line}</div>
          <p className="em-line">{todayWords(plan)}</p>
          {!plan.full && (
            <div className="em-acts">
              <button className="kit-btn kit-btn--primary" onClick={() => onStart(plan.classId, plan.minutes)}>Start</button>
              {plan.sizes.filter((s) => s !== plan.minutes).map((s) => (
                <button key={s} className="kit-btn" aria-label={`Start with ${s} minutes`} onClick={() => onStart(plan.classId, s)}>{s} min</button>
              ))}
            </div>
          )}
        </>
      ) : !check ? (
        <p className="em-line">{NO_PLAN}</p>
      ) : null}
      {check && (
        <div className={plan ? "em-foot" : "em-first em-check"}>
          <p className="em-line">{checkWords(check)}</p>
          <button className="kit-btn kit-btn--sm" onClick={() => onStart(check.classId, 0)}>Check it</button>
        </div>
      )}
    </section>
  );
}
